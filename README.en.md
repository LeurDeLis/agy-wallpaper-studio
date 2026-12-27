# Antigravity Wallpaper Studio

[简体中文](README.md) | **English**

A lightweight wallpaper, live video background, and adaptive theming plugin for **Antigravity Desktop**. **Zero external npm dependencies and zero modifications to client installation files (never touches `app.asar`)**. Manage static/animated wallpapers, automatic or custom accent colors, bubble opacity, wallpaper blur, background dim, ambient visual effects, and one-click GitHub updates directly from the built-in **Wallpaper Studio** sidecar panel.

---

## 9 Built-in Wallpapers Showcase

Out of the box, the plugin ships with **9 curated built-in wallpapers** (**3 smooth 1080p 30fps live video wallpapers** + **6 crisp 2K static wallpapers with curated theme-linked ambient motion**). All screenshots below were captured live in Antigravity Desktop with automatic accent extraction:

| 1. Empress of Grace (Default · Petals) | 2. Elaina · Night Rest (Live Video) | 3. GTA VI · Vice City (Live Video) |
| :---: | :---: | :---: |
| ![Empress of Grace](assets/screenshots/builtin-01-empress-of-grace.jpg) | ![Elaina Night Rest](assets/screenshots/builtin-02-elaina-night.jpg) | ![GTA VI Vice City](assets/screenshots/builtin-03-gta-vice-city.jpg) |

| 4. Resonance · Crimson Glow (Aurora) | 5. Jian Lai · Ning Yao (Live Video) | 6. Perfect World · Yunxi (Particles) |
| :---: | :---: | :---: |
| ![Resonance Crimson Glow](assets/screenshots/builtin-04-resonance.jpg) | ![Jian Lai Ning Yao](assets/screenshots/builtin-05-ningyao-jianlai.jpg) | ![Perfect World Yunxi](assets/screenshots/builtin-06-yunxi-planet.jpg) |

| 7. Genshin · Shenhe Starry (Particles) | 8. Renegade Immortal (Aurora) | 9. Garo · Gold Foil & Bamboo (Petals) |
| :---: | :---: | :---: |
| ![Genshin Shenhe Starry](assets/screenshots/builtin-07-shenhe-starry.jpg) | ![Renegade Immortal](assets/screenshots/builtin-08-xianni-rumo.jpg) | ![Garo Gold Foil Bamboo](assets/screenshots/builtin-09-garo.jpg) |

---

## One-Sentence AI Install (Recommended)

Send the following message directly to Antigravity to install and enable the plugin:

> Clone `https://github.com/LeurDeLis/agy-wallpaper-studio` into `~/.gemini/config/plugins/wallpaper-studio` and enable the plugin

### Manual Install

Windows PowerShell:

```powershell
git clone https://github.com/LeurDeLis/agy-wallpaper-studio "$env:USERPROFILE\.gemini\config\plugins\wallpaper-studio"
```

macOS / Linux:

```bash
git clone https://github.com/LeurDeLis/agy-wallpaper-studio ~/.gemini/config/plugins/wallpaper-studio
```

After cloning:
1. Confirm `wallpaper-studio` is enabled in **Customizations / Plugins** (restart Antigravity once if the newly cloned directory hasn't appeared yet).
2. Click **`+` → `Plugins` → `Wallpaper Studio`** in the top-right bar to open the control panel.

> No `npm install` or extra environment variables required. User configuration and wallpaper library files are unified under the Sidecar data directory (default `~/.gemini/antigravity/sidecar_data/wallpaper-studio/panel/data/`), shared across the Sidecar panel, MCP tools, and background daemon with atomic writes so your wallpaper persists reliably across restarts and plugin updates (legacy `plugin_data/wallpaper-studio/` configs are migrated automatically).

### Local Development Mount

If developing locally from a cloned repository, use the bundled link helper (Windows Junction / Unix Symlink):

```bash
node scripts/install-plugin.mjs install
node scripts/install-plugin.mjs status
node scripts/install-plugin.mjs uninstall
```

---

## Key Features

1. **Universal Wallpaper Path & Format Support**:
   - Local static/animated images (`.jpg`, `.png`, `.webp`, `.gif`, `.bmp`, `.avif`) and videos (`.mp4`, `.webm`, `.mov`, `.m4v`, `.mkv`).
   - **Wallpaper Engine Scene (`scene.pkg`)**: Pure Node.js `TEXV/TEXI/TEXB` decoder supporting embedded PNG/JPG/WEBP, **4K embedded MP4 video textures**, and **LZ4 + DXT1 / DXT3 / DXT5 / RGBA8888** GPU textures decoded to full-resolution PNG.
   - **Wallpaper Engine Video & Web Wallpapers**: Supports `type: "video"` (zero-copy HTTP `206 Range` streaming for large 4K videos without duplicating disk space) and `type: "web"` (sandboxed local `index.html` rendering).
   - **Steam Workshop Collection Scanner**: Paste a parent Workshop folder such as `...\steamapps\workshop\content\431960` to list all installed Workshop wallpapers and apply any item in one click.
2. **Sync Active Desktop Wallpaper**:
   - Windows: Detects running **Wallpaper Engine** per-monitor wallpapers (`Monitor0`, `Monitor1`, ...) with automatic fallback to Windows system wallpaper (`WallPaper` / `TranscodedWallpaper`).
   - macOS / Linux: Reads the active desktop wallpaper (`osascript` / `gsettings`).
3. **Single Image / Short Video Upload & Library**: Click or drag-and-drop to upload images or short videos into the persistent library with auto-generated video poster thumbnails and one-click switching/deletion.
4. **Auto Color Extraction & Custom Accent**:
   - Automatically extracts a harmonious accent and frosted glass palette from any wallpaper (or video poster frame).
   - Customize your own `#RRGGBB` / RGB accent color via color picker, HEX input, or preset swatches—both the chat UI and the **Wallpaper Studio** control panel stay color-synced, with one-click reset to auto extraction.
5. **Live Dynamic Wallpapers & Theme-Linked Ambient FX (Zero Dependencies)**:
   - **Native Video Engine**: Hardware-accelerated playback for MP4/WebM/embedded-MP4 wallpapers with play/pause, playback speed (`0.5x–1.5x`), **auto-pause when unfocused/hidden** (0% background GPU), and **eco blur reduction**.
   - **Ambient FX for Static & Scene Wallpapers**: Four restrained, theme-colored effects—`Breathe & Parallax`, `Stardust Particles`, `Floating Petals`, and `Aurora Pulse`—with adjustable intensity and FPS cap (`24 / 30 / 60 fps`).
6. **Clean Presets, Background Controls & Bright-Area Readability Toggles**:
   - Three presets: `V1 Gold Margin`, `V2 Amber Float` (default), and `V3 Deep Tea`.
   - Focused controls: `Bubble Opacity` (`5%–95%`), `Wallpaper Blur` (`0–24px` Gaussian blur on background), and `Background Dim` (`0%–60%`).
   - **Optional Readability Boosters** (toggle individually or combine on bright wallpapers):
     - `Readability Card` (Scheme 1): Wraps each AI turn in a single unified frosted glass card (no nested sub-boxes) with high-contrast dark pills behind inline code & file links.
     - `Adaptive Highlight Mask` (Scheme 3): Analyzes a live 20×12 luminance grid of the wallpaper and softly darkens only overly bright zones while keeping dark areas untouched (0% mask).
7. **Dark & Light Mode Compatibility + Strict Plugin Isolation**:
   - Fully compatible with both Dark and Light Antigravity themes (overrides Tailwind v4 `--color-*` foreground tokens so chat text stays crisp on frosted glass).
   - Wallpaper and translucency tokens are scoped exclusively to the chat view and left sidebar—never polluting global `:root`/`body` tokens—so other plugins (such as Usage Monitor) keep their crisp native opaque panels and popovers.
   - Clean chat header by default (all settings live in the **Wallpaper Studio** sidecar panel).
8. **Built-in GitHub Update Checker & Local Updater**:
   - Checks `https://github.com/LeurDeLis/agy-wallpaper-studio` via rate-limit-free **Git Smart HTTP + Raw** endpoints (with optional HTTP proxy support).
   - Supports safe Git fast-forward updates (blocks dirty worktrees to protect local edits) and pure Node.js ZIP archive updates for non-Git installs, followed by automatic backend restart.
9. **One-Click Native Restore**: Click **Restore** at any time to remove all injected layers and styles and return 100% to the stock Antigravity UI.

---

## MCP Tools

The bundled `wallpaper-studio_host` MCP server exposes natural-language tools:

- `wallpaper_get_state` — Inspect active wallpaper, accent color, presets, and detected desktop wallpapers
- `wallpaper_set_path` — Apply a local image/video path, Wallpaper Engine folder, or `scene.pkg`
- `wallpaper_use_desktop` — Detect and apply the current desktop wallpaper (optional `monitor`)
- `wallpaper_set_accent` — Set a custom accent (`#f48fb1`) or pass `"auto"` to restore auto extraction
- `wallpaper_apply_or_restore` — Switch presets, tweak `alpha` / `wallpaperBlur` / `dim` / `ambientEffect` / `videoPlaybackRate`, or restore native UI
- `wallpaper_check_update` — Check GitHub for updates or apply a local update (`action: "check" | "apply"`)
- `wallpaper_open_studio` — Return current status and local bridge panel URL

---

## Project Structure

```text
agy-wallpaper-studio/
├── plugin.json                        # Antigravity plugin manifest
├── mcp_config.json                    # MCP host entrypoint (${PLUGIN_ROOT} / ${PLUGIN_DATA})
├── README.md / README.en.md           # Chinese (default) & English documentation
├── assets/
│   ├── logo.svg                       # Plugin icon
│   ├── screenshots/                   # Live screenshots for all 9 built-in wallpapers
│   └── wallpapers/                    # 9 built-in wallpapers (6 static + 3 live videos & posters)
├── scripts/
│   └── install-plugin.mjs             # Local dev mount/unmount script
├── sidecars/panel/
│   ├── sidecar.json                   # Sidecar panel manifest
│   ├── main.mjs                       # Official SidecarApp entrypoint (with hot-restart on code change)
│   ├── mcp-entry.mjs                  # MCP Stdio server & tools
│   ├── bridge-daemon.mjs              # Standalone daemon (shares config/lease & dynamically yields when Sidecar is active)
│   ├── studio.html                    # Control panel UI (synced to active accent color)
│   └── backend/                       # Config, PKG/TEX/LZ4/DXT decoder, sources, palette, CDP, updater, loopback bridge
└── core/
    ├── theme_runtime.js               # Live chat theme, video playback, and Canvas ambient FX runtime
    └── palette.py                     # Optional high-precision HSV palette extractor (Pillow)
```

---

## Troubleshooting

- **Panel UI still shows an older view after updating?**  
  Click the **`↻`** refresh button in the top-right header of the **Wallpaper Studio** panel, or close and reopen the tab.
- **Update check times out on a restricted network?**  
  Enter your local HTTP proxy URL (e.g. `http://127.0.0.1:7897`) in section **5. Plugin Settings & GitHub Update** and click Check Update again.
- **How to restore or uninstall?**  
  Click **Restore** in the panel to immediately revert to the native UI, or disable/uninstall `wallpaper-studio` in **Customizations / Plugins**.

---

## Changelog

- **v1.1.4**: Fixed wallpaper reverting to the first built-in wallpaper after restarting Antigravity—unified Sidecar, MCP, and daemon data directories with a shared cross-process lease, atomic JSON writes, dynamic daemon yielding, and DOM wallpaper ID / stale-port self-healing (with automatic one-time migration from legacy `plugin_data`).
- **v1.1.3**: Full Light-Mode Antigravity compatibility (overrides Tailwind v4 `--color-*` foreground tokens and ensures crisp light text).
- **v1.1.2**: Unified the Readability Card into a single frosted glass card per AI turn without nested boxes.
- **v1.1.1**: Always bind a dedicated companion bridge in the Sidecar to prevent stale ports after restarts.
- **v1.1.0**: 9 curated built-in wallpapers (live videos + ambient FX), full `scene.pkg`/video/web wallpaper support, dual readability toggles, strict plugin isolation, and built-in GitHub updater.
