'use strict';
/* Authentication: password hashing (scrypt), signed tokens (HMAC-SHA256), login rate limiting. */
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const b64 = v => Buffer.from(v).toString('base64url');

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}
function hashPasswordSync(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
async function verifyPassword(password, stored) {
  const [saltHex, keyHex] = String(stored).split(':');
  if (!saltHex || !keyHex) return false;
  const key = await scrypt(password, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(keyHex, 'hex');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

function signToken(payload, secret, ttlHours) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlHours * 3600 };
  const data = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(body))}`;
  return `${data}.${crypto.createHmac('sha256', secret).update(data).digest('base64url')}`;
}
function verifyToken(token, secret) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    return payload.exp > Date.now() / 1000 ? payload : null;
  } catch { return null; }
}

function createLoginLimiter(maxFailures, windowMs) {
  const fails = new Map();
  const recent = key => {
    const now = Date.now();
    const list = (fails.get(key) || []).filter(t => now - t < windowMs);
    fails.set(key, list);
    return list;
  };
  return {
    blocked: key => recent(key).length >= maxFailures,
    fail: key => recent(key).push(Date.now()),
    reset: key => fails.delete(key),
  };
}

module.exports = { hashPassword, hashPasswordSync, verifyPassword, signToken, verifyToken, createLoginLimiter };
