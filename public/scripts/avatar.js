/**
 * Avatar crop → 256² WebP (JPEG fallback).
 * Always downscales huge phone photos before crop/encode; never rejects for
 * “too large” on the original file — only the resized blob is size-checked.
 */

import {
  encodeCanvasToFile,
  loadAndDownscale,
  sourceSize,
} from './image.js';

const SIZE = 256;
/** Soft target — server AVATAR_MAX_BYTES is 60KB. */
const TARGET_BYTES = 40 * 1024;
const SERVER_MAX_BYTES = 60 * 1024;
/** Working decode size (enough detail for 256² output). */
const DECODE_MAX = 2048;

/**
 * @param {CanvasImageSource} source
 * @param {{ offsetX?: number, offsetY?: number, quality?: number, maxBytes?: number }} [opts]
 * @returns {Promise<File>}
 */
export async function encodeAvatarSquare(source, opts = {}) {
  const { w: sw, h: sh } = sourceSize(source);
  if (!sw || !sh) throw new Error('Invalid image');

  const side = Math.min(sw, sh);
  const maxOffX = Math.max(0, sw - side);
  const maxOffY = Math.max(0, sh - side);
  let ox = opts.offsetX != null ? opts.offsetX : (sw - side) / 2;
  let oy = opts.offsetY != null ? opts.offsetY : (sh - side) / 2;
  ox = Math.max(0, Math.min(maxOffX, ox));
  oy = Math.max(0, Math.min(maxOffY, oy));

  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not crop photo');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, ox, oy, side, side, 0, 0, SIZE, SIZE);

  // Always aim under the server cap (never the original file size).
  const maxBytes = Math.min(opts.maxBytes ?? TARGET_BYTES, SERVER_MAX_BYTES - 4 * 1024);
  return encodeCanvasToFile(canvas, {
    maxBytes,
    preferWebp: true,
    startQuality: opts.quality ?? 0.82,
    minQuality: 0.2,
    fileBase: 'avatar',
  });
}

/** Re-encode an already-square avatar even smaller (413 retry). */
export async function shrinkAvatarFile(file, maxBytes = Math.floor(SERVER_MAX_BYTES * 0.7)) {
  const source = await loadAndDownscale(file, SIZE);
  try {
    return encodeAvatarSquare(source, {
      offsetX: 0,
      offsetY: 0,
      quality: 0.4,
      maxBytes,
    });
  } finally {
    if (typeof source.close === 'function') {
      try {
        source.close();
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Open a simple drag-to-reposition square crop UI.
 * Resolves with a File or null if cancelled.
 * @param {File} file
 * @param {{ toast?: (m: string) => void }} [opts]
 */
export function openAvatarCropper(file, opts = {}) {
  return new Promise(async (resolve) => {
    let bitmap;
    try {
      // Progressive downscale so 48MP iPhone shots don’t OOM Safari.
      bitmap = await loadAndDownscale(file, DECODE_MAX);
    } catch (err) {
      opts.toast?.(err.message || 'Could not read photo');
      resolve(null);
      return;
    }

    const { w: sw, h: sh } = sourceSize(bitmap);
    if (!sw || !sh) {
      opts.toast?.('Could not read photo');
      resolve(null);
      return;
    }

    const side = Math.min(sw, sh);
    let ox = (sw - side) / 2;
    let oy = (sh - side) / 2;

    const overlay = document.createElement('div');
    overlay.className = 'too-avatar-crop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Crop profile photo');
    overlay.innerHTML = `
      <div class="too-avatar-crop__panel">
        <h2 class="too-title too-title--sm">Position your photo</h2>
        <p class="too-hint">Drag to center the part you want. We’ll crop to a square.</p>
        <div class="too-avatar-crop__stage" tabindex="0">
          <canvas class="too-avatar-crop__canvas" width="280" height="280"></canvas>
        </div>
        <div class="too-avatar-crop__actions">
          <button type="button" class="too-btn too-btn--outline" data-crop-cancel>Cancel</button>
          <button type="button" class="too-btn too-btn--primary" data-crop-save>Use photo</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const canvas = overlay.querySelector('.too-avatar-crop__canvas');
    const ctx = canvas.getContext('2d');
    const stage = overlay.querySelector('.too-avatar-crop__stage');

    function draw() {
      const vw = canvas.width;
      const vh = canvas.height;
      ctx.fillStyle = '#0C1B2E';
      ctx.fillRect(0, 0, vw, vh);
      const scale = vw / side;
      const dx = -ox * scale;
      const dy = -oy * scale;
      ctx.drawImage(bitmap, dx, dy, sw * scale, sh * scale);
      ctx.strokeStyle = 'rgba(131, 195, 12, 0.9)';
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, vw - 3, vh - 3);
    }
    draw();

    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    function onPointerDown(e) {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      stage.setPointerCapture?.(e.pointerId);
    }
    function onPointerMove(e) {
      if (!dragging) return;
      const scale = canvas.width / side;
      const dx = (e.clientX - lastX) / scale;
      const dy = (e.clientY - lastY) / scale;
      lastX = e.clientX;
      lastY = e.clientY;
      ox = Math.max(0, Math.min(sw - side, ox - dx));
      oy = Math.max(0, Math.min(sh - side, oy - dy));
      draw();
    }
    function onPointerUp(e) {
      dragging = false;
      try {
        stage.releasePointerCapture?.(e.pointerId);
      } catch {
        /* ignore */
      }
    }

    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerUp);

    function cleanup(result) {
      if (typeof bitmap.close === 'function') {
        try {
          bitmap.close();
        } catch {
          /* ignore */
        }
      }
      overlay.remove();
      resolve(result);
    }

    overlay.querySelector('[data-crop-cancel]')?.addEventListener('click', () => cleanup(null));
    overlay.querySelector('[data-crop-save]')?.addEventListener('click', async () => {
      const saveBtn = overlay.querySelector('[data-crop-save]');
      if (saveBtn) saveBtn.disabled = true;
      try {
        let encoded = await encodeAvatarSquare(bitmap, { offsetX: ox, offsetY: oy });
        // Guarantee under hard server cap before upload.
        if (encoded.size > SERVER_MAX_BYTES) {
          encoded = await encodeAvatarSquare(bitmap, {
            offsetX: ox,
            offsetY: oy,
            quality: 0.35,
            maxBytes: Math.floor(SERVER_MAX_BYTES * 0.85),
          });
        }
        cleanup(encoded);
      } catch (err) {
        if (saveBtn) saveBtn.disabled = false;
        opts.toast?.(err.message || 'Could not crop photo');
      }
    });
  });
}

export function initialsFromUser(user) {
  const name = (user?.name || '').trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }
  const email = (user?.email || '').trim();
  if (email) return email.slice(0, 2).toUpperCase();
  return '??';
}
