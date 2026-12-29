'use strict';
/* Demo data for development. Demo users all have the password "demo1234". */
const { hashPasswordSync } = require('./auth');

const DEMO_USERS = [
  ['Rohan K', 'rohan.k@rvce.edu.in', '9000000001', '3rd year', 'CSE'],
  ['Ananya S', 'ananya.s@rvce.edu.in', '9000000002', '2nd year', 'ECE'],
  ['Vikram P', 'vikram.p@rvce.edu.in', '9000000003', '4th year', 'ME'],
  ['Sneha R', 'sneha.r@rvce.edu.in', '9000000004', '4th year', 'ISE'],
  ['Karthik M', 'karthik.m@rvce.edu.in', '9000000005', '4th year', 'CSE'],
];
const DEMO_LISTINGS = [
  ['Scientific calculator', 'Tech & gadgets', 400, 'Good', '[]'],
  ['Lab coat', 'Lab gear', 0, 'Used', '[]'],
  ['Lab coat', 'Lab gear', 150, 'Like new', '[]'],
  ['Mattress', 'Hostel & transit', 700, 'Good', '[]'],
  ['First-year starter kit', 'Hostel & transit', 1200, 'Good', JSON.stringify(['bucket', 'lab coat', 'drafter', 'scientific calculator'])],
];
const DEMO_ACCOUNT_FILTER = DEMO_USERS.map(() => 'email = ?').join(' OR ');
const DEMO_ACCOUNT_VALUES = DEMO_USERS.map(([, email]) => email);

function seedDemo(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return;
  const hash = hashPasswordSync('demo1234');
  const user = db.prepare('INSERT INTO users (name, email, phone, year, branch, hostel, password_hash) VALUES (?,?,?,?,?,?,?)');
  const ids = DEMO_USERS.map(([n, e, p, y, b]) => Number(user.run(n, e, p, y, b, '', hash).lastInsertRowid));
  const l = db.prepare('INSERT INTO listings (seller_id, item, category, price, condition, bundle) VALUES (?,?,?,?,?,?)');
  l.run(ids[0], 'Scientific calculator', 'Tech & gadgets', 400, 'Good', '[]');
  l.run(ids[1], 'Lab coat', 'Lab gear', 0, 'Used', '[]');
  l.run(ids[2], 'Lab coat', 'Lab gear', 150, 'Like new', '[]');
  l.run(ids[3], 'Mattress', 'Hostel & transit', 700, 'Good', '[]');
  l.run(ids[4], 'First-year starter kit', 'Hostel & transit', 1200, 'Good', JSON.stringify(['bucket', 'lab coat', 'drafter', 'scientific calculator']));
}

function removeDemoData(db) {
  const demoUsers = db.prepare(`SELECT id FROM users WHERE ${DEMO_ACCOUNT_FILTER}`).all(...DEMO_ACCOUNT_VALUES);
  const findListing = db.prepare(`SELECT id, seller_id FROM listings
    WHERE status = 'active' AND item = ? AND category = ? AND price = ? AND condition = ? AND bundle = ?
    ORDER BY id DESC LIMIT 1`);
  const fixtureListings = DEMO_LISTINGS.map(values => findListing.get(...values));
  const fixtureSellerIds = new Set(fixtureListings.filter(Boolean).map(listing => listing.seller_id));
  const fixtureIds = fixtureListings.length === DEMO_LISTINGS.length &&
    fixtureListings.every(Boolean) && fixtureSellerIds.size === DEMO_LISTINGS.length
    ? fixtureListings.map(listing => listing.id)
    : [];
  if (!demoUsers.length && !fixtureIds.length) return 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (fixtureIds.length) {
      db.prepare(`DELETE FROM notifications
        WHERE listing_id IN (?,?,?,?,?)
          OR contact_request_id IN (
            SELECT id FROM contact_requests WHERE listing_id IN (?,?,?,?,?)
          )`).run(...fixtureIds, ...fixtureIds);
      db.prepare('DELETE FROM contact_requests WHERE listing_id IN (?,?,?,?,?)').run(...fixtureIds);
      db.prepare('DELETE FROM sales WHERE listing_id IN (?,?,?,?,?)').run(...fixtureIds);
      db.prepare('DELETE FROM listings WHERE id IN (?,?,?,?,?)').run(...fixtureIds);
    }

    const salesFilter = `seller_id IN (SELECT id FROM users WHERE ${DEMO_ACCOUNT_FILTER})
      OR buyer_id IN (SELECT id FROM users WHERE ${DEMO_ACCOUNT_FILTER})`;
    db.prepare(`DELETE FROM sales WHERE ${salesFilter}`)
      .run(...DEMO_ACCOUNT_VALUES, ...DEMO_ACCOUNT_VALUES);
    const result = db.prepare(`DELETE FROM users WHERE ${DEMO_ACCOUNT_FILTER}`).run(...DEMO_ACCOUNT_VALUES);
    db.exec('COMMIT');
    return Number(result.changes) + fixtureIds.length;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { seedDemo, removeDemoData };
