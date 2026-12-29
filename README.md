# Pass It On

An RVCE hostel exchange for selling, giving away, buying, and borrowing items.

## Requirements

- Node.js 22.13 or newer
- MongoDB (local, or a MongoDB Atlas cluster)

## Run locally

```bash
npm install
npm start
```

Copy `.env.example` to `.env` and set `MONGODB_URI` and `MONGODB_DB` first. Open [http://localhost:3000](http://localhost:3000). For automatic restarts during development, use `npm run dev`. Optional demo data can be loaded into an empty development database with `SEED_DEMO=true npm start`.

## Tests

```bash
npm test
dashboard/.venv/bin/python -m unittest dashboard/test_app.py
```

Node tests create an isolated `mongodb-memory-server` instance and never use the configured application database. The Python command runs the dashboard helper tests.

## Admin dashboard

The Streamlit dashboard is separate from the website. Use Python 3.10 or newer and install its listed dependencies:

```bash
python3 -m venv dashboard/.venv
source dashboard/.venv/bin/activate
pip install -r dashboard/requirements.txt
cp dashboard/.streamlit/secrets.toml.example dashboard/.streamlit/secrets.toml
```

Edit `dashboard/.streamlit/secrets.toml` with a MongoDB URI for a **read-only database user**, the database name, and a strong `ADMIN_PASSWORD`, then run:

```bash
streamlit run dashboard/app.py
```

The dashboard checks the admin password before connecting to MongoDB, masks emails, and never selects or displays phone numbers or password hashes.

To host on Streamlit Community Cloud, connect the GitHub repository, set `dashboard/app.py` as the app file, and add `MONGODB_URI`, `MONGODB_DB`, and `ADMIN_PASSWORD` in the app's Streamlit secrets settings. Use a separate MongoDB user with read-only access to the application database; do not use the website's read-write credentials. The example secrets file contains placeholders only and must not be used as credentials.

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
