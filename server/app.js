'use strict';
/* HTTP app: routing, validation, authentication check, authorization rules, static files. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./db');
const { objectId } = require('./repositories');
const { hashPassword, verifyPassword, signToken, verifyToken, createLoginLimiter } = require('./auth');

const YEARS = ['1st year', '2nd year', '3rd year', '4th year'];
const CATEGORIES = ['Lab gear', 'Tech & gadgets', 'Project components', 'Hostel & transit', 'Study & leisure', 'Other'];
const CONDITIONS = ['Like new', 'Good', 'Used'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = msg => new HttpError(400, msg);
const noPrivateFields = user => {
  if (!user) return user;
  const { passwordHash, ...safe } = user;
  return safe;
};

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
const listingMatches = (listing, wanted) => sameThing(listing.item, wanted) || listing.bundle.some(item => sameThing(item, wanted));
const rupees = n => (n === 0 ? 'Free' : `₹${n}`);
const ID = '([a-fA-F0-9]{24})';

async function createApp(cfg, options = {}) {
  const db = options.store || await openDb(cfg, options);
  const limiter = createLoginLimiter(cfg.loginMaxFailures, cfg.loginWindowMin * 60 * 1000);
  const routes = [];
  const route = (method, pattern, auth, handler) => routes.push({ method, pattern, auth, handler });

  route('GET', /^\/api\/health$/, false, async () => {
    await db.ping();
    return { ok: true };
  });

  route('POST', /^\/api\/signup$/, false, async ({ body }) => {
    const user = {
      name: str(body.name, 2, 60, 'Name'),
      email: rvceEmail(body.email),
      phone: String(body.phone ?? '').trim(),
      year: oneOf(body.year, YEARS, 'Year'),
      branch: str(body.branch, 1, 30, 'Branch'),
      hostel: String(body.hostel ?? '').trim().slice(0, 40),
    };
    if (!/^\d{10}$/.test(user.phone)) throw bad('Phone must be a 10-digit number');
    const password = String(body.password ?? '');
    if (password.length < 6 || password.length > 100) throw bad('Password must be 6-100 characters');
    if (await db.userByEmail(user.email)) throw new HttpError(409, 'An account with this RVCE email already exists');
    const existing = await db.userByPhone(user.phone);
    if (existing) {
      if (existing.email || !await verifyPassword(password, existing.passwordHash)) {
        throw new HttpError(409, 'An account with this phone number already exists');
      }
      const linked = await db.linkEmail(existing.id, user.email);
      return [200, {
        token: signToken({ sub: linked.id }, cfg.jwtSecret, cfg.tokenTtlHours),
        user: noPrivateFields(linked),
      }];
    }
    try {
      const created = await db.addUser({ ...user, passwordHash: await hashPassword(password) });
      return [201, {
        token: signToken({ sub: created.id }, cfg.jwtSecret, cfg.tokenTtlHours),
        user: noPrivateFields(created),
      }];
    } catch (error) {
      if (error.code === 11000) throw new HttpError(409, 'An account with this RVCE email or phone already exists');
      throw error;
    }
  });

  route('POST', /^\/api\/signin$/, false, async ({ body, ip }) => {
    const email = rvceEmail(body.email);
    const key = `${ip}|${email}`;
    if (limiter.blocked(key)) throw new HttpError(429, 'Too many failed attempts. Try again later.');
    const row = await db.userByEmail(email);
    const ok = row && await verifyPassword(String(body.password ?? ''), row.passwordHash);
    if (!ok) { limiter.fail(key); throw new HttpError(401, 'Email or password is wrong'); }
    limiter.reset(key);
    return {
      token: signToken({ sub: row.id }, cfg.jwtSecret, cfg.tokenTtlHours),
      user: noPrivateFields(row),
    };
  });

  route('GET', /^\/api\/me$/, true, ({ user }) => ({ user: noPrivateFields(user) }));

  route('GET', /^\/api\/listings$/, true, async ({ user, query }) => {
    const listings = await db.listListings({
      category: query.get('category') || '',
      free: query.get('free') === '1',
      viewerId: user.id,
    });
    return { listings: listings.map(({ seller, sellerId, ...listing }) => ({ ...listing, mine: sellerId === user.id })) };
  });

  route('GET', /^\/api\/listings\/mine$/, true, async ({ user }) => ({
    listings: await db.listListings({ sellerId: user.id, viewerId: user.id }),
  }));

  route('POST', /^\/api\/listings$/, true, async ({ user, body }) => {
    const photo = String(body.photo ?? '');
    if (photo && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo) || photo.length > 600000)) {
      throw bad('Photo must be a small JPEG, PNG or WebP image');
    }
    const listing = {
      sellerId: objectId(user.id),
      item: str(body.item, 2, 80, 'Item name'),
      category: oneOf(body.category, CATEGORIES, 'Category'),
      price: intIn(body.price, 0, 100000, 'Price'),
      condition: oneOf(body.condition, CONDITIONS, 'Condition'),
      bundle: strList(body.bundle, 12, 'Bundle item'),
      status: 'active',
      photo,
    };
    const created = await db.createListing(listing);
    await db.notifyMatchingWishlists(created, user.id);
    return [201, { listing: created }];
  });

  route('DELETE', new RegExp(`^/api/listings/${ID}$`), true, async ({ user, params }) => {
    const listing = await db.listingById(params[0]);
    if (!listing) throw new HttpError(404, 'Listing not found');
    if (listing.sellerId.toHexString() !== user.id) throw new HttpError(403, 'You can only remove your own listings');
    await db.removeListing(params[0]);
    return { ok: true };
  });

  route('POST', new RegExp(`^/api/listings/${ID}/sold$`), true, async ({ user, body, params }) => {
    const listing = await db.listingById(params[0]);
    if (!listing || listing.status === 'sold') throw new HttpError(404, 'Listing not found');
    if (listing.sellerId.toHexString() !== user.id) throw new HttpError(403, 'You can only mark your own listing as sold');
    const buyerId = String(body.buyerId ?? '').trim();
    if (!/^[a-f\d]{24}$/i.test(buyerId)) throw bad('Choose a buyer who requested this listing');
    const result = await db.completeSale(params[0], user.id, buyerId);
    if (result.status === 'missing') throw new HttpError(404, 'Listing not found');
    if (result.status === 'buyer-not-eligible') throw bad('That student has no active request for this listing');
    if (result.status === 'already-completed') throw new HttpError(409, 'This listing has already been marked as sold');
    return { ok: true };
  });

  route('POST', new RegExp(`^/api/listings/${ID}/buy$`), true, async ({ user, params }) => {
    const listing = await db.listingById(params[0]);
    if (!listing || listing.status !== 'active') throw new HttpError(404, 'Listing not found');
    if (listing.sellerId.toHexString() === user.id) throw new HttpError(403, 'You cannot request to buy your own listing');
    const purchase = await db.createBuyRequest(listing, user.id);
    const contactRequest = await db.createContactRequest({
      requesterId: user.id,
      recipientId: listing.sellerId.toHexString(),
      contextType: 'buy',
      item: listing.item,
      details: rupees(listing.price),
      listingId: listing._id.toHexString(),
      text: `${user.name} (${user.year}, ${user.branch}) wants to buy your ${listing.item} (${rupees(listing.price)}) and requests to exchange phone numbers. If you approve, both of you can see each other's number.`,
    });
    return [contactRequest.created ? 201 : 200, {
      ok: true,
      requestId: contactRequest.id,
      buyRequestId: purchase.request._id.toHexString(),
      alreadyRequested: !contactRequest.created,
    }];
  });

  route('POST', /^\/api\/match$/, true, async ({ user, body }) => {
    const wanted = strList(body.items, 20, 'Item');
    if (!wanted.length) throw bad('Add at least one item');
    const budget = intIn(body.budget, 0, 1000000, 'Budget');
    const category = body.category ? oneOf(body.category, CATEGORIES, 'Category') : '';
    const all = await db.listListings({ category, viewerId: user.id });
    const candidates = all.filter(listing => listing.sellerId !== user.id);
    let total = 0;
    const missing = [];
    const groups = wanted.map(item => {
      const matches = candidates.filter(listing => listingMatches(listing, item)).sort((a, b) => a.price - b.price)
        .map(({ sellerId, seller, ...listing }) => ({ ...listing, seller }));
      if (matches.length) total += matches[0].price; else missing.push(item);
      return { item, matches };
    });
    return { groups, total, budget, fits: total <= budget, missing };
  });

  route('POST', /^\/api\/borrow$/, true, async ({ user, body }) => {
    const post = {
      type: oneOf(body.type, ['need', 'offer'], 'Type'),
      item: str(body.item, 2, 60, 'Item'),
      date: String(body.date ?? ''),
      fromTime: time(body.from, 'From'),
      toTime: time(body.to, 'Until'),
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(post.date)) throw bad('Date must be YYYY-MM-DD');
    if (post.fromTime >= post.toTime) throw bad('End time must be after start time');
    const kind = post.type === 'need' ? 'borrower' : 'lender';
    const saved = await db.addBorrowPost({ ...post, type: kind, userId: user.id });
    const matches = await db.borrowMatches({ ...post, type: kind, userId: user.id });
    let contactRequestsSent = 0;
    if (kind === 'borrower') {
      for (const match of matches) {
        const details = `${post.date}, ${post.fromTime}–${post.toTime}`;
        const request = await db.createContactRequest({
          requesterId: user.id,
          recipientId: match.userId,
          contextType: 'borrow',
          item: post.item,
          details,
          text: `🚨 ${user.name} (${user.year}, ${user.branch}) urgently wants to borrow ${post.item} on ${details} and requests to exchange phone numbers. If you approve, both of you can see each other's number.`,
        });
        if (request.created) contactRequestsSent++;
      }
    } else if (saved.created) {
      for (const match of matches) {
        const details = `${post.date}, ${post.fromTime}–${post.toTime}`;
        await db.addNotification(
          match.userId,
          user.id,
          `${user.name} (${user.year}, ${user.branch}) can lend ${post.item} on ${details}. Request a phone-number exchange if you'd like to arrange it.`,
          { action: 'request_contact', relatedItem: post.item, relatedDetails: details },
        );
      }
    }
    return [201, {
      matches: matches.map(match => ({ item: match.item, from: match.from, to: match.to, user: match.user })),
      created: saved.created,
      contactRequestsSent,
    }];
  });

  route('POST', /^\/api\/wishlists$/, true, async ({ user, body }) => {
    const items = strList(body.items, 20, 'Item');
    if (!items.length) throw bad('Add at least one item');
    const budget = intIn(body.budget, 0, 1000000, 'Budget');
    const category = body.category ? oneOf(body.category, CATEGORIES, 'Category') : '';
    const wishlist = await db.createWishlist({ userId: user.id, items, budget, category });
    return [201, { wishlist }];
  });
  route('GET', /^\/api\/wishlists$/, true, async ({ user }) => ({
    wishlists: await db.wishlistsFor(user.id),
  }));
  route('DELETE', new RegExp(`^/api/wishlists/${ID}$`), true, async ({ user, params }) => {
    if (!await db.deleteWishlist(params[0], user.id)) throw new HttpError(404, 'Saved list not found');
    return { ok: true };
  });

  route('GET', /^\/api\/notifications$/, true, async ({ user }) => {
    await db.attachLegacyBuyRequests(user.id);
    return { notifications: await db.notificationsFor(user.id) };
  });
  route('POST', new RegExp(`^/api/notifications/${ID}/contact-request$`), true, async ({ user, params }) => {
    const notification = await db.notificationAction(params[0], user.id);
    if (!notification) throw new HttpError(404, 'Contact request action not found');
    const request = await db.createContactRequest({
      requesterId: user.id,
      recipientId: notification.actorId,
      contextType: 'borrow',
      item: notification.relatedItem,
      details: notification.relatedDetails,
      text: `${user.name} (${user.year}, ${user.branch}) requests to exchange phone numbers about borrowing ${notification.relatedItem} on ${notification.relatedDetails}. If you approve, both of you can see each other's number.`,
    });
    await db.clearNotificationAction(notification.id, user.id);
    return [request.created ? 201 : 200, { ok: true, requestId: request.id, alreadyRequested: !request.created }];
  });
  route('POST', new RegExp(`^/api/contact-requests/${ID}/respond$`), true, async ({ user, body, params }) => {
    const decision = oneOf(body.decision, ['approve', 'decline'], 'Decision');
    const request = await db.contactRequestById(params[0]);
    if (!request) throw new HttpError(404, 'Contact request not found');
    if (request.recipientId.toHexString() !== user.id) throw new HttpError(403, 'Only the requested student can respond');
    if (request.status !== 'pending') throw new HttpError(409, 'This contact request has already been answered');
    const status = decision === 'approve' ? 'approved' : 'declined';
    const updated = await db.respondContactRequest(params[0], status);
    if (!updated) throw new HttpError(409, 'This contact request has already been answered');
    const text = status === 'approved'
      ? `Your phone-number exchange request for ${request.item} was approved. Both of you can now see each other's numbers.`
      : `Your phone-number exchange request for ${request.item} was declined.`;
    await db.addNotification(request.requesterId.toHexString(), user.id, text, {
      contactRequestId: params[0],
      listingId: request.listingId?.toHexString(),
      relatedItem: request.item,
    });
    return { ok: true, status };
  });
  route('POST', /^\/api\/notifications\/read$/, true, async ({ user }) => {
    await db.markNotificationsRead(user.id);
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
    for await (const chunk of req) {
      size += chunk.length;
      if (size <= max) chunks.push(chunk);
    }
    if (size > max) throw new HttpError(413, 'Request is too large');
    if (!chunks.length) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw bad('Body must be valid JSON'); }
  }

  async function handleApi(req, res, url) {
    const matchedRoute = routes.find(candidate => candidate.method === req.method && candidate.pattern.test(url.pathname));
    if (!matchedRoute) {
      if (routes.some(candidate => candidate.pattern.test(url.pathname))) throw new HttpError(405, 'Method not allowed');
      throw new HttpError(404, 'Not found');
    }
    let user = null;
    if (matchedRoute.auth) {
      const match = /^Bearer (.+)$/.exec(req.headers.authorization || '');
      const payload = match && verifyToken(match[1], cfg.jwtSecret);
      user = payload && await db.userById(payload.sub);
      if (!user || !user.email) throw new HttpError(401, 'Please sign in with an RVCE email account');
    }
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw bad('Body must be a JSON object');
    const params = url.pathname.match(matchedRoute.pattern).slice(1);
    const out = await matchedRoute.handler({ user, body, query: url.searchParams, params, ip: req.socket.remoteAddress });
    Array.isArray(out) ? send(res, out[0], out[1]) : send(res, 200, out);
  }

  async function handlePhoto(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    const match = /^\/api\/photos\/([a-fA-F0-9]{24})$/.exec(url.pathname);
    if (!match) throw new HttpError(404, 'Not found');
    const photo = await db.photoStream(match[1]);
    if (!photo) throw new HttpError(404, 'Photo not found');
    res.writeHead(200, {
      'Content-Type': photo.contentType,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    });
    if (req.method === 'HEAD') return res.end();
    photo.stream.on('error', error => {
      console.error(error);
      if (!res.headersSent) send(res, 500, { error: 'Could not read the listing photo' });
      else res.destroy(error);
    });
    photo.stream.pipe(res);
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.normalize(path.join(cfg.publicDir, rel));
    if (!file.startsWith(cfg.publicDir + path.sep)) throw new HttpError(403, 'Forbidden');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'Not found');
    send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/photos/')) await handlePhoto(req, res, url);
      else if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else serveStatic(req, res, url);
    } catch (error) {
      if (error instanceof HttpError) send(res, error.status, { error: error.message });
      else {
        console.error(error);
        send(res, 500, { error: 'Something went wrong on our side' });
      }
    }
  });

  return { server, db, close: async () => { server.close(); await db.close(); } };
}

module.exports = { createApp };
