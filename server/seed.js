'use strict';
/* Demo data for development. Demo users all have the password "demo1234". */
const { hashPassword } = require('./auth');
const { objectId } = require('./repositories');

async function seedDemo(db) {
  if (await db.countUsers() > 0) return;
  const passwordHash = await hashPassword('demo1234');
  const users = [
    ['Rohan K', 'rohan.k@rvce.edu.in', '9000000001', '3rd year', 'CSE'],
    ['Ananya S', 'ananya.s@rvce.edu.in', '9000000002', '2nd year', 'ECE'],
    ['Vikram P', 'vikram.p@rvce.edu.in', '9000000003', '4th year', 'ME'],
    ['Sneha R', 'sneha.r@rvce.edu.in', '9000000004', '4th year', 'ISE'],
    ['Karthik M', 'karthik.m@rvce.edu.in', '9000000005', '4th year', 'CSE'],
  ];
  const ids = [];
  for (const [name, email, phone, year, branch] of users) {
    const user = await db.addUser({ name, email, phone, year, branch, hostel: '', passwordHash });
    ids.push(user.id);
  }
  const listings = [
    [0, 'Scientific calculator', 'Tech & gadgets', 400, 'Good', []],
    [1, 'Lab coat', 'Lab gear', 0, 'Used', []],
    [2, 'Lab coat', 'Lab gear', 150, 'Like new', []],
    [3, 'Mattress', 'Hostel & transit', 700, 'Good', []],
    [4, 'First-year starter kit', 'Hostel & transit', 1200, 'Good', ['bucket', 'lab coat', 'drafter', 'scientific calculator']],
  ];
  for (const [seller, item, category, price, condition, bundle] of listings) {
    await db.createListing({
      sellerId: objectId(ids[seller]),
      item,
      category,
      price,
      condition,
      bundle,
      status: 'active',
      photo: '',
    });
  }
}

module.exports = { seedDemo };
