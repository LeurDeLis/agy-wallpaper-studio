"""Desktop Plugin Studio GUI for Antigravity Wallpaper Studio."""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import time
import tkinter as tk
from tkinter import filedialog, messagebox

from PIL import Image, ImageTk

PLUGIN_DIR = os.path.dirname(os.path.abspath(__file__))
if PLUGIN_DIR not in sys.path:
    sys.path.insert(0, PLUGIN_DIR)

from core.manager import (
    PRESET_DEFAULTS,
    apply_all,
    delete_wallpaper,
    import_wallpaper,
    list_wallpapers,
    load_config,
    restore_all,
    save_config,
    set_wallpaper,
    status,
    switch_preset,
)


BG = "#120c07"
BG_CARD = "#1c120b"
BG_BTN = "#2b1b10"
BG_ACCENT = "#d69e52"
FG = "#fcf4e8"
FG_MUTED = "#c8b397"
BORDER = "#5a3d24"


class StudioApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("Antigravity 壁纸主题插件")
        self.root.geometry("520x660")
        self.root.minsize(480, 600)
        self.root.configure(bg=BG)

        self.cfg = load_config()
        self.thumbs: list[ImageTk.PhotoImage] = []
        self.watch_running = bool(self.cfg.get("watch", False))
        self._apply_timer: str | None = None

        self._build_ui()
        self.refresh_gallery()
        self.refresh_status()
        self._start_watchdog_loop()

    def _build_ui(self) -> None:
        header = tk.Frame(self.root, bg=BG, padx=16, pady=12)
        header.pack(fill="x")
        tk.Label(
            header,
            text="Antigravity 壁纸主题插件",
            font=("Microsoft YaHei UI", 14, "bold"),
            fg="#f8d89c",
            bg=BG,
        ).pack(side="left")

        self.status_lbl = tk.Label(
            header,
            text="检测连接中...",
            font=("Microsoft YaHei UI", 9),
            fg=FG_MUTED,
            bg=BG,
        )
        self.status_lbl.pack(side="right")

        # Main Quick Actions
        act_card = tk.Frame(self.root, bg=BG_CARD, highlightbackground=BORDER, highlightthickness=1, padx=12, pady=12)
        act_card.pack(fill="x", padx=16, pady=(0, 10))

        row1 = tk.Frame(act_card, bg=BG_CARD)
        row1.pack(fill="x", pady=(0, 8))

        self._btn(row1, "✨ 一键应用 / 刷新主题", self.on_apply, primary=True).pack(side="left", fill="x", expand=True, padx=(0, 6))
        self._btn(row1, "🔄 一键还原原生界面", self.on_restore, danger=True).pack(side="left", fill="x", expand=True)

        row2 = tk.Frame(act_card, bg=BG_CARD)
        row2.pack(fill="x")
        self._btn(row2, "🖼️ 选择图片换壁纸", self.on_pick_image).pack(side="left", fill="x", expand=True, padx=(0, 6))
        self._btn(row2, "📦 导入 Wallpaper Engine 目录", self.on_pick_we_dir).pack(side="left", fill="x", expand=True)

        # Presets Section
        pre_card = tk.Frame(self.root, bg=BG_CARD, highlightbackground=BORDER, highlightthickness=1, padx=12, pady=10)
        pre_card.pack(fill="x", padx=16, pady=(0, 10))
        tk.Label(pre_card, text="主题方案预设（点击一键切换）", font=("Microsoft YaHei UI", 10, "bold"), fg="#f3d293", bg=BG_CARD).pack(anchor="w", pady=(0, 6))

        self.preset_btns: dict[str, tk.Button] = {}
        p_row = tk.Frame(pre_card, bg=BG_CARD)
        p_row.pack(fill="x")
        for idx, (k, info) in enumerate(PRESET_DEFAULTS.items()):
            b = self._btn(p_row, info["label"].split("（")[0], lambda key=k: self.on_preset(key))
            b.pack(side="left", fill="x", expand=True, padx=(0 if idx == 0 else 6, 0))
            self.preset_btns[k] = b

        # Live Sliders
        sld_card = tk.Frame(self.root, bg=BG_CARD, highlightbackground=BORDER, highlightthickness=1, padx=12, pady=10)
        sld_card.pack(fill="x", padx=16, pady=(0, 10))

        self.alpha_var = tk.IntVar(value=int(self.cfg.get("alpha", 18)))
        self.bri_var = tk.IntVar(value=int(self.cfg.get("brightness", 106)))
        self.dim_var = tk.IntVar(value=int(self.cfg.get("dim", 0)))
        self.adapt_var = tk.BooleanVar(value=bool(self.cfg.get("adaptiveTint", True)))
        self.watch_var = tk.BooleanVar(value=bool(self.cfg.get("watch", False)))

        self._slider(sld_card, "气泡浓度", self.alpha_var, 5, 95, "%")
        self._slider(sld_card, "壁纸亮度", self.bri_var, 80, 130, "%")
        self._slider(sld_card, "背景压暗", self.dim_var, 0, 45, "%")

        chk_row = tk.Frame(sld_card, bg=BG_CARD)
        chk_row.pack(fill="x", pady=(6, 0))
        tk.Checkbutton(
            chk_row,
            text="更换壁纸时自动提取高亮与玻璃底色",
            variable=self.adapt_var,
            command=self._schedule_apply,
            bg=BG_CARD, fg=FG, selectcolor=BG, activebackground=BG_CARD, activeforeground=FG,
            font=("Microsoft YaHei UI", 9),
        ).pack(side="left")

        # Gallery Card
        gal_card = tk.Frame(self.root, bg=BG_CARD, highlightbackground=BORDER, highlightthickness=1, padx=12, pady=10)
        gal_card.pack(fill="both", expand=True, padx=16, pady=(0, 10))
        gal_hdr = tk.Frame(gal_card, bg=BG_CARD)
        gal_hdr.pack(fill="x", pady=(0, 6))
        tk.Label(gal_hdr, text="已收藏壁纸库（单击即换）", font=("Microsoft YaHei UI", 10, "bold"), fg="#f3d293", bg=BG_CARD).pack(side="left")
        tk.Label(gal_hdr, text=f"当前: {self.cfg.get('wallpaper', '')}", font=("Microsoft YaHei UI", 9), fg=FG_MUTED, bg=BG_CARD).pack(side="right")
        self.cur_wp_lbl = gal_hdr.winfo_children()[-1]

        canvas = tk.Canvas(gal_card, bg=BG_CARD, highlightthickness=0)
        scroll = tk.Scrollbar(gal_card, orient="vertical", command=canvas.yview)
        self.gal_inner = tk.Frame(canvas, bg=BG_CARD)
        self.gal_inner.bind("<Configure>", lambda e: canvas.configure(scrollregion=canvas.bbox("all")))
        canvas.create_window((0, 0), window=self.gal_inner, anchor="nw")
        canvas.configure(yscrollcommand=scroll.set)
        canvas.pack(side="left", fill="both", expand=True)
        scroll.pack(side="right", fill="y")

        # Footer
        foot = tk.Frame(self.root, bg=BG, padx=16, pady=8)
        foot.pack(fill="x")
        tk.Checkbutton(
            foot,
            text="守护模式（打开新窗口/重启后自动应用）",
            variable=self.watch_var,
            command=self.on_toggle_watch,
            bg=BG, fg=FG_MUTED, selectcolor=BG_CARD, activebackground=BG, activeforeground=FG,
            font=("Microsoft YaHei UI", 9),
        ).pack(side="left")
        self._btn(foot, "📌 生成桌面快捷方式", self.on_create_shortcut).pack(side="right")
        self._update_preset_highlight()

    def _btn(self, parent, text: str, cmd, primary: bool = False, danger: bool = False) -> tk.Button:
        bg = "#7d4b1e" if primary else ("#59251f" if danger else BG_BTN)
        fg = "#fff8ee"
        b = tk.Button(
            parent,
            text=text,
            command=cmd,
            bg=bg,
            fg=fg,
            activebackground="#9b5f27" if primary else "#3d2616",
            activeforeground="#ffffff",
            relief="flat",
            bd=0,
            padx=10,
            pady=7,
            cursor="hand2",
            font=("Microsoft YaHei UI", 9, "bold" if primary else "normal"),
            highlightthickness=1,
            highlightbackground=BORDER,
        )
        return b

    def _slider(self, parent, label: str, var: tk.IntVar, lo: int, hi: int, suffix: str) -> None:
        row = tk.Frame(parent, bg=BG_CARD)
        row.pack(fill="x", pady=2)
        tk.Label(row, text=label, width=9, anchor="w", fg=FG, bg=BG_CARD, font=("Microsoft YaHei UI", 9)).pack(side="left")
        val_lbl = tk.Label(row, text=f"{var.get()}{suffix}", width=5, anchor="e", fg="#f8d89c", bg=BG_CARD, font=("Microsoft YaHei UI", 9))
        val_lbl.pack(side="right")
        sc = tk.Scale(
            row,
            from_=lo,
            to=hi,
            orient="horizontal",
            variable=var,
            showvalue=False,
            bg=BG_CARD,
            fg=FG,
            troughcolor="#2a1c12",
            activebackground=BG_ACCENT,
            highlightthickness=0,
            bd=0,
            command=lambda _v, l=val_lbl, v=var, s=suffix: (l.config(text=f"{v.get()}{s}"), self._schedule_apply()),
        )
        sc.pack(side="left", fill="x", expand=True, padx=6)

    def _schedule_apply(self) -> None:
        if self._apply_timer is not None:
            self.root.after_cancel(self._apply_timer)
        self._apply_timer = self.root.after(220, self.on_apply)

    def _update_preset_highlight(self) -> None:
        cur = self.cfg.get("preset", "v2")
        for k, b in self.preset_btns.items():
            b.configure(bg="#8d5624" if k == cur else BG_BTN)

    def on_apply(self) -> None:
        self._apply_timer = None
        try:
            res = apply_all({
                "preset": self.cfg.get("preset", "v2"),
                "alpha": self.alpha_var.get(),
                "brightness": self.bri_var.get(),
                "dim": self.dim_var.get(),
                "adaptiveTint": self.adapt_var.get(),
                "wallpaper": self.cfg.get("wallpaper", "empress-of-grace.jpg"),
            })
            self.cfg = res["config"]
            self._update_preset_highlight()
            self.status_lbl.config(text=f"已应用 {self.cfg['preset'].upper()}（端口 {res['port']}）", fg="#8ee5be")
        except Exception as exc:
            self.status_lbl.config(text=f"应用失败: {exc}", fg="#f69c8e")

    def on_restore(self) -> None:
        try:
            res = restore_all()
            self.cfg["enabled"] = False
            self.status_lbl.config(text=f"已一键还原原生界面（端口 {res['port']}）", fg="#f3d293")
        except Exception as exc:
            self.status_lbl.config(text=f"还原失败: {exc}", fg="#f69c8e")

    def on_preset(self, key: str) -> None:
        try:
            res = switch_preset(key)
            self.cfg = res["config"]
            self.alpha_var.set(self.cfg["alpha"])
            self.bri_var.set(self.cfg["brightness"])
            self.dim_var.set(self.cfg["dim"])
            self._update_preset_highlight()
            self.status_lbl.config(text=f"已切换 {key.upper()}（端口 {res['port']}）", fg="#8ee5be")
        except Exception as exc:
            self.status_lbl.config(text=f"切换失败: {exc}", fg="#f69c8e")

    def on_pick_image(self) -> None:
        path = filedialog.askopenfilename(
            title="选择壁纸图片",
            filetypes=[("图片文件", "*.jpg *.jpeg *.png *.webp"), ("所有文件", "*.*")],
        )
        if not path:
            return
        try:
            res = set_wallpaper(path)
            self.cfg = res["config"]
            self.refresh_gallery()
            self.status_lbl.config(text=f"已更换壁纸: {self.cfg['wallpaper']}", fg="#8ee5be")
        except Exception as exc:
            messagebox.showerror("换壁纸失败", str(exc))

    def on_pick_we_dir(self) -> None:
        folder = filedialog.askdirectory(
            title="选择 Wallpaper Engine 壁纸目录（含 scene.pkg / 图片）",
            initialdir=r"D:\0APP\Steam\steamapps\workshop\content\431960",
        )
        if not folder:
            return
        try:
            name = import_wallpaper(folder)
            res = set_wallpaper(name)
            self.cfg = res["config"]
            self.refresh_gallery()
            self.status_lbl.config(text=f"已导入并应用: {name}", fg="#8ee5be")
        except Exception as exc:
            messagebox.showerror("导入失败", str(exc))

    def on_toggle_watch(self) -> None:
        self.watch_running = bool(self.watch_var.get())
        self.cfg["watch"] = self.watch_running
        save_config(self.cfg)

    def on_create_shortcut(self) -> None:
        desktop = os.path.join(os.path.expanduser("~"), "Desktop")
        lnk = os.path.join(desktop, "Antigravity 壁纸插件.lnk")
        target = os.path.join(PLUGIN_DIR, "打开壁纸插件面板.bat")
        ps = (
            f"$s=(New-Object -COM WScript.Shell).CreateShortcut('{lnk}');"
            f"$s.TargetPath='{target}';"
            f"$s.WorkingDirectory='{PLUGIN_DIR}';"
            f"$s.WindowStyle=7;$s.Save()"
        )
        try:
            subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True)
            messagebox.showinfo("已创建", f"桌面快捷方式已生成：\n{lnk}")
        except Exception as exc:
            messagebox.showerror("创建失败", str(exc))

    def refresh_gallery(self) -> None:
        for child in self.gal_inner.winfo_children():
            child.destroy()
        self.thumbs.clear()
        items = list_wallpapers()
        cur = self.cfg.get("wallpaper", "")
        self.cur_wp_lbl.config(text=f"当前: {cur}")

        cols = 2
        for idx, item in enumerate(items):
            r, c = divmod(idx, cols)
            is_cur = item["id"] == cur
            card = tk.Frame(
                self.gal_inner,
                bg="#28180e" if is_cur else "#160e08",
                highlightbackground=BG_ACCENT if is_cur else BORDER,
                highlightthickness=2 if is_cur else 1,
                padx=6,
                pady=6,
            )
            card.grid(row=r, column=c, padx=6, pady=6, sticky="nsew")
            self.gal_inner.grid_columnconfigure(c, weight=1)

            try:
                with Image.open(item["path"]) as im:
                    im = im.convert("RGB")
                    im.thumbnail((200, 112), Image.Resampling.BILINEAR)
                    tk_img = ImageTk.PhotoImage(im)
                self.thumbs.append(tk_img)
                img_lbl = tk.Label(card, image=tk_img, bg="#140b06", cursor="hand2")
                img_lbl.pack(fill="x")
                img_lbl.bind("<Button-1>", lambda _e, wp=item["id"]: self._select_gallery(wp))
            except Exception:
                pass

            bottom = tk.Frame(card, bg=card["bg"])
            bottom.pack(fill="x", pady=(4, 0))
            name_lbl = tk.Label(bottom, text=item["name"], fg=FG, bg=card["bg"], font=("Microsoft YaHei UI", 8), anchor="w")
            name_lbl.pack(side="left", fill="x", expand=True)
            name_lbl.bind("<Button-1>", lambda _e, wp=item["id"]: self._select_gallery(wp))
            if item["id"] != "empress-of-grace.jpg":
                tk.Button(
                    bottom,
                    text="删",
                    command=lambda wp=item["id"]: self._delete_gallery(wp),
                    bg="#49201a", fg="#ffb4a8", bd=0, padx=4, pady=0, cursor="hand2",
                    font=("Microsoft YaHei UI", 8),
                ).pack(side="right")

    def _select_gallery(self, wp_id: str) -> None:
        res = set_wallpaper(wp_id)
        self.cfg = res["config"]
        self.refresh_gallery()
        self.status_lbl.config(text=f"已切换壁纸: {wp_id}", fg="#8ee5be")

    def _delete_gallery(self, wp_id: str) -> None:
        delete_wallpaper(wp_id)
        if self.cfg.get("wallpaper") == wp_id:
            self.cfg["wallpaper"] = "empress-of-grace.jpg"
            save_config(self.cfg)
        self.refresh_gallery()

    def refresh_status(self) -> None:
        st = status()
        if st.get("connected"):
            injected = any(t.get("ok") and (t.get("value") or {}).get("injected") for t in st.get("targets", []))
            if injected:
                self.status_lbl.config(text=f"在线已注入（端口 {st['port']}）", fg="#8ee5be")
            else:
                self.status_lbl.config(text=f"已连接原生界面（端口 {st['port']}）", fg="#f3d293")
        else:
            self.status_lbl.config(text="未检测到 Antigravity 客户端", fg="#d79e88")

    def _start_watchdog_loop(self) -> None:
        def worker():
            while True:
                time.sleep(2.5)
                if not self.watch_running:
                    continue
                conf = load_config()
                if not conf.get("enabled", True):
                    continue
                try:
                    st = status()
                    if not st.get("connected"):
                        continue
                    need_inject = False
                    for t in st.get("targets", []):
                        val = t.get("value") if t.get("ok") else None
                        if val and (not val.get("injected")) and (not val.get("manuallyDisabled")):
                            need_inject = True
                    if need_inject:
                        apply_all()
                        self.root.after(0, self.refresh_status)
                except Exception:
                    pass

        threading.Thread(target=worker, daemon=True).start()


def main() -> None:
    root = tk.Tk()
    StudioApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
