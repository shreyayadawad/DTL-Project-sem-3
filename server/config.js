'use strict';
/* Environment definition: reads .env (if present), validates, returns one frozen config object. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');

function loadEnvFile(file, env) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*([^#]*?)\s*(?:#.*)?$/);
    if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function int(value, fallback, name, min = 1) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer >= ${min}`);
  return n;
}

function loadConfig(env = process.env) {
  if (env === process.env) loadEnvFile(path.join(ROOT, '.env'), env);

  const nodeEnv = env.NODE_ENV || 'development';
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    throw new Error('NODE_ENV must be development, test or production');
  }

  let secret = env.JWT_SECRET;
  if (nodeEnv === 'production') {
    if (!secret || secret === 'change-me' || secret.length < 32) {
      throw new Error('JWT_SECRET must be set to 32+ random characters in production');
    }
    if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required in production');
    if (!env.MONGODB_DB) throw new Error('MONGODB_DB is required in production');
  } else if (!secret || secret === 'change-me') {
    secret = crypto.randomBytes(32).toString('hex'); // dev/test only: sessions reset on restart
  }

  return Object.freeze({
    nodeEnv,
    port: int(env.PORT, 3000, 'PORT', 0),
    mongoUri: env.MONGODB_URI || (nodeEnv === 'development' ? 'mongodb://127.0.0.1:27017' : ''),
    mongoDb: env.MONGODB_DB || (nodeEnv === 'development' ? 'pass_it_on' : ''),
    sqliteMigrationPath: env.SQLITE_MIGRATION_PATH || env.DB_PATH || path.join(ROOT, 'data', 'passiton.db'),
    jwtSecret: secret,
    tokenTtlHours: int(env.TOKEN_TTL_HOURS, 72, 'TOKEN_TTL_HOURS'),
    maxBodyKb: int(env.MAX_BODY_KB, 1024, 'MAX_BODY_KB'),
    loginMaxFailures: int(env.LOGIN_MAX_FAILURES, 5, 'LOGIN_MAX_FAILURES'),
    loginWindowMin: int(env.LOGIN_WINDOW_MIN, 10, 'LOGIN_WINDOW_MIN'),
    seedDemo: env.SEED_DEMO === 'true',
    publicDir: path.join(ROOT, 'public'),
  });
}

module.exports = { loadConfig };
