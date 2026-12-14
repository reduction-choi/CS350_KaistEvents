# KAIST Events

Event registration service for KAIST, built for CS350 (Team 2) from `Team2_SRS.pdf`a.

React + TypeScript (Vite) frontend, Node.js + Express backend, PostgreSQL on Supabase.

## Setup

Requires Node.js 20.12+.

```
cd backend && npm install && copy .env.example .env
cd ../frontend && npm install
```

Fill in `backend/.env`:

```
DATABASE_URL=postgresql://postgres.<project-ref>@aws-1-<region>.pooler.supabase.com:5432/postgres
DATABASE_PASSWORD=...
SMTP_USER=...@gmail.com
SMTP_PASSWORD=...        # Gmail app password
```

Without SMTP values, mail goes to a dev outbox instead. See [docs/SETUP.md](docs/SETUP.md) for details.

## Run

```
cd backend
$env:NODE_ENV = 'development'
npm run dev

cd frontend
npm run dev
```

Open http://localhost:5173.

Create the first admin:

```
cd backend
$env:ADMIN_EMAIL = 'you@kaist.ac.kr'; $env:ADMIN_NAME = 'Admin'; $env:ADMIN_PASSWORD = '...'
npm run create-admin
```

`npm run seed` adds demo data (all accounts use `demo-password-1234`, so remove them before real use).

## Test

```
cd backend
$env:TEST_DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/ke_test'
npm test

cd frontend
npm run build
```

The integration tests wipe the target database, so they only run against localhost.

## Deploy

Frontend on Vercel, backend on Render using `backend/Dockerfile`.

## Docs

- [docs/API.md](docs/API.md): API reference
- [docs/STRUCTURE.md](docs/STRUCTURE.md): code layout and implementation notes
- [docs/SETUP.md](docs/SETUP.md): environment variables
- [docs/KAIST_SYNC.md](docs/KAIST_SYNC.md): KAIST notice/email sync and Render setup
