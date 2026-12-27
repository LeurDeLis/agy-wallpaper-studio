/* Antigravity Wallpaper Studio - In-Client Live Plugin Runtime */
(() => {
  const DEFAULT_WP_URL = __WP_URL__;
  const EXT_CONFIG = __CONFIG_JSON__;
  const EXT_PALETTE = __PALETTE_JSON__;
  const EXT_BRIDGE = __BRIDGE_JSON__;
  const BRIDGE_URL = (EXT_BRIDGE && EXT_BRIDGE.url) ? String(EXT_BRIDGE.url) : '';
  const BRIDGE_TOKEN = (EXT_BRIDGE && EXT_BRIDGE.token) ? String(EXT_BRIDGE.token) : '';
  const HAS_BRIDGE = Boolean(BRIDGE_URL && BRIDGE_TOKEN);

  if (typeof window.__agyWpCleanup === 'function') {
    try { window.__agyWpCleanup(false); } catch (e) {}
  }

  const STORAGE_KEY = 'agy_wp_plugin_state_v1';
  const DB_NAME = 'agyWpPluginDB';
  const DB_STORE = 'wallpapers';

  const PRESETS = {
    v1: {
      name: 'V1 · 金镜留白',
      short: 'V1',
      defaultAlpha: 76,
      imgTransform: 'translateX(13%) scale(1.05)',
      overlay: 'linear-gradient(90deg, rgba(var(--agy-base-rgb), 0.72) 0%, rgba(var(--agy-base-rgb), 0.42) 48%, rgba(var(--agy-base-rgb), 0.04) 76%, rgba(var(--agy-base-rgb), 0.14) 100%)',
      radial: 'radial-gradient(ellipse 42% 52% at 75% 44%, rgba(0, 0, 0, 0) 0%, rgba(var(--agy-base-rgb), 0.16) 76%, rgba(var(--agy-base-rgb), 0.36) 100%)',
      aiBorderAlpha: 0.28,
      overrideAccentRgb: null,
      overrideUserRgb: null,
      overrideAiRgb: null,
    },
    v2: {
      name: 'V2 · 琥珀浮窗',
      short: 'V2',
      defaultAlpha: 18,
      imgTransform: 'translateX(0%) scale(1.02)',
      overlay: 'linear-gradient(180deg, rgba(var(--agy-base-rgb), 0.20) 0%, rgba(0, 0, 0, 0) 16%, rgba(0, 0, 0, 0) 82%, rgba(var(--agy-base-rgb), 0.24) 100%)',
      radial: 'radial-gradient(circle at 52% 40%, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0) 62%, rgba(var(--agy-base-rgb), 0.24) 100%)',
      aiBorderAlpha: 0.36,
      overrideAccentRgb: null,
      overrideUserRgb: null,
      overrideAiRgb: null,
    },
    v3: {
      name: 'V3 · 玄茶玉金',
      short: 'V3',
      defaultAlpha: 86,
      imgTransform: 'translateX(15%) scale(1.06)',
      overlay: 'linear-gradient(90deg, rgba(var(--agy-base-rgb), 0.78) 0%, rgba(var(--agy-base-rgb), 0.64) 56%, rgba(var(--agy-base-rgb), 0.22) 84%, rgba(var(--agy-base-rgb), 0.34) 100%)',
      radial: 'radial-gradient(ellipse 46% 52% at 68% 45%, rgba(0, 0, 0, 0) 0%, rgba(var(--agy-base-rgb), 0.22) 72%, rgba(var(--agy-base-rgb), 0.44) 100%)',
      aiBorderAlpha: 0.38,
      overrideAccentRgb: null,
      overrideUserRgb: null,
      overrideAiRgb: null,
    },
  };

  // Initial state: external config takes priority if just pushed by desktop plugin
  let savedLocal = null;
  try { savedLocal = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) {}

  const state = {
    preset: (EXT_CONFIG && EXT_CONFIG.preset) || (savedLocal && savedLocal.preset) || 'v2',
    alpha: typeof (EXT_CONFIG && EXT_CONFIG.alpha) === 'number' ? EXT_CONFIG.alpha : (savedLocal && typeof savedLocal.alpha === 'number' ? savedLocal.alpha : 18),
    wallpaperBlur: typeof (EXT_CONFIG && EXT_CONFIG.wallpaperBlur) === 'number' ? EXT_CONFIG.wallpaperBlur : (savedLocal && typeof savedLocal.wallpaperBlur === 'number' ? savedLocal.wallpaperBlur : 0),
    dim: typeof (EXT_CONFIG && EXT_CONFIG.dim) === 'number' ? EXT_CONFIG.dim : (savedLocal && typeof savedLocal.dim === 'number' ? savedLocal.dim : 0),
    brightness: typeof (EXT_CONFIG && EXT_CONFIG.brightness) === 'number' ? EXT_CONFIG.brightness : (savedLocal && typeof savedLocal.brightness === 'number' ? savedLocal.brightness : 100),
    adaptiveTint: typeof (EXT_CONFIG && EXT_CONFIG.adaptiveTint) === 'boolean' ? EXT_CONFIG.adaptiveTint : true,
    readabilityCard: Boolean(EXT_CONFIG && EXT_CONFIG.readabilityCard),
    adaptiveHighlightMask: Boolean(EXT_CONFIG && EXT_CONFIG.adaptiveHighlightMask),
    accentMode: (EXT_CONFIG && EXT_CONFIG.accentMode === 'custom') ? 'custom' : 'auto',
    customAccentHex: (EXT_CONFIG && EXT_CONFIG.customAccentHex) || '#f5af62',
    showHud: typeof (EXT_CONFIG && EXT_CONFIG.showHud) === 'boolean' ? EXT_CONFIG.showHud : false,
    collapsed: typeof (EXT_CONFIG && EXT_CONFIG.hudCollapsed) === 'boolean' ? EXT_CONFIG.hudCollapsed : !!(savedLocal && savedLocal.collapsed),
    wallpaperId: (EXT_CONFIG && EXT_CONFIG.wallpaper) || 'empress-of-grace.jpg',
    posterUrl: (EXT_CONFIG && EXT_CONFIG.posterUrl) || DEFAULT_WP_URL,
    mediaType: (EXT_CONFIG && ['video', 'web'].includes(EXT_CONFIG.mediaType)) ? EXT_CONFIG.mediaType : 'image',
    motionEnabled: typeof (EXT_CONFIG && EXT_CONFIG.motionEnabled) === 'boolean' ? EXT_CONFIG.motionEnabled : true,
    videoPaused: Boolean(EXT_CONFIG && EXT_CONFIG.videoPaused),
    videoPlaybackRate: typeof (EXT_CONFIG && EXT_CONFIG.videoPlaybackRate) === 'number' ? EXT_CONFIG.videoPlaybackRate : 1,
    pauseOnBlur: typeof (EXT_CONFIG && EXT_CONFIG.pauseOnBlur) === 'boolean' ? EXT_CONFIG.pauseOnBlur : true,
    motionEcoBlur: typeof (EXT_CONFIG && EXT_CONFIG.motionEcoBlur) === 'boolean' ? EXT_CONFIG.motionEcoBlur : true,
    ambientEffect: (EXT_CONFIG && ['none', 'breathe', 'particles', 'petals', 'aurora'].includes(EXT_CONFIG.ambientEffect)) ? EXT_CONFIG.ambientEffect : 'none',
    ambientIntensity: typeof (EXT_CONFIG && EXT_CONFIG.ambientIntensity) === 'number' ? EXT_CONFIG.ambientIntensity : 55,
    ambientFps: (EXT_CONFIG && [24, 30, 60].includes(Number(EXT_CONFIG.ambientFps))) ? Number(EXT_CONFIG.ambientFps) : 30,
    palette: EXT_PALETTE || { accentRgb: '243, 180, 118', baseDarkRgb: '18, 10, 6', userRgb: '78, 46, 24' },
    library: (EXT_BRIDGE && Array.isArray(EXT_BRIDGE.library)) ? EXT_BRIDGE.library : [],
    customGallery: [],
    currentWpUrl: DEFAULT_WP_URL,
  };
  if (!PRESETS[state.preset]) state.preset = 'v2';

  const SWATCH_COLORS = ['#f5af62', '#48c698', '#7cc4fa', '#c59bff', '#f48fb1', '#d8e0eb'];
  const clamp255 = (n) => Math.max(0, Math.min(255, Math.round(Number(n) || 0)));
  const parseHexRgbTuple = (hex) => {
    const m = String(hex || '').trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return null;
    let h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  const rgbStrToHex = (rgbStr) => {
    const m = String(rgbStr || '').match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (!m) return '#f5af62';
    return '#' + [m[1], m[2], m[3]].map(v => clamp255(v).toString(16).padStart(2, '0')).join('');
  };
  const deriveFromHex = (hex) => {
    const t = parseHexRgbTuple(hex);
    if (!t) return null;
    const rf = t[0] / 255, gf = t[1] / 255, bf = t[2] / 255;
    const mx = Math.max(rf, gf, bf), mn = Math.min(rf, gf, bf), d = mx - mn;
    let h = 0;
    const s = mx === 0 ? 0 : d / mx;
    const v = mx;
    if (d !== 0) {
      if (mx === rf) h = ((gf - bf) / d + (gf < bf ? 6 : 0)) / 6;
      else if (mx === gf) h = ((bf - rf) / d + 2) / 6;
      else h = ((rf - gf) / d + 4) / 6;
    }
    const hsv2rgb = (hh, ss, vv) => {
      const i = Math.floor(hh * 6), f = hh * 6 - i;
      const p = vv * (1 - ss), q = vv * (1 - f * ss), tt = vv * (1 - (1 - f) * ss);
      let r = 0, g = 0, b = 0;
      switch (i % 6) {
        case 0: r = vv; g = tt; b = p; break;
        case 1: r = q; g = vv; b = p; break;
        case 2: r = p; g = vv; b = tt; break;
        case 3: r = p; g = q; b = vv; break;
        case 4: r = tt; g = p; b = vv; break;
        case 5: r = vv; g = p; b = q; break;
      }
      return `${clamp255(r * 255)}, ${clamp255(g * 255)}, ${clamp255(b * 255)}`;
    };
    return {
      accentRgb: `${t[0]}, ${t[1]}, ${t[2]}`,
      baseDarkRgb: hsv2rgb(h, Math.min(0.62, Math.max(0.28, s * 0.72)), 0.088),
      userRgb: hsv2rgb(h, Math.min(0.68, Math.max(0.32, s * 0.85)), Math.min(0.36, Math.max(0.22, v * 0.34))),
    };
  };
  const bridgeFetch = async (path, { method = 'GET', body = null } = {}) => {
    if (!HAS_BRIDGE) throw new Error('插件桥接服务未连接（请启用 Wallpaper Studio 插件或使用外部面板）');
    const headers = { 'X-Agy-Wallpaper-Token': BRIDGE_TOKEN };
    if (body !== null) headers['Content-Type'] = 'application/json';
    const resp = await fetch(`${BRIDGE_URL}${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
    if (!resp.ok || data.ok === false) throw new Error(data.error || `请求失败 (${resp.status})`);
    return data;
  };
  let syncPatchTimer = null;
  const syncPatchToBridge = (patch) => {
    if (!HAS_BRIDGE) return;
    if (syncPatchTimer) clearTimeout(syncPatchTimer);
    syncPatchTimer = setTimeout(() => {
      syncPatchTimer = null;
      bridgeFetch('/api/update', { method: 'POST', body: { ...patch, push: false } }).catch(() => {});
    }, 260);
  };

  const saveState = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        preset: state.preset,
        alpha: state.alpha,
        dim: state.dim,
        brightness: state.brightness,
        adaptiveTint: state.adaptiveTint,
        collapsed: state.collapsed,
        wallpaperId: state.wallpaperId,
        active: true,
      }));
      localStorage.removeItem('agy_wp_disabled_manually');
    } catch (e) {}
  };
  saveState();

  // IndexedDB helper for large custom wallpapers uploaded inside Antigravity
  const openDB = () => new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });

  const dbPut = async (item) => {
    try {
      const db = await openDB();
      await new Promise((res, rej) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(item);
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
      });
    } catch (e) {}
  };

  const dbList = async () => {
    try {
      const db = await openDB();
      return await new Promise((res) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = () => res(req.result || []);
        req.onerror = () => res([]);
      });
    } catch (e) { return []; }
  };

  const dbDelete = async (id) => {
    try {
      const db = await openDB();
      await new Promise((res) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(id);
        tx.oncomplete = res;
      });
    } catch (e) {}
  };

  // Browser-side canvas palette extractor when user picks a local image inside Antigravity
  const extractCanvasPalette = (dataUrl) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const w = 120;
        const h = Math.max(68, Math.round(120 * (img.naturalHeight || 9) / Math.max(1, img.naturalWidth || 16)));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const d = ctx.getImageData(0, 0, w, h).data;
        let ar = 0, ag = 0, ab = 0, aw = 0;
        let dr = 0, dg = 0, db = 0, dw = 0;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const maxc = Math.max(r, g, b), minc = Math.min(r, g, b);
          const v = maxc / 255;
          const s = maxc > 0 ? (maxc - minc) / maxc : 0;
          if (v > 0.25 && v < 0.96 && s > 0.20) {
            const wt = Math.pow(s, 1.5) * (0.4 + v);
            ar += r * wt; ag += g * wt; ab += b * wt; aw += wt;
          }
          if (v < 0.44) {
            const wt = 0.46 - v;
            dr += r * wt; dg += g * wt; db += b * wt; dw += wt;
          }
        }
        const clamp = n => Math.max(0, Math.min(255, Math.round(n)));
        let accent = '243, 180, 118';
        if (aw > 0) {
          let rr = ar / aw, gg = ag / aw, bb = ab / aw;
          const mx = Math.max(rr, gg, bb, 1);
          const scale = 238 / mx;
          accent = `${clamp(rr * scale * 0.85 + 36)}, ${clamp(gg * scale * 0.85 + 30)}, ${clamp(bb * scale * 0.85 + 24)}`;
        }
        let baseDark = '18, 10, 6';
        let userRgb = '78, 46, 24';
        if (dw > 0) {
          const br = dr / dw, bg = dg / dw, bb = db / dw;
          const mx = Math.max(br, bg, bb, 1);
          baseDark = `${clamp(br / mx * 22)}, ${clamp(bg / mx * 16)}, ${clamp(bb / mx * 12)}`;
          userRgb = `${clamp(br / mx * 76 + 10)}, ${clamp(bg / mx * 52 + 6)}, ${clamp(bb / mx * 36 + 4)}`;
        }
        resolve({ accentRgb: accent, baseDarkRgb: baseDark, userRgb });
      } catch (e) {
        resolve({ accentRgb: '243, 180, 118', baseDarkRgb: '18, 10, 6', userRgb: '78, 46, 24' });
      }
    };
    img.onerror = () => resolve({ accentRgb: '243, 180, 118', baseDarkRgb: '18, 10, 6', userRgb: '78, 46, 24' });
    img.src = dataUrl;
  });

  // 1. Style Sheet
  const style = document.createElement('style');
  style.id = 'agy-wp-style';
  style.textContent = `
    /* Dynamic plugin variables live ONLY on :root so document.documentElement.style overrides them everywhere.
       IMPORTANT: Never override Antigravity global tokens (--background, --card, --popover, --primary, etc.)
       on :root / html / body, because sidecar_sdk forwards host tokens into other plugins' iframes! */
    :root {
      --agy-accent-rgb: 243, 180, 118;
      --agy-base-rgb: 18, 10, 6;
      --agy-user-rgb: 78, 46, 24;
      --agy-ai-rgb: 16, 10, 6;
      --agy-wp-alpha: 0.18;
      --agy-wp-user-a: 0.22;
      --agy-wp-user-a2: 0.26;
      --agy-wp-ai-a: 0.18;
      --agy-wp-ai-a2: 0.23;
      --agy-wp-tool-a: 0.34;
      --agy-wp-code-a: 0.48;
      --agy-wp-inline-code-a: 0.58;
      --agy-wp-composer-a: 0.44;
      --agy-wp-user-blur: 7px;
      --agy-wp-ai-blur: 9px;
      --agy-wp-ai-border-a: 0.36;
      --agy-wp-dim: 0;
      --agy-wp-bg-blur: 0px;
      --agy-wp-bri: 1.00;
      --agy-wp-sat: 1.08;
      --agy-wp-con: 1.03;
      --agy-wp-img-transform: translateX(0%) scale(1.02);
    }

    /* Scope Antigravity theme token overrides strictly to the chat interface, left sidebar & dark-backed overlays.
       Full Light-Mode compatibility: override BOTH legacy (--foreground) AND Tailwind v4 (--color-foreground) tokens
       plus explicit light text color so Light-Mode Antigravity users never get black text on dark frosted glass! */
    div[role="navigation"].bg-sidebar,
    [data-testid="conversation-view"],
    .agy-home,
    [data-agy-wp-titlebar="1"],
    [data-agy-wp-winctrl="1"],
    [id="antigravity.agentSidePanelInputBox"],
    .surface-composer,
    [data-testid="bottom-terminal-panel"],
    [role="dialog"],
    [role="alertdialog"],
    .agy-overlay,
    .agy-fastpick,
    .quick-input-widget,
    .toast-root,
    [role="menu"],
    [role="tooltip"],
    [role="presentation"][data-open] > [role="listbox"],
    [role="listbox"][data-base-ui-focusable] {
      color-scheme: dark;
      color: #f8f5fc !important;

      --shell-canvas: transparent !important;
      --shell-canvas-background: transparent !important;
      --shell: rgba(var(--agy-base-rgb), 0.36) !important;
      --color-background: transparent !important;
      --sidebar: transparent !important;
      --color-sidebar: transparent !important;
      --sidebar-foreground: rgba(244, 240, 248, 0.92) !important;
      --color-sidebar-foreground: rgba(244, 240, 248, 0.92) !important;
      --sidebar-text: #f7f4fb !important;
      --sidebar-border: rgba(var(--agy-accent-rgb), 0.24) !important;
      --sidebar-hover: rgba(var(--agy-accent-rgb), 0.14) !important;
      --sidebar-muted: rgba(var(--agy-accent-rgb), 0.13) !important;
      --color-sidebar-muted: rgba(var(--agy-accent-rgb), 0.13) !important;
      --color-sidebar-secondary: rgba(232, 226, 242, 0.84) !important;
      --sidebar-accent: rgba(var(--agy-accent-rgb), 0.20) !important;
      --sidebar-accent-foreground: #ffffff !important;
      --sidebar-active: rgba(var(--agy-user-rgb), 0.52) !important;
      --sidebar-active-border: rgba(var(--agy-accent-rgb), 0.48) !important;
      --sidebar-ring: rgba(var(--agy-accent-rgb), 0.48) !important;

      --onyx-frame: rgba(var(--agy-base-rgb), 0.28) !important;
      --onyx-raised: rgba(var(--agy-base-rgb), 0.42) !important;
      --onyx-selected: rgba(var(--agy-user-rgb), 0.52) !important;

      --foreground: #f8f5fc !important;
      --color-foreground: #f8f5fc !important;
      --foreground-secondary: rgba(246, 242, 250, 0.92) !important;
      --foreground-muted: rgba(226, 220, 236, 0.84) !important;
      --foreground-tertiary: rgba(208, 202, 222, 0.72) !important;
      --text-foreground: #f8f5fc !important;
      --text-muted-foreground: rgba(226, 220, 236, 0.84) !important;

      --border: rgba(var(--agy-accent-rgb), 0.24) !important;
      --color-border: rgba(var(--agy-accent-rgb), 0.24) !important;
      --border-subtle: rgba(var(--agy-accent-rgb), 0.14) !important;
      --border-strong: rgba(var(--agy-accent-rgb), 0.44) !important;
      --card-edge: rgba(var(--agy-accent-rgb), 0.20) !important;
      --input: rgba(var(--agy-accent-rgb), 0.28) !important;
      --ring: rgba(var(--agy-accent-rgb), 0.48) !important;

      --card: rgba(var(--agy-base-rgb), 0.46) !important;
      --color-card: rgba(var(--agy-base-rgb), 0.46) !important;
      --card-border: rgba(var(--agy-accent-rgb), 0.30) !important;
      --color-card-border: rgba(var(--agy-accent-rgb), 0.30) !important;
      --card-foreground: #f8f5fc !important;
      --color-card-foreground: #f8f5fc !important;
      --muted: rgba(var(--agy-accent-rgb), 0.13) !important;
      --color-muted: rgba(var(--agy-accent-rgb), 0.13) !important;
      --muted-foreground: rgba(226, 220, 236, 0.84) !important;
      --color-muted-foreground: rgba(226, 220, 236, 0.84) !important;
      --accent: rgba(var(--agy-accent-rgb), 0.20) !important;
      --accent-foreground: #ffffff !important;
      --secondary: rgba(var(--agy-accent-rgb), 0.14) !important;
      --secondary-foreground: #f8f5fc !important;
      --color-secondary-foreground: rgba(242, 238, 248, 0.92) !important;
      --primary: rgb(var(--agy-accent-rgb)) !important;
      --primary-foreground: rgb(var(--agy-base-rgb)) !important;
      --color-primary-foreground: rgb(var(--agy-base-rgb)) !important;
      --cta-foreground: #ffffff !important;
      --link: rgb(var(--agy-accent-rgb)) !important;
      --color-link: rgb(var(--agy-accent-rgb)) !important;
      --placeholder: rgba(238, 218, 192, 0.68) !important;

      --code-foreground: #ffe8d6 !important;
      --code-block-bg: rgba(var(--agy-base-rgb), 0.56) !important;
      --code-bg: rgba(var(--agy-base-rgb), 0.62) !important;
      --scrollbar-thumb: rgba(var(--agy-accent-rgb), 0.32) !important;
      --scrollbar-thumb-hover: rgba(var(--agy-accent-rgb), 0.58) !important;
    }

    /* Guarantee crisp readable light text in Light Mode even without Readability Card enabled */
    [data-testid="conversation-view"] div.text-base.leading-relaxed.select-text:not([data-testid="user-message"] *),
    [data-testid="conversation-view"] [data-testid="planner-response-text"],
    .agy-home h1,
    .agy-home h2,
    div[role="navigation"].bg-sidebar a,
    div[role="navigation"].bg-sidebar button,
    [data-agy-wp-titlebar="1"] *,
    [id="antigravity.agentSidePanelInputBox"] button:not([data-testid="holiday-frost-dismiss-button"]) {
      color: #f8f5fc;
    }
    [data-testid="conversation-view"] div.text-base.leading-relaxed.select-text:not([data-testid="user-message"] *) {
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.86);
    }

    #root {
      position: relative !important;
      z-index: 1 !important;
      background: transparent !important;
      background-color: transparent !important;
    }

    /* Full-Bleed Wallpaper Stage */
    #agy-wp-root {
      position: fixed;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      overflow: hidden;
      background: rgb(var(--agy-base-rgb));
    }
    #agy-wp-root .agy-wp-img,
    #agy-wp-root .agy-wp-video,
    #agy-wp-root .agy-wp-web {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      border: 0;
      object-fit: cover;
      object-position: center center;
      background-size: cover;
      background-position: center center;
      background-repeat: no-repeat;
      transform: var(--agy-wp-img-transform, translateX(0%) scale(1.02));
      filter: blur(var(--agy-wp-bg-blur, 0px)) saturate(var(--agy-wp-sat, 1.08)) contrast(var(--agy-wp-con, 1.03)) brightness(var(--agy-wp-bri, 1.00));
      transition: transform 0.45s cubic-bezier(0.22, 1, 0.36, 1), filter 0.16s ease;
      will-change: transform;
    }
    #agy-wp-root .agy-wp-video,
    #agy-wp-root .agy-wp-web { display: none; pointer-events: none; }
    #agy-wp-fx-canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      display: none;
    }
    #agy-wp-adaptive-mask {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      display: none;
    }
    body.agy-wp-adaptive-mask #agy-wp-adaptive-mask { display: block; }
    /* Eco-motion mode caps blur radii slightly while live video/ambient animation plays to keep GPU cool */
    body.agy-wp-eco-motion {
      --agy-wp-user-blur: 4px;
      --agy-wp-ai-blur: 5px;
    }
    body.agy-wp-eco-motion div[role="navigation"].bg-sidebar {
      backdrop-filter: blur(10px) saturate(118%) !important;
      -webkit-backdrop-filter: blur(10px) saturate(118%) !important;
    }
    #agy-wp-root .agy-wp-overlay {
      position: absolute;
      inset: 0;
      transition: background 0.35s ease;
    }
    #agy-wp-root .agy-wp-radial {
      position: absolute;
      inset: 0;
      transition: background 0.35s ease;
    }
    #agy-wp-root .agy-wp-dim {
      position: absolute;
      inset: 0;
      background: rgba(8, 4, 2, var(--agy-wp-dim, 0));
      transition: background 0.12s ease;
    }

    /* Clear chat structural shells ONLY (never touch sidecar panel, bottom terminal, or Plugins/Automations pages!) */
    .agy-shell,
    .agy-inset-shell,
    .agy-sheet:has([data-testid="conversation-view"]),
    .agy-sheet:has(.agy-home),
    [data-main-content-body]:has([data-testid="conversation-view"]),
    [data-main-content-body]:has([data-testid="conversation-view"]) > div:not([data-testid="bottom-terminal-panel"]),
    [data-main-content-body]:has(.agy-home),
    [data-main-content-body]:has(.agy-home) > div:not([data-testid="bottom-terminal-panel"]),
    .browser-hole-opaque:not([data-has-browser-hole="true"]):has([data-testid="conversation-view"]),
    .browser-hole-opaque:not([data-has-browser-hole="true"]):has(.agy-home),
    [data-testid="sidebar-split"],
    [data-testid="aux-pane-split"],
    [data-testid="overview-panel-host"],
    [data-testid="conversation-view"],
    [data-testid="autoscroll-viewport"],
    [data-agy-wp-clear="1"],
    [data-testid="conversation-view"] main {
      background: transparent !important;
      background-color: transparent !important;
      background-image: none !important;
    }

    /* Keep Bottom Terminal Panel high-opacity dark so shell logs stay crisp and readable */
    [data-testid="bottom-terminal-panel"] {
      background: rgba(var(--agy-base-rgb), 0.95) !important;
      background-color: rgba(var(--agy-base-rgb), 0.95) !important;
      backdrop-filter: blur(20px) saturate(120%) !important;
      -webkit-backdrop-filter: blur(20px) saturate(120%) !important;
      border-top: 1px solid rgba(var(--agy-accent-rgb), 0.24) !important;
    }

    /* Remove dark linear-gradient scroll fade bar sitting right above bottom composer */
    [data-testid="conversation-view"] div.z-10.pointer-events-none.bottom-0,
    [data-testid="conversation-view"] div.z-10.pointer-events-none.top-0 {
      background: transparent !important;
      background-image: none !important;
    }

    /* Keep Settings & Modal Dialogs crisp native-opaque dark surfaces (never bleed chat text through) */
    [data-testid="modal-backdrop"] {
      background: rgba(8, 8, 12, 0.62) !important;
      backdrop-filter: blur(8px) !important;
      -webkit-backdrop-filter: blur(8px) !important;
    }
    [role="dialog"],
    [role="alertdialog"] {
      background: rgba(var(--agy-base-rgb), 0.97) !important;
      background-color: rgba(var(--agy-base-rgb), 0.97) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.34) !important;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.78) !important;
    }
    [role="dialog"] [data-testid="settings-sidebar"] {
      background: rgba(var(--agy-base-rgb), 0.98) !important;
      background-color: rgba(var(--agy-base-rgb), 0.98) !important;
      border-right: 1px solid rgba(var(--agy-accent-rgb), 0.18) !important;
    }
    [role="dialog"] [data-testid="settings-sidebar"] .sticky {
      background: rgba(var(--agy-base-rgb), 0.99) !important;
      background-color: rgba(var(--agy-base-rgb), 0.99) !important;
    }
    [role="dialog"] .bg-background {
      background: rgba(var(--agy-base-rgb), 0.97) !important;
      background-color: rgba(var(--agy-base-rgb), 0.97) !important;
    }

    /* Keep menus, popovers, model selector, fastpick, tooltips & toasts high-opacity frosted glass */
    .agy-overlay,
    .agy-fastpick,
    .quick-input-widget,
    .toast-root,
    [role="menu"],
    [role="tooltip"],
    [role="presentation"][data-open] > [role="listbox"],
    [role="listbox"][data-base-ui-focusable] {
      background: rgba(var(--agy-base-rgb), 0.96) !important;
      background-color: rgba(var(--agy-base-rgb), 0.96) !important;
      backdrop-filter: blur(24px) saturate(124%) !important;
      -webkit-backdrop-filter: blur(24px) saturate(124%) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.32) !important;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.74) !important;
    }
    .agy-overlay-item:hover,
    .agy-overlay-item[data-highlighted],
    .agy-overlay-item[aria-selected="true"] {
      background: rgba(var(--agy-accent-rgb), 0.18) !important;
    }

    /* Keep Right Sidecar Panel Backing solid/opaque so other plugins (usage-monitor, etc.) never bleed through */
    [data-side-panel-body] {
      border-left: 1px solid rgba(var(--agy-accent-rgb), 0.22) !important;
    }

    /* Top Titlebar + Window Controls Bar (chat area only; keep sidecar tab strip clean) */
    [data-agy-wp-titlebar="1"],
    div:has(> [data-testid="pane-titlebar-toolbar"]) {
      background: rgba(var(--agy-base-rgb), 0.42) !important;
      backdrop-filter: blur(16px) saturate(124%) !important;
      -webkit-backdrop-filter: blur(16px) saturate(124%) !important;
      border-bottom: 1px solid rgba(var(--agy-accent-rgb), 0.18) !important;
      color: #f8f5fc !important;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.80);
    }
    [data-agy-wp-titlebar-side="1"] {
      border-bottom: 1px solid rgba(var(--agy-accent-rgb), 0.18) !important;
    }
    [data-agy-wp-winctrl="1"] {
      border-bottom: 1px solid rgba(var(--agy-accent-rgb), 0.18) !important;
    }

    /* Left Sidebar: Single continuous warm frosted glass, ZERO inner gray boxes */
    div[role="navigation"].bg-sidebar {
      background: linear-gradient(
        180deg,
        rgba(var(--agy-base-rgb), 0.42) 0%,
        rgba(var(--agy-base-rgb), 0.50) 58%,
        rgba(var(--agy-base-rgb), 0.64) 100%
      ) !important;
      backdrop-filter: blur(18px) saturate(126%) !important;
      -webkit-backdrop-filter: blur(18px) saturate(126%) !important;
      border-right: 1px solid rgba(var(--agy-accent-rgb), 0.22) !important;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.84) !important;
    }

    /* Strip ALL gray #121216/.bg-sidebar boxes from project list, section headers & inactive rows */
    div[role="navigation"] .bg-sidebar,
    div[role="navigation"] [class*="bg-sidebar"],
    div[role="navigation"] [data-testid="project-header"],
    div[role="navigation"] [data-testid="section-header"],
    div[role="navigation"] [data-testid="conversation-row-sidebar"]:not([data-selected="true"]):not([data-agy-wp-active-row="1"]),
    div[role="navigation"] [data-testid="conversation-row-history"]:not([data-selected="true"]):not([data-agy-wp-active-row="1"]) {
      background: transparent !important;
      background-color: transparent !important;
      background-image: none !important;
      box-shadow: none !important;
      --row-bg: transparent !important;
    }

    /* Sticky "项目" header only receives subtle warm frosted backdrop while sidebar is scrolled */
    html body div[role="navigation"] .bg-sidebar[data-agy-wp-stuck="1"] {
      background: linear-gradient(180deg, rgba(var(--agy-base-rgb), 0.97) 0%, rgba(var(--agy-base-rgb), 0.93) 100%) !important;
      backdrop-filter: blur(18px) saturate(126%) !important;
      -webkit-backdrop-filter: blur(18px) saturate(126%) !important;
      border-radius: 7px !important;
      z-index: 20 !important;
    }

    div[role="navigation"] .h-px {
      background: rgba(var(--agy-accent-rgb), 0.16) !important;
      background-color: rgba(var(--agy-accent-rgb), 0.16) !important;
    }

    div[role="navigation"] [data-testid="project-header"] {
      color: rgba(246, 234, 218, 0.88) !important;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.88) !important;
      border-radius: 7px !important;
      transition: background 0.15s ease, color 0.15s ease !important;
    }
    div[role="navigation"] [data-testid="project-header"]:hover,
    div[role="navigation"] [data-testid="conversation-row-sidebar"]:not([data-selected="true"]):hover,
    div[role="navigation"] [data-testid="automations-button"]:hover,
    div[role="navigation"] [data-testid="plugins-button"]:hover {
      background: rgba(var(--agy-accent-rgb), 0.14) !important;
      background-color: rgba(var(--agy-accent-rgb), 0.14) !important;
      color: #fff8eb !important;
    }

    /* Hide opaque square fade-out backing behind hover icons in sidebar */
    body[data-agy-theme] div[role="navigation"] .agy-sidebar-row .agy-row-actions,
    body[data-agy-theme] div[role="navigation"] [data-testid="conversation-row-history"] .agy-row-actions {
      background: transparent !important;
    }

    /* Red Box #1 Preserved: New Conversation button + top header controls */
    [data-testid="new-conversation-button"] {
      background: linear-gradient(135deg, rgba(var(--agy-user-rgb), 0.46), rgba(var(--agy-base-rgb), 0.54)) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.42) !important;
      color: #faf8ff !important;
      box-shadow: inset 0 1px 0 rgba(var(--agy-accent-rgb), 0.20), 0 4px 12px rgba(0, 0, 0, 0.24) !important;
    }
    [data-testid="new-conversation-button"]:hover {
      background: linear-gradient(135deg, rgba(var(--agy-user-rgb), 0.62), rgba(var(--agy-base-rgb), 0.66)) !important;
      border-color: rgba(var(--agy-accent-rgb), 0.62) !important;
    }

    /* Red Box #2 Preserved: Active Conversation Row Highlight (works in both Dark & Light host themes) */
    html body div[role="navigation"] [data-testid="conversation-row-sidebar"][data-selected="true"],
    html body div[role="navigation"] [data-agy-wp-active-row="1"],
    html body[data-agy-theme] .agy-sidebar-row[data-selected="true"] {
      background: linear-gradient(90deg, rgba(var(--agy-user-rgb), 0.56), rgba(var(--agy-base-rgb), 0.38)) !important;
      background-color: transparent !important;
      box-shadow: inset 0 0 0 1px rgba(var(--agy-accent-rgb), 0.42), inset 2px 0 0 rgba(var(--agy-accent-rgb), 0.96) !important;
      color: #fff8ec !important;
      --row-bg: transparent !important;
    }

    /* Red Box #3 Preserved: User Message Bubble & Thumbnail Attachment */
    [data-testid="user-message"] {
      background: transparent !important;
      border: none !important;
      box-shadow: none !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
    }
    [data-testid="user-message-bubble"] {
      background: linear-gradient(
        135deg,
        rgba(var(--agy-user-rgb), var(--agy-wp-user-a, 0.22)) 0%,
        rgba(var(--agy-base-rgb), var(--agy-wp-user-a2, 0.26)) 100%
      ) !important;
      backdrop-filter: blur(var(--agy-wp-user-blur, 7px)) saturate(128%) !important;
      -webkit-backdrop-filter: blur(var(--agy-wp-user-blur, 7px)) saturate(128%) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.46) !important;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(var(--agy-accent-rgb), 0.24) !important;
      color: #faf8ff !important;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.92), 0 0 8px rgba(0, 0, 0, 0.62) !important;
    }

    /* Scheme 1 Toggle (body.agy-wp-read-card): Single Unified Frosted Card per AI Turn (zero nested sub-boxes) + High-Contrast Code/File-Link Pills */
    body.agy-wp-read-card [data-testid="agent-response"] {
      background: linear-gradient(
        180deg,
        rgba(var(--agy-ai-rgb), calc(var(--agy-wp-ai-a, 0.18) + 0.24)) 0%,
        rgba(var(--agy-base-rgb), calc(var(--agy-wp-ai-a2, 0.23) + 0.30)) 100%
      ) !important;
      backdrop-filter: blur(calc(var(--agy-wp-ai-blur, 9px) + 5px)) saturate(128%) !important;
      -webkit-backdrop-filter: blur(calc(var(--agy-wp-ai-blur, 9px) + 5px)) saturate(128%) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), var(--agy-wp-ai-border-a, 0.36)) !important;
      border-radius: 14px !important;
      padding: 14px 18px !important;
      margin: 4px 0 6px !important;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(var(--agy-accent-rgb), 0.16) !important;
      color: #f8f5fc !important;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.92), 0 0 8px rgba(0, 0, 0, 0.56) !important;
    }
    /* Strip all nested boxes inside the unified AI card so intermediate replies & worked-for rows stay clean and flat */
    body.agy-wp-read-card [data-testid="agent-response"] [data-testid="planner-response-text"],
    body.agy-wp-read-card [data-testid="agent-response"] div.text-base.leading-relaxed.select-text,
    body.agy-wp-read-card [data-testid="agent-response"] [data-testid="worked-for-collapsible"],
    body.agy-wp-read-card [data-testid="agent-response"] [data-testid="tool-group-collapsible"],
    body.agy-wp-read-card [data-testid="agent-response"] [data-testid="step-plan"],
    body.agy-wp-read-card [data-testid="agent-response"] .relative:has(> [data-testid="tool-group-collapsible"]) {
      background: transparent !important;
      background-color: transparent !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
      border: none !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      padding-left: 0 !important;
      padding-right: 0 !important;
    }
    body.agy-wp-read-card [data-testid="agent-response"] [data-testid="worked-for-collapsible"],
    body.agy-wp-read-card [data-testid="agent-response"] [data-testid="tool-group-collapsible"] {
      padding-top: 2px !important;
      padding-bottom: 2px !important;
      margin: 2px 0 !important;
      color: rgba(244, 234, 226, 0.72) !important;
      font-size: 0.92em;
    }
    body.agy-wp-read-card [data-testid="agent-response"] h1,
    body.agy-wp-read-card [data-testid="agent-response"] h2,
    body.agy-wp-read-card [data-testid="agent-response"] h3,
    body.agy-wp-read-card [data-testid="agent-response"] h4,
    body.agy-wp-read-card [data-testid="agent-response"] strong,
    body.agy-wp-read-card [data-testid="agent-response"] b,
    body.agy-wp-read-card [data-testid="agent-response"] p,
    body.agy-wp-read-card [data-testid="agent-response"] li {
      color: #f8f5fc !important;
    }
    body.agy-wp-read-card [data-testid="conversation-view"] :not(pre) > code,
    body.agy-wp-adaptive-mask [data-testid="conversation-view"] :not(pre) > code {
      background: rgba(var(--agy-base-rgb), 0.78) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.42) !important;
      color: #fff2f8 !important;
      border-radius: 5px !important;
      padding: 0.08em 0.38em !important;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.92) !important;
    }
    body.agy-wp-read-card [data-testid="conversation-view"] button.inline-pill,
    body.agy-wp-read-card [data-testid="conversation-view"] div.text-base.leading-relaxed.select-text a,
    body.agy-wp-adaptive-mask [data-testid="conversation-view"] button.inline-pill,
    body.agy-wp-adaptive-mask [data-testid="conversation-view"] div.text-base.leading-relaxed.select-text a {
      background: rgba(var(--agy-base-rgb), 0.74) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.36) !important;
      color: rgb(var(--agy-accent-rgb)) !important;
      border-radius: 5px !important;
      padding: 0 5px !important;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.92) !important;
    }
    body.agy-wp-adaptive-mask [data-testid="conversation-view"] div.text-base.leading-relaxed.select-text:not([data-testid="user-message"] *) {
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.94), 0 0 9px rgba(0, 0, 0, 0.70) !important;
    }

    /* Scope code blocks strictly inside chat conversation view */
    [data-testid="conversation-view"] pre {
      background: rgba(var(--agy-base-rgb), var(--agy-wp-code-a, 0.48)) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.30) !important;
      backdrop-filter: blur(8px) !important;
      -webkit-backdrop-filter: blur(8px) !important;
      border-radius: 10px !important;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85) !important;
    }

    /* Tool / Worked-for Collapsible Bars & Step Checklist Cards (only subtle pill when unified card is OFF) */
    body:not(.agy-wp-read-card) [data-testid="step-plan"] {
      background: rgba(var(--agy-ai-rgb), var(--agy-wp-ai-a, 0.18)) !important;
      backdrop-filter: blur(var(--agy-wp-ai-blur, 9px)) saturate(126%) !important;
      -webkit-backdrop-filter: blur(var(--agy-wp-ai-blur, 9px)) saturate(126%) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.24) !important;
      border-radius: 12px !important;
      padding: 4px 10px !important;
      box-shadow: 0 4px 12px rgba(6, 3, 1, 0.14) !important;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.94), 0 0 8px rgba(0, 0, 0, 0.68) !important;
    }
    body:not(.agy-wp-read-card) [data-testid="worked-for-collapsible"],
    body:not(.agy-wp-read-card) [data-testid="tool-group-collapsible"] {
      background: rgba(var(--agy-base-rgb), var(--agy-wp-tool-a, 0.34)) !important;
      backdrop-filter: blur(6px) !important;
      -webkit-backdrop-filter: blur(6px) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.22) !important;
      border-radius: 9px !important;
      padding: 2px 10px !important;
      margin: 2px 0 !important;
      color: #f6e4c8 !important;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.90) !important;
    }

    /* Voice live pill inside composer (prevent stark solid white circle) */
    [data-testid="voice-live-pill"],
    [data-testid="voice-start-button"] {
      background: rgba(var(--agy-accent-rgb), 0.20) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.44) !important;
      color: #fff6e8 !important;
    }
    [data-testid="voice-live-pill"] [data-testid="voice-start-button"] {
      border: none !important;
      background: transparent !important;
    }
    [data-testid="voice-live-pill"]:hover {
      background: rgba(var(--agy-accent-rgb), 0.34) !important;
    }

    /* Composer Box: Single seamless frosted glass layer (works in both Dark & Light host themes) */
    [id="antigravity.agentSidePanelInputBox"],
    body[data-agy-theme] .surface-composer {
      background: rgba(var(--agy-base-rgb), var(--agy-wp-composer-a, 0.44)) !important;
      background-color: rgba(var(--agy-base-rgb), var(--agy-wp-composer-a, 0.44)) !important;
      backdrop-filter: blur(14px) saturate(126%) !important;
      -webkit-backdrop-filter: blur(14px) saturate(126%) !important;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.42) !important;
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(var(--agy-accent-rgb), 0.16) !important;
    }
    [id="antigravity.agentSidePanelInputBox"] > .surface-composer-card,
    body[data-agy-theme] .surface-composer > .surface-composer-card {
      background: transparent !important;
      background-color: transparent !important;
      backdrop-filter: none !important;
      box-shadow: none !important;
    }
    [id="antigravity.agentSidePanelInputBox"] textarea,
    [id="antigravity.agentSidePanelInputBox"] [contenteditable="true"] {
      background: transparent !important;
      color: #fff9f0 !important;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.82);
    }
    [id="antigravity.agentSidePanelInputBox"] ::placeholder {
      color: rgba(238, 218, 192, 0.66) !important;
    }
    /* Tame holiday frost overlay so it adds gentle sparkle without white glare */
    [data-testid="holiday-frost-overlay"],
    [data-testid="holiday-frost-overlay"] canvas,
    div:has(> [data-testid="holiday-frost-dismiss-button"]) canvas {
      opacity: 0.14 !important;
      filter: sepia(0.35) brightness(0.90);
    }

    /* Peek mode */
    body.agy-wp-peek [data-testid="autoscroll-viewport"],
    body.agy-wp-peek [data-testid="agent-input-box"],
    body.agy-wp-peek [data-testid="conversation-navigator"] {
      opacity: 0.04 !important;
      transition: opacity 0.25s ease !important;
    }
    [data-testid="autoscroll-viewport"],
    [data-testid="agent-input-box"],
    [data-testid="conversation-navigator"] {
      transition: opacity 0.25s ease;
    }

    /* Subtle warm scrollbars */
    ::-webkit-scrollbar { width: 7px; height: 7px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: rgba(var(--agy-accent-rgb), 0.30); border-radius: 999px; }
    ::-webkit-scrollbar-thumb:hover { background: rgba(var(--agy-accent-rgb), 0.54); }

    /* In-Client Plugin HUD Bar */
    #agy-wp-hud {
      position: fixed;
      top: 52px;
      right: 16px;
      z-index: 99998;
      display: none;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      padding: 4px 9px;
      border-radius: 999px;
      background: rgba(var(--agy-base-rgb), 0.84);
      backdrop-filter: blur(18px) saturate(132%);
      -webkit-backdrop-filter: blur(18px) saturate(132%);
      border: 1px solid rgba(var(--agy-accent-rgb), 0.40);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(var(--agy-accent-rgb), 0.16);
      color: #f8f5fc;
      font-family: "Inter", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 11px;
      user-select: none;
      line-height: 1;
    }
    body.agy-wp-show-hud #agy-wp-hud { display: flex; }
    #agy-wp-hud.collapsed { padding: 4px 8px; gap: 5px; }
    #agy-wp-hud.collapsed .hud-controls { display: none; }
    #agy-wp-hud .hud-grip {
      display: flex; align-items: center; gap: 5px;
      font-weight: 600; color: rgb(var(--agy-accent-rgb));
      cursor: grab; white-space: nowrap; padding-right: 2px;
    }
    #agy-wp-hud .hud-grip:active { cursor: grabbing; }
    #agy-wp-hud .hud-dot {
      width: 6px; height: 6px; border-radius: 50%;
      background: rgb(var(--agy-accent-rgb));
      box-shadow: 0 0 8px rgb(var(--agy-accent-rgb));
    }
    #agy-wp-hud .hud-controls {
      display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
    }
    #agy-wp-hud .hud-sep {
      width: 1px; height: 13px; background: rgba(var(--agy-accent-rgb), 0.24);
    }
    #agy-wp-hud .hud-slider-grp {
      display: flex; align-items: center; gap: 4px;
      white-space: nowrap; color: #e2ccb0;
    }
    #agy-wp-hud input[type="range"] {
      width: 56px; height: 4px; accent-color: rgb(var(--agy-accent-rgb)); cursor: pointer;
    }
    #agy-wp-hud .hud-val {
      min-width: 28px; text-align: right; font-variant-numeric: tabular-nums; color: #fae4c6;
    }
    #agy-wp-hud button,
    #agy-wp-drawer button {
      padding: 4px 8px; border-radius: 999px;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.30);
      background: rgba(var(--agy-accent-rgb), 0.12);
      color: #f9ecda; font-size: 11px; cursor: pointer;
      white-space: nowrap; font-family: inherit;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    #agy-wp-hud button:hover,
    #agy-wp-drawer button:hover {
      background: rgba(var(--agy-accent-rgb), 0.26);
      border-color: rgba(var(--agy-accent-rgb), 0.58);
    }
    #agy-wp-hud button.active,
    #agy-wp-drawer button.active {
      background: rgba(var(--agy-accent-rgb), 0.34);
      border-color: rgb(var(--agy-accent-rgb));
      color: #fffaf0;
      font-weight: 600;
    }
    #agy-wp-hud button.danger {
      border-color: rgba(235, 128, 112, 0.48);
      color: #ffcabf;
      background: rgba(227, 115, 98, 0.16);
    }
    #agy-wp-hud button.danger:hover {
      background: rgba(227, 115, 98, 0.32);
    }

    /* Quick Wallpaper & Preset Switcher Drawer */
    #agy-wp-drawer {
      position: fixed;
      top: 90px;
      right: 16px;
      z-index: 99998;
      width: 348px;
      max-height: calc(100vh - 108px);
      overflow-y: auto;
      padding: 12px 14px;
      border-radius: 14px;
      background: rgba(18, 11, 6, 0.94);
      backdrop-filter: blur(22px) saturate(135%);
      -webkit-backdrop-filter: blur(22px) saturate(135%);
      border: 1px solid rgba(var(--agy-accent-rgb), 0.40);
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 224, 168, 0.14);
      color: #fcf6ec;
      font-family: "Inter", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 12px;
      display: none;
    }
    #agy-wp-drawer.open { display: block; }
    #agy-wp-drawer .drawer-head {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 10px; font-weight: 600; color: rgb(var(--agy-accent-rgb));
    }
    #agy-wp-drawer .drawer-sec {
      margin-bottom: 10px; padding: 8px 9px; border-radius: 10px;
      background: rgba(255, 255, 255, 0.035);
      border: 1px solid rgba(var(--agy-accent-rgb), 0.18);
    }
    #agy-wp-drawer .drawer-sec-title {
      font-size: 10px; letter-spacing: 0.03em; color: rgba(248, 236, 218, 0.68);
      margin-bottom: 6px; display: flex; align-items: center; justify-content: space-between;
    }
    #agy-wp-drawer .drawer-row {
      display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px;
    }
    #agy-wp-drawer .drawer-row:last-child { margin-bottom: 0; }
    #agy-wp-drawer input[type="text"].wp-text-in {
      flex: 1; min-width: 0; height: 26px; padding: 0 8px; border-radius: 7px;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.30);
      background: rgba(0, 0, 0, 0.36); color: #fcf6ec; font-size: 11px; outline: none;
    }
    #agy-wp-drawer input[type="text"].wp-text-in:focus {
      border-color: rgb(var(--agy-accent-rgb));
    }
    #agy-wp-drawer input[type="color"].wp-color-in {
      width: 28px; height: 24px; padding: 0; border-radius: 6px; cursor: pointer;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.45); background: transparent;
    }
    #agy-wp-drawer .wp-swatch {
      width: 18px; height: 18px; min-width: 18px; padding: 0; border-radius: 50%;
      border: 1.5px solid rgba(255, 255, 255, 0.25); cursor: pointer;
    }
    #agy-wp-drawer .wp-swatch.active {
      border: 2px solid #fff; box-shadow: 0 0 0 2px rgba(var(--agy-accent-rgb), 0.65);
    }
    #agy-wp-drawer .wp-status {
      font-size: 11px; color: rgba(248, 236, 218, 0.78); margin-bottom: 8px;
      min-height: 14px; line-height: 1.35;
    }
    #agy-wp-drawer .wp-status.err { color: #ffaaa0; }
    #agy-wp-drawer .wp-status.ok { color: #9de8c5; }
    #agy-wp-drawer .wp-grid {
      display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;
      max-height: 168px; overflow-y: auto; margin-bottom: 8px;
    }
    #agy-wp-drawer .wp-card {
      position: relative; border-radius: 8px; overflow: hidden; cursor: pointer;
      border: 1px solid rgba(var(--agy-accent-rgb), 0.28);
      height: 68px; background: #140b06;
    }
    #agy-wp-drawer .wp-card.active {
      border: 2px solid rgb(var(--agy-accent-rgb));
      box-shadow: 0 0 12px rgba(var(--agy-accent-rgb), 0.35);
    }
    #agy-wp-drawer .wp-card img {
      width: 100%; height: 100%; object-fit: cover; display: block;
    }
    #agy-wp-drawer .wp-card-lbl {
      position: absolute; inset: auto 0 0 0;
      padding: 3px 6px; font-size: 10px;
      background: linear-gradient(180deg, transparent, rgba(0,0,0,0.82));
      color: #fff8ec; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    #agy-wp-drawer .wp-del {
      position: absolute; top: 3px; right: 3px;
      width: 18px; height: 18px; padding: 0; border-radius: 50%;
      background: rgba(0,0,0,0.68); color: #ffb4a8; font-size: 11px; line-height: 16px;
    }
    #agy-wp-drawer .drawer-foot {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding-top: 8px; border-top: 1px solid rgba(var(--agy-accent-rgb), 0.18);
      font-size: 11px; color: #dcc5a6;
    }
  `;
  document.head.appendChild(style);

  // 2. Wallpaper Stage DOM
  const wpRoot = document.createElement('div');
  wpRoot.id = 'agy-wp-root';
  wpRoot.setAttribute('data-agy-wp-node', '1');
  wpRoot.setAttribute('data-agy-wp-id', state.wallpaperId || '');
  wpRoot.setAttribute('data-agy-wp-media', state.mediaType || 'image');
  wpRoot.innerHTML = `
    <div class="agy-wp-img"></div>
    <video class="agy-wp-video" autoplay loop muted playsinline preload="auto"></video>
    <iframe class="agy-wp-web" sandbox="allow-scripts allow-same-origin" loading="eager"></iframe>
    <canvas id="agy-wp-fx-canvas"></canvas>
    <canvas id="agy-wp-adaptive-mask"></canvas>
    <div class="agy-wp-overlay"></div>
    <div class="agy-wp-radial"></div>
    <div class="agy-wp-dim"></div>
  `;
  document.body.insertBefore(wpRoot, document.body.firstChild);

  const wpImgEl = wpRoot.querySelector('.agy-wp-img');
  const wpVideoEl = wpRoot.querySelector('.agy-wp-video');
  const wpWebEl = wpRoot.querySelector('.agy-wp-web');
  const wpFxCanvas = wpRoot.querySelector('#agy-wp-fx-canvas');
  const wpAdaptiveMask = wpRoot.querySelector('#agy-wp-adaptive-mask');
  const wpOverlayEl = wpRoot.querySelector('.agy-wp-overlay');
  const wpRadialEl = wpRoot.querySelector('.agy-wp-radial');
  const rootStyle = document.documentElement.style;

  // Scheme 3: 20x12 local adaptive luminance highlight mask (darkens ONLY bright regions, 0% on dark regions)
  const renderAdaptiveHighlightMask = () => {
    document.body.classList.toggle('agy-wp-adaptive-mask', Boolean(state.adaptiveHighlightMask));
    if (!wpAdaptiveMask || !state.adaptiveHighlightMask) return;
    const sampleUrl = state.mediaType === 'image' ? state.currentWpUrl : (state.posterUrl || '');
    if (!sampleUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const vw = Math.max(320, Math.round(window.innerWidth));
        const vh = Math.max(240, Math.round(window.innerHeight));
        const gw = 20, gh = 12;
        const sample = document.createElement('canvas');
        sample.width = gw; sample.height = gh;
        const sctx = sample.getContext('2d');
        const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
        const viewRatio = vw / vh;
        let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
        if (imgRatio > viewRatio) {
          sw = img.naturalHeight * viewRatio;
          sx = (img.naturalWidth - sw) * 0.5;
        } else {
          sh = img.naturalWidth / viewRatio;
          sy = (img.naturalHeight - sh) * 0.5;
        }
        sctx.drawImage(img, sx, sy, sw, sh, 0, 0, gw, gh);
        const px = sctx.getImageData(0, 0, gw, gh).data;

        const small = document.createElement('canvas');
        small.width = gw; small.height = gh;
        const mctx = small.getContext('2d');
        const mImg = mctx.createImageData(gw, gh);
        for (let i = 0; i < gw * gh; i++) {
          const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
          const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          const excess = Math.max(0, (luma - 0.36) / 0.64);
          const alpha = Math.min(0.74, Math.pow(excess, 1.15) * 0.76);
          mImg.data[i * 4] = 10;
          mImg.data[i * 4 + 1] = 6;
          mImg.data[i * 4 + 2] = 10;
          mImg.data[i * 4 + 3] = Math.round(alpha * 255);
        }
        mctx.putImageData(mImg, 0, 0);

        wpAdaptiveMask.width = vw;
        wpAdaptiveMask.height = vh;
        const ctx = wpAdaptiveMask.getContext('2d');
        ctx.clearRect(0, 0, vw, vh);
        ctx.filter = 'blur(32px)';
        ctx.drawImage(small, -32, -32, vw + 64, vh + 64);
        ctx.filter = 'none';
      } catch (e) {}
    };
    img.src = sampleUrl;
  };

  const isSidecarOrChildFrameFocused = () => {
    try {
      const ae = document.activeElement;
      return Boolean(ae && (ae.tagName === 'IFRAME' || ae.tagName === 'WEBVIEW'));
    } catch { return false; }
  };
  let windowFocused = !document.hidden && (
    (typeof document.hasFocus === 'function' ? document.hasFocus() : true) ||
    isSidecarOrChildFrameFocused()
  );
  const reducedMotionMq = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  const isMotionPermitted = () => {
    if (!state.motionEnabled) return false;
    if (reducedMotionMq && reducedMotionMq.matches) return false;
    if (state.pauseOnBlur && (document.hidden || (!windowFocused && !isSidecarOrChildFrameFocused()))) return false;
    return true;
  };

  const syncVideoPlayback = () => {
    if (!wpVideoEl || state.mediaType !== 'video') return;
    const rate = Math.max(0.25, Math.min(2.0, Number(state.videoPlaybackRate) || 1));
    if (Math.abs(wpVideoEl.playbackRate - rate) > 0.01) {
      try { wpVideoEl.playbackRate = rate; } catch (e) {}
    }
    const shouldPlay = isMotionPermitted() && !state.videoPaused;
    if (shouldPlay) {
      if (wpVideoEl.paused) {
        const p = wpVideoEl.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } else if (!wpVideoEl.paused) {
      try { wpVideoEl.pause(); } catch (e) {}
    }
  };

  const syncEcoMode = () => {
    const activeMotion = isMotionPermitted() && (
      (state.mediaType === 'video' && !state.videoPaused) ||
      state.mediaType === 'web' ||
      state.ambientEffect !== 'none'
    );
    document.body.classList.toggle('agy-wp-eco-motion', Boolean(state.motionEcoBlur && activeMotion));
  };

  const setWallpaperVisual = (url, mediaType = 'image') => {
    state.currentWpUrl = url;
    state.mediaType = ['video', 'web'].includes(mediaType) ? mediaType : 'image';
    wpRoot.setAttribute('data-agy-wp-id', state.wallpaperId || '');
    wpRoot.setAttribute('data-agy-wp-media', state.mediaType);

    if (state.mediaType === 'video' && wpVideoEl) {
      wpImgEl.style.display = 'none';
      wpImgEl.style.backgroundImage = 'none';
      if (wpWebEl) { wpWebEl.style.display = 'none'; wpWebEl.src = 'about:blank'; }
      wpVideoEl.style.display = 'block';
      wpVideoEl.muted = true;
      wpVideoEl.loop = true;
      wpVideoEl.autoplay = true;
      wpVideoEl.src = url;
      syncVideoPlayback();
    } else if (state.mediaType === 'web' && wpWebEl) {
      wpImgEl.style.display = 'none';
      wpImgEl.style.backgroundImage = 'none';
      if (wpVideoEl) {
        try { wpVideoEl.pause(); wpVideoEl.removeAttribute('src'); wpVideoEl.load(); } catch (e) {}
        wpVideoEl.style.display = 'none';
      }
      wpWebEl.style.display = 'block';
      wpWebEl.src = url || 'about:blank';
    } else {
      if (wpVideoEl) {
        try { wpVideoEl.pause(); wpVideoEl.removeAttribute('src'); wpVideoEl.load(); } catch (e) {}
        wpVideoEl.style.display = 'none';
      }
      if (wpWebEl) { wpWebEl.style.display = 'none'; wpWebEl.src = 'about:blank'; }
      wpImgEl.style.display = 'block';
      wpImgEl.style.backgroundImage = `url("${url}")`;
    }
    syncEcoMode();
  };
  setWallpaperVisual(DEFAULT_WP_URL, state.mediaType);

  // 2b. Theme-Linked Lightweight Ambient FX Engine (breathe / particles / petals / aurora)
  let fxRafId = null;
  let fxLastTs = 0;
  let fxParticles = [];
  let fxMouseX = 0;
  let fxMouseY = 0;
  let fxSmoothX = 0;
  let fxSmoothY = 0;

  const parseAccentTuple = () => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--agy-accent-rgb') || '243, 180, 118';
    const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [243, 180, 118];
  };

  const resetFxParticles = (w, h) => {
    const intensity = Math.max(15, Math.min(100, Number(state.ambientIntensity) || 55)) / 100;
    const count = state.ambientEffect === 'petals'
      ? Math.round(14 + intensity * 24)
      : Math.round(24 + intensity * 46);
    fxParticles = [];
    for (let i = 0; i < count; i++) {
      fxParticles.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: state.ambientEffect === 'petals' ? (2.2 + Math.random() * 4.2) : (1.0 + Math.random() * 2.8),
        vx: state.ambientEffect === 'petals' ? (0.3 + Math.random() * 0.7) : ((Math.random() - 0.5) * 0.32),
        vy: state.ambientEffect === 'petals' ? (0.45 + Math.random() * 0.85) : -(0.18 + Math.random() * 0.55),
        phase: Math.random() * Math.PI * 2,
        alpha: 0.25 + Math.random() * 0.65,
      });
    }
  };

  const resizeFxCanvas = () => {
    if (!wpFxCanvas) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(window.innerWidth));
    const h = Math.max(1, Math.round(window.innerHeight));
    wpFxCanvas.width = Math.round(w * dpr);
    wpFxCanvas.height = Math.round(h * dpr);
    const ctx = wpFxCanvas.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state.ambientEffect === 'particles' || state.ambientEffect === 'petals') {
      resetFxParticles(w, h);
    }
  };

  const stopAmbientFx = () => {
    if (fxRafId !== null) {
      cancelAnimationFrame(fxRafId);
      fxRafId = null;
    }
    if (wpFxCanvas) {
      wpFxCanvas.style.display = 'none';
      const ctx = wpFxCanvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, wpFxCanvas.width, wpFxCanvas.height);
    }
    if (wpImgEl) wpImgEl.style.transform = '';
    if (wpVideoEl) wpVideoEl.style.transform = '';
  };

  const startAmbientFx = () => {
    stopAmbientFx();
    syncEcoMode();
    if (!isMotionPermitted() || state.ambientEffect === 'none' || state.mediaType === 'web') {
      return;
    }
    const mode = state.ambientEffect;
    const intensity = Math.max(15, Math.min(100, Number(state.ambientIntensity) || 55)) / 100;
    const frameInterval = 1000 / ([24, 30, 60].includes(Number(state.ambientFps)) ? Number(state.ambientFps) : 30);

    if (mode !== 'breathe' && wpFxCanvas) {
      wpFxCanvas.style.display = 'block';
      resizeFxCanvas();
    }

    const step = (ts) => {
      fxRafId = requestAnimationFrame(step);
      if (ts - fxLastTs < frameInterval) return;
      const dt = Math.min(0.08, (ts - (fxLastTs || ts)) / 1000 || 0.033);
      fxLastTs = ts;

      if (mode === 'breathe') {
        fxSmoothX += (fxMouseX - fxSmoothX) * 0.06;
        fxSmoothY += (fxMouseY - fxSmoothY) * 0.06;
        const preset = PRESETS[state.preset] || PRESETS.v2;
        const baseShift = preset.imgTransform.includes('13%') ? 13 : (preset.imgTransform.includes('15%') ? 15 : 0);
        const breatheScale = 1.03 + Math.sin(ts * 0.00055) * (0.012 + intensity * 0.014);
        const px = (-fxSmoothX * (6 + intensity * 8)).toFixed(1);
        const py = (-fxSmoothY * (4 + intensity * 6)).toFixed(1);
        const tf = `translateX(${baseShift}%) translate(${px}px, ${py}px) scale(${breatheScale.toFixed(4)})`;
        if (state.mediaType === 'video' && wpVideoEl) wpVideoEl.style.transform = tf;
        else if (wpImgEl) wpImgEl.style.transform = tf;
        return;
      }

      if (!wpFxCanvas) return;
      const ctx = wpFxCanvas.getContext('2d');
      if (!ctx) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);
      const [ar, ag, ab] = parseAccentTuple();

      if (mode === 'aurora') {
        const t = ts * 0.00055;
        const lobes = [
          { x: w * (0.28 + Math.sin(t) * 0.16), y: h * (0.30 + Math.cos(t * 0.8) * 0.12), r: Math.max(w, h) * 0.46, a: 0.18 * intensity },
          { x: w * (0.70 + Math.cos(t * 0.7) * 0.14), y: h * (0.64 + Math.sin(t * 0.9) * 0.12), r: Math.max(w, h) * 0.42, a: 0.15 * intensity },
          { x: w * (0.50 + Math.sin(t * 1.2 + 1.4) * 0.18), y: h * (0.48 + Math.cos(t * 1.1) * 0.14), r: Math.max(w, h) * 0.32, a: 0.11 * intensity },
        ];
        ctx.globalCompositeOperation = 'screen';
        for (const l of lobes) {
          const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
          g.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, ${l.a.toFixed(3)})`);
          g.addColorStop(0.50, `rgba(${ar}, ${ag}, ${ab}, ${(l.a * 0.38).toFixed(3)})`);
          g.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
        ctx.globalCompositeOperation = 'source-over';
        return;
      }

      const speedMul = 32 * dt * (0.65 + intensity * 0.7);
      for (const p of fxParticles) {
        p.phase += dt * 1.4;
        p.x += (p.vx + Math.sin(p.phase) * (mode === 'petals' ? 0.55 : 0.18)) * speedMul;
        p.y += p.vy * speedMul;
        if (p.y < -12) { p.y = h + 10; p.x = Math.random() * w; }
        if (p.y > h + 12) { p.y = -10; p.x = Math.random() * w; }
        if (p.x < -12) p.x = w + 10;
        if (p.x > w + 12) p.x = -10;

        const twinkle = 0.62 + 0.38 * Math.sin(p.phase * 1.3);
        const alpha = Math.min(0.82, p.alpha * twinkle * (0.35 + intensity * 0.65));

        if (mode === 'petals') {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.phase * 0.7);
          ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r * 1.5, p.r * 0.75, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3.2);
          g.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.85).toFixed(3)})`);
          g.addColorStop(0.35, `rgba(${ar}, ${ag}, ${ab}, ${(alpha * 0.68).toFixed(3)})`);
          g.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    fxLastTs = 0;
    fxRafId = requestAnimationFrame(step);
  };

  const onWindowFocus = () => { windowFocused = true; syncVideoPlayback(); startAmbientFx(); };
  const onWindowBlur = () => {
    setTimeout(() => {
      if (isSidecarOrChildFrameFocused()) {
        windowFocused = true;
        return;
      }
      windowFocused = false;
      syncVideoPlayback();
      if (!isMotionPermitted()) stopAmbientFx();
      syncEcoMode();
    }, 60);
  };
  const onVisChange = () => { syncVideoPlayback(); if (isMotionPermitted()) startAmbientFx(); else stopAmbientFx(); syncEcoMode(); };
  const onFxMouseMove = (e) => {
    if (state.ambientEffect !== 'breathe') return;
    fxMouseX = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    fxMouseY = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
  };
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisChange);
  window.addEventListener('mousemove', onFxMouseMove, { passive: true });
  const onResizeAll = () => { resizeFxCanvas(); renderAdaptiveHighlightMask(); };
  window.addEventListener('resize', onResizeAll);
  startAmbientFx();
  renderAdaptiveHighlightMask();

  const applyThemeVars = () => {
    const preset = PRESETS[state.preset] || PRESETS.v2;
    const p = Math.max(5, Math.min(95, state.alpha));
    const a = p / 100;
    const userA = Math.min(0.98, a + 0.04);
    const userA2 = Math.min(0.98, a + 0.08);
    const aiA2 = Math.min(0.98, a + 0.05);
    const toolA = Math.min(0.92, a + 0.16);
    const codeA = Math.min(0.94, a + 0.30);
    const inlineCodeA = Math.min(0.88, 0.46 + a * 0.62);
    const compA = Math.min(0.96, a + 0.26);
    const userBlur = Math.round(4 + a * 18);
    const aiBlur = Math.round(5 + a * 20);
    const bri = Math.max(70, Math.min(140, state.brightness)) / 100;
    const bgBlur = Math.max(0, Math.min(24, Number(state.wallpaperBlur || 0)));
    // Slightly scale up when blurred so edge pixels never bleed dark border
    const blurScaleExtra = bgBlur > 0 ? Math.min(0.08, bgBlur * 0.003) : 0;
    const baseTransform = preset.imgTransform.replace(/scale\(([0-9.]+)\)/, (_, s) => `scale(${(parseFloat(s) + blurScaleExtra).toFixed(3)})`);

    const pal = state.palette || {};
    const customDerived = state.accentMode === 'custom' ? deriveFromHex(state.customAccentHex) : null;
    const accentRgb = (customDerived && customDerived.accentRgb) || preset.overrideAccentRgb || (state.adaptiveTint && pal.accentRgb) || '243, 180, 118';
    const baseRgb = (customDerived && customDerived.baseDarkRgb) || (state.adaptiveTint && pal.baseDarkRgb) || '18, 10, 6';
    const userRgb = (customDerived && customDerived.userRgb) || preset.overrideUserRgb || (state.adaptiveTint && pal.userRgb) || '78, 46, 24';
    const aiRgb = customDerived ? customDerived.baseDarkRgb : (preset.overrideAiRgb || baseRgb);

    rootStyle.setProperty('--agy-accent-rgb', accentRgb);
    rootStyle.setProperty('--agy-base-rgb', baseRgb);
    rootStyle.setProperty('--agy-user-rgb', userRgb);
    rootStyle.setProperty('--agy-ai-rgb', aiRgb);

    rootStyle.setProperty('--agy-wp-alpha', a.toFixed(2));
    rootStyle.setProperty('--agy-wp-user-a', userA.toFixed(2));
    rootStyle.setProperty('--agy-wp-user-a2', userA2.toFixed(2));
    rootStyle.setProperty('--agy-wp-ai-a', a.toFixed(2));
    rootStyle.setProperty('--agy-wp-ai-a2', aiA2.toFixed(2));
    rootStyle.setProperty('--agy-wp-tool-a', toolA.toFixed(2));
    rootStyle.setProperty('--agy-wp-code-a', codeA.toFixed(2));
    rootStyle.setProperty('--agy-wp-inline-code-a', inlineCodeA.toFixed(2));
    rootStyle.setProperty('--agy-wp-composer-a', compA.toFixed(2));
    rootStyle.setProperty('--agy-wp-user-blur', userBlur + 'px');
    rootStyle.setProperty('--agy-wp-ai-blur', aiBlur + 'px');
    rootStyle.setProperty('--agy-wp-ai-border-a', String(preset.aiBorderAlpha));
    rootStyle.setProperty('--agy-wp-dim', (Math.max(0, Math.min(60, state.dim)) / 100).toFixed(2));
    rootStyle.setProperty('--agy-wp-bg-blur', bgBlur + 'px');
    rootStyle.setProperty('--agy-wp-bri', bri.toFixed(2));
    rootStyle.setProperty('--agy-wp-img-transform', baseTransform);
    document.body.classList.toggle('agy-wp-show-hud', Boolean(state.showHud));
    document.body.classList.toggle('agy-wp-read-card', Boolean(state.readabilityCard));
    document.body.classList.toggle('agy-wp-adaptive-mask', Boolean(state.adaptiveHighlightMask));

    wpOverlayEl.style.background = preset.overlay;
    wpRadialEl.style.background = preset.radial;
  };
  applyThemeVars();

  // 3. Structural Tagging (Titlebar, Sidecar tab strip, Window controls corner, Active row)
  const isNeutralOpaque = (bg) => {
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/);
    if (!m) return false;
    const [, r, g, b, a] = m;
    const alpha = a === undefined ? 1 : parseFloat(a);
    const rn = Number(r);
    return alpha > 0.80 && Math.abs(rn - Number(g)) <= 12 && Math.abs(Number(g) - Number(b)) <= 12 && (rn <= 45 || rn >= 215);
  };

  const tagStructure = () => {
    // Never leave the z-20 sidecar slot wrapper opaque
    const sideSlot = document.querySelector('[data-testid="sidecar-iframe-slot"]');
    if (sideSlot && sideSlot.parentElement) {
      sideSlot.parentElement.removeAttribute('data-agy-wp-sidecar-wrap');
    }

    const paneToolbar = document.querySelector('[data-testid="pane-titlebar-toolbar"]');
    if (paneToolbar && paneToolbar.parentElement) {
      const titleWrap = paneToolbar.parentElement.parentElement;
      if (titleWrap && titleWrap.getBoundingClientRect().height <= 56) {
        titleWrap.setAttribute('data-agy-wp-titlebar', '1');
      }
    }
    const tabStrip = document.querySelector('[data-testid="side-panel-tab-strip-scroller"]');
    if (tabStrip && tabStrip.parentElement && tabStrip.parentElement.parentElement) {
      const tabOuter = tabStrip.parentElement.parentElement;
      if (tabOuter.getBoundingClientRect().height <= 56) {
        tabOuter.setAttribute('data-agy-wp-titlebar-side', '1');
      }
    }
    // Top-right window controls container (--shell-canvas box)
    document.querySelectorAll('.shrink-0.self-start').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.top <= 4 && r.height <= 52 && r.width > 40 && r.right >= window.innerWidth - 10) {
        el.setAttribute('data-agy-wp-winctrl', '1');
      }
    });

    // Mark sticky sidebar headers only when ANY nested scroll container is scrolled past top
    const navEl = document.querySelector('div[role="navigation"]');
    if (navEl) {
      const isScrolled = Array.from(navEl.querySelectorAll('.overflow-y-auto')).some(box => box.scrollTop > 2);
      navEl.querySelectorAll('.bg-sidebar').forEach(el => {
        if (getComputedStyle(el).position === 'sticky' && isScrolled) {
          el.setAttribute('data-agy-wp-stuck', '1');
        } else {
          el.removeAttribute('data-agy-wp-stuck');
        }
      });
    }

    // Active sidebar row
    const convIdMatch = location.pathname.match(/\/c\/([^/]+)/);
    document.querySelectorAll('[data-testid="conversation-row-sidebar"]').forEach(row => {
      const cls = (row.className || '').toString();
      const isActive =
        row.getAttribute('data-selected') === 'true' ||
        cls.includes('bg-sidebar-active') ||
        row.getAttribute('aria-current') === 'page' ||
        (convIdMatch && row.outerHTML.includes(convIdMatch[1]));
      if (isActive) row.setAttribute('data-agy-wp-active-row', '1');
      else row.removeAttribute('data-agy-wp-active-row');
    });

    /* Sweep opaque neutral backgrounds on main chat shells ONLY (never inside sidecar/other plugin panes, dialogs, terminal, or non-chat pages) */
    const isChatOrHomeView = Boolean(document.querySelector('[data-testid="conversation-view"], .agy-home'));
    if (!isChatOrHomeView) {
      document.querySelectorAll('[data-agy-wp-clear="1"]').forEach(el => el.removeAttribute('data-agy-wp-clear'));
      return;
    }
    const vw = window.innerWidth, vh = window.innerHeight;
    document.querySelectorAll('div, section, main').forEach(el => {
      if (el.closest('#agy-wp-hud') || el.closest('#agy-wp-drawer') || el.closest('#agy-wp-root')) return;
      if (el.getAttribute('role') === 'navigation' || el.closest('[data-side-panel-body]') || el.closest('[data-testid="sidecar-iframe-slot"]')) return;
      if (el.closest('[data-testid="bottom-terminal-panel"]') || el.closest('.toast-root') || el.closest('.agy-fastpick') || el.closest('.quick-input-widget')) return;
      if (el.closest('[role="dialog"]') || el.closest('[role="alertdialog"]') || el.closest('.agy-overlay') || el.closest('[role="menu"]')) return;
      if (el.querySelector('[data-testid="sidecar-iframe-slot"]') && !el.querySelector('[data-testid="conversation-view"]')) return;
      const role = el.getAttribute('role') || '';
      const tid = el.getAttribute('data-testid') || '';
      if (['dialog', 'menu', 'listbox', 'tooltip', 'alertdialog'].includes(role)) return;
      if (['user-message-bubble', 'planner-response-text', 'sidecar-iframe-slot', 'bottom-terminal-panel'].includes(tid)) return;
      if (el.id === 'antigravity.agentSidePanelInputBox' || el.closest('[id="antigravity.agentSidePanelInputBox"]')) return;
      if (el.hasAttribute('data-agy-wp-titlebar') || el.hasAttribute('data-agy-wp-titlebar-side') || el.hasAttribute('data-agy-wp-winctrl')) return;
      const r = el.getBoundingClientRect();
      if (r.width >= vw * 0.40 && r.height >= vh * 0.50) {
        if (isNeutralOpaque(getComputedStyle(el).backgroundColor)) {
          el.setAttribute('data-agy-wp-clear', '1');
        }
      }
    });
  };
  tagStructure();

  // 4. Floating HUD + Wallpaper/Theme Drawer
  const hud = document.createElement('div');
  hud.id = 'agy-wp-hud';
  hud.setAttribute('data-agy-wp-node', '1');
  if (state.collapsed) hud.classList.add('collapsed');
  hud.innerHTML = `
    <div class="hud-grip" id="agy-wp-hud-grip" title="按住拖动位置">
      <span class="hud-dot"></span>
      <span id="agy-wp-hdr-label">${(PRESETS[state.preset] || PRESETS.v2).short} · ${state.alpha}%</span>
    </div>
    <div class="hud-controls">
      <span class="hud-sep"></span>
      <button data-preset-mode="v1" class="${state.preset === 'v1' ? 'active' : ''}" title="方案一：金镜留白（侧移避颜）">V1</button>
      <button data-preset-mode="v2" class="${state.preset === 'v2' ? 'active' : ''}" title="方案二：琥珀浮窗（亮透居中）">V2</button>
      <button data-preset-mode="v3" class="${state.preset === 'v3' ? 'active' : ''}" title="方案三：玄茶玉金（护眼对比）">V3</button>
      <span class="hud-sep"></span>
      <div class="hud-slider-grp">
        <label>浓度</label>
        <input type="range" id="agy-wp-alpha-slider" min="5" max="95" value="${state.alpha}" />
        <span class="hud-val" id="agy-wp-alpha-val">${state.alpha}%</span>
      </div>
      <div class="hud-slider-grp">
        <label>亮度</label>
        <input type="range" id="agy-wp-bri-slider" min="80" max="130" value="${state.brightness}" />
        <span class="hud-val" id="agy-wp-bri-val">${state.brightness}%</span>
      </div>
      <div class="hud-slider-grp">
        <label>压暗</label>
        <input type="range" id="agy-wp-dim-slider" min="0" max="45" value="${state.dim}" />
        <span class="hud-val" id="agy-wp-dim-val">${state.dim}%</span>
      </div>
      <span class="hud-sep"></span>
      <button data-alpha-quick="18" class="${state.alpha === 18 ? 'active' : ''}">18%</button>
      <button data-alpha-quick="54" class="${state.alpha === 54 ? 'active' : ''}">54%</button>
      <button data-alpha-quick="82" class="${state.alpha === 82 ? 'active' : ''}">82%</button>
      <button id="agy-wp-switch-btn">换壁纸</button>
      <button id="agy-wp-peek-btn">赏图</button>
      <button id="agy-wp-restore-btn" class="danger" title="一键还原原生界面">还原</button>
    </div>
    <button id="agy-wp-min-btn" title="收起/展开插件栏">${state.collapsed ? '展开' : '收起'}</button>
  `;
  document.body.appendChild(hud);

  const drawer = document.createElement('div');
  drawer.id = 'agy-wp-drawer';
  drawer.setAttribute('data-agy-wp-node', '1');
  drawer.innerHTML = `
    <div class="drawer-head">
      <span>Wallpaper Studio</span>
      <button id="agy-wp-drawer-close">✕</button>
    </div>
    <div class="drawer-sec">
      <div class="drawer-sec-title"><span>输入壁纸路径 / Wallpaper Engine 目录 / scene.pkg</span></div>
      <div class="drawer-row">
        <input type="text" id="agy-wp-path-input" class="wp-text-in" placeholder="粘贴图片路径或 WE 目录..." />
        <button id="agy-wp-apply-path-btn">应用</button>
      </div>
      <div class="drawer-row">
        <button id="agy-wp-desktop-btn" title="读取当前桌面壁纸（支持 Wallpaper Engine）">读桌面壁纸</button>
        <button id="agy-wp-pick-file-btn">上传图片</button>
        <button id="agy-wp-reset-default-btn">默认原画</button>
        <input type="file" id="agy-wp-file-input" accept="image/*" style="display:none" />
      </div>
    </div>
    <div class="drawer-sec">
      <div class="drawer-sec-title">
        <span>主体颜色</span>
        <span id="agy-wp-accent-badge" style="font-family:monospace;">${state.accentMode === 'custom' ? state.customAccentHex : rgbStrToHex((state.palette || {}).accentRgb)}</span>
      </div>
      <div class="drawer-row">
        <button id="agy-wp-mode-auto" class="${state.accentMode !== 'custom' ? 'active' : ''}">自动吸色</button>
        <button id="agy-wp-mode-custom" class="${state.accentMode === 'custom' ? 'active' : ''}">自定义</button>
        <input type="color" id="agy-wp-color-picker" class="wp-color-in" value="${state.accentMode === 'custom' ? state.customAccentHex : rgbStrToHex((state.palette || {}).accentRgb)}" title="选择自定义主体颜色" />
        <input type="text" id="agy-wp-hex-input" class="wp-text-in" style="max-width:86px;font-family:monospace;" value="${state.accentMode === 'custom' ? state.customAccentHex : rgbStrToHex((state.palette || {}).accentRgb)}" placeholder="#f5af62" />
      </div>
      <div class="drawer-row" id="agy-wp-swatches">
        ${SWATCH_COLORS.map(hex => `<button class="wp-swatch" data-swatch="${hex}" style="background:${hex};" title="${hex}"></button>`).join('')}
      </div>
    </div>
    <div id="agy-wp-status" class="wp-status">${HAS_BRIDGE ? '已连接插件桥接，支持路径/桌面/上传持久化' : '离线模式（单图将保存在浏览器缓存）'}</div>
    <div class="wp-grid" id="agy-wp-gallery"></div>
    <div class="drawer-foot">
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
        <input type="checkbox" id="agy-wp-adaptive-chk" ${state.adaptiveTint ? 'checked' : ''} />
        <span>自动适配配色</span>
      </label>
      <button id="agy-wp-drawer-restore" style="border-color:rgba(235,128,112,0.5);color:#ffcabf;">一键还原原生</button>
    </div>
  `;
  document.body.appendChild(drawer);

  // Position HUD & Drawer inside conversation view, never crossing sidecar
  let userDragged = false;
  const positionHud = () => {
    const conv = document.querySelector('[data-testid="conversation-view"]');
    if (!userDragged) {
      if (conv) {
        const r = conv.getBoundingClientRect();
        const rightOffset = Math.max(12, Math.round(window.innerWidth - r.right + 12));
        const topOffset = Math.max(48, Math.round(r.top + 8));
        hud.style.left = 'auto';
        hud.style.right = rightOffset + 'px';
        hud.style.top = topOffset + 'px';
        hud.style.maxWidth = Math.max(200, Math.round(r.width - 24)) + 'px';
      } else {
        hud.style.left = 'auto';
        hud.style.right = '16px';
        hud.style.top = '54px';
      }
    }
    const hr = hud.getBoundingClientRect();
    drawer.style.top = Math.round(hr.bottom + 6) + 'px';
    drawer.style.right = Math.max(12, Math.round(window.innerWidth - hr.right)) + 'px';
  };
  positionHud();

  const grip = hud.querySelector('#agy-wp-hud-grip');
  let dragState = null;
  const onPointerMove = (e) => {
    if (!dragState) return;
    const x = Math.max(6, Math.min(window.innerWidth - hud.offsetWidth - 6, dragState.left + (e.clientX - dragState.x)));
    const y = Math.max(6, Math.min(window.innerHeight - hud.offsetHeight - 6, dragState.top + (e.clientY - dragState.y)));
    hud.style.right = 'auto';
    hud.style.left = x + 'px';
    hud.style.top = y + 'px';
    positionHud();
  };
  const onPointerUp = () => { dragState = null; };
  grip.addEventListener('pointerdown', (e) => {
    userDragged = true;
    const r = hud.getBoundingClientRect();
    dragState = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    e.preventDefault();
  });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('resize', positionHud);

  const navElRoot = document.querySelector('div[role="navigation"]');
  const onNavScroll = () => tagStructure();
  if (navElRoot) navElRoot.addEventListener('scroll', onNavScroll, { passive: true, capture: true });

  let sweepTimer = null;
  const obs = new MutationObserver(() => {
    if (sweepTimer) return;
    sweepTimer = setTimeout(() => {
      sweepTimer = null;
      tagStructure();
      positionHud();
    }, 280);
  });
  obs.observe(document.body, { childList: true, subtree: true });

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => positionHud());
    const conv = document.querySelector('[data-testid="conversation-view"]');
    if (conv) ro.observe(conv);
  }

  // UI Sync & Events
  const alphaSlider = hud.querySelector('#agy-wp-alpha-slider');
  const alphaVal = hud.querySelector('#agy-wp-alpha-val');
  const briSlider = hud.querySelector('#agy-wp-bri-slider');
  const briVal = hud.querySelector('#agy-wp-bri-val');
  const dimSlider = hud.querySelector('#agy-wp-dim-slider');
  const dimVal = hud.querySelector('#agy-wp-dim-val');
  const hdrLabel = hud.querySelector('#agy-wp-hdr-label');
  const minBtn = hud.querySelector('#agy-wp-min-btn');
  const peekBtn = hud.querySelector('#agy-wp-peek-btn');
  const switchBtn = hud.querySelector('#agy-wp-switch-btn');
  const restoreBtn = hud.querySelector('#agy-wp-restore-btn');
  const presetBtns = Array.from(hud.querySelectorAll('button[data-preset-mode]'));
  const alphaQuickBtns = Array.from(hud.querySelectorAll('button[data-alpha-quick]'));

  const syncHudText = () => {
    const pInfo = PRESETS[state.preset] || PRESETS.v2;
    alphaSlider.value = state.alpha;
    alphaVal.textContent = state.alpha + '%';
    briSlider.value = state.brightness;
    briVal.textContent = state.brightness + '%';
    dimSlider.value = state.dim;
    dimVal.textContent = state.dim + '%';
    hdrLabel.textContent = `${pInfo.short} · ${state.alpha}%`;
    presetBtns.forEach(b => b.classList.toggle('active', b.dataset.presetMode === state.preset));
    alphaQuickBtns.forEach(b => b.classList.toggle('active', Number(b.dataset.alphaQuick) === state.alpha));
  };

  presetBtns.forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.presetMode;
    if (!PRESETS[key]) return;
    state.preset = key;
    state.alpha = PRESETS[key].defaultAlpha;
    applyThemeVars();
    syncHudText();
    saveState();
    syncPatchToBridge({ preset: state.preset, alpha: state.alpha });
  }));

  alphaSlider.addEventListener('input', () => {
    state.alpha = Number(alphaSlider.value);
    applyThemeVars(); syncHudText(); saveState();
    syncPatchToBridge({ alpha: state.alpha });
  });
  briSlider.addEventListener('input', () => {
    state.brightness = Number(briSlider.value);
    applyThemeVars(); syncHudText(); saveState();
    syncPatchToBridge({ brightness: state.brightness });
  });
  dimSlider.addEventListener('input', () => {
    state.dim = Number(dimSlider.value);
    applyThemeVars(); syncHudText(); saveState();
    syncPatchToBridge({ dim: state.dim });
  });
  alphaQuickBtns.forEach(b => b.addEventListener('click', () => {
    state.alpha = Number(b.dataset.alphaQuick);
    applyThemeVars(); syncHudText(); saveState();
    syncPatchToBridge({ alpha: state.alpha });
  }));

  minBtn.addEventListener('click', () => {
    state.collapsed = hud.classList.toggle('collapsed');
    minBtn.textContent = state.collapsed ? '展开' : '收起';
    if (state.collapsed) {
      drawer.classList.remove('open');
      switchBtn.classList.remove('active');
    }
    saveState();
    positionHud();
  });
  peekBtn.addEventListener('click', () => {
    const on = document.body.classList.toggle('agy-wp-peek');
    peekBtn.classList.toggle('active', on);
    peekBtn.textContent = on ? '恢复' : '赏图';
  });
  switchBtn.addEventListener('click', () => {
    const open = drawer.classList.toggle('open');
    switchBtn.classList.toggle('active', open);
    positionHud();
  });
  drawer.querySelector('#agy-wp-drawer-close').addEventListener('click', () => {
    drawer.classList.remove('open');
    switchBtn.classList.remove('active');
  });

  const statusEl = drawer.querySelector('#agy-wp-status');
  const setStatus = (msg, kind = '') => {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.className = 'wp-status' + (kind ? ' ' + kind : '');
  };
  const modeAutoBtn = drawer.querySelector('#agy-wp-mode-auto');
  const modeCustomBtn = drawer.querySelector('#agy-wp-mode-custom');
  const colorPicker = drawer.querySelector('#agy-wp-color-picker');
  const hexInput = drawer.querySelector('#agy-wp-hex-input');
  const accentBadge = drawer.querySelector('#agy-wp-accent-badge');
  const swatchBtns = Array.from(drawer.querySelectorAll('.wp-swatch'));

  const syncAccentUi = () => {
    const activeHex = state.accentMode === 'custom'
      ? state.customAccentHex
      : rgbStrToHex((state.palette || {}).accentRgb);
    if (modeAutoBtn) modeAutoBtn.classList.toggle('active', state.accentMode !== 'custom');
    if (modeCustomBtn) modeCustomBtn.classList.toggle('active', state.accentMode === 'custom');
    if (colorPicker && /^#[0-9a-f]{6}$/i.test(activeHex)) colorPicker.value = activeHex;
    if (hexInput && document.activeElement !== hexInput) hexInput.value = activeHex;
    if (accentBadge) accentBadge.textContent = state.accentMode === 'custom' ? `自定义 ${activeHex}` : `自动 ${activeHex}`;
    swatchBtns.forEach(b => b.classList.toggle('active', state.accentMode === 'custom' && b.dataset.swatch.toLowerCase() === activeHex.toLowerCase()));
  };
  syncAccentUi();

  const applyCustomAccent = (hex) => {
    if (!parseHexRgbTuple(hex)) {
      setStatus('无效颜色值，请输入 #RRGGBB', 'err');
      return;
    }
    const normalized = hex.startsWith('#') ? hex.toLowerCase() : '#' + hex.toLowerCase();
    state.accentMode = 'custom';
    state.customAccentHex = normalized;
    state.adaptiveTint = true;
    applyThemeVars();
    syncAccentUi();
    saveState();
    syncPatchToBridge({ accentMode: 'custom', customAccentHex: normalized, adaptiveTint: true });
    setStatus(`已应用自定义主体色 ${normalized}`, 'ok');
  };

  modeAutoBtn.addEventListener('click', () => {
    state.accentMode = 'auto';
    state.adaptiveTint = true;
    applyThemeVars();
    syncAccentUi();
    saveState();
    if (HAS_BRIDGE) {
      bridgeFetch('/api/accent', { method: 'POST', body: { mode: 'auto', color: 'auto' } })
        .then(() => setStatus('已恢复自动吸取壁纸主色', 'ok'))
        .catch(err => setStatus(String(err.message || err), 'err'));
    } else {
      setStatus('已恢复自动吸取壁纸主色', 'ok');
    }
  });
  modeCustomBtn.addEventListener('click', () => applyCustomAccent(hexInput.value || state.customAccentHex));
  colorPicker.addEventListener('input', () => applyCustomAccent(colorPicker.value));
  hexInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') applyCustomAccent(hexInput.value);
  });
  hexInput.addEventListener('blur', () => {
    if (parseHexRgbTuple(hexInput.value) && state.accentMode === 'custom') applyCustomAccent(hexInput.value);
  });
  swatchBtns.forEach(b => b.addEventListener('click', () => applyCustomAccent(b.dataset.swatch)));

  const pathInput = drawer.querySelector('#agy-wp-path-input');
  const applyPathBtn = drawer.querySelector('#agy-wp-apply-path-btn');
  const runApplyPath = async () => {
    const p = (pathInput.value || '').trim();
    if (!p) { setStatus('请先输入图片路径、WE 目录或 scene.pkg', 'err'); return; }
    setStatus('正在解析并提取壁纸...', '');
    try {
      await bridgeFetch('/api/set-path', { method: 'POST', body: { path: p, keepCustomAccent: state.accentMode === 'custom' } });
      setStatus('已应用壁纸路径并同步主色', 'ok');
    } catch (err) {
      setStatus(String(err.message || err), 'err');
    }
  };
  applyPathBtn.addEventListener('click', runApplyPath);
  pathInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') runApplyPath(); });

  drawer.querySelector('#agy-wp-desktop-btn').addEventListener('click', async () => {
    setStatus('正在探测当前桌面壁纸...', '');
    try {
      const res = await bridgeFetch('/api/use-desktop', { method: 'POST', body: {} });
      const label = (res.chosenDesktop && res.chosenDesktop.label) || '桌面壁纸';
      setStatus(`已切换为: ${label}`, 'ok');
    } catch (err) {
      setStatus(String(err.message || err), 'err');
    }
  });

  const galleryEl = drawer.querySelector('#agy-wp-gallery');
  const renderGallery = async () => {
    let allItems = [];
    if (HAS_BRIDGE) {
      allItems = (state.library || []).map(item => ({
        ...item,
        dataUrl: `${BRIDGE_URL}/api/wallpaper/${encodeURIComponent(item.id)}?t=${encodeURIComponent(BRIDGE_TOKEN)}`,
      }));
      if (allItems.length === 0) {
        allItems = [{ id: 'empress-of-grace.jpg', name: '凤冠美人 (默认)', dataUrl: DEFAULT_WP_URL, palette: EXT_PALETTE, builtin: true }];
      }
    } else {
      const customItems = await dbList();
      state.customGallery = customItems;
      allItems = [
        { id: 'empress-of-grace.jpg', name: '凤冠美人 (默认)', dataUrl: DEFAULT_WP_URL, palette: EXT_PALETTE, builtin: true },
        ...customItems,
      ];
    }
    galleryEl.innerHTML = '';
    allItems.forEach(item => {
      const card = document.createElement('div');
      card.className = 'wp-card' + (state.wallpaperId === item.id ? ' active' : '');
      card.innerHTML = `<img src="${item.dataUrl}" /><div class="wp-card-lbl"></div>`;
      card.querySelector('.wp-card-lbl').textContent = item.name || item.id;
      if (!item.builtin) {
        const del = document.createElement('button');
        del.className = 'wp-del';
        del.textContent = '×';
        del.title = '删除这张壁纸';
        del.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (HAS_BRIDGE) {
            try {
              const res = await bridgeFetch('/api/delete', { method: 'POST', body: { id: item.id } });
              if (res.state && Array.isArray(res.state.library)) state.library = res.state.library;
              renderGallery();
            } catch (err) { setStatus(String(err.message || err), 'err'); }
          } else {
            await dbDelete(item.id);
            if (state.wallpaperId === item.id) {
              state.wallpaperId = 'empress-of-grace.jpg';
              state.palette = EXT_PALETTE;
              setWallpaperVisual(DEFAULT_WP_URL);
              applyThemeVars(); syncAccentUi(); saveState();
            }
            renderGallery();
          }
        });
        card.appendChild(del);
      }
      card.addEventListener('click', async () => {
        if (HAS_BRIDGE) {
          setStatus(`正在切换 ${item.name || item.id}...`, '');
          try {
            await bridgeFetch('/api/select', { method: 'POST', body: { id: item.id } });
          } catch (err) { setStatus(String(err.message || err), 'err'); }
        } else {
          state.wallpaperId = item.id;
          state.palette = item.palette || EXT_PALETTE;
          setWallpaperVisual(item.dataUrl);
          applyThemeVars(); syncAccentUi(); saveState(); renderGallery();
        }
      });
      galleryEl.appendChild(card);
    });
  };
  renderGallery();

  const fileInput = drawer.querySelector('#agy-wp-file-input');
  drawer.querySelector('#agy-wp-pick-file-btn').addEventListener('click', () => fileInput.click());
  drawer.querySelector('#agy-wp-reset-default-btn').addEventListener('click', async () => {
    if (HAS_BRIDGE) {
      try {
        await bridgeFetch('/api/select', { method: 'POST', body: { id: 'empress-of-grace.jpg' } });
      } catch (err) { setStatus(String(err.message || err), 'err'); }
    } else {
      state.wallpaperId = 'empress-of-grace.jpg';
      state.palette = EXT_PALETTE;
      setWallpaperVisual(DEFAULT_WP_URL);
      applyThemeVars(); syncAccentUi(); saveState(); renderGallery();
    }
  });

  drawer.querySelector('#agy-wp-adaptive-chk').addEventListener('change', (e) => {
    state.adaptiveTint = !!e.target.checked;
    applyThemeVars();
    syncAccentUi();
    saveState();
    syncPatchToBridge({ adaptiveTint: state.adaptiveTint });
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    fileInput.value = '';
    const reader = new FileReader();
    reader.onload = async () => {
      const rawUrl = String(reader.result || '');
      if (HAS_BRIDGE) {
        setStatus(`正在上传并分析 ${file.name}...`, '');
        try {
          await bridgeFetch('/api/upload', {
            method: 'POST',
            body: { filename: file.name, dataUrl: rawUrl, keepCustomAccent: state.accentMode === 'custom' },
          });
          setStatus(`已上传并应用 ${file.name}`, 'ok');
        } catch (err) {
          setStatus(String(err.message || err), 'err');
        }
        return;
      }
      const palette = await extractCanvasPalette(rawUrl);
      const item = {
        id: 'custom_' + Date.now(),
        name: file.name,
        dataUrl: rawUrl,
        palette,
        createdAt: Date.now(),
      };
      await dbPut(item);
      state.wallpaperId = item.id;
      state.palette = palette;
      setWallpaperVisual(rawUrl);
      applyThemeVars();
      syncAccentUi();
      saveState();
      renderGallery();
    };
    reader.readAsDataURL(file);
  });

  // If server had no Python/Pillow to extract palette, compute via canvas once and persist
  if (HAS_BRIDGE && EXT_CONFIG && EXT_CONFIG.palette && EXT_CONFIG.palette.source === 'pending-client') {
    extractCanvasPalette(DEFAULT_WP_URL).then((pal) => {
      state.palette = pal;
      applyThemeVars();
      syncAccentUi();
      bridgeFetch('/api/palette', { method: 'POST', body: { wallpaperId: state.wallpaperId, palette: pal } }).catch(() => {});
    });
  }

  // 5. Full Clean One-Click Restore
  window.__agyWpCleanup = (manualRestore = true) => {
    obs.disconnect();
    if (ro) ro.disconnect();
    if (sweepTimer) clearTimeout(sweepTimer);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('resize', positionHud);
    if (navElRoot) navElRoot.removeEventListener('scroll', onNavScroll, { capture: true });
    stopAmbientFx();
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('visibilitychange', onVisChange);
    window.removeEventListener('mousemove', onFxMouseMove);
    window.removeEventListener('resize', onResizeAll);
    if (wpVideoEl) {
      try { wpVideoEl.pause(); wpVideoEl.removeAttribute('src'); wpVideoEl.load(); } catch (e) {}
    }
    if (wpWebEl) {
      try { wpWebEl.src = 'about:blank'; } catch (e) {}
    }
    document.body.classList.remove('agy-wp-peek', 'agy-wp-show-hud', 'agy-wp-eco-motion', 'agy-wp-read-card', 'agy-wp-adaptive-mask');
    document.querySelectorAll('#agy-wp-style, #agy-wp-root, #agy-wp-hud, #agy-wp-drawer, [data-agy-wp-node]').forEach(el => el.remove());
    document.querySelectorAll(
      '[data-agy-wp-clear], [data-agy-wp-titlebar], [data-agy-wp-titlebar-side], [data-agy-wp-winctrl], [data-agy-wp-active-row], [data-agy-wp-stuck]'
    ).forEach(el => {
      el.removeAttribute('data-agy-wp-clear');
      el.removeAttribute('data-agy-wp-titlebar');
      el.removeAttribute('data-agy-wp-titlebar-side');
      el.removeAttribute('data-agy-wp-winctrl');
      el.removeAttribute('data-agy-wp-active-row');
      el.removeAttribute('data-agy-wp-stuck');
    });
    [
      '--agy-accent-rgb', '--agy-base-rgb', '--agy-user-rgb', '--agy-ai-rgb',
      '--agy-wp-alpha', '--agy-wp-user-a', '--agy-wp-user-a2', '--agy-wp-ai-a', '--agy-wp-ai-a2',
      '--agy-wp-tool-a', '--agy-wp-code-a', '--agy-wp-inline-code-a', '--agy-wp-composer-a',
      '--agy-wp-user-blur', '--agy-wp-ai-blur', '--agy-wp-ai-border-a', '--agy-wp-dim', '--agy-wp-bg-blur',
      '--agy-wp-bri', '--agy-wp-sat', '--agy-wp-con', '--agy-wp-img-transform',
      '--code-block-bg', '--code-bg'
    ].forEach(p => rootStyle.removeProperty(p));

    if (manualRestore) {
      try { localStorage.setItem('agy_wp_disabled_manually', '1'); } catch (e) {}
    }
    delete window.__agyWpCleanup;
    return 'restored';
  };

  restoreBtn.addEventListener('click', () => window.__agyWpCleanup(true));
  drawer.querySelector('#agy-wp-drawer-restore').addEventListener('click', () => window.__agyWpCleanup(true));

  // Verify wallpaper media loads and return DOM diagnostics
  return new Promise((resolve) => {
    const buildSnap = (imgW, imgH) => {
      const snap = (el) => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
          bg: cs.backgroundColor,
          backdrop: cs.backdropFilter,
          border: cs.borderTopWidth + ' ' + cs.borderTopColor,
        };
      };
      const projHeadersBg = Array.from(document.querySelectorAll('div[role="navigation"] [data-testid="project-header"]'))
        .slice(0, 6)
        .map(el => getComputedStyle(el).backgroundColor);
      return {
        ok: true,
        mediaType: state.mediaType,
        imgW,
        imgH,
        preset: state.preset,
        alpha: state.alpha,
        brightness: state.brightness,
        dim: state.dim,
        projHeadersBg,
        elements: {
          sidebar: snap(document.querySelector('div[role="navigation"].bg-sidebar')),
          titlebar: snap(document.querySelector('[data-agy-wp-titlebar="1"]')),
          winctrl: snap(document.querySelector('[data-agy-wp-winctrl="1"]')),
          activeRow: snap(document.querySelector('[data-agy-wp-active-row="1"]')),
          userBubble: snap(document.querySelector('[data-testid="user-message-bubble"]')),
          plannerCard: snap(document.querySelector('[data-testid="planner-response-text"]')),
          composerOuter: snap(document.getElementById('antigravity.agentSidePanelInputBox')),
          composerInner: snap(document.querySelector('[id="antigravity.agentSidePanelInputBox"] > .surface-composer-card')),
          slotWrapBg: (() => {
            const s = document.querySelector('[data-testid="sidecar-iframe-slot"]');
            return s && s.parentElement ? getComputedStyle(s.parentElement).backgroundColor : null;
          })(),
          hud: snap(document.getElementById('agy-wp-hud')),
        },
      };
    };

    if (state.mediaType === 'web' && wpWebEl) {
      return resolve(buildSnap(window.innerWidth, window.innerHeight));
    }

    if (state.mediaType === 'video' && wpVideoEl) {
      let settled = false;
      const done = (ok, err) => {
        if (settled) return;
        settled = true;
        if (!ok) return resolve({ ok: false, mediaType: 'video', error: err || '视频壁纸加载失败' });
        resolve(buildSnap(wpVideoEl.videoWidth || 0, wpVideoEl.videoHeight || 0));
      };
      const timer = setTimeout(() => done(true), 3500);
      wpVideoEl.addEventListener('loadeddata', () => { clearTimeout(timer); done(true); }, { once: true });
      wpVideoEl.addEventListener('error', () => { clearTimeout(timer); done(false, '视频解码失败'); }, { once: true });
      if (wpVideoEl.readyState >= 2) { clearTimeout(timer); done(true); }
      return;
    }

    const probe = new Image();
    probe.onload = () => resolve(buildSnap(probe.naturalWidth, probe.naturalHeight));
    probe.onerror = () => resolve({ ok: false, error: '壁纸图片加载失败' });
    probe.src = DEFAULT_WP_URL;
  });
})()
