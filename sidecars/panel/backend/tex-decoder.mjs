/**
 * @fileoverview 纯 Node.js Wallpaper Engine PKG / TEX 解码器 (`tex-decoder.mjs`)。
 *
 * 零外部 npm 依赖，完整支持 Wallpaper Engine `scene.pkg` 中的常见纹理与视频格式：
 * - `TEXB0001` / `TEXB0002` / `TEXB0003` / `TEXB0004`
 * - 嵌入静态容器：PNG (`fi=13`)、JPEG (`fi=2`)、WEBP (`fi=35`)、BMP (`fi=0`)、GIF (`fi=18`)
 * - 嵌入视频纹理：`IsVideoTexture` (`flags & 32`) / MP4 (`ftyp`) 4K 原始视频流
 * - LZ4 块解压 (`isLz4 === 1`)
 * - GPU 压缩与原始像素格式：DXT1 (`fmt=7`)、DXT3 (`fmt=6`)、DXT5 (`fmt=4`)、RGBA8888 (`fmt=0`) -> 裁剪至真实画幅并编码为标准 PNG
 */

import { existsSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG_SIG = Buffer.from([0xff, 0xd8, 0xff]);
const VALID_JPEG_MARKERS = new Set([0xe0, 0xe1, 0xe2, 0xe3, 0xe8, 0xee, 0xdb, 0xc0, 0xc2, 0xc4, 0xfe]);
const SKIP_NAME_RE = /(?:mask|particle|effect|spark|dust|smoke|rain|snow|leaf|petal|star|cursor|shadow|noise|lut|patch|glow|light|bloom|vignette|blur|fog|mist|cloud_small|bar\.tex)/i;
const BG_NAME_RE = /(?:^|[\\/_\-\s])(bg|back|background|bglt|wall|wallpaper|scene|main|背景|底图|原图|修图|壁纸)/i;

// ---------------------------------------------------------------------------
// 1. Pure Node.js LZ4 Block Decompressor
// ---------------------------------------------------------------------------

export function decompressLz4Block(src, uncompressedSize) {
  const dst = Buffer.allocUnsafe(uncompressedSize);
  let s = 0;
  let d = 0;
  const sEnd = src.length;
  const dEnd = uncompressedSize;

  while (s < sEnd && d < dEnd) {
    const token = src[s++];
    let literalLen = token >>> 4;
    if (literalLen === 15) {
      let b;
      do {
        if (s >= sEnd) break;
        b = src[s++];
        literalLen += b;
      } while (b === 255);
    }
    if (literalLen > 0) {
      const copyLen = Math.min(literalLen, sEnd - s, dEnd - d);
      src.copy(dst, d, s, s + copyLen);
      s += copyLen;
      d += copyLen;
    }
    if (s >= sEnd || d >= dEnd) break;

    if (s + 2 > sEnd) break;
    const offset = src[s] | (src[s + 1] << 8);
    s += 2;
    if (offset === 0 || offset > d) {
      throw new Error(`LZ4 无效回溯偏移: offset=${offset}, pos=${d}`);
    }

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      let b;
      do {
        if (s >= sEnd) break;
        b = src[s++];
        matchLen += b;
      } while (b === 255);
    }

    let matchPos = d - offset;
    const endPos = Math.min(d + matchLen, dEnd);
    // Byte-by-byte copy handles overlapping RLE matches correctly
    while (d < endPos) {
      dst[d++] = dst[matchPos++];
    }
  }

  return dst;
}

// ---------------------------------------------------------------------------
// 2. Pure Node.js DXT1 (BC1) / DXT3 (BC2) / DXT5 (BC3) Decoders -> RGBA
// ---------------------------------------------------------------------------

function rgb565ToRgb888(c, out, off) {
  const r = (c >>> 11) & 0x1f;
  const g = (c >>> 5) & 0x3f;
  const b = c & 0x1f;
  out[off] = (r << 3) | (r >>> 2);
  out[off + 1] = (g << 2) | (g >>> 4);
  out[off + 2] = (b << 3) | (b >>> 2);
}

export function decodeDxt1ToRgba(src, width, height) {
  const rgba = Buffer.allocUnsafe(width * height * 4);
  const bxCount = Math.ceil(width / 4);
  const byCount = Math.ceil(height / 4);
  const palette = new Uint8Array(16);
  let pos = 0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (pos + 8 > src.length) return rgba;
      const c0 = src.readUInt16LE(pos);
      const c1 = src.readUInt16LE(pos + 2);
      const bits = src.readUInt32LE(pos + 4);
      pos += 8;

      rgb565ToRgb888(c0, palette, 0); palette[3] = 255;
      rgb565ToRgb888(c1, palette, 4); palette[7] = 255;

      if (c0 > c1) {
        palette[8] = ((2 * palette[0] + palette[4] + 1) / 3) | 0;
        palette[9] = ((2 * palette[1] + palette[5] + 1) / 3) | 0;
        palette[10] = ((2 * palette[2] + palette[6] + 1) / 3) | 0;
        palette[11] = 255;
        palette[12] = ((palette[0] + 2 * palette[4] + 1) / 3) | 0;
        palette[13] = ((palette[1] + 2 * palette[5] + 1) / 3) | 0;
        palette[14] = ((palette[2] + 2 * palette[6] + 1) / 3) | 0;
        palette[15] = 255;
      } else {
        palette[8] = (palette[0] + palette[4]) >>> 1;
        palette[9] = (palette[1] + palette[5]) >>> 1;
        palette[10] = (palette[2] + palette[6]) >>> 1;
        palette[11] = 255;
        palette[12] = 0; palette[13] = 0; palette[14] = 0; palette[15] = 0;
      }

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idx = ((bits >>> ((py * 4 + px) * 2)) & 0x03) * 4;
          const dstOff = (y * width + x) * 4;
          rgba[dstOff] = palette[idx];
          rgba[dstOff + 1] = palette[idx + 1];
          rgba[dstOff + 2] = palette[idx + 2];
          rgba[dstOff + 3] = palette[idx + 3];
        }
      }
    }
  }
  return rgba;
}

export function decodeDxt3ToRgba(src, width, height) {
  const rgba = Buffer.allocUnsafe(width * height * 4);
  const bxCount = Math.ceil(width / 4);
  const byCount = Math.ceil(height / 4);
  const palette = new Uint8Array(12);
  let pos = 0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (pos + 16 > src.length) return rgba;
      const alphaOff = pos;
      const c0 = src.readUInt16LE(pos + 8);
      const c1 = src.readUInt16LE(pos + 10);
      const bits = src.readUInt32LE(pos + 12);
      pos += 16;

      rgb565ToRgb888(c0, palette, 0);
      rgb565ToRgb888(c1, palette, 3);
      palette[6] = ((2 * palette[0] + palette[3] + 1) / 3) | 0;
      palette[7] = ((2 * palette[1] + palette[4] + 1) / 3) | 0;
      palette[8] = ((2 * palette[2] + palette[5] + 1) / 3) | 0;
      palette[9] = ((palette[0] + 2 * palette[3] + 1) / 3) | 0;
      palette[10] = ((palette[1] + 2 * palette[4] + 1) / 3) | 0;
      palette[11] = ((palette[2] + 2 * palette[5] + 1) / 3) | 0;

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        const aRow = src.readUInt16LE(alphaOff + py * 2);
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const cIdx = ((bits >>> ((py * 4 + px) * 2)) & 0x03) * 3;
          const a4 = (aRow >>> (px * 4)) & 0x0f;
          const dstOff = (y * width + x) * 4;
          rgba[dstOff] = palette[cIdx];
          rgba[dstOff + 1] = palette[cIdx + 1];
          rgba[dstOff + 2] = palette[cIdx + 2];
          rgba[dstOff + 3] = (a4 << 4) | a4;
        }
      }
    }
  }
  return rgba;
}

export function decodeDxt5ToRgba(src, width, height) {
  const rgba = Buffer.allocUnsafe(width * height * 4);
  const bxCount = Math.ceil(width / 4);
  const byCount = Math.ceil(height / 4);
  const palette = new Uint8Array(12);
  const alphas = new Uint8Array(8);
  let pos = 0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (pos + 16 > src.length) return rgba;
      const a0 = src[pos];
      const a1 = src[pos + 1];
      // 48-bit alpha index table split into two 24-bit ints
      const ab0 = src[pos + 2] | (src[pos + 3] << 8) | (src[pos + 4] << 16);
      const ab1 = src[pos + 5] | (src[pos + 6] << 8) | (src[pos + 7] << 16);
      const c0 = src.readUInt16LE(pos + 8);
      const c1 = src.readUInt16LE(pos + 10);
      const bits = src.readUInt32LE(pos + 12);
      pos += 16;

      alphas[0] = a0;
      alphas[1] = a1;
      if (a0 > a1) {
        alphas[2] = ((6 * a0 + 1 * a1 + 3) / 7) | 0;
        alphas[3] = ((5 * a0 + 2 * a1 + 3) / 7) | 0;
        alphas[4] = ((4 * a0 + 3 * a1 + 3) / 7) | 0;
        alphas[5] = ((3 * a0 + 4 * a1 + 3) / 7) | 0;
        alphas[6] = ((2 * a0 + 5 * a1 + 3) / 7) | 0;
        alphas[7] = ((1 * a0 + 6 * a1 + 3) / 7) | 0;
      } else {
        alphas[2] = ((4 * a0 + 1 * a1 + 2) / 5) | 0;
        alphas[3] = ((3 * a0 + 2 * a1 + 2) / 5) | 0;
        alphas[4] = ((2 * a0 + 3 * a1 + 2) / 5) | 0;
        alphas[5] = ((1 * a0 + 4 * a1 + 2) / 5) | 0;
        alphas[6] = 0;
        alphas[7] = 255;
      }

      rgb565ToRgb888(c0, palette, 0);
      rgb565ToRgb888(c1, palette, 3);
      palette[6] = ((2 * palette[0] + palette[3] + 1) / 3) | 0;
      palette[7] = ((2 * palette[1] + palette[4] + 1) / 3) | 0;
      palette[8] = ((2 * palette[2] + palette[5] + 1) / 3) | 0;
      palette[9] = ((palette[0] + 2 * palette[3] + 1) / 3) | 0;
      palette[10] = ((palette[1] + 2 * palette[4] + 1) / 3) | 0;
      palette[11] = ((palette[2] + 2 * palette[5] + 1) / 3) | 0;

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const pIdx = py * 4 + px;
          const cIdx = ((bits >>> (pIdx * 2)) & 0x03) * 3;
          const aIdx = pIdx < 8 ? (ab0 >>> (pIdx * 3)) & 0x07 : (ab1 >>> ((pIdx - 8) * 3)) & 0x07;
          const dstOff = (y * width + x) * 4;
          rgba[dstOff] = palette[cIdx];
          rgba[dstOff + 1] = palette[cIdx + 1];
          rgba[dstOff + 2] = palette[cIdx + 2];
          rgba[dstOff + 3] = alphas[aIdx];
        }
      }
    }
  }
  return rgba;
}

// ---------------------------------------------------------------------------
// 3. Pure Node.js PNG Encoder (RGB / RGBA, fast deflate)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

export function encodeRgbaToPng(rgba, srcW, srcH, cropW = srcW, cropH = srcH) {
  const outW = Math.min(srcW, Math.max(1, cropW));
  const outH = Math.min(srcH, Math.max(1, cropH));
  // Encode as RGB24 (colorType=2) for opaque wallpapers — 25% smaller & faster than RGBA
  const rowBytes = outW * 3;
  const raw = Buffer.allocUnsafe((rowBytes + 1) * outH);
  for (let y = 0; y < outH; y++) {
    const dstRow = y * (rowBytes + 1);
    raw[dstRow] = 1; // PNG Sub filter for much better compression
    const srcRow = y * srcW * 4;
    let prevR = 0, prevG = 0, prevB = 0;
    for (let x = 0; x < outW; x++) {
      const s = srcRow + x * 4;
      const r = rgba[s];
      const g = rgba[s + 1];
      const b = rgba[s + 2];
      const d = dstRow + 1 + x * 3;
      raw[d] = (r - prevR) & 0xff;
      raw[d + 1] = (g - prevG) & 0xff;
      raw[d + 2] = (b - prevB) & 0xff;
      prevR = r; prevG = g; prevB = b;
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(outW, 0);
  ihdr.writeUInt32BE(outH, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colorType RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = deflateSync(raw, { level: 3 });
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// 4. TEXV / TEXI / TEXB Binary Parser & PKG Archive Reader
// ---------------------------------------------------------------------------

function readNullTerminated(buf, offset, maxLen = 16) {
  let end = offset;
  const limit = Math.min(buf.length, offset + maxLen);
  while (end < limit && buf[end] !== 0) end++;
  return {
    text: buf.subarray(offset, end).toString('ascii'),
    next: end + 1,
  };
}

export function parseTexHeader(blob) {
  if (!blob || blob.length < 64) return null;
  if (blob.subarray(0, 4).toString('ascii') !== 'TEXV') return null;

  const v1 = readNullTerminated(blob, 0);
  const v2 = readNullTerminated(blob, v1.next);
  if (!v2.text.startsWith('TEXI')) return null;

  let p = v2.next;
  if (p + 28 > blob.length) return null;
  const format = blob.readUInt32LE(p);
  const flags = blob.readUInt32LE(p + 4);
  const texW = blob.readUInt32LE(p + 8);
  const texH = blob.readUInt32LE(p + 12);
  const imgW = blob.readUInt32LE(p + 16);
  const imgH = blob.readUInt32LE(p + 20);
  p += 28; // includes 4-byte unkInt0

  const v3 = readNullTerminated(blob, p);
  if (!v3.text.startsWith('TEXB')) return null;
  const texb = v3.text;
  p = v3.next;

  if (p + 4 > blob.length) return null;
  const imageCount = blob.readUInt32LE(p); p += 4;
  let freeImageFormat = -1;
  let isVideoMp4 = false;

  if (texb === 'TEXB0003' || texb === 'TEXB0004') {
    if (p + 4 > blob.length) return null;
    freeImageFormat = blob.readInt32LE(p); p += 4;
  }
  if (texb === 'TEXB0004') {
    if (p + 4 > blob.length) return null;
    isVideoMp4 = blob.readUInt32LE(p) === 1; p += 4;
  }

  if (p + 12 > blob.length) return null;
  const mipmapCount = blob.readUInt32LE(p); p += 4;
  const mipW = blob.readUInt32LE(p); p += 4;
  const mipH = blob.readUInt32LE(p); p += 4;

  let isLz4 = false;
  let decompressedSize = 0;
  if (texb === 'TEXB0002' || texb === 'TEXB0003' || texb === 'TEXB0004') {
    if (p + 8 > blob.length) return null;
    isLz4 = blob.readUInt32LE(p) === 1; p += 4;
    decompressedSize = blob.readUInt32LE(p); p += 4;
  }

  if (p + 4 > blob.length) return null;
  const dataSize = blob.readUInt32LE(p); p += 4;
  if (dataSize === 0 || p + dataSize > blob.length) return null;

  const payload = blob.subarray(p, p + dataSize);
  const isMp4Payload =
    isVideoMp4 ||
    (flags & 32) !== 0 ||
    (payload.length > 16 && payload.subarray(4, 8).toString('ascii') === 'ftyp');

  // Sniff PNG alpha channel type (2=RGB opaque, 6=RGBA transparent)
  let pngColorType = -1;
  if (payload.length > 26 && payload.subarray(0, 8).equals(PNG_SIG)) {
    pngColorType = payload[25];
  }

  return {
    texv: v1.text,
    texb,
    format,
    flags,
    texW,
    texH,
    imgW: imgW || mipW || texW,
    imgH: imgH || mipH || texH,
    mipW: mipW || texW,
    mipH: mipH || texH,
    imageCount,
    mipmapCount,
    freeImageFormat,
    isLz4,
    decompressedSize,
    isMp4Payload,
    pngColorType,
    payload,
  };
}

export function decodeTexBlob(blob) {
  const hdr = parseTexHeader(blob);
  if (!hdr) return null;

  let payload = hdr.payload;
  if (hdr.isLz4 && hdr.decompressedSize > 0) {
    payload = decompressLz4Block(payload, hdr.decompressedSize);
  }

  // Case 1: Embedded MP4 Video Texture (e.g. 3359632376/宁姚13.tex)
  if (hdr.isMp4Payload) {
    return {
      mediaType: 'video',
      ext: '.mp4',
      buffer: Buffer.from(payload),
      width: hdr.imgW,
      height: hdr.imgH,
      codec: 'tex-mp4',
    };
  }

  // Case 2: Embedded Standard Image Container (PNG / JPEG / WEBP / GIF / BMP)
  if (payload.length > 24 && payload.subarray(0, 8).equals(PNG_SIG)) {
    return {
      mediaType: 'image',
      ext: '.png',
      buffer: Buffer.from(payload),
      width: hdr.imgW,
      height: hdr.imgH,
      codec: 'tex-png',
    };
  }
  if (payload.length > 16 && payload.subarray(0, 3).equals(JPG_SIG) && VALID_JPEG_MARKERS.has(payload[3])) {
    return {
      mediaType: 'image',
      ext: '.jpg',
      buffer: Buffer.from(payload),
      width: hdr.imgW,
      height: hdr.imgH,
      codec: 'tex-jpg',
    };
  }
  if (payload.length > 12 && payload.subarray(0, 4).toString('ascii') === 'RIFF' && payload.subarray(8, 12).toString('ascii') === 'WEBP') {
    return {
      mediaType: 'image',
      ext: '.webp',
      buffer: Buffer.from(payload),
      width: hdr.imgW,
      height: hdr.imgH,
      codec: 'tex-webp',
    };
  }
  if (payload.length > 6 && payload.subarray(0, 3).toString('ascii') === 'GIF') {
    return {
      mediaType: 'image',
      ext: '.gif',
      buffer: Buffer.from(payload),
      width: hdr.imgW,
      height: hdr.imgH,
      codec: 'tex-gif',
    };
  }
  if (payload.length > 54 && payload[0] === 0x42 && payload[1] === 0x4d) {
    return {
      mediaType: 'image',
      ext: '.bmp',
      buffer: Buffer.from(payload),
      width: hdr.imgW,
      height: hdr.imgH,
      codec: 'tex-bmp',
    };
  }

  // Case 3: GPU Compressed or Raw Pixel Formats -> Decode to RGBA -> Encode PNG
  const w = hdr.mipW || hdr.texW;
  const h = hdr.mipH || hdr.texH;
  if (w <= 0 || h <= 0 || w > 12000 || h > 12000) return null;

  let rgba = null;
  let codec = '';
  if (hdr.format === 7) {
    rgba = decodeDxt1ToRgba(payload, w, h);
    codec = 'tex-dxt1';
  } else if (hdr.format === 6) {
    rgba = decodeDxt3ToRgba(payload, w, h);
    codec = 'tex-dxt3';
  } else if (hdr.format === 4) {
    rgba = decodeDxt5ToRgba(payload, w, h);
    codec = 'tex-dxt5';
  } else if (hdr.format === 0 && payload.length >= w * h * 4) {
    rgba = payload;
    codec = 'tex-rgba8888';
  } else {
    return null;
  }

  const pngBuf = encodeRgbaToPng(rgba, w, h, hdr.imgW || w, hdr.imgH || h);
  return {
    mediaType: 'image',
    ext: '.png',
    buffer: pngBuf,
    width: hdr.imgW || w,
    height: hdr.imgH || h,
    codec,
  };
}

export function readPkgEntries(pkgPath) {
  if (!existsSync(pkgPath)) {
    throw new Error(`scene.pkg 不存在: ${pkgPath}`);
  }
  const data = readFileSync(pkgPath);
  if (data.length < 16) {
    throw new Error(`scene.pkg 文件过小或损坏: ${pkgPath}`);
  }
  let pos = 0;
  const magicLen = data.readUInt32LE(pos);
  pos += 4;
  if (magicLen <= 0 || magicLen > 64 || pos + magicLen + 4 > data.length) {
    throw new Error(`无效的 Wallpaper Engine PKG 文件头: ${pkgPath}`);
  }
  pos += magicLen;
  const fileCount = data.readUInt32LE(pos);
  pos += 4;
  if (fileCount > 50_000) {
    throw new Error(`异常的 PKG 条目数 (${fileCount}): ${pkgPath}`);
  }

  const entries = [];
  for (let i = 0; i < fileCount; i++) {
    if (pos + 4 > data.length) break;
    const nameLen = data.readUInt32LE(pos);
    pos += 4;
    if (pos + nameLen + 8 > data.length) break;
    const name = data.subarray(pos, pos + nameLen).toString('utf8');
    pos += nameLen;
    const offset = data.readUInt32LE(pos);
    const size = data.readUInt32LE(pos + 4);
    pos += 8;
    entries.push({ name, offset, size });
  }
  const dataStart = pos;
  return { data, dataStart, entries };
}

function scoreTexCandidate(entryName, hdr) {
  if (!hdr) return -1;
  // Skip single/dual-channel mask formats (RG88=8, R8=9)
  if (hdr.format === 8 || hdr.format === 9) return -1;
  if (hdr.imgW < 400 || hdr.imgH < 240) return -1;

  const pixels = hdr.imgW * hdr.imgH;
  const aspect = hdr.imgW / Math.max(1, hdr.imgH);
  let score = Math.log2(Math.max(1, pixels)) * 10;

  // Embedded MP4 video is almost always the full animated scene wallpaper
  if (hdr.isMp4Payload) score += 80;

  // Prefer widescreen desktop aspect ratios (16:9, 16:10, 21:9)
  if (aspect >= 1.35 && aspect <= 2.45) score += 28;
  else if (aspect < 1.0) score -= 22;

  // Prefer opaque backgrounds over transparent cutout overlays
  if (hdr.format === 7) score += 22; // DXT1 is opaque background
  if (hdr.freeImageFormat === 2) score += 22; // JPEG is always opaque
  if (hdr.pngColorType === 2) score += 22; // PNG RGB24 is opaque
  if (hdr.pngColorType === 6) {
    // RGBA PNG: full dense artwork has higher bytes/pixel than sparse cutout layers
    const bpp = hdr.payload.length / Math.max(1, pixels);
    if (bpp >= 0.85) score += 14;
    else if (bpp < 0.35) score -= 18;
  }

  // Filename hints
  if (BG_NAME_RE.test(entryName)) score += 24;
  if (SKIP_NAME_RE.test(entryName)) score -= 60;
  if (entryName.toLowerCase().includes('materials/workshop/')) score -= 12;

  // Prefer larger file size as tiebreaker
  score += Math.min(18, Math.log2(Math.max(1, hdr.payload.length)) * 0.7);
  return score;
}

/**
 * 从 Wallpaper Engine `scene.pkg` 提取最优主壁纸（支持 PNG/JPG/WEBP/MP4 以及 LZ4+DXT1/DXT3/DXT5/RGBA8888）。
 */
export function extractBestMediaFromScenePkg(pkgPath) {
  const { data, dataStart, entries } = readPkgEntries(pkgPath);
  const candidates = [];

  for (const entry of entries) {
    const low = entry.name.toLowerCase();
    const start = dataStart + entry.offset;
    const end = Math.min(data.length, start + entry.size);
    if (start < dataStart || start >= end) continue;
    const blob = data.subarray(start, end);

    if (low.endsWith('.tex')) {
      const hdr = parseTexHeader(blob);
      const score = scoreTexCandidate(entry.name, hdr);
      if (score > 0) {
        candidates.push({ score, kind: 'tex', name: entry.name, blob, hdr });
      }
    } else if (/\.(png|jpg|jpeg|webp|bmp|gif|mp4|webm)$/.test(low) && !low.includes('preview')) {
      candidates.push({
        score: 20 + Math.log2(Math.max(1, blob.length)),
        kind: 'raw',
        name: entry.name,
        blob,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  for (const cand of candidates) {
    try {
      if (cand.kind === 'tex') {
        const decoded = decodeTexBlob(cand.blob);
        if (decoded && decoded.buffer && decoded.buffer.length > 1024) {
          return { ...decoded, entryName: cand.name };
        }
      } else {
        const ext = cand.name.slice(cand.name.lastIndexOf('.')).toLowerCase();
        const isVid = ext === '.mp4' || ext === '.webm';
        return {
          mediaType: isVid ? 'video' : 'image',
          ext,
          buffer: Buffer.from(cand.blob),
          width: 0,
          height: 0,
          codec: 'pkg-raw',
          entryName: cand.name,
        };
      }
    } catch {
      // Try next candidate
    }
  }

  throw new Error(`在 scene.pkg 中未找到可解码的壁纸或视频纹理: ${pkgPath}`);
}
