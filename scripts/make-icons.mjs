// Generates the PWA PNG icons without any image dependencies (pure zlib PNG encoder).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const SS = 4;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const [pr, pg, pb, pa] = pixel((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          r += pr * pa; g += pg * pa; b += pb * pa; a += pa;
        }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = a ? Math.round(r / a) : 0;
      raw[o + 1] = a ? Math.round(g / a) : 0;
      raw[o + 2] = a ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#16181c'), BAG = hex('#3a3f48'), BAG_EDGE = hex('#565d69'), LABEL = hex('#f3ecd8'), INK = hex('#16181c'), SEAL = hex('#d4a253');
const inRound = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
function icon({ rounded, scale }) {
  return (u, v) => {
    // map into the inner art box (scale < 1 leaves a safe zone for maskable icons)
    const x = 0.5 + (u - 0.5) / scale, y = 0.5 + (v - 0.5) / scale;
    if (rounded && !inRound(u, v, 0, 0, 1, 1, 0.22)) return [0, 0, 0, 0];
    let c = BG;
    if (inRound(x, y, 0.22, 0.16, 0.78, 0.86, 0.06)) c = BAG_EDGE;
    if (inRound(x, y, 0.24, 0.18, 0.76, 0.84, 0.05)) c = BAG;
    if (inRound(x, y, 0.22, 0.16, 0.78, 0.25, 0.03)) c = SEAL;
    if (inRound(x, y, 0.3, 0.42, 0.7, 0.66, 0.03)) c = LABEL;
    if (inRound(x, y, 0.35, 0.48, 0.65, 0.53, 0.012)) c = INK;
    if (inRound(x, y, 0.35, 0.56, 0.55, 0.6, 0.012)) c = INK;
    return [...c, 1];
  };
}
writeFileSync('public/icon-192.png', png(192, icon({ rounded: false, scale: 1 })));
writeFileSync('public/icon-512.png', png(512, icon({ rounded: false, scale: 1 })));
writeFileSync('public/icon-512-maskable.png', png(512, icon({ rounded: false, scale: 0.8 })));
writeFileSync('public/apple-touch-icon.png', png(180, icon({ rounded: false, scale: 0.9 })));
console.log('icons written');
