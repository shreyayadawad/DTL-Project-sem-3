'use strict';
/* HTTP app: routing, validation, authentication check, authorization rules, static files. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./db');
const { hashPassword, verifyPassword, signToken, verifyToken, createLoginLimiter } = require('./auth');

const YEARS = ['1st year', '2nd year', '3rd year', '4th year'];
const CATEGORIES = ['Lab gear', 'Tech & gadgets', 'Project components', 'Hostel & transit', 'Study & leisure', 'Other'];
const CONDITIONS = ['Like new', 'Good', 'Used'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = msg => new HttpError(400, msg);

/* ---------- validation ---------- */
const str = (v, min, max, label) => {
  const s = String(v ?? '').trim();
  if (s.length < min || s.length > max) throw bad(`${label} must be ${min}-${max} characters`);
  return s;
};
const oneOf = (v, list, label) => { if (!list.includes(v)) throw bad(`${label} is not valid`); return v; };
const intIn = (v, min, max, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} must be a whole number from ${min} to ${max}`);
  return n;
};
const strList = (v, maxItems, label) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > maxItems) throw bad(`${label} must be a list of at most ${maxItems}`);
  return v.map(x => str(x, 1, 60, label));
};
const time = (v, label) => { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw bad(`${label} must be HH:MM`); return v; };
const rvceEmail = v => {
  const email = String(v ?? '').trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9._%+-]+@rvce\.edu\.in$/.test(email)) {
    throw bad('Use an RVCE email address ending in @rvce.edu.in');
  }
  return email;
};

const norm = s => String(s).trim().toLowerCase();
const sameThing = (a, b) => { a = norm(a); b = norm(b); return a.includes(b) || b.includes(a); };
const listingMatches = (l, w) => sameThing(l.item, w) || l.bundle.some(b => sameThing(b, w));
const rupees = n => (n === 0 ? 'Free' : `₹${n}`);

/* ---------- row shaping (this is where private fields are kept out of responses) ---------- */
const contact = u => ({ name: u.name, phone: u.phone, year: u.year, branch: u.branch });
const contactIdentity = u => ({ name: u.name, year: u.year, branch: u.branch });
const publicListing = (r, uid) => ({
  id: r.id, item: r.item, category: r.category, price: r.price, condition: r.condition,
  photo: r.photo, bundle: JSON.parse(r.bundle), createdAt: r.created_at, mine: r.seller_id === uid,
});

function createApp(cfg) {
  const db = openDb(cfg.dbPath);
  const limiter = createLoginLimiter(cfg.loginMaxFailures, cfg.loginWindowMin * 60 * 1000);
  const q = sql => db.prepare(sql);
  const addNotification = (toUserId, actorId, text, options = {}) => {
    q(`INSERT INTO notifications
      (to_user_id, seller_id, text, contact_request_id, action, related_item, related_details, listing_id)
      VALUES (?,?,?,?,?,?,?,?)`)
      .run(
        toUserId,
        actorId,
        text,
        options.contactRequestId ?? null,
        options.action || '',
        options.relatedItem || '',
        options.relatedDetails || '',
        options.listingId ?? null,
      );
  };
  const createContactRequest = ({ requesterId, recipientId, contextType, item, details, listingId = null, text }) => {
    const previous = q(`SELECT id FROM contact_requests
      WHERE requester_id = ? AND recipient_id = ? AND context_type = ? AND item = ?
        AND context_details = ? AND listing_id IS ? AND status IN ('pending','approved')`)
      .get(requesterId, recipientId, contextType, item, details, listingId);
    if (previous) return { id: previous.id, created: false };

    const id = Number(q(`INSERT INTO contact_requests
      (requester_id, recipient_id, context_type, item, context_details, listing_id)
      VALUES (?,?,?,?,?,?)`)
      .run(requesterId, recipientId, contextType, item, details, listingId).lastInsertRowid);
    addNotification(recipientId, requesterId, text, { contactRequestId: id, listingId });
    return { id, created: true };
  };
  const attachLegacyBuyRequests = recipientId => {
    const legacy = q(`SELECT id, seller_id, text FROM notifications
      WHERE to_user_id = ? AND contact_request_id IS NULL AND action = ''`).all(recipientId);
    for (const notification of legacy) {
      const match = / wants to buy your (.+)\.$/.exec(notification.text);
      if (!match) continue;
      const item = match[1];
      const listing = q(`SELECT id FROM listings
        WHERE seller_id = ? AND item = ? AND status = 'active' ORDER BY id DESC LIMIT 1`)
        .get(recipientId, item);
      const requestId = Number(q(`INSERT INTO contact_requests
        (requester_id, recipient_id, context_type, item, context_details, listing_id)
        VALUES (?,?, 'buy', ?, 'Purchase request', ?)`)
        .run(notification.seller_id, recipientId, item, listing?.id ?? null).lastInsertRowid);
      if (listing) {
        q(`INSERT OR IGNORE INTO buy_requests (listing_id, buyer_id, seller_id, status)
          VALUES (?,?,?,'pending')`).run(listing.id, notification.seller_id, recipientId);
      }
      q('UPDATE notifications SET contact_request_id = ? WHERE id = ? AND contact_request_id IS NULL')
        .run(requestId, notification.id);
    }
  };

  const withSellers = () => q(`SELECT l.*, u.name, u.phone, u.year, u.branch FROM listings l
    JOIN users u ON u.id = l.seller_id WHERE l.status = 'active' ORDER BY l.id DESC`).all()
    .map(r => ({ ...publicListing(r, 0), sellerId: r.seller_id, seller: contact(r) }));

  /* ---------- route handlers: (ctx) => data | [status, data] ---------- */
  const routes = [];
  const route = (method, pattern, auth, handler) => routes.push({ method, pattern, auth, handler });

  route('GET', /^\/api\/health$/, false, () => ({ ok: true }));

  route('POST', /^\/api\/signup$/, false, async ({ body }) => {
    const u = {
      name: str(body.name, 2, 60, 'Name'),
      email: rvceEmail(body.email),
      phone: String(body.phone ?? '').trim(),
      year: oneOf(body.year, YEARS, 'Year'),
      branch: str(body.branch, 1, 30, 'Branch'),
      hostel: String(body.hostel ?? '').trim().slice(0, 40),
    };
    if (!/^\d{10}$/.test(u.phone)) throw bad('Phone must be a 10-digit number');
    const password = String(body.password ?? '');
    if (password.length < 6 || password.length > 100) throw bad('Password must be 6-100 characters');
    if (q('SELECT 1 FROM users WHERE email = ?').get(u.email)) throw new HttpError(409, 'An account with this RVCE email already exists');
    const existing = q('SELECT * FROM users WHERE phone = ?').get(u.phone);
    if (existing) {
      if (existing.email || !await verifyPassword(password, existing.password_hash)) {
        throw new HttpError(409, 'An account with this phone number already exists');
      }
      q('UPDATE users SET email = ? WHERE id = ? AND email IS NULL').run(u.email, existing.id);
      const user = q('SELECT id, name, email, phone, year, branch, hostel FROM users WHERE id = ?').get(existing.id);
      return [200, { token: signToken({ sub: user.id }, cfg.jwtSecret, cfg.tokenTtlHours), user }];
    }
    const id = Number(q(`INSERT INTO users (name, email, phone, year, branch, hostel, password_hash) VALUES (?,?,?,?,?,?,?)`)
      .run(u.name, u.email, u.phone, u.year, u.branch, u.hostel, await hashPassword(password)).lastInsertRowid);
    return [201, { token: signToken({ sub: id }, cfg.jwtSecret, cfg.tokenTtlHours), user: { id, ...u } }];
  });

  route('POST', /^\/api\/signin$/, false, async ({ body, ip }) => {
    const email = rvceEmail(body.email);
    const key = `${ip}|${email}`;
    if (limiter.blocked(key)) throw new HttpError(429, 'Too many failed attempts. Try again later.');
    const row = q('SELECT * FROM users WHERE email = ?').get(email);
    const ok = row && await verifyPassword(String(body.password ?? ''), row.password_hash);
    if (!ok) { limiter.fail(key); throw new HttpError(401, 'Email or password is wrong'); }
    limiter.reset(key);
    const { password_hash, ...user } = row;
    return { token: signToken({ sub: row.id }, cfg.jwtSecret, cfg.tokenTtlHours), user };
  });

  route('GET', /^\/api\/me$/, true, ({ user }) => ({ user }));

  route('GET', /^\/api\/listings$/, true, ({ user, query }) => {
    let list = withSellers().map(({ seller, sellerId, ...pub }) => ({ ...pub, mine: sellerId === user.id })); // no contact details when browsing
    if (query.get('category')) list = list.filter(l => l.category === query.get('category'));
    if (query.get('free') === '1') list = list.filter(l => l.price === 0);
    return { listings: list };
  });

  route('GET', /^\/api\/listings\/mine$/, true, ({ user }) => ({
    listings: q('SELECT * FROM listings WHERE seller_id = ? ORDER BY id DESC').all(user.id).map(r => ({
      ...publicListing(r, user.id),
      buyRequests: q(`SELECT br.id AS request_id, br.status, u.id, u.name, u.year, u.branch
        FROM buy_requests br JOIN users u ON u.id = br.buyer_id
        WHERE br.listing_id = ? AND br.status IN ('pending','accepted')
        ORDER BY br.created_at DESC`).all(r.id).map(request => ({
        id: request.request_id,
        status: request.status,
        buyer: { id: request.id, name: request.name, year: request.year, branch: request.branch },
      })),
    })),
  }));

  route('POST', /^\/api\/listings$/, true, ({ user, body }) => {
    const photo = String(body.photo ?? '');
    if (photo && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo) || photo.length > 600000)) throw bad('Photo must be a small JPEG, PNG or WebP image');
    const l = {
      item: str(body.item, 2, 80, 'Item name'),
      category: oneOf(body.category, CATEGORIES, 'Category'),
      price: intIn(body.price, 0, 100000, 'Price'),
      condition: oneOf(body.condition, CONDITIONS, 'Condition'),
      bundle: strList(body.bundle, 12, 'Bundle item'),
    };
    const id = Number(q(`INSERT INTO listings (seller_id, item, category, price, condition, photo, bundle) VALUES (?,?,?,?,?,?,?)`)
      .run(user.id, l.item, l.category, l.price, l.condition, photo, JSON.stringify(l.bundle)).lastInsertRowid);

    // alert anyone whose saved list matches this new listing
    for (const w of q('SELECT * FROM wishlists WHERE user_id != ?').all(user.id)) {
      const items = JSON.parse(w.items);
      if (l.price <= w.budget && (!w.category || w.category === l.category) && items.some(i => listingMatches(l, i))) {
        q('INSERT INTO notifications (to_user_id, seller_id, text, listing_id) VALUES (?,?,?,?)')
          .run(w.user_id, user.id, `${l.item} (${rupees(l.price)}) matches your saved list.`, id);
      }
    }
    return [201, { listing: { id, ...l, photo, mine: true } }];
  });

  route('DELETE', /^\/api\/listings\/(\d+)$/, true, ({ user, params }) => {
    const row = q('SELECT seller_id FROM listings WHERE id = ?').get(Number(params[0]));
    if (!row) throw new HttpError(404, 'Listing not found');
    if (row.seller_id !== user.id) throw new HttpError(403, 'You can only remove your own listings'); // authorization
    q(`DELETE FROM notifications WHERE listing_id = ?
      OR contact_request_id IN (SELECT id FROM contact_requests WHERE listing_id = ?)`)
      .run(Number(params[0]), Number(params[0]));
    q('DELETE FROM listings WHERE id = ?').run(Number(params[0]));
    return { ok: true };
  });

  route('POST', /^\/api\/listings\/(\d+)\/buy$/, true, ({ user, params }) => {
    const listing = q("SELECT id, seller_id, item, price FROM listings WHERE id = ? AND status = 'active'").get(Number(params[0]));
    if (!listing) throw new HttpError(404, 'Listing not found');
    if (listing.seller_id === user.id) throw new HttpError(403, 'You cannot request to buy your own listing');
    const request = createContactRequest({
      requesterId: user.id,
      recipientId: listing.seller_id,
      contextType: 'buy',
      item: listing.item,
      details: rupees(listing.price),
      listingId: listing.id,
      text: `${user.name} (${user.year}, ${user.branch}) wants to buy your ${listing.item} (${rupees(listing.price)}) and requests to exchange phone numbers. If you approve, both of you can see each other's number.`,
    });
    if (request.created) {
      q(`INSERT INTO buy_requests (listing_id, buyer_id, seller_id, status)
        VALUES (?,?,?,'pending')
        ON CONFLICT(listing_id, buyer_id) DO UPDATE SET
          seller_id = excluded.seller_id, status = 'pending', updated_at = CURRENT_TIMESTAMP`)
        .run(listing.id, user.id, listing.seller_id);
    } else {
      q(`INSERT OR IGNORE INTO buy_requests (listing_id, buyer_id, seller_id, status)
        VALUES (?,?,?,'pending')`).run(listing.id, user.id, listing.seller_id);
    }
    return [request.created ? 201 : 200, {
      ok: true,
      requestId: request.id,
      alreadyRequested: !request.created,
    }];
  });

  route('POST', /^\/api\/listings\/(\d+)\/sold$/, true, ({ user, body, params }) => {
    const listingId = Number(params[0]);
    const buyerId = intIn(body.buyerId, 1, Number.MAX_SAFE_INTEGER, 'Buyer');
    db.exec('BEGIN IMMEDIATE');
    try {
      const listing = q('SELECT * FROM listings WHERE id = ?').get(listingId);
      if (!listing) throw new HttpError(404, 'Listing not found');
      if (listing.seller_id !== user.id) throw new HttpError(403, 'You can only mark your own listings as sold');
      const buyer = q(`SELECT u.id, u.name, u.year FROM buy_requests br
        JOIN users u ON u.id = br.buyer_id
        WHERE br.listing_id = ? AND br.buyer_id = ? AND br.seller_id = ?
          AND br.status IN ('pending','accepted')`)
        .get(listingId, buyerId, user.id);
      if (!buyer) throw bad('Choose a buyer with a pending or accepted request');
      const saleId = Number(q(`INSERT INTO sales
        (listing_id, item, category, price, seller_id, seller_name, seller_year, buyer_id, buyer_name, buyer_year)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(
          listing.id, listing.item, listing.category, listing.price,
          user.id, user.name, user.year, buyer.id, buyer.name, buyer.year,
        ).lastInsertRowid);
      q(`DELETE FROM notifications WHERE listing_id = ?
        OR contact_request_id IN (SELECT id FROM contact_requests WHERE listing_id = ?)`)
        .run(listingId, listingId);
      q('DELETE FROM listings WHERE id = ?').run(listingId);
      addNotification(
        buyer.id,
        user.id,
        `${user.name} marked ${listing.item} as sold to you.`,
      );
      db.exec('COMMIT');
      return { ok: true, saleId };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });

  route('POST', /^\/api\/match$/, true, ({ user, body }) => {
    const wanted = strList(body.items, 20, 'Item');
    if (!wanted.length) throw bad('Add at least one item');
    const budget = intIn(body.budget, 0, 1000000, 'Budget');
    const category = body.category ? oneOf(body.category, CATEGORIES, 'Category') : '';
    const all = withSellers().filter(l => l.sellerId !== user.id && (!category || l.category === category));
    let total = 0;
    const missing = [];
    const groups = wanted.map(item => {
      const matches = all.filter(l => listingMatches(l, item)).sort((a, b) => a.price - b.price)
        .map(({ sellerId, seller, ...rest }) => ({
          ...rest,
          seller: { name: seller.name, year: seller.year, branch: seller.branch },
        }));
      if (matches.length) total += matches[0].price; else missing.push(item);
      return { item, matches };
    });
    return { groups, total, budget, fits: total <= budget, missing };
  });

  route('POST', /^\/api\/borrow$/, true, async ({ user, body }) => {
    const p = {
      type: oneOf(body.type, ['need', 'offer'], 'Type'),
      item: str(body.item, 2, 60, 'Item'),
      date: String(body.date ?? ''),
      from: time(body.from, 'From'),
      to: time(body.to, 'Until'),
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) throw bad('Date must be YYYY-MM-DD');
    if (p.from >= p.to) throw bad('End time must be after start time');
    const dup = q('SELECT 1 FROM borrow_posts WHERE user_id=? AND type=? AND item=? AND date=? AND from_time=? AND to_time=?')
      .get(user.id, p.type, p.item, p.date, p.from, p.to);
    if (!dup) q('INSERT INTO borrow_posts (user_id, type, item, date, from_time, to_time) VALUES (?,?,?,?,?,?)')
      .run(user.id, p.type, p.item, p.date, p.from, p.to);

    const other = p.type === 'need' ? 'offer' : 'need';
    const matchedRows = q(`SELECT b.*, u.id AS matched_user_id, u.name, u.phone, u.year, u.branch FROM borrow_posts b JOIN users u ON u.id = b.user_id
      WHERE b.type = ? AND b.user_id != ? AND b.date = ?`).all(other, user.id, p.date)
      .filter(r => sameThing(r.item, p.item) &&
        (p.type === 'need' ? r.from_time <= p.from && r.to_time >= p.to : p.from <= r.from_time && p.to >= r.to_time));
    let contactRequestsSent = 0;
    if (p.type === 'need') {
      for (const match of matchedRows) {
        const details = `${p.date}, ${p.from}–${p.to}`;
        const request = createContactRequest({
          requesterId: user.id,
          recipientId: match.matched_user_id,
          contextType: 'borrow',
          item: p.item,
          details,
          text: `🚨 ${user.name} (${user.year}, ${user.branch}) urgently wants to borrow ${p.item} on ${details} and requests to exchange phone numbers. If you approve, both of you can see each other's number.`,
        });
        if (request.created) contactRequestsSent++;
      }
    } else if (!dup) {
      for (const match of matchedRows) {
        const details = `${p.date}, ${p.from}–${p.to}`;
        addNotification(
          match.matched_user_id,
          user.id,
          `${user.name} (${user.year}, ${user.branch}) can lend ${p.item} on ${details}. Request a phone-number exchange if you'd like to arrange it.`,
          { action: 'request_contact', relatedItem: p.item, relatedDetails: details },
        );
      }
    }
    const matches = matchedRows.map(r => ({
      item: r.item, from: r.from_time, to: r.to_time, user: contactIdentity(r),
    }));
    return [201, { matches, created: !dup, contactRequestsSent }];
  });

  route('POST', /^\/api\/wishlists$/, true, ({ user, body }) => {
    const items = strList(body.items, 20, 'Item');
    if (!items.length) throw bad('Add at least one item');
    const budget = intIn(body.budget, 0, 1000000, 'Budget');
    const category = body.category ? oneOf(body.category, CATEGORIES, 'Category') : '';
    const id = Number(q('INSERT INTO wishlists (user_id, items, budget, category) VALUES (?,?,?,?)')
      .run(user.id, JSON.stringify(items), budget, category).lastInsertRowid);
    return [201, { wishlist: { id, items, budget, category } }];
  });
  route('GET', /^\/api\/wishlists$/, true, ({ user }) => ({
    wishlists: q('SELECT * FROM wishlists WHERE user_id = ? ORDER BY id DESC').all(user.id)
      .map(w => ({ id: w.id, items: JSON.parse(w.items), budget: w.budget, category: w.category })),
  }));
  route('DELETE', /^\/api\/wishlists\/(\d+)$/, true, ({ user, params }) => {
    const r = q('DELETE FROM wishlists WHERE id = ? AND user_id = ?').run(Number(params[0]), user.id); // owner-only
    if (!r.changes) throw new HttpError(404, 'Saved list not found');
    return { ok: true };
  });

  route('GET', /^\/api\/notifications$/, true, ({ user }) => {
    attachLegacyBuyRequests(user.id);
    return {
      notifications: q(`SELECT n.id, n.text, n.is_read, n.created_at, n.contact_request_id, n.action,
        n.related_item, n.related_details, actor.name AS actor_name, actor.year AS actor_year,
        actor.branch AS actor_branch, c.requester_id, c.recipient_id, c.context_type,
        c.item AS request_item, c.context_details, c.status AS request_status,
        requester.name AS requester_name, requester.phone AS requester_phone,
        requester.year AS requester_year, requester.branch AS requester_branch,
        recipient.name AS recipient_name, recipient.phone AS recipient_phone,
        recipient.year AS recipient_year, recipient.branch AS recipient_branch
      FROM notifications n
      JOIN users actor ON actor.id = n.seller_id
      LEFT JOIN contact_requests c ON c.id = n.contact_request_id
      LEFT JOIN users requester ON requester.id = c.requester_id
      LEFT JOIN users recipient ON recipient.id = c.recipient_id
      WHERE n.to_user_id = ? ORDER BY n.id DESC`).all(user.id)
      .map(n => {
        const request = n.contact_request_id ? {
          id: n.contact_request_id,
          type: n.context_type,
          item: n.request_item,
          details: n.context_details,
          status: n.request_status,
          canRespond: n.recipient_id === user.id && n.request_status === 'pending',
        } : null;
        const sharedContact = request?.status === 'approved'
          ? user.id === n.requester_id
            ? { name: n.recipient_name, phone: n.recipient_phone, year: n.recipient_year, branch: n.recipient_branch }
            : { name: n.requester_name, phone: n.requester_phone, year: n.requester_year, branch: n.requester_branch }
          : null;
        return {
          id: n.id,
          text: n.text,
          read: !!n.is_read,
          createdAt: n.created_at,
          actor: { name: n.actor_name, year: n.actor_year, branch: n.actor_branch },
          request,
          contact: sharedContact,
          canRequestContact: n.action === 'request_contact',
          relatedItem: n.related_item,
          relatedDetails: n.related_details,
        };
      }),
    };
  });
  route('POST', /^\/api\/notifications\/(\d+)\/contact-request$/, true, ({ user, params }) => {
    const notification = q(`SELECT id, seller_id, related_item, related_details FROM notifications
      WHERE id = ? AND to_user_id = ? AND action = 'request_contact'`).get(Number(params[0]), user.id);
    if (!notification) throw new HttpError(404, 'Contact request action not found');
    const request = createContactRequest({
      requesterId: user.id,
      recipientId: notification.seller_id,
      contextType: 'borrow',
      item: notification.related_item,
      details: notification.related_details,
      text: `${user.name} (${user.year}, ${user.branch}) requests to exchange phone numbers about borrowing ${notification.related_item} on ${notification.related_details}. If you approve, both of you can see each other's number.`,
    });
    q("UPDATE notifications SET action = '' WHERE id = ? AND to_user_id = ?").run(notification.id, user.id);
    return [request.created ? 201 : 200, { ok: true, requestId: request.id, alreadyRequested: !request.created }];
  });
  route('POST', /^\/api\/contact-requests\/(\d+)\/respond$/, true, ({ user, body, params }) => {
    const decision = oneOf(body.decision, ['approve', 'decline'], 'Decision');
    const request = q('SELECT * FROM contact_requests WHERE id = ?').get(Number(params[0]));
    if (!request) throw new HttpError(404, 'Contact request not found');
    if (request.recipient_id !== user.id) throw new HttpError(403, 'Only the requested student can respond');
    if (request.status !== 'pending') throw new HttpError(409, 'This contact request has already been answered');
    const status = decision === 'approve' ? 'approved' : 'declined';
    q("UPDATE contact_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'")
      .run(status, request.id);
    if (request.context_type === 'buy' && request.listing_id !== null) {
      q(`UPDATE buy_requests SET status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE listing_id = ? AND buyer_id = ? AND status = 'pending'`)
        .run(status === 'approved' ? 'accepted' : 'rejected', request.listing_id, request.requester_id);
    }
    const text = status === 'approved'
      ? `Your phone-number exchange request for ${request.item} was approved. Both of you can now see each other's numbers.`
      : `Your phone-number exchange request for ${request.item} was declined.`;
    addNotification(request.requester_id, user.id, text, { contactRequestId: request.id });
    return { ok: true, status };
  });
  route('POST', /^\/api\/notifications\/read$/, true, ({ user }) => {
    q('UPDATE notifications SET is_read = 1 WHERE to_user_id = ?').run(user.id);
    return { ok: true };
  });

  /* ---------- plumbing ---------- */
  const securityHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'",
  };
  const send = (res, status, data, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...securityHeaders });
    res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };

  async function readBody(req) {
    const max = cfg.maxBodyKb * 1024;
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size <= max) chunks.push(c); }
    if (size > max) throw new HttpError(413, 'Request is too large');
    if (!chunks.length) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw bad('Body must be valid JSON'); }
  }

  async function handleApi(req, res, url) {
    const r = routes.find(x => x.method === req.method && x.pattern.test(url.pathname));
    if (!r) {
      if (routes.some(x => x.pattern.test(url.pathname))) throw new HttpError(405, 'Method not allowed');
      throw new HttpError(404, 'Not found');
    }
    let user = null;
    if (r.auth) { // authentication gate
      const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
      const payload = m && verifyToken(m[1], cfg.jwtSecret);
      user = payload && q('SELECT id, name, email, phone, year, branch, hostel FROM users WHERE id = ?').get(payload.sub);
      if (!user || !user.email) throw new HttpError(401, 'Please sign in with an RVCE email account');
    }
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw bad('Body must be a JSON object');
    const out = await r.handler({ user, body, query: url.searchParams, params: url.pathname.match(r.pattern).slice(1), ip: req.socket.remoteAddress });
    Array.isArray(out) ? send(res, out[0], out[1]) : send(res, 200, out);
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.normalize(path.join(cfg.publicDir, rel));
    if (!file.startsWith(cfg.publicDir + path.sep)) throw new HttpError(403, 'Forbidden'); // blocks ../ tricks
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'Not found');
    send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.message });
      else { console.error(e); send(res, 500, { error: 'Something went wrong on our side' }); }
    }
  });

  return { server, db };
}

module.exports = { createApp };
