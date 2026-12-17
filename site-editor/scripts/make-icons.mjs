// Рисует простые PNG-иконки для расширения без внешних зависимостей.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "icons");
mkdirSync(outDir, { recursive: true });

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // глубина цвета
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

// Геометрия в единичных координатах [0..1].
function insideRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function insideTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const s1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const s2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  const s3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
}

function sample(x, y) {
  // Фон: скруглённый квадрат с градиентом индиго -> голубой.
  if (!insideRoundRect(x, y, 0.04, 0.04, 0.96, 0.96, 0.23)) return null;
  const t = Math.min(1, Math.max(0, (x + y) / 2));
  let r = mix(79, 14, t);
  let g = mix(70, 165, t);
  let b = mix(229, 233, t);

  // Белая рамка выделения.
  const bx0 = 0.2, by0 = 0.23, bx1 = 0.8, by1 = 0.77;
  const border = 0.035;
  const inOuter = insideRoundRect(x, y, bx0, by0, bx1, by1, 0.05);
  const inInner = insideRoundRect(x, y, bx0 + border, by0 + border, bx1 - border, by1 - border, 0.02);
  if (inOuter && !inInner) return [255, 255, 255];
  if (inInner) {
    // Курсор внутри рамки.
    const inCursor = insideTriangle(x, y, 0.4, 0.34, 0.4, 0.67, 0.63, 0.55);
    if (inCursor) return [255, 255, 255];
    return [r, g, b];
  }
  // Белые маркеры-ручки на углах рамки.
  for (const [hx, hy] of [[bx0, by0], [bx1, by0], [bx0, by1], [bx1, by1]]) {
    if (Math.abs(x - hx) <= 0.065 && Math.abs(y - hy) <= 0.065) {
      if (insideRoundRect(x, y, hx - 0.04, hy - 0.04, hx + 0.04, hy + 0.04, 0.02)) return [255, 255, 255];
    }
  }
  return [r, g, b];
}

for (const size of [16, 32, 48, 128]) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
        }
      }
      const n = ss * ss;
      const i = (py * size + px) * 4;
      if (a > 0) {
        rgba[i] = Math.round(r / (a / 255));
        rgba[i + 1] = Math.round(g / (a / 255));
        rgba[i + 2] = Math.round(b / (a / 255));
        rgba[i + 3] = Math.round(a / n);
      }
    }
  }
  writeFileSync(join(outDir, `icon${size}.png`), encodePng(size, size, rgba));
  console.log(`icons/icon${size}.png`);
}
