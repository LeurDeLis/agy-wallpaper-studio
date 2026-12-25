"""Command-line entrypoint for Antigravity Wallpaper Studio plugin."""

from __future__ import annotations

import argparse
import json
import os
import sys

PLUGIN_DIR = os.path.dirname(os.path.abspath(__file__))
if PLUGIN_DIR not in sys.path:
    sys.path.insert(0, PLUGIN_DIR)

from core.manager import (
    apply_all,
    capture_screenshot,
    load_config,
    restore_all,
    set_wallpaper,
    status,
    switch_preset,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Antigravity 壁纸主题插件 CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_apply = sub.add_parser("apply", help="一键应用/刷新壁纸主题")
    p_apply.add_argument("--preset", choices=["v1", "v2", "v3"])
    p_apply.add_argument("--alpha", type=int)
    p_apply.add_argument("--dim", type=int)
    p_apply.add_argument("--brightness", type=int)

    sub.add_parser("restore", help="一键还原 Antigravity 原生界面")

    p_preset = sub.add_parser("preset", help="一键切换主题方案 (v1/v2/v3)")
    p_preset.add_argument("name", choices=["v1", "v2", "v3"])

    sub.add_parser("cycle", help="循环切换下一套主题方案 (v1 -> v2 -> v3)")

    p_wp = sub.add_parser("wallpaper", help="一键更换壁纸文件或 Wallpaper Engine 目录")
    p_wp.add_argument("path")

    sub.add_parser("status", help="查看实时连接与注入状态")

    p_shot = sub.add_parser("screenshot", help="截取当前 Antigravity 窗口画面")
    p_shot.add_argument("output")

    args = parser.parse_args()

    if args.cmd == "apply":
        updates = {}
        if args.preset is not None:
            updates["preset"] = args.preset
        if args.alpha is not None:
            updates["alpha"] = args.alpha
        if args.dim is not None:
            updates["dim"] = args.dim
        if args.brightness is not None:
            updates["brightness"] = args.brightness
        res = apply_all(updates or None)
    elif args.cmd == "restore":
        res = restore_all()
    elif args.cmd == "preset":
        res = switch_preset(args.name)
    elif args.cmd == "cycle":
        cur = load_config().get("preset", "v2")
        order = ["v1", "v2", "v3"]
        nxt = order[(order.index(cur) + 1) % len(order)] if cur in order else "v2"
        res = switch_preset(nxt)
    elif args.cmd == "wallpaper":
        res = set_wallpaper(args.path)
    elif args.cmd == "status":
        res = status()
    elif args.cmd == "screenshot":
        out = capture_screenshot(args.output)
        res = {"ok": True, "path": out}
    else:
        return 1

    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
