export interface ImageInput {
  name: string;
  dataUrl: string;
}

export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024;

export class ImageValidationError extends Error {}

export function parseImages(value: unknown): ImageInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_IMAGES)
    throw new ImageValidationError('images must be an array of up to 4 images');
  let total = 0;
  return value.map((image, index) => {
    if (!image || typeof image !== 'object' || Array.isArray(image))
      throw new ImageValidationError('Each image must contain a dataUrl');
    const name = image.name ?? `Image ${index + 1}`;
    if (typeof name !== 'string' || !name.trim() || name.length > 200)
      throw new ImageValidationError(
        'Image names must contain 1–200 characters',
      );
    if (typeof image.dataUrl !== 'string')
      throw new ImageValidationError('Each image must contain a dataUrl');
    const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      image.dataUrl,
    );
    if (!match)
      throw new ImageValidationError(
        'Images must be base64 PNG or JPEG data URLs',
      );
    const bytes = Buffer.from(match[2]!, 'base64');
    if (bytes.toString('base64') !== match[2])
      throw new ImageValidationError('Invalid image base64');
    total += bytes.length;
    if (bytes.length > MAX_IMAGE_BYTES || total > MAX_TOTAL_IMAGE_BYTES)
      throw new ImageValidationError(
        'Images are limited to 5 MiB each and 8 MiB total',
      );
    const valid =
      match[1] === 'png'
        ? bytes.length >= 24 &&
          bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
          bytes.toString('ascii', 12, 16) === 'IHDR'
        : bytes.length >= 4 &&
          bytes[0] === 0xff &&
          bytes[1] === 0xd8 &&
          bytes[2] === 0xff &&
          bytes.at(-2) === 0xff &&
          bytes.at(-1) === 0xd9;
    if (!valid)
      throw new ImageValidationError(
        'Image contents do not match the PNG or JPEG type',
      );
    return { name: name.trim(), dataUrl: image.dataUrl };
  });
}
