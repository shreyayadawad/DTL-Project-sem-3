'use strict';
/* API + end-to-end tests. Run: npm test  (uses an in-memory database, no setup needed) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/app');
const { openDb } = require('../server/db');
const { seedDemo, removeDemoData } = require('../server/seed');

let app, base;
const cfg = loadConfig({ NODE_ENV: 'test', DB_PATH: ':memory:', LOGIN_MAX_FAILURES: '3' });

before(async () => {
  app = createApp(cfg);
  await new Promise(r => app.server.listen(0, r));
  base = `http://localhost:${app.server.address().port}`;
});
after(() => { app.server.close(); app.db.close(); });

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}
const rvceEmail = phone => `student${phone}@rvce.edu.in`;
const signup = (phone, name = 'Test User', extra = {}) =>
  call('POST', '/api/signup', { name, email: rvceEmail(phone), phone, year: '2nd year', branch: 'CSE', password: 'secret123', ...extra });

/* ---------- environment ---------- */
test('config: production refuses a weak or missing JWT secret', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /JWT_SECRET/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'short' }), /JWT_SECRET/);
  assert.ok(loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40) }));
});
test('config: rejects unknown NODE_ENV and bad numbers', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'staging' }));
  assert.throws(() => loadConfig({ NODE_ENV: 'test', PORT: 'abc' }));
  const production = loadConfig({
    NODE_ENV: 'production',
    PORT: '4317',
    DB_PATH: '/tmp/passiton.db',
    JWT_SECRET: 'x'.repeat(40),
  });
  assert.equal(production.port, 4317);
  assert.equal(production.dbPath, '/tmp/passiton.db');
});
test('demo seed uses unique RVCE email accounts', () => {
  const db = openDb(':memory:');
  try {
    seedDemo(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 5);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE '%@rvce.edu.in'").get().n, 0);
  } finally {
    db.close();
  }
});
test('startup cleanup removes only built-in demo accounts and their linked data', () => {
  const db = openDb(':memory:');
  try {
    seedDemo(db);
    db.prepare('UPDATE users SET phone = ? WHERE email = ?').run('9000000099', 'rohan.k@rvce.edu.in');
    const demoUserCount = db.prepare('SELECT COUNT(*) AS n FROM users WHERE email IN (?,?,?,?,?)')
      .get('rohan.k@rvce.edu.in', 'ananya.s@rvce.edu.in', 'vikram.p@rvce.edu.in', 'sneha.r@rvce.edu.in', 'karthik.m@rvce.edu.in').n;
    const demoSellerId = db.prepare('SELECT id FROM users WHERE email = ?').get('rohan.k@rvce.edu.in').id;
    const demoBuyerId = db.prepare('SELECT id FROM users WHERE email = ?').get('ananya.s@rvce.edu.in').id;
    db.prepare(`INSERT INTO sales (listing_id, item, category, price, seller_id, seller_name, seller_year, buyer_id, buyer_name, buyer_year)
      VALUES (1, 'Demo sale', 'Other', 1, ?, 'Rohan K', '3rd year', ?, 'Ananya S', '2nd year')`)
      .run(demoSellerId, demoBuyerId);
    const realSellerId = Number(db.prepare(`INSERT INTO users (name, email, phone, year, branch, password_hash)
      VALUES ('Real Seller', 'real.seller@rvce.edu.in', '9111111199', '2nd year', 'CSE', 'test-hash')`).run().lastInsertRowid);
    db.prepare(`INSERT INTO listings (seller_id, item, category, price, condition)
      VALUES (?, 'Real item', 'Other', 10, 'Good')`).run(realSellerId);

    assert.equal(removeDemoData(db), 10);
    assert.equal(removeDemoData(db), 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
    assert.equal(db.prepare('SELECT item FROM listings').get().item, 'Real item');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sales').get().n, 0);
    assert.equal(demoUserCount, 5);
  } finally {
    db.close();
  }
});
test('fixture cleanup removes the complete legacy demo set but preserves individual similar listings', () => {
  const db = openDb(':memory:');
  try {
    seedDemo(db);
    const demoEmails = ['rohan.k@rvce.edu.in', 'ananya.s@rvce.edu.in', 'vikram.p@rvce.edu.in', 'sneha.r@rvce.edu.in', 'karthik.m@rvce.edu.in'];
    demoEmails.forEach((email, index) => {
      db.prepare('UPDATE users SET email = ? WHERE email = ?').run(`legacy-demo-${index}@rvce.edu.in`, email);
    });
    const realSellerId = Number(db.prepare(`INSERT INTO users (name, email, phone, year, branch, password_hash)
      VALUES ('Real Seller', 'real.seller@rvce.edu.in', '9111111198', '2nd year', 'CSE', 'test-hash')`).run().lastInsertRowid);
    db.prepare(`INSERT INTO listings (seller_id, item, category, price, condition)
      VALUES (?, 'Mattress', 'Hostel & transit', 650, 'Good')`).run(realSellerId);

    assert.equal(removeDemoData(db), 5);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM listings').get().n, 1);
    assert.equal(db.prepare('SELECT item, price FROM listings').get().item, 'Mattress');
    assert.equal(db.prepare('SELECT price FROM listings').get().price, 650);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 6);
  } finally {
    db.close();
  }
});

/* ---------- authentication ---------- */
test('signup validates input', async () => {
  assert.equal((await signup('123')).status, 400);
  assert.equal((await signup('9111111111', 'A')).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { year: '9th year' })).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { password: '123' })).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { email: 'student@example.com' })).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { email: 'STUDENT@RVCE.EDU.IN' })).status, 201);
});
test('signup works, never returns the password, and rejects duplicates', async () => {
  const r = await signup('9222222222', 'Asha Rao');
  assert.equal(r.status, 201);
  assert.ok(r.data.token);
  assert.equal(r.data.user.email, rvceEmail('9222222222'));
  assert.equal(JSON.stringify(r.data).includes('password'), false);
  assert.equal((await signup('9222222222')).status, 409);
  assert.equal((await signup('9222222200', 'Other User', { email: rvceEmail('9222222222') })).status, 409);
});
test('legacy phone accounts can link an RVCE email without losing saved data', async () => {
  const created = await signup('9222222299', 'Legacy User');
  app.db.prepare('UPDATE users SET email = NULL WHERE phone = ?').run('9222222299');
  assert.equal((await call('GET', '/api/me', null, created.data.token)).status, 401);
  const linked = await signup('9222222299', 'Changed Name', { email: 'legacy.user@rvce.edu.in' });
  assert.equal(linked.status, 200);
  assert.equal(linked.data.user.name, 'Legacy User');
  assert.equal(linked.data.user.email, 'legacy.user@rvce.edu.in');
  assert.equal((await call('POST', '/api/signin', { email: 'legacy.user@rvce.edu.in', password: 'secret123' })).status, 200);
  assert.ok(created.data.token);
});
test('passwords are stored hashed', () => {
  const row = app.db.prepare('SELECT password_hash FROM users WHERE phone = ?').get('9222222222');
  assert.ok(row.password_hash.includes(':'));
  assert.equal(row.password_hash.includes('secret123'), false);
});
test('signin: right password works, wrong password is 401, and repeated failures are rate limited', async () => {
  const email = rvceEmail('9222222222');
  assert.equal((await call('POST', '/api/signin', { email, password: 'secret123' })).status, 200);
  for (let i = 0; i < 3; i++) assert.equal((await call('POST', '/api/signin', { email, password: 'nope' })).status, 401);
  assert.equal((await call('POST', '/api/signin', { email, password: 'secret123' })).status, 429);
  assert.equal((await call('POST', '/api/signin', { email: 'student@example.com', password: 'secret123' })).status, 400);
});
test('protected routes need a valid token', async () => {
  assert.equal((await call('GET', '/api/listings')).status, 401);
  assert.equal((await call('GET', '/api/me', null, 'garbage.token.here')).status, 401);
  const { data } = await signup('9333333333');
  assert.equal((await call('GET', '/api/me', null, data.token)).status, 200);
  const tampered = data.token.slice(0, -3) + 'abc';
  assert.equal((await call('GET', '/api/me', null, tampered)).status, 401);
});

/* ---------- authorization & privacy ---------- */
test('only the owner can delete a listing', async () => {
  const a = (await signup('9444444441', 'Owner One')).data.token;
  const b = (await signup('9444444442', 'Other Two')).data.token;
  const created = await call('POST', '/api/listings', { item: 'Desk lamp', category: 'Hostel & transit', price: 100, condition: 'Good' }, a);
  assert.equal(created.status, 201);
  const id = created.data.listing.id;
  assert.equal((await call('DELETE', `/api/listings/${id}`, null, b)).status, 403);
  assert.equal((await call('DELETE', `/api/listings/${id}`, null, a)).status, 200);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM listings WHERE id = ?').get(id).n, 0);
  assert.equal((await call('DELETE', `/api/listings/${id}`, null, a)).status, 404);
});
test('seller completes a sale for a selected eligible buyer and removes listing data', async () => {
  const seller = await signup('9444444451', 'Seller Sam');
  const acceptedBuyer = await signup('9444444452', 'Buyer Bea');
  const pendingBuyer = await signup('9444444453', 'Buyer Cal');
  const outsider = await signup('9444444454', 'Other User');
  await call('POST', '/api/wishlists', { items: ['desk lamp'], budget: 300 }, pendingBuyer.data.token);
  const created = await call('POST', '/api/listings', {
    item: 'Desk lamp', category: 'Hostel & transit', price: 250, condition: 'Good',
    photo: 'data:image/png;base64,AAAA',
  }, seller.data.token);
  const listingId = created.data.listing.id;
  const acceptedRequest = await call('POST', `/api/listings/${listingId}/buy`, {}, acceptedBuyer.data.token);
  const pendingRequest = await call('POST', `/api/listings/${listingId}/buy`, {}, pendingBuyer.data.token);
  assert.equal(acceptedRequest.status, 201);
  assert.equal(pendingRequest.status, 201);
  assert.equal((await call(
    'POST',
    `/api/contact-requests/${acceptedRequest.data.requestId}/respond`,
    { decision: 'approve' },
    seller.data.token,
  )).status, 200);

  const mine = await call('GET', '/api/listings/mine', null, seller.data.token);
  const listing = mine.data.listings.find(row => row.id === listingId);
  assert.deepEqual(
    listing.buyRequests.map(request => request.status).sort(),
    ['accepted', 'pending'],
  );
  assert.equal((await call('POST', `/api/listings/${listingId}/sold`, {
    buyerId: pendingBuyer.data.user.id,
  }, outsider.data.token)).status, 403);
  assert.equal((await call('POST', `/api/listings/${listingId}/sold`, {
    buyerId: outsider.data.user.id,
  }, seller.data.token)).status, 400);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM sales WHERE listing_id = ?').get(listingId).n, 0);

  const sold = await call('POST', `/api/listings/${listingId}/sold`, {
    buyerId: pendingBuyer.data.user.id,
  }, seller.data.token);
  assert.equal(sold.status, 200);
  const sale = app.db.prepare('SELECT * FROM sales WHERE id = ?').get(sold.data.saleId);
  assert.equal(sale.listing_id, listingId);
  assert.equal(sale.buyer_id, pendingBuyer.data.user.id);
  assert.equal(sale.buyer_name, 'Buyer Cal');
  assert.equal(sale.seller_name, 'Seller Sam');
  assert.equal(sale.item, 'Desk lamp');
  assert.equal(sale.price, 250);
  assert.equal(app.db.prepare('PRAGMA table_info(sales)').all().some(column => column.name === 'photo'), false);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM listings WHERE id = ?').get(listingId).n, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM buy_requests WHERE listing_id = ?').get(listingId).n, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE listing_id = ?').get(listingId).n, 0);
  for (const requestId of [acceptedRequest.data.requestId, pendingRequest.data.requestId]) {
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE contact_request_id = ?').get(requestId).n, 0);
  }
  const buyerNotes = (await call('GET', '/api/notifications', null, pendingBuyer.data.token)).data.notifications;
  assert.equal(buyerNotes.length, 1);
  assert.match(buyerNotes[0].text, /Seller Sam marked Desk lamp as sold to you/);
  assert.equal(JSON.stringify(buyerNotes).includes('9444444451'), false);
  assert.equal((await call('GET', '/api/notifications', null, seller.data.token)).data.notifications.length, 0);
  assert.equal((await call('POST', `/api/listings/${listingId}/sold`, {
    buyerId: pendingBuyer.data.user.id,
  }, seller.data.token)).status, 404);
});
test('browsing shares active listings and matching excludes the signed-in user listings', async () => {
  const seller = (await signup('9555555551', 'Seller Sam')).data.token;
  const buyer = (await signup('9555555552', 'Buyer Bea')).data.token;
  await call('POST', '/api/listings', { item: 'Drafter', category: 'Study & leisure', price: 200, condition: 'Good' }, seller);
  await call('POST', '/api/listings', { item: 'My calculator', category: 'Tech & gadgets', price: 100, condition: 'Good' }, buyer);

  const sellerBrowse = await call('GET', '/api/listings', null, seller);
  assert.deepEqual(sellerBrowse.data.listings.map(listing => listing.item), ['My calculator', 'Drafter']);
  assert.deepEqual(sellerBrowse.data.listings.map(listing => listing.mine), [false, true]);
  const buyerBrowse = await call('GET', '/api/listings', null, buyer);
  assert.deepEqual(buyerBrowse.data.listings.map(listing => listing.item), ['My calculator', 'Drafter']);
  assert.deepEqual(buyerBrowse.data.listings.map(listing => listing.mine), [true, false]);
  assert.equal(JSON.stringify(buyerBrowse.data).includes('9555555551'), false);
  assert.equal(JSON.stringify(buyerBrowse.data).includes('9555555552'), false);

  const match = await call('POST', '/api/match', { items: ['drafter', 'calculator'], budget: 500 }, buyer);
  assert.equal(match.data.groups[0].matches[0].item, 'Drafter');
  assert.equal(match.data.groups[0].matches[0].mine, false);
  assert.equal(match.data.groups[0].matches[0].seller.name, 'Seller Sam');
  assert.equal('phone' in match.data.groups[0].matches[0].seller, false);
  assert.equal(match.data.groups[1].matches.length, 0);
  assert.deepEqual(match.data.missing, ['calculator']);
  assert.equal(JSON.stringify(match.data).includes('9555555551'), false);
});
test('buy request waits for the seller before sharing either phone number', async () => {
  const seller = await signup('9555555591', 'Seller Sal');
  const buyer = await signup('9555555592', 'Buyer Bea');
  const listing = await call('POST', '/api/listings', {
    item: 'Desk lamp', category: 'Hostel & transit', price: 250, condition: 'Good',
  }, seller.data.token);

  const request = await call('POST', `/api/listings/${listing.data.listing.id}/buy`, {}, buyer.data.token);
  assert.equal(request.status, 201);
  const notes = (await call('GET', '/api/notifications', null, seller.data.token)).data.notifications;
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /Buyer Bea \(2nd year, CSE\).*Desk lamp/);
  assert.equal(notes[0].actor.name, 'Buyer Bea');
  assert.equal('phone' in notes[0].actor, false);
  assert.equal(notes[0].contact, null);
  assert.equal(JSON.stringify(notes).includes('9555555592'), false);
  assert.equal(notes[0].request.status, 'pending');
  assert.equal(notes[0].request.canRespond, true);
  assert.equal((await call('GET', '/api/notifications', null, buyer.data.token)).data.notifications.length, 0);
  assert.equal((await call('POST', `/api/contact-requests/${request.data.requestId}/respond`, { decision: 'approve' }, buyer.data.token)).status, 403);

  const approval = await call('POST', `/api/contact-requests/${request.data.requestId}/respond`, { decision: 'approve' }, seller.data.token);
  assert.equal(approval.status, 200);
  assert.equal((await call('POST', `/api/contact-requests/${request.data.requestId}/respond`, { decision: 'decline' }, seller.data.token)).status, 409);

  const buyerNotes = (await call('GET', '/api/notifications', null, buyer.data.token)).data.notifications;
  assert.equal(buyerNotes[0].contact.phone, '9555555591');
  const approvedSellerNote = (await call('GET', '/api/notifications', null, seller.data.token)).data.notifications[0];
  assert.equal(approvedSellerNote.request.status, 'approved');
  assert.equal(approvedSellerNote.contact.phone, '9555555592');

  const duplicate = await call('POST', `/api/listings/${listing.data.listing.id}/buy`, {}, buyer.data.token);
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.alreadyRequested, true);
  assert.equal((await call('GET', '/api/notifications', null, seller.data.token)).data.notifications.length, 1);

  assert.equal((await call('POST', `/api/listings/${listing.data.listing.id}/buy`, {}, seller.data.token)).status, 403);
  assert.equal((await call('POST', '/api/listings/999999/buy', {}, buyer.data.token)).status, 404);
  assert.equal((await call('POST', `/api/listings/${listing.data.listing.id}/buy`, {})).status, 401);
});
test('older buy notifications gain an approval action without creating a duplicate notification', async () => {
  const buyer = await signup('9555555571', 'Buyer Bree');
  const seller = await signup('9555555572', 'Seller Sal');
  await call('POST', '/api/listings', {
    item: 'Storage box', category: 'Hostel & transit', price: 80, condition: 'Good',
  }, seller.data.token);
  const inserted = app.db.prepare('INSERT INTO notifications (to_user_id, seller_id, text) VALUES (?,?,?)')
    .run(
      Number((await call('GET', '/api/me', null, seller.data.token)).data.user.id),
      Number((await call('GET', '/api/me', null, buyer.data.token)).data.user.id),
      'Buyer Bree (2nd year, CSE) wants to buy your Storage box.',
    );

  const legacyAlert = (await call('GET', '/api/notifications', null, seller.data.token)).data.notifications;
  assert.equal(legacyAlert.length, 1);
  assert.equal(legacyAlert[0].id, Number(inserted.lastInsertRowid));
  assert.equal(legacyAlert[0].request.status, 'pending');
  assert.equal(legacyAlert[0].request.canRespond, true);
  assert.equal(legacyAlert[0].contact, null);
  assert.equal((await call('POST', `/api/contact-requests/${legacyAlert[0].request.id}/respond`, { decision: 'approve' }, seller.data.token)).status, 200);
  const approved = (await call('GET', '/api/notifications', null, seller.data.token)).data.notifications;
  assert.equal(approved.length, 1);
  assert.equal(approved[0].contact.phone, '9555555571');
});
test('declining a phone exchange keeps both numbers private', async () => {
  const seller = await signup('9555555581', 'Seller Sue');
  const buyer = await signup('9555555582', 'Buyer Bo');
  const listing = await call('POST', '/api/listings', {
    item: 'Desk fan', category: 'Hostel & transit', price: 100, condition: 'Good',
  }, seller.data.token);
  const request = await call('POST', `/api/listings/${listing.data.listing.id}/buy`, {}, buyer.data.token);
  assert.equal((await call('POST', `/api/contact-requests/${request.data.requestId}/respond`, { decision: 'decline' }, seller.data.token)).status, 200);
  const buyerNotes = (await call('GET', '/api/notifications', null, buyer.data.token)).data.notifications;
  assert.equal(buyerNotes[0].request.status, 'declined');
  assert.equal(buyerNotes[0].contact, null);
  assert.equal(JSON.stringify(buyerNotes).includes('9555555581'), false);
  const sellerNotes = (await call('GET', '/api/notifications', null, seller.data.token)).data.notifications;
  assert.equal(sellerNotes[0].contact, null);
  assert.equal(sellerNotes[0].request.canRespond, false);
});
test('users cannot read or delete other users\' saved lists and alerts', async () => {
  const a = (await signup('9666666661')).data.token;
  const b = (await signup('9666666662')).data.token;
  const w = await call('POST', '/api/wishlists', { items: ['camera'], budget: 100 }, a);
  assert.equal((await call('GET', '/api/wishlists', null, b)).data.wishlists.length, 0);
  assert.equal((await call('DELETE', `/api/wishlists/${w.data.wishlist.id}`, null, b)).status, 404);
  assert.equal((await call('GET', '/api/wishlists', null, a)).data.wishlists.length, 1);
});

/* ---------- input safety ---------- */
test('rejects bad listings, oversized bodies and malformed JSON', async () => {
  const t = (await signup('9777777771')).data.token;
  const base_ = { item: 'Thing', category: 'Other', price: 10, condition: 'Good' };
  assert.equal((await call('POST', '/api/listings', { ...base_, price: -5 }, t)).status, 400);
  assert.equal((await call('POST', '/api/listings', { ...base_, category: 'Weapons' }, t)).status, 400);
  assert.equal((await call('POST', '/api/listings', { ...base_, photo: 'javascript:alert(1)' }, t)).status, 400);
  const huge = await call('POST', '/api/listings', { ...base_, item: 'x'.repeat(2 * 1024 * 1024) }, t);
  assert.equal(huge.status, 413);
  const raw = await fetch(base + '/api/listings', { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: '{not json' });
  assert.equal(raw.status, 400);
});
test('SQL injection attempts are treated as plain text', async () => {
  const t = (await signup('9777777772')).data.token;
  const r = await call('POST', '/api/listings', { item: "x'); DROP TABLE users;--", category: 'Other', price: 1, condition: 'Good' }, t);
  assert.equal(r.status, 201);
  assert.equal((await call('GET', '/api/me', null, t)).status, 200);
});
test('static files are served, with security headers, and path traversal is blocked', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(home.headers.get('content-security-policy'));
  const sneaky = await fetch(base + '/..%2Fserver%2Fconfig.js');
  assert.ok([403, 404].includes(sneaky.status));
});

/* ---------- features ---------- */
test('matching: cheapest first, budget total, bundles, category filter, missing items', async () => {
  const buyer = (await signup('9888888881', 'Kit Buyer')).data.token;
  const seller = (await signup('9888888882', 'Kit Seller')).data.token;
  await call('POST', '/api/listings', { item: 'Lab coat', category: 'Lab gear', price: 150, condition: 'Good' }, seller);
  await call('POST', '/api/listings', { item: 'Lab coat', category: 'Lab gear', price: 0, condition: 'Used' }, seller);
  await call('POST', '/api/listings', { item: 'Starter kit', category: 'Hostel & transit', price: 900, condition: 'Good', bundle: ['bucket', 'mattress'] }, seller);
  const r = (await call('POST', '/api/match', { items: ['lab coat', 'bucket', 'telescope'], budget: 1000 }, buyer)).data;
  assert.deepEqual(r.groups[0].matches.map(m => m.price), [0, 150]);
  assert.equal(r.groups[1].matches[0].item, 'Starter kit');
  assert.equal(r.groups[1].matches[0].mine, false);
  assert.deepEqual(r.missing, ['telescope']);
  assert.equal(r.total, 900);
  assert.equal(r.fits, true);
  const filtered = (await call('POST', '/api/match', { items: ['lab coat'], budget: 10, category: 'Hostel & transit' }, buyer)).data;
  assert.equal(filtered.groups[0].matches.length, 0);
  assert.equal((await call('GET', '/api/listings?free=1', null, buyer)).data.listings.every(l => l.price === 0), true);
});
test('borrow: lender window must cover the borrower\'s slot', async () => {
  const lender = (await signup('9999999991', 'Lena Lender')).data.token;
  const lender2 = (await signup('9999999992', 'Late Lender')).data.token;
  const borrower = (await signup('9999999993', 'Bo Borrower')).data.token;
  await call('POST', '/api/borrow', { type: 'offer', item: 'Lab coat', date: '2026-11-02', from: '10:00', to: '14:00' }, lender);
  await call('POST', '/api/borrow', { type: 'offer', item: 'Lab coat', date: '2026-11-02', from: '12:00', to: '14:00' }, lender2);
  const r = await call('POST', '/api/borrow', { type: 'need', item: 'lab coat', date: '2026-11-02', from: '11:30', to: '13:30' }, borrower);
  assert.equal(r.data.matches.length, 1);
  assert.equal(r.data.matches[0].user.name, 'Lena Lender');
  assert.equal('phone' in r.data.matches[0].user, false);
  assert.equal((await call('POST', '/api/borrow', { type: 'need', item: 'lab coat', date: '2026-11-02', from: '13:30', to: '11:30' }, borrower)).status, 400);
  const again = await call('POST', '/api/borrow', { type: 'need', item: 'lab coat', date: '2026-11-02', from: '11:30', to: '13:30' }, borrower);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM borrow_posts WHERE user_id = (SELECT id FROM users WHERE phone = ?)').get('9999999993').n, 1);
  assert.equal(again.data.matches.length, 1);
});
test('borrow and lend matches require phone-exchange approval before revealing numbers', async () => {
  const lender = await signup('9999999981', 'Lena Lender');
  const borrower = await signup('9999999982', 'Bo Borrower');
  const slot = { item: 'Lab coat', date: '2026-11-03', from: '11:30', to: '13:30' };

  await call('POST', '/api/borrow', { type: 'offer', ...slot }, lender.data.token);
  const need = await call('POST', '/api/borrow', { type: 'need', ...slot }, borrower.data.token);
  assert.equal(need.data.matches.length, 1);
  assert.equal(need.data.contactRequestsSent, 1);
  assert.equal('phone' in need.data.matches[0].user, false);
  const lenderNotes = (await call('GET', '/api/notifications', null, lender.data.token)).data.notifications;
  assert.match(lenderNotes[0].text, /^🚨 .*urgently wants to borrow Lab coat/);
  assert.equal(lenderNotes[0].request.canRespond, true);
  assert.equal(lenderNotes[0].contact, null);
  assert.equal('phone' in lenderNotes[0].actor, false);
  assert.equal(JSON.stringify(lenderNotes).includes('9999999982'), false);
  const borrowerRequestId = lenderNotes[0].request.id;
  assert.equal((await call('POST', `/api/contact-requests/${borrowerRequestId}/respond`, { decision: 'approve' }, lender.data.token)).status, 200);
  const borrowerNotes = (await call('GET', '/api/notifications', null, borrower.data.token)).data.notifications;
  assert.equal(borrowerNotes[0].contact.phone, '9999999981');
  assert.equal((await call('GET', '/api/notifications', null, lender.data.token)).data.notifications[0].contact.phone, '9999999982');

  const duplicate = await call('POST', '/api/borrow', { type: 'need', ...slot }, borrower.data.token);
  assert.equal(duplicate.data.created, false);
  assert.equal((await call('GET', '/api/notifications', null, lender.data.token)).data.notifications.length, 1);

  const borrower2 = await signup('9999999983', 'Bea Borrower');
  const lender2 = await signup('9999999984', 'Sam Lender');
  const secondSlot = { item: 'Calculator', date: '2026-11-04', from: '10:00', to: '12:00' };
  await call('POST', '/api/borrow', { type: 'need', ...secondSlot }, borrower2.data.token);
  const offer = await call('POST', '/api/borrow', { type: 'offer', ...secondSlot }, lender2.data.token);
  assert.equal(offer.data.matches.length, 1);
  const borrower2Notes = (await call('GET', '/api/notifications', null, borrower2.data.token)).data.notifications;
  assert.match(borrower2Notes[0].text, /^Sam Lender .* can lend Calculator/);
  assert.equal(borrower2Notes[0].canRequestContact, true);
  assert.equal(borrower2Notes[0].contact, null);
  assert.equal('phone' in borrower2Notes[0].actor, false);
  assert.equal((await call('POST', `/api/notifications/${borrower2Notes[0].id}/contact-request`, {}, lender.data.token)).status, 404);
  const contactRequest = await call('POST', `/api/notifications/${borrower2Notes[0].id}/contact-request`, {}, borrower2.data.token);
  assert.equal(contactRequest.status, 201);
  const lender2Notes = (await call('GET', '/api/notifications', null, lender2.data.token)).data.notifications;
  assert.equal(lender2Notes[0].request.canRespond, true);
  assert.equal((await call('POST', `/api/contact-requests/${contactRequest.data.requestId}/respond`, { decision: 'invalid' }, lender2.data.token)).status, 400);
  assert.equal((await call('POST', `/api/contact-requests/${contactRequest.data.requestId}/respond`, { decision: 'approve' }, lender2.data.token)).status, 200);
  assert.equal((await call('GET', '/api/notifications', null, borrower2.data.token)).data.notifications[0].contact.phone, '9999999984');
});

/* ---------- end to end ---------- */
test('E2E: alert, shared browse and cross-account matching', async () => {
  const junior = await signup('9100000001', 'Junior Jia');
  const senior = await signup('9100000002', 'Senior Sid');
  assert.equal((await call('GET', '/api/me', null, junior.data.token)).data.user.name, 'Junior Jia');

  const none = (await call('POST', '/api/match', { items: ['arduino uno'], budget: 500 }, junior.data.token)).data;
  assert.deepEqual(none.missing, ['arduino uno']);
  await call('POST', '/api/wishlists', { items: ['arduino uno'], budget: 500, category: 'Project components' }, junior.data.token);
  assert.equal((await call('GET', '/api/notifications', null, junior.data.token)).data.notifications.length, 0);

  // too expensive: no alert
  await call('POST', '/api/listings', { item: 'Arduino Uno', category: 'Project components', price: 900, condition: 'Like new' }, senior.data.token);
  assert.equal((await call('GET', '/api/notifications', null, junior.data.token)).data.notifications.length, 0);
  // within budget: alert
  await call('POST', '/api/listings', { item: 'Arduino Uno R3', category: 'Project components', price: 450, condition: 'Good' }, senior.data.token);
  const notes = (await call('GET', '/api/notifications', null, junior.data.token)).data.notifications;
  assert.equal(notes.length, 1);
  assert.equal(notes[0].read, false);
  assert.equal(notes[0].actor.name, 'Senior Sid');
  assert.equal('phone' in notes[0].actor, false);
  assert.equal(notes[0].contact, null);
  assert.equal((await call('GET', '/api/notifications', null, senior.data.token)).data.notifications.length, 0);

  await call('POST', '/api/notifications/read', {}, junior.data.token);
  assert.equal((await call('GET', '/api/notifications', null, junior.data.token)).data.notifications[0].read, true);

  const finalBrowse = (await call('GET', '/api/listings', null, junior.data.token)).data;
  assert.equal(finalBrowse.listings.some(listing => listing.item === 'Arduino Uno R3' && !listing.mine), true);
  const finalMatch = (await call('POST', '/api/match', { items: ['arduino uno'], budget: 500 }, junior.data.token)).data;
  assert.equal(finalMatch.groups[0].matches[0].item, 'Arduino Uno R3');
  assert.equal(finalMatch.groups[0].matches[0].seller.name, 'Senior Sid');
  assert.equal('phone' in finalMatch.groups[0].matches[0].seller, false);
  assert.deepEqual(finalMatch.missing, []);
});
