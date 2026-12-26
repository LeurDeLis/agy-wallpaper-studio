/**
 * @fileoverview 注入脚本编译器 (`runtime-builder.mjs`)。
 */

import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { RUNTIME_JS_PATH } from './config-store.mjs';
import { isVideoExt } from './wallpaper-source.mjs';

function toDataUrl(imagePath) {
  const ext = extname(imagePath).toLowerCase();
  const mime =
    ext === '.png' ? 'image/png' :
    ext === '.webp' ? 'image/webp' :
    ext === '.bmp' ? 'image/bmp' :
    ext === '.gif' ? 'image/gif' :
    ext === '.avif' ? 'image/avif' :
    'image/jpeg';
  const b64 = readFileSync(imagePath).toString('base64');
  return `data:${mime};base64,${b64}`;
}

export function buildInjectionScript({ wpPath, mediaType = '', entryFile = '', config, effectivePalette, rawPalette, bridge, library = [] }) {
  const tpl = readFileSync(RUNTIME_JS_PATH, 'utf8');
  const resolvedMediaType = mediaType || (isVideoExt(wpPath) ? 'video' : 'image');

  // Prefer local HTTP bridge URL (supports Range streaming for video, web iframe, & avoids huge CDP base64 frames)
  let bridgeUrl = '';
  let posterUrl = '';
  if (bridge?.url && bridge?.token) {
    if (resolvedMediaType === 'web') {
      const cleanEntry = String(entryFile || 'index.html').replace(/^\/+/, '');
      bridgeUrl = `${bridge.url}/api/web-wallpaper/${encodeURIComponent(config.wallpaper)}/${cleanEntry}?t=${encodeURIComponent(bridge.token)}&v=${Date.now()}`;
      posterUrl = `${bridge.url}/api/wallpaper/${encodeURIComponent(config.wallpaper)}?t=${encodeURIComponent(bridge.token)}&poster=1&v=${Date.now()}`;
    } else {
      bridgeUrl = `${bridge.url}/api/wallpaper/${encodeURIComponent(config.wallpaper)}?t=${encodeURIComponent(bridge.token)}&v=${Date.now()}`;
      posterUrl = resolvedMediaType === 'video'
        ? `${bridge.url}/api/wallpaper/${encodeURIComponent(config.wallpaper)}?t=${encodeURIComponent(bridge.token)}&poster=1&v=${Date.now()}`
        : bridgeUrl;
    }
  }
  const wpUrl = bridgeUrl || (resolvedMediaType === 'image' ? toDataUrl(wpPath) : '');

  const extConfig = {
    ...config,
    mediaType: resolvedMediaType,
    posterUrl: posterUrl || wpUrl,
    palette: effectivePalette,
    rawPalette: rawPalette || config.palette,
  };
  const bridgePayload = bridge?.url && bridge?.token
    ? { url: bridge.url, token: bridge.token, library }
    : { url: '', token: '', library };

  return tpl
    .replace('__WP_URL__', JSON.stringify(wpUrl))
    .replace('__CONFIG_JSON__', JSON.stringify(extConfig))
    .replace('__PALETTE_JSON__', JSON.stringify(effectivePalette))
    .replace('__BRIDGE_JSON__', JSON.stringify(bridgePayload));
}
