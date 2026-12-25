/**
 * @fileoverview 插件配置、壁纸库与持久化目录管理 (`config-store.mjs`)。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, unlinkSync, writeFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_DIR = dirname(fileURLToPath(import.meta.url));
export const PANEL_DIR = dirname(BACKEND_DIR);
export const PLUGIN_ROOT = dirname(dirname(PANEL_DIR));
export const BUILTIN_WALLPAPERS_DIR = join(PLUGIN_ROOT, 'assets', 'wallpapers');
export const RUNTIME_JS_PATH = join(PLUGIN_ROOT, 'core', 'theme_runtime.js');
export const STUDIO_HTML_PATH = join(PANEL_DIR, 'studio.html');
export const DEFAULT_WALLPAPER_ID = 'empress-of-grace.jpg';

export const PRESET_DEFAULTS = {
  v1: { label: 'V1 · 金镜留白（侧移避颜）', short: 'V1', alpha: 76, dim: 0, brightness: 102 },
  v2: { label: 'V2 · 琥珀浮窗（亮透居中）', short: 'V2', alpha: 18, dim: 0, brightness: 106 },
  v3: { label: 'V3 · 玄茶玉金（护眼对比）', short: 'V3', alpha: 86, dim: 6, brightness: 96 },
};

export const DEFAULT_CONFIG = {
  enabled: true,
  preset: 'v2',
  alpha: 18,
  dim: 0,
  brightness: 106,
  adaptiveTint: true,
  accentMode: 'auto', // 'auto' | 'custom'
  customAccentHex: '#f5af62',
  showHud: false,
  hudCollapsed: false,
  wallpaper: DEFAULT_WALLPAPER_ID,
  wallpaperSource: {
    type: 'builtin',
    label: '凤冠美人 (内置默认)',
    originPath: '',
    monitor: '',
  },
  palette: {
    accentRgb: '245, 175, 98',
    accentHex: '#f5af62',
    baseDarkRgb: '22, 15, 9',
    userRgb: '76, 53, 32',
    leftLuma: 0.148,
    centerLuma: 0.283,
    bottomLeftLuma: 0.116,
    recommendedDim: 0,
    source: 'default',
  },
  updatedAt: 0,
};

export function resolveDataDir(env = process.env) {
  const explicit = String(env?.AGY_WALLPAPER_DATA_DIR || '').trim();
  if (explicit) return explicit;
  const pluginEnv = String(env?.AGY_WALLPAPER_PLUGIN_DATA || '').trim();
  if (pluginEnv && !pluginEnv.includes('${')) return pluginEnv;
  const geminiBase = String(env?.ANTIGRAVITY_GEMINI_DIR || '').trim() || join(homedir(), '.gemini');
  return join(geminiBase, 'antigravity', 'sidecar_data', 'wallpaper-studio', 'panel', 'data');
}

export function ensureDataDirs(dataDir = resolveDataDir()) {
  const wallpapersDir = join(dataDir, 'wallpapers');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(wallpapersDir, { recursive: true });
  return {
    dataDir,
    wallpapersDir,
    configPath: join(dataDir, 'config.json'),
    libraryPath: join(dataDir, 'library.json'),
    bridgeStatePath: join(dataDir, 'bridge-state.json'),
  };
}

export function readJsonFile(filePath, fallback = null) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonFile(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

export function sanitizeWallpaperId(rawName, fallbackExt = '.jpg') {
  const base = basename(String(rawName || 'wallpaper'));
  const extRaw = extname(base).toLowerCase();
  const ext = ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif'].includes(extRaw) ? extRaw : fallbackExt;
  const stemRaw = extRaw ? base.slice(0, -extRaw.length) : base;
  const safeStem = stemRaw.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '_').replace(/^_+|_+$/g, '') || 'wallpaper';
  return `${safeStem}${ext}`;
}

export function loadConfig(dataDir = resolveDataDir()) {
  const { configPath } = ensureDataDirs(dataDir);
  const saved = readJsonFile(configPath, null);
  const merged = {
    ...DEFAULT_CONFIG,
    wallpaperSource: { ...DEFAULT_CONFIG.wallpaperSource },
    palette: { ...DEFAULT_CONFIG.palette },
  };
  if (saved && typeof saved === 'object') {
    Object.assign(merged, saved);
    merged.wallpaperSource = {
      ...DEFAULT_CONFIG.wallpaperSource,
      ...(saved.wallpaperSource && typeof saved.wallpaperSource === 'object' ? saved.wallpaperSource : {}),
    };
    merged.palette = {
      ...DEFAULT_CONFIG.palette,
      ...(saved.palette && typeof saved.palette === 'object' ? saved.palette : {}),
    };
  } else {
    // Migrate legacy root config.json on first boot if present
    const legacyCfg = readJsonFile(join(PLUGIN_ROOT, 'config.json'), null);
    if (legacyCfg && typeof legacyCfg === 'object') {
      Object.assign(merged, legacyCfg);
    }
  }
  if (!PRESET_DEFAULTS[merged.preset]) merged.preset = 'v2';
  merged.alpha = clampNumber(merged.alpha, 5, 95, 18);
  merged.dim = clampNumber(merged.dim, 0, 60, 0);
  merged.brightness = clampNumber(merged.brightness, 70, 140, 106);
  merged.accentMode = merged.accentMode === 'custom' ? 'custom' : 'auto';
  return merged;
}

export function saveConfig(cfg, dataDir = resolveDataDir()) {
  const { configPath } = ensureDataDirs(dataDir);
  const next = {
    ...cfg,
    updatedAt: Date.now(),
  };
  writeJsonFile(configPath, next);
  return next;
}

export function loadLibrary(dataDir = resolveDataDir()) {
  const { libraryPath } = ensureDataDirs(dataDir);
  const raw = readJsonFile(libraryPath, {});
  return raw && typeof raw === 'object' ? raw : {};
}

export function saveLibraryMeta(id, meta, dataDir = resolveDataDir()) {
  const { libraryPath } = ensureDataDirs(dataDir);
  const lib = loadLibrary(dataDir);
  lib[id] = {
    ...(lib[id] || {}),
    ...meta,
    updatedAt: Date.now(),
  };
  writeJsonFile(libraryPath, lib);
  return lib[id];
}

export function removeLibraryMeta(id, dataDir = resolveDataDir()) {
  const { libraryPath } = ensureDataDirs(dataDir);
  const lib = loadLibrary(dataDir);
  if (id in lib) {
    delete lib[id];
    writeJsonFile(libraryPath, lib);
  }
}

export function listWallpapers(dataDir = resolveDataDir()) {
  const { wallpapersDir } = ensureDataDirs(dataDir);
  const lib = loadLibrary(dataDir);
  const seen = new Set();
  const items = [];

  const pushFromDir = (dir, builtin) => {
    if (!existsSync(dir)) return;
    for (const fn of readdirSync(dir).sort()) {
      const low = fn.toLowerCase();
      if (!low.endsWith('.jpg') && !low.endsWith('.jpeg') && !low.endsWith('.png') && !low.endsWith('.webp') && !low.endsWith('.bmp') && !low.endsWith('.gif')) {
        continue;
      }
      if (seen.has(fn)) continue;
      const full = join(dir, fn);
      let size = 0;
      let mtime = 0;
      try {
        const st = statSync(full);
        if (!st.isFile()) continue;
        size = st.size;
        mtime = st.mtimeMs;
      } catch {
        continue;
      }
      seen.add(fn);
      const meta = lib[fn] || {};
      items.push({
        id: fn,
        name: meta.label || (fn === DEFAULT_WALLPAPER_ID ? '凤冠美人 (默认)' : fn),
        path: full,
        builtin: builtin || fn === DEFAULT_WALLPAPER_ID,
        sourceType: meta.sourceType || (builtin ? 'builtin' : 'local'),
        originPath: meta.originPath || '',
        palette: meta.palette || null,
        size,
        mtime,
      });
    }
  };

  pushFromDir(BUILTIN_WALLPAPERS_DIR, true);
  pushFromDir(wallpapersDir, false);
  return items;
}

export function resolveWallpaperPath(idOrPath, dataDir = resolveDataDir()) {
  const text = String(idOrPath || '').trim();
  if (text && existsSync(text)) {
    try {
      if (statSync(text).isFile()) return resolve(text);
    } catch {
      // ignore
    }
  }
  const { wallpapersDir } = ensureDataDirs(dataDir);
  if (text) {
    const inData = join(wallpapersDir, basename(text));
    if (existsSync(inData)) return resolve(inData);
    const inBuiltin = join(BUILTIN_WALLPAPERS_DIR, basename(text));
    if (existsSync(inBuiltin)) return resolve(inBuiltin);
  }
  const defaultPath = join(BUILTIN_WALLPAPERS_DIR, DEFAULT_WALLPAPER_ID);
  if (existsSync(defaultPath)) return resolve(defaultPath);
  const items = listWallpapers(dataDir);
  if (items.length > 0) return items[0].path;
  throw new Error(`找不到壁纸文件: ${idOrPath}`);
}

export function storeWallpaperBytes(targetName, buffer, meta = {}, dataDir = resolveDataDir()) {
  const { wallpapersDir } = ensureDataDirs(dataDir);
  const id = sanitizeWallpaperId(targetName);
  const outPath = join(wallpapersDir, id);
  writeFileSync(outPath, buffer);
  saveLibraryMeta(id, meta, dataDir);
  return { id, path: outPath };
}

export function copyWallpaperIntoLibrary(sourcePath, preferredName = '', meta = {}, dataDir = resolveDataDir()) {
  const { wallpapersDir } = ensureDataDirs(dataDir);
  const id = sanitizeWallpaperId(preferredName || basename(sourcePath));
  const outPath = join(wallpapersDir, id);
  if (resolve(sourcePath) !== resolve(outPath)) {
    copyFileSync(sourcePath, outPath);
  }
  saveLibraryMeta(id, meta, dataDir);
  return { id, path: outPath };
}

export function deleteWallpaper(id, dataDir = resolveDataDir()) {
  const safeId = basename(String(id || ''));
  if (!safeId || safeId === DEFAULT_WALLPAPER_ID) return false;
  const { wallpapersDir } = ensureDataDirs(dataDir);
  const target = join(wallpapersDir, safeId);
  if (existsSync(target)) {
    unlinkSync(target);
    removeLibraryMeta(safeId, dataDir);
    return true;
  }
  return false;
}

export function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}
