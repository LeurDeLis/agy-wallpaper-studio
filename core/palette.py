"""Wallpaper luminance & accent palette analyzer + Wallpaper Engine scene.pkg image extractor."""

from __future__ import annotations

import colorsys
import math
import os
import re
import struct
from PIL import Image


def _clamp_rgb(r: float, g: float, b: float) -> tuple[int, int, int]:
    return (
        max(0, min(255, int(round(r)))),
        max(0, min(255, int(round(g)))),
        max(0, min(255, int(round(b)))),
    )


def analyze_wallpaper(image_path: str) -> dict:
    """Analyze region luminance and harmonious accent/tint colors from any wallpaper."""
    with Image.open(image_path) as im:
        rgb = im.convert("RGB")
        img_w, img_h = rgb.size
        thumb = rgb.resize((160, max(90, int(160 * img_h / max(1, img_w)))), Image.Resampling.BILINEAR)

    tw, th = thumb.size
    pixels = list(thumb.getdata())

    def region_stats(x0_r: float, y0_r: float, x1_r: float, y1_r: float) -> float:
        x0, x1 = int(x0_r * tw), max(int(x0_r * tw) + 1, int(x1_r * tw))
        y0, y1 = int(y0_r * th), max(int(y0_r * th) + 1, int(y1_r * th))
        total = 0.0
        count = 0
        for y in range(y0, min(th, y1)):
            row_off = y * tw
            for x in range(x0, min(tw, x1)):
                r, g, b = pixels[row_off + x]
                total += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0
                count += 1
        return total / max(1, count)

    left_luma = region_stats(0.0, 0.0, 0.18, 1.0)
    center_luma = region_stats(0.24, 0.15, 0.78, 0.85)
    bottom_left_luma = region_stats(0.0, 0.65, 0.18, 1.0)

    # Extract dominant vibrant accent hue via 36-bin circular hue histogram
    bins = [0.0] * 36
    sat_sums = [0.0] * 36
    dark_sum = [0.0, 0.0, 0.0]
    dark_w = 0.0

    for r, g, b in pixels:
        rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
        h_val, s_val, v_val = colorsys.rgb_to_hsv(rf, gf, bf)
        if 0.22 < v_val < 0.98 and s_val > 0.24:
            w = (s_val ** 1.8) * (0.35 + v_val)
            idx = int(h_val * 36) % 36
            bins[idx] += w
            sat_sums[idx] += s_val * w
        if v_val < 0.42:
            dw = 0.45 - v_val
            dark_sum[0] += r * dw
            dark_sum[1] += g * dw
            dark_sum[2] += b * dw
            dark_w += dw

    total_bin_w = sum(bins)
    if total_bin_w > 0:
        smooth = [bins[(i - 1) % 36] * 0.25 + bins[i] + bins[(i + 1) % 36] * 0.25 for i in range(36)]
        best = max(range(36), key=lambda i: smooth[i])
        sx = sy = sw = ssum = 0.0
        for d in (-1, 0, 1):
            i = (best + d) % 36
            ang = ((i + 0.5) / 36.0) * 2.0 * math.pi
            w = bins[i]
            sx += math.cos(ang) * w
            sy += math.sin(ang) * w
            sw += w
            ssum += sat_sums[i]
        ah = (math.atan2(sy, sx) / (2.0 * math.pi)) % 1.0 if sw > 0 else 0.088
        asat = (ssum / sw) if sw > 0 else 0.50
        out_sat = min(0.68, max(0.42, asat * 0.85))
        lr, lg, lb = colorsys.hsv_to_rgb(ah, out_sat, 0.96)
        accent_rgb = _clamp_rgb(lr * 255, lg * 255, lb * 255)
    else:
        ah = 0.088
        accent_rgb = (243, 180, 118)

    if dark_w > 0:
        dr, dg, db = (c / dark_w for c in dark_sum)
        dh, dsat, _ = colorsys.rgb_to_hsv(dr / 255.0, dg / 255.0, db / 255.0)
        # When dark regions are near-achromatic (pure black/charcoal), harmonize glass tint with accent hue
        if dsat < 0.22:
            dh = ah
            dsat = 0.38
        b_r, b_g, b_b = colorsys.hsv_to_rgb(dh, min(0.62, max(0.32, dsat)), 0.085)
        base_dark = _clamp_rgb(b_r * 255, b_g * 255, b_b * 255)
        u_r, u_g, u_b = colorsys.hsv_to_rgb(dh, min(0.68, max(0.40, dsat)), 0.30)
        user_rgb = _clamp_rgb(u_r * 255, u_g * 255, u_b * 255)
    else:
        b_r, b_g, b_b = colorsys.hsv_to_rgb(ah, 0.42, 0.085)
        base_dark = _clamp_rgb(b_r * 255, b_g * 255, b_b * 255)
        u_r, u_g, u_b = colorsys.hsv_to_rgb(ah, 0.48, 0.30)
        user_rgb = _clamp_rgb(u_r * 255, u_g * 255, u_b * 255)

    # Recommend dim based on center brightness (preserve default 0 when user prefers bright)
    rec_dim = 0 if center_luma < 0.55 else 12

    return {
        "width": img_w,
        "height": img_h,
        "leftLuma": round(left_luma, 3),
        "centerLuma": round(center_luma, 3),
        "bottomLeftLuma": round(bottom_left_luma, 3),
        "accentRgb": f"{accent_rgb[0]}, {accent_rgb[1]}, {accent_rgb[2]}",
        "baseDarkRgb": f"{base_dark[0]}, {base_dark[1]}, {base_dark[2]}",
        "userRgb": f"{user_rgb[0]}, {user_rgb[1]}, {user_rgb[2]}",
        "recommendedDim": rec_dim,
        "paletteVersion": 2,
    }


def extract_from_wallpaper_engine_dir(folder: str, output_dir: str) -> str:
    """Import a Wallpaper Engine item directory: extract largest texture from scene.pkg or preview."""
    pkg_path = os.path.join(folder, "scene.pkg")
    os.makedirs(output_dir, exist_ok=True)
    base_name = re.sub(r"[^a-zA-Z0-9_-]+", "_", os.path.basename(os.path.abspath(folder))) or "we_import"

    # Prefer direct high-res image files inside folder (non-preview/gif if better exists)
    direct_imgs = []
    for root, _, files in os.walk(folder):
        for fn in files:
            low = fn.lower()
            if low.endswith((".png", ".jpg", ".jpeg", ".webp")) and not low.startswith("preview"):
                full = os.path.join(root, fn)
                direct_imgs.append((os.path.getsize(full), full))
    if direct_imgs:
        direct_imgs.sort(reverse=True)
        src = direct_imgs[0][1]
        ext = os.path.splitext(src)[1].lower()
        out_path = os.path.join(output_dir, f"{base_name}{ext}")
        with Image.open(src) as im:
            im.save(out_path)
        return out_path

    # Parse scene.pkg TEXV textures
    if os.path.isfile(pkg_path):
        with open(pkg_path, "rb") as f:
            data = f.read()
        pos = 0
        magic_len = struct.unpack_from("<I", data, pos)[0]
        pos += 4 + magic_len
        file_count = struct.unpack_from("<I", data, pos)[0]
        pos += 4
        entries = []
        for _ in range(file_count):
            name_len = struct.unpack_from("<I", data, pos)[0]
            pos += 4
            name = data[pos : pos + name_len].decode("utf-8", errors="ignore")
            pos += name_len
            offset, size = struct.unpack_from("<II", data, pos)
            pos += 8
            entries.append((name, offset, size))
        data_start = pos
        best_img_bytes = None
        best_size = 0
        for name, offset, size in entries:
            if not name.lower().endswith(".tex"):
                continue
            blob = data[data_start + offset : data_start + offset + size]
            # Locate valid embedded JPEG/PNG headers inside TEXB payloads
            p_idx = blob.find(b"\x89PNG\r\n\x1a\n")
            if p_idx != -1 and blob[p_idx + 12 : p_idx + 16] == b"IHDR":
                iend = blob.find(b"IEND", p_idx)
                end = iend + 8 if iend != -1 and iend + 8 <= len(blob) else len(blob)
                cand = blob[p_idx:end]
                if len(cand) > best_size:
                    best_size = len(cand)
                    best_img_bytes = (cand, ".png")
                continue
            from_idx = 0
            while from_idx < len(blob) - 16:
                j_idx = blob.find(b"\xff\xd8\xff", from_idx)
                if j_idx == -1 or j_idx + 4 >= len(blob):
                    break
                if blob[j_idx + 3] in (0xE0, 0xE1, 0xE2, 0xE3, 0xE8, 0xEE, 0xDB, 0xC0, 0xC2, 0xC4, 0xFE):
                    end_idx = blob.rfind(b"\xff\xd9")
                    slice_end = end_idx + 2 if end_idx > j_idx + 32 else len(blob)
                    cand = blob[j_idx:slice_end]
                    if len(cand) > best_size and len(cand) > 4096:
                        best_size = len(cand)
                        best_img_bytes = (cand, ".jpg")
                    break
                from_idx = j_idx + 3
        if best_img_bytes:
            payload, ext = best_img_bytes
            out_path = os.path.join(output_dir, f"{base_name}{ext}")
            with open(out_path, "wb") as f:
                f.write(payload)
            return out_path

    # Fallback to preview.jpg/png
    for prev in ("preview.jpg", "preview.png", "preview.gif"):
        p = os.path.join(folder, prev)
        if os.path.isfile(p):
            out_path = os.path.join(output_dir, f"{base_name}.jpg")
            with Image.open(p) as im:
                im.convert("RGB").save(out_path, quality=94)
            return out_path

    raise RuntimeError(f"在目录中未找到可用壁纸文件: {folder}")
