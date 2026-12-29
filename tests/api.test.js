'use strict';
/* API + end-to-end tests. All MongoDB calls use a disposable in-memory server. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/app');
const { openDb } = require('../server/db');
const { readLegacyData } = require('../server/migrate-sqlite');
const { hashPassword } = require('../server/auth');
const { seedDemo } = require('../server/seed');

let app, base, memoryServer, cfg;
before(async () => {
  memoryServer = await MongoMemoryServer.create();
  cfg = loadConfig({
    NODE_ENV: 'test',
    MONGODB_URI: memoryServer.getUri(),
    MONGODB_DB: 'pass_it_on_api_test',
    LOGIN_MAX_FAILURES: '3',
  });
  app = await createApp(cfg);
  await new Promise(resolve => app.server.listen(0, resolve));
  base = `http://localhost:${app.server.address().port}`;
});
after(async () => {
  await new Promise(resolve => app.server.close(resolve));
  await app.db.close();
  await memoryServer.stop();
});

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

test('config: production requires a strong secret and MongoDB settings', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /JWT_SECRET/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'short' }), /JWT_SECRET/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40) }), /MONGODB_URI/);
  assert.throws(() => loadConfig({
    NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), MONGODB_URI: 'mongodb://localhost',
  }), /MONGODB_DB/);
  assert.ok(loadConfig({
    NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40),
    MONGODB_URI: 'mongodb://localhost', MONGODB_DB: 'passiton',
  }));
});
test('config rejects unknown NODE_ENV and bad numbers', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'staging' }));
  assert.throws(() => loadConfig({ NODE_ENV: 'test', PORT: 'abc' }));
});
test('health check confirms the MongoDB connection is responsive', async () => {
  const result = await call('GET', '/api/health');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { ok: true });
});
test('demo seed creates five RVCE accounts and listings in MongoDB', async () => {
  const seedDb = await openDb({ ...cfg, mongoDb: 'pass_it_on_seed_test' });
  try {
    await seedDemo(seedDb);
    assert.equal(await seedDb.countUsers(), 5);
    assert.equal(await seedDb.users.countDocuments({ email: /@rvce\.edu\.in$/ }), 5);
    assert.equal(await seedDb.listings.countDocuments(), 5);
  } finally {
    await seedDb.close();
  }
});

test('signup validates input', async () => {
  assert.equal((await signup('123')).status, 400);
  assert.equal((await signup('9111111111', 'A')).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { year: '9th year' })).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { password: '123' })).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { email: 'student@example.com' })).status, 400);
  assert.equal((await signup('9111111111', 'Valid Name', { email: 'STUDENT@RVCE.EDU.IN' })).status, 201);
});
test('signup works, never returns the password, and rejects duplicate email or phone', async () => {
  const result = await signup('9222222222', 'Asha Rao');
  assert.equal(result.status, 201);
  assert.ok(result.data.token);
  assert.equal(result.data.user.email, rvceEmail('9222222222'));
  assert.equal(JSON.stringify(result.data).includes('password'), false);
  assert.equal((await signup('9222222222')).status, 409);
  assert.equal((await signup('9222222200', 'Other User', { email: rvceEmail('9222222222') })).status, 409);
});
test('legacy phone accounts can link an RVCE email without losing saved data', async () => {
  const created = await signup('9222222299', 'Legacy User');
  const row = await app.db.users.findOne({ phone: '9222222299' });
  await app.db.users.updateOne({ _id: row._id }, { $unset: { email: '' } });
  assert.equal((await call('GET', '/api/me', null, created.data.token)).status, 401);
  const linked = await signup('9222222299', 'Changed Name', { email: 'legacy.user@rvce.edu.in' });
  assert.equal(linked.status, 200);
  assert.equal(linked.data.user.name, 'Legacy User');
  assert.equal(linked.data.user.email, 'legacy.user@rvce.edu.in');
  assert.equal((await call('POST', '/api/signin', { email: 'legacy.user@rvce.edu.in', password: 'secret123' })).status, 200);
  assert.ok(created.data.token);
});
test('passwords are stored hashed', async () => {
  const row = await app.db.userByEmail(rvceEmail('9222222222'));
  assert.ok(row.passwordHash.includes(':'));
  assert.equal(row.passwordHash.includes('secret123'), false);
});
test('signin: right password works, wrong password is 401, repeated failures are rate limited', async () => {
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

test('only the owner can delete a listing', async () => {
  const a = (await signup('9444444441', 'Owner One')).data.token;
  const b = (await signup('9444444442', 'Other Two')).data.token;
  const created = await call('POST', '/api/listings', { item: 'Desk lamp', category: 'Hostel & transit', price: 100, condition: 'Good' }, a);
  assert.equal(created.status, 201);
  const id = created.data.listing.id;
  const listingKey = (await app.db.listingById(id))._id;
  assert.equal((await call('DELETE', `/api/listings/${id}`, null, b)).status, 403);
  assert.equal((await call('DELETE', `/api/listings/${id}`, null, a)).status, 200);
  assert.equal(await app.db.listings.countDocuments({ _id: listingKey }), 0);
  assert.equal((await call('DELETE', `/api/listings/${id}`, null, a)).status, 404);
});
test('seller records the selected buyer, removes listing artifacts, and cannot repeat the sale', async () => {
  const seller = await signup('9444444461', 'Seller Sam');
  const firstBuyer = await signup('9444444462', 'Buyer Bea');
  const chosenBuyer = await signup('9444444463', 'Buyer Cal');
  const listing = await call('POST', '/api/listings', {
    item: 'Desk lamp', category: 'Hostel & transit', price: 100, condition: 'Good',
    photo: 'data:image/jpeg;base64,aGVsbG8=',
  }, seller.data.token);
  const listingId = listing.data.listing.id;
  const listingKey = (await app.db.listingById(listingId))._id;
  const photoId = (await app.db.listingById(listingId)).photoId;
  await call('POST', `/api/listings/${listingId}/buy`, {}, firstBuyer.data.token);
  await call('POST', `/api/listings/${listingId}/buy`, {}, chosenBuyer.data.token);

  const ownListings = await call('GET', '/api/listings/mine', null, seller.data.token);
  const ownListing = ownListings.data.listings.find(item => item.id === listingId);
  assert.equal(ownListing.buyRequests.length, 2);
  assert.ok(ownListing.buyRequests.some(request => request.buyer.name === 'Buyer Bea'));
  assert.ok(ownListing.buyRequests.some(request => request.buyer.name === 'Buyer Cal'));

  const result = await call('POST', `/api/listings/${listingId}/sold`, {
    buyerId: chosenBuyer.data.user.id,
  }, seller.data.token);
  assert.equal(result.status, 200);
  const sale = await app.db.sales.findOne({ listingId: listingKey });
  assert.equal(sale.item, 'Desk lamp');
  assert.equal(sale.price, 100);
  assert.equal(sale.sellerName, 'Seller Sam');
  assert.equal(sale.buyerName, 'Buyer Cal');
  assert.equal(sale.buyerYear, '2nd year');
  assert.equal(Object.hasOwn(sale, 'photo'), false);
  assert.equal(Object.hasOwn(sale, 'photoId'), false);
  assert.equal(await app.db.listings.countDocuments({ _id: listingKey }), 0);
  assert.equal(await app.db.db.collection('listingPhotos.files').countDocuments({ _id: photoId }), 0);
  assert.equal(await app.db.notifications.countDocuments({ listingId: listingKey }), 0);
  assert.equal(await app.db.buyRequests.countDocuments({ listingId: listingKey, status: 'rejected' }), 1);
  assert.equal(await app.db.buyRequests.countDocuments({ listingId: listingKey, status: 'accepted' }), 1);

  const buyerNotifications = (await call('GET', '/api/notifications', null, chosenBuyer.data.token)).data.notifications;
  const saleNotification = buyerNotifications.find(notification => /marked Desk lamp as sold to you/.test(notification.text));
  assert.ok(saleNotification);
  assert.equal(saleNotification.contact, null);
  assert.equal('phone' in saleNotification.actor, false);
  assert.equal(JSON.stringify(saleNotification).includes('9444444461'), false);
  assert.equal((await call('GET', '/api/notifications', null, firstBuyer.data.token)).data.notifications.length, 0);
  assert.equal((await call('POST', `/api/listings/${listingId}/sold`, {
    buyerId: chosenBuyer.data.user.id,
  }, seller.data.token)).status, 404);
});
test('only the listing owner can record a sale', async () => {
  const seller = await signup('9444444471', 'Seller Sue');
  const buyer = await signup('9444444472', 'Buyer Bo');
  const other = await signup('9444444473', 'Other Ollie');
  const listing = await call('POST', '/api/listings', {
    item: 'Desk fan', category: 'Hostel & transit', price: 80, condition: 'Good',
  }, seller.data.token);
  const listingKey = (await app.db.listingById(listing.data.listing.id))._id;
  await call('POST', `/api/listings/${listing.data.listing.id}/buy`, {}, buyer.data.token);
  assert.equal((await call('POST', `/api/listings/${listing.data.listing.id}/sold`, {
    buyerId: 'f'.repeat(24),
  }, seller.data.token)).status, 400);
  const result = await call('POST', `/api/listings/${listing.data.listing.id}/sold`, {
    buyerId: buyer.data.user.id,
  }, other.data.token);
  assert.equal(result.status, 403);
  assert.ok(await app.db.listingById(listing.data.listing.id));
  assert.equal(await app.db.sales.countDocuments({ listingId: listingKey }), 0);
});
test('listing photos are stored in GridFS and removed with their listing', async () => {
  const owner = (await signup('9444444491', 'Photo Owner')).data.token;
  const created = await call('POST', '/api/listings', {
    item: 'Desk lamp', category: 'Hostel & transit', price: 100, condition: 'Good',
    photo: 'data:image/jpeg;base64,aGVsbG8=',
  }, owner);
  assert.equal(created.status, 201);
  const photoUrl = created.data.listing.photo;
  const response = await fetch(base + photoUrl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(await response.text(), 'hello');
  assert.equal((await call('DELETE', `/api/listings/${created.data.listing.id}`, null, owner)).status, 200);
  assert.equal((await fetch(base + photoUrl)).status, 404);
});
test('browsing and purchase matches hide seller email and phone numbers but show identity', async () => {
  const seller = (await signup('9555555551', 'Seller Sam')).data.token;
  const buyer = (await signup('9555555552', 'Buyer Bea')).data.token;
  await call('POST', '/api/listings', { item: 'Drafter', category: 'Study & leisure', price: 200, condition: 'Good' }, seller);
  const browse = await call('GET', '/api/listings', null, buyer);
  assert.equal(JSON.stringify(browse.data).includes('9555555551'), false);
  assert.equal(JSON.stringify(browse.data).includes('seller.sam'), false);
  const match = await call('POST', '/api/match', { items: ['drafter'], budget: 500 }, buyer);
  assert.equal(match.data.groups[0].matches[0].seller.name, 'Seller Sam');
  assert.equal(match.data.groups[0].matches[0].seller.year, '2nd year');
  assert.equal('phone' in match.data.groups[0].matches[0].seller, false);
  assert.equal('email' in match.data.groups[0].matches[0].seller, false);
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
  assert.equal((await call('POST', `/api/listings/${'f'.repeat(24)}/buy`, {}, buyer.data.token)).status, 404);
  assert.equal((await call('POST', `/api/listings/${listing.data.listing.id}/buy`, {})).status, 401);
  assert.equal(await app.db.buyRequests.countDocuments({ listingId: (await app.db.listingById(listing.data.listing.id))._id }), 1);
});
test('older buy notifications gain an approval action without duplicating notifications', async () => {
  const buyer = await signup('9555555571', 'Buyer Bree');
  const seller = await signup('9555555572', 'Seller Sal');
  const listing = await call('POST', '/api/listings', {
    item: 'Storage box', category: 'Hostel & transit', price: 80, condition: 'Good',
  }, seller.data.token);
  const sellerUser = (await call('GET', '/api/me', null, seller.data.token)).data.user;
  const buyerUser = (await call('GET', '/api/me', null, buyer.data.token)).data.user;
  const legacyId = await app.db.addNotification(sellerUser.id, buyerUser.id, 'Buyer Bree (2nd year, CSE) wants to buy your Storage box.');

  const legacyAlert = (await call('GET', '/api/notifications', null, seller.data.token)).data.notifications;
  assert.equal(legacyAlert.length, 1);
  assert.equal(legacyAlert[0].id, legacyId);
  assert.equal(legacyAlert[0].request.status, 'pending');
  assert.equal(legacyAlert[0].request.canRespond, true);
  assert.equal(legacyAlert[0].contact, null);
  assert.equal((await call('POST', `/api/contact-requests/${legacyAlert[0].request.id}/respond`, { decision: 'approve' }, seller.data.token)).status, 200);
  assert.equal((await call('GET', '/api/notifications', null, seller.data.token)).data.notifications[0].contact.phone, '9555555571');
  assert.equal(listing.status, 201);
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
test('users cannot read or delete other users’ saved lists and alerts', async () => {
  const a = (await signup('9666666661')).data.token;
  const b = (await signup('9666666662')).data.token;
  const wish = await call('POST', '/api/wishlists', { items: ['camera'], budget: 100 }, a);
  assert.equal((await call('GET', '/api/wishlists', null, b)).data.wishlists.length, 0);
  assert.equal((await call('DELETE', `/api/wishlists/${wish.data.wishlist.id}`, null, b)).status, 404);
  assert.equal((await call('GET', '/api/wishlists', null, a)).data.wishlists.length, 1);
});

test('rejects bad listings, oversized bodies and malformed JSON', async () => {
  const token = (await signup('9777777771')).data.token;
  const listing = { item: 'Thing', category: 'Other', price: 10, condition: 'Good' };
  assert.equal((await call('POST', '/api/listings', { ...listing, price: -5 }, token)).status, 400);
  assert.equal((await call('POST', '/api/listings', { ...listing, category: 'Weapons' }, token)).status, 400);
  assert.equal((await call('POST', '/api/listings', { ...listing, photo: 'javascript:alert(1)' }, token)).status, 400);
  const huge = await call('POST', '/api/listings', { ...listing, item: 'x'.repeat(2 * 1024 * 1024) }, token);
  assert.equal(huge.status, 413);
  const raw = await fetch(base + '/api/listings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(raw.status, 400);
});
test('untrusted query-like input is treated as plain text', async () => {
  const token = (await signup('9777777772')).data.token;
  const result = await call('POST', '/api/listings', {
    item: "x'); DROP TABLE users;--", category: 'Other', price: 1, condition: 'Good',
  }, token);
  assert.equal(result.status, 201);
  assert.equal((await call('GET', '/api/me', null, token)).status, 200);
});
test('static files are served with security headers and path traversal is blocked', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(home.headers.get('content-security-policy'));
  const sneaky = await fetch(base + '/..%2Fserver%2Fconfig.js');
  assert.ok([403, 404].includes(sneaky.status));
});

test('matching: cheapest first, budget total, bundles, category filter, missing items', async () => {
  const seller1 = (await signup('9888888881', 'Kit Seller')).data.token;
  const seller2 = (await signup('9888888882', 'Coat Seller')).data.token;
  const buyer = (await signup('9888888883', 'Junior Jay')).data.token;
  await call('POST', '/api/listings', { item: 'Lab coat', category: 'Lab gear', price: 150, condition: 'Good' }, seller2);
  await call('POST', '/api/listings', { item: 'Lab coat', category: 'Lab gear', price: 0, condition: 'Used' }, seller1);
  await call('POST', '/api/listings', { item: 'Starter kit', category: 'Hostel & transit', price: 900, condition: 'Good', bundle: ['bucket', 'mattress'] }, seller1);
  const result = (await call('POST', '/api/match', { items: ['lab coat', 'bucket', 'telescope'], budget: 1000 }, buyer)).data;
  assert.deepEqual(result.groups[0].matches.map(match => match.price), [0, 150]);
  assert.equal(result.groups[1].matches[0].item, 'Starter kit');
  assert.deepEqual(result.missing, ['telescope']);
  assert.equal(result.total, 900);
  assert.equal(result.fits, true);
  const filtered = (await call('POST', '/api/match', {
    items: ['lab coat'], budget: 10, category: 'Hostel & transit',
  }, buyer)).data;
  assert.equal(filtered.groups[0].matches.length, 0);
  assert.equal((await call('GET', '/api/listings?free=1', null, buyer)).data.listings.every(listing => listing.price === 0), true);
});
test('borrow: lender window must cover the borrower’s slot and duplicates are prevented', async () => {
  const lender = (await signup('9999999991', 'Lena Lender')).data.token;
  const lender2 = (await signup('9999999992', 'Late Lender')).data.token;
  const borrower = await signup('9999999993', 'Bo Borrower');
  await call('POST', '/api/borrow', { type: 'offer', item: 'Lab coat', date: '2026-11-02', from: '10:00', to: '14:00' }, lender);
  await call('POST', '/api/borrow', { type: 'offer', item: 'Lab coat', date: '2026-11-02', from: '12:00', to: '14:00' }, lender2);
  const result = await call('POST', '/api/borrow', { type: 'need', item: 'lab coat', date: '2026-11-02', from: '11:30', to: '13:30' }, borrower.data.token);
  assert.equal(result.data.matches.length, 1);
  assert.equal(result.data.matches[0].user.name, 'Lena Lender');
  assert.equal('phone' in result.data.matches[0].user, false);
  assert.equal((await call('POST', '/api/borrow', { type: 'need', item: 'lab coat', date: '2026-11-02', from: '13:30', to: '11:30' }, borrower.data.token)).status, 400);
  const again = await call('POST', '/api/borrow', { type: 'need', item: 'lab coat', date: '2026-11-02', from: '11:30', to: '13:30' }, borrower.data.token);
  assert.equal(await app.db.borrowPosts.countDocuments({ userId: (await app.db.users.findOne({ phone: '9999999993' }))._id }), 1);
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
test('SQLite migration copies relations and photos into MongoDB only once', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(`
      CREATE TABLE users (id INTEGER, name TEXT, email TEXT, phone TEXT, year TEXT, branch TEXT, hostel TEXT, password_hash TEXT, created_at TEXT);
      CREATE TABLE listings (id INTEGER, seller_id INTEGER, item TEXT, category TEXT, price INTEGER, condition TEXT, photo TEXT, bundle TEXT, status TEXT, created_at TEXT);
      CREATE TABLE borrow_posts (id INTEGER, user_id INTEGER, type TEXT, item TEXT, date TEXT, from_time TEXT, to_time TEXT, created_at TEXT);
      CREATE TABLE wishlists (id INTEGER, user_id INTEGER, items TEXT, budget INTEGER, category TEXT, created_at TEXT);
      CREATE TABLE contact_requests (id INTEGER, requester_id INTEGER, recipient_id INTEGER, context_type TEXT, item TEXT, context_details TEXT, listing_id INTEGER, status TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE notifications (id INTEGER, to_user_id INTEGER, seller_id INTEGER, text TEXT, is_read INTEGER, created_at TEXT, contact_request_id INTEGER, action TEXT, related_item TEXT, related_details TEXT);
      INSERT INTO users VALUES (1, 'Legacy Seller', 'SELLER@RVCE.EDU.IN', '9000000011', '3rd year', 'CSE', '', 'salt:hash', '2026-01-02 03:04:05');
      INSERT INTO users VALUES (2, 'Legacy Buyer', 'buyer@rvce.edu.in', '9000000012', '2nd year', 'ECE', '', 'salt:hash', '2026-01-02 03:04:05');
      INSERT INTO listings VALUES (9, 1, 'Legacy lamp', 'Other', 20, 'Good', 'data:image/jpeg;base64,aGVsbG8=', '[]', 'active', '2026-01-02 03:04:05');
      INSERT INTO borrow_posts VALUES (7, 2, 'offer', 'Lab coat', '2026-11-01', '10:00', '12:00', '2026-01-02 03:04:05');
      INSERT INTO wishlists VALUES (5, 2, '["lamp"]', 100, '', '2026-01-02 03:04:05');
      INSERT INTO contact_requests VALUES (3, 2, 1, 'buy', 'Legacy lamp', 'Free', 9, 'declined', '2026-01-02 03:04:05', '2026-01-02 03:04:06');
      INSERT INTO contact_requests VALUES (6, 2, 1, 'buy', 'Legacy lamp', 'Free', 9, 'approved', '2026-01-02 03:04:07', '2026-01-02 03:04:08');
      INSERT INTO notifications VALUES (4, 1, 2, 'Buyer asks', 0, '2026-01-02 03:04:05', 3, '', '', '');
    `);
    const data = readLegacyData(sqlite);
    const migrated = await app.db.importLegacy(data);
    assert.equal(migrated.migrated, true);
    assert.equal(await app.db.users.countDocuments({ email: 'seller@rvce.edu.in' }), 1);
    const listing = await app.db.listings.findOne({ item: 'Legacy lamp' });
    const migratedBuyer = await app.db.users.findOne({ email: 'buyer@rvce.edu.in' });
    assert.ok(listing.photoId);
    assert.equal((await app.db.photoStream(listing.photoId.toHexString())).contentType, 'image/jpeg');
    assert.equal(await app.db.borrowPosts.countDocuments({ userId: migratedBuyer._id, type: 'lender', item: 'Lab coat' }), 1);
    assert.equal(await app.db.buyRequests.countDocuments({ listingId: listing._id, status: 'accepted' }), 1);
    assert.equal(await app.db.contactRequests.countDocuments({ item: 'Legacy lamp' }), 2);
    assert.equal(await app.db.wishlists.countDocuments({ userId: migratedBuyer._id, budget: 100 }), 1);
    assert.equal((await app.db.notifications.findOne({ text: 'Buyer asks' })).listingId.toHexString(), listing._id.toHexString());
    assert.equal((await app.db.importLegacy(data)).alreadyMigrated, true);
    assert.equal(await app.db.users.countDocuments({ email: 'seller@rvce.edu.in' }), 1);
  } finally {
    sqlite.close();
  }
});
test('E2E: saved list matches show seller identity without private details', async () => {
  const junior = await signup('9100000001', 'Junior Jia');
  const senior = await signup('9100000002', 'Senior Sid');
  assert.equal((await call('GET', '/api/me', null, junior.data.token)).data.user.name, 'Junior Jia');

  const none = (await call('POST', '/api/match', { items: ['arduino uno'], budget: 500 }, junior.data.token)).data;
  assert.deepEqual(none.missing, ['arduino uno']);
  await call('POST', '/api/wishlists', { items: ['arduino uno'], budget: 500, category: 'Project components' }, junior.data.token);
  assert.equal((await call('GET', '/api/notifications', null, junior.data.token)).data.notifications.length, 0);

  await call('POST', '/api/listings', { item: 'Arduino Uno', category: 'Project components', price: 900, condition: 'Like new' }, senior.data.token);
  assert.equal((await call('GET', '/api/notifications', null, junior.data.token)).data.notifications.length, 0);
  await call('POST', '/api/listings', { item: 'Arduino Uno R3', category: 'Project components', price: 450, condition: 'Good' }, senior.data.token);
  const notes = (await call('GET', '/api/notifications', null, junior.data.token)).data.notifications;
  assert.equal(notes.length, 1);
  assert.equal(notes[0].read, false);
  assert.equal(notes[0].actor.name, 'Senior Sid');
  assert.equal('phone' in notes[0].actor, false);
  assert.equal('email' in notes[0].actor, false);
  assert.equal(notes[0].contact, null);
  assert.equal((await call('GET', '/api/notifications', null, senior.data.token)).data.notifications.length, 0);

  await call('POST', '/api/notifications/read', {}, junior.data.token);
  assert.equal((await call('GET', '/api/notifications', null, junior.data.token)).data.notifications[0].read, true);
  const final = (await call('POST', '/api/match', { items: ['arduino uno'], budget: 500 }, junior.data.token)).data;
  assert.equal(final.fits, true);
  assert.equal(final.groups[0].matches[0].seller.name, 'Senior Sid');
  assert.equal('phone' in final.groups[0].matches[0].seller, false);
});
