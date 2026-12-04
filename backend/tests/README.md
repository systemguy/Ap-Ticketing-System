# Tests

**Unit tests** (no database): `node --test tests/unit/*.test.mjs`

**End-to-end tests** run against a local backend and a local MongoDB in Docker. They delete and
change data freely, so never point them at the live site.

One-time setup: a local MongoDB and Mailpit in Docker
(`docker run -d --name ap-mongo-test -p 27017:27017 mongo:7` and
`docker run -d --name ap-mailpit -p 8025:8025 -p 1025:1025 axllent/mailpit`), a `backend/.env`
pointing at `mongodb://localhost:27017/ap_ticketing_test` with `SMTP_HOST=localhost`,
`SMTP_PORT=1025` and a strong `SEED_PASSWORD`, then
`node --env-file=.env scripts/seed-shifts.js --apply --end-date=2027-12-31`. Register
`riley.resident@residence.test` and `avery.admin@residence.test` with the seed password and make
the second one an admin (`node --env-file=.env scripts/make-admin.js avery.admin@residence.test`).

Start the backend with short timers, from `backend/`:

```bash
ESCALATION_INTERVAL_MS=5000 HOUSEKEEPING_INTERVAL_MS=2000 node --env-file=.env app.js
```

Then, in another terminal, also from `backend/`:

```bash
export SEED_PASSWORD='<the seed password>'
node tests/sprint4-fixes.mjs && node tests/checkpoint.mjs && node tests/checkpoint-extra.mjs && node tests/overrides.mjs && node tests/novel-features.mjs
```

| Suite | Covers |
|---|---|
| `sprint4-fixes.mjs` | secondary on call, 3-incident limit, no back-to-back on-call, owner-only status changes, re-notifying on escalation |
| `checkpoint.mjs` | soft deletion (refuse until reassigned, who and when, history) and the auditor role |
| `checkpoint-extra.mjs` | deletion and auditor edge cases (sessions, pickers, Central-time date ranges) |
| `overrides.mjs` | admin and lead overrides (reason required, timeline, permissions) and analytics on a hand-checked data set |
| `novel-features.mjs` | closure confirmation and rating, preventive maintenance, QR asset codes |
