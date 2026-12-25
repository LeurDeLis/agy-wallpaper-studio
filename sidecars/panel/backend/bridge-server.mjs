/**
 * @fileoverview 受保护回环 HTTP 桥接与本地控制面板服务 (`bridge-server.mjs`)。
 *
 * 参考 antigravity-usage-monitor 的安全桥接范式：
 * - 仅监听 127.0.0.1；
 * - 每次启动生成随机 CSPRNG Bearer/Header 令牌并用 timingSafeEqual 校验；
 * - 严格限制回环 Origin 白名单。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { STUDIO_HTML_PATH } from './config-store.mjs';

const MAX_JSON_BYTES = 36 * 1024 * 1024; // Allow single image upload up to ~25MB base64
const LOOPBACK_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/i;

function isAllowedOrigin(origin) {
  if (!origin) return true;
  const text = String(origin).trim();
  return (
    LOOPBACK_ORIGIN_RE.test(text) ||
    /^vscode-file:\/\/vscode-app$/i.test(text) ||
    text === 'null'
  );
}

function safeTokenEqual(actual, expected) {
  const a = Buffer.from(String(actual || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_JSON_BYTES) {
        req.destroy();
        return reject(new Error('请求体超出 36 MB 限制'));
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, code, data, origin = '') {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Agy-Wallpaper-Token';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
  }
  res.writeHead(code, headers);
  res.end(JSON.stringify(data));
}

export function createBridgeServer(controller, { port = 0, host = '127.0.0.1' } = {}) {
  const token = randomBytes(24).toString('hex');
  let server = null;
  let boundPort = 0;
  let boundUrl = '';

  const handler = async (req, res) => {
    const origin = String(req.headers.origin || '');
    if (origin && !isAllowedOrigin(origin)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin || '*',
        'Access-Control-Allow-Headers': 'Content-Type, X-Agy-Wallpaper-Token',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Max-Age': '600',
      });
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${host}:${boundPort || 1}`);
    const pathname = reqUrl.pathname;

    // Serve standalone Studio Web UI (injects local token for zero-friction browser use)
    if (req.method === 'GET' && (pathname === '/' || pathname === '/studio')) {
      if (!existsSync(STUDIO_HTML_PATH)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('studio.html not found');
        return;
      }
      const html = readFileSync(STUDIO_HTML_PATH, 'utf8')
        .replace('__BRIDGE_BOOT_JSON__', JSON.stringify({ url: boundUrl, token }));
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && pathname === '/healthz') {
      return sendJson(res, 200, { ok: true, service: 'wallpaper-studio-bridge' }, origin);
    }

    // Auth check for all /api/* routes
    if (pathname.startsWith('/api/')) {
      const provided = String(req.headers['x-agy-wallpaper-token'] || reqUrl.searchParams.get('t') || '');
      if (!safeTokenEqual(provided, token)) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' }, origin);
      }
    }

    try {
      if (req.method === 'GET' && (pathname === '/api/wallpaper' || pathname.startsWith('/api/wallpaper/'))) {
        const id = pathname === '/api/wallpaper'
          ? String(reqUrl.searchParams.get('id') || '').trim()
          : decodeURIComponent(pathname.slice('/api/wallpaper/'.length));
        const file = controller.getWallpaperFile(id);
        res.writeHead(200, {
          'Content-Type': file.mime,
          'Cache-Control': 'no-cache',
          'Access-Control-Allow-Origin': origin || '*',
        });
        res.end(file.buffer);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, controller.getStateSummary(), origin);
      }

      if (req.method === 'GET' && pathname === '/api/desktop-wallpapers') {
        const info = await controller.detectDesktop();
        return sendJson(res, 200, { ok: true, ...info }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/set-path') {
        const body = await readJsonBody(req);
        const result = await controller.setWallpaperFromPath(body.path, {
          keepCustomAccent: Boolean(body.keepCustomAccent),
        });
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/use-desktop') {
        const body = await readJsonBody(req);
        const result = await controller.useDesktopWallpaper({ monitor: body.monitor || '' });
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/upload') {
        const body = await readJsonBody(req);
        const result = await controller.uploadWallpaperImage({
          filename: body.filename || 'upload.png',
          dataUrl: body.dataUrl || '',
          base64: body.base64 || '',
          keepCustomAccent: Boolean(body.keepCustomAccent),
        });
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/select') {
        const body = await readJsonBody(req);
        const result = await controller.selectLibraryWallpaper(body.id);
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/delete') {
        const body = await readJsonBody(req);
        const result = await controller.removeLibraryWallpaper(body.id);
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/accent') {
        const body = await readJsonBody(req);
        const result = await controller.setAccentColor(body.color, { mode: body.mode || '' });
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/update') {
        const body = await readJsonBody(req);
        const push = body.push !== false;
        const result = await controller.updateSettings(body, { push });
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/palette') {
        const body = await readJsonBody(req);
        const result = controller.saveClientExtractedPalette(body);
        return sendJson(res, 200, result, origin);
      }

      if (req.method === 'POST' && pathname === '/api/apply') {
        const result = await controller.applyToAllWindows(null, { save: true });
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      if (req.method === 'POST' && pathname === '/api/restore') {
        const result = await controller.restoreAllWindows();
        return sendJson(res, 200, { ...result, state: controller.getStateSummary() }, origin);
      }

      return sendJson(res, 404, { ok: false, error: `Not found: ${pathname}` }, origin);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err?.message || err) }, origin);
    }
  };

  return {
    token,
    get url() { return boundUrl; },
    get port() { return boundPort; },
    async start() {
      server = http.createServer(handler);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve());
      });
      const addr = server.address();
      boundPort = typeof addr === 'object' && addr ? addr.port : port;
      boundUrl = `http://${host}:${boundPort}`;
      controller.setBridgeInfo({ url: boundUrl, token, port: boundPort });
      return { url: boundUrl, port: boundPort, token };
    },
    async stop() {
      if (!server) return;
      const srv = server;
      server = null;
      await new Promise((resolve) => srv.close(() => resolve()));
    },
  };
}
