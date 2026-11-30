/**
 * Image content sniffing for uploads (REQ-SEC-06): JPEG or PNG only, decoded type must
 * match the declared type, at most 4096x4096 pixels.
 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 4096;

function pngInfo(buffer) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buffer.length < 24 || !sig.every((b, i) => buffer[i] === b)) return null;
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { type: 'image/png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function jpegInfo(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const size = buffer.readUInt16BE(offset + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSof) {
      return { type: 'image/jpeg', height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + size;
  }
  return null;
}

/** Returns {type,width,height} or an {error} string. */
export function inspectImage(buffer, declaredType) {
  if (!buffer || buffer.length === 0) return { error: 'The file is empty.' };
  if (buffer.length > MAX_IMAGE_BYTES) return { error: 'Images must be 5 MiB or smaller.' };
  const info = pngInfo(buffer) ?? jpegInfo(buffer);
  if (!info) return { error: 'Only JPEG or PNG images are accepted.' };
  const declared = declaredType === 'image/jpg' ? 'image/jpeg' : declaredType;
  if (declared !== info.type) return { error: 'The file content does not match its declared type.' };
  if (!info.width || !info.height) return { error: 'The image dimensions could not be read.' };
  if (info.width > MAX_IMAGE_DIMENSION || info.height > MAX_IMAGE_DIMENSION) {
    return { error: 'Images may be at most 4096 by 4096 pixels.' };
  }
  return info;
}
