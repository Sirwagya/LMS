# Backend Deployment

This guide deploys the Go backend (API, background worker, and bundled web UI)
to a Linux server with Docker. The desktop app and the locally run web app can
then talk to the deployed backend over HTTPS.

The backend enforces its own production safety rules at startup
(`backend/internal/runtime/config.go`): it refuses to boot unless cookies are
secure, `PUBLIC_ORIGIN` is an HTTPS origin, PostgreSQL uses `sslmode=verify-full`
with real credentials, and Redis uses an authenticated `rediss://` URL. The
files in `deploy/` exist to satisfy those rules.

## What Gets Deployed

| Component | Source | Notes |
| --- | --- | --- |
| `api` | `backend/cmd/api` | Serves `/api/v1`, Server-Sent Events, and the built web UI |
| `worker` | `backend/cmd/worker` | Redis-backed background jobs |
| `bootstrap-admin` | `backend/cmd/bootstrap-admin` | One-off command that creates the first administrator |
| `caddy` | `caddy:2` image | TLS termination with an automatic Let's Encrypt certificate |

PostgreSQL and Redis are intentionally **not** part of the deployment stack:
production mode requires TLS-verified connections to both, which managed
services (Neon, Supabase, Upstash, RDS, ElastiCache, ...) provide out of the
box. The sandboxed Rust grader is disabled in production by design; see
[Grading in production](#grading-in-production).

## 1. Provision PostgreSQL and Redis

Create a PostgreSQL database that is reachable from the server with:

- A dedicated user and a strong password (the demo password `lms_local_dev` is rejected).
- TLS enforced; if the server uses a private CA, download its root certificate.

Create a Redis instance with TLS (`rediss://`) and a password.

Migrations run automatically when the API or worker starts. Demo seeding is
disabled in production, so the deployment starts with an empty catalog.

## 2. Build the Image

From the repository root:

```bash
docker build -t vedam-lms:latest .
```

The image is self-contained: it compiles the React web UI, the Go API, the
worker, and `bootstrap-admin`, and runs everything as a non-root user. Set
`LMS_IMAGE` in `deploy/.env` if you push the image to a registry instead.

## 3. Configure

```bash
cp deploy/env.example deploy/.env
# edit deploy/.env: DOMAIN, PUBLIC_ORIGIN, DATABASE_URL, REDIS_URL, ...
```

Key settings:

| Variable | Requirement |
| --- | --- |
| `DOMAIN` | DNS name pointed at the server; Caddy obtains the TLS certificate |
| `PUBLIC_ORIGIN` | `https://<DOMAIN>`, no path or trailing slash |
| `COOKIE_SECURE` | must be `true` |
| `DATABASE_URL` | `postgres://user:password@host:5432/db?sslmode=verify-full`; append `&sslrootcert=/certs/db-ca.crt` for a private CA and mount the CA into the containers |
| `REDIS_URL` | `rediss://default:password@host:6379/0` |
| `TRUSTED_PROXY_CIDRS` | Networks allowed to forward `X-Forwarded-For`; the default `172.16.0.0/12` covers Docker's private pools used by Caddy |
| `LMS_CONTEST_*` | All flags are opt-in; attempts require authoring, grading/integrity/results require attempts |

## 4. Start

```bash
cd deploy
docker compose up -d
docker compose logs -f api
```

Verify: `curl https://<DOMAIN>/api/v1/health` (unauthenticated) should return a
success response.

## 5. Create the First Administrator

Public registration only creates student accounts and demo seeding is
disabled in production, so mint the first admin with:

```bash
cd deploy
docker compose run --rm --entrypoint /usr/local/bin/bootstrap-admin api \
  -email admin@your-domain.com -name "Administrator"
```

The command prints a generated password once, or set
`LMS_BOOTSTRAP_PASSWORD` (at least 10 characters) in the environment to choose
your own. Sign in at `https://<DOMAIN>` and create teacher and student
accounts through the staff portal (`POST /api/v1/staff/users` is
administrator-only).

## 6. Point the Local Apps at the Deployment

### Web app (Vite dev server)

The dev server proxies same-origin `/api` requests, so the deployed backend's
session cookie works unchanged:

```bash
LMS_API_ORIGIN=https://<DOMAIN> npm run dev:web
```

Leave `LMS_API_ORIGIN` unset to use the local backend as before.

### Desktop app (macOS Tauri)

```bash
LMS_API_URL=https://<DOMAIN> npm run desktop:dev
```

The desktop app only accepts an HTTPS origin (or loopback HTTP) for the API
URL and keeps its session in the macOS Keychain. For a packaged app, launch
the bundle with the same `LMS_API_URL` environment variable set.

### Served directly from the deployment

The API also serves the built web UI, so `https://<DOMAIN>` in a browser works
without running anything locally. To deploy an updated UI, rebuild the image
(`docker build -t vedam-lms:latest . && cd deploy && docker compose up -d`).

## Grading in Production

Production clears `GRADER_BINARY_PATH` (see `runtime.LoadConfig`), so:

- **Coding assignments**: local sandboxed grading is unavailable; submissions
  that need execution return a "grader binary path is not configured" error.
  Written submissions and staff grading work normally.
- **Contests with scored attempts**: set `LMS_CONTEST_GRADING=true` plus
  `LMS_CONTEST_JUDGE_URL` / `LMS_CONTEST_JUDGE_TOKEN` pointing at an isolated
  HTTPS judge service. The judge URL must be HTTPS outside loopback
  development, and the token must be at least 32 characters.

## Operations

- **Logs**: `docker compose logs -f api worker` (structured JSON on stderr).
- **Assets**: uploaded lecture notes and attachments live in the `assets`
  Docker volume; include it in backups alongside the database.
- **Updates**: pull the branch, rebuild the image, and `docker compose up -d`.
  Migrations apply automatically on startup; the API drains connections on
  `SIGTERM` before the container exits.
- **Scaling**: the API is stateless apart from the assets volume; the worker
  can be scaled independently (`docker compose up -d --scale worker=2`).

## Local Development Is Unchanged

`docker-compose.yml` at the repository root still runs the local PostgreSQL
and Redis pair, `npm run dev` still starts everything for local use, and
`APP_ENV` stays `development` with loopback-only binding unless you opt into
the deployment stack in `deploy/`.
