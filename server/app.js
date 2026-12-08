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
const publicListing = (r, uid) => ({
  id: r.id, item: r.item, category: r.category, price: r.price, condition: r.condition,
  photo: r.photo, bundle: JSON.parse(r.bundle), createdAt: r.created_at, mine: r.seller_id === uid,
});

function createApp(cfg) {
  const db = openDb(cfg.dbPath);
  const limiter = createLoginLimiter(cfg.loginMaxFailures, cfg.loginWindowMin * 60 * 1000);
  const q = sql => db.prepare(sql);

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
    listings: q('SELECT * FROM listings WHERE seller_id = ? ORDER BY id DESC').all(user.id).map(r => publicListing(r, user.id)),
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
        q('INSERT INTO notifications (to_user_id, seller_id, text) VALUES (?,?,?)')
          .run(w.user_id, user.id, `${l.item} (${rupees(l.price)}) matches your saved list.`);
      }
    }
    return [201, { listing: { id, ...l, photo, mine: true } }];
  });

  route('DELETE', /^\/api\/listings\/(\d+)$/, true, ({ user, params }) => {
    const row = q('SELECT seller_id FROM listings WHERE id = ?').get(Number(params[0]));
    if (!row) throw new HttpError(404, 'Listing not found');
    if (row.seller_id !== user.id) throw new HttpError(403, 'You can only remove your own listings'); // authorization
    q('DELETE FROM listings WHERE id = ?').run(Number(params[0]));
    return { ok: true };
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
        .map(({ sellerId, ...rest }) => rest); // seller contact is included here: the buyer asked for this match
      if (matches.length) total += matches[0].price; else missing.push(item);
      return { item, matches };
    });
    return { groups, total, budget, fits: total <= budget, missing };
  });

  route('POST', /^\/api\/borrow$/, true, ({ user, body }) => {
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
    const matches = q(`SELECT b.*, u.name, u.phone, u.year, u.branch FROM borrow_posts b JOIN users u ON u.id = b.user_id
      WHERE b.type = ? AND b.user_id != ? AND b.date = ?`).all(other, user.id, p.date)
      .filter(r => sameThing(r.item, p.item) &&
        (p.type === 'need' ? r.from_time <= p.from && r.to_time >= p.to : p.from <= r.from_time && p.to >= r.to_time))
      .map(r => ({ item: r.item, from: r.from_time, to: r.to_time, user: contact(r) }));
    return [201, { matches }];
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

  route('GET', /^\/api\/notifications$/, true, ({ user }) => ({
    notifications: q(`SELECT n.id, n.text, n.is_read, n.created_at, u.name, u.phone, u.year, u.branch
      FROM notifications n JOIN users u ON u.id = n.seller_id WHERE n.to_user_id = ? ORDER BY n.id DESC`).all(user.id)
      .map(n => ({ id: n.id, text: n.text, read: !!n.is_read, createdAt: n.created_at, seller: contact(n) })),
  }));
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
