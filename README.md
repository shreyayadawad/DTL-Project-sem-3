# Pass It On

An RVCE hostel exchange for selling, giving away, buying, and borrowing items.

## Requirements

- Node.js 22.13 or newer (uses the built-in `node:sqlite` module)
- No npm dependencies

## Run locally

```bash
npm start
```

The app serves the website and API at [http://localhost:3000](http://localhost:3000). Local data is stored in `data/passiton.db`; set `DB_PATH` in `.env` to use a different file. Copy `.env.example` to `.env` to customize settings. Never commit `.env` or the database file.

Browse shows all students' active listings, so an item listed from one device is visible to other signed-in students. Budget matching searches other students' active listings and excludes your own. Sellers can only change or remove their own listings; phone numbers remain private unless a contact exchange is approved.

For automatic restarts during development, use `npm run dev`. Optional demo data can be loaded into an empty development database with `SEED_DEMO=true npm start`. Production never seeds demo data and removes known built-in demo accounts and the complete legacy demo listing set at startup, while preserving other accounts and individual listings with similar names.

## Tests

```bash
npm test
```

Tests use an in-memory SQLite database and never touch the local or deployed database.

## Deploy on Render

The [render.yaml](./render.yaml) Blueprint creates one free Node web service, runs `npm install` and `npm start`, and checks `/api/health`. Render terminates HTTPS and forwards requests to the app through its `PORT` environment variable.

To deploy:

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint**, connect GitHub, and select this repository.
3. Review the service settings and click **Apply** / **Deploy**.
4. Open the HTTPS URL Render provides after deployment completes.

The deployment uses SQLite at `/tmp/passiton.db`. **Render's free web service has an ephemeral filesystem:** the database can be lost when the service restarts, sleeps, or is redeployed. This is suitable for a demo, not durable user data. To retain data, use a host that provides persistent disk storage (which may require a paid plan) and set `DB_PATH` to a path on that disk.

### Environment variables

| Variable | Required? | Value / source |
|---|---|---|
| `NODE_VERSION` | Yes | `22.13.0`, set in `render.yaml` |
| `NODE_ENV` | Yes | `production`, set in `render.yaml` |
| `JWT_SECRET` | Yes | Generated and stored by Render; never add a literal secret to the repository |
| `DB_PATH` | Yes | `/tmp/passiton.db` on Render; defaults to `./data/passiton.db` locally |
| `PORT` | No manual setting | Injected automatically by Render; the app listens on it |
| `TOKEN_TTL_HOURS` | Optional | Defaults to `72` |
| `MAX_BODY_KB` | Optional | Defaults to `1024` |
| `LOGIN_MAX_FAILURES` | Optional | Defaults to `5` |
| `LOGIN_WINDOW_MIN` | Optional | Defaults to `10` |
| `SEED_DEMO` | Optional | Defaults to `false`; production never seeds demos and cleans up known demo fixtures |

Production startup fails if `JWT_SECRET` is missing or shorter than 32 characters. Render generates this secret from the Blueprint configuration. The app needs no separate TLS certificate because HTTPS is handled by Render.
