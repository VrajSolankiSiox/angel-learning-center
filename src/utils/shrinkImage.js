/** Re-encode an image as a smaller JPEG until it fits maxBytes (best effort). */
export async function shrinkImageBlob(blob, maxBytes) {
  if (!blob || blob.size <= maxBytes || !String(blob.type || "").startsWith("image/")) return blob;
  if (typeof document === "undefined") return blob;

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not read image for email"));
    el.src = dataUrl;
  });

  let quality = 0.72;
  let scale = Math.min(1, 1600 / Math.max(img.width || 1, img.height || 1));
  let next = blob;

  for (let attempt = 0; attempt < 6 && next.size > maxBytes; attempt += 1) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!jpeg) break;
    next = jpeg;
    quality -= 0.12;
    scale *= 0.75;
  }

  return next.size < blob.size ? next : blob;
}
