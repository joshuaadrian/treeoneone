#!/usr/bin/env node
/**
 * Smoke test against a running `wrangler pages dev` instance.
 * Requires DEV_AUTH_SECRET in .dev.vars (default: local-dev-secret).
 */
import fs from 'node:fs';
import path from 'node:path';

const base = process.env.TOO_BASE_URL || 'http://127.0.0.1:8788';
const secret = process.env.DEV_AUTH_SECRET || readDevSecret() || 'local-dev-secret';

function readDevSecret() {
  try {
    const raw = fs.readFileSync(path.resolve('.dev.vars'), 'utf8');
    const line = raw.split('\n').find((l) => l.startsWith('DEV_AUTH_SECRET='));
    return line ? line.split('=').slice(1).join('=').trim() : null;
  } catch {
    return null;
  }
}

function parseSetCookie(res) {
  const headers = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  return headers.map((c) => c.split(';')[0]).join('; ');
}

async function main() {
  const jar = { cookie: '' };

  async function req(pathname, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (jar.cookie) headers.cookie = jar.cookie;
    const res = await fetch(`${base}${pathname}`, { ...opts, headers });
    const set = parseSetCookie(res);
    if (set) jar.cookie = set;
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`${opts.method || 'GET'} ${pathname} → ${res.status} ${JSON.stringify(json)}`);
    }
    return json;
  }

  console.log('Smoke against', base);

  await req('/api/auth/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'smoke@treeoneone.test',
      name: 'Smoke',
      secret,
    }),
  });
  console.log('✓ dev login');

  const me = await req('/api/auth/me');
  if (!me.user?.email) throw new Error('me missing user');
  console.log('✓ me', me.user.email);

  // Minimal 1x1 jpeg
  const jpeg = Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAkGBxISEhUSEhIVFhUVFRUVFRUVFRUVFRUWFxUXFhUYHSggGBolGxUVITEhJSkrLi4uFx8zODMtNygtLisBCgoKDg0OGxAQGy0lHyUtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLf/AABEIAAEAAQMBIgACEQEDEQH/xAAbAAACAwEBAQAAAAAAAAAAAAADBAECBQYAB//EABUBAQEAAAAAAAAAAAAAAAAAAAAB/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEAMQAAAB0H//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAEFAn//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/AX//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/AX//xAAUEAEAAAAAAAAAAAAAAAAAAAAg/9oACAEBAAY/An//xAAUEAEAAAAAAAAAAAAAAAAAAAAg/9oACAEBAAE/IX//2gAMAwEAAgADAAAAEPP/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EH//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EH//xAAUEAEAAAAAAAAAAAAAAAAAAAAg/9oACAEBAAE/EH//2Q==',
    'base64'
  );

  const form = new FormData();
  form.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'smoke.jpg');
  form.append('kind', 'before');

  const uploadRes = await fetch(`${base}/api/photos/upload`, {
    method: 'POST',
    headers: jar.cookie ? { cookie: jar.cookie } : {},
    body: form,
  });
  const uploadJson = await uploadRes.json();
  if (!uploadRes.ok) throw new Error(`upload failed ${JSON.stringify(uploadJson)}`);
  const photoId = uploadJson.photo.id;
  console.log('✓ photo upload', photoId);

  const created = await req('/api/spots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address: '1204 W 3rd St, Indianapolis',
      description: 'Branches in the bike lane',
      notifyEmail: 'notify@treeoneone.test',
      lat: 39.77,
      lng: -86.17,
      photoIds: [photoId],
    }),
  });
  const spotId = created.spot.id;
  console.log('✓ create spot', spotId);

  const list = await req('/api/spots?status=needs_trimming');
  if (!list.spots.some((s) => s.id === spotId)) throw new Error('spot missing from list');
  console.log('✓ list spots', list.spots.length);

  // after photo + trim
  const form2 = new FormData();
  form2.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'after.jpg');
  form2.append('kind', 'after');
  const up2 = await fetch(`${base}/api/photos/upload`, {
    method: 'POST',
    headers: jar.cookie ? { cookie: jar.cookie } : {},
    body: form2,
  });
  const up2Json = await up2.json();
  if (!up2.ok) throw new Error(`after upload failed ${JSON.stringify(up2Json)}`);

  const trimmed = await req(`/api/spots/${spotId}/trim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ afterPhotoId: up2Json.photo.id }),
  });
  if (trimmed.spot.status !== 'trimmed') throw new Error('not trimmed');
  console.log('✓ mark trimmed');

  console.log('Smoke OK');
}

main().catch((err) => {
  console.error('Smoke FAILED:', err.message);
  process.exit(1);
});
