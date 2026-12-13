/** Client-side avatar crop → 256² WebP (JPEG fallback), ~40KB target. */

const SIZE = 256;
const TARGET_BYTES = 40 * 1024;

/**
 * Load a File/Blob into an ImageBitmap (honors EXIF orientation when supported).
 * @param {Blob} file
 */
export async function loadImageBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      try {
        return await createImageBitmap(file);
      } catch {
        /* fall through */
      }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Center-crop (or offset) source to square and encode.
 * @param {ImageBitmap|HTMLCanvasElement|HTMLImageElement} source
 * @param {{ offsetX?: number, offsetY?: number, quality?: number }} [opts]
 * @returns {Promise<File>}
 */
export async function encodeAvatarSquare(source, opts = {}) {
  const sw = source.width || source.naturalWidth;
  const sh = source.height || source.naturalHeight;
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
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, ox, oy, side, side, 0, 0, SIZE, SIZE);

  let quality = opts.quality ?? 0.82;
  let blob = await canvasToBlob(canvas, 'image/webp', quality);
  let type = 'image/webp';
  if (!blob || blob.size === 0) {
    blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    type = 'image/jpeg';
  }

  // Re-encode down to ~40KB
  while (blob && blob.size > TARGET_BYTES && quality > 0.45) {
    quality -= 0.08;
    const next = await canvasToBlob(canvas, type, quality);
    if (!next) break;
    blob = next;
  }

  if (!blob) throw new Error('Could not encode avatar');
  if (blob.size > 200 * 1024) {
    throw new Error('Could not compress avatar small enough — try a simpler photo.');
  }

  const ext = type === 'image/webp' ? 'webp' : 'jpg';
  return new File([blob], `avatar.${ext}`, { type });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), type, quality);
  });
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
      bitmap = await loadImageBitmap(file);
    } catch (err) {
      opts.toast?.(err.message || 'Could not read photo');
      resolve(null);
      return;
    }

    const sw = bitmap.width;
    const sh = bitmap.height;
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
      // Fit source so the square crop fills the canvas
      const scale = vw / side;
      const dx = -ox * scale;
      const dy = -oy * scale;
      ctx.drawImage(bitmap, dx, dy, sw * scale, sh * scale);
      // Soft vignette outside? already square viewport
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
      bitmap.close?.();
      overlay.remove();
      resolve(result);
    }

    overlay.querySelector('[data-crop-cancel]')?.addEventListener('click', () => cleanup(null));
    overlay.querySelector('[data-crop-save]')?.addEventListener('click', async () => {
      try {
        const encoded = await encodeAvatarSquare(bitmap, { offsetX: ox, offsetY: oy });
        cleanup(encoded);
      } catch (err) {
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
