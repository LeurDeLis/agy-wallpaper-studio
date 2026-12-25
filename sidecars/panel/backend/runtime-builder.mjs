/**
 * @fileoverview 注入脚本编译器 (`runtime-builder.mjs`)。
 */

import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { RUNTIME_JS_PATH } from './config-store.mjs';

function toDataUrl(imagePath) {
  const ext = extname(imagePath).toLowerCase();
  const mime =
    ext === '.png' ? 'image/png' :
    ext === '.webp' ? 'image/webp' :
    ext === '.bmp' ? 'image/bmp' :
    ext === '.gif' ? 'image/gif' :
    'image/jpeg';
  const b64 = readFileSync(imagePath).toString('base64');
  return `data:${mime};base64,${b64}`;
}

export function buildInjectionScript({ wpPath, config, effectivePalette, rawPalette, bridge, library = [] }) {
  const tpl = readFileSync(RUNTIME_JS_PATH, 'utf8');
  // Prefer lightweight local bridge URL when available so switching images/re-injecting stays fast and avoids huge CDP frames.
  const bridgeUrl = bridge?.url && bridge?.token
    ? `${bridge.url}/api/wallpaper/${encodeURIComponent(config.wallpaper)}?t=${encodeURIComponent(bridge.token)}&v=${Date.now()}`
    : '';
  const wpUrl = bridgeUrl || toDataUrl(wpPath);

  const extConfig = {
    ...config,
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
