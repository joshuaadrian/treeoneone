# TreeOneOne

**[treeoneone.org](https://treeoneone.org)** is a mobile-first web app for **Austin, Texas** — getting overhanging branches out of people’s faces.

Anyone can browse. To participate you sign in with a **4-digit email PIN** (no passwords, no magic links — links open the wrong browser on iPhone). New sign-ups are limited to the Austin area via Cloudflare `request.cf` (Texas-wide today). Logged-in people can set an optional **profile photo** (You page → take/choose; shown in the header and on spots). Logged-in people can:

- **Report a spot** that needs trimming — one or more photos (phone camera / file picker), address from GPS or a typed Austin street address, plus an optional “notify me” email
- **See every spot** on a map and a filterable list (needs trimming vs trimmed); tap a spot for a **detail view** (map pin, photos, notes, status, who reported / trimmed) with a shareable `/spot/<id>` URL
- **Mark a spot trimmed**, optionally with an after photo — if the submitter left a notify email, they get a Resend “cleaned up” message (with the after-photo link when present)

**Admins** (seeded via `SUPER_ADMIN_EMAILS`, e.g. `joshua@joshuaadrian.com`) get an in-app Admin section to manage users and spots, with actions audited server-side.

The app is built to stay on Cloudflare’s **free tier**: storage and R2 op caps, aggressive photo compression, pagination, and cached photo reads so usage doesn’t quietly turn into a bill.

### Tech stack

| Piece | Choice |
|-------|--------|
| Hosting / UI | Cloudflare Pages (`public/` → `dist/` via `npm run build`) |
| API | Cloudflare Pages Functions (`functions/`) |
| Data | Cloudflare D1 (`treeoneone_db`) |
| Photos | Cloudflare R2 (`treeoneone-photos`, binding **`PHOTOS`**) |
| Email | Resend (`notifications@treeoneone.org`) |
| Map | Leaflet + OpenStreetMap / CARTO tiles; pin clustering via vendored Leaflet.markercluster |
| Frontend | Vanilla JS/CSS PWA — same Typekit fonts (`lisbeth-display`, Barlow), tree art, logo, and green / pink / yellow palette |

---

## Pages project

| Setting | Value |
|--------|--------|
| Project | `treeoneone` |
| Git | this repo; production branch `main`; preview on all branches |
| Build command | `npm run build` |
| Output directory | `dist` |
| Domains | `treeoneone.pages.dev`, `treeoneone.org` |

`npm run build` copies `public/` → `dist/`. Source of truth for the UI is `public/`. `functions/` must stay at the repo root.

---

## Bindings, secrets, and vars

**`wrangler.toml` is the source of truth** for Pages plain-text vars and bindings. On deploy, Cloudflare overwrites dashboard plain-text variables with `[vars]` / `[env.preview.vars]`. Edit that file (not the dashboard) for non-secret config.

### Bindings

Declared in `wrangler.toml` (and re-declared under `[env.preview]` — Pages requires every binding in an env override). Preview `REQUESTS` points at KV namespace `aa0f482e8d9e4769bb6ce18aae663123`.

| Binding | Type | Value | Notes |
|---------|------|-------|-------|
| `DB` | D1 | `treeoneone_db` (`e8f1b10b-465a-4c0e-a165-68378f18ca08`) | App tables use `app_users` so legacy experiment `users` / `submissions` are left alone |
| `PHOTOS` | R2 | `treeoneone-photos` | Binding name is **`PHOTOS`** |
| `REQUESTS` | KV | Prod `a7f93f42…` / Preview `aa0f482e…` | Only for one-time KV → D1 import |

### Secrets (dashboard only)

Keep these as **encrypted secrets** in the Pages dashboard (**Settings → Variables and secrets**). Do **not** put them in `wrangler.toml` — they are not wiped by `[vars]`, but they also are not set by it.

| Name | Required | Notes |
|------|----------|-------|
| `RESEND_API_KEY` | **Yes** (prod + preview) | Magic links + cleaned-up emails. Set for Production **and** Preview. If missing, `/api/auth/request-link` returns **503** with a clear message instead of failing obscurely. |
| `MIGRATE_SECRET` | For migration | Header `X-Migrate-Secret` on `/api/migrate-from-kv` |
| `VAPID_PRIVATE_KEY` | **Yes** for Web Push (prod + preview) | Companion to `VAPID_PUBLIC_KEY` in `wrangler.toml`. Never commit. |

### Environment variables (`wrangler.toml` `[vars]`)

| Name | Production default | Notes |
|------|--------------------|-------|
| `APP_URL` | `https://treeoneone.org` | On `*.pages.dev`, runtime uses the **request origin** so branch previews work without per-branch values |
| `ALLOWED_ORIGINS` | `https://treeoneone.org,https://treeoneone.pages.dev` | CORS also allows any `*.treeoneone.pages.dev` host |
| `EMAIL_FROM` | `TreeOneOne <notifications@treeoneone.org>` | |
| `SUPER_ADMIN_EMAILS` | `joshua@joshuaadrian.com` | Comma-separated; grants `super_admin` on sign-in |
| `VAPID_PUBLIC_KEY` | (set in wrangler) | Web Push applicationServerKey |
| `VAPID_SUBJECT` | `mailto:joshua@joshuaadrian.com` | VAPID contact claim |
| `PUSH_DAILY_CAP` | `2000` | Max push sends per **America/Chicago** calendar day (tracked in `usage_totals`) |
| `PUSH_EVENT_CAP` | `500` | Max recipients per notify fan-out |
| `EMAIL_DAILY_CAP` | `90` | Under Resend’s free 100/day; resets at **midnight Central** (CST/CDT) |
| `EMAIL_AUTH_RESERVE` | `25` | Last N daily emails reserved for auth PIN emails |
| `GEO_BYPASS_EMAILS` | (optional secret/plain) | Comma-separated emails that skip the new-signup geo gate (in addition to `SUPER_ADMIN_EMAILS`) |
| `R2_STORAGE_CAP_BYTES` | `8589934592` | 8 GiB (under 10 GB free) |
| `R2_CLASS_A_MONTHLY_CAP` | `800000` | 80% of 1M free writes |
| `R2_CLASS_B_MONTHLY_CAP` | `8000000` | 80% of 10M free reads |
| `MAX_UPLOAD_BYTES` | `614400` | ~600 KB |
| `MAX_PHOTOS_PER_SPOT` | `4` | |
| `MAX_UPLOADS_PER_USER_PER_DAY` | `20` | |
| `SPOTS_PAGE_SIZE` | `50` | |

### Sign-in (4-digit PIN)

`POST /api/auth/request-link` sends **one** Resend email (counts toward `EMAIL_DAILY_CAP`) with a **4-digit PIN** (only the SHA-256 hash is stored in `login_tokens`; 10 minutes; max 5 wrong attempts then the PIN is invalidated). Response shape is always generic so callers can’t probe whether an account exists. Turnstile is required on every send; a honeypot field and disposable-domain block run first. **New sign-ups** must pass the geo gate (`SIGNUP_GEO_RULE` in `functions/lib/signup-geo.js`: `request.cf.country === 'US'` and `request.cf.regionCode === 'TX'`). Existing accounts and emails on `SUPER_ADMIN_EMAILS` / `GEO_BYPASS_EMAILS` skip geo. Geo blocks return a friendly Texas message and **do not** call Resend. `POST /api/auth/verify-code` consumes the PIN (timing-safe hash compare) and sets the session cookie. Legacy `GET /api/auth/verify` and `GET /api/auth/poll` no longer complete sign-in (friendly PIN hint / 410).

### Web Push

Opt-in only (Account → **Turn on notifications**). Toggles: trimmed spots, nearby (starting point + priority radius), all Austin, admin events. Nearby falls back to the profile home if prefs coords are missing; with no home set, nearby alone does not match (use All Austin). The spot creator is never notified for their own new spot. iOS 16.4+ requires the home-screen app; the service worker calls `setAppBadge` for unread new spots and clears when Map/List is opened. Super admins can **Send test push** under Admin → Usage. Push uses VAPID + `aes128gcm` via `@block65/webcrypto-web-push`.

Optional / local-only (not in `wrangler.toml`): `GEOCODE_URL`, `GEOCODE_SEARCH_URL`, `GEOCODE_USER_AGENT`, `FORCE_SECURE_COOKIES`, `DEV_AUTH_SECRET` (**omit in production**). Typed-address forward geocode defaults to Austin, TX (appends `, Austin, TX` when city/state/zip are missing) and biases Nominatim with a metro viewbox unless another place is explicit.

Safe to remove obsolete Pages env vars `CF_KV_NAMESPACE_ID` / `CF_KV_PREVIEW_ID` (KV is the `REQUESTS` binding).

---

## Free-tier guardrails

Cloudflare R2 has **no hard spending cap**, so the app enforces ceilings in D1. Free tier ([docs](https://developers.cloudflare.com/r2/pricing/), Standard): **10 GB-month** storage, **1M** Class A, **10M** Class B per month.

| Guard | Default | Behavior |
|-------|---------|----------|
| Storage cap | 8 GiB | Refuse uploads when `usage_totals.storage_bytes` would exceed cap |
| Class A / B caps | 80% of free | Pause uploads / uncached photo reads near the free limits |
| Per-file / spot / day | ~600 KB · 4 photos · 20/day | Client compresses; server enforces |
| Lists | Paginated | Map uses lean `?fields=map` (no photo join) |
| Photos | Long cache | Workers Cache + `Cache-Control: immutable`; no R2 `ListObjects` on normal paths |
| Email / day | 90 (reserve 25 for auth) | Under Resend free 100/day; counters reset at **midnight America/Chicago**; trimmed notify emails stop first |
| Push / day | 2000 | Same Central midnight reset as email |
| PIN send limits | 1/min · 3/hour · 6/day per email · 5/hour · 20/day per IP | D1 `auth_rate_limits` |
| PIN verify limits | 5 wrong/PIN invalidate · 10 fail/email/h → 1h lock · 20 fail/IP/h | D1 `auth_rate_limits` + `login_tokens.attempt_count` |
| New-signup geo | `US` + `TX` via free `request.cf` | Existing users anywhere; bypass: `SUPER_ADMIN_EMAILS` + `GEO_BYPASS_EMAILS` |

`GET /api/usage` is **admin-only** (Admin → Usage, and the You page panel for super admins). Cap enforcement still runs for everyone. **Do not raise caps above free-tier ceilings** unless you accept paid R2.

### Timezone

All user-facing times are **US Central** (`America/Chicago`, CST/CDT). APIs return timestamps as ISO 8601 UTC with a trailing `Z`; legacy D1 `datetime('now')` strings without a zone are treated as UTC when serializing. Daily **email**, **push**, and **per-user photo upload** caps reset at **midnight Central**.

---

## D1 migrations

Bind `treeoneone_db` as `DB`, then:

```bash
npm run db:migrate:remote
# npx wrangler d1 migrations apply treeoneone_db --remote
```

See `migrations/0000_note_legacy_treeoneone_db.md` for the legacy `users` / `submissions` tables.

---

## R2

Bucket **`treeoneone-photos`** → Pages binding **`PHOTOS`** (also in `wrangler.toml`).

---

## Resend

Keep `treeoneone.org` verified for `notifications@treeoneone.org`. Store the API key as the **dashboard secret** `RESEND_API_KEY` (Production and Preview). Without it, sign-in requests fail with HTTP 503 and a message telling you to add the secret.

---

## One-time KV → D1 migration

```bash
curl -X POST "https://treeoneone.org/api/migrate-from-kv" \
  -H "X-Migrate-Secret: YOUR_MIGRATE_SECRET"
```

Idempotent on `legacy_timestamp`. Updates storage / Class A counters when photos import. Unbind `REQUESTS` afterward if desired.

---

## Local development

```bash
npm install
cp .env.example .dev.vars   # edit; include SUPER_ADMIN_EMAILS=joshua@joshuaadrian.com for admin testing
npm run db:migrate:local
npm run dev
```

Usually `http://127.0.0.1:8788`.

Local sign-in without email (requires `DEV_AUTH_SECRET`):

```bash
curl -X POST http://127.0.0.1:8788/api/auth/dev-login \
  -H 'Content-Type: application/json' \
  -c cookies.txt \
  -d '{"email":"joshua@joshuaadrian.com","name":"Josh","secret":"local-dev-secret"}'
```

Smoke test (with `npm run dev` running): `npm run test:smoke`

---

## Admin & delete policy

- **Suspend / ban** — clears sessions and tokens; blocks sign-in and posting.
- **Delete user** — removes account/sessions/tokens. **Spots remain** with `created_by` / `trimmed_by` cleared. Pending uploads are deleted from R2 and storage counters adjusted.
- **Delete spot / photo** — removes D1 rows and R2 objects; decrements tracked storage.
- **Roles** — only `super_admin` can promote/demote `admin`. `super_admin` itself comes from `SUPER_ADMIN_EMAILS`, not in-app promotion.

Mutations require a session. CORS for writes is same-origin / `ALLOWED_ORIGINS` only (no `*`).

---

## API overview

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | `/api/auth/request-link` | no | Email 4-digit PIN (Turnstile + rate limits + geo for new sign-ups) |
| GET | `/api/auth/verify` | no | Legacy magic-link landing → friendly “enter PIN in the app” page |
| POST | `/api/auth/verify-code` | no | Consume email PIN (hashed), set cookie |
| GET | `/api/auth/poll` | no | Gone (410) — handoff removed with PIN-only sign-in |
| POST | `/api/auth/logout` | session | Clear session |
| GET | `/api/auth/me` | cookie | Current user |
| DELETE | `/api/account` | session | Self-delete account + posts + avatar (confirm: `"delete"`) |
| GET/PUT/DELETE | `/api/account/home` | session | Private starting point (`lat`/`lng`/`label`); Texas bounds; owner-only |
| GET | `/api/map-config` | no | Basemap tile URL (CARTO Voyager labels-under when `CARTO_API_KEY` set; else OSM + fallback fields) |
| POST / DELETE | `/api/avatar` | session | Upload / remove own profile photo (WebP/JPEG/PNG ≤60KB; 10/day) |
| GET | `/api/avatars/:userId` | no | Serve avatar (`?v=` cache-bust); long `Cache-Control` |
| POST | `/api/auth/dev-login` | `DEV_AUTH_SECRET` | Local only |
| GET | `/api/spots` | no | List / filter / paginate (`?fields=map` lean) |
| POST | `/api/spots` | yes | Create spot |
| GET | `/api/spots/:id` | no | Detail |
| POST | `/api/spots/:id/trim` | yes | Mark trimmed |
| GET | `/api/leaderboard` | no | Top-10 trimmers + reporters (`?period=all\|year\|month\|week`); Cache API ~5 min |
| POST | `/api/photos/upload` | yes | Upload to R2 (cap-checked) |
| GET | `/api/photos/:id` | no | Serve image (cache + Class B accounting) |
| GET | `/api/usage` | admin | Storage / op / email headroom |
| GET | `/api/geocode` | session | Reverse (`lat`/`lng`) or forward (`q=`); typed queries default to Austin, TX |
| — | `/spot/:id` | no | SPA deep link → spot detail (Pages `_redirects`) |
| — | `/leaderboard` | no | SPA deep link → leaderboard (`?period=`) |
| POST | `/api/migrate-from-kv` | `MIGRATE_SECRET` | Legacy KV import |
| GET | `/api/admin/users` | admin | List/search users |
| PATCH/DELETE | `/api/admin/users/:id` | admin | Role/status or delete |
| GET | `/api/admin/spots` | admin | List/search spots |
| PATCH/DELETE | `/api/admin/spots/:id` | admin | Edit/status/delete |
| DELETE | `/api/admin/photos/:id` | admin | Delete photo + R2 object |
| GET | `/api/admin/audit` | admin | Recent admin actions |
| POST | `/api/admin/push-test` | super admin | Send a test Web Push (+ badge bump) to the caller’s subscriptions |

See also [CHANGELOG.md](./CHANGELOG.md).
