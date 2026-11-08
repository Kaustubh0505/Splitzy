# MongoDB Atlas setup

The existing Mongoose storage is ready to use your Atlas cluster. No cluster was created, no Atlas credentials are included, and your local demo data is unchanged.

## Add your credentials

A private, git-ignored `.env` file exists at the project root. On a fresh checkout where it is absent, copy `.env.example` to `.env` and generate a JWT secret using the command in that template. Its JWT secret has already been generated locally; keep it stable so sessions survive restarts. Set only `MONGODB_URI` using the **Drivers** connection string from Atlas, with your database username/password and `/splitzy` before the query string:

```dotenv
MONGODB_URI=mongodb+srv://YOUR_DATABASE_USER:YOUR_URL_ENCODED_PASSWORD@YOUR_CLUSTER.mongodb.net/splitzy?retryWrites=true&w=majority
```

Replace the entire example with your actual Atlas-provided URI. Database credentials are different from your Atlas website login. Percent-encode special characters in credentials. Never paste credentials into chat or put them in a NEXT_PUBLIC_ variable. Keep DEMO_MODE=false for Atlas.

In Atlas, grant the application database user readWrite access to the dedicated `splitzy` database. Add the computer running the backend to the cluster's IP access list. See the [official Atlas connection guide](https://www.mongodb.com/docs/atlas/driver-connection/).

## Start and verify

Stop the local demo with Ctrl+C before switching modes, since both use ports 3100 and 4100.

```sh
pnpm db:check
pnpm dev
# In a second terminal after the API reports ready:
pnpm db:check
```

The first check is read-only: it pings the cluster, reads inside an aborted transaction and checks required indexes. On an empty database it reports pending initialization, which is expected. Normal startup adds an internal ownership marker and creates collections/indexes; the second check should report ready and indexes ok. Connection/authentication failures or missing indexes after initialization return a nonzero exit code. The check never inserts users or expenses, seeds fixtures, repairs indexes, or logs the URI.

Open http://localhost:3100 and create your own account. Accounts, password hashes, sessions, groups, expenses, payments and history now use Atlas. The normal sign-in screen does not offer demo login. Restarting the app preserves your records and login credentials.

## Protect existing data

First normal startup refuses a database that contains records without Splitzy's ownership marker. It does not clear, import or overwrite those records. If you see this error, select an unused database name in the URI; do not delete existing collections. Subsequent starts recognize the marker and preserve the application's records. No migration of `.data/mongo` occurs.

## Local demo and tests

`pnpm dev:demo` always launches its own local MongoDB replica set, overrides MONGODB_URI for that process and sets DEMO_MODE=true. It does not connect to Atlas, even if Atlas credentials are present in `.env`. Existing demo records stay under `.data/mongo`. Synthetic seeding is restricted to a local development database.

`pnpm test` uses disposable local databases, never your configured Atlas database. Browser tests use the explicitly started local demo. They must not be pointed at a real user's Atlas application.

## Browser address and request origins

In development, `localhost`, `127.0.0.1` and `[::1]` are accepted as aliases only when APP_ORIGIN itself uses a loopback host, and only with the same scheme and port. You can therefore open either http://localhost:3100 or http://127.0.0.1:3100 with the default configuration. Other hosts and ports remain blocked. In production, only the exact normalized APP_ORIGIN is accepted; set it to the frontend's HTTPS origin without a path. The origin guard remains active for registration, login and other writes.

## Operations and troubleshooting

- Missing URI or placeholders: complete MONGODB_URI in the root `.env`; normal startup has no implicit local fallback.
- Authentication error: check the Atlas database user, password, URL encoding and readWrite role.
- Unreachable cluster: check the cluster hostname, DNS, availability and the backend IP access entry.
- Transactions unavailable: use an Atlas cluster or a local replica set, not standalone MongoDB.
- Missing indexes: restart normal `pnpm dev` and rerun the check; startup explicitly initializes required unique, compound and TTL indexes.
- `/health` is process liveness. `/health/ready` is HTTP 200 only while Mongoose is connected, otherwise HTTP 503. It reveals no URI or credentials.
- SIGINT/SIGTERM stop HTTP traffic and close MongoDB connections. Connection selection and initial network connection timeouts are bounded to 10 seconds.

Live Atlas connection and persistence verification is pending until you provide valid credentials locally. No cloud account changes or paid resources were made.

## Verification of this implementation

32 automated tests passed (12 financial, 12 API, 8 database/configuration). All 8 desktop/mobile browser tests passed, including normal-mode demo-button hiding. TypeScript, ESLint and the production build passed. The normal-mode visibility browser test uses a mocked public config response; the real endpoint's default and demo responses are independently covered by API tests. No live Atlas connection was attempted because credentials are intentionally absent.
