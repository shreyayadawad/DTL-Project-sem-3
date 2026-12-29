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
const DEMO_ACCOUNT_FILTER = DEMO_USERS.map(() => '(email = ? AND phone = ?)').join(' OR ');
const DEMO_ACCOUNT_VALUES = DEMO_USERS.flatMap(([, email, phone]) => [email, phone]);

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
  const exists = db.prepare(`SELECT 1 FROM users WHERE ${DEMO_ACCOUNT_FILTER} LIMIT 1`).get(...DEMO_ACCOUNT_VALUES);
  if (!exists) return 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    const salesFilter = `seller_id IN (SELECT id FROM users WHERE ${DEMO_ACCOUNT_FILTER})
      OR buyer_id IN (SELECT id FROM users WHERE ${DEMO_ACCOUNT_FILTER})`;
    db.prepare(`DELETE FROM sales WHERE ${salesFilter}`)
      .run(...DEMO_ACCOUNT_VALUES, ...DEMO_ACCOUNT_VALUES);
    const result = db.prepare(`DELETE FROM users WHERE ${DEMO_ACCOUNT_FILTER}`).run(...DEMO_ACCOUNT_VALUES);
    db.exec('COMMIT');
    return Number(result.changes);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { seedDemo, removeDemoData };
