/**
 * @fileoverview 壁纸插件统一业务控制器 (`controller.mjs`)。
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import {
  DEFAULT_WALLPAPER_ID,
  PRESET_DEFAULTS,
  clampNumber,
  copyWallpaperIntoLibrary,
  deleteWallpaper,
  listWallpapers,
  loadConfig,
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
  normalizePalette,
  parseColorInput,
  resolveEffectivePalette,
  rgbToHex,
} from './color-palette.mjs';
import { detectDesktopWallpapers, resolveWallpaperInput } from './wallpaper-source.mjs';
import { evaluateAll } from './cdp-client.mjs';
import { buildInjectionScript } from './runtime-builder.mjs';

function mimeForPath(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  if (ext === '.gif') return 'image/gif';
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

  getWallpaperFile(id) {
    const path = resolveWallpaperPath(id, this.dataDir);
    if (!existsSync(path)) {
      throw new Error(`找不到壁纸文件: ${id}`);
    }
    return {
      path,
      mime: mimeForPath(path),
      buffer: readFileSync(path),
    };
  }

  async _analyzeAndCachePalette(wallpaperId, wallpaperPath) {
    const palette = await analyzeWallpaperImage(wallpaperPath);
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
    cfg.dim = clampNumber(cfg.dim, 0, 60, 0);
    cfg.brightness = clampNumber(cfg.brightness, 70, 140, 106);
    if (!PRESET_DEFAULTS[cfg.preset]) cfg.preset = 'v2';

    const wpPath = resolveWallpaperPath(cfg.wallpaper, this.dataDir);
    const effectivePalette = resolveEffectivePalette(cfg, cfg.palette);

    if (save) {
      saveConfig(cfg, this.dataDir);
    }

    const js = buildInjectionScript({
      wpPath,
      config: cfg,
      effectivePalette,
      rawPalette: cfg.palette,
      bridge: this.bridgeInfo,
      library: listWallpapers(this.dataDir).map((i) => ({
        id: i.id,
        name: i.name,
        builtin: i.builtin,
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

  async setWallpaperFromPath(inputPath, { keepCustomAccent = false, monitorLabel = '', sourceTypeOverride = '' } = {}) {
    const resolved = resolveWallpaperInput(inputPath);
    const meta = {
      label: monitorLabel || resolved.label,
      sourceType: sourceTypeOverride || resolved.sourceType,
      originPath: resolved.originPath,
    };

    let stored;
    if (resolved.kind === 'buffer') {
      stored = storeWallpaperBytes(resolved.suggestedName, resolved.buffer, meta, this.dataDir);
    } else {
      stored = copyWallpaperIntoLibrary(resolved.sourcePath, resolved.suggestedName, meta, this.dataDir);
    }

    const extracted = await this._analyzeAndCachePalette(stored.id, stored.path);
    const cfg = this.getConfig();
    cfg.wallpaper = stored.id;
    cfg.wallpaperSource = {
      type: meta.sourceType,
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
    if (dataUrl) {
      const m = String(dataUrl).match(/^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i);
      if (!m) throw new Error('无效的图片 dataUrl 格式');
      const mime = m[1].toLowerCase();
      rawB64 = m[2];
      if (!inferredExt) {
        if (mime.includes('png')) inferredExt = '.png';
        else if (mime.includes('webp')) inferredExt = '.webp';
        else if (mime.includes('bmp')) inferredExt = '.bmp';
        else inferredExt = '.jpg';
      }
    }
    if (!rawB64) {
      throw new Error('上传图片内容为空');
    }
    const buf = Buffer.from(rawB64, 'base64');
    if (buf.length < 32) {
      throw new Error('上传图片数据无效或过小');
    }
    if (buf.length > 25 * 1024 * 1024) {
      throw new Error('单张图片不能超过 25 MB');
    }
    const targetName = filename && extname(filename) ? filename : `upload_${Date.now()}${inferredExt || '.png'}`;
    const stored = storeWallpaperBytes(
      targetName,
      buf,
      {
        label: basename(targetName),
        sourceType: 'upload',
        originPath: '',
      },
      this.dataDir
    );
    const extracted = await this._analyzeAndCachePalette(stored.id, stored.path);
    const cfg = this.getConfig();
    cfg.wallpaper = stored.id;
    cfg.wallpaperSource = {
      type: 'upload',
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
    const actualId = basename(wpPath);
    const libItems = listWallpapers(this.dataDir);
    const found = libItems.find((i) => i.id === actualId);
    const extracted = found?.palette?.accentRgb ? normalizePalette(found.palette, 'auto') : await this._analyzeAndCachePalette(actualId, wpPath);
    const cfg = this.getConfig();
    cfg.wallpaper = actualId;
    cfg.wallpaperSource = {
      type: found?.sourceType || (actualId === DEFAULT_WALLPAPER_ID ? 'builtin' : 'local'),
      label: found?.name || actualId,
      originPath: found?.originPath || '',
      monitor: '',
    };
    cfg.palette = extracted;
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
      cfg.palette = await this._analyzeAndCachePalette(cfg.wallpaper, wpPath);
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
      if (patch.dim === undefined) cfg.dim = p.dim;
      if (patch.brightness === undefined) cfg.brightness = p.brightness;
    }
    if (patch.alpha !== undefined) cfg.alpha = clampNumber(patch.alpha, 5, 95, cfg.alpha);
    if (patch.dim !== undefined) cfg.dim = clampNumber(patch.dim, 0, 60, cfg.dim);
    if (patch.brightness !== undefined) cfg.brightness = clampNumber(patch.brightness, 70, 140, cfg.brightness);
    if (typeof patch.adaptiveTint === 'boolean') cfg.adaptiveTint = patch.adaptiveTint;
    if (typeof patch.showHud === 'boolean') cfg.showHud = patch.showHud;
    if (typeof patch.hudCollapsed === 'boolean') cfg.hudCollapsed = patch.hudCollapsed;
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
