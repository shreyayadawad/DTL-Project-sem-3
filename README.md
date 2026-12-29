# Pass It On

An RVCE hostel exchange for selling, giving away, buying, and borrowing items.

## Requirements

- Node.js 22.13 or newer
- MongoDB (local, or a MongoDB Atlas cluster)

## Connect to local MongoDB

The development configuration uses `mongodb://127.0.0.1:27017` and the database name `pass_it_on`. In MongoDB Compass, enter that URI in the connection field and choose **Save & Connect**. Compass is the client; the MongoDB server (`mongod`) must be running separately.

If the MongoDB server is not already running, start it in a terminal and leave that terminal open:

```bash
mkdir -p data/mongodb
mongod --dbpath data/mongodb
```

The application reads `MONGODB_URI` and `MONGODB_DB` from `.env` through `server/config.js`. The values in `.env.example` already match the local defaults. Start the website with `npm start`; its original frontend is at [http://localhost:3000](http://localhost:3000), and its API uses the configured MongoDB database.

## Run locally

```bash
npm install
npm start
```

For automatic restarts during development, use `npm run dev`. Optional demo data can be loaded into an empty development database with `SEED_DEMO=true npm start`.

## Tests

```bash
npm test
```

The tests use a disposable `mongodb-memory-server` instance and never connect to the configured application database.

The app stores application data in MongoDB. Copy `.env.example` to `.env` and set `MONGODB_URI` and `MONGODB_DB`. Never commit `.env`.

To copy an existing SQLite database into MongoDB once, set `SQLITE_MIGRATION_PATH` to its path (or use the default `./data/passiton.db`) and run:

```bash
npm run migrate:sqlite
```

The migration reads SQLite in read-only mode and can be safely rerun; it records completion in MongoDB. Keep a backup of the SQLite file until the migrated data has been checked.

## Deploy

The [render.yaml](./render.yaml) Blueprint defines one Node web service, `/api/health` health checks, and production environment settings. Create a MongoDB Atlas cluster and allow the Render service to connect to it; MongoDB is the persistent data store, so Render does not need a disk.

To deploy:

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint**, connect GitHub, and select this repository.
3. Set `MONGODB_URI` in Render to the Atlas connection string and click **Apply** / **Deploy**.
4. Wait for the first deployment to finish, then open the HTTPS URL Render provides.

The app requires these environment variables in production:

| Variable | Value | How it is configured |
|---|---|---|
| `NODE_VERSION` | `22.13.0` | Pinned in `render.yaml` (Node 22.13 or newer is required) |
| `NODE_ENV` | `production` | Set in `render.yaml` |
| `JWT_SECRET` | Random generated secret | Generated and stored by Render; never add a literal secret to the repository |
| `MONGODB_URI` | Atlas connection string | Add in the Render dashboard; keep credentials private |
| `MONGODB_DB` | `pass_it_on` | Set in `render.yaml` |
| `PORT` | Provided by Render | Render injects this automatically; do not set it manually |

No other environment variables are required. The optional settings (`TOKEN_TTL_HOURS`, `MAX_BODY_KB`, `LOGIN_MAX_FAILURES`, and `LOGIN_WINDOW_MIN`) use their defaults unless you choose to override them. `SEED_DEMO` is not needed in production.

Render terminates HTTPS and forwards requests to the Node service. The app listens on the injected `PORT`; it needs no separate TLS certificate or HTTPS setting. Configure MongoDB Atlas backups separately.
