/**
 * @fileoverview Antigravity Wallpaper Studio 官方 Sidecar 面板服务入口 (`main.mjs`)。
 *
 * 由 Antigravity Sidecar 管理器依据 `sidecar.json` 启动（宿主自动注入 `sidecar_sdk`）：
 * 1. 通过 `SidecarApp` 绑定 `ANTIGRAVITY_SIDECAR_WEB_PORT`，在右侧边栏渲染 `Wallpaper Studio`；
 * 2. 提供同源 `/api/*` 路由（路径直设、读取桌面壁纸、单图上传持久化、自动吸色/自定义主色、方案预设与还原）；
 * 3. 同时在后台托管回环 `bridge-server.mjs` 并守护聊天窗口内的 HUD 注入。
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import { createBridgeServer } from './backend/bridge-server.mjs';
import { evaluateAll } from './backend/cdp-client.mjs';
import { ensureDataDirs, readJsonFile, resolveDataDir, STUDIO_HTML_PATH } from './backend/config-store.mjs';
import { WallpaperController } from './backend/controller.mjs';
import {
  checkForUpdate,
  inspectLocalGitState,
  performLocalUpdate,
  readCachedUpdateState,
  readLocalManifest,
} from './backend/updater.mjs';

const WATCH_INTERVAL_MS = 4500;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };
const PANEL_DIR = dirname(fileURLToPath(import.meta.url));

function computeBackendSignature() {
  const parts = [];
  const check = (p) => {
    try {
      const st = statSync(p);
      parts.push(`${p}:${Math.floor(st.mtimeMs)}:${st.size}`);
    } catch { /* ignore */ }
  };
  check(join(PANEL_DIR, 'main.mjs'));
  const backendDir = join(PANEL_DIR, 'backend');
  if (existsSync(backendDir)) {
    for (const fn of readdirSync(backendDir).sort()) {
      if (fn.endsWith('.mjs')) check(join(backendDir, fn));
    }
  }
  return parts.join('|');
}
const BOOT_SIGNATURE = computeBackendSignature();

const app = new SidecarApp();
const dataDir = resolveDataDir();
const { bridgeStatePath } = ensureDataDirs(dataDir);
const controller = new WallpaperController({ dataDir });
const sidecarToken = String(process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '');

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function getInjectedBootJson() {
  return JSON.stringify({
    mode: 'sidecar',
    url: '',
    token: sidecarToken,
  });
}

// ---------------------------------------------------------------------------
// 静态页面路由
// ---------------------------------------------------------------------------

app.page('/', async () => {
  if (!existsSync(STUDIO_HTML_PATH)) {
    return new Response('studio.html not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
  }
  const pal = controller.getEffectivePalette();
  const bootAccent = /^#[0-9a-f]{6}$/i.test(String(pal?.accentHex || '')) ? pal.accentHex : '#f5af62';
  const rawHtml = readFileSync(STUDIO_HTML_PATH, 'utf8');
  const html = rawHtml
    .replace('__BRIDGE_BOOT_JSON__', getInjectedBootJson())
    .replace('</head>', `<style id="wp-boot-accent">:root{--wp-accent:${bootAccent};}</style>\n<script src="/preload.js"></script>\n</head>`);
  return new Response(html, {
    contentType: 'text/html; charset=utf-8',
    headers: NO_STORE_HEADERS,
  });
});

// ---------------------------------------------------------------------------
// 同源 API 路由（与 studio.html / bridge-server.mjs 契约一致）
// ---------------------------------------------------------------------------

app.api('/api/wallpaper', async (data) => {
  const id = String(data?.id || '').trim();
  if (!id) return new Response('Missing id', { status: 400, contentType: 'text/plain; charset=utf-8' });
  try {
    const preferPoster = String(data?.poster || '') === '1';
    const file = controller.getWallpaperFile(id, { preferPoster });
    return new Response(file.buffer, {
      status: 200,
      contentType: file.mime,
      headers: { 'Cache-Control': 'no-cache' },
    });
  } catch (err) {
    return new Response(String(err?.message || err), { status: 404, contentType: 'text/plain; charset=utf-8' });
  }
}, 'GET');

app.api('/api/scan-workshop', async (data) => {
  const items = controller.scanWorkshop(String(data?.path || '').trim());
  return { ok: true, items };
}, 'POST');

app.api('/api/state', async () => controller.getStateSummary(), 'GET');

app.api('/api/desktop-wallpapers', async () => {
  const info = await controller.detectDesktop();
  return { ok: true, ...info };
}, 'GET');

app.api('/api/set-path', async (data) => {
  const result = await controller.setWallpaperFromPath(data?.path, {
    keepCustomAccent: Boolean(data?.keepCustomAccent),
  });
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/use-desktop', async (data) => {
  const result = await controller.useDesktopWallpaper({ monitor: data?.monitor || '' });
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/upload', async (data) => {
  const result = await controller.uploadWallpaperImage({
    filename: data?.filename || 'upload.png',
    dataUrl: data?.dataUrl || '',
    base64: data?.base64 || '',
    keepCustomAccent: Boolean(data?.keepCustomAccent),
  });
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/select', async (data) => {
  const result = await controller.selectLibraryWallpaper(data?.id);
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/delete', async (data) => {
  const result = await controller.removeLibraryWallpaper(data?.id);
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/accent', async (data) => {
  const result = await controller.setAccentColor(data?.color, { mode: data?.mode || '' });
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/update', async (data) => {
  const push = data?.push !== false;
  const result = await controller.updateSettings(data || {}, { push });
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/palette', async (data) => controller.saveClientExtractedPalette(data || {}), 'POST');

app.api('/api/apply', async () => {
  const result = await controller.applyToAllWindows(null, { save: true });
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/restore', async () => {
  const result = await controller.restoreAllWindows();
  return { ...result, state: controller.getStateSummary() };
}, 'POST');

app.api('/api/update/status', async () => {
  const manifest = readLocalManifest();
  const gitState = await inspectLocalGitState();
  const cached = readCachedUpdateState(dataDir);
  const cfg = controller.getConfig();
  return {
    ok: true,
    localVersion: manifest.version,
    repo: manifest.repo.slug,
    repoUrl: manifest.repo.httpsUrl,
    isGitRepo: gitState.isGitRepo,
    branch: gitState.branch || 'master',
    localCommit: gitState.commit,
    isDirty: gitState.dirty,
    dirtyCount: gitState.dirtyCount,
    proxyUrl: cfg.updateProxyUrl || '',
    lastCheck: cached,
  };
}, 'GET');

app.api('/api/update/check', async (data) => {
  const cfg = controller.getConfig();
  const proxyUrl = data?.proxyUrl !== undefined ? String(data.proxyUrl).trim() : (cfg.updateProxyUrl || '');
  if (data?.proxyUrl !== undefined) {
    await controller.updateSettings({ updateProxyUrl: proxyUrl }, { push: false });
  }
  return await checkForUpdate({
    dataDir,
    repoUrl: data?.repo || '',
    proxyUrl,
    branch: data?.branch || '',
  });
}, 'POST');

app.api('/api/update/apply', async (data) => {
  const cfg = controller.getConfig();
  const proxyUrl = data?.proxyUrl !== undefined ? String(data.proxyUrl).trim() : (cfg.updateProxyUrl || '');
  if (data?.proxyUrl !== undefined) {
    await controller.updateSettings({ updateProxyUrl: proxyUrl }, { push: false });
  }
  const res = await performLocalUpdate({
    dataDir,
    repoUrl: data?.repo || '',
    proxyUrl,
    branch: data?.branch || '',
  });
  if (res.updated) {
    await controller.applyToAllWindows(null, { save: false }).catch(() => {});
    // Exit cleanly after sending HTTP response so sidecar supervisor respawns with updated code
    setTimeout(() => void shutdown(), 450).unref?.();
  }
  return res;
}, 'POST');

// ---------------------------------------------------------------------------
// 启动专属回环桥接服务 + Sidecar HTTP 服务 + 后台保活注入
// ---------------------------------------------------------------------------

let bridge = null;
let watchTimer = null;
let ticking = false;
let stopping = false;

function writeBridgeState(info) {
  try {
    writeFileSync(
      bridgeStatePath,
      JSON.stringify({
        role: 'sidecar',
        url: info.url,
        port: info.port,
        token: info.token,
        pid: process.pid,
        updatedAt: Date.now(),
      }, null, 2),
      'utf8'
    );
  } catch {
    // ignore
  }
}

async function ensureInjected() {
  if (stopping || ticking) return;
  ticking = true;
  try {
    const cfg = controller.getConfig();
    if (!cfg.enabled) return;
    const probeJs = "(() => { const r = document.getElementById('agy-wp-root'); const img = r && r.querySelector('.agy-wp-img'); const vid = r && r.querySelector('.agy-wp-video'); return { injected: !!r, disabled: localStorage.getItem('agy_wp_disabled_manually') === '1', imgBg: img ? img.style.backgroundImage : '', vidSrc: vid ? (vid.getAttribute('src') || '') : '' }; })()";
    const { results } = await evaluateAll(probeJs, { awaitPromise: false, timeoutMs: 4500 });
    const myUrl = controller.bridgeInfo?.url || '';
    const needsInject = results.some((r) => {
      if (!r.ok || !r.value || r.value.disabled) return false;
      if (!r.value.injected) return true;
      // Self-heal if injected media URL points to a stale/previous bridge port
      if (myUrl) {
        const src = String(r.value.vidSrc || r.value.imgBg || '');
        if (/http:\/\/127\.0\.0\.1:\d+\/api\//.test(src) && !src.includes(myUrl)) return true;
      }
      return false;
    });
    if (needsInject) {
      await controller.applyToAllWindows(cfg, { save: false });
    }
  } catch {
    // Desktop window may not be ready yet
  } finally {
    ticking = false;
  }
}

async function startCompanionBridge() {
  // Sidecar ALWAYS owns its own loopback media/bridge server (never borrow a dying previous sidecar's port!)
  bridge = createBridgeServer(controller, { port: 0, host: '127.0.0.1' });
  const info = await bridge.start();
  writeBridgeState(info);
  console.error(`[wallpaper-studio] Companion bridge listening at ${info.url}`);
  watchTimer = setInterval(() => {
    writeBridgeState(info);
    void ensureInjected();
    if (BOOT_SIGNATURE && computeBackendSignature() !== BOOT_SIGNATURE) {
      console.error('[wallpaper-studio] Detected backend code change on disk; exiting for clean sidecar restart.');
      void shutdown();
    }
  }, WATCH_INTERVAL_MS);
  watchTimer.unref?.();
}

await startCompanionBridge();
await app.run();
void ensureInjected();

async function shutdown() {
  if (stopping) return;
  stopping = true;
  if (watchTimer) clearInterval(watchTimer);
  try {
    await bridge?.stop?.();
  } catch {
    // ignore
  }
  try {
    await app.close();
  } catch {
    // ignore
  }
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
