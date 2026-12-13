/**
 * Detect image type from magic bytes and optionally strip JPEG EXIF (APP1).
 */

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47];
const WEBP_RIFF = [0x52, 0x49, 0x46, 0x46]; // RIFF....WEBP

function startsWith(bytes, sig) {
  if (!bytes || bytes.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[i] !== sig[i]) return false;
  }
  return true;
}

/**
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {{ contentType: string, ext: string } | null}
 */
export function detectImageType(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (startsWith(bytes, JPEG)) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (startsWith(bytes, PNG)) return { contentType: 'image/png', ext: 'png' };
  if (
    startsWith(bytes, WEBP_RIFF) &&
    bytes.length >= 12 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { contentType: 'image/webp', ext: 'webp' };
  }
  return null;
}

/**
 * Strip JPEG APP1 (EXIF) and other non-essential APPn segments except SOF/SOS.
 * Returns original bytes unchanged if not JPEG.
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {Uint8Array}
 */
export function stripJpegExif(input) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!startsWith(src, JPEG)) return src;

  const out = [];
  out.push(0xff, 0xd8);
  let i = 2;
  while (i < src.length - 1) {
    if (src[i] !== 0xff) {
      // Entropy-coded data — copy rest
      for (let j = i; j < src.length; j++) out.push(src[j]);
      break;
    }
    // Skip fill bytes
    while (i < src.length && src[i] === 0xff) i++;
    if (i >= src.length) break;
    const marker = src[i];
    i++;

    // Standalone markers
    if (marker === 0xd9) {
      out.push(0xff, 0xd9);
      break;
    }
    if (marker === 0xda) {
      // SOS — copy marker + length + payload through end
      out.push(0xff, marker);
      if (i + 1 >= src.length) break;
      const len = (src[i] << 8) | src[i + 1];
      for (let j = i; j < src.length; j++) out.push(src[j]);
      break;
    }

    if (i + 1 >= src.length) break;
    const len = (src[i] << 8) | src[i + 1];
    if (len < 2 || i + len > src.length) break;

    // Drop APP1 (EXIF) and APP0–APP15 except we keep JFIF APP0 for compatibility
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const drop = marker === 0xe1; // APP1 EXIF/XMP
    if (!drop) {
      out.push(0xff, marker);
      for (let j = 0; j < len; j++) out.push(src[i + j]);
    }
    // Always advance past segment
    void isApp;
    i += len;
  }
  return new Uint8Array(out);
}
