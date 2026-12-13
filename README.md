# TreeOneOne

**[treeoneone.org](https://treeoneone.org)** is a mobile-first web app for getting overhanging branches out of people’s faces.

Anyone can browse. To participate you sign in with an **emailed magic link** (no passwords). Logged-in people can:

- **Report a spot** that needs trimming — one or more photos (phone camera / file picker), address filled from GPS when possible, plus an optional “notify me” email
- **See every spot** on a map and a filterable list (needs trimming vs trimmed)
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
| Map | Leaflet + OpenStreetMap |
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

Configure on the Pages project (**Settings → Bindings** / **Variables and secrets**) for Production and Preview.

### Bindings

| Binding | Type | Value | Notes |
|---------|------|-------|-------|
| `DB` | D1 | `treeoneone_db` (`e8f1b10b-465a-4c0e-a165-68378f18ca08`) | App tables use `app_users` so legacy experiment `users` / `submissions` are left alone |
| `PHOTOS` | R2 | `treeoneone-photos` | Binding name is **`PHOTOS`** |
| `REQUESTS` | KV | `a7f93f42e9d04cfb8866c26aeca6c7f7` | Preview: `aa0f482e8d9e4769bb6ce18aae663123`. Only for one-time KV → D1 import |

### Secrets

| Name | Required | Notes |
|------|----------|-------|
| `RESEND_API_KEY` | **Yes** | Magic links + cleaned-up emails |
| `MIGRATE_SECRET` | For migration | Header `X-Migrate-Secret` on `/api/migrate-from-kv` |

### Environment variables

| Name | Required | Suggested value |
|------|----------|-----------------|
| `APP_URL` | **Yes** (prod) | `https://treeoneone.org` |
| `SUPER_ADMIN_EMAILS` | **Yes** (prod) | `joshua@joshuaadrian.com` (comma-separated allowlist; grants `super_admin` on sign-in) |
| `EMAIL_FROM` | No | `TreeOneOne <notifications@treeoneone.org>` |
| `ALLOWED_ORIGINS` | Recommended | `https://treeoneone.org,https://treeoneone.pages.dev` |
| `GEOCODE_URL` | No | Nominatim by default; `{lat}` / `{lng}` placeholders |
| `GEOCODE_USER_AGENT` | No | Default `TreeOneOne/1.0 (https://treeoneone.org)` |
| `FORCE_SECURE_COOKIES` | No | Rarely needed |
| `DEV_AUTH_SECRET` | **Omit in production** | Local `/api/auth/dev-login` only |
| `R2_STORAGE_CAP_BYTES` | Recommended | `8589934592` (8 GiB; under 10 GB free) |
| `R2_CLASS_A_MONTHLY_CAP` | Recommended | `800000` (80% of 1M free writes) |
| `R2_CLASS_B_MONTHLY_CAP` | Recommended | `8000000` (80% of 10M free reads) |
| `MAX_UPLOAD_BYTES` | No | `614400` (~600 KB) |
| `MAX_PHOTOS_PER_SPOT` | No | `4` |
| `MAX_UPLOADS_PER_USER_PER_DAY` | No | `20` |
| `SPOTS_PAGE_SIZE` | No | `50` |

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

`GET /api/usage` (and the Admin → Usage tab) shows storage used vs cap and monthly ops. **Do not raise caps above free-tier ceilings** unless you accept paid R2.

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

Keep `treeoneone.org` verified for `notifications@treeoneone.org`. Store the API key as `RESEND_API_KEY`.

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
| POST | `/api/auth/request-link` | no | Email magic link |
| GET | `/api/auth/verify?token=` | no | Consume token, set cookie |
| POST | `/api/auth/logout` | session | Clear session |
| GET | `/api/auth/me` | cookie | Current user |
| POST | `/api/auth/dev-login` | `DEV_AUTH_SECRET` | Local only |
| GET | `/api/spots` | no | List / filter / paginate (`?fields=map` lean) |
| POST | `/api/spots` | yes | Create spot |
| GET | `/api/spots/:id` | no | Detail |
| POST | `/api/spots/:id/trim` | yes | Mark trimmed |
| POST | `/api/photos/upload` | yes | Upload to R2 (cap-checked) |
| GET | `/api/photos/:id` | no | Serve image (cache + Class B accounting) |
| GET | `/api/usage` | optional | Storage / op headroom |
| GET | `/api/geocode` | no | Reverse geocode |
| POST | `/api/migrate-from-kv` | `MIGRATE_SECRET` | Legacy KV import |
| GET | `/api/admin/users` | admin | List/search users |
| PATCH/DELETE | `/api/admin/users/:id` | admin | Role/status or delete |
| GET | `/api/admin/spots` | admin | List/search spots |
| PATCH/DELETE | `/api/admin/spots/:id` | admin | Edit/status/delete |
| DELETE | `/api/admin/photos/:id` | admin | Delete photo + R2 object |
| GET | `/api/admin/audit` | admin | Recent admin actions |

See also [CHANGELOG.md](./CHANGELOG.md).
