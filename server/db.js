'use strict';
/* Database: SQLite via Node's built-in node:sqlite. Parameterised queries only (no string-built SQL). */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT NOT NULL UNIQUE,
  year TEXT NOT NULL,
  branch TEXT NOT NULL,
  hostel TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  category TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  condition TEXT NOT NULL,
  photo TEXT NOT NULL DEFAULT '',
  bundle TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS borrow_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('need','offer')),
  item TEXT NOT NULL,
  date TEXT NOT NULL,
  from_time TEXT NOT NULL,
  to_time TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS wishlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  items TEXT NOT NULL,
  budget INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS contact_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context_type TEXT NOT NULL CHECK (context_type IN ('buy','borrow')),
  item TEXT NOT NULL,
  context_details TEXT NOT NULL DEFAULT '',
  listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS buy_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (listing_id, buyer_id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  contact_request_id INTEGER REFERENCES contact_requests(id) ON DELETE SET NULL,
  action TEXT NOT NULL DEFAULT '',
  related_item TEXT NOT NULL DEFAULT '',
  related_details TEXT NOT NULL DEFAULT '',
  listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL,
  item TEXT NOT NULL,
  category TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  seller_name TEXT NOT NULL,
  seller_year TEXT NOT NULL,
  buyer_id INTEGER NOT NULL REFERENCES users(id),
  buyer_name TEXT NOT NULL,
  buyer_year TEXT NOT NULL,
  sold_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_listings_seller ON listings(seller_id);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notifications(to_user_id);
CREATE INDEX IF NOT EXISTS idx_contact_requests_recipient ON contact_requests(recipient_id, status);
CREATE INDEX IF NOT EXISTS idx_buy_requests_listing_status ON buy_requests(listing_id, status);
CREATE INDEX IF NOT EXISTS idx_sales_sold_at ON sales(sold_at);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some(column => column.name === 'email')) {
    db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  }
  const notificationColumns = new Set(db.prepare('PRAGMA table_info(notifications)').all().map(column => column.name));
  if (!notificationColumns.has('contact_request_id')) {
    db.exec('ALTER TABLE notifications ADD COLUMN contact_request_id INTEGER REFERENCES contact_requests(id) ON DELETE SET NULL');
  }
  if (!notificationColumns.has('action')) {
    db.exec("ALTER TABLE notifications ADD COLUMN action TEXT NOT NULL DEFAULT ''");
  }
  if (!notificationColumns.has('related_item')) {
    db.exec("ALTER TABLE notifications ADD COLUMN related_item TEXT NOT NULL DEFAULT ''");
  }
  if (!notificationColumns.has('related_details')) {
    db.exec("ALTER TABLE notifications ADD COLUMN related_details TEXT NOT NULL DEFAULT ''");
  }
  if (!notificationColumns.has('listing_id')) {
    db.exec('ALTER TABLE notifications ADD COLUMN listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_notifications_listing ON notifications(listing_id);
    PRAGMA secure_delete = ON;
  `);
  db.exec(`
    UPDATE notifications
    SET listing_id = (
      SELECT listing_id FROM contact_requests WHERE contact_requests.id = notifications.contact_request_id
    )
    WHERE listing_id IS NULL AND contact_request_id IS NOT NULL;
    INSERT INTO buy_requests (listing_id, buyer_id, seller_id, status, created_at, updated_at)
    SELECT c.listing_id, c.requester_id, c.recipient_id,
      CASE c.status WHEN 'approved' THEN 'accepted' WHEN 'declined' THEN 'rejected' ELSE 'pending' END,
      c.created_at, c.updated_at
    FROM contact_requests c
    WHERE c.context_type = 'buy' AND c.listing_id IS NOT NULL
      AND c.id = (
        SELECT MAX(latest.id) FROM contact_requests latest
        WHERE latest.context_type = 'buy' AND latest.listing_id = c.listing_id
          AND latest.requester_id = c.requester_id
      )
    ON CONFLICT(listing_id, buyer_id) DO UPDATE SET
      seller_id = excluded.seller_id,
      status = excluded.status,
      updated_at = excluded.updated_at;
  `);
  return db;
}

module.exports = { openDb };
