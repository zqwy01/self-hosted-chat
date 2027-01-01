/** Decode an image blob's natural dimensions (createImageBitmap when available, Image fallback). */
export async function imageDims(blob: Blob): Promise<{ w: number; h: number }> {
  if (typeof createImageBitmap === 'function') {
    const b = await createImageBitmap(blob);
    const out = { w: b.width || 128, h: b.height || 128 };
    b.close();
    return out;
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ w: img.naturalWidth || 128, h: img.naturalHeight || 128 });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('undecodable'));
    };
    img.src = url;
  });
}
