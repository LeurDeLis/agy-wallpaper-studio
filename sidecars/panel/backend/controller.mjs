/**
 * @fileoverview 壁纸插件统一业务控制器 (`controller.mjs`)。
 */

import { copyFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, normalize, resolve } from 'node:path';
import {
  BUILTIN_WALLPAPERS_DIR,
  DEFAULT_WALLPAPER_ID,
  PRESET_DEFAULTS,
  clampNumber,
  copyWallpaperIntoLibrary,
  deleteWallpaper,
  ensureDataDirs,
  listWallpapers,
  loadConfig,
  loadLibrary,
  registerExternalWallpaper,
  removeLibraryMeta,
  resolveDataDir,
  resolveWallpaperPath,
  saveConfig,
  saveLibraryMeta,
  storeWallpaperBytes,
} from './config-store.mjs';
import {
  analyzeWallpaperImage,
  derivePaletteFromAccent,
  extractVideoPosterImage,
  normalizePalette,
  parseColorInput,
  resolveEffectivePalette,
  rgbToHex,
} from './color-palette.mjs';
import { detectDesktopWallpapers, isVideoExt, resolveWallpaperInput, scanWorkshopDirectory } from './wallpaper-source.mjs';
import { evaluateAll } from './cdp-client.mjs';
import { buildInjectionScript } from './runtime-builder.mjs';

export function mimeForPath(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.avif') return 'image/avif';
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.html' || ext === '.htm') return 'text/html; charset=utf-8';
  if (ext === '.js' || ext === '.mjs') return 'application/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.json') return 'application/json; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.woff2') return 'font/woff2';
  if (ext === '.woff') return 'font/woff';
  if (ext === '.ttf') return 'font/ttf';
  return 'image/jpeg';
}

export class WallpaperController {
  constructor({ dataDir = resolveDataDir() } = {}) {
    this.dataDir = dataDir;
    this.bridgeInfo = null; // { url, token, port }
    this.lastSyncAt = 0;
  }

  setBridgeInfo(info) {
    this.bridgeInfo = info;
  }

  getConfig() {
    return loadConfig(this.dataDir);
  }

  getEffectivePalette(cfg = null) {
    const c = cfg || this.getConfig();
    return resolveEffectivePalette(c, c.palette);
  }

  getStateSummary() {
    const cfg = this.getConfig();
    const effectivePalette = this.getEffectivePalette(cfg);
    const library = listWallpapers(this.dataDir).map((item) => ({
      id: item.id,
      name: item.name,
      builtin: item.builtin,
      mediaType: item.mediaType || 'image',
      posterId: item.posterId || '',
      codec: item.codec || '',
      sourceType: item.sourceType,
      originPath: item.originPath,
      palette: item.palette,
      size: item.size,
    }));
    return {
      ok: true,
      config: cfg,
      effectivePalette,
      presets: PRESET_DEFAULTS,
      library,
      bridge: this.bridgeInfo ? { url: this.bridgeInfo.url, port: this.bridgeInfo.port } : null,
      dataDir: this.dataDir,
    };
  }

  getWallpaperFileMeta(id, { preferPoster = false } = {}) {
    const safeId = basename(String(id || ''));
    const { wallpapersDir } = ensureDataDirs(this.dataDir);
    if (preferPoster) {
      const lib = loadLibrary(this.dataDir);
      const stem = safeId.replace(/\.[^.]+$/, '');
      const candidatePosterNames = [lib[safeId]?.posterId, `.poster_${stem}.jpg`, `.poster_${stem}.png`].filter(Boolean);
      for (const pName of candidatePosterNames) {
        const cleanName = basename(pName);
        for (const dir of [wallpapersDir, BUILTIN_WALLPAPERS_DIR]) {
          const posterPath = join(dir, cleanName);
          if (existsSync(posterPath)) {
            return {
              path: posterPath,
              mime: mimeForPath(posterPath),
              size: statSync(posterPath).size,
              isPoster: true,
            };
          }
        }
      }
    }
    const path = resolveWallpaperPath(id, this.dataDir);
    if (!existsSync(path)) {
      throw new Error(`找不到壁纸文件: ${id}`);
    }
    return {
      path,
      mime: mimeForPath(path),
      size: statSync(path).size,
      isPoster: false,
    };
  }

  getWallpaperFile(id, opts = {}) {
    const meta = this.getWallpaperFileMeta(id, opts);
    return {
      ...meta,
      buffer: readFileSync(meta.path),
    };
  }

  async _ensureVideoPoster(wallpaperId, videoPath, providedPosterPath = '') {
    const { wallpapersDir } = ensureDataDirs(this.dataDir);
    const stem = wallpaperId.replace(/\.[^.]+$/, '');
    // Prefer extracting a crisp full-aspect frame from the video itself via cv2, then fallback to preview.*
    const posterId = `.poster_${stem}.jpg`;
    const posterPath = join(wallpapersDir, posterId);
    const extracted = await extractVideoPosterImage(videoPath, posterPath);
    if (extracted && existsSync(posterPath)) {
      return { posterId, posterPath };
    }
    if (providedPosterPath && existsSync(providedPosterPath)) {
      const ext = extname(providedPosterPath).toLowerCase() || '.jpg';
      const fallbackId = `.poster_${stem}${ext}`;
      const fallbackPath = join(wallpapersDir, fallbackId);
      copyFileSync(providedPosterPath, fallbackPath);
      return { posterId: fallbackId, posterPath: fallbackPath };
    }
    return { posterId: '', posterPath: '' };
  }

  getWebWallpaperFile(id, relPath = '') {
    const safeId = basename(String(id || ''));
    const lib = loadLibrary(this.dataDir);
    const meta = lib[safeId];
    if (!meta || meta.mediaType !== 'web' || !meta.externalPath || !existsSync(meta.externalPath)) {
      throw new Error(`找不到网页壁纸: ${id}`);
    }
    const rootDir = resolve(meta.externalPath);
    const rawRel = String(relPath || meta.entryFile || 'index.html').replace(/^\/+/, '');
    const normRel = normalize(rawRel).replace(/\\/g, '/');
    if (normRel.startsWith('../') || normRel.includes('/../') || normRel.startsWith('/')) {
      throw new Error('非法网页壁纸路径');
    }
    const target = resolve(rootDir, normRel);
    if (!target.startsWith(rootDir) || !existsSync(target) || !statSync(target).isFile()) {
      throw new Error(`找不到网页壁纸资源: ${normRel}`);
    }
    return {
      path: target,
      mime: mimeForPath(target),
      size: statSync(target).size,
    };
  }

  async _ensurePosterForExternal(wallpaperId, providedPosterPath = '') {
    if (!providedPosterPath || !existsSync(providedPosterPath)) return { posterId: '', posterPath: '' };
    const { wallpapersDir } = ensureDataDirs(this.dataDir);
    const stem = wallpaperId.replace(/\.[^.]+$/, '');
    const ext = extname(providedPosterPath).toLowerCase() || '.jpg';
    const posterId = `.poster_${stem}${ext}`;
    const posterPath = join(wallpapersDir, posterId);
    copyFileSync(providedPosterPath, posterPath);
    return { posterId, posterPath };
  }

  async _analyzeAndCachePalette(wallpaperId, wallpaperPath, { mediaType = 'image', posterPath = '' } = {}) {
    const samplePath = mediaType === 'video' || mediaType === 'web' ? posterPath : wallpaperPath;
    const palette = await analyzeWallpaperImage(samplePath);
    if (!palette.needsClientPalette) {
      saveLibraryMeta(wallpaperId, { palette }, this.dataDir);
    }
    return palette;
  }

  async applyToAllWindows(cfgOverride = null, { save = true, updates = null } = {}) {
    let cfg = cfgOverride ? { ...cfgOverride } : this.getConfig();
    if (updates && typeof updates === 'object') {
      cfg = { ...cfg, ...updates };
    }
    cfg.enabled = true;
    cfg.alpha = clampNumber(cfg.alpha, 5, 95, 18);
    cfg.wallpaperBlur = clampNumber(cfg.wallpaperBlur, 0, 24, 0);
    cfg.dim = clampNumber(cfg.dim, 0, 60, 0);
    cfg.brightness = clampNumber(cfg.brightness, 70, 140, 100);
    if (!PRESET_DEFAULTS[cfg.preset]) cfg.preset = 'v2';

    const wpPath = resolveWallpaperPath(cfg.wallpaper, this.dataDir);
    const effectivePalette = resolveEffectivePalette(cfg, cfg.palette);
    const lib = loadLibrary(this.dataDir);
    const curMeta = lib[basename(String(cfg.wallpaper || ''))] || {};
    const mediaType = curMeta.mediaType === 'web' ? 'web' : (isVideoExt(wpPath) ? 'video' : 'image');

    if (save) {
      saveConfig(cfg, this.dataDir);
    }

    const js = buildInjectionScript({
      wpPath,
      mediaType,
      entryFile: curMeta.entryFile || '',
      config: cfg,
      effectivePalette,
      rawPalette: cfg.palette,
      bridge: this.bridgeInfo,
      library: listWallpapers(this.dataDir).map((i) => ({
        id: i.id,
        name: i.name,
        builtin: i.builtin,
        mediaType: i.mediaType || 'image',
        posterId: i.posterId || '',
        sourceType: i.sourceType,
        palette: i.palette,
      })),
    });

    try {
      const { port, results } = await evaluateAll(js, { awaitPromise: true, timeoutMs: 20_000 });
      this.lastSyncAt = Date.now();
      return {
        ok: true,
        connected: true,
        port,
        config: cfg,
        effectivePalette,
        targets: results,
      };
    } catch (err) {
      return {
        ok: true,
        connected: false,
        warning: String(err?.message || err),
        config: cfg,
        effectivePalette,
        targets: [],
      };
    }
  }

  async restoreAllWindows() {
    const cfg = this.getConfig();
    cfg.enabled = false;
    saveConfig(cfg, this.dataDir);
    try {
      const js = "typeof window.__agyWpCleanup === 'function' ? window.__agyWpCleanup(true) : 'not_injected'";
      const { port, results } = await evaluateAll(js, { awaitPromise: false });
      return { ok: true, connected: true, port, config: cfg, targets: results };
    } catch (err) {
      return { ok: true, connected: false, warning: String(err?.message || err), config: cfg, targets: [] };
    }
  }

  async getLiveStatus() {
    const cfg = this.getConfig();
    const effectivePalette = this.getEffectivePalette(cfg);
    try {
      const js = "(() => ({ injected: !!document.getElementById('agy-wp-root'), hasHud: !!document.getElementById('agy-wp-hud'), manuallyDisabled: localStorage.getItem('agy_wp_disabled_manually') === '1' }))()";
      const { port, results } = await evaluateAll(js, { awaitPromise: false });
      return {
        ok: true,
        connected: true,
        port,
        config: cfg,
        effectivePalette,
        targets: results,
      };
    } catch (err) {
      return {
        ok: true,
        connected: false,
        error: String(err?.message || err),
        config: cfg,
        effectivePalette,
        targets: [],
      };
    }
  }

  async ensureInjected({ timeoutMs = 4500 } = {}) {
    const cfg = this.getConfig();
    if (!cfg.enabled) return { injected: false, skipped: 'disabled' };
    const probeJs =
      "(() => {" +
      "  const r = document.getElementById('agy-wp-root');" +
      "  const img = r && r.querySelector('.agy-wp-img');" +
      "  const vid = r && r.querySelector('.agy-wp-video');" +
      "  const web = r && r.querySelector('.agy-wp-web');" +
      "  let savedWpId = '';" +
      "  try { savedWpId = (JSON.parse(localStorage.getItem('agy_wp_plugin_state_v1') || 'null') || {}).wallpaperId || ''; } catch (e) {}" +
      "  return {" +
      "    injected: !!r," +
      "    disabled: localStorage.getItem('agy_wp_disabled_manually') === '1'," +
      "    wpId: (r && r.getAttribute('data-agy-wp-id')) || savedWpId," +
      "    imgBg: img ? img.style.backgroundImage : ''," +
      "    vidSrc: vid ? (vid.getAttribute('src') || '') : ''," +
      "    webSrc: web ? (web.getAttribute('src') || '') : ''" +
      "  };" +
      "})()";
    const { results } = await evaluateAll(probeJs, { awaitPromise: false, timeoutMs });
    const myUrl = this.bridgeInfo?.url || '';
    const expectedWpId = String(cfg.wallpaper || '');
    const needsInject = results.some((r) => {
      if (!r.ok || !r.value || r.value.disabled) return false;
      if (!r.value.injected) return true;
      // Self-heal if displayed wallpaper does not match persisted config
      if (expectedWpId && r.value.wpId && r.value.wpId !== expectedWpId) return true;
      // Self-heal if any injected media URL points to a stale/previous bridge port
      if (myUrl) {
        const srcs = [r.value.vidSrc, r.value.webSrc, r.value.imgBg].map((s) => String(s || ''));
        if (srcs.some((src) => /http:\/\/127\.0\.0\.1:\d+\/api\//.test(src) && !src.includes(myUrl))) return true;
      }
      return false;
    });
    if (needsInject) {
      await this.applyToAllWindows(cfg, { save: false });
      return { injected: true };
    }
    return { injected: false };
  }

  async setWallpaperFromPath(inputPath, { keepCustomAccent = false, monitorLabel = '', sourceTypeOverride = '' } = {}) {
    const resolved = resolveWallpaperInput(inputPath);
    const mediaType = resolved.mediaType || 'image';
    const meta = {
      label: monitorLabel || resolved.label,
      mediaType,
      entryFile: resolved.entryFile || '',
      codec: resolved.codec || '',
      sourceType: sourceTypeOverride || resolved.sourceType,
      originPath: resolved.originPath,
    };

    let stored;
    if (resolved.kind === 'external') {
      stored = registerExternalWallpaper(resolved.suggestedName, resolved.sourcePath, meta, this.dataDir);
    } else if (resolved.kind === 'buffer') {
      stored = storeWallpaperBytes(resolved.suggestedName, resolved.buffer, meta, this.dataDir);
    } else {
      stored = copyWallpaperIntoLibrary(resolved.sourcePath, resolved.suggestedName, meta, this.dataDir);
    }

    let posterPath = '';
    if (mediaType === 'video') {
      const poster = await this._ensureVideoPoster(stored.id, stored.path, resolved.posterPath || '');
      posterPath = poster.posterPath;
      if (poster.posterId) {
        saveLibraryMeta(stored.id, { posterId: poster.posterId }, this.dataDir);
      }
    } else if (mediaType === 'web') {
      const poster = await this._ensurePosterForExternal(stored.id, resolved.posterPath || '');
      posterPath = poster.posterPath;
      if (poster.posterId) {
        saveLibraryMeta(stored.id, { posterId: poster.posterId }, this.dataDir);
      }
    }

    const extracted = await this._analyzeAndCachePalette(stored.id, stored.path, { mediaType, posterPath });
    const cfg = this.getConfig();
    cfg.wallpaper = stored.id;
    cfg.wallpaperSource = {
      type: meta.sourceType,
      mediaType,
      codec: meta.codec,
      label: meta.label,
      originPath: meta.originPath,
      monitor: monitorLabel ? monitorLabel : '',
    };
    cfg.palette = extracted;
    if (!keepCustomAccent) {
      cfg.accentMode = 'auto';
      cfg.adaptiveTint = true;
    }

    return await this.applyToAllWindows(cfg, { save: true });
  }

  scanWorkshop(dirPath) {
    return scanWorkshopDirectory(dirPath);
  }

  async useDesktopWallpaper({ monitor = '' } = {}) {
    const info = await detectDesktopWallpapers();
    if (!info.candidates || info.candidates.length === 0) {
      throw new Error('未能检测到当前系统桌面壁纸，请尝试手动传入壁纸路径或上传图片');
    }
    let chosen = info.primary;
    if (monitor) {
      const mLower = String(monitor).toLowerCase();
      chosen =
        info.candidates.find((c) => String(c.monitor || '').toLowerCase() === mLower) ||
        info.candidates.find((c) => String(c.source || '').toLowerCase().includes(mLower)) ||
        chosen;
    }
    if (!chosen) {
      throw new Error('未找到匹配的桌面壁纸候选');
    }

    const res = await this.setWallpaperFromPath(chosen.path, {
      keepCustomAccent: false,
      monitorLabel: chosen.label,
      sourceTypeOverride: 'desktop',
    });
    return {
      ...res,
      desktop: info,
      chosenDesktop: chosen,
    };
  }

  async uploadWallpaperImage({ filename = 'upload.png', dataUrl = '', base64 = '', keepCustomAccent = false } = {}) {
    let rawB64 = String(base64 || '').trim();
    let inferredExt = extname(String(filename || '')).toLowerCase();
    let mediaType = isVideoExt(filename) ? 'video' : 'image';
    if (dataUrl) {
      const m = String(dataUrl).match(/^data:((?:image|video)\/[a-z0-9+.-]+);base64,(.+)$/i);
      if (!m) throw new Error('无效的图片或视频 dataUrl 格式');
      const mime = m[1].toLowerCase();
      rawB64 = m[2];
      if (mime.startsWith('video/')) mediaType = 'video';
      if (!inferredExt) {
        if (mime.includes('png')) inferredExt = '.png';
        else if (mime.includes('webp')) inferredExt = '.webp';
        else if (mime.includes('gif')) inferredExt = '.gif';
        else if (mime.includes('bmp')) inferredExt = '.bmp';
        else if (mime.includes('mp4')) inferredExt = '.mp4';
        else if (mime.includes('webm')) inferredExt = '.webm';
        else inferredExt = '.jpg';
      }
    }
    if (!rawB64) {
      throw new Error('上传内容为空');
    }
    const buf = Buffer.from(rawB64, 'base64');
    if (buf.length < 32) {
      throw new Error('上传数据无效或过小');
    }
    if (buf.length > 32 * 1024 * 1024) {
      throw new Error('单文件上传不能超过 32 MB（大体积视频请直接粘贴本地路径，支持零拷贝流式播放）');
    }
    const targetName = filename && extname(filename) ? filename : `upload_${Date.now()}${inferredExt || '.png'}`;
    const stored = storeWallpaperBytes(
      targetName,
      buf,
      {
        label: basename(targetName),
        mediaType,
        codec: (inferredExt || extname(targetName)).replace('.', ''),
        sourceType: 'upload',
        originPath: '',
      },
      this.dataDir
    );
    let posterPath = '';
    if (mediaType === 'video') {
      const poster = await this._ensureVideoPoster(stored.id, stored.path);
      posterPath = poster.posterPath;
      if (poster.posterId) saveLibraryMeta(stored.id, { posterId: poster.posterId }, this.dataDir);
    }
    const extracted = await this._analyzeAndCachePalette(stored.id, stored.path, { mediaType, posterPath });
    const cfg = this.getConfig();
    cfg.wallpaper = stored.id;
    cfg.wallpaperSource = {
      type: 'upload',
      mediaType,
      label: basename(targetName),
      originPath: '',
      monitor: '',
    };
    cfg.palette = extracted;
    if (!keepCustomAccent) {
      cfg.accentMode = 'auto';
      cfg.adaptiveTint = true;
    }
    return await this.applyToAllWindows(cfg, { save: true });
  }

  async selectLibraryWallpaper(id) {
    const wpPath = resolveWallpaperPath(id, this.dataDir);
    const actualId = basename(String(id || '')) || basename(wpPath);
    const libItems = listWallpapers(this.dataDir);
    const found = libItems.find((i) => i.id === actualId) || libItems.find((i) => i.path === wpPath);
    const finalId = found?.id || basename(wpPath);
    const mediaType = found?.mediaType || (isVideoExt(wpPath) ? 'video' : 'image');
    let posterPath = '';
    if (found?.posterId) {
      const pName = basename(found.posterId);
      const inData = join(ensureDataDirs(this.dataDir).wallpapersDir, pName);
      const inBuiltin = join(BUILTIN_WALLPAPERS_DIR, pName);
      posterPath = existsSync(inData) ? inData : (existsSync(inBuiltin) ? inBuiltin : '');
    }
    const hasFreshPalette = found?.palette?.accentRgb && Number(found.palette.paletteVersion || 0) >= 2;
    const extracted = hasFreshPalette
      ? normalizePalette(found.palette, 'auto')
      : await this._analyzeAndCachePalette(finalId, wpPath, { mediaType, posterPath });
    const cfg = this.getConfig();
    cfg.wallpaper = finalId;
    cfg.wallpaperSource = {
      type: found?.sourceType || (finalId === DEFAULT_WALLPAPER_ID ? 'builtin' : 'local'),
      mediaType,
      codec: found?.codec || '',
      label: found?.name || finalId,
      originPath: found?.originPath || '',
      monitor: '',
    };
    cfg.palette = extracted;
    // Apply curated ambient motion automatically when switching built-in wallpapers (videos use native playback)
    if (cfg.motionEnabled !== false) {
      if (mediaType === 'video' || mediaType === 'web') {
        cfg.ambientEffect = 'none';
      } else if (found?.defaultAmbientEffect) {
        cfg.ambientEffect = found.defaultAmbientEffect;
      }
    }
    return await this.applyToAllWindows(cfg, { save: true });
  }

  async removeLibraryWallpaper(id) {
    const deleted = deleteWallpaper(id, this.dataDir);
    if (!deleted) {
      return { ok: false, error: '无法删除默认壁纸或文件不存在' };
    }
    removeLibraryMeta(id, this.dataDir);
    const cfg = this.getConfig();
    if (cfg.wallpaper === basename(String(id || ''))) {
      cfg.wallpaper = DEFAULT_WALLPAPER_ID;
      cfg.wallpaperSource = { type: 'builtin', label: '凤冠美人 (内置默认)', originPath: '', monitor: '' };
      return await this.applyToAllWindows(cfg, { save: true });
    }
    return { ok: true, deleted: true, ...this.getStateSummary() };
  }

  async setAccentColor(colorInput, { mode = '' } = {}) {
    const cfg = this.getConfig();
    const raw = String(colorInput || '').trim();
    if (mode === 'auto' || raw.toLowerCase() === 'auto') {
      cfg.accentMode = 'auto';
      cfg.adaptiveTint = true;
      const wpPath = resolveWallpaperPath(cfg.wallpaper, this.dataDir);
      const libItems = listWallpapers(this.dataDir);
      const found = libItems.find((i) => i.id === basename(String(cfg.wallpaper || ''))) || libItems.find((i) => i.path === wpPath);
      const mediaType = found?.mediaType || (isVideoExt(wpPath) ? 'video' : 'image');
      let posterPath = '';
      if (found?.posterId) {
        const pName = basename(found.posterId);
        const inData = join(ensureDataDirs(this.dataDir).wallpapersDir, pName);
        const inBuiltin = join(BUILTIN_WALLPAPERS_DIR, pName);
        posterPath = existsSync(inData) ? inData : (existsSync(inBuiltin) ? inBuiltin : '');
      }
      cfg.palette = await this._analyzeAndCachePalette(cfg.wallpaper, wpPath, { mediaType, posterPath });
      return await this.applyToAllWindows(cfg, { save: true });
    }
    const tuple = parseColorInput(raw);
    if (!tuple) {
      throw new Error(`无效的颜色格式: "${raw}"，请输入如 #7cc4fa 或 "124, 196, 250"，或传入 "auto" 恢复自动吸色`);
    }
    const hex = rgbToHex(tuple);
    cfg.accentMode = 'custom';
    cfg.customAccentHex = hex;
    cfg.adaptiveTint = true;
    const derived = derivePaletteFromAccent(hex, cfg.palette);
    return await this.applyToAllWindows(cfg, { save: true });
  }

  async updateSettings(patch = {}, { push = true } = {}) {
    const cfg = this.getConfig();
    if (patch.preset && PRESET_DEFAULTS[patch.preset]) {
      const p = PRESET_DEFAULTS[patch.preset];
      cfg.preset = patch.preset;
      if (patch.alpha === undefined) cfg.alpha = p.alpha;
      if (patch.wallpaperBlur === undefined) cfg.wallpaperBlur = p.wallpaperBlur;
      if (patch.dim === undefined) cfg.dim = p.dim;
      if (patch.brightness === undefined) cfg.brightness = p.brightness;
    }
    if (patch.alpha !== undefined) cfg.alpha = clampNumber(patch.alpha, 5, 95, cfg.alpha);
    if (patch.wallpaperBlur !== undefined) cfg.wallpaperBlur = clampNumber(patch.wallpaperBlur, 0, 24, cfg.wallpaperBlur);
    if (patch.dim !== undefined) cfg.dim = clampNumber(patch.dim, 0, 60, cfg.dim);
    if (patch.brightness !== undefined) cfg.brightness = clampNumber(patch.brightness, 70, 140, cfg.brightness);
    if (typeof patch.adaptiveTint === 'boolean') cfg.adaptiveTint = patch.adaptiveTint;
    if (typeof patch.readabilityCard === 'boolean') cfg.readabilityCard = patch.readabilityCard;
    if (typeof patch.adaptiveHighlightMask === 'boolean') cfg.adaptiveHighlightMask = patch.adaptiveHighlightMask;
    if (typeof patch.showHud === 'boolean') cfg.showHud = patch.showHud;
    if (typeof patch.hudCollapsed === 'boolean') cfg.hudCollapsed = patch.hudCollapsed;
    if (typeof patch.motionEnabled === 'boolean') cfg.motionEnabled = patch.motionEnabled;
    if (typeof patch.videoPaused === 'boolean') cfg.videoPaused = patch.videoPaused;
    if (patch.videoPlaybackRate !== undefined) {
      const rate = Number(patch.videoPlaybackRate);
      if (Number.isFinite(rate)) cfg.videoPlaybackRate = Math.max(0.25, Math.min(2.0, Math.round(rate * 100) / 100));
    }
    if (typeof patch.pauseOnBlur === 'boolean') cfg.pauseOnBlur = patch.pauseOnBlur;
    if (typeof patch.motionEcoBlur === 'boolean') cfg.motionEcoBlur = patch.motionEcoBlur;
    if (['none', 'breathe', 'particles', 'petals', 'aurora'].includes(patch.ambientEffect)) {
      cfg.ambientEffect = patch.ambientEffect;
    }
    if (patch.ambientIntensity !== undefined) cfg.ambientIntensity = clampNumber(patch.ambientIntensity, 15, 100, cfg.ambientIntensity);
    if ([24, 30, 60].includes(Number(patch.ambientFps))) cfg.ambientFps = Number(patch.ambientFps);
    if (typeof patch.updateProxyUrl === 'string') cfg.updateProxyUrl = patch.updateProxyUrl.trim();
    if (patch.accentMode === 'auto' || patch.accentMode === 'custom') {
      cfg.accentMode = patch.accentMode;
    }
    if (patch.customAccentHex !== undefined) {
      const tuple = parseColorInput(patch.customAccentHex);
      if (tuple) {
        cfg.customAccentHex = rgbToHex(tuple);
      }
    }

    if (!push) {
      saveConfig(cfg, this.dataDir);
      return { ok: true, config: cfg, effectivePalette: this.getEffectivePalette(cfg) };
    }
    return await this.applyToAllWindows(cfg, { save: true });
  }

  saveClientExtractedPalette({ wallpaperId, palette }) {
    if (!palette || typeof palette !== 'object') return { ok: false };
    const normalized = normalizePalette({ ...palette, source: 'auto-canvas' }, 'auto-canvas');
    const cfg = this.getConfig();
    const targetId = basename(String(wallpaperId || cfg.wallpaper));
    saveLibraryMeta(targetId, { palette: normalized }, this.dataDir);
    if (cfg.wallpaper === targetId) {
      cfg.palette = normalized;
      saveConfig(cfg, this.dataDir);
    }
    return { ok: true, palette: normalized, effectivePalette: this.getEffectivePalette(cfg) };
  }

  async detectDesktop() {
    return await detectDesktopWallpapers();
  }
}
