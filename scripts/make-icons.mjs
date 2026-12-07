// Generates simple PNG icons without any dependencies (zlib only).
// Draws a rounded blue square with three stacked "tab" bars.
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

const SIZES = [16, 32, 48, 128];
mkdirSync(new URL("../icons/", import.meta.url), { recursive: true });

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const s of SIZES) {
  const radius = s * 0.22;
  const inRounded = (x, y) => {
    const cx = Math.min(Math.max(x + 0.5, radius), s - radius);
    const cy = Math.min(Math.max(y + 0.5, radius), s - radius);
    return Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius;
  };
  const bars = [[0.22, 0.38, 0.62], [0.44, 0.60, 0.78], [0.66, 0.82, 0.50]]; // [top, bottom, width fraction]
  const buf = png(s, (x, y) => {
    if (!inRounded(x, y)) return [0, 0, 0, 0];
    const fx = (x + 0.5) / s, fy = (y + 0.5) / s;
    for (const [t, b, w] of bars) {
      if (fy >= t && fy < b && fx >= 0.2 && fx < 0.2 + w) return [255, 255, 255, 235];
    }
    return [26, 115, 232, 255];
  });
  writeFileSync(new URL(`../icons/icon${s}.png`, import.meta.url), buf);
  console.log(`icons/icon${s}.png`);
}
