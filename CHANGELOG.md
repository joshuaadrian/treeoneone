# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.42] - 2026-12-31

### Added

- Reliable new-version detection: uncached `/version.json` stamped at build time; client polls on load, when the tab becomes visible, on `online`, and every 5 minutes while visible (also calls `registration.update()`). An M3 inverse-surface snackbar (“A new version of TreeOneOne is ready” / Refresh) replaces the old “Update ready” banner; Refresh activates a waiting service worker or cache-busts reload. Deferred while Report has unsaved input; dismiss hides until a newer build.

## [2.0.41] - 2026-12-31

### Fixed

- Map M1 chrome: legend chips float with no wrapper ring/background (8px gap, check + secondary-container selected, opaque outlined unselected); custom 42×110 zoom/locate stack at top-right wired to Leaflet `zoomIn`/`zoomOut` + locate (stock Leaflet zoom hidden); tapped-pin preview card matches Figma (status + “Tapped pin · …” row, Title Medium address, Body Medium note, radius 16); pins are 22px circles (berry / primary) with a 30px selected state.
- Report opens as an M3 bottom sheet over the current view (`#report`), not a tab page; Report nav no longer shows a green rectangular outline (tap-highlight off, focus-visible on the squircle only).

## [2.0.40] - 2026-12-31

### Changed

- Strict match-to-Figma Direction M3 at 390px (specs in redesign-m3/specs): app bar 64 / padding 16; nav bar 80 with 70×52 slots, 64×32 sage indicator, raised berry Report squircle; spot cards radius 12 padding 16×14 gap 6 with Roboto Title Medium addresses; filter chips 32 / radius 8; status chips 24 Label Small; List hero primary-container radius 16 with 68×92 mascot; search 48 / radius 28. Desktop keeps the 2.0.39 layout with the same component specs. Kept product rules: email PIN + Turnstile two-step auth (no password), “Log in / Sign up” header, 1–4 photos, Suspend-only admin, Light default + Appearance on You, existing wordmark, Report gate, browser-aware A2HS on M8 layout.

## [2.0.39] - 2026-12-31

### Fixed

- Desktop header tabs show the same icons as mobile nav (map, list, +, trophy, person); Report stays the berry tonal pill with +.
- Map Spots sidebar: cards top-aligned with a 12px gap (no vertical stretch); status chips hug content; heading, filter chips, count, and cards share the same horizontal padding.
- Map overlay filter chips: drop the outer outlined ring; chips sit on a subtle surface-container strip.
- Mobile List `md-filter-chip` row: remove host double border; keep All fully visible on the scrolling chip row.
- CSP: allow the FOUC theme inline script via its sha256 in both enforced and report-only `script-src` (no `unsafe-inline`). Build stamps hashes into `dist/_headers`; `npm run test:csp` fails if any public HTML inline script lacks a matching hash or if inline event handlers appear.
- Turnstile: render exactly one managed widget per auth email-step visit (tracked widget id + `remove` on leave / PIN step). Never call `execute()` on focus/input; no repeated `render()`. Reset only after error, expiry, timeout, or a consumed token. Theme is set once at first render from Appearance.
- Auth is a two-step UI: after “Email me a PIN”, hide email / name / mode switch / Turnstile and show the PIN step (M3 outlined field, masked email line, Log in/Verify, Use a different email, Resend with 30s cooldown). Step state survives `syncAuthUi` so the email form cannot bounce back.

## [2.0.38] - 2026-12-31

### Changed

- Direction M3 polish: dark wordmark via on-surface mask; filter chips sentence case on one scrolling row with secondary-container selection (no Material Web purple); list head count + sort on one padded row; status/date sentence case; map Material Web `--md-*` tokens to the app palette.
- Display/Headline L+M use self-hosted AG Snax Display Regular (400) with Barlow Condensed (OFL) fallback; Zilla Slab removed. New typescale sizes (weight 400, tracking 0) with narrow-viewport clamp; woff2 preloaded.
- Desktop Map sidebar uses surface tokens, clean M3 header, stacked spot cards, ~360–400px width; Report is a tertiary-container + button; content pages max-width centered.
- Appearance setting on You (signed-in and signed-out): Light (default), Dark, or Match system. Remembers in localStorage, persists to D1 when signed in, FOUC-free head script, live theme-color + CARTO basemap swap. No header theme toggle; OS scheme is not followed unless Match system is chosen.
- Signed-out Report shows an M3 gate card with Log in / Sign up; each opens You auth in the matching mode and returns to Report after sign-in.

## [2.0.37] - 2026-12-31

### Changed

- Direction M3 redesign: Material 3 tokens (light/dark via `prefers-color-scheme`), self-hosted Roboto + display face via `--app-font-display` in `fonts.css`, vendored `@material/web` ESM bundle, M3 nav with raised berry Report squircle, CARTO Dark Matter basemap in dark mode. Replaces Direction A.

## [2.0.36] - 2026-12-30

### Changed

- “I’ve already added it” now dismisses the Add to Home Screen tip for the signed-in **account** (`a2hs_dismissed` in D1), not only the current browser. The flag is returned on `/api/auth/me`, synced from localStorage on sign-in, and never auto-shows the tip in standalone. The You-tab how-to row still opens manually.

## [2.0.35] - 2026-12-30

### Changed

- Add to Home Screen how-to matches the real browser/OS (UA + `userAgentData` + iPadOS desktop-UA). Covers iOS Safari Share vs ••• by major version, other iOS browsers, in-app browsers, Android Chrome BIP + menus, Samsung/Firefox/Edge/Opera, and desktop Chrome/Edge/Safari/Firefox. Shows detected browser/OS with steps for other browsers.
- Signed-out header CTA reads **Log in / Sign up**.
- Auth form has Log in and Sign up modes; optional name field only in Sign up. Turnstile + PIN flow unchanged.

## [2.0.34] - 2026-12-13

### Fixed

- You profile is a single card again (no nested lime box); tree-two sits in the header. List spot cards drop the outer green ring and use A-style borders only. Mobile tabs clip horizontal overflow at 375–390px.

## [2.0.33] - 2026-12-13

### Fixed

- Avatar “Edit photo” no longer uses `capture`, so iPhone can pick from the Photo Library. Report/trim photo pickers likewise offer library or camera. HEIC decode tries JPEG fallbacks and shows an on-screen error if it still fails.

## [2.0.32] - 2026-12-13

### Fixed

- Map pin preview card stacks like a Spot Card (status, ellipsized address, description, date · distance) and hides the add-to-home banner while open so neither overlaps the tab bar.

## [2.0.31] - 2026-12-13

### Changed

- Direction A “Polished Classic” redesign: Stint Ultra Condensed + self-hosted Barlow, raised Report tab, Admin via You, restyled Map/List/Report/Top/You/Admin. Map legend counts + pin preview card; List nearest sort; You stats + settings rows; ranks/badges from lifetime trims.

## [2.0.30] - 2026-12-13

### Added

- Home-screen app icon badges for unread new spots (Badging API in the service worker + client). Push payloads bump the count; opening Map or List clears it. Super-admin **Send test push** on Admin → Usage.

### Fixed

- Nearby push matches against `notification_prefs` home with fallback to the profile starting point; new-spot notify waits for geocode coords when the submit had no lat/lng.

## [2.0.29] - 2026-12-13

### Added

- Main map pin clustering via vendored Leaflet.markercluster (no CDN). Bubbles show the count and color by needs-trimming / trimmed mix; tap zooms to bounds, same-spot pins spiderfy, clustering stops around zoom 17.

## [2.0.28] - 2026-12-13

### Fixed

- Turnstile managed challenge is started with `execute` after the widget is on screen, so a visible sign-in can receive a token without a second render.

## [2.0.27] - 2026-12-13

### Fixed

- Main map startup fit uses continuous zoom (`zoomSnap` 0, button step 0.5) so the priority circle can sit about 8px inside the free map instead of flooring to a quarter step.
- Sign-in Turnstile renders once, only while the sign-in view is visible. Errors reset the widget and show “Verification failed — tap to try again,” including a note about browser device emulation. PIN requests are not sent without a fresh token, and a second click cannot reuse it. Server returns `turnstile_missing`, `turnstile_failed`, or `turnstile_reused`.
- Display font: Typekit’s Lisbeth WOFF2 failed Chrome’s font sanitizer (`OTS … decompressed size`). Same face is now a self-hosted WOFF2 with a normal brotli transform, served without a stacked Content-Encoding.

## [2.0.26] - 2026-12-13

### Changed

- Main map uses fractional zoom (`zoomSnap` 0.25, `zoomDelta` 0.5) and fits the priority-radius circle on startup with ~8px padding, inset so the circle stays clear of the legend and the install banner / tab bar.

## [2.0.25] - 2026-12-13

### Changed

- **Priority radius** lives under Starting point on You (same `nearby_radius_m` value nearby push uses). Main map shows an owner-only light-gray circle sized to that radius (replacing the yellow home dot), fits bounds to it on startup, and updates live when the radius changes. Notifications section points to Starting point for the radius.

## [2.0.24] - 2026-12-13

### Changed

- Map tiles: CARTO style switched from Positron (`light_all`) to **Voyager labels-under** (`rastertiles/voyager_labels_under`, retina `{r}`). Same `/api/map-config` + OSM fallback path; pin rim shadow nudged slightly for warmer land fills.

## [2.0.23] - 2026-12-13

### Added

- **CARTO basemap** with free API key: `GET /api/map-config` reads Pages secret `CARTO_API_KEY` and returns the keyed tile URL (`?key=`). Client falls back to OpenStreetMap after several `tileerror`s so the map never stays on broken tiles. CSP allows `*.basemaps.cartocdn.com`. Key is never committed; visible in the browser as a tile key (expected).

## [2.0.22] - 2026-12-13

### Added

- **Private starting point (home)** on the You page: set by address (Austin-biased geocode), GPS, or dragging a pin; clear/change anytime. Stored on `app_users` (`home_lat` / `home_lng` / `home_label`), validated to Texas bounds. Main map and Submit open near home when set (spot deep links unchanged). Owner-only subtle home marker. One-time dismissible prompt after first sign-in. Never returned in public/spot/leaderboard APIs.

## [2.0.21] - 2026-12-13

### Fixed

- Map tiles: revert CARTO Positron. `*.basemaps.cartocdn.com` now returns HTTP 200 **“API KEY REQUIRED”** placeholder PNGs (carto.com/basemaps/apikey), so the live map showed that watermark. Restored OpenStreetMap raster tiles (previous working provider) on every map.

## [2.0.20] - 2026-12-13

### Changed

- Map tiles: attempted CARTO Positron (`light_all`) — **reverted in 2.0.21** after CARTO began requiring an API key (placeholder tiles).

## [2.0.19] - 2026-12-13

### Changed

- **PIN-only sign-in**: emailed **4-digit PIN** (10 min, hashed in D1, max 5 wrong attempts). Magic links, confirm numbers, and cross-context handoff/`poll` removed. Account UI uses a 4-box PIN entry with resend cooldown.

### Security

- Anti-spam on every PIN send: Cloudflare Turnstile, honeypot, disposable-email block, send limits (email 3/h · 6/d, IP 5/h · 20/d, global Resend cap), verify lockouts (10 fail/email/h → 1h lock, 20 fail/IP/h), timing-safe PIN hash compare, optional `auth_abuse_log`
- **New sign-ups geo-limited** to Texas via free Cloudflare `request.cf` (`country == US` && `regionCode == TX`). Existing users and `SUPER_ADMIN_EMAILS` / `GEO_BYPASS_EMAILS` bypass. Blocked requests get a friendly Austin/Texas message and never hit Resend. Rule lives in `SIGNUP_GEO_RULE` for a future Austin radius tighten.

## [2.0.18] - 2026-12-13

### Added

- Avatar cropper: pinch-to-zoom, wheel/trackpad zoom, drag pan, zoom slider, circular mask preview, double-tap reset (cover → 5×); still encodes under the 60KB avatar cap

## [2.0.17] - 2026-12-13

### Fixed

- iPhone “too large” uploads: always progressive-downscale client-side (≤4096 canvas) before upload for avatars, spot photos, and after photos; size checks run only on the resized blob (never the original); encode under the server cap with one automatic 413 retry

## [2.0.16] - 2026-12-13

### Added

- **Leaderboard** (`/leaderboard`): top-10 trimmers and reporters with Week/Month/Year/All-time filters (America/Chicago calendar periods), champion badges on the board, spot detail, and You page. Public `GET /api/leaderboard` with ~5 minute Cache API caching.

## [2.0.15] - 2026-12-13

### Changed

- Site-review (TOO-16) performance and free-tier hardening: WebP tree art, self-hosted Leaflet, map first-paint, edge-cached `/api/spots`, Turnstile on sign-in (lazy-loaded), geocode session + cache, poll backoff, atomic spot submits, CSP report-only, robots/OG, and related fixes.

## [2.0.14] - 2026-12-13

### Security

- Magic-link GET no longer consumes the token or issues a session. Opening the link shows a confirm page that requires the **2-digit number** displayed in the requesting app (blocks email-scanner / pending-ID handoff theft). Email includes request time (Central) and approximate city.

## [2.0.13] - 2026-12-13

### Fixed

- Display times in US Central (`America/Chicago`): API timestamps are ISO 8601 UTC with `Z`; the client formats with `Intl` + a `CT` suffix. Legacy D1 `datetime('now')` strings without a zone are parsed as UTC (fixes “2:53 AM” for an 8:53 PM CST report)

### Changed

- Daily email, push, and per-user photo upload caps reset at midnight Central (documented in README)

## [2.0.12] - 2026-12-13

### Changed

- Spot detail: show the submitter’s address prominently under the map (pin + Directions link to Apple Maps on iOS / Google Maps otherwise). If the stored address is empty or the bare Austin fallback, reverse-geocode (or show coordinates) for the title and address line instead of “Austin, TX”

## [2.0.11] - 2026-12-13

### Fixed

- Returning users / installed app blank screen: ES module imports are now build-stamped with `?v=<version>-<commit>` so they cannot pair with a stale service-worker or CDN-cached `austin.js` (etc.). SW serves `/scripts` + `/styles` network-first when unversioned; versioned assets use SWR. `controllerchange` reloads once. Pages `_headers` set `no-cache` on HTML, `sw.js`, and unversioned JS/CSS. Build fails if any relative import lacks `?v=`
- Zone Browser Cache TTL on `treeoneone.org` set to Respect Existing Headers (was 14400s, which overrode `_headers`); `npm run test:module-cache` simulates a poisoned SW cache then verifies Chromium + WebKit recovery against production

## [2.0.10] - 2026-12-13

### Added

- Profile photo on You: take/choose/remove, drag-to-position square crop, client 256² WebP (~40KB), EXIF orientation via `createImageBitmap`
- Avatars in R2 (`avatars/<userId>-<version>.*`) with D1 `avatar_key` / `avatar_updated_at`; `POST|DELETE /api/avatar`, public `GET /api/avatars/:userId?v=`; 200KB server max; 10 changes/day; long cache + versioned URLs
- Round avatar (or initials) in the header chip; optional avatars beside reporter/trimmer on spot detail; account wipe and admin delete clear R2; super admin can remove any user’s avatar

## [2.0.9] - 2026-12-13

### Added

- Sign-in 6-digit one-time code in the same magic-link email (hashed in D1; 15 min; max 5 wrong attempts; IP rate-limit on verify); Account UI with `autocomplete="one-time-code"`
- Cross-context handoff: `pendingId` from `POST /api/auth/request-link`, client polls `GET /api/auth/poll` every ~3s; opening the link in Safari signs that browser in and lets the home-screen app claim its own session once; landing copy tells you to switch back
- Manifest: `launch_handler.client_mode: navigate-existing`, `handle_links: preferred`, `related_applications` for Android installed-app link capture / `getInstalledRelatedApps`

### Fixed

- Add to Home Screen tip never shows in standalone / on the magic-link landing; dismiss and “I've already added it” persist permanently; related-apps detection when supported

## [2.0.8] - 2026-12-13

### Added

- Spot detail view (TOO-9): map pin (trimmed / needs-trimming colors), before/after photos with full-size lightbox, address/notes/status/dates/reporter/trimmer (display name only for non-admins), distance when location already granted, mark-trimmed + super-admin actions
- Shareable deep links at `/spot/<id>` (`public/_redirects` + service worker); browser Back closes the sheet; push notifications open the same path
- Forward geocode: `GET /api/geocode?q=` appends `, Austin, TX` when city/state/zip missing, Nominatim viewbox/bounded bias for Austin; submit form looks up typed addresses the same way

### Changed

- Address placeholder “Street address in Austin”; client assumes Austin before geocoding; spot create normalizes address server-side
- Public spot list/detail omit emails unless the viewer is an admin

## [2.0.7] - 2026-12-13

### Changed

- Desktop (≥900px): header inline nav, map + sidebar split, centered reading cards for Submit/You/Admin, centered dialogs, hover/focus polish; phone layout unchanged
- Free-tier headroom on You is super-admin only; `GET /api/usage` is admin-only (403 otherwise). Cap enforcement unchanged for everyone
- Resend budget: `EMAIL_DAILY_CAP` (default 90) with last `EMAIL_AUTH_RESERVE` (25) held for sign-in links; magic-link rate limits per email/IP; admin usage shows today’s email count

## [2.0.6] - 2026-12-13

### Fixed

- “Use my location” no longer overwrites real GPS with Austin when reverse geocode fails; geolocation errors are split from geocode errors; high-accuracy then low-accuracy retry; permission-denied shows inline iOS/Safari enable steps without filling Austin into the address; accuracy (e.g. ±40 m) shown in status; submit preview map pin; `Permissions-Policy: geolocation=(self)`; Nominatim reverse uses exact lat/lng (no Austin viewbox snap)
- Friendly first-tap location primer modal (TOO-5) when permission is prompt/unknown — explains while-open use only, then Allow location / Not now; denied shows enable steps; never prompts on page load
- Map legend is a Leaflet control (not in the transforming map pane) so it stays fixed while panning / on iOS chrome resize; restyled as a chip with marker-matching dots and safe edge spacing
- Account “Your privacy” section (visible signed in or out)
- Signed-in “Delete my account and posts” with typed confirm modal; `DELETE /api/account` wipes spots/photos/R2, sessions, push prefs, and the user (super admin blocked)

## [2.0.5] - 2026-12-13

### Added

- Web Push notifications (VAPID): per-user toggles for trimmed spots, nearby (home pin + radius), all Austin, and admin events; Account opt-in; SW `push` / `notificationclick`; daily/event send caps; D1 `push_subscriptions` + `notification_prefs`

## [2.0.4] - 2026-12-13

### Added

- Add to Home Screen CTA: dismissible map/list banner (14-day localStorage), Account entry, iOS Safari step sheet (Share icon), non-Safari iOS copy-link prompt, and Chromium `beforeinstallprompt` Install flow

## [2.0.3] - 2026-12-13

### Fixed

- iOS Add to Home Screen: service worker now network-first for HTML/manifest (build-stamped cache name), cache-busted icon URLs, opaque root `/apple-touch-icon.png` (+ precomposed), and `apple-mobile-web-app-title`

## [2.0.2] - 2026-12-13

### Changed

- Favicon and PWA icons regenerated from the site’s tree badge artwork (ico/svg/png, apple-touch 180, manifest any + maskable 192/512)

## [2.0.1] - 2026-12-13

### Fixed

- Map no longer overlaps the sticky header on phones (safe-area-aware header height, Leaflet stacking contained, chrome z-index above map controls)

### Changed

- Default map center/zoom and location fallbacks target **Austin, TX**; reverse geocode biased to the Austin metro; soft warning (not a hard block) for submissions far outside the area

## [2.0.0] - 2026-12-12

Rebuild of TreeOneOne as a mobile-first Cloudflare Pages app (this PR).

### Added

- Magic-link sign-in via Resend (single-use, expiring tokens; HttpOnly Secure SameSite session cookie)
- Cloudflare D1 schema and migrations (`app_users`, sessions, login tokens, spots, photos, usage counters, audit log)
- Photo storage on Cloudflare R2 (`PHOTOS` → `treeoneone-photos`) with client-side compress/resize before upload
- GPS + reverse geocode (`/api/geocode`) to fill addresses; lat/lng stored on spots
- Map view (Leaflet + OpenStreetMap) and filterable, paginated list view
- Mark trimmed flow with optional after photo and Resend “cleaned up” email (includes after-photo link when present)
- PWA: web app manifest, icons, and service worker for the app shell
- Free-tier guardrails: configurable storage and Class A/B caps, per-file / per-spot / daily upload limits, usage summary API and UI
- Super-admin seeding via `SUPER_ADMIN_EMAILS`; Admin section for users, spots, photos, usage, and audit log
- One-time `/api/migrate-from-kv` path to import legacy KV `requests` into D1/R2
- Local `wrangler pages dev` workflow, smoke test script, and expanded README setup docs

### Changed

- Replaced laravel-mix / webpack static page with vanilla `public/` UI (`npm run build` copies to `dist/`)
- Replaced single KV JSON array with D1 tables; photos no longer stored as data URLs in KV
- Replaced open CORS `*` mutation APIs with same-origin / allowlisted CORS and auth on writes
- Reused existing D1 database `treeoneone_db` with `app_users` to avoid colliding with unused legacy `users` / `submissions` tables
- `wrangler.toml` now declares `[vars]` and full `[env.preview]` bindings/vars (Pages source of truth); secrets stay dashboard-only; `APP_URL` derives from request origin on `*.pages.dev`

### Security

- Auth required to submit spots and mark trimmed; suspended/banned accounts cannot sign in or post
- Admin mutations enforced server-side from the session role (never trust the client) and recorded in `audit_log`
- Upload type/size limits; no wildcard CORS on write endpoints
- R2 usage tracked so the app refuses work before crossing Cloudflare free-tier ceilings

## [1.0.0] - 2025-07-11

Original TreeOneOne site on Cloudflare Pages (feature set as of `c3d7df6` on `main` before the 2.0 rebuild).

### Added

- Branded landing page (Typekit fonts, tree illustrations, playful copy) with a request form (address, optional notify email, author, description)
- In-browser camera capture via canvas for request photos
- Cloudflare Pages Functions to list, save, and delete requests stored as a JSON array under a single KV key (`requests`)
- Resend email from `notifications@treeoneone.org` when a request was marked cleaned up / deleted
- laravel-mix build piping `assets/` into `dist/` for Pages (`pages_build_output_dir = dist`)

[2.0.0]: https://github.com/joshuaadrian/treeoneone/compare/c3d7df6...HEAD
[1.0.0]: https://github.com/joshuaadrian/treeoneone/tree/c3d7df6
