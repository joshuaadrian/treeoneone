/**
 * Shared client-side image load / progressive downscale / encode.
 * Keeps Safari (iOS canvas ~4096) from OOMing on huge phone photos.
 */

export const MAX_CANVAS_SIDE = 4096;

const HEIC_HINT =
  'This photo format isn’t supported here. On iPhone, try taking a new photo or choosing a JPEG/PNG.';

/**
 * @param {Blob} file
 * @returns {Promise<ImageBitmap|HTMLCanvasElement|HTMLImageElement>}
 */
function looksLikeHeic(file) {
  const type = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '').toLowerCase();
  return type.includes('heic') || type.includes('heif') || /\.hei[cf]$/.test(name);
}

function decodeErrorFor(file) {
  return looksLikeHeic(file)
    ? HEIC_HINT
    : 'Could not read that photo. Try another image, or take a new one.';
}

/**
 * @param {Blob} file
 * @returns {Promise<ImageBitmap|HTMLCanvasElement|HTMLImageElement>}
 */
export async function loadImageSource(file) {
  if (!file) throw new Error('No photo selected');

  // iOS often labels library photos image/heic but still hands over a
  // JPEG-decodable blob — try decode first, only then surface HEIC help.
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      try {
        return await createImageBitmap(file);
      } catch {
        /* fall through to <img> */
      }
    }
  }

  try {
    return await loadViaImgElement(file);
  } catch {
    try {
      return await loadViaDataUrl(file);
    } catch {
      throw new Error(decodeErrorFor(file));
    }
  }
}

async function loadViaImgElement(file) {
  const url = URL.createObjectURL(file);
  try {
    return await decodeHtmlImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadViaDataUrl(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(decodeErrorFor(file)));
    reader.readAsDataURL(file);
  });
  if (!dataUrl) throw new Error(decodeErrorFor(file));
  return decodeHtmlImage(dataUrl);
}

function decodeHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode photo'));
    el.src = src;
  });
}

export function sourceSize(source) {
  const w = source.videoWidth || source.naturalWidth || source.width || 0;
  const h = source.videoHeight || source.naturalHeight || source.height || 0;
  return { w, h };
}

/**
 * Progressively shrink so the longest side ≤ maxDim, never allocating a
 * canvas larger than maxCanvas on a side (iOS Safari memory ceiling).
 * @param {CanvasImageSource} source
 * @param {number} maxDim
 * @param {{ maxCanvas?: number }} [opts]
 * @returns {Promise<CanvasImageSource>}
 */
export async function progressiveDownscale(source, maxDim, opts = {}) {
  const maxCanvas = opts.maxCanvas ?? MAX_CANVAS_SIDE;
  let { w, h } = sourceSize(source);
  if (!w || !h) throw new Error('Could not read that image');
  if (Math.max(w, h) <= maxDim) return source;

  let current = source;
  while (Math.max(w, h) > maxDim) {
    const limit = Math.max(w, h) > maxCanvas ? maxCanvas : maxDim;
    const scale = Math.min(1, limit / Math.max(w, h));
    const nextW = Math.max(1, Math.round(w * scale));
    const nextH = Math.max(1, Math.round(h * scale));
    if (nextW >= w && nextH >= h) break;

    const canvas = document.createElement('canvas');
    canvas.width = nextW;
    canvas.height = nextH;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not prepare image');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, nextW, nextH);

    if (current !== source && typeof current.close === 'function') {
      try {
        current.close();
      } catch {
        /* ignore */
      }
    }

    if (typeof createImageBitmap === 'function' && Math.max(nextW, nextH) > maxDim) {
      try {
        current = await createImageBitmap(canvas);
      } catch {
        current = canvas;
      }
    } else {
      current = canvas;
    }
    w = nextW;
    h = nextH;
  }
  return current;
}

/**
 * Decode + downscale in one step. Never rejects for file size.
 * @param {Blob} file
 * @param {number} maxDim
 * @param {{ maxCanvas?: number }} [opts]
 */
export async function loadAndDownscale(file, maxDim, opts = {}) {
  const raw = await loadImageSource(file);
  try {
    return await progressiveDownscale(raw, maxDim, opts);
  } catch (err) {
    if (raw && typeof raw.close === 'function') {
      try {
        raw.close();
      } catch {
        /* ignore */
      }
    }
    throw err;
  }
}

export function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), type, quality);
  });
}

/**
 * Encode a canvas, stepping quality down until under maxBytes.
 * Prefers WebP when requested and supported; never throws for “too large”
 * until quality is exhausted.
 * @param {HTMLCanvasElement} canvas
 * @param {{ maxBytes: number, preferWebp?: boolean, startQuality?: number, minQuality?: number, fileBase?: string }} opts
 * @returns {Promise<File>}
 */
export async function encodeCanvasToFile(canvas, opts) {
  const maxBytes = opts.maxBytes;
  const preferWebp = opts.preferWebp !== false;
  const minQuality = opts.minQuality ?? 0.28;
  let quality = opts.startQuality ?? 0.82;
  const base = opts.fileBase || 'photo';

  let type = preferWebp ? 'image/webp' : 'image/jpeg';
  let blob = await canvasToBlob(canvas, type, quality);
  if (!blob || blob.size === 0) {
    type = 'image/jpeg';
    blob = await canvasToBlob(canvas, type, quality);
  }
  if (!blob) throw new Error('Could not encode photo');

  while (blob.size > maxBytes && quality > minQuality + 0.001) {
    quality = Math.max(minQuality, +(quality - 0.07).toFixed(2));
    const next = await canvasToBlob(canvas, type, quality);
    if (!next) break;
    blob = next;
  }

  // Last-ditch: try the other format if still oversized
  if (blob.size > maxBytes) {
    const alt = type === 'image/webp' ? 'image/jpeg' : 'image/webp';
    let q = Math.min(quality, 0.5);
    let altBlob = await canvasToBlob(canvas, alt, q);
    if (altBlob && altBlob.size > 0) {
      while (altBlob.size > maxBytes && q > minQuality + 0.001) {
        q = Math.max(minQuality, +(q - 0.07).toFixed(2));
        const next = await canvasToBlob(canvas, alt, q);
        if (!next) break;
        altBlob = next;
      }
      if (altBlob.size < blob.size) {
        type = alt;
        blob = altBlob;
      }
    }
  }

  // Size is only ever checked on this encoded blob — never the source file.
  const ext = type === 'image/webp' ? 'webp' : 'jpg';
  return new File([blob], `${base}.${ext}`, { type });
}

/**
 * Spot / after-photo pipeline: always downscale, never reject for “too large”
 * until quality is driven to the floor (then still return the smallest we got —
 * caller may retry upload). Keeps current max dimensions (default 1600).
 * @param {Blob} file
 * @param {{ maxDim?: number, maxBytes: number, quality?: number }} opts
 */
export async function compressPhoto(file, opts) {
  const maxDim = opts.maxDim ?? 1600;
  const maxBytes = opts.maxBytes;
  const startQuality = opts.quality ?? 0.75;

  // Some browsers leave type empty for camera captures — allow those through.
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Please choose an image');
  }

  let source = await loadAndDownscale(file, maxDim);
  const { w, h } = sourceSize(source);
  if (!w || !h) throw new Error('Could not read that image');

  const scale = Math.min(1, maxDim / Math.max(w, h));
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not prepare photo');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, outW, outH);
  if (typeof source.close === 'function') {
    try {
      source.close();
    } catch {
      /* ignore */
    }
  }

  // Spot photos stay JPEG for broad R2/server compatibility.
  let quality = startQuality;
  let blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  if (!blob) throw new Error('Compression failed');

  let guard = 0;
  while (blob.size > maxBytes && guard < 16) {
    guard += 1;
    const longSide = Math.max(canvas.width, canvas.height);
    const shouldShrink = quality <= 0.45 || blob.size > maxBytes * 1.15 || longSide > 1200;
    if (shouldShrink && longSide > 640) {
      const shrink = longSide > 1400 ? 0.8 : 0.85;
      const nw = Math.max(1, Math.round(canvas.width * shrink));
      const nh = Math.max(1, Math.round(canvas.height * shrink));
      const next = document.createElement('canvas');
      next.width = nw;
      next.height = nh;
      const nctx = next.getContext('2d', { alpha: false });
      nctx.imageSmoothingEnabled = true;
      nctx.imageSmoothingQuality = 'high';
      nctx.drawImage(canvas, 0, 0, nw, nh);
      canvas.width = nw;
      canvas.height = nh;
      const redraw = canvas.getContext('2d', { alpha: false });
      redraw.drawImage(next, 0, 0);
    } else if (quality > 0.32) {
      quality = Math.max(0.32, quality - 0.08);
    } else if (longSide <= 640) {
      break;
    }
    const nextBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
    if (!nextBlob) break;
    if (nextBlob.size >= blob.size && quality <= 0.32 && longSide <= 640) break;
    blob = nextBlob;
  }

  const name = (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg';
  return new File([blob], name, { type: 'image/jpeg' });
}
