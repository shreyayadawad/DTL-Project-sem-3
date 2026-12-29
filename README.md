# Pass It On

An RVCE hostel exchange for selling, giving away, buying, and borrowing items.

## Requirements

- Node.js 22.13 or newer
- A MongoDB database (local MongoDB or MongoDB Atlas)

## Run locally

1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` and `MONGODB_DB` to your MongoDB connection and database name. The example uses a local MongoDB server.
3. Install dependencies and start the app:

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). For automatic restarts during development, use `npm run dev`. Optional demo data can be loaded into an empty development database with `SEED_DEMO=true npm start`.

## SQLite to MongoDB migration

The one-time migration copies users, listings and their photos, borrow posts, saved lists, phone-exchange requests, and notifications from the existing SQLite database into MongoDB. Configure `MONGODB_URI` and `MONGODB_DB` in `.env`, then run:

```bash
npm run migrate:sqlite
```

By default, the source is `data/passiton.db`. Set `SQLITE_MIGRATION_PATH` if the old SQLite file is elsewhere. The migration is marked in MongoDB after completion and subsequent runs do not duplicate data. Keep a backup of the SQLite file until the migrated records have been checked.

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

## Deploy to Render

The [render.yaml](./render.yaml) Blueprint defines one Node web service and the `/api/health` health check. It uses MongoDB, so no Render disk is needed.

Before deploying, create a MongoDB database (for example, in MongoDB Atlas). If migrating existing SQLite data, run `npm run migrate:sqlite` against that MongoDB database before the service starts serving users.

To deploy:

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint**, connect GitHub, and select this repository.
3. Provide the MongoDB connection URI when Render prompts for `MONGODB_URI`; keep it secret.
4. Review the `pass-it-on` service and click **Apply** / **Deploy**.
5. Wait for the deployment to finish, then open the HTTPS URL Render provides.

| Variable | Value | How it is configured |
|---|---|---|
| `NODE_VERSION` | `22.13.0` | Pinned in `render.yaml` |
| `NODE_ENV` | `production` | Set in `render.yaml` |
| `JWT_SECRET` | Random generated secret (32+ characters) | Generated and stored by Render |
| `MONGODB_URI` | MongoDB connection string | Set by you as a secret in Render |
| `MONGODB_DB` | `pass-it-on` | Set in `render.yaml` |
| `PORT` | Provided by Render | Injected automatically; do not set it manually |
| `SQLITE_MIGRATION_PATH` | Not set in production | Optional source path for the one-time SQLite migration |

Production fails to start if `JWT_SECRET`, `MONGODB_URI`, or `MONGODB_DB` is missing or invalid. Render terminates HTTPS and forwards requests to the Node service; the app listens on Render's `PORT` and does not need its own TLS certificate.

`TOKEN_TTL_HOURS` (72), `MAX_BODY_KB` (1024), `LOGIN_MAX_FAILURES` (5), and `LOGIN_WINDOW_MIN` (10) are optional and use the listed defaults. `SEED_DEMO` is disabled by default and is ignored in production.
