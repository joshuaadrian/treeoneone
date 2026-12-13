# TreeOneOne

Mobile-first web app for flagging overhanging branches and marking them trimmed. Hosted on **Cloudflare Pages** with **Pages Functions**, **D1**, and **R2**. Magic-link sign-in via **Resend**.

Browse without an account. Submitting a spot or marking one trimmed requires login.

**Stack choice:** vanilla JS + CSS in `public/` (not Next.js). The multi-screen mobile UX, PWA shell, and API were already working; a static-export Next rewrite would add build complexity without a clear win for this size of app. Brand fonts/artwork stay as-is.

**R2 binding name:** `PHOTOS` → bucket `treeoneone-photos`.

Brand: Typekit (`lisbeth-display`, Barlow), tree illustrations, logo, icons, and the green / pink / yellow palette. New UI (pins, tabs, PWA icons) matches that look.

## Pages project (current)

| Setting | Value |
|--------|--------|
| Project | `treeoneone` |
| Git | this repo, production branch `main`, preview on all branches |
| Build command | `npm run build` |
| Output directory | `dist` |
| Domains | `treeoneone.pages.dev`, `treeoneone.org` |

`npm run build` copies `public/` → `dist/` (no webpack / no Next.js). Source of truth for the UI is `public/`.

---

## Exact bindings / secrets / vars to set on the Pages project

Configure via the Cloudflare API or dashboard (**Settings → Bindings** and **Variables and secrets**). Apply to **Production** and **Preview**.

### Bindings

| Binding name | Type | Production value | Notes |
|--------------|------|------------------|-------|
| `DB` | D1 | `treeoneone_db` (`e8f1b10b-465a-4c0e-a165-68378f18ca08`) | Reuses existing DB; app tables are `app_users` / `spots` / … so legacy `users`/`submissions` are left alone |
| `PHOTOS` | R2 bucket | `treeoneone-photos` | Binding name is **`PHOTOS`** |
| `REQUESTS` | KV namespace | `a7f93f42e9d04cfb8866c26aeca6c7f7` | Preview: `aa0f482e8d9e4769bb6ce18aae663123`. Only for one-time `/api/migrate-from-kv` |

### Secrets

| Name | Required | Notes |
|------|----------|-------|
| `RESEND_API_KEY` | **Yes** | Already set — keep it |
| `MIGRATE_SECRET` | For migration | Header `X-Migrate-Secret` for `/api/migrate-from-kv` |

### Environment variables (plain text)

| Name | Required | Suggested value |
|------|----------|-----------------|
| `APP_URL` | **Yes** (prod) | `https://treeoneone.org` |
| `EMAIL_FROM` | No | `TreeOneOne <notifications@treeoneone.org>` |
| `ALLOWED_ORIGINS` | Recommended | `https://treeoneone.org,https://treeoneone.pages.dev` |
| `GEOCODE_URL` | No | Nominatim by default; `{lat}` / `{lng}` placeholders |
| `GEOCODE_USER_AGENT` | No | Default `TreeOneOne/1.0 (https://treeoneone.org)` |
| `FORCE_SECURE_COOKIES` | No | Rarely needed |
| `DEV_AUTH_SECRET` | **Omit in production** | Enables `/api/auth/dev-login` |
| `SUPER_ADMIN_EMAILS` | **Yes** (prod) | Comma-separated emails granted `super_admin` on every sign-in (e.g. `joshua@joshuaadrian.com`). Not a secret — just allowlisting. |
| `R2_STORAGE_CAP_BYTES` | Recommended | `8589934592` (8 GiB; under 10 GB free) |
| `R2_CLASS_A_MONTHLY_CAP` | Recommended | `800000` (80% of 1M free writes) |
| `R2_CLASS_B_MONTHLY_CAP` | Recommended | `8000000` (80% of 10M free reads) |
| `MAX_UPLOAD_BYTES` | No | `614400` (~600 KB) |
| `MAX_PHOTOS_PER_SPOT` | No | `4` |
| `MAX_UPLOADS_PER_USER_PER_DAY` | No | `20` |
| `SPOTS_PAGE_SIZE` | No | `50` |

### Removable / obsolete

| Name | Action |
|------|--------|
| `CF_KV_NAMESPACE_ID` | Remove — KV is the `REQUESTS` binding |
| `CF_KV_PREVIEW_ID` | Same |

### Build settings to keep

- Build command: `npm run build`
- Output directory: `dist`
- Root: repo root (`functions/` must stay here)

---

## Free-tier safety (hard requirement)

Cloudflare R2 has **no hard spending cap**, so the app enforces ceilings in D1 before paid usage can start.

Verified free tier ([R2 pricing](https://developers.cloudflare.com/r2/pricing/), Standard storage):

| Resource | Free / month |
|----------|----------------|
| Storage | 10 GB-month |
| Class A (writes / lists) | 1,000,000 |
| Class B (reads / GetObject) | 10,000,000 |

### What the app does

| Guard | Default | Behavior |
|-------|---------|----------|
| Storage cap | 8 GiB (`R2_STORAGE_CAP_BYTES`) | Tracks `usage_totals.storage_bytes` on every upload; refuses new uploads with a friendly 503 when full |
| Class A cap | 800k/mo (`R2_CLASS_A_MONTHLY_CAP`) | Incremented on each `PutObject`; uploads pause at cap |
| Class B cap | 8M/mo (`R2_CLASS_B_MONTHLY_CAP`) | Incremented on R2 `GetObject` cache misses; photo reads return 503 when hit (edge/Workers cache still serves hits) |
| Per-file max | ~600 KB | Client compresses to ~1600px / JPEG ~0.75 targeting a few hundred KB; server rejects oversize |
| Photos / spot | 4 | Enforced on create |
| Uploads / user / day | 20 | Enforced on upload |
| List pagination | 50 | `limit`/`offset`; map uses lean `?fields=map` (no photo join) |
| No R2 lists | — | Normal paths never call ListObjects |
| Photo cache | 1 year immutable | Workers `caches.default` + `Cache-Control` so repeats avoid Class B |
| No polling | — | Client refreshes on navigation / actions only |

Usage summary: `GET /api/usage` (storage for everyone; Class A/B counters when signed in). Shown on the Account screen.

**Do not raise caps above free-tier ceilings** unless you intentionally accept paid R2.

---

## D1 database

Uses the existing account database **`treeoneone_db`**
(`e8f1b10b-465a-4c0e-a165-68378f18ca08`). Bind it to Pages as **`DB`**.

App tables use **`app_users`** (not `users`) so the unused legacy `users` /
`submissions` experiment tables are left alone. See
`migrations/0000_note_legacy_treeoneone_db.md`.

Apply schema (after the Pages `DB` binding is set):

```bash
npm run db:migrate:remote
# npx wrangler d1 migrations apply treeoneone_db --remote
```

---

## R2 bucket

Bucket **`treeoneone-photos`** — bind to Pages as **`PHOTOS`** (already named in `wrangler.toml`).

---

## Resend

Keep `treeoneone.org` verified for `notifications@treeoneone.org`. `RESEND_API_KEY` remains a Pages secret.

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
cp .env.example .dev.vars   # edit secrets
npm run db:migrate:local
npm run dev
```

Usually `http://127.0.0.1:8788`.

### Local sign-in without email

```bash
curl -X POST http://127.0.0.1:8788/api/auth/dev-login \
  -H 'Content-Type: application/json' \
  -c cookies.txt \
  -d '{"email":"you@example.com","name":"Josh","secret":"local-dev-secret"}'
```

### Smoke test

With `npm run dev` running:

```bash
npm run test:smoke
```

---

## Product behavior

1. **Auth** — magic link (single-use, ~15 min). Cookie: `HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`.
2. **Submit** — logged-in; photos via native `capture` input + client compress; GPS + `/api/geocode`; stores lat/lng.
3. **Trim** — any logged-in user; optional after photo; notify email via Resend when present.
4. **Map / list** — Leaflet + OSM; filters; paginated list.
5. **PWA** — manifest + icons + service worker app shell.
6. **Admin** — emails in `SUPER_ADMIN_EMAILS` get `super_admin` on login. Admins see an Admin tab (users, spots, usage + audit). All admin mutations are role-checked server-side and written to `audit_log`.

### Admin / delete policy

- **Suspend / ban** — clears sessions and login tokens; blocks magic-link sign-in and posting.
- **Delete user** — removes the account, sessions, and tokens. **Spots remain** on the map with `created_by` / `trimmed_by` cleared (community data kept). Unattached pending uploads are deleted from R2 and storage counters adjusted.
- **Delete spot / photo** — removes D1 rows and R2 objects; decrements tracked storage bytes.
- **Roles** — only `super_admin` can promote/demote `admin`. `super_admin` itself is granted via `SUPER_ADMIN_EMAILS`, not by in-app promotion.

Mutations require a session. CORS for writes is same-origin / `ALLOWED_ORIGINS` only (no `*`).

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
