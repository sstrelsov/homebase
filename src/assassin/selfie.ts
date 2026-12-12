/** A selfie's longest side, in pixels. */
const SIZE = 512;

/** A part of a photo, in its pixels once upright. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The part of a photo from the phone that the guest framed in the circle,
 * shrunk to SIZE pixels on its longest side and re-encoded as a JPEG through
 * a canvas, which leaves its EXIF data behind, location included. An <img>
 * turns the photo upright first, as its EXIF says, so the canvas draws it
 * the right way up.
 */
export async function shrink(photo: Blob, crop: Crop): Promise<Blob> {
  const url = URL.createObjectURL(photo);
  const canvas = document.createElement("canvas");
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, SIZE / Math.max(crop.width, crop.height));
    canvas.width = Math.round(crop.width * scale);
    canvas.height = Math.round(crop.height * scale);
    canvas
      .getContext("2d")
      ?.drawImage(
        image,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
  } catch {
    throw new Error("That photo didn't open. Try again");
  } finally {
    URL.revokeObjectURL(url);
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (jpeg) =>
        jpeg ? resolve(jpeg) : reject(new Error("That photo didn't save")),
      "image/jpeg",
      0.85,
    ),
  );
}
