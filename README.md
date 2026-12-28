# Pass It On

An RVCE hostel exchange for selling, giving away, buying, and borrowing items.

## Requirements

- Node.js 22.13 or newer

## Run locally

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000). For automatic restarts during development, use `npm run dev`.

## Tests

```bash
npm test
```

The app uses SQLite at `data/passiton.db` for persistent storage. Copy `.env.example` to `.env` to customize local settings. Do not commit `.env` or the database.

## Deploy to Render

The [render.yaml](./render.yaml) Blueprint defines one Node web service, a persistent 1 GB disk mounted at `/var/data`, the `/api/health` health check, and the production environment settings. It uses Render's Starter plan because this deployment requires a persistent disk.

To deploy:

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint**, connect GitHub, and select this repository.
3. Review the `pass-it-on` service and click **Apply** / **Deploy**.
4. Wait for the first deployment to finish, then open the HTTPS URL Render provides.

The Blueprint sets these application environment variables:

| Variable | Value | How it is configured |
|---|---|---|
| `NODE_VERSION` | `22.13.0` | Pinned in `render.yaml` (Node 22.13 or newer is required) |
| `NODE_ENV` | `production` | Set in `render.yaml` |
| `JWT_SECRET` | Random generated secret | Generated and stored by Render; never add a literal secret to the repository |
| `DB_PATH` | `/var/data/passiton.db` | Points SQLite to the persistent disk |
| `PORT` | Provided by Render | Render injects this automatically; do not set it manually |

No other environment variables are required. The app's optional settings (`TOKEN_TTL_HOURS`, `MAX_BODY_KB`, `LOGIN_MAX_FAILURES`, and `LOGIN_WINDOW_MIN`) use their defaults unless you choose to override them. `SEED_DEMO` is not needed in production.

Render terminates HTTPS and forwards requests to the Node service. The app already listens on the injected `PORT`; it needs no separate TLS certificate or HTTPS setting. The persistent disk survives service restarts and deployments, but it is tied to one service instance and is not a substitute for backups.
