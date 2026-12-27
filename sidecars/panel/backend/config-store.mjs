/**
 * @fileoverview 插件配置、壁纸库与持久化目录管理 (`config-store.mjs`)。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, renameSync, unlinkSync, writeFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_DIR = dirname(fileURLToPath(import.meta.url));
export const PANEL_DIR = dirname(BACKEND_DIR);
export const PLUGIN_ROOT = dirname(dirname(PANEL_DIR));
export const BUILTIN_WALLPAPERS_DIR = join(PLUGIN_ROOT, 'assets', 'wallpapers');
export const RUNTIME_JS_PATH = join(PLUGIN_ROOT, 'core', 'theme_runtime.js');
export const STUDIO_HTML_PATH = join(PANEL_DIR, 'studio.html');
export const DEFAULT_WALLPAPER_ID = 'empress-of-grace.jpg';

export const BUILTIN_WALLPAPER_META = {
  'empress-of-grace.jpg': { label: '凤冠美人 (默认)', order: 1, defaultAmbientEffect: 'petals' },
  'elaina-night.mp4': { label: '伊蕾娜 · 闲憩微息', order: 2, defaultAmbientEffect: 'none' },
  'gta-vice-city.mp4': { label: 'GTA VI · 罪恶都市夜景', order: 3, defaultAmbientEffect: 'none' },
  'resonance.jpg': { label: '共振 · 暗红光影', order: 4, defaultAmbientEffect: 'aurora' },
  'ningyao-jianlai.mp4': { label: '剑来 · 宁姚', order: 5, defaultAmbientEffect: 'none' },
  'yunxi-planet.jpg': { label: '完美世界 · 云曦星球', order: 6, defaultAmbientEffect: 'particles' },
  'shenhe-starry.jpg': { label: '星河入梦 · 申鹤', order: 7, defaultAmbientEffect: 'particles' },
  'xianni-rumo.jpg': { label: '仙逆 · 入魔', order: 8, defaultAmbientEffect: 'aurora' },
  'garo.jpg': { label: '伽罗 · 金箔竹影', order: 9, defaultAmbientEffect: 'petals' },
};

export const PRESET_DEFAULTS = {
  v1: { label: 'V1 · 金镜留白（侧移避颜）', short: 'V1', alpha: 76, wallpaperBlur: 0, dim: 0, brightness: 100 },
  v2: { label: 'V2 · 琥珀浮窗（亮透居中）', short: 'V2', alpha: 18, wallpaperBlur: 0, dim: 0, brightness: 100 },
  v3: { label: 'V3 · 玄茶玉金（护眼对比）', short: 'V3', alpha: 86, wallpaperBlur: 4, dim: 10, brightness: 100 },
};

export const DEFAULT_CONFIG = {
  enabled: true,
  preset: 'v2',
  alpha: 18,
  wallpaperBlur: 0,
  dim: 0,
  brightness: 100,
  readabilityCard: false,
  adaptiveHighlightMask: false,
  adaptiveTint: true,
  accentMode: 'auto', // 'auto' | 'custom'
  customAccentHex: '#f5af62',
  showHud: false,
  hudCollapsed: false,
  motionEnabled: true,
  videoPaused: false,
  videoPlaybackRate: 1,
  pauseOnBlur: true,
  motionEcoBlur: true,
  ambientEffect: 'petals', // 'none' | 'breathe' | 'particles' | 'petals' | 'aurora'
  ambientIntensity: 55,
  ambientFps: 30,
  updateProxyUrl: '',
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

function normalizeScopeKey(dirPath) {
  const clean = String(dirPath || '').trim();
  if (!clean) return '';
  return process.platform === 'win32'
    ? clean.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
    : clean.replace(/\/+$/, '') || '/';
}

export function resolveGeminiBaseDir(env = process.env) {
  return String(env?.ANTIGRAVITY_GEMINI_DIR || '').trim() || join(homedir(), '.gemini');
}

export function resolveDefaultSidecarDataDir(env = process.env) {
  return join(resolveGeminiBaseDir(env), 'antigravity', 'sidecar_data', 'wallpaper-studio', 'panel', 'data');
}

export function resolveSharedLeasePath(env = process.env) {
  const explicit = String(env?.AGY_WALLPAPER_DATA_DIR || '').trim();
  if (explicit) return join(explicit, 'bridge-state.json');
  const scopeKey = normalizeScopeKey(resolveGeminiBaseDir(env)) || 'default';
  const scopeHash = createHash('sha256').update(scopeKey).digest('hex').slice(0, 12);
  return join(tmpdir(), `antigravity-wallpaper-studio-lease-${scopeHash}.json`);
}

export function readSharedSidecarDataDir(env = process.env) {
  const lease = readJsonFile(resolveSharedLeasePath(env), null);
  if (!lease || typeof lease !== 'object') return '';
  const candidate = String(
    lease.sidecarDataDir || (lease.role === 'sidecar' ? lease.dataDir : '') || ''
  ).trim();
  if (!candidate) return '';
  try {
    return existsSync(candidate) ? candidate : '';
  } catch {
    return '';
  }
}

export function resolveDataDir(env = process.env) {
  const explicit = String(env?.AGY_WALLPAPER_DATA_DIR || '').trim();
  if (explicit) return explicit;
  const sidecarExecDir = String(env?.ANTIGRAVITY_EXECUTABLE_DATA_DIR || '').trim();
  if (sidecarExecDir) return sidecarExecDir;
  const sharedSidecarDir = readSharedSidecarDataDir(env);
  if (sharedSidecarDir) return sharedSidecarDir;
  // Always align Sidecar, MCP host, and bridge-daemon on the same Sidecar data directory
  // so `${PLUGIN_DATA}` (plugin_data/wallpaper-studio) never causes split-brain configs.
  return resolveDefaultSidecarDataDir(env);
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
  const payload = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmpPath, payload, 'utf8');
    renameSync(tmpPath, filePath);
  } catch {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    writeFileSync(filePath, payload, 'utf8');
  }
}

export function readBridgeLease(dataDir = resolveDataDir(), env = process.env) {
  const localPath = join(dataDir, 'bridge-state.json');
  const local = readJsonFile(localPath, null);
  const sharedPath = resolveSharedLeasePath(env);
  if (resolve(sharedPath) === resolve(localPath)) {
    return local;
  }
  const shared = readJsonFile(sharedPath, null);
  if (!local) return shared;
  if (!shared) return local;
  return Number(shared.updatedAt || 0) > Number(local.updatedAt || 0) ? shared : local;
}

export function writeBridgeLease(info, dataDir = resolveDataDir(), env = process.env) {
  const { bridgeStatePath } = ensureDataDirs(dataDir);
  const sharedPath = resolveSharedLeasePath(env);
  const existingShared = readJsonFile(sharedPath, null);
  const sidecarDataDir =
    info?.role === 'sidecar'
      ? dataDir
      : String(existingShared?.sidecarDataDir || '').trim() || undefined;
  const payload = {
    ...info,
    dataDir,
    ...(sidecarDataDir ? { sidecarDataDir } : {}),
    updatedAt: Date.now(),
  };
  try {
    writeJsonFile(bridgeStatePath, payload);
  } catch {
    // ignore
  }
  if (resolve(sharedPath) !== resolve(bridgeStatePath)) {
    try {
      writeJsonFile(sharedPath, payload);
    } catch {
      // ignore
    }
  }
  return payload;
}

const ALLOWED_MEDIA_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.avif',
  '.mp4', '.webm', '.mov', '.m4v', '.mkv',
  '.web',
]);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv']);
const VALID_AMBIENT_EFFECTS = new Set(['none', 'breathe', 'particles', 'petals', 'aurora']);

export function sanitizeWallpaperId(rawName, fallbackExt = '.jpg') {
  const base = basename(String(rawName || 'wallpaper'));
  const extRaw = extname(base).toLowerCase();
  const ext = ALLOWED_MEDIA_EXTS.has(extRaw) ? extRaw : fallbackExt;
  const stemRaw = extRaw ? base.slice(0, -extRaw.length) : base;
  const safeStem = stemRaw.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '_').replace(/^_+|_+$/g, '') || 'wallpaper';
  return `${safeStem}${ext}`;
}

function migrateFromLegacyPluginData(dataDir, env = process.env) {
  // Never cross-migrate into an explicitly overridden test/custom data dir
  if (String(env?.AGY_WALLPAPER_DATA_DIR || '').trim()) return null;
  const candidates = [];
  const pluginEnv = String(env?.AGY_WALLPAPER_PLUGIN_DATA || '').trim();
  if (pluginEnv && !pluginEnv.includes('${')) candidates.push(pluginEnv);
  candidates.push(join(resolveGeminiBaseDir(env), 'antigravity', 'plugin_data', 'wallpaper-studio'));

  const targetResolved = resolve(dataDir);
  const seen = new Set();
  for (const cand of candidates) {
    const candResolved = resolve(cand);
    if (candResolved === targetResolved || seen.has(candResolved)) continue;
    seen.add(candResolved);
    const legacyCfg = readJsonFile(join(candResolved, 'config.json'), null);
    if (!legacyCfg || typeof legacyCfg !== 'object') continue;
    try {
      const { wallpapersDir, libraryPath } = ensureDataDirs(dataDir);
      const legacyWallpapersDir = join(candResolved, 'wallpapers');
      if (existsSync(legacyWallpapersDir)) {
        for (const fn of readdirSync(legacyWallpapersDir)) {
          const src = join(legacyWallpapersDir, fn);
          const dst = join(wallpapersDir, fn);
          try {
            if (statSync(src).isFile() && !existsSync(dst)) {
              copyFileSync(src, dst);
            }
          } catch {
            // ignore
          }
        }
      }
      const legacyLib = readJsonFile(join(candResolved, 'library.json'), null);
      if (legacyLib && typeof legacyLib === 'object') {
        const curLib = readJsonFile(libraryPath, {}) || {};
        const mergedLib = { ...legacyLib, ...curLib };
        writeJsonFile(libraryPath, mergedLib);
      }
    } catch {
      // ignore non-fatal asset migration errors
    }
    return legacyCfg;
  }
  return null;
}

function wallpaperExistsInDirs(wallpaperId, wallpapersDir) {
  const safeBase = basename(String(wallpaperId || '').trim());
  if (!safeBase) return false;
  return (
    existsSync(join(wallpapersDir, safeBase)) ||
    existsSync(join(BUILTIN_WALLPAPERS_DIR, safeBase))
  );
}

export function loadConfig(dataDir = resolveDataDir(), env = process.env) {
  const { configPath, wallpapersDir } = ensureDataDirs(dataDir);
  const saved = readJsonFile(configPath, null);
  const merged = {
    ...DEFAULT_CONFIG,
    wallpaperSource: { ...DEFAULT_CONFIG.wallpaperSource },
    palette: { ...DEFAULT_CONFIG.palette },
  };
  let migratedFromLegacyPluginData = false;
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
    const legacyPluginCfg = migrateFromLegacyPluginData(dataDir, env);
    if (legacyPluginCfg) {
      Object.assign(merged, legacyPluginCfg);
      merged.wallpaperSource = {
        ...DEFAULT_CONFIG.wallpaperSource,
        ...(legacyPluginCfg.wallpaperSource && typeof legacyPluginCfg.wallpaperSource === 'object'
          ? legacyPluginCfg.wallpaperSource
          : {}),
      };
      merged.palette = {
        ...DEFAULT_CONFIG.palette,
        ...(legacyPluginCfg.palette && typeof legacyPluginCfg.palette === 'object' ? legacyPluginCfg.palette : {}),
      };
      migratedFromLegacyPluginData = true;
    } else {
      // Migrate legacy root config.json ONLY if its referenced wallpaper actually exists
      const legacyCfg = readJsonFile(join(PLUGIN_ROOT, 'config.json'), null);
      if (
        legacyCfg &&
        typeof legacyCfg === 'object' &&
        wallpaperExistsInDirs(legacyCfg.wallpaper, wallpapersDir)
      ) {
        Object.assign(merged, legacyCfg);
      }
    }
  }
  if (!PRESET_DEFAULTS[merged.preset]) merged.preset = 'v2';
  merged.alpha = clampNumber(merged.alpha, 5, 95, 18);
  merged.wallpaperBlur = clampNumber(merged.wallpaperBlur, 0, 24, 0);
  merged.dim = clampNumber(merged.dim, 0, 60, 0);
  merged.brightness = clampNumber(merged.brightness, 70, 140, 100);
  merged.readabilityCard = Boolean(merged.readabilityCard);
  merged.adaptiveHighlightMask = Boolean(merged.adaptiveHighlightMask);
  merged.accentMode = merged.accentMode === 'custom' ? 'custom' : 'auto';
  merged.motionEnabled = merged.motionEnabled !== false;
  merged.videoPaused = Boolean(merged.videoPaused);
  const rate = Number(merged.videoPlaybackRate);
  merged.videoPlaybackRate = Number.isFinite(rate) ? Math.max(0.25, Math.min(2.0, Math.round(rate * 100) / 100)) : 1;
  merged.pauseOnBlur = merged.pauseOnBlur !== false;
  merged.motionEcoBlur = merged.motionEcoBlur !== false;
  merged.ambientEffect = VALID_AMBIENT_EFFECTS.has(merged.ambientEffect) ? merged.ambientEffect : 'none';
  merged.ambientIntensity = clampNumber(merged.ambientIntensity, 15, 100, 55);
  merged.ambientFps = [24, 30, 60].includes(Number(merged.ambientFps)) ? Number(merged.ambientFps) : 30;
  if (migratedFromLegacyPluginData) {
    try {
      saveConfig(merged, dataDir);
    } catch {
      // ignore
    }
  }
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
      if (low.startsWith('.poster_')) continue; // Hide internal video poster thumbnails
      const ext = extname(low);
      if (!ALLOWED_MEDIA_EXTS.has(ext)) continue;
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
      const builtinInfo = BUILTIN_WALLPAPER_META[fn] || null;
      const stem = fn.replace(/\.[^.]+$/, '');
      const autoPoster = `.poster_${stem}.jpg`;
      const resolvedPosterId = meta.posterId || (existsSync(join(dir, autoPoster)) ? autoPoster : '');
      items.push({
        id: fn,
        name: meta.label || builtinInfo?.label || (fn === DEFAULT_WALLPAPER_ID ? '凤冠美人 (默认)' : fn),
        path: full,
        builtin: builtin || Boolean(builtinInfo),
        order: builtinInfo?.order ?? 999,
        defaultAmbientEffect: builtinInfo?.defaultAmbientEffect || '',
        mediaType: meta.mediaType || (VIDEO_EXTS.has(ext) ? 'video' : 'image'),
        posterId: resolvedPosterId,
        codec: meta.codec || (VIDEO_EXTS.has(ext) ? 'mp4' : ext.slice(1)),
        sourceType: meta.sourceType || (builtin ? 'builtin' : 'local'),
        originPath: meta.originPath || '',
        palette: meta.palette || null,
        size,
        mtime,
      });
    }
  };

  pushFromDir(BUILTIN_WALLPAPERS_DIR, true);
  items.sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
  pushFromDir(wallpapersDir, false);

  // Also include zero-copy external video/web references saved in library.json
  for (const [id, meta] of Object.entries(lib)) {
    if (seen.has(id) || !meta || !meta.externalPath) continue;
    if (!existsSync(meta.externalPath)) continue;
    let size = 0;
    let mtime = 0;
    try {
      const st = statSync(meta.externalPath);
      if (meta.mediaType !== 'web' && !st.isFile()) continue;
      if (meta.mediaType === 'web' && !st.isDirectory()) continue;
      size = st.isFile() ? st.size : 0;
      mtime = st.mtimeMs;
    } catch {
      continue;
    }
    seen.add(id);
    items.push({
      id,
      name: meta.label || id,
      path: meta.externalPath,
      builtin: false,
      external: true,
      mediaType: meta.mediaType || (VIDEO_EXTS.has(extname(id).toLowerCase()) ? 'video' : 'image'),
      entryFile: meta.entryFile || '',
      posterId: meta.posterId || '',
      codec: meta.codec || '',
      sourceType: meta.sourceType || 'we-video',
      originPath: meta.originPath || meta.externalPath,
      palette: meta.palette || null,
      size,
      mtime,
    });
  }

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
    const safeBase = basename(text);
    const lib = loadLibrary(dataDir);
    if (lib[safeBase]?.externalPath && existsSync(lib[safeBase].externalPath)) {
      return resolve(lib[safeBase].externalPath);
    }
    const inData = join(wallpapersDir, safeBase);
    if (existsSync(inData)) return resolve(inData);
    const inBuiltin = join(BUILTIN_WALLPAPERS_DIR, safeBase);
    if (existsSync(inBuiltin)) return resolve(inBuiltin);
  }
  const defaultPath = join(BUILTIN_WALLPAPERS_DIR, DEFAULT_WALLPAPER_ID);
  if (existsSync(defaultPath)) return resolve(defaultPath);
  const items = listWallpapers(dataDir);
  if (items.length > 0) return items[0].path;
  throw new Error(`找不到壁纸文件: ${idOrPath}`);
}

export function registerExternalWallpaper(suggestedName, externalPath, meta = {}, dataDir = resolveDataDir()) {
  const id = sanitizeWallpaperId(suggestedName || basename(externalPath), extname(externalPath).toLowerCase() || '.mp4');
  saveLibraryMeta(
    id,
    {
      ...meta,
      externalPath: resolve(externalPath),
    },
    dataDir
  );
  return { id, path: resolve(externalPath) };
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
  if (!safeId || safeId === DEFAULT_WALLPAPER_ID || Object.prototype.hasOwnProperty.call(BUILTIN_WALLPAPER_META, safeId)) {
    return false;
  }
  const { wallpapersDir } = ensureDataDirs(dataDir);
  const lib = loadLibrary(dataDir);
  const meta = lib[safeId];
  let removed = false;
  // Clean up any generated poster file
  if (meta?.posterId) {
    const pFile = join(wallpapersDir, basename(meta.posterId));
    if (existsSync(pFile)) {
      try { unlinkSync(pFile); } catch { /* ignore */ }
    }
  }
  // Never delete user's external source file — only remove library reference
  if (meta?.externalPath) {
    removeLibraryMeta(safeId, dataDir);
    return true;
  }
  const target = join(wallpapersDir, safeId);
  if (existsSync(target)) {
    unlinkSync(target);
    removed = true;
  }
  removeLibraryMeta(safeId, dataDir);
  return removed;
}

export function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}
