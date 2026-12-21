# CDRRMD Disaster Response Platform

Monorepo structure:

Responder operations now run in `user-app/`; `admin-web/` remains dedicated to
Admin and Barangay management workflows.

- `admin-web/` — unified React + Tailwind staff portal for Admin, Barangay, and CDRRMD Rescuer access
- `user-app/` — Expo React Native mobile app (UI based on your screenshot)
- `backend/` — Node.js/Express API with JWT auth + PostgreSQL

## Quick Start

1. Install dependencies from the project root:
   - `npm install`
2. Start backend:
   - `npm run dev:backend`
3. Start admin web:
   - `npm run dev:admin`
4. Start the mobile app:
   - `npm run dev:user`
   - For the browser build at `http://localhost:8081`, run `npm run web`.

## PostgreSQL Auto-Connection

Backend uses `backend/.env`:

- `DB_HOST=localhost`
- `DB_PORT=5432`
- `DB_NAME=cddrmd`
- `DB_USER=postgres`
- `DB_PASSWORD=<your local PostgreSQL password>`

On backend start, tables are auto-created. Default staff accounts are seeded only for local development (or when `SEED_DEFAULT_ACCOUNTS=true`):

- account ID: printed by the backend at startup in the form `ADM-YYYY-00000`
- password: `Admin@123`

Admin and barangay web portals accept only their generated account ID and password.
Usernames and email addresses cannot be used to sign in to either staff portal.
Residents and rescuers share one login form in `user-app`. Residents use their
generated `USR-` Account ID, CDRRMD Rescuers use `RSC-`, and Barangay Rescuers
use `BRS-`; all roles sign in with their Account ID and password. After a
resident completes OTP registration, their generated Account ID and submitted
password are sent to the verified email address.

Default evacuation centers are inserted only once for a new, empty database.
Centers deleted by an administrator remain deleted after backend restarts.

All operational maps include a live weather visualization layer with animated
wind streamlines, rainfall bands and weather-scaled drops, thunderstorm
lightning, and a compact live conditions display. The animation is driven by
the backend rain-impact weather feed and can be toggled from the map layers.

## Features Implemented

### User App (React Native + NativeWind/Tailwind)
- Home screen mimics screenshot layout
- Weather card with dynamic condition image (rainy/sunny/cloudy)
- Open-Meteo weather integration through backend
- Request Rescue opens Calamba City map/bounds (Laguna, PH)
- Latest Alerts (dynamic from backend)
- News & Announcement (dynamic from backend)

### Admin Web (React + Tailwind)
- JWT login
- Post flood, typhoon, and other disaster alerts
- Post news/announcements
- Lists latest posted content immediately

### Backend (Node + PostgreSQL)
- `POST /api/auth/login`
- `GET /api/content/alerts`
- `POST /api/content/alerts` (JWT)
- `GET /api/content/announcements`
- `POST /api/content/announcements` (JWT)
- `GET /api/weather?latitude=14.2117&longitude=121.1653`

## Deploying on Vercel

Use only the verified existing Vercel projects linked to this repository. Do
not create or interactively link a project during a release. Each project's
**Root Directory** as follows:

| Vercel project | Root Directory | Required environment variables |
| --- | --- | --- |
| API | `backend` | `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `OTP_SECRET`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `CORS_ORIGINS`, `NODE_ENV=production` |
| Resident web app | `user-app` | `EXPO_PUBLIC_API_BASE_URL=https://<api-project>.vercel.app/api` |
| Unified staff portal | `admin-web` | `VITE_API_BASE_URL=https://<api-project>.vercel.app/api` |

Before any production release, run `npm run release:preflight`. It is a
read-only, fail-closed check requiring the canonical `CDRRMD` checkout, clean
`main`, exactly one registered worktree, and `HEAD` equal to both local and live
`origin/main`. `npm run repo:audit` performs the local read-only audit. Keep all
work on branches in this canonical checkout; additional worktrees block release.
The guarded production commands are `npm run deploy:backend:production`,
`npm run deploy:user:production`, and `npm run deploy:admin:production`. Each
also verifies its exact existing local project link before Vercel can run.

`DATABASE_URL` must be a hosted PostgreSQL connection string (for example from
Neon or Supabase). `localhost` on Vercel refers to the Vercel function itself,
not the PostgreSQL server on your computer. If the provider requires SSL and
the URL does not already include `sslmode=require`, also set `DB_SSL=true`.

Set `CORS_ORIGINS` to the deployed frontend origins, separated by a comma,
for example:

```text
https://cdrrmd-staff.vercel.app,https://cdrrmd-user.vercel.app
```

After saving environment variables, redeploy all three projects. Confirm the
API first by opening `https://<api-project>.vercel.app/api/health`; it should
return `{"status":"ok"}`. Then open the staff portal deployment.

Registration and password recovery send six-digit codes through Nodemailer.
Configure either the individual `SMTP_*` variables shown in
`backend/.env.example` or an `SMTP_URL`. For Gmail, enable two-step verification
and use an App Password for `SMTP_PASS`; do not use the Gmail account password.
OTP codes expire after 10 minutes and `OTP_SECRET` should be a separate,
long random value in production.

Never commit `backend/.env`. Copy `backend/.env.example` for local setup and
store production secrets only in Vercel's Environment Variables settings.

## Expo Web + Mobile

`user-app/` remains the React Native + Expo application for Android/iOS and can
also be exported as a browser build. For Vercel, create a project with Root
Directory `user-app`, build command `npm run web:build`, and output directory
`dist`. Set `EXPO_PUBLIC_API_URL` to the deployed API without the `/api` suffix.

Run `eas build --platform android --profile preview` from `user-app/` to create
an installable APK. Set `EXPO_PUBLIC_API_URL` to the deployed backend URL;
Vercel only hosts the web build.
See `VERCEL_DEPLOYMENT.md` for the complete deployment sequence.
