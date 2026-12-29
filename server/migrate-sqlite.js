'use strict';
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { loadConfig } = require('./config');
const { openDb } = require('./db');

function readTable(sqlite, table) {
  const found = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  return found ? sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all() : [];
}

function readLegacyData(sqlite) {
  return {
    users: readTable(sqlite, 'users').map(row => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      year: row.year,
      branch: row.branch,
      hostel: row.hostel,
      password_hash: row.password_hash,
      created_at: row.created_at,
    })),
    listings: readTable(sqlite, 'listings').map(row => ({
      id: row.id,
      seller_id: row.seller_id,
      item: row.item,
      category: row.category,
      price: row.price,
      condition: row.condition,
      photo: row.photo,
      bundle: row.bundle,
      status: row.status,
      created_at: row.created_at,
    })),
    borrowPosts: readTable(sqlite, 'borrow_posts').map(row => ({
      id: row.id,
      user_id: row.user_id,
      type: row.type,
      item: row.item,
      date: row.date,
      from_time: row.from_time,
      to_time: row.to_time,
      created_at: row.created_at,
    })),
    wishlists: readTable(sqlite, 'wishlists').map(row => ({
      id: row.id,
      user_id: row.user_id,
      items: row.items,
      budget: row.budget,
      category: row.category,
      created_at: row.created_at,
    })),
    contactRequests: readTable(sqlite, 'contact_requests').map(row => ({
      id: row.id,
      requester_id: row.requester_id,
      recipient_id: row.recipient_id,
      context_type: row.context_type,
      item: row.item,
      context_details: row.context_details,
      listing_id: row.listing_id,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
    })),
    notifications: readTable(sqlite, 'notifications').map(row => ({
      id: row.id,
      to_user_id: row.to_user_id,
      seller_id: row.seller_id,
      text: row.text,
      is_read: row.is_read,
      created_at: row.created_at,
      contact_request_id: row.contact_request_id,
      action: row.action,
      related_item: row.related_item,
      related_details: row.related_details,
    })),
  };
}

async function main() {
  const cfg = loadConfig();
  if (!fs.existsSync(cfg.sqliteMigrationPath)) {
    throw new Error(`SQLite source database not found: ${cfg.sqliteMigrationPath}`);
  }
  const sqlite = new DatabaseSync(cfg.sqliteMigrationPath, { readOnly: true });
  let mongo;
  try {
    const data = readLegacyData(sqlite);
    mongo = await openDb(cfg);
    const result = await mongo.importLegacy(data);
    console.log(result.alreadyMigrated
      ? 'SQLite data was already migrated; no changes made.'
      : `Migrated ${result.users} users and ${result.listings} listings to MongoDB.`);
  } finally {
    sqlite.close();
    if (mongo) await mongo.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { readLegacyData };
