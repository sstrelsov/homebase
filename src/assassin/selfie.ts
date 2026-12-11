/** A selfie's longest side, in pixels. */
const SIZE = 512;

/**
 * A photo from the phone's camera, shrunk to SIZE pixels on its longest side
 * and re-encoded as a JPEG through a canvas, which leaves its EXIF data
 * behind, location included. An <img> turns the photo upright first, as its
 * EXIF says, so the canvas draws it the right way up.
 */
export async function shrink(photo: Blob): Promise<Blob> {
  const url = URL.createObjectURL(photo);
  const canvas = document.createElement("canvas");
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const scale = Math.min(1, SIZE / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas
      .getContext("2d")
      ?.drawImage(image, 0, 0, canvas.width, canvas.height);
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
