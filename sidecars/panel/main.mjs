/**
 * @fileoverview Antigravity Wallpaper Studio 官方 Sidecar 面板服务入口 (`main.mjs`)。
 *
 * 由 Antigravity Sidecar 管理器依据 `sidecar.json` 启动（宿主自动注入 `sidecar_sdk`）：
 * 1. 通过 `SidecarApp` 绑定 `ANTIGRAVITY_SIDECAR_WEB_PORT`，在右侧边栏渲染 `Wallpaper Studio`；
 * 2. 提供同源 `/api/*` 路由（路径直设、读取桌面壁纸、单图上传持久化、自动吸色/自定义主色、方案预设与还原）；
 * 3. 同时在后台托管回环 `bridge-server.mjs` 并守护聊天窗口内的 HUD 注入。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Response, SidecarApp } from 'sidecar_sdk';
import { createBridgeServer } from './backend/bridge-server.mjs';
import { evaluateAll } from './backend/cdp-client.mjs';
import { ensureDataDirs, readJsonFile, resolveDataDir, STUDIO_HTML_PATH } from './backend/config-store.mjs';
import { WallpaperController } from './backend/controller.mjs';

const WATCH_INTERVAL_MS = 4500;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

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
  const rawHtml = readFileSync(STUDIO_HTML_PATH, 'utf8');
  const html = rawHtml
    .replace('__BRIDGE_BOOT_JSON__', getInjectedBootJson())
    .replace('</head>', '<script src="/preload.js"></script>\n</head>');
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
    const file = controller.getWallpaperFile(id);
    return new Response(file.buffer, {
      status: 200,
      contentType: file.mime,
      headers: { 'Cache-Control': 'no-cache' },
    });
  } catch (err) {
    return new Response(String(err?.message || err), { status: 404, contentType: 'text/plain; charset=utf-8' });
  }
}, 'GET');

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

// ---------------------------------------------------------------------------
// 启动 Sidecar HTTP 服务 + 后台 HUD 桥接与保活注入
// ---------------------------------------------------------------------------

await app.run();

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
    const probeJs = "(() => ({ injected: !!document.getElementById('agy-wp-root'), disabled: localStorage.getItem('agy_wp_disabled_manually') === '1' }))()";
    const { results } = await evaluateAll(probeJs, { awaitPromise: false, timeoutMs: 4500 });
    const needsInject = results.some((r) => r.ok && r.value && !r.value.injected && !r.value.disabled);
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
  const existing = readJsonFile(bridgeStatePath, null);
  if (existing && existing.pid !== process.pid && isPidAlive(existing.pid) && existing.url && existing.token) {
    // Verify existing bridge is still alive before reusing
    try {
      const resp = await fetch(`${existing.url}/healthz`, { signal: AbortSignal.timeout(1200) });
      if (resp.ok) {
        controller.setBridgeInfo({ url: existing.url, port: existing.port, token: existing.token });
        return;
      }
    } catch {
      // Stale bridge, start our own
    }
  }
  bridge = createBridgeServer(controller, { port: 0, host: '127.0.0.1' });
  const info = await bridge.start();
  writeBridgeState(info);
  console.error(`[wallpaper-studio] Companion bridge listening at ${info.url}`);
  void ensureInjected();
  watchTimer = setInterval(() => {
    writeBridgeState(info);
    void ensureInjected();
  }, WATCH_INTERVAL_MS);
  watchTimer.unref?.();
}

void startCompanionBridge().catch((err) => {
  console.error(`[wallpaper-studio] Companion bridge skipped: ${err?.message || err}`);
});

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
