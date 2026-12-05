// Photo validation for POST /api/quote (Prompt 06). JPG, PNG, WebP; 8 MB each; up to 5 (quote.config.json).
// The type is decided by the file's first bytes (magic numbers), never by the filename or the declared type.
// Any bad file rejects the whole request (the caller stores nothing).
import cfg from "../../config/quote.config.json";

const M = cfg.messages;

/** Detect the image type from the first bytes. Returns { type, ext } or null. */
export async function sniffImage(file) {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return { type: "image/png", ext: "png" };
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

const isFile = (v) => typeof v === "object" && v !== null && typeof v.arrayBuffer === "function";

/**
 * @param {FormDataEntryValue[]} entries every value posted as "photos"
 * @returns {Promise<{ ok: true, photos: { file: File, type: string, ext: string, bytes: number }[] } | { ok: false, error: string }>}
 */
export async function validatePhotos(entries) {
  const posted = entries.filter((e) => e !== "");
  const files = posted.filter(isFile);
  if (files.length !== posted.length) return { ok: false, error: M.fileType };      // a text value posing as a photo
  if (files.length > cfg.maxPhotos) return { ok: false, error: M.fileCount };
  const photos = [];
  for (const f of files) {
    if (f.size === 0) return { ok: false, error: M.fileEmpty };
    if (f.size > cfg.maxPhotoBytes) return { ok: false, error: M.fileSize };
    const kind = await sniffImage(f);
    if (!kind) return { ok: false, error: M.fileType };
    photos.push({ file: f, type: kind.type, ext: kind.ext, bytes: f.size });
  }
  return { ok: true, photos };
}
