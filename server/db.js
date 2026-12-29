'use strict';
const { MongoClient, GridFSBucket } = require('mongodb');
const { createRepositories } = require('./repositories');

async function ensureCollection(db, name, schema) {
  const validator = { $jsonSchema: schema };
  try {
    await db.createCollection(name, { validator, validationLevel: 'strict' });
  } catch (error) {
    if (error.code !== 48) throw error;
    await db.command({ collMod: name, validator, validationLevel: 'strict' });
  }
}

async function openDb(cfg, options = {}) {
  if (!cfg.mongoUri || !cfg.mongoDb) throw new Error('MONGODB_URI and MONGODB_DB are required');
  const client = options.client || new MongoClient(cfg.mongoUri, {
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: cfg.nodeEnv === 'test' ? 5 : 20,
  });
  await client.connect();
  const db = client.db(cfg.mongoDb);
  const schemas = {
    users: {
      bsonType: 'object',
      required: ['name', 'year', 'branch', 'hostel', 'passwordHash', 'role', 'createdAt', 'updatedAt'],
      properties: {
        name: { bsonType: 'string', minLength: 2, maxLength: 60 },
        email: { bsonType: 'string', pattern: '^[a-z0-9._%+-]+@rvce\\.edu\\.in$' },
        phone: { bsonType: 'string', pattern: '^[0-9]{10}$' },
        year: { bsonType: 'string', enum: ['1st year', '2nd year', '3rd year', '4th year'] },
        branch: { bsonType: 'string', minLength: 1, maxLength: 30 },
        hostel: { bsonType: 'string', maxLength: 40 },
        passwordHash: { bsonType: 'string' },
        role: { bsonType: 'string', enum: ['student', 'admin'] },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
    listings: {
      bsonType: 'object',
      required: ['sellerId', 'item', 'category', 'price', 'condition', 'bundle', 'status', 'createdAt', 'updatedAt'],
      properties: {
        sellerId: { bsonType: 'objectId' },
        item: { bsonType: 'string', minLength: 2, maxLength: 80 },
        category: { bsonType: 'string', enum: ['Lab gear', 'Tech & gadgets', 'Project components', 'Hostel & transit', 'Study & leisure', 'Other'] },
        price: { bsonType: 'int', minimum: 0, maximum: 100000 },
        condition: { bsonType: 'string', enum: ['Like new', 'Good', 'Used'] },
        bundle: { bsonType: 'array', items: { bsonType: 'string', maxLength: 60 }, maxItems: 12 },
        photoId: { bsonType: 'objectId' },
        status: { bsonType: 'string', enum: ['active', 'reserved', 'sold'] },
        soldAt: { bsonType: 'date' },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
    buyRequests: {
      bsonType: 'object',
      required: ['listingId', 'buyerId', 'sellerId', 'status', 'createdAt', 'updatedAt'],
      properties: {
        listingId: { bsonType: 'objectId' },
        buyerId: { bsonType: 'objectId' },
        sellerId: { bsonType: 'objectId' },
        status: { bsonType: 'string', enum: ['pending', 'accepted', 'rejected'] },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
    borrowPosts: {
      bsonType: 'object',
      required: ['userId', 'type', 'item', 'date', 'fromTime', 'toTime', 'status', 'createdAt', 'updatedAt'],
      properties: {
        userId: { bsonType: 'objectId' },
        type: { bsonType: 'string', enum: ['lender', 'borrower'] },
        item: { bsonType: 'string', minLength: 2, maxLength: 60 },
        date: { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        fromTime: { bsonType: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' },
        toTime: { bsonType: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' },
        status: { bsonType: 'string', enum: ['active', 'closed', 'cancelled'] },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
    contactRequests: {
      bsonType: 'object',
      required: ['requesterId', 'recipientId', 'contextType', 'item', 'contextDetails', 'status', 'createdAt', 'updatedAt'],
      properties: {
        requesterId: { bsonType: 'objectId' },
        recipientId: { bsonType: 'objectId' },
        contextType: { bsonType: 'string', enum: ['buy', 'borrow'] },
        item: { bsonType: 'string' },
        contextDetails: { bsonType: 'string' },
        listingId: { bsonType: ['objectId', 'null'] },
        status: { bsonType: 'string', enum: ['pending', 'approved', 'declined'] },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
    wishlists: {
      bsonType: 'object',
      required: ['userId', 'items', 'budget', 'category', 'createdAt', 'updatedAt'],
      properties: {
        userId: { bsonType: 'objectId' },
        items: { bsonType: 'array', items: { bsonType: 'string', minLength: 1, maxLength: 60 }, maxItems: 20 },
        budget: { bsonType: 'int', minimum: 0, maximum: 1000000 },
        category: { bsonType: 'string', maxLength: 40 },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
    notifications: {
      bsonType: 'object',
      required: ['recipientId', 'actorId', 'text', 'read', 'action', 'relatedItem', 'relatedDetails', 'createdAt', 'updatedAt'],
      properties: {
        recipientId: { bsonType: 'objectId' },
        actorId: { bsonType: 'objectId' },
        text: { bsonType: 'string', maxLength: 1000 },
        read: { bsonType: 'bool' },
        contactRequestId: { bsonType: ['objectId', 'null'] },
        listingId: { bsonType: ['objectId', 'null'] },
        action: { bsonType: 'string' },
        relatedItem: { bsonType: 'string' },
        relatedDetails: { bsonType: 'string' },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
    sales: {
      bsonType: 'object',
      additionalProperties: false,
      required: ['listingId', 'item', 'category', 'price', 'sellerId', 'sellerName', 'sellerYear', 'buyerId', 'buyerName', 'buyerYear', 'soldAt', 'createdAt', 'updatedAt'],
      properties: {
        _id: { bsonType: 'objectId' },
        listingId: { bsonType: 'objectId' },
        item: { bsonType: 'string' },
        category: { bsonType: 'string' },
        price: { bsonType: 'int', minimum: 0 },
        sellerId: { bsonType: 'objectId' },
        sellerName: { bsonType: 'string' },
        sellerYear: { bsonType: 'string' },
        buyerId: { bsonType: 'objectId' },
        buyerName: { bsonType: 'string' },
        buyerYear: { bsonType: 'string' },
        soldAt: { bsonType: 'date' },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
  };
  for (const [name, schema] of Object.entries(schemas)) await ensureCollection(db, name, schema);

  await db.collection('users').createIndex({ email: 1 }, {
    unique: true,
    partialFilterExpression: { email: { $type: 'string' } },
  });
  await db.collection('users').createIndex({ phone: 1 }, {
    unique: true,
    partialFilterExpression: { phone: { $type: 'string' } },
  });
  await db.collection('listings').createIndex({ sellerId: 1 });
  await db.collection('listings').createIndex({ status: 1 });
  await db.collection('listings').createIndex({ createdAt: -1 });
  await db.collection('listings').createIndex({ item: 'text' });
  await db.collection('buyRequests').createIndex({ listingId: 1, buyerId: 1 }, { unique: true });
  await db.collection('buyRequests').createIndex({ sellerId: 1, status: 1, createdAt: -1 });
  await db.collection('borrowPosts').createIndex({ userId: 1, type: 1, date: 1 });
  await db.collection('borrowPosts').createIndex({ status: 1, date: 1 });
  await db.collection('contactRequests').createIndex({ recipientId: 1, status: 1 });
  await db.collection('wishlists').createIndex({ userId: 1, createdAt: -1 });
  await db.collection('notifications').createIndex({ recipientId: 1, createdAt: -1 });
  await db.collection('notifications').createIndex({ listingId: 1 });
  await db.collection('sales').createIndex({ listingId: 1 }, { unique: true });
  await db.collection('sales').createIndex({ soldAt: -1 });
  await db.collection('migrations').createIndex({ name: 1 }, { unique: true });

  const photos = new GridFSBucket(db, { bucketName: 'listingPhotos' });
  return createRepositories({ client, db, photos });
}

module.exports = { openDb };
