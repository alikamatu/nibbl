/**
 * Client-side image optimization: resizes oversized photos and encodes them to
 * WebP (with graceful JPEG/PNG fallback) before upload so S3 payloads are tiny
 * and guest menus load fast on mobile connections.
 */

export type OptimizeOptions = {
  maxWidth: number;
  maxHeight: number;
  minWidth?: number;
  minHeight?: number;
  quality?: number;
  preserveTransparency?: boolean;
};

export type OptimizedImage = {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  contentType: string;
};

export const ACCEPTED_IMAGE_TYPES = ["image/webp", "image/png", "image/jpeg"];
export const ACCEPTED_IMAGE_ATTR = "image/*";

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That image couldn't be read. Try a WebP, PNG or JPG photo."));
    };
    img.src = url;
  });
}

export function canvasToOptimizedBlob(
  canvas: HTMLCanvasElement,
  quality = 0.82,
  fallbackType: "image/jpeg" | "image/png" = "image/jpeg"
): Promise<{ blob: Blob; ext: string; contentType: string }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webp) => {
        if (webp && webp.type === "image/webp") {
          resolve({ blob: webp, ext: ".webp", contentType: "image/webp" });
          return;
        }
        canvas.toBlob(
          (fb) => {
            if (!fb) {
              reject(new Error("Could not optimize that image in this browser."));
              return;
            }
            resolve({
              blob: fb,
              ext: fallbackType === "image/png" ? ".png" : ".jpg",
              contentType: fallbackType,
            });
          },
          fallbackType,
          quality
        );
      },
      "image/webp",
      quality
    );
  });
}

export async function optimizeImageFile(
  file: File,
  opts: OptimizeOptions
): Promise<OptimizedImage> {
  if (file.type && !file.type.startsWith("image/")) {
    throw new Error("Choose an image file (WebP, PNG or JPG).");
  }
  const img = await loadImage(file);
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (opts.minWidth && nw < opts.minWidth) {
    throw new Error(`Use an image at least ${opts.minWidth} pixels wide.`);
  }
  if (opts.minHeight && nh < opts.minHeight) {
    throw new Error(`Use an image at least ${opts.minHeight} pixels tall.`);
  }

  let targetW = nw;
  let targetH = nh;
  if (targetW > opts.maxWidth || targetH > opts.maxHeight) {
    const scale = Math.min(opts.maxWidth / targetW, opts.maxHeight / targetH);
    targetW = Math.max(1, Math.round(targetW * scale));
    targetH = Math.max(1, Math.round(targetH * scale));
  }

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable in this browser.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const fallback: "image/jpeg" | "image/png" = opts.preserveTransparency
    ? "image/png"
    : "image/jpeg";
  const { blob, ext, contentType } = await canvasToOptimizedBlob(
    canvas,
    opts.quality ?? 0.82,
    fallback
  );
  const stem = file.name.replace(/\.[^.]+$/, "") || "image";
  return {
    blob,
    filename: `${stem}${ext}`,
    width: targetW,
    height: targetH,
    contentType,
  };
}
