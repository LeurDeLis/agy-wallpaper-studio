/**
 * @fileoverview 壁纸主题色分析与自定义主体色派生 (`color-palette.mjs`)。
 *
 * 优先复用 Python + Pillow 的 HSV 区域亮度与加权主色提取 (`core/palette.py`)；
 * 无 Python 环境时平滑回退到客户端 Canvas 提取并通过桥接接口回存。
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PLUGIN_ROOT } from './config-store.mjs';

const DEFAULT_PALETTE = {
  width: 0,
  height: 0,
  leftLuma: 0.16,
  centerLuma: 0.28,
  bottomLeftLuma: 0.12,
  accentRgb: '245, 175, 98',
  accentHex: '#f5af62',
  baseDarkRgb: '22, 15, 9',
  userRgb: '76, 53, 32',
  recommendedDim: 0,
  source: 'default',
};

function clampByte(n) {
  return Math.max(0, Math.min(255, Math.round(Number(n) || 0)));
}

export function rgbToHex(rgbTuple) {
  const [r, g, b] = rgbTuple.map(clampByte);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function parseColorInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;

  // #rgb or #rrggbb
  const hexMatch = raw.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return [r, g, b];
  }

  // rgb(r, g, b) or "r, g, b"
  const rgbMatch = raw.match(/^(?:rgba?\(\s*)?(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,[^)]*)?\)?$/i);
  if (rgbMatch) {
    return [clampByte(rgbMatch[1]), clampByte(rgbMatch[2]), clampByte(rgbMatch[3])];
  }

  return null;
}

export function rgbToHsv(r, g, b) {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const d = max - min;
  let h = 0;
  const s = max === 0 ? 0 : d / max;
  const v = max;
  if (d !== 0) {
    if (max === rf) h = ((gf - bf) / d + (gf < bf ? 6 : 0)) / 6;
    else if (max === gf) h = ((bf - rf) / d + 2) / 6;
    else h = ((rf - gf) / d + 4) / 6;
  }
  return [h, s, v];
}

export function hsvToRgb(h, s, v) {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0, g = 0, b = 0;
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    case 5: r = v; g = p; b = q; break;
  }
  return [clampByte(r * 255), clampByte(g * 255), clampByte(b * 255)];
}

export function normalizePalette(raw, fallbackSource = 'auto') {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PALETTE };
  const accentTuple = parseColorInput(raw.accentRgb || raw.accentHex) || [245, 175, 98];
  const baseTuple = parseColorInput(raw.baseDarkRgb) || [22, 15, 9];
  const userTuple = parseColorInput(raw.userRgb) || [76, 53, 32];
  return {
    width: Number(raw.width) || 0,
    height: Number(raw.height) || 0,
    leftLuma: Number(raw.leftLuma) || 0.16,
    centerLuma: Number(raw.centerLuma) || 0.28,
    bottomLeftLuma: Number(raw.bottomLeftLuma) || 0.12,
    accentRgb: `${accentTuple[0]}, ${accentTuple[1]}, ${accentTuple[2]}`,
    accentHex: rgbToHex(accentTuple),
    baseDarkRgb: `${baseTuple[0]}, ${baseTuple[1]}, ${baseTuple[2]}`,
    userRgb: `${userTuple[0]}, ${userTuple[1]}, ${userTuple[2]}`,
    recommendedDim: Number(raw.recommendedDim) || 0,
    paletteVersion: Number(raw.paletteVersion) || 1,
    source: raw.source || fallbackSource,
  };
}

/**
 * 由用户自定义主体色派生协调的深色玻璃底色与用户气泡色。
 */
export function derivePaletteFromAccent(accentInput, basePalette = null) {
  const tuple = parseColorInput(accentInput);
  if (!tuple) {
    throw new Error(`无效的颜色值: ${accentInput}（支持 #RRGGBB 或 "r, g, b"）`);
  }
  const [h, s, v] = rgbToHsv(tuple[0], tuple[1], tuple[2]);
  const accentRgb = tuple;
  const baseDark = hsvToRgb(h, Math.min(0.62, Math.max(0.28, s * 0.72)), 0.088);
  const userRgb = hsvToRgb(h, Math.min(0.68, Math.max(0.32, s * 0.85)), Math.min(0.36, Math.max(0.22, v * 0.34)));

  return {
    ...(basePalette && typeof basePalette === 'object' ? basePalette : {}),
    accentRgb: `${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}`,
    accentHex: rgbToHex(accentRgb),
    baseDarkRgb: `${baseDark[0]}, ${baseDark[1]}, ${baseDark[2]}`,
    userRgb: `${userRgb[0]}, ${userRgb[1]}, ${userRgb[2]}`,
    source: 'custom',
  };
}

export function resolveEffectivePalette(config, extractedPalette = null) {
  const base = normalizePalette(extractedPalette || config?.palette, 'auto');
  if (config?.accentMode === 'custom' && parseColorInput(config?.customAccentHex)) {
    return derivePaletteFromAccent(config.customAccentHex, base);
  }
  return base;
}

function getPythonCandidates() {
  const list = [];
  if (process.env.AGY_WALLPAPER_PYTHON) list.push(process.env.AGY_WALLPAPER_PYTHON);
  list.push('python', 'python3');
  return list;
}

function runPythonAnalyze(pythonBin, imagePath) {
  return new Promise((resolve, reject) => {
    const script = [
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(PLUGIN_ROOT)})`,
      'from core.palette import analyze_wallpaper',
      `res = analyze_wallpaper(${JSON.stringify(imagePath)})`,
      'print(json.dumps(res, ensure_ascii=False))',
    ].join('; ');
    execFile(
      pythonBin,
      ['-c', script],
      { timeout: 10_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          const parsed = JSON.parse(String(stdout || '').trim());
          resolve(normalizePalette({ ...parsed, source: 'auto-python' }, 'auto-python'));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

function runPythonVideoPoster(pythonBin, videoPath, posterOutPath) {
  return new Promise((resolve, reject) => {
    const script = [
      'import cv2, json, sys',
      `cap = cv2.VideoCapture(${JSON.stringify(videoPath)})`,
      'ok, frame = False, None',
      'total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)',
      'if total > 15: cap.set(cv2.CAP_PROP_POS_FRAMES, min(total // 4, 60))',
      'ok, frame = cap.read()',
      'if not ok: cap.set(cv2.CAP_PROP_POS_FRAMES, 0); ok, frame = cap.read()',
      'cap.release()',
      'if not ok or frame is None: sys.exit(2)',
      'h, w = frame.shape[:2]',
      'if w > 960: s = 960.0 / w; frame = cv2.resize(frame, (960, max(1, int(h * s))))',
      `cv2.imwrite(${JSON.stringify(posterOutPath)}, frame, [int(cv2.IMWRITE_JPEG_QUALITY), 88])`,
      'print(json.dumps({"ok": True, "w": w, "h": h}))',
    ].join('\n');
    execFile(
      pythonBin,
      ['-c', script],
      { timeout: 12_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          resolve(JSON.parse(String(stdout || '').trim()));
        } catch (e) {
          reject(e);
        }
      }
    );
  });
}

export async function extractVideoPosterImage(videoPath, posterOutPath) {
  if (!videoPath || !existsSync(videoPath)) return null;
  for (const bin of getPythonCandidates()) {
    try {
      return await runPythonVideoPoster(bin, videoPath, posterOutPath);
    } catch {
      // try next candidate
    }
  }
  return null;
}

export async function analyzeWallpaperImage(imagePath) {
  if (!imagePath || !existsSync(imagePath)) {
    return { ...DEFAULT_PALETTE, needsClientPalette: true };
  }
  const palettePy = join(PLUGIN_ROOT, 'core', 'palette.py');
  if (existsSync(palettePy)) {
    for (const bin of getPythonCandidates()) {
      try {
        return await runPythonAnalyze(bin, imagePath);
      } catch {
        // try next candidate
      }
    }
  }
  return { ...DEFAULT_PALETTE, source: 'pending-client', needsClientPalette: true };
}
