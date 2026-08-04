#!/usr/bin/env node
// 生成 extension/icons/{16,48,128}.png（无第三方依赖的纯 PNG 编码）
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', '..', 'extension', 'icons');

// ---- PNG 编码 ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: none
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// ---- 5x7 点阵字模（C / S）----
const GLYPHS = {
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110']
};

const BG = [15, 23, 42, 255];      // slate-900
const FG_1 = [241, 245, 249, 255]; // slate-100
const FG_2 = [16, 185, 129, 255];  // emerald-500

function drawIcon(size) {
  const scale = Math.max(1, Math.floor(size / 14));
  const radius = Math.max(2, Math.round(size * 0.22));
  const rgba = Buffer.alloc(size * size * 4);

  const inRoundedRect = (x, y) => {
    const m = radius;
    if (x < m && y < m) return (x - m) ** 2 + (y - m) ** 2 <= m * m;
    if (x >= size - m && y < m) return (x - (size - 1 - m)) ** 2 + (y - m) ** 2 <= m * m;
    if (x < m && y >= size - m) return (x - m) ** 2 + (y - (size - 1 - m)) ** 2 <= m * m;
    if (x >= size - m && y >= size - m) return (x - (size - 1 - m)) ** 2 + (y - (size - 1 - m)) ** 2 <= m * m;
    return true;
  };

  const glyphW = 5 * scale;
  const gap = scale;
  const totalW = glyphW * 2 + gap;
  const glyphH = 7 * scale;
  const x0 = Math.round((size - totalW) / 2);
  const y0 = Math.round((size - glyphH) / 2);

  const paintGlyph = (rows, gx, color) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (rows[r][c] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = gx + c * scale + dx;
            const py = y0 + r * scale + dy;
            if (px < 0 || px >= size || py < 0 || py >= size) continue;
            const i = (py * size + px) * 4;
            rgba[i] = color[0]; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = color[3];
          }
        }
      }
    }
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!inRoundedRect(x, y)) continue;
      const i = (y * size + x) * 4;
      rgba[i] = BG[0]; rgba[i + 1] = BG[1]; rgba[i + 2] = BG[2]; rgba[i + 3] = BG[3];
    }
  }
  paintGlyph(GLYPHS.C, x0, FG_1);
  paintGlyph(GLYPHS.S, x0 + glyphW + gap, FG_2);

  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of [16, 48, 128]) {
  const file = path.join(OUT_DIR, `icon${size}.png`);
  fs.writeFileSync(file, drawIcon(size));
  console.log(`[gen-icons] ${file} (${fs.statSync(file).size} bytes)`);
}
