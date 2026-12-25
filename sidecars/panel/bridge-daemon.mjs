/**
 * @fileoverview Wallpaper Studio 独立后台守护进程 (`bridge-daemon.mjs`)。
 *
 * 由 `mcp-entry.mjs` 托管拉起（也支持独立命令行运行 `--standalone`），负责：
 * 1. 启动受保护的回环 HTTP 桥接服务 (`127.0.0.1`)，为客户端 HUD / MCP 入口 / Web 控制台提供统一 API；
 * 2. 启动时及周期性检查 Antigravity 桌面窗口，自动为尚未注入且未手动关闭的窗口注入壁纸主题与 HUD；
 * 3. 收到父进程 `SHUTDOWN_DISPOSE` 或退出信号时，干净卸载窗口浮层与样式并关闭服务。
 */

import { realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateAll } from './backend/cdp-client.mjs';
import { ensureDataDirs, readJsonFile, resolveDataDir } from './backend/config-store.mjs';
import { WallpaperController } from './backend/controller.mjs';
import { createBridgeServer } from './backend/bridge-server.mjs';

const WATCH_INTERVAL_MS = 4500;

function isDirectMain(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    const argvReal = realpathSync(process.argv[1]);
    const selfReal = realpathSync(fileURLToPath(metaUrl));
    return process.platform === 'win32'
      ? argvReal.toLowerCase() === selfReal.toLowerCase()
      : argvReal === selfReal;
  } catch {
    try {
      return pathToFileURL(process.argv[1]).href === metaUrl;
    } catch {
      return false;
    }
  }
}

export async function startDaemon({ port = 0 } = {}) {
  const dataDir = resolveDataDir();
  const { bridgeStatePath } = ensureDataDirs(dataDir);
  const controller = new WallpaperController({ dataDir });
  const explicitPort = Number(process.env.AGY_WALLPAPER_PORT || port || 0);
  const noInject = String(process.env.AGY_WALLPAPER_NO_INJECT || '') === '1';

  // If official Sidecar (main.mjs) is already live, yield injection to avoid duplicate daemons
  const isSidecarAlive = async () => {
    const existing = readJsonFile(bridgeStatePath, null);
    if (!existing || existing.role !== 'sidecar' || existing.pid === process.pid || !existing.url) return false;
    try {
      process.kill(Number(existing.pid), 0);
      const r = await fetch(`${existing.url}/healthz`, { signal: AbortSignal.timeout(1000) });
      return r.ok;
    } catch {
      return false;
    }
  };
  if (await isSidecarAlive()) {
    console.error('[wallpaper-studio] Sidecar bridge already active; daemon standing by without duplicate bridge.');
    process.stdin.resume();
    return new Promise((resolve) => {
      const done = () => { resolve(null); process.exit(0); };
      process.stdin.once('end', done);
      process.stdin.once('close', done);
      process.once('SIGTERM', done);
      process.once('SIGINT', done);
    });
  }

  const bridge = createBridgeServer(controller, {
    port: Number.isInteger(explicitPort) && explicitPort >= 1024 && explicitPort <= 65535 ? explicitPort : 0,
    host: '127.0.0.1',
  });

  const info = await bridge.start();
  try {
    writeFileSync(
      bridgeStatePath,
      JSON.stringify({ url: info.url, port: info.port, token: info.token, pid: process.pid, updatedAt: Date.now() }, null, 2),
      'utf8'
    );
  } catch {
    // ignore state write error
  }
  console.error(`[wallpaper-studio] Bridge listening at ${info.url}`);

  let shuttingDown = false;
  let sawDispose = false;
  let stdinBuf = '';
  let ticking = false;

  // Initial injection if enabled (non-fatal if desktop isn't ready yet)
  const ensureInjected = async () => {
    if (noInject || shuttingDown || ticking) return;
    ticking = true;
    try {
      const cfg = controller.getConfig();
      if (!cfg.enabled) return;
      const probeJs = "(() => ({ injected: !!document.getElementById('agy-wp-root'), hasHud: !!document.getElementById('agy-wp-hud'), disabled: localStorage.getItem('agy_wp_disabled_manually') === '1' }))()";
      const { results } = await evaluateAll(probeJs, { awaitPromise: false, timeoutMs: 5000 });
      const needsInject = results.some((r) => r.ok && r.value && !r.value.injected && !r.value.disabled);
      if (needsInject) {
        await controller.applyToAllWindows(cfg, { save: false });
      }
    } catch {
      // Desktop client might be closed or restarting
    } finally {
      ticking = false;
    }
  };

  void ensureInjected();
  const watchTimer = setInterval(() => void ensureInjected(), WATCH_INTERVAL_MS);
  watchTimer.unref?.();

  const shutdown = async ({ disposeWindows = false, exitCode = 0 } = {}) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(watchTimer);
    const force = setTimeout(() => process.exit(exitCode), 1600);
    force.unref?.();
    try {
      if (disposeWindows && !noInject) {
        const js = "typeof window.__agyWpCleanup === 'function' ? window.__agyWpCleanup(false) : 'not_injected'";
        await evaluateAll(js, { awaitPromise: false, timeoutMs: 2500 }).catch(() => {});
      }
      await bridge.stop().catch(() => {});
    } finally {
      clearTimeout(force);
      process.exit(exitCode);
    }
  };

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    stdinBuf += String(chunk || '');
    if (stdinBuf.includes('SHUTDOWN_DISPOSE')) {
      sawDispose = true;
      void shutdown({ disposeWindows: true, exitCode: 0 });
    } else if (stdinBuf.includes('SHUTDOWN_KEEP')) {
      void shutdown({ disposeWindows: false, exitCode: 0 });
    } else if (stdinBuf.length > 4096) {
      stdinBuf = stdinBuf.slice(-1024);
    }
  });
  process.stdin.on('end', () => void shutdown({ disposeWindows: sawDispose, exitCode: 0 }));
  process.stdin.on('close', () => void shutdown({ disposeWindows: sawDispose, exitCode: 0 }));
  process.on('SIGTERM', () => void shutdown({ disposeWindows: true, exitCode: 0 }));
  process.on('SIGINT', () => void shutdown({ disposeWindows: true, exitCode: 0 }));
  process.stdin.resume();

  return { bridge, controller };
}

if (isDirectMain(import.meta.url)) {
  startDaemon().catch((err) => {
    console.error(`[wallpaper-studio] Daemon failed: ${err?.message || err}`);
    process.exit(1);
  });
}
