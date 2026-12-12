import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { sanitizeUploadedPhoto } from './photoSanitizer.js';

test('re-encodes uploaded photos without retaining embedded metadata', async () => {
  const source = await sharp({
    create: {
      width: 2,
      height: 2,
      channels: 3,
      background: { r: 120, g: 140, b: 160 }
    }
  }).jpeg().withExif({ IFD0: { Artist: 'Synthetic test metadata' } }).toBuffer();

  assert.ok((await sharp(source).metadata()).exif);

  const sanitized = await sanitizeUploadedPhoto(source, 'image/jpeg');
  const metadata = await sharp(sanitized).metadata();

  assert.equal(metadata.format, 'jpeg');
  assert.equal(metadata.exif, undefined);
  assert.equal(metadata.width, 2);
  assert.equal(metadata.height, 2);
});

test('rejects unsupported types and content that does not match its declared type', async () => {
  const png = await sharp({
    create: {
      width: 1,
      height: 1,
      channels: 3,
      background: { r: 0, g: 0, b: 0 }
    }
  }).png().toBuffer();

  await assert.rejects(() => sanitizeUploadedPhoto(png, 'image/gif'), /Unsupported image type/);
  await assert.rejects(() => sanitizeUploadedPhoto(png, 'image/jpeg'), /does not match/);
});
