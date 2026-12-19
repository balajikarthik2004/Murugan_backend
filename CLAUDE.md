# node-server-template

Starter project for new backend services built on `node-server-engine`. Running `node init.js` asks for a
name, description and debug namespace, replaces the `~~name~~`, `~~description~~` and `~~namespace~~`
placeholders, then deletes itself. Changes here only affect services generated from now on.

## Commands

Node.js >= 22 (the Docker image uses `node:22-slim`).

| Task | Command |
| --- | --- |
| Install | `npm ci` |
| Dev server (nodemon + ts-node) | `npm run dev` |
| Tests (mocha + nyc, SQLite in memory) | `npm test` |
| Lint | `npm run lint` |
| Type check | `npx tsc -p tsconfig.json --noEmit` |
| Build to `dist/` (tsc + tsc-alias + `scripts/copy-assets.js` for yaml docs) | `npm run build` |
| Start the built app | `npm start` |

The production build uses `tsc` rather than Babel: Babel's legacy decorator transform turns model fields
into own properties that hide Sequelize attribute values. Babel is still used by the tests (nyc).

## Layout (`src/`)

- `index.ts`: starts the server, then, if `RUN_DB_MIGRATION=true`, initializes Sequelize, registers the
  models and runs migrations (from `dist/db/migrations/*.js` when built).
- `app/createServer.ts`: builds the engine `Server` (endpoints, Secret Manager config).
- `endpoints/<feature>/`: one folder per feature. `<feature>.ts` (routes), `.validator.ts`,
  `.handler.ts`, `.const.ts`, `.docs.yaml` (swagger), `.test.ts`. Export from `endpoints/index.ts`.
- `db/models/`: sequelize-typescript models. `db/migrations/`: umzug migrations, timestamp-prefixed.
  `db/transaction.ts`: `withTransaction(work)` for atomic multi-step writes.
- `test/`: mocha hooks and stubs. Tests use `sinon` and `backend-test-tools`.

## Schema

Six tables, and nothing else. Each belongs to one of the three things this service does.

| Area | Tables |
| --- | --- |
| Staff accounts | `Users` |
| Admin access control | `Roles`, `Permissions`, `RolePermissions` |
| Festival bookings | `Bookings` |
| Shared | `Audits` — who changed what, and the money trail for every payment event |

Keep it that way. A column that no handler reads and no screen shows does not belong
here: `Users` was carrying `address`, `qualification`, `profilePic` and `dateOfBirth`
from the service template, and they were dropped by
`20261218100000-prune-schema`. `BookingPujas` went the same way in
`20261219090000-single-booking-catalogue`, when the catalogue became three
bookings and there were no add-ons left to store. Before adding a column, name the
endpoint that writes it and the screen that reads it.

### The catalogue

`src/catalogue/tickets.json` holds the three bookings the temple sells — Brahma
Muhurtham (Vishwaroopa Darshan), Homam Participation + Special Darshan, and Special
Darshan — and it is a byte-identical copy of
the devotee site's `shared/tickets.json`. Both services price from the same file, so a
booking cannot cost one amount on the website and another here; change a price in both
places in the same release. `priceBooking` in `src/catalogue/index.ts` is the only
thing that may compute an amount, and it never reads a price from a request: a booking
is one catalogue entry plus an optional donation. An entry with `unit: "person"` is
priced per devotee; one with `unit: "ticket"` (Brahma Muhurtham) is one price for the
family, capped at its `maxPeople` (4). An entry with `slots` (Brahma Muhurtham: `dawn`
4–6 AM, `anytime`) is always booked for one of them, `dawn` by default. The row keeps
`priceUnit` and `slot`, added in `20261219120000-booking-slot-and-unit`, so a later
catalogue change cannot reprice a booking already made.

## Rules

- **Models:** declare decorated attributes with `declare` (`@Column(...) declare name: string;`). A plain
  `name!: string` field shadows the Sequelize getter, so the value reads as `undefined`.
- **Auth:** non-public routes use `EndpointAuthType.JWT` plus `checkPermission('<Action>')`. Add new
  permissions through a migration.
- **Validation:** every route has a validator, including `params`. Check types, lengths, enums and that
  referenced rows exist, so bad input returns 400 and never reaches the database as an error.
- **Writes:** validate before the first write. Wrap a write and its `Audit.create` in `withTransaction`,
  and pass `{ transaction }` to every query. Audit rows use `previousData` / `newData` with explicit fields.
- **Data exposure:** never return the password hash (`User.toJSON()` strips it; queries use
  `attributes: { exclude: ['password'] }`). 500 responses send only a message; report errors with
  `reportError(error)`.
- **Login:** gives the same 401 for an unknown email and a wrong password, and rejects accounts whose
  `accountStatus` isn't `active`.
- **Secrets:** come from env or Google Secret Manager; never commit `.env`, `keys/` or passwords. The
  initial admin is created by the seed migration only when `ADMIN_EMAIL` / `ADMIN_PASSWORD` are set.

## Claude agents (`.claude/agents/`)

- `endpoint-builder`: add or extend endpoints following the rules above.
- `db-migration-writer`: models, migrations and seed data.
- `security-reviewer`: review a diff for auth, validation, data exposure, secrets and dependency issues.

## Dependencies

- Uses `node-server-engine` 2.x and `backend-test-tools` (devDependency only).
- `overrides` pins Sequelize's `uuid` to a patched version.
- Keep `npm audit --omit=dev` at 0 vulnerabilities when updating packages.
