# Vedam LMS

Vedam LMS is a learning management system with separate student and staff experiences. It combines a React web interface, a Go API, PostgreSQL persistence, Redis services, Rust coding tools, and a macOS desktop app built with Tauri.

The hosted desktop beta is available for testing. The local setup supports demos and development, including simulated payments.

## Contents

- [Download the macOS Beta](#download-the-macos-beta)
- [What You Can Do](#what-you-can-do)
- [System Overview](#system-overview)
- [Technology Stack](#technology-stack)
- [Quick Start](#quick-start)
- [Demo Accounts](#demo-accounts)
- [Project Structure](#project-structure)
- [Development Commands](#development-commands)
- [Configuration](#configuration)
- [Coding Challenges](#coding-challenges)
- [Contests and Proctoring](#contests-and-proctoring)
- [Desktop App](#desktop-app)
- [Continuous Integration](#continuous-integration)
- [Testing](#testing)
- [Documentation](#documentation)
- [Safety and Scope](#safety-and-scope)

## Download the macOS Beta

Vedam LMS **0.1.1 Beta 1** supports Apple silicon and Intel Macs running macOS 13 or later. The installer connects to the hosted LMS API. You need an internet connection and a test account to sign in.

1. [Download the macOS installer](https://github.com/Sirwagya/LMS/releases/download/v0.1.1-beta.1/Vedam-LMS-0.1.1-beta.1-macos-universal.dmg).
2. Open the disk image and drag **Vedam LMS** into **Applications**.
3. Open **Vedam LMS** from **Applications** and sign in with your test account.

The beta is unnotarized. If macOS blocks the first launch, use **Open Anyway** in **System Settings → Privacy & Security** after attempting to open the app. [Apple’s first-launch instructions](https://support.apple.com/en-us/102445)

See the [release notes and SHA-256 checksum](https://github.com/Sirwagya/LMS/releases/tag/v0.1.1-beta.1). If you find a bug, [open an issue](https://github.com/Sirwagya/LMS/issues/new) with your macOS version, Mac processor, and steps to reproduce it.

## What You Can Do

### Students

- Sign in, register, sign out, and change a password.
- Browse semesters, subjects, lectures, lecture notes, attachments, and recordings.
- Mark lectures complete and participate in lecture discussions.
- Submit written or coding assignments and review feedback and grades.
- Take timed contests with MCQs and coding problems, then view personal reports and cohort leaderboards after results release.
- View attendance, performance summaries, schedules, notices, and invoices.
- Save a profile, coding profile, profile photo, and banner.
- Preview and pay seeded invoices through a clearly labeled simulation.

### Teachers

- Review the staff dashboard and submissions awaiting grading.
- Create and update courses and lectures.
- Publish lecture notes, downloadable resources, recordings, and assignments.
- Grade written submissions and record student attendance.
- Publish class sessions and notices.
- Create coding challenges with public example tests and hidden test cases.
- Author timed contests, review integrity evidence and flagged attempts, and publish versioned results with a cohort leaderboard.

### Administrators

- Perform all teacher operations.
- Create student and teacher accounts.
- Issue invoices and review the fee ledger.
- Manage local staff and student records.

Public registration always creates a student. Staff accounts cannot be created through public registration.

## System Overview

```mermaid
flowchart LR
    Student["Student"] --> UI["React + TypeScript"]
    Teacher["Teacher"] --> UI
    Admin["Administrator"] --> UI
    Desktop["Optional macOS Tauri shell"] --> UI

    UI -->|HTTP and SSE| API["Go HTTP API"]
    API --> App["Application services"]
    App --> Domain["Domain and repository ports"]

    Domain --> PG[("PostgreSQL")]
    Domain --> Redis[("Redis")]
    App --> Assets["Local asset storage"]
    App --> Grader["Rust coding grader"]

    Worker["Go background worker"] --> Redis
    Worker --> PG
    Worker --> Grader
```

```mermaid
sequenceDiagram
    actor User
    participant Web as React UI
    participant API as Go API
    participant DB as PostgreSQL
    participant Redis as Redis
    participant Worker as Background Worker

    User->>Web: Submit an action
    Web->>API: HTTP request
    API->>Redis: Validate session and rate limits
    API->>DB: Run an atomic business transaction
    DB-->>API: Committed result
    API-->>Web: Response
    API-->>Redis: Enqueue or publish a side effect
    Worker->>Redis: Claim queued work
    Worker->>DB: Relay outbox or update grading result
    Worker-->>Web: SSE notification
```

PostgreSQL is the source of truth for users, academic data, submissions, grades, attendance, fees, and sync metadata. Redis provides sessions, rate limiting, cache projections, Pub/Sub notifications, and background streams. Uploaded files are stored on disk.

## Technology Stack

| Area | Technology |
| --- | --- |
| Web UI | React 19, TypeScript, Vite, Tailwind CSS |
| API | Go, `net/http`, PostgreSQL, Redis |
| Database | PostgreSQL 17 |
| Cache and jobs | Redis 7 |
| Code grading | Rust workspace and macOS local sandbox |
| Desktop | Tauri v2 and Rust |
| Offline desktop storage | SQLite through `lms-sync` |
| Editor | CodeMirror |

## Quick Start

### Prerequisites

- Node.js 24 or newer
- Go 1.26 or newer
- Rust and Cargo
- Docker with Docker Compose
- macOS is required for the local Java/Python sandbox

### 1. Start PostgreSQL and Redis

```bash
docker compose up -d
docker compose ps
```

This starts PostgreSQL on `127.0.0.1:5432` and Redis on `127.0.0.1:6379`.

### 2. Configure the environment

```bash
cp .env.example .env
```

The defaults match `docker-compose.yml`. Environment variables override values in `.env`.

### 3. Install dependencies and seed the database

```bash
npm ci
(cd backend && go run ./cmd/seed)
```

The seed command applies database migrations and adds the demo users and local fixtures. Use `--reset` to drop and recreate the application schema:

```bash
(cd backend && go run ./cmd/seed --reset)
```

### 4. Start the development stack

```bash
npm run dev
```

This builds the Rust grader, starts the Go API and worker, and launches Vite.

Open **http://127.0.0.1:5173**.

To build and serve the web app through Go on port `3001`:

```bash
npm run build
npm start
```

Open **http://127.0.0.1:3001**.

Stop development processes with `Ctrl+C`.

## Demo Accounts

| Portal | Email | Password |
| --- | --- | --- |
| Student | `student@vedam.local` | `VedamLocal123!` |
| Teacher | `teacher@vedam.local` | `VedamLocal123!` |
| Administrator | `admin@vedam.local` | `VedamLocal123!` |

These are intentionally public local sample accounts. Demo accounts are disabled in production mode.

The seeded student contains illustrative academic records. A newly registered student starts without attendance, invoices, or results.

## Student walkthrough

Open the student dashboard at `/home`. The same student screens run in the desktop shell and the browser. The browser accepts direct links and the desktop shell uses hash navigation.

| Destination | Browser example | Local navigation |
| --- | --- | --- |
| Class list | `/sessions?courseOfferingId=31` | Dashboard → System Design-I |
| Session | `/sessions/1302?courseOfferingId=31` | System Design-I → Lecture 21 |
| Practice questions | `/sessions/1212?courseOfferingId=22` | Algorithms → Linked lists → Assignments |
| Coding editor | `/sessions/1212/ll-merge` | Choose a problem, then use Previous and Next |
| Payment history | `/fees/transactions` | Fees → Transactions |
| Career profile | `/profile` | Account → Edit profile |
| Printable resume | `/profile/resume` | Account → Resume builder |
| Scores and completion | `/insights/performance` | Insights → Performance |

The three linked-list exercises use the local grader's string-based `solve` contract. Their IDs are `ll-merge`, `ll-odd-even` and `ll-sort`. Custom runs execute the selected input. Submit grades the official cases. Attendance comes from the LMS record. A class without a linked lecture shows schedule information only.

New demo databases include these exercises. For a previously seeded local demo, run the normal seed command to apply migrations. Check that lecture IDs 1212 and 1302 and the practice IDs are unused before applying `backend/internal/seed/walkthrough.sql` in one transaction to that demo database. Refresh the catalog cache afterwards. Do not reset an existing workspace to add exercises.

Profile ratings can be entered manually. **Fetch Codeforces rating** sends the selected public handle to Codeforces when clicked in edit mode. Review the returned rating and save changes. Other platforms use saved values. Use the browser print dialog to export the resume as a PDF.

## Project Structure

```text
.
├── src/                         # React web UI
│   ├── components/              # Layout, screens, and reusable UI
│   ├── context/                 # LMS application state
│   ├── portal/                  # Student, staff, contest, and coding portals
│   └── data/                    # Seeded UI data and academic helpers
├── backend/
│   ├── cmd/                     # API, worker, seed, and maintenance commands
│   ├── internal/
│   │   ├── domain/              # Entities and repository contracts
│   │   ├── application/         # Commands and workflows
│   │   ├── adapters/            # HTTP, PostgreSQL, Redis, storage, and grader
│   │   └── runtime/             # Dependency and server composition
│   ├── migrations/              # PostgreSQL schema migrations
│   └── internal/seed/           # Demo fixtures
├── crates/
│   ├── lms-grader/              # Rust Java/Python grading binary
│   └── lms-sync/                # Offline SQLite sync engine
├── src-tauri/                   # Native macOS Tauri shell
├── tests/                       # Node.js integration and route tests
├── docs/                        # Architecture and implementation notes
└── docker-compose.yml           # Local PostgreSQL and Redis services
```

## Development Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build the grader and start the API, worker, and Vite |
| `npm run dev:web` | Start only the Vite development server |
| `npm run build` | Type-check and build the web app into `dist/` |
| `npm start` | Build and run the Go API and worker |
| `npm run lint` | Lint TypeScript and JavaScript |
| `npm test` | Run the Rust workspace tests and Node integration tests |
| `npm run desktop:dev` | Run the Tauri desktop app in development |
| `npm run desktop:build` | Build the macOS desktop bundle |

Useful backend commands:

```bash
(cd backend && go run ./cmd/api)
(cd backend && go run ./cmd/worker)
(cd backend && go test ./...)
(cd backend && go run ./cmd/reconcile-assets)
```

## Configuration

Copy `.env.example` to `.env`, then adjust values as needed.

| Variable | Local default | Purpose |
| --- | --- | --- |
| `HTTP_ADDR` | `127.0.0.1:3001` | API and static-app listen address |
| `DATABASE_URL` | Local `lms_dev` PostgreSQL | Application database |
| `TEST_DATABASE_URL` | Local `lms_test` PostgreSQL | Integration test database |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` | Sessions and jobs |
| `ASSET_STORAGE_DIR` | `backend/.data/assets` | Uploaded files |
| `GRADER_BINARY_PATH` | `target/release/lms-grader` | Rust grader binary |
| `SESSION_TTL_HOURS` | `24` | Session lifetime |
| `SESSION_SLIDING` | `false` | Renew sessions on authenticated requests |
| `COOKIE_SECURE` | `false` | Require HTTPS-only session cookies |
| `LMS_CONTEST_AUTHORING` | `false` | Contest drafting, scheduling, and cohort visibility |
| `LMS_CONTEST_ATTEMPTS` | `false` | Timed contest attempts in the macOS app |
| `LMS_CONTEST_GRADING` | `false` | Scored contests through the remote judge |
| `LMS_CONTEST_JUDGE_URL` | empty | Isolated judge endpoint for scored submissions |
| `LMS_CONTEST_JUDGE_TOKEN` | empty | Bearer token for the judge endpoint |
| `LMS_CONTEST_INTEGRITY` | `false` | Attempt integrity events and staff replay review |
| `LMS_CONTEST_RESULTS` | `false` | Versioned reports and cohort leaderboard release |

The API uses an HttpOnly, SameSite session cookie for web clients. Native clients use bearer authentication and `X-LMS-Auth: bearer`.

For production-shaped configuration, `APP_ENV=production` requires:

- An HTTPS `PUBLIC_ORIGIN`
- `COOKIE_SECURE=true`
- PostgreSQL with `sslmode=verify-full`
- Authenticated TLS Redis with a `rediss://` URL
- A non-demo database password
- Explicit trusted proxy CIDRs when running behind a proxy

Production also disables demo accounts, demo seeding, and the local macOS grader.

## Coding Challenges

Open **Assignments → Solve coding challenge** to use the student workspace. The editor supports Java and Python, saved drafts, example runs, custom input, hidden-test submissions, diagnostics, and submission history.

Java solutions may define:

```java
public class Solution {
    public int[] twoSum(int[] nums, int target) {
        // your solution
    }
}
```

Python solutions may define:

```python
class Solution:
    def twoSum(self, nums, target):
        # your solution
        pass
```

New challenges use `Solution.solve(input)` for Java and Python by default. Hidden tests and expected answers are withheld from student API responses.

The local runner uses an isolated temporary directory and the Rust grader:

- OS sandbox and process restrictions
- CPU and wall-clock limits
- Source, input, output, and concurrency limits
- Separate trusted compilation limits
- Limited Java heap

This is a local teaching runner, not a hardened multi-tenant judge. Public or multi-tenant hosting should use an isolated container or virtual-machine execution provider.

## Contests and Proctoring

Contests are preview features enabled per flag. Enable what you need in `.env`:

```bash
LMS_CONTEST_AUTHORING=true
LMS_CONTEST_ATTEMPTS=true
LMS_CONTEST_INTEGRITY=true
LMS_CONTEST_RESULTS=true
```

- **Authoring** (`Staff → Contests`): teachers draft timed contests with single-answer MCQs and Java or Python coding questions, publish a frozen revision, or cancel with a recorded reason.
- **Attempts** (macOS app): students run a preflight gate, then take the contest in a fixed-timer workspace with MCQ flagging, CodeMirror coding, save indicators, and resume across reloads. The worker finalizes expired attempts.
- **Grading** (`LMS_CONTEST_GRADING=true`): scored submissions go to a separate isolated judge endpoint, not the local macOS grader. Infrastructure failures are retried; failures that could change marks mark the attempt **Needs review**.
- **Integrity**: the app records focus, fullscreen, and app-activity signals as review evidence, and teachers replay synchronized timelines in **Staff → Contests**. Fullscreen loss or focus loss counts as a warning; the third warning auto-submits the attempt for faculty review.
- **Results**: after release, students see their own report (score, rank, breakdown) and the cohort leaderboard, with a contest alias option.

Proctoring lockdown (clipboard clearing, paste blocking, Command-Tab restriction, quitting other apps) requires the macOS Tauri app. The web browser shows attempt UI and client-side observations only. This is a local integrity aid, not a hardened assessment platform; OS-level prevention requires Apple Assessment Mode and an approved entitlement. See [docs/CONTESTS.md](docs/CONTESTS.md) for the full contracts.

## Desktop App

The macOS Tauri app reuses the React frontend and provides native Keychain storage, notifications, a local SQLite store, and a Rust sync engine.

```bash
npm run desktop:dev
```

The desktop app uses the hosted API by default. Switching accounts revokes the active bearer session. Proctored contest lockdown is available only in this app. It exposes fullscreen, focus, running-app, and screen-capture commands to the contest attempt UI.

Set `LMS_API_URL=http://127.0.0.1:3001` to use the local API, or set it to the HTTPS origin of your own deployment. [Backend deployment](docs/DEPLOYMENT.md)

## Continuous Integration

`.github/workflows/ci.yml` runs on every push and pull request but only builds what changed. A change detector maps touched paths to four jobs: `web` (lint, typecheck, build, pure Node tests), `backend` (Go build, vet, unit and integration tests plus the full-stack Node suite), `desktop` (Rust workspace tests on macOS), and `deploy` (layer-cached Docker image build and compose validation). Docs-only commits skip all builds. Go modules, Rust target directories, npm packages, and Docker layers are cached between runs, so repeated commits rebuild only the parts whose inputs changed.

## Testing

Create the test database once for PostgreSQL integration tests:

```bash
docker compose exec postgres createdb -U lms lms_test
```

Run all tests:

```bash
npm test
(cd backend && go test -race -tags=integration ./...)
```

The integration suite uses disposable Redis instances and temporary PostgreSQL schemas. Set `TEST_REDIS_SERVER` to use a specific Redis executable.

Test categories include:

- Repository and database contracts
- Authentication and role authorization
- Student and staff workflows
- Assignment and submission behavior
- Grading and contest flows
- Sync and payments
- Persistence across API restarts

## Documentation

- [Architecture and SOLID decisions](docs/ARCHITECTURE.md)
- [Contests and integrity](docs/CONTESTS.md)
- [Backend deployment](docs/DEPLOYMENT.md)

## Safety and Scope

Vedam LMS is a demonstration project. It includes:

- Seeded academic records
- Simulated payments and labeled sample receipts
- Local file storage
- Local Java/Python execution on macOS
- Contest proctoring from local desktop signals, with faculty review of flagged attempts
- Public demo credentials

It does not include real payment processing, real identity verification, email password recovery, external video hosting, institutional data synchronization, or hardened public code execution.
