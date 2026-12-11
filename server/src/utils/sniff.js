// Magic-byte checks so a ".png" that is really an executable/HTML file is rejected after upload.
const starts = (b, sig, off = 0) => sig.every((v, i) => b[off + i] === v);
const ascii = (b, s, off = 0) => b.subarray(off, off + s.length).toString('latin1') === s;

const CHECKS = {
  'image/jpeg': (b) => starts(b, [0xff, 0xd8, 0xff]),
  'image/png': (b) => starts(b, [0x89, 0x50, 0x4e, 0x47]),
  'image/gif': (b) => ascii(b, 'GIF8'),
  'image/webp': (b) => ascii(b, 'RIFF') && ascii(b, 'WEBP', 8),
  'application/pdf': (b) => ascii(b, '%PDF'),
  'video/mp4': (b) => ascii(b, 'ftyp', 4),
  'video/quicktime': (b) => ascii(b, 'ftyp', 4) || ascii(b, 'moov', 4) || ascii(b, 'mdat', 4) || ascii(b, 'wide', 4),
  'audio/mp4': (b) => ascii(b, 'ftyp', 4),
  'video/webm': (b) => starts(b, [0x1a, 0x45, 0xdf, 0xa3]),
  'audio/webm': (b) => starts(b, [0x1a, 0x45, 0xdf, 0xa3]),
  'audio/ogg': (b) => ascii(b, 'OggS'),
  'audio/mpeg': (b) => ascii(b, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  'audio/wav': (b) => ascii(b, 'RIFF') && ascii(b, 'WAVE', 8),
  'application/msword': (b) => starts(b, [0xd0, 0xcf, 0x11, 0xe0]),
  'application/vnd.ms-excel': (b) => starts(b, [0xd0, 0xcf, 0x11, 0xe0]),
  'application/vnd.ms-powerpoint': (b) => starts(b, [0xd0, 0xcf, 0x11, 0xe0]),
  'text/plain': (b) => !b.includes(0),
  'text/csv': (b) => !b.includes(0),
};
const OOXML = (b) => starts(b, [0x50, 0x4b, 0x03, 0x04]);
for (const m of ['wordprocessingml.document', 'spreadsheetml.sheet', 'presentationml.presentation']) {
  CHECKS[`application/vnd.openxmlformats-officedocument.${m}`] = OOXML;
}

// Returns true when the bytes plausibly match the declared type. Unknown types have no check.
export const matchesMime = (mime, head) => (CHECKS[mime] ? CHECKS[mime](head) : true);
