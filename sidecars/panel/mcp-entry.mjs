/**
 * @fileoverview Wallpaper Studio MCP Stdio 宿主入口 (`mcp-entry.mjs`)。
 *
 * 参考 antigravity-usage-monitor 的插件托管模式：
 * 1. Antigravity 启动或启用插件时自动拉起本进程，本进程托管启动 `bridge-daemon.mjs`；
 * 2. 提供简洁实用的 MCP 工具集与 MCP App 面板资源 (`ui://wallpaper-studio/studio.html`)；
 * 3. 用户关闭插件或退出客户端时，`stdin` 关闭，立即通知守护进程卸载窗口浮层并平滑退出。
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureDataDirs, readJsonFile, resolveDataDir, STUDIO_HTML_PATH } from './backend/config-store.mjs';
import { WallpaperController } from './backend/controller.mjs';
import { checkForUpdate, performLocalUpdate } from './backend/updater.mjs';

const PANEL_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_MANIFEST_PATH = join(dirname(dirname(PANEL_DIR)), 'plugin.json');
const DAEMON_PATH = join(PANEL_DIR, 'bridge-daemon.mjs');
const STUDIO_RESOURCE_URI = 'ui://wallpaper-studio/studio.html';

const SUPPORTED_MCP_VERSIONS = new Set([
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);

function readPluginVersion() {
  try {
    const parsed = JSON.parse(readFileSync(PLUGIN_MANIFEST_PATH, 'utf8'));
    if (typeof parsed?.version === 'string' && parsed.version.trim()) return parsed.version.trim();
  } catch {
    // ignore
  }
  return '1.0.0';
}

export function getToolsList() {
  return [
    {
      name: 'wallpaper_get_state',
      description: 'Get current Wallpaper Studio config, active wallpaper, extracted/custom theme color, presets, and detected desktop wallpapers.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'wallpaper_set_path',
      description: 'Set Antigravity chat wallpaper from a local image path, Wallpaper Engine folder, or scene.pkg file, and automatically extract its theme accent color.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Local image file path, Wallpaper Engine workshop folder, or scene.pkg path.' },
          keepCustomAccent: { type: 'boolean', description: 'Keep existing custom theme color instead of switching back to auto extraction.' },
        },
        required: ['path'],
      },
    },
    {
      name: 'wallpaper_use_desktop',
      description: 'Detect and apply the active desktop wallpaper (supports running Wallpaper Engine multi-monitor wallpapers and Windows/macOS/Linux system wallpaper).',
      inputSchema: {
        type: 'object',
        properties: {
          monitor: { type: 'string', description: 'Optional monitor name such as Monitor0, Monitor1, or System.' },
        },
      },
    },
    {
      name: 'wallpaper_set_accent',
      description: 'Set a custom theme accent color (#RRGGBB or "r, g, b") or pass "auto" to restore automatic color extraction from the current wallpaper.',
      inputSchema: {
        type: 'object',
        properties: {
          color: { type: 'string', description: 'Hex color like "#7cc4fa", RGB string like "124, 196, 250", or "auto".' },
        },
        required: ['color'],
      },
    },
    {
      name: 'wallpaper_apply_or_restore',
      description: 'Apply/refresh the wallpaper theme (optionally changing preset/alpha/dim/brightness) or restore the native Antigravity UI.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['apply', 'restore'], description: 'Defaults to "apply".' },
          preset: { type: 'string', enum: ['v1', 'v2', 'v3'] },
          alpha: { type: 'number', description: 'Bubble opacity percentage (5-95).' },
          wallpaperBlur: { type: 'number', description: 'Background wallpaper Gaussian blur radius in pixels (0-24).' },
          dim: { type: 'number', description: 'Background dim overlay percentage (0-60).' },
          readabilityCard: { type: 'boolean', description: 'Scheme 1: enable frosted glass readability card on AI replies and high-contrast pills on inline code/file links.' },
          adaptiveHighlightMask: { type: 'boolean', description: 'Scheme 3: enable 20x12 local adaptive luminance mask that darkens only bright wallpaper areas.' },
          brightness: { type: 'number', description: 'Legacy wallpaper brightness percentage (70-140).' },
          motionEnabled: { type: 'boolean', description: 'Enable or pause video wallpaper and ambient motion.' },
          videoPaused: { type: 'boolean', description: 'Pause or resume video wallpaper playback.' },
          videoPlaybackRate: { type: 'number', description: 'Video playback speed (0.25-2.0).' },
          pauseOnBlur: { type: 'boolean', description: 'Automatically pause video/ambient motion when window loses focus.' },
          motionEcoBlur: { type: 'boolean', description: 'Reduce backdrop blur radius while motion is active to save GPU.' },
          ambientEffect: { type: 'string', enum: ['none', 'breathe', 'particles', 'petals', 'aurora'], description: 'Theme-linked Canvas ambient motion effect for static/Scene wallpapers.' },
          ambientIntensity: { type: 'number', description: 'Ambient effect intensity (15-100).' },
          ambientFps: { type: 'number', enum: [24, 30, 60], description: 'Ambient effect FPS cap.' },
        },
      },
    },
    {
      name: 'wallpaper_check_update',
      description: 'Check GitHub for a newer version of Wallpaper Studio, or optionally perform a local update (action: "check" | "apply").',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['check', 'apply'], description: 'Defaults to "check".' },
          proxyUrl: { type: 'string', description: 'Optional HTTP proxy URL such as http://127.0.0.1:7897.' },
        },
      },
    },
    {
      name: 'wallpaper_open_studio',
      title: 'Wallpaper Studio Status',
      description: 'Return current Wallpaper Studio status and local panel link. (The sidecar panel itself is registered via sidecar.json so the "+" menu shows only one entry.)',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'wallpaper_upload_image',
      description: 'App-only tool: upload a single image as base64/dataUrl into the plugin wallpaper library and apply it.',
      inputSchema: {
        type: 'object',
        properties: {
          filename: { type: 'string' },
          dataUrl: { type: 'string' },
          base64: { type: 'string' },
          keepCustomAccent: { type: 'boolean' },
        },
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'wallpaper_delete_image',
      description: 'App-only tool: delete a non-default wallpaper from the plugin library.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
  ];
}

async function callDaemonOrFallback(dataDir, path, method, body, fallbackFn) {
  const { bridgeStatePath } = ensureDataDirs(dataDir);
  const st = readJsonFile(bridgeStatePath, null);
  if (st?.url && st?.token) {
    try {
      const resp = await fetch(`${st.url}${path}`, {
        method,
        headers: {
          'X-Agy-Wallpaper-Token': st.token,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      if (resp.ok) {
        const parsed = await resp.json();
        return parsed;
      }
    } catch {
      // Fallback to direct controller when daemon bridge is still starting
    }
  }
  return await fallbackFn();
}

function writeMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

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

function spawnDaemon() {
  if (!existsSync(DAEMON_PATH)) return null;
  const child = spawn(process.execPath, [DAEMON_PATH], {
    stdio: ['pipe', 'ignore', 'inherit'],
    env: { ...process.env },
    windowsHide: true,
  });
  child.on('error', (err) => {
    console.error(`[wallpaper-studio] Failed to spawn daemon: ${err.message}`);
  });
  return child;
}

async function startServer() {
  const dataDir = resolveDataDir();
  const controller = new WallpaperController({ dataDir });
  const version = readPluginVersion();
  const isProbe = String(process.env.AGY_WALLPAPER_NO_DAEMON || '') === '1';
  const daemon = isProbe ? null : spawnDaemon();

  const stopDaemon = (dispose = true) => {
    if (!daemon || daemon.killed || daemon.exitCode !== null) return;
    try {
      daemon.stdin.write(dispose ? 'SHUTDOWN_DISPOSE\n' : 'SHUTDOWN_KEEP\n');
      daemon.stdin.end();
    } catch {
      try { daemon.kill(); } catch { /* ignore */ }
    }
  };

  const handleToolCall = async (name, args = {}) => {
    if (name === 'wallpaper_get_state' || name === 'wallpaper_open_studio') {
      const state = await callDaemonOrFallback(dataDir, '/api/state', 'GET', null, async () => controller.getStateSummary());
      const desktop = await controller.detectDesktop().catch(() => ({ primary: null, candidates: [] }));
      const structured = { ...state, desktop };
      const cfg = structured.config || {};
      const pal = structured.effectivePalette || {};
      const summary = [
        `壁纸: ${cfg.wallpaperSource?.label || cfg.wallpaper}`,
        `预设: ${String(cfg.preset || 'v2').toUpperCase()}（浓度 ${cfg.alpha}% / 亮度 ${cfg.brightness}% / 压暗 ${cfg.dim}%）`,
        `主体颜色: ${cfg.accentMode === 'custom' ? '自定义' : '自动吸色'} ${pal.accentHex || ''}`,
        structured.bridge?.url ? `本地面板: ${structured.bridge.url}` : '',
      ].filter(Boolean).join('\n');
      return { content: [{ type: 'text', text: summary }], structuredContent: structured };
    }

    if (name === 'wallpaper_set_path') {
      const res = await callDaemonOrFallback(
        dataDir,
        '/api/set-path',
        'POST',
        { path: args.path, keepCustomAccent: Boolean(args.keepCustomAccent) },
        async () => ({ ...(await controller.setWallpaperFromPath(args.path, { keepCustomAccent: Boolean(args.keepCustomAccent) })), state: controller.getStateSummary() })
      );
      const st = res.state || controller.getStateSummary();
      return {
        content: [{ type: 'text', text: `已设置壁纸: ${st.config?.wallpaperSource?.label || st.config?.wallpaper}（主体色 ${st.effectivePalette?.accentHex || ''}）` }],
        structuredContent: st,
      };
    }

    if (name === 'wallpaper_use_desktop') {
      const res = await callDaemonOrFallback(
        dataDir,
        '/api/use-desktop',
        'POST',
        { monitor: args.monitor || '' },
        async () => ({ ...(await controller.useDesktopWallpaper({ monitor: args.monitor || '' })), state: controller.getStateSummary() })
      );
      const st = res.state || controller.getStateSummary();
      return {
        content: [{ type: 'text', text: `已读取并应用桌面壁纸: ${res.chosenDesktop?.label || st.config?.wallpaper}（主体色 ${st.effectivePalette?.accentHex || ''}）` }],
        structuredContent: { ...st, desktop: res.desktop, chosenDesktop: res.chosenDesktop },
      };
    }

    if (name === 'wallpaper_set_accent') {
      const color = String(args.color || '').trim();
      const res = await callDaemonOrFallback(
        dataDir,
        '/api/accent',
        'POST',
        { color, mode: color.toLowerCase() === 'auto' ? 'auto' : 'custom' },
        async () => ({ ...(await controller.setAccentColor(color)), state: controller.getStateSummary() })
      );
      const st = res.state || controller.getStateSummary();
      return {
        content: [{ type: 'text', text: `主体颜色已更新为: ${st.config?.accentMode === 'custom' ? '自定义' : '自动吸色'} ${st.effectivePalette?.accentHex || ''}` }],
        structuredContent: st,
      };
    }

    if (name === 'wallpaper_apply_or_restore') {
      if (args.action === 'restore') {
        const res = await callDaemonOrFallback(dataDir, '/api/restore', 'POST', {}, async () => ({ ...(await controller.restoreAllWindows()), state: controller.getStateSummary() }));
        return {
          content: [{ type: 'text', text: '已还原 Antigravity 原生界面' }],
          structuredContent: res.state || controller.getStateSummary(),
        };
      }
      const patch = {};
      if (args.preset) patch.preset = args.preset;
      if (args.alpha !== undefined) patch.alpha = args.alpha;
      if (args.wallpaperBlur !== undefined) patch.wallpaperBlur = args.wallpaperBlur;
      if (args.readabilityCard !== undefined) patch.readabilityCard = Boolean(args.readabilityCard);
      if (args.adaptiveHighlightMask !== undefined) patch.adaptiveHighlightMask = Boolean(args.adaptiveHighlightMask);
      if (args.brightness !== undefined) patch.brightness = args.brightness;
      if (args.dim !== undefined) patch.dim = args.dim;
      if (args.motionEnabled !== undefined) patch.motionEnabled = Boolean(args.motionEnabled);
      if (args.videoPaused !== undefined) patch.videoPaused = Boolean(args.videoPaused);
      if (args.videoPlaybackRate !== undefined) patch.videoPlaybackRate = Number(args.videoPlaybackRate);
      if (args.pauseOnBlur !== undefined) patch.pauseOnBlur = Boolean(args.pauseOnBlur);
      if (args.motionEcoBlur !== undefined) patch.motionEcoBlur = Boolean(args.motionEcoBlur);
      if (args.ambientEffect !== undefined) patch.ambientEffect = String(args.ambientEffect);
      if (args.ambientIntensity !== undefined) patch.ambientIntensity = Number(args.ambientIntensity);
      if (args.ambientFps !== undefined) patch.ambientFps = Number(args.ambientFps);
      const hasPatch = Object.keys(patch).length > 0;
      const res = await callDaemonOrFallback(
        dataDir,
        hasPatch ? '/api/update' : '/api/apply',
        'POST',
        hasPatch ? { ...patch, push: true } : {},
        async () => ({ ...(hasPatch ? await controller.updateSettings(patch, { push: true }) : await controller.applyToAllWindows()), state: controller.getStateSummary() })
      );
      const st = res.state || controller.getStateSummary();
      return {
        content: [{ type: 'text', text: `已应用壁纸主题（${String(st.config?.preset || 'v2').toUpperCase()}，浓度 ${st.config?.alpha}%）` }],
        structuredContent: st,
      };
    }

    if (name === 'wallpaper_check_update') {
      const action = String(args.action || 'check').toLowerCase();
      const proxyUrl = args.proxyUrl !== undefined ? String(args.proxyUrl).trim() : (controller.getConfig().updateProxyUrl || '');
      if (action === 'apply') {
        const res = await performLocalUpdate({ dataDir, proxyUrl });
        if (res.updated) {
          await controller.applyToAllWindows(null, { save: false }).catch(() => {});
        }
        return {
          content: [{ type: 'text', text: res.message || (res.updated ? `已更新至 v${res.newVersion}` : '当前已是最新版本') }],
          structuredContent: res,
        };
      }
      const res = await checkForUpdate({ dataDir, proxyUrl });
      const msg = res.updateAvailable
        ? `发现新版本：本地 v${res.localVersion}${res.localCommit ? ` (${res.localCommit})` : ''} -> GitHub v${res.remoteVersion}${res.remoteCommit ? ` (${res.remoteCommit})` : ''}${res.remoteCommitMsg ? ` · ${res.remoteCommitMsg}` : ''}`
        : `当前已是最新版本：v${res.localVersion}${res.localCommit ? ` (${res.localCommit})` : ''}（仓库 ${res.repo}）`;
      return { content: [{ type: 'text', text: msg }], structuredContent: res };
    }

    if (name === 'wallpaper_upload_image') {
      const res = await callDaemonOrFallback(
        dataDir,
        '/api/upload',
        'POST',
        args,
        async () => ({ ...(await controller.uploadWallpaperImage(args)), state: controller.getStateSummary() })
      );
      const st = res.state || controller.getStateSummary();
      return {
        content: [{ type: 'text', text: `已上传并应用壁纸: ${st.config?.wallpaper}` }],
        structuredContent: st,
      };
    }

    if (name === 'wallpaper_delete_image') {
      const res = await callDaemonOrFallback(
        dataDir,
        '/api/delete',
        'POST',
        { id: args.id },
        async () => ({ ...(await controller.removeLibraryWallpaper(args.id)), state: controller.getStateSummary() })
      );
      return {
        content: [{ type: 'text', text: res.ok ? `已删除壁纸: ${args.id}` : (res.error || '删除失败') }],
        structuredContent: res.state || controller.getStateSummary(),
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  };

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    if (!hasId) return;

    const { id, method, params = {} } = msg;
    try {
      if (method === 'initialize') {
        const reqVer = String(params?.protocolVersion || '').trim();
        const protocolVersion = SUPPORTED_MCP_VERSIONS.has(reqVer) ? reqVer : '2025-03-26';
        return writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: 'wallpaper-studio-host', version },
          },
        });
      }
      if (method === 'ping') return writeMessage({ jsonrpc: '2.0', id, result: {} });
      if (method === 'tools/list') return writeMessage({ jsonrpc: '2.0', id, result: { tools: getToolsList() } });
      if (method === 'resources/list') {
        return writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: STUDIO_RESOURCE_URI,
                name: 'Wallpaper Studio',
                description: 'Interactive control panel for Antigravity Wallpaper Studio.',
                mimeType: 'text/html;profile=mcp-app',
              },
            ],
          },
        });
      }
      if (method === 'resources/templates/list') {
        return writeMessage({ jsonrpc: '2.0', id, result: { resourceTemplates: [] } });
      }
      if (method === 'resources/read') {
        if (params?.uri !== STUDIO_RESOURCE_URI) {
          return writeMessage({ jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${params?.uri}` } });
        }
        const html = readFileSync(STUDIO_HTML_PATH, 'utf8').replace('__BRIDGE_BOOT_JSON__', 'null');
        return writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri: STUDIO_RESOURCE_URI, mimeType: 'text/html;profile=mcp-app', text: html }],
          },
        });
      }
      if (method === 'tools/call') {
        const out = await handleToolCall(String(params?.name || ''), params?.arguments || {});
        return writeMessage({ jsonrpc: '2.0', id, result: out });
      }
      return writeMessage({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    } catch (err) {
      if (method === 'tools/call') {
        return writeMessage({
          jsonrpc: '2.0',
          id,
          result: { isError: true, content: [{ type: 'text', text: String(err?.message || err) }] },
        });
      }
      return writeMessage({ jsonrpc: '2.0', id, error: { code: -32000, message: String(err?.message || err) } });
    }
  });

  let exiting = false;
  const cleanExit = () => {
    if (exiting) return;
    exiting = true;
    stopDaemon(true);
    setTimeout(() => process.exit(0), 300).unref?.();
  };
  rl.on('close', cleanExit);
  process.stdin.on('end', cleanExit);
  process.stdin.on('close', cleanExit);
  process.on('SIGTERM', cleanExit);
  process.on('SIGINT', cleanExit);
}

if (isDirectMain(import.meta.url)) {
  startServer().catch((err) => {
    console.error(`[wallpaper-studio] MCP entry failed: ${err?.message || err}`);
    process.exit(1);
  });
}
