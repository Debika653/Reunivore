import sharp from 'sharp';

const imageFormats = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp'
};

export async function sanitizeUploadedPhoto(buffer, mimetype) {
  const expectedFormat = imageFormats[mimetype];
  if (!expectedFormat) throw new TypeError('Unsupported image type.');

  const image = sharp(buffer, { failOn: 'error' });
  const metadata = await image.metadata();
  if (metadata.format !== expectedFormat) throw new Error('Image content does not match its declared type.');

  return image.rotate().toFormat(expectedFormat).toBuffer();
}
