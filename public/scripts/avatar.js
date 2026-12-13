/**
 * Avatar crop → 256² WebP (JPEG fallback), under the 60KB server cap.
 * Pinch / wheel / slider zoom, drag pan, circular preview, double-tap reset.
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
/** Working decode size (enough detail for 5× zoom into 256 output). */
const DECODE_MAX = 2048;
const VIEW = 280;
const MAX_ZOOM = 5;
const MIN_ZOOM = 1;

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * @param {CanvasImageSource} source
 * @param {{ offsetX?: number, offsetY?: number, zoom?: number, quality?: number, maxBytes?: number }} [opts]
 * @returns {Promise<File>}
 */
export async function encodeAvatarSquare(source, opts = {}) {
  const { w: sw, h: sh } = sourceSize(source);
  if (!sw || !sh) throw new Error('Invalid image');

  const zoom = clamp(opts.zoom ?? 1, MIN_ZOOM, MAX_ZOOM);
  const cropSide = Math.min(sw, sh) / zoom;
  const maxOffX = Math.max(0, sw - cropSide);
  const maxOffY = Math.max(0, sh - cropSide);
  let ox = opts.offsetX != null ? opts.offsetX : maxOffX / 2;
  let oy = opts.offsetY != null ? opts.offsetY : maxOffY / 2;
  ox = clamp(ox, 0, maxOffX);
  oy = clamp(oy, 0, maxOffY);

  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not crop photo');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, ox, oy, cropSide, cropSide, 0, 0, SIZE, SIZE);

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
      zoom: 1,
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
 * Pinch / wheel / slider zoom + drag pan crop UI.
 * Resolves with a File or null if cancelled.
 * @param {File} file
 * @param {{ toast?: (m: string) => void }} [opts]
 */
export function openAvatarCropper(file, opts = {}) {
  return new Promise(async (resolve) => {
    let bitmap;
    try {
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

    let zoom = MIN_ZOOM;
    let ox = 0;
    let oy = 0;

    function cropSide() {
      return Math.min(sw, sh) / zoom;
    }

    function centerOffsets() {
      const side = cropSide();
      ox = Math.max(0, (sw - side) / 2);
      oy = Math.max(0, (sh - side) / 2);
    }

    function clampPan() {
      const side = cropSide();
      ox = clamp(ox, 0, Math.max(0, sw - side));
      oy = clamp(oy, 0, Math.max(0, sh - side));
    }

    centerOffsets();

    const overlay = document.createElement('div');
    overlay.className = 'too-avatar-crop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Crop profile photo');
    overlay.innerHTML = `
      <div class="too-avatar-crop__panel">
        <h2 class="too-title too-title--sm">Position your photo</h2>
        <p class="too-hint">Pinch or scroll to zoom · drag to pan · double-tap to reset</p>
        <div class="too-avatar-crop__stage" tabindex="0">
          <canvas class="too-avatar-crop__canvas" width="${VIEW}" height="${VIEW}"></canvas>
        </div>
        <label class="too-avatar-crop__zoom">
          <span class="too-avatar-crop__zoom-label">Zoom</span>
          <input type="range" min="1" max="${MAX_ZOOM}" step="0.01" value="1" data-crop-zoom aria-valuemin="1" aria-valuemax="${MAX_ZOOM}">
        </label>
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
    const zoomSlider = overlay.querySelector('[data-crop-zoom]');

    function displaySize() {
      const rect = stage.getBoundingClientRect();
      return Math.max(1, rect.width || canvas.width);
    }

    function viewScale() {
      return displaySize() / cropSide();
    }

    function draw() {
      const vw = canvas.width;
      const vh = canvas.height;
      const side = cropSide();
      const scale = vw / side;
      ctx.fillStyle = '#0C1B2E';
      ctx.fillRect(0, 0, vw, vh);
      ctx.drawImage(bitmap, -ox * scale, -oy * scale, sw * scale, sh * scale);

      // Dim outside the circle (matches header avatar)
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, vw, vh);
      ctx.arc(vw / 2, vh / 2, vw / 2 - 1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(12, 27, 46, 0.52)';
      ctx.fill('evenodd');
      ctx.restore();

      ctx.beginPath();
      ctx.arc(vw / 2, vh / 2, vw / 2 - 2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(131, 195, 12, 0.95)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    draw();

    function setZoom(next, pivotX, pivotY) {
      const prevSide = cropSide();
      const px = pivotX != null ? pivotX : ox + prevSide / 2;
      const py = pivotY != null ? pivotY : oy + prevSide / 2;
      zoom = clamp(next, MIN_ZOOM, MAX_ZOOM);
      const side = cropSide();
      ox = px - side / 2;
      oy = py - side / 2;
      clampPan();
      if (zoomSlider) zoomSlider.value = String(zoom);
      draw();
    }

    function resetView() {
      zoom = MIN_ZOOM;
      centerOffsets();
      if (zoomSlider) zoomSlider.value = '1';
      draw();
    }

    /** @type {Map<number, { x: number, y: number }>} */
    const pointers = new Map();
    let panLast = null;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let panMoved = false;
    let tapCandidate = null;

    function sourcePivotFromClient(e) {
      const rect = stage.getBoundingClientRect();
      const scale = viewScale();
      return {
        x: ox + (e.clientX - rect.left) / scale,
        y: oy + (e.clientY - rect.top) / scale,
      };
    }

    function pointerDistance() {
      const pts = [...pointers.values()];
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }

    function onPointerDown(e) {
      e.preventDefault();
      stage.setPointerCapture?.(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1) {
        panMoved = false;
        tapCandidate = { x: e.clientX, y: e.clientY, t: Date.now() };
        panLast = { x: e.clientX, y: e.clientY };
      } else if (pointers.size === 2) {
        tapCandidate = null;
        panLast = null;
        pinchStartDist = pointerDistance() || 1;
        pinchStartZoom = zoom;
      }
    }

    function onPointerMove(e) {
      if (!pointers.has(e.pointerId)) return;
      e.preventDefault();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size >= 2) {
        tapCandidate = null;
        const dist = pointerDistance();
        if (pinchStartDist > 0 && dist > 0) {
          const mid = [...pointers.values()];
          const cx = (mid[0].x + mid[1].x) / 2;
          const cy = (mid[0].y + mid[1].y) / 2;
          const rect = stage.getBoundingClientRect();
          const scale = viewScale();
          setZoom(
            pinchStartZoom * (dist / pinchStartDist),
            ox + (cx - rect.left) / scale,
            oy + (cy - rect.top) / scale
          );
        }
        return;
      }

      if (panLast) {
        const dxScreen = e.clientX - panLast.x;
        const dyScreen = e.clientY - panLast.y;
        if (Math.hypot(dxScreen, dyScreen) > 6) panMoved = true;
        const scale = viewScale();
        ox -= dxScreen / scale;
        oy -= dyScreen / scale;
        panLast = { x: e.clientX, y: e.clientY };
        clampPan();
        draw();
      }
    }

    function onPointerUp(e) {
      const wasPinching = pointers.size >= 2;
      pointers.delete(e.pointerId);
      try {
        stage.releasePointerCapture?.(e.pointerId);
      } catch {
        /* ignore */
      }

      if (!wasPinching && pointers.size === 0 && tapCandidate && !panMoved) {
        const now = Date.now();
        const dt = now - lastTapTime;
        const dist = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
        if (dt < 340 && dist < 36) {
          resetView();
          lastTapTime = 0;
        } else {
          lastTapTime = now;
          lastTapX = e.clientX;
          lastTapY = e.clientY;
        }
      }
      tapCandidate = null;

      if (pointers.size < 2) pinchStartDist = 0;
      if (pointers.size === 1) {
        const only = [...pointers.values()][0];
        panLast = { x: only.x, y: only.y };
        panMoved = true;
      } else {
        panLast = null;
      }
    }

    function onWheel(e) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      const pivot = sourcePivotFromClient(e);
      setZoom(zoom * factor, pivot.x, pivot.y);
    }

    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerUp);
    stage.addEventListener('wheel', onWheel, { passive: false });

    zoomSlider?.addEventListener('input', () => {
      setZoom(Number(zoomSlider.value) || 1);
    });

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
        let encoded = await encodeAvatarSquare(bitmap, {
          offsetX: ox,
          offsetY: oy,
          zoom,
          maxBytes: TARGET_BYTES,
        });
        if (encoded.size > SERVER_MAX_BYTES) {
          encoded = await encodeAvatarSquare(bitmap, {
            offsetX: ox,
            offsetY: oy,
            zoom,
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

    requestAnimationFrame(() => stage.focus?.());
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
