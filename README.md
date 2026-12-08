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
