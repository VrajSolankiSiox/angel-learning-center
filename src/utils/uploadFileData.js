import { shrinkImageBlob } from "./shrinkImage";

const IES_UPLOAD_ID = "completed_ies";

/**
 * Room for files that cannot be shrunk (PDF scans). The email limit is 3.8 MB and the forms use
 * about 1.2 MB; the remainder leaves some space for photos, which are compressed on send.
 */
export const MAX_PDF_UPLOAD_BYTES = 2.3 * 1024 * 1024;

/** Total size of uploads that cannot be compressed before emailing. */
export function fixedUploadBytes(files = {}) {
  return Object.values(files)
    .flat()
    .filter((file) => file && !String(file.type || "").startsWith("image/"))
    .reduce((sum, file) => sum + (file.size || 0), 0);
}

/** Browser storage holds about 5 MB in total, so full-size phone photos do not fit. */
const MAX_STORED_IMAGE_BYTES = 350 * 1024;

async function shrinkForStorage(file) {
  try {
    return await shrinkImageBlob(file, MAX_STORED_IMAGE_BYTES);
  } catch (err) {
    console.warn("Keeping original image, could not shrink:", err);
    return file;
  }
}

export function shouldRetainUploadData() {
  return true;
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export async function filesToUploadMeta(fileList, { uploadedBy = "parent", note = "", retainData = false } = {}) {
  const files = Array.from(fileList || []);
  return Promise.all(
    files.map(async (file) => {
      const meta = {
        name: file.name,
        size: file.size,
        type: file.type,
        uploadedAt: new Date().toISOString(),
        uploadedBy,
        note: String(note || "").trim(),
      };

      if (retainData) {
        const stored = await shrinkForStorage(file);
        if (stored !== file) {
          meta.name = `${file.name.replace(/\.[^.]+$/, "")}.jpg`;
          meta.size = stored.size;
          meta.type = stored.type;
        }
        meta.dataUrl = await readDataUrl(stored);
      }

      return meta;
    })
  );
}

export { IES_UPLOAD_ID };
