export const MAX_ISSUE_IMAGE_DATA_URL_LEN = 500_000;

const FAST_PATH_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const FAST_PATH_MAX_FILE_BYTES = 150_000;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|heic|heif|gif|bmp|avif)$/i;
const JPEG_DATA_URL_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

const COMPRESSION_LADDER: ReadonlyArray<{ maxDim: number; quality: number }> = [
  { maxDim: 1600, quality: 0.8 },
  { maxDim: 1400, quality: 0.72 },
  { maxDim: 1200, quality: 0.65 },
  { maxDim: 1000, quality: 0.58 },
  { maxDim: 800, quality: 0.5 },
];

function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) {
    return true;
  }
  return file.type === '' && IMAGE_EXT_RE.test(file.name);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Could not read this photo in this browser. Try a screenshot, JPEG, or PNG.'));
    img.src = src;
  });
}

export async function compressIssueImageFile(file: File): Promise<string> {
  if (!isSupportedImageFile(file)) {
    throw new Error('Choose an image or photo (PNG, JPEG, WebP, or HEIC).');
  }

  if (FAST_PATH_MIME_TYPES.has(file.type) && file.size <= FAST_PATH_MAX_FILE_BYTES) {
    const rawUrl = await readFileAsDataUrl(file);
    if (rawUrl.length <= MAX_ISSUE_IMAGE_DATA_URL_LEN) {
      return rawUrl;
    }
  }

  const canUseObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  const objectUrl = canUseObjectUrl ? URL.createObjectURL(file) : null;

  try {
    const src = objectUrl ?? (await readFileAsDataUrl(file));
    const img = await loadImage(src);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const longestEdge = Math.max(width, height);

    if (width <= 0 || height <= 0) {
      throw new Error('Could not read this photo in this browser. Try a screenshot, JPEG, or PNG.');
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not compress photo in this browser.');
    }

    for (const { maxDim, quality } of COMPRESSION_LADDER) {
      const scale = longestEdge > maxDim ? maxDim / longestEdge : 1;
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const compressed = canvas.toDataURL('image/jpeg', quality);
      if (JPEG_DATA_URL_RE.test(compressed) && compressed.length <= MAX_ISSUE_IMAGE_DATA_URL_LEN) {
        return compressed;
      }
    }

    throw new Error('Photo is still too large after compression — try cropping it.');
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
