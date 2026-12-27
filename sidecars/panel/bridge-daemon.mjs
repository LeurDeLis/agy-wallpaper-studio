/**
 * @fileoverview Wallpaper Studio 独立后台守护进程 (`bridge-daemon.mjs`)。
 *
 * 由 `mcp-entry.mjs` 托管拉起（也支持独立命令行运行 `--standalone`），负责：
 * 1. 启动受保护的回环 HTTP 桥接服务 (`127.0.0.1`)，为客户端 HUD / MCP 入口 / Web 控制台提供统一 API；
 * 2. 启动时及周期性检查 Antigravity 桌面窗口，自动为尚未注入且未手动关闭的窗口注入壁纸主题与 HUD；
 * 3. 收到父进程 `SHUTDOWN_DISPOSE` 或退出信号时，干净卸载窗口浮层与样式并关闭服务。
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateAll } from './backend/cdp-client.mjs';
import { ensureDataDirs, readBridgeLease, resolveDataDir, writeBridgeLease } from './backend/config-store.mjs';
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

export async function startDaemon({ port = 0 } = {}) {
  const dataDir = resolveDataDir();
  ensureDataDirs(dataDir);
  const controller = new WallpaperController({ dataDir });
  const explicitPort = Number(process.env.AGY_WALLPAPER_PORT || port || 0);
  const noInject = String(process.env.AGY_WALLPAPER_NO_INJECT || '') === '1';

  // Yield bridge & injection whenever the official Sidecar (main.mjs) is live
  const isSidecarAlive = async () => {
    const existing = readBridgeLease(dataDir);
    if (!existing || existing.role !== 'sidecar' || existing.pid === process.pid || !existing.url) return false;
    if (!isPidAlive(existing.pid)) return false;
    try {
      const r = await fetch(`${existing.url}/healthz`, { signal: AbortSignal.timeout(1000) });
      return r.ok;
    } catch {
      return false;
    }
  };

  let bridge = null;
  let bridgeInfo = null;
  let owningBridge = false;
  let announcedYield = false;
  let shuttingDown = false;
  let sawDispose = false;
  let stdinBuf = '';
  let ticking = false;

  const startOwnBridge = async () => {
    if (owningBridge || shuttingDown) return;
    bridge = createBridgeServer(controller, {
      port: Number.isInteger(explicitPort) && explicitPort >= 1024 && explicitPort <= 65535 ? explicitPort : 0,
      host: '127.0.0.1',
    });
    bridgeInfo = await bridge.start();
    owningBridge = true;
    announcedYield = false;
    writeBridgeLease(
      {
        role: 'daemon',
        url: bridgeInfo.url,
        port: bridgeInfo.port,
        token: bridgeInfo.token,
        pid: process.pid,
      },
      dataDir
    );
    console.error(`[wallpaper-studio] Bridge listening at ${bridgeInfo.url}`);
  };

  const yieldToSidecar = async () => {
    if (owningBridge) {
      owningBridge = false;
      const srv = bridge;
      bridge = null;
      bridgeInfo = null;
      controller.setBridgeInfo(null);
      try {
        await srv?.stop?.();
      } catch {
        // ignore
      }
      console.error('[wallpaper-studio] Sidecar bridge became active; daemon yielded duplicate bridge.');
      announcedYield = true;
    } else if (!announcedYield) {
      console.error('[wallpaper-studio] Sidecar bridge already active; daemon standing by without duplicate bridge.');
      announcedYield = true;
    }
  };

  const tick = async () => {
    if (shuttingDown || ticking) return;
    ticking = true;
    try {
      if (await isSidecarAlive()) {
        await yieldToSidecar();
        return;
      }
      if (!owningBridge) {
        await startOwnBridge();
      } else if (bridgeInfo) {
        // Refresh daemon lease heartbeat only while Sidecar is absent
        writeBridgeLease(
          {
            role: 'daemon',
            url: bridgeInfo.url,
            port: bridgeInfo.port,
            token: bridgeInfo.token,
            pid: process.pid,
          },
          dataDir
        );
      }
      if (!noInject && owningBridge) {
        await controller.ensureInjected({ timeoutMs: 5000 });
      }
    } catch {
      // Desktop client might be closed or restarting
    } finally {
      ticking = false;
    }
  };

  await tick();
  const watchTimer = setInterval(() => void tick(), WATCH_INTERVAL_MS);
  watchTimer.unref?.();

  const shutdown = async ({ disposeWindows = false, exitCode = 0 } = {}) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(watchTimer);
    const force = setTimeout(() => process.exit(exitCode), 1600);
    force.unref?.();
    try {
      const sidecarLive = await isSidecarAlive();
      if (disposeWindows && !noInject && owningBridge && !sidecarLive) {
        const js = "typeof window.__agyWpCleanup === 'function' ? window.__agyWpCleanup(false) : 'not_injected'";
        await evaluateAll(js, { awaitPromise: false, timeoutMs: 2500 }).catch(() => {});
      }
      if (bridge) {
        await bridge.stop().catch(() => {});
        bridge = null;
      }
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

  return { get bridge() { return bridge; }, controller };
}

if (isDirectMain(import.meta.url)) {
  startDaemon().catch((err) => {
    console.error(`[wallpaper-studio] Daemon failed: ${err?.message || err}`);
    process.exit(1);
  });
}
