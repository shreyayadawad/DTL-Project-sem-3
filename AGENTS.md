# Instructions for AI coding agents (and new teammates)

Pass It On is a Node.js 22.13+ app. `server/` is the API, `public/` is the frontend (plain HTML, CSS, JavaScript), and MongoDB stores application data. Full details are in `PRD_Pass_It_On.md`.

## Commands
- `npm start` runs the app, `npm run dev` restarts on changes, `npm test` runs the Node tests.
- `python -m unittest dashboard/test_app.py` runs the dashboard helper tests.
- Run the relevant tests before and after each change.

## Rules
1. The server decides. Authentication, authorization and validation live in `server/app.js`. Never put a security rule only in the frontend.
2. New routes use `route(method, pattern, auth, handler)`: authenticate, check ownership, validate every field, then act. Add one success test and one failure test in `tests/`.
3. Keep database queries inside `server/repositories/`; never put MongoDB queries in route handlers. Validate every stored value.
4. Never return password hashes. Never return another user's `email` or `phone`; show a phone number only in approved contact-exchange notifications.
5. In the frontend build DOM with `el()` and `textContent`. No `innerHTML`, inline `onclick`, inline styles or inline scripts (the Content-Security-Policy blocks them).
6. Read configuration only through `server/config.js`. No hard-coded secrets. Never commit `.env`. Keep `.env.example` and the PRD's environment table in sync.
7. Do not weaken production checks in `config.js`.
8. Dependency allowlist: the official `mongodb` Node.js driver and `mongodb-memory-server` as a development dependency. Do not add other Node dependencies without asking. Dashboard Python dependencies are limited to Streamlit, PyMongo, pandas, and Plotly.
9. Update the PRD when behaviour, the API or tests change.

## Done means
Tests added and passing, rules above respected, PRD updated, and a short summary of what changed and how it was checked.

## Never
Loosen or delete tests to make them pass, store plain-text passwords, expose other users' data, log passwords or tokens, or edit files outside the project folder.
