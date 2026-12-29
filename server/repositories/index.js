'use strict';
const { ObjectId } = require('mongodb');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const objectId = value => {
  if (value instanceof ObjectId) return value;
  if (!ObjectId.isValid(String(value))) return null;
  return new ObjectId(String(value));
};
const idString = value => value?.toHexString();
const now = () => new Date();
const userRecord = doc => doc && ({
  id: idString(doc._id),
  name: doc.name,
  email: doc.email ?? null,
  phone: doc.phone ?? null,
  year: doc.year,
  branch: doc.branch,
  hostel: doc.hostel,
  role: doc.role || 'student',
  passwordHash: doc.passwordHash,
});
const identity = doc => ({ name: doc.name, year: doc.year, branch: doc.branch });
const legacyId = (id, table) => new ObjectId(require('node:crypto').createHash('sha256')
  .update(`${table}:${id}`).digest('hex').slice(0, 24));

class PassItOnStore {
  constructor({ client, db, photos }) {
    this.client = client;
    this.db = db;
    this.photos = photos;
    this.users = db.collection('users');
    this.listings = db.collection('listings');
    this.buyRequests = db.collection('buyRequests');
    this.borrowPosts = db.collection('borrowPosts');
    this.contactRequests = db.collection('contactRequests');
    this.wishlists = db.collection('wishlists');
    this.notifications = db.collection('notifications');
    this.sales = db.collection('sales');
    this.migrations = db.collection('migrations');
  }

  close() { return this.client.close(); }
  async ping() { await this.db.command({ ping: 1 }); return true; }
  async userByEmail(email) { return userRecord(await this.users.findOne({ email })); }
  async userByPhone(phone) { return userRecord(await this.users.findOne({ phone })); }
  async userById(id) { const key = objectId(id); return key ? userRecord(await this.users.findOne({ _id: key })) : null; }
  async addUser(user) {
    const time = now();
    const doc = { ...user, role: 'student', createdAt: time, updatedAt: time };
    const result = await this.users.insertOne(doc);
    return userRecord({ ...doc, _id: result.insertedId });
  }
  async linkEmail(userId, email) {
    const key = objectId(userId);
    if (!key) return null;
    await this.users.updateOne({ _id: key, email: { $exists: false } }, { $set: { email, updatedAt: now() } });
    return userRecord(await this.users.findOne({ _id: key }));
  }
  async countUsers() { return this.users.countDocuments(); }

  async savePhoto(dataUrl) {
    const [, contentType, base64] = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) || [];
    if (!contentType || !base64) throw new Error('Invalid image data');
    const stream = this.photos.openUploadStream(`listing.${contentType.split('/')[1]}`, { metadata: { contentType } });
    await pipeline(Readable.from([Buffer.from(base64, 'base64')]), stream);
    return idString(stream.id);
  }
  async photoStream(id) {
    const key = objectId(id);
    if (!key) return null;
    const file = await this.db.collection('listingPhotos.files').findOne({ _id: key });
    if (!file) return null;
    return { stream: this.photos.openDownloadStream(key), contentType: file.metadata?.contentType || 'application/octet-stream' };
  }
  async deletePhoto(id) {
    const key = objectId(id);
    if (!key) return;
    const exists = await this.db.collection('listingPhotos.files').findOne({ _id: key }, { projection: { _id: 1 } });
    if (exists) await this.photos.delete(key);
  }

  async createListing(input) {
    const doc = { ...input, createdAt: now(), updatedAt: now() };
    if (input.photo) {
      doc.photoId = objectId(await this.savePhoto(input.photo));
      delete doc.photo;
    }
    try {
      const { insertedId } = await this.listings.insertOne(doc);
      return this.listingResponse({ ...doc, _id: insertedId }, input.sellerId, true);
    } catch (error) {
      if (doc.photoId) await this.deletePhoto(idString(doc.photoId));
      throw error;
    }
  }
  async notifyMatchingWishlists(listing, sellerId) {
    const wishlists = await this.wishlists.find({ userId: { $ne: objectId(sellerId) } }).toArray();
    const sameThing = (a, b) => {
      a = String(a).trim().toLowerCase();
      b = String(b).trim().toLowerCase();
      return a.includes(b) || b.includes(a);
    };
    for (const wishlist of wishlists) {
      const matches = listing.price <= wishlist.budget &&
        (!wishlist.category || wishlist.category === listing.category) &&
        wishlist.items.some(item => sameThing(listing.item, item) || listing.bundle.some(part => sameThing(part, item)));
      if (matches) {
        await this.addNotification(wishlist.userId.toHexString(), sellerId,
          `${listing.item} (${listing.price === 0 ? 'Free' : `₹${listing.price}`}) matches your saved list.`,
          { listingId: listing.id });
      }
    }
  }
  async listingResponse(doc, viewerId, includeRequests = false) {
    const seller = await this.users.findOne({ _id: doc.sellerId }, { projection: { name: 1, year: 1, branch: 1 } });
    const response = {
      id: idString(doc._id),
      item: doc.item,
      category: doc.category,
      price: doc.price,
      condition: doc.condition,
      photo: doc.photoId ? `/api/photos/${idString(doc.photoId)}` : '',
      bundle: doc.bundle || [],
      createdAt: doc.createdAt,
      mine: idString(doc.sellerId) === String(viewerId),
      sellerId: idString(doc.sellerId),
      seller: seller ? identity(seller) : null,
    };
    if (includeRequests) {
      const requests = await this.buyRequests.find({
        listingId: doc._id, status: { $in: ['pending', 'accepted'] },
      }).sort({ createdAt: 1 }).toArray();
      const buyers = await this.users.find({ _id: { $in: requests.map(r => r.buyerId) } }, {
        projection: { name: 1, year: 1, branch: 1 },
      }).toArray();
      const byId = new Map(buyers.map(b => [idString(b._id), b]));
      response.buyRequests = requests.map(r => ({
        id: idString(r._id),
        status: r.status,
        buyer: { id: idString(r.buyerId), ...identity(byId.get(idString(r.buyerId)) || {}) },
      }));
    }
    return response;
  }
  async listListings({ sellerId, category, free, viewerId }) {
    const filter = { status: 'active' };
    if (sellerId) filter.sellerId = objectId(sellerId);
    if (category) filter.category = category;
    if (free) filter.price = 0;
    const documents = await this.listings.find(filter).sort({ createdAt: -1 }).toArray();
    return Promise.all(documents.map(doc => this.listingResponse(doc, viewerId, Boolean(sellerId))));
  }
  async listingById(id) {
    const key = objectId(id);
    return key ? this.listings.findOne({ _id: key }) : null;
  }
  async removeListing(id) {
    const key = objectId(id);
    if (!key) return null;
    const listing = await this.listings.findOne({ _id: key });
    if (!listing) return null;
    await this.notifications.deleteMany({ listingId: key });
    if (listing.photoId) await this.deletePhoto(idString(listing.photoId));
    await this.listings.deleteOne({ _id: key });
    return listing;
  }
  async completeSale(id, sellerId, buyerId) {
    const listingKey = objectId(id);
    const sellerKey = objectId(sellerId);
    const buyerKey = objectId(buyerId);
    if (!listingKey || !sellerKey || !buyerKey) return { status: 'missing' };

    const listing = await this.listings.findOne({
      _id: listingKey,
      sellerId: sellerKey,
      status: { $in: ['active', 'reserved'] },
    });
    if (!listing) return { status: 'missing' };

    const request = await this.buyRequests.findOne({
      listingId: listingKey,
      sellerId: sellerKey,
      buyerId: buyerKey,
      status: { $in: ['pending', 'accepted'] },
    });
    if (!request) return { status: 'buyer-not-eligible' };

    const [seller, buyer] = await Promise.all([
      this.users.findOne({ _id: sellerKey }, { projection: { name: 1, year: 1 } }),
      this.users.findOne({ _id: buyerKey }, { projection: { name: 1, year: 1 } }),
    ]);
    if (!seller || !buyer) throw new Error('Sale participants are missing');

    const soldAt = now();
    const sale = {
      listingId: listingKey,
      item: listing.item,
      category: listing.category,
      price: listing.price,
      sellerId: sellerKey,
      sellerName: seller.name,
      sellerYear: seller.year,
      buyerId: buyerKey,
      buyerName: buyer.name,
      buyerYear: buyer.year,
      soldAt,
      createdAt: soldAt,
      updatedAt: soldAt,
    };
    let saleId;
    try {
      saleId = (await this.sales.insertOne(sale)).insertedId;
    } catch (error) {
      if (error.code === 11000) return { status: 'already-completed' };
      throw error;
    }

    try {
      await this.buyRequests.updateMany({
        listingId: listingKey,
        status: { $in: ['pending', 'accepted'] },
      }, { $set: { status: 'rejected', updatedAt: soldAt } });
      await this.buyRequests.updateOne(
        { _id: request._id },
        { $set: { status: 'accepted', updatedAt: soldAt } },
      );
      const removed = await this.listings.deleteOne({
        _id: listingKey,
        sellerId: sellerKey,
        status: { $in: ['active', 'reserved'] },
      });
      if (!removed.deletedCount) {
        await this.sales.deleteOne({ _id: saleId });
        return { status: 'missing' };
      }
    } catch (error) {
      await this.sales.deleteOne({ _id: saleId });
      throw error;
    }

    await this.notifications.deleteMany({ listingId: listingKey });
    if (listing.photoId) await this.deletePhoto(idString(listing.photoId));
    await this.addNotification(
      idString(buyerKey),
      idString(sellerKey),
      `${seller.name} marked ${listing.item} as sold to you.`,
      { relatedItem: listing.item },
    );
    return { status: 'completed', sale: { ...sale, _id: saleId } };
  }
  async createBuyRequest(listing, buyerId) {
    const listingId = listing._id;
    const buyer = objectId(buyerId);
    const existing = await this.buyRequests.findOne({ listingId, buyerId: buyer });
    if (existing) {
      if (existing.status === 'rejected') {
        await this.buyRequests.updateOne({ _id: existing._id }, { $set: { status: 'pending', updatedAt: now() } });
        existing.status = 'pending';
      }
      return { request: existing, created: false };
    }
    const time = now();
    const request = { listingId, buyerId: buyer, sellerId: listing.sellerId, status: 'pending', createdAt: time, updatedAt: time };
    try {
      const { insertedId } = await this.buyRequests.insertOne(request);
      return { request: { ...request, _id: insertedId }, created: true };
    } catch (error) {
      if (error.code !== 11000) throw error;
      return { request: await this.buyRequests.findOne({ listingId, buyerId: buyer }), created: false };
    }
  }
  async findBuyRequest(id) {
    const key = objectId(id);
    return key ? this.buyRequests.findOne({ _id: key }) : null;
  }

  async createContactRequest(input) {
    const filter = {
      requesterId: objectId(input.requesterId),
      recipientId: objectId(input.recipientId),
      contextType: input.contextType,
      item: input.item,
      contextDetails: input.details || '',
      listingId: input.listingId ? objectId(input.listingId) : null,
      status: { $in: ['pending', 'approved'] },
    };
    const previous = await this.contactRequests.findOne(filter);
    if (previous) return { id: idString(previous._id), created: false };
    const time = now();
    const doc = { ...filter, status: 'pending', createdAt: time, updatedAt: time };
    delete doc.status;
    doc.status = 'pending';
    const { insertedId } = await this.contactRequests.insertOne(doc);
    const created = await this.addNotification(input.recipientId, input.requesterId, input.text, {
      contactRequestId: idString(insertedId), listingId: input.listingId, relatedItem: input.item,
    });
    return { id: idString(insertedId), created: true, notificationId: created };
  }
  async contactRequestById(id) {
    const key = objectId(id);
    return key ? this.contactRequests.findOne({ _id: key }) : null;
  }
  async respondContactRequest(id, status) {
    const key = objectId(id);
    if (!key) return null;
    const result = await this.contactRequests.updateOne(
      { _id: key, status: 'pending' },
      { $set: { status, updatedAt: now() } },
    );
    return result.modifiedCount ? this.contactRequests.findOne({ _id: key }) : null;
  }
  async addNotification(recipientId, actorId, text, options = {}) {
    const time = now();
    const doc = {
      recipientId: objectId(recipientId),
      actorId: objectId(actorId),
      text,
      read: false,
      contactRequestId: options.contactRequestId ? objectId(options.contactRequestId) : null,
      listingId: options.listingId ? objectId(options.listingId) : null,
      action: options.action || '',
      relatedItem: options.relatedItem || '',
      relatedDetails: options.relatedDetails || '',
      createdAt: time,
      updatedAt: time,
    };
    const { insertedId } = await this.notifications.insertOne(doc);
    return idString(insertedId);
  }
  async notificationsFor(userId) {
    const recipient = objectId(userId);
    const notes = await this.notifications.find({ recipientId: recipient }).sort({ createdAt: -1 }).toArray();
    const requestIds = notes.map(n => n.contactRequestId).filter(Boolean);
    const requests = await this.contactRequests.find({ _id: { $in: requestIds } }).toArray();
    const requestById = new Map(requests.map(r => [idString(r._id), r]));
    const neededUserIds = new Set([idString(recipient)]);
    for (const note of notes) neededUserIds.add(idString(note.actorId));
    for (const request of requests) {
      neededUserIds.add(idString(request.requesterId));
      neededUserIds.add(idString(request.recipientId));
    }
    const people = await this.users.find({ _id: { $in: [...neededUserIds].map(objectId) } }).toArray();
    const peopleById = new Map(people.map(person => [idString(person._id), person]));
    return notes.map(note => {
      const requestDoc = note.contactRequestId && requestById.get(idString(note.contactRequestId));
      const request = requestDoc ? {
        id: idString(requestDoc._id),
        type: requestDoc.contextType,
        item: requestDoc.item,
        details: requestDoc.contextDetails,
        status: requestDoc.status,
        canRespond: idString(requestDoc.recipientId) === userId && requestDoc.status === 'pending',
      } : null;
      const sharedContact = request?.status === 'approved'
        ? userId === idString(requestDoc.requesterId)
          ? peopleById.get(idString(requestDoc.recipientId))
          : peopleById.get(idString(requestDoc.requesterId))
        : null;
      const actor = peopleById.get(idString(note.actorId));
      return {
        id: idString(note._id),
        text: note.text,
        read: note.read,
        createdAt: note.createdAt,
        actor: actor ? identity(actor) : { name: '', year: '', branch: '' },
        request,
        contact: sharedContact ? { ...identity(sharedContact), phone: sharedContact.phone } : null,
        canRequestContact: note.action === 'request_contact',
        relatedItem: note.relatedItem,
        relatedDetails: note.relatedDetails,
      };
    });
  }
  async attachLegacyBuyRequests(userId) {
    const notes = await this.notifications.find({
      recipientId: objectId(userId), contactRequestId: null, action: '',
    }).toArray();
    for (const note of notes) {
      const match = / wants to buy your (.+)\.$/.exec(note.text);
      if (!match) continue;
      const listing = await this.listings.findOne({
        sellerId: objectId(userId), item: match[1], status: 'active',
      }, { sort: { createdAt: -1 } });
      const request = await this.contactRequests.insertOne({
        requesterId: note.actorId,
        recipientId: objectId(userId),
        contextType: 'buy',
        item: match[1],
        contextDetails: 'Purchase request',
        listingId: listing?._id || null,
        status: 'pending',
        createdAt: note.createdAt || now(),
        updatedAt: now(),
      });
      await this.notifications.updateOne({ _id: note._id, contactRequestId: null }, {
        $set: { contactRequestId: request.insertedId, listingId: listing?._id || null, updatedAt: now() },
      });
      if (listing) await this.createBuyRequest(listing, idString(note.actorId));
    }
  }
  async markNotificationsRead(userId) {
    await this.notifications.updateMany({ recipientId: objectId(userId) }, { $set: { read: true, updatedAt: now() } });
  }
  async notificationAction(id, recipientId) {
    const key = objectId(id);
    const note = key ? await this.notifications.findOne({ _id: key, recipientId: objectId(recipientId), action: 'request_contact' }) : null;
    return note && {
      id: idString(note._id),
      actorId: idString(note.actorId),
      relatedItem: note.relatedItem,
      relatedDetails: note.relatedDetails,
    };
  }
  async clearNotificationAction(id, recipientId) {
    const key = objectId(id);
    if (key) await this.notifications.updateOne({ _id: key, recipientId: objectId(recipientId) }, { $set: { action: '', updatedAt: now() } });
  }

  async addBorrowPost(input) {
    const filter = {
      userId: objectId(input.userId),
      type: input.type,
      item: input.item,
      date: input.date,
      fromTime: input.fromTime,
      toTime: input.toTime,
    };
    const existing = await this.borrowPosts.findOne(filter);
    if (existing) return { post: existing, created: false };
    const time = now();
    const post = { ...filter, status: 'active', createdAt: time, updatedAt: time };
    const { insertedId } = await this.borrowPosts.insertOne(post);
    return { post: { ...post, _id: insertedId }, created: true };
  }
  async borrowMatches(input) {
    const opposite = input.type === 'borrower' ? 'lender' : 'borrower';
    const posts = await this.borrowPosts.find({
      type: opposite, status: 'active', userId: { $ne: objectId(input.userId) }, date: input.date,
    }).toArray();
    const matched = posts.filter(post => {
      const left = post.item.trim().toLowerCase();
      const right = input.item.trim().toLowerCase();
      const itemsMatch = left.includes(right) || right.includes(left);
      const timeMatch = input.type === 'borrower'
        ? post.fromTime <= input.fromTime && post.toTime >= input.toTime
        : input.fromTime <= post.fromTime && input.toTime >= post.toTime;
      return itemsMatch && timeMatch;
    });
    const people = await this.users.find({ _id: { $in: matched.map(p => p.userId) } }, {
      projection: { name: 1, year: 1, branch: 1 },
    }).toArray();
    const byId = new Map(people.map(person => [idString(person._id), identity(person)]));
    return matched.map(post => ({
      item: post.item,
      from: post.fromTime,
      to: post.toTime,
      userId: idString(post.userId),
      user: byId.get(idString(post.userId)),
    }));
  }

  async createWishlist(input) {
    const time = now();
    const doc = { ...input, userId: objectId(input.userId), createdAt: time, updatedAt: time };
    const { insertedId } = await this.wishlists.insertOne(doc);
    return { id: idString(insertedId), items: doc.items, budget: doc.budget, category: doc.category };
  }
  async wishlistsFor(userId) {
    const docs = await this.wishlists.find({ userId: objectId(userId) }).sort({ createdAt: -1 }).toArray();
    return docs.map(doc => ({ id: idString(doc._id), items: doc.items, budget: doc.budget, category: doc.category }));
  }
  async deleteWishlist(id, userId) {
    const key = objectId(id);
    if (!key) return false;
    const result = await this.wishlists.deleteOne({ _id: key, userId: objectId(userId) });
    return result.deletedCount === 1;
  }

  async importLegacy(data) {
    const done = await this.migrations.findOne({ name: 'sqlite-to-mongodb-v1' });
    if (done) return { migrated: false, alreadyMigrated: true };
    const userMap = new Map(data.users.map(u => [u.id, legacyId(u.id, 'users')]));
    const listingMap = new Map(data.listings.map(l => [l.id, legacyId(l.id, 'listings')]));
    const contactMap = new Map(data.contactRequests.map(r => [r.id, legacyId(r.id, 'contactRequests')]));
    const wishlistMap = new Map(data.wishlists.map(w => [w.id, legacyId(w.id, 'wishlists')]));
    const notificationMap = new Map(data.notifications.map(n => [n.id, legacyId(n.id, 'notifications')]));
    const contactById = new Map(data.contactRequests.map(request => [request.id, request]));
    const timestamp = value => value ? new Date(`${value.replace(' ', 'T')}Z`) : now();
    for (const user of data.users) {
      const createdAt = timestamp(user.created_at);
      const doc = {
        _id: userMap.get(user.id), name: user.name, year: user.year, branch: user.branch,
        hostel: user.hostel || '', passwordHash: user.password_hash, role: 'student',
        createdAt, updatedAt: createdAt,
      };
      if (user.email) doc.email = user.email.toLowerCase();
      if (user.phone) doc.phone = user.phone;
      await this.users.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    }
    for (const listing of data.listings) {
      const createdAt = timestamp(listing.created_at);
      const doc = {
        _id: listingMap.get(listing.id),
        sellerId: userMap.get(listing.seller_id),
        item: listing.item,
        category: listing.category,
        price: listing.price,
        condition: listing.condition,
        bundle: JSON.parse(listing.bundle || '[]'),
        status: ['active', 'reserved', 'sold'].includes(listing.status) ? listing.status : 'active',
        createdAt,
        updatedAt: createdAt,
      };
      if (listing.photo) {
        const photoId = await this.importPhoto(listing.photo, listing.id);
        if (photoId) doc.photoId = objectId(photoId);
      }
      await this.listings.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    }
    for (const post of data.borrowPosts) {
      const createdAt = timestamp(post.created_at);
      const doc = {
        _id: legacyId(post.id, 'borrowPosts'),
        userId: userMap.get(post.user_id),
        type: post.type === 'need' ? 'borrower' : 'lender',
        item: post.item,
        date: post.date,
        fromTime: post.from_time,
        toTime: post.to_time,
        status: 'active',
        createdAt,
        updatedAt: createdAt,
      };
      await this.borrowPosts.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    }
    for (const request of data.contactRequests) {
      const createdAt = timestamp(request.created_at);
      const updatedAt = timestamp(request.updated_at || request.created_at);
      const doc = {
        _id: contactMap.get(request.id),
        requesterId: userMap.get(request.requester_id),
        recipientId: userMap.get(request.recipient_id),
        contextType: request.context_type,
        item: request.item,
        contextDetails: request.context_details || '',
        listingId: request.listing_id ? listingMap.get(request.listing_id) : null,
        status: ({ pending: 'pending', approved: 'approved', declined: 'declined' })[request.status] || 'pending',
        createdAt,
        updatedAt,
      };
      await this.contactRequests.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
      if (doc.contextType === 'buy' && doc.listingId) {
        const buyId = legacyId(request.id, 'buyRequests');
        const buyStatus = doc.status === 'approved' ? 'accepted' : doc.status === 'declined' ? 'rejected' : 'pending';
        const existingBuy = await this.buyRequests.findOne({ listingId: doc.listingId, buyerId: doc.requesterId });
        if (existingBuy) {
          await this.buyRequests.updateOne({ _id: existingBuy._id }, {
            $set: { status: buyStatus, updatedAt },
          });
        } else {
          await this.buyRequests.updateOne({ _id: buyId }, {
            $setOnInsert: {
              _id: buyId,
              listingId: doc.listingId,
              buyerId: doc.requesterId,
              sellerId: doc.recipientId,
              status: buyStatus,
              createdAt,
              updatedAt,
            },
          }, { upsert: true });
        }
      }
    }
    for (const wishlist of data.wishlists) {
      const createdAt = timestamp(wishlist.created_at);
      const doc = {
        _id: wishlistMap.get(wishlist.id),
        userId: userMap.get(wishlist.user_id),
        items: JSON.parse(wishlist.items || '[]'),
        budget: wishlist.budget,
        category: wishlist.category || '',
        createdAt,
        updatedAt: createdAt,
      };
      await this.wishlists.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    }
    for (const notification of data.notifications) {
      const createdAt = timestamp(notification.created_at);
      const relatedRequest = notification.contact_request_id && contactById.get(notification.contact_request_id);
      const legacyBuy = / wants to buy your (.+)\.$/.exec(notification.text);
      const legacySavedMatch = /^(.+?) \((?:Free|₹\d+)\) matches your saved list\.$/.exec(notification.text);
      const relatedItem = relatedRequest?.item || legacyBuy?.[1] || legacySavedMatch?.[1];
      const legacyListing = !relatedRequest && relatedItem
        ? data.listings.find(listing =>
          listing.item === relatedItem &&
          listing.seller_id === (legacyBuy ? notification.to_user_id : notification.seller_id))
        : null;
      const doc = {
        _id: notificationMap.get(notification.id),
        recipientId: userMap.get(notification.to_user_id),
        actorId: userMap.get(notification.seller_id),
        text: notification.text,
        read: Boolean(notification.is_read),
        contactRequestId: notification.contact_request_id ? contactMap.get(notification.contact_request_id) : null,
        listingId: relatedRequest?.listing_id
          ? listingMap.get(relatedRequest.listing_id) || null
          : legacyListing ? listingMap.get(legacyListing.id) : null,
        action: notification.action || '',
        relatedItem: notification.related_item || '',
        relatedDetails: notification.related_details || '',
        createdAt,
        updatedAt: createdAt,
      };
      await this.notifications.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    }
    await this.migrations.insertOne({ name: 'sqlite-to-mongodb-v1', completedAt: now(), updatedAt: now() });
    return { migrated: true, users: data.users.length, listings: data.listings.length };
  }
  async importPhoto(dataUrl, legacyIdValue) {
    const [, contentType, base64] = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) || [];
    if (!contentType || !base64) throw new Error(`SQLite listing ${legacyIdValue} has an unsupported photo format`);
    const id = legacyId(legacyIdValue, 'listingPhoto');
    const files = this.db.collection('listingPhotos.files');
    if (await files.findOne({ _id: id })) return idString(id);
    const stream = this.photos.openUploadStreamWithId(id, `legacy-${legacyIdValue}.${contentType.split('/')[1]}`, { metadata: { contentType } });
    await pipeline(Readable.from([Buffer.from(base64, 'base64')]), stream);
    return idString(id);
  }
}

function createRepositories(options) { return new PassItOnStore(options); }

module.exports = { createRepositories, objectId, userRecord };
