"""Core controller for Antigravity Wallpaper Studio plugin."""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import shutil
from typing import Any

from .cdp import evaluate_all, list_page_targets, SimpleWS
from .palette import analyze_wallpaper, extract_from_wallpaper_engine_dir

PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(PLUGIN_DIR, "config.json")
WALLPAPER_DIR = os.path.join(PLUGIN_DIR, "assets", "wallpapers")
RUNTIME_JS_PATH = os.path.join(PLUGIN_DIR, "core", "theme_runtime.js")

DEFAULT_CONFIG: dict[str, Any] = {
    "enabled": True,
    "preset": "v2",
    "alpha": 18,
    "dim": 0,
    "brightness": 106,
    "adaptiveTint": True,
    "hudCollapsed": False,
    "wallpaper": "empress-of-grace.jpg",
    "watch": False,
}

PRESET_DEFAULTS = {
    "v1": {"label": "方案一 · 金镜留白（侧移避颜）", "alpha": 76, "dim": 0, "brightness": 102},
    "v2": {"label": "方案二 · 琥珀浮窗（亮透居中）", "alpha": 18, "dim": 0, "brightness": 106},
    "v3": {"label": "方案三 · 玄茶玉金（护眼对比）", "alpha": 86, "dim": 6, "brightness": 96},
}


def load_config() -> dict[str, Any]:
    cfg = dict(DEFAULT_CONFIG)
    if os.path.isfile(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                cfg.update(data)
        except Exception:
            pass
    return cfg


def save_config(cfg: dict[str, Any]) -> None:
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def list_wallpapers() -> list[dict[str, str]]:
    os.makedirs(WALLPAPER_DIR, exist_ok=True)
    items: list[dict[str, str]] = []
    for fn in sorted(os.listdir(WALLPAPER_DIR)):
        if fn.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
            full = os.path.join(WALLPAPER_DIR, fn)
            items.append({"id": fn, "name": fn, "path": full})
    return items


def resolve_wallpaper_path(wallpaper_id_or_path: str) -> str:
    if os.path.isfile(wallpaper_id_or_path):
        return os.path.abspath(wallpaper_id_or_path)
    candidate = os.path.join(WALLPAPER_DIR, wallpaper_id_or_path)
    if os.path.isfile(candidate):
        return os.path.abspath(candidate)
    fallback = os.path.join(WALLPAPER_DIR, "empress-of-grace.jpg")
    if os.path.isfile(fallback):
        return os.path.abspath(fallback)
    items = list_wallpapers()
    if items:
        return items[0]["path"]
    raise FileNotFoundError(f"找不到壁纸文件: {wallpaper_id_or_path}")


def _to_data_url(image_path: str) -> str:
    mime, _ = mimetypes.guess_type(image_path)
    if not mime:
        mime = "image/jpeg"
    with open(image_path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def import_wallpaper(source_path: str) -> str:
    """Import a local image file or Wallpaper Engine folder into assets/wallpapers."""
    os.makedirs(WALLPAPER_DIR, exist_ok=True)
    if os.path.isdir(source_path):
        extracted = extract_from_wallpaper_engine_dir(source_path, WALLPAPER_DIR)
        return os.path.basename(extracted)
    if not os.path.isfile(source_path):
        raise FileNotFoundError(f"路径不存在: {source_path}")
    raw_name = os.path.basename(source_path)
    stem, ext = os.path.splitext(raw_name)
    safe_stem = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fff]+", "_", stem).strip("_") or "wallpaper"
    ext = ext.lower() if ext.lower() in (".jpg", ".jpeg", ".png", ".webp") else ".jpg"
    target_name = f"{safe_stem}{ext}"
    target_path = os.path.join(WALLPAPER_DIR, target_name)
    if os.path.abspath(source_path) != os.path.abspath(target_path):
        shutil.copy2(source_path, target_path)
    return target_name


def delete_wallpaper(filename: str) -> bool:
    if filename == "empress-of-grace.jpg":
        return False
    target = os.path.join(WALLPAPER_DIR, os.path.basename(filename))
    if os.path.isfile(target):
        os.remove(target)
        return True
    return False


def build_injection_script(cfg: dict[str, Any] | None = None) -> tuple[str, dict[str, Any], dict[str, Any]]:
    conf = dict(load_config())
    if cfg:
        conf.update(cfg)
    wp_path = resolve_wallpaper_path(conf.get("wallpaper", "empress-of-grace.jpg"))
    palette = analyze_wallpaper(wp_path)
    data_url = _to_data_url(wp_path)
    with open(RUNTIME_JS_PATH, "r", encoding="utf-8") as f:
        tpl = f.read()
    js = (
        tpl.replace("__WP_URL__", json.dumps(data_url))
        .replace("__CONFIG_JSON__", json.dumps(conf, ensure_ascii=False))
        .replace("__PALETTE_JSON__", json.dumps(palette, ensure_ascii=False))
        .replace("__BRIDGE_JSON__", "{}")
    )
    return js, conf, palette


def apply_all(cfg_updates: dict[str, Any] | None = None) -> dict[str, Any]:
    conf = load_config()
    conf["enabled"] = True
    if cfg_updates:
        conf.update(cfg_updates)
    save_config(conf)
    js, final_conf, palette = build_injection_script(conf)
    port, results = evaluate_all(js, await_promise=True)
    return {"ok": True, "port": port, "config": final_conf, "palette": palette, "targets": results}


def switch_preset(preset_key: str) -> dict[str, Any]:
    if preset_key not in PRESET_DEFAULTS:
        raise ValueError(f"不支持的预设方案: {preset_key}")
    p = PRESET_DEFAULTS[preset_key]
    return apply_all({
        "preset": preset_key,
        "alpha": p["alpha"],
        "dim": p["dim"],
        "brightness": p["brightness"],
    })


def set_wallpaper(source_path_or_id: str) -> dict[str, Any]:
    if os.path.exists(source_path_or_id) and not (
        os.path.dirname(os.path.abspath(source_path_or_id)) == os.path.abspath(WALLPAPER_DIR)
    ):
        wp_id = import_wallpaper(source_path_or_id)
    else:
        wp_id = os.path.basename(source_path_or_id)
    return apply_all({"wallpaper": wp_id})


def restore_all() -> dict[str, Any]:
    conf = load_config()
    conf["enabled"] = False
    save_config(conf)
    js = "typeof window.__agyWpCleanup === 'function' ? window.__agyWpCleanup(true) : 'not_injected'"
    port, results = evaluate_all(js, await_promise=False)
    return {"ok": True, "port": port, "targets": results}


def status() -> dict[str, Any]:
    conf = load_config()
    try:
        js = (
            "(() => ({ injected: !!document.getElementById('agy-wp-root'), "
            "hasHud: !!document.getElementById('agy-wp-hud'), "
            "manuallyDisabled: localStorage.getItem('agy_wp_disabled_manually') === '1', "
            "saved: localStorage.getItem('agy_wp_plugin_state_v1') }))()"
        )
        port, results = evaluate_all(js, await_promise=False)
        return {"connected": True, "port": port, "config": conf, "targets": results}
    except Exception as exc:
        return {"connected": False, "error": str(exc), "config": conf, "targets": []}


def capture_screenshot(output_png: str) -> str:
    _, pages = list_page_targets()
    if not pages:
        raise RuntimeError("未找到 Antigravity 聊天页面")
    target = next((p for p in pages if "/c/" in p.get("url", "")), pages[0])
    ws = SimpleWS(target["webSocketDebuggerUrl"])
    try:
        shot = ws.call(1, "Page.captureScreenshot", {"format": "png"})
        data = base64.b64decode(shot["data"])
        with open(output_png, "wb") as f:
            f.write(data)
        return output_png
    finally:
        ws.close()
