/**
 * @fileoverview 壁纸来源解析：本地图片路径、Wallpaper Engine 目录/scene.pkg 原图提取、当前桌面壁纸自动读取。
 */

import { execFile } from 'node:child_process';
import { existsSync, openSync, readFileSync, readSync, closeSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { readJsonFile } from './config-store.mjs';

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif']);

function isImageFile(p) {
  return Boolean(p && IMAGE_EXTS.has(extname(p).toLowerCase()));
}

function sniffImageExt(filePath) {
  try {
    const fd = openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    readSync(fd, buf, 0, 12, 0);
    closeSync(fd);
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return '.gif';
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf.slice(8, 12).toString('ascii') === 'WEBP') return '.webp';
    if (buf[0] === 0x42 && buf[1] === 0x4d) return '.bmp';
  } catch {
    // ignore
  }
  return '.jpg';
}

/**
 * 纯 Node.js 解析 Wallpaper Engine `scene.pkg`，提取最大的嵌入 JPEG/PNG 纹理原图。
 */
export function extractImageFromScenePkg(pkgPath) {
  if (!existsSync(pkgPath)) {
    throw new Error(`scene.pkg 不存在: ${pkgPath}`);
  }
  const data = readFileSync(pkgPath);
  if (data.length < 16) {
    throw new Error(`scene.pkg 文件过小或损坏: ${pkgPath}`);
  }
  let pos = 0;
  const magicLen = data.readUInt32LE(pos);
  pos += 4;
  if (magicLen <= 0 || magicLen > 64 || pos + magicLen + 4 > data.length) {
    throw new Error(`无效的 Wallpaper Engine PKG 文件头: ${pkgPath}`);
  }
  pos += magicLen;
  const fileCount = data.readUInt32LE(pos);
  pos += 4;
  if (fileCount > 50_000) {
    throw new Error(`异常的 PKG 条目数 (${fileCount}): ${pkgPath}`);
  }

  const entries = [];
  for (let i = 0; i < fileCount; i++) {
    if (pos + 4 > data.length) break;
    const nameLen = data.readUInt32LE(pos);
    pos += 4;
    if (pos + nameLen + 8 > data.length) break;
    const name = data.subarray(pos, pos + nameLen).toString('utf8');
    pos += nameLen;
    const offset = data.readUInt32LE(pos);
    const size = data.readUInt32LE(pos + 4);
    pos += 8;
    entries.push({ name, offset, size });
  }
  const dataStart = pos;

  const jpgSig = Buffer.from([0xff, 0xd8, 0xff]);
  const validJpegMarkers = new Set([0xe0, 0xe1, 0xe2, 0xe3, 0xe8, 0xee, 0xdb, 0xc0, 0xc2, 0xc4, 0xfe]);
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webpSig = Buffer.from('RIFF', 'ascii');

  let bestBuf = null;
  let bestExt = '.jpg';
  let bestName = '';

  const findValidJpeg = (blob) => {
    let from = 0;
    while (from < blob.length - 16) {
      const idx = blob.indexOf(jpgSig, from);
      if (idx === -1 || idx + 4 >= blob.length) break;
      const marker = blob[idx + 3];
      if (validJpegMarkers.has(marker)) {
        const end = blob.lastIndexOf(Buffer.from([0xff, 0xd9]));
        const sliceEnd = end > idx + 32 ? end + 2 : blob.length;
        return blob.subarray(idx, sliceEnd);
      }
      from = idx + 3;
    }
    return null;
  };

  const considerSlice = (blob, name) => {
    let candidate = null;
    let ext = '.jpg';
    const pIdx = blob.indexOf(pngSig);
    if (pIdx !== -1 && pIdx + 24 <= blob.length && blob.subarray(pIdx + 12, pIdx + 16).toString('ascii') === 'IHDR') {
      const iend = blob.indexOf(Buffer.from('IEND', 'ascii'), pIdx);
      const end = iend !== -1 && iend + 8 <= blob.length ? iend + 8 : blob.length;
      candidate = blob.subarray(pIdx, end);
      ext = '.png';
    } else {
      const j = findValidJpeg(blob);
      if (j && j.length > 4096) {
        candidate = j;
        ext = '.jpg';
      } else {
        const wIdx = blob.indexOf(webpSig);
        if (wIdx !== -1 && wIdx + 12 <= blob.length && blob.subarray(wIdx + 8, wIdx + 12).toString('ascii') === 'WEBP') {
          candidate = blob.subarray(wIdx);
          ext = '.webp';
        }
      }
    }
    if (candidate && (!bestBuf || candidate.length > bestBuf.length)) {
      bestBuf = candidate;
      bestExt = ext;
      bestName = name;
    }
  };

  for (const entry of entries) {
    const low = entry.name.toLowerCase();
    if (!low.endsWith('.tex') && !IMAGE_EXTS.has(extname(low))) continue;
    const start = dataStart + entry.offset;
    const end = Math.min(data.length, start + entry.size);
    if (start < dataStart || start >= end) continue;
    considerSlice(data.subarray(start, end), entry.name);
  }

  if (!bestBuf) {
    throw new Error(`在 scene.pkg 中未找到嵌入 JPEG/PNG/WEBP 原图纹理: ${pkgPath}`);
  }
  // Return copy so full pkg buffer can be GC'd
  return {
    buffer: Buffer.from(bestBuf),
    ext: bestExt,
    entryName: bestName,
  };
}

function findLargestDirectImage(folder, maxDepth = 2) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || !existsSync(dir)) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const low = ent.name.toLowerCase();
        if (isImageFile(low) && !low.startsWith('preview')) {
          try {
            found.push({ size: statSync(full).size, path: full });
          } catch {
            // ignore
          }
        }
      }
    }
  };
  walk(folder, 0);
  found.sort((a, b) => b.size - a.size);
  return found[0]?.path || '';
}

function readWeProjectMeta(folder) {
  const pj = readJsonFile(join(folder, 'project.json'), null);
  if (!pj || typeof pj !== 'object') return null;
  return {
    title: String(pj.title || '').trim(),
    file: String(pj.file || '').trim(),
    preview: String(pj.preview || '').trim(),
    type: String(pj.type || '').trim(),
  };
}

/**
 * 解析任意用户输入的路径（图片文件 / `.pkg` / Wallpaper Engine 目录 / 含 `project.json` 目录）。
 * 返回可直接持久化的图片 bytes 或源文件路径与展示元数据。
 */
export function resolveWallpaperInput(inputPath) {
  let clean = String(inputPath || '').trim();
  // Strip surrounding quotes copied from Windows Explorer ("Copy as path")
  if ((clean.startsWith('"') && clean.endsWith('"')) || (clean.startsWith("'") && clean.endsWith("'"))) {
    clean = clean.slice(1, -1).trim();
  }
  if (!clean) {
    throw new Error('壁纸路径不能为空');
  }
  if (!existsSync(clean)) {
    throw new Error(`路径不存在: ${clean}`);
  }
  const abs = resolve(clean);
  const st = statSync(abs);

  // Case 1: direct image file (including extensionless TranscodedWallpaper)
  if (st.isFile() && isImageFile(abs)) {
    return {
      kind: 'file',
      sourcePath: abs,
      suggestedName: basename(abs),
      sourceType: 'path',
      label: basename(abs),
      originPath: abs,
    };
  }

  // Case 2: direct scene.pkg file
  if (st.isFile() && extname(abs).toLowerCase() === '.pkg') {
    const folder = dirname(abs);
    const meta = readWeProjectMeta(folder);
    const idSlug = basename(folder).replace(/[^a-zA-Z0-9_-]+/g, '_') || 'we_scene';
    try {
      const extracted = extractImageFromScenePkg(abs);
      return {
        kind: 'buffer',
        buffer: extracted.buffer,
        suggestedName: `we_${idSlug}${extracted.ext}`,
        sourceType: 'we',
        label: meta?.title || `WE ${idSlug}`,
        originPath: abs,
      };
    } catch {
      const prev = ['preview.jpg', 'preview.png', meta?.preview].filter(Boolean).map((p) => join(folder, p)).find(existsSync);
      if (prev) {
        return {
          kind: 'file',
          sourcePath: prev,
          suggestedName: `we_${idSlug}${sniffImageExt(prev)}`,
          sourceType: 'we',
          label: meta?.title || `WE ${idSlug} (预览图)`,
          originPath: abs,
        };
      }
      throw new Error(`无法从 scene.pkg 提取图片且未找到 preview 图: ${abs}`);
    }
  }

  // Case 3: extensionless image file (e.g. Windows TranscodedWallpaper)
  if (st.isFile()) {
    const ext = sniffImageExt(abs);
    return {
      kind: 'file',
      sourcePath: abs,
      suggestedName: `${basename(abs)}${ext}`,
      sourceType: 'path',
      label: basename(abs),
      originPath: abs,
    };
  }

  // Case 4: directory (Wallpaper Engine workshop folder or ordinary image folder)
  if (st.isDirectory()) {
    const folderSlug = basename(abs).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '_') || 'folder_wp';
    const meta = readWeProjectMeta(abs);

    // 4a. project.json points directly to an image file
    if (meta?.file) {
      const pFile = join(abs, meta.file);
      if (existsSync(pFile) && isImageFile(pFile)) {
        return {
          kind: 'file',
          sourcePath: pFile,
          suggestedName: `we_${folderSlug}${extname(pFile).toLowerCase()}`,
          sourceType: 'we',
          label: meta.title || basename(pFile),
          originPath: abs,
        };
      }
    }

    // 4b. Largest non-preview image directly inside folder
    const directImg = findLargestDirectImage(abs);
    if (directImg) {
      return {
        kind: 'file',
        sourcePath: directImg,
        suggestedName: `we_${folderSlug}${extname(directImg).toLowerCase()}`,
        sourceType: 'we',
        label: meta?.title || basename(directImg),
        originPath: abs,
      };
    }

    // 4c. scene.pkg inside folder
    const pkgPath = join(abs, 'scene.pkg');
    if (existsSync(pkgPath)) {
      const resolvedPkg = resolveWallpaperInput(pkgPath);
      return {
        ...resolvedPkg,
        originPath: abs,
      };
    }

    // 4d. preview fallback
    const prevCandidates = [meta?.preview, 'preview.jpg', 'preview.png', 'preview.webp'].filter(Boolean);
    for (const pv of prevCandidates) {
      const fullPv = join(abs, pv);
      if (existsSync(fullPv) && statSync(fullPv).isFile()) {
        return {
          kind: 'file',
          sourcePath: fullPv,
          suggestedName: `we_${folderSlug}${sniffImageExt(fullPv)}`,
          sourceType: 'we',
          label: meta?.title ? `${meta.title} (预览图)` : basename(fullPv),
          originPath: abs,
        };
      }
    }

    throw new Error(`在目录中未找到可用壁纸图片、project.json 图片或 scene.pkg: ${abs}`);
  }

  throw new Error(`不支持的壁纸路径类型: ${abs}`);
}

function execPowerShellJson(script, timeoutMs = 4500) {
  return new Promise((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null);
        const text = String(stdout || '').trim();
        if (!text) return resolve(null);
        try {
          resolve(JSON.parse(text));
        } catch {
          resolve(null);
        }
      }
    );
  });
}

function parseWeConfigWallpapers(configPath) {
  const raw = readJsonFile(configPath, null);
  if (!raw || typeof raw !== 'object') return [];
  const results = [];
  for (const [, val] of Object.entries(raw)) {
    const selected = val?.general?.wallpaperconfig?.selectedwallpapers;
    if (!selected || typeof selected !== 'object') continue;
    for (const [monitor, info] of Object.entries(selected)) {
      const rawFile = String(info?.file || '').trim();
      if (!rawFile) continue;
      const normalized = rawFile.replace(/\//g, '\\');
      if (!existsSync(normalized)) continue;
      const folder = statSync(normalized).isDirectory() ? normalized : dirname(normalized);
      const meta = readWeProjectMeta(folder);
      results.push({
        source: 'wallpaper-engine',
        monitor,
        path: normalized,
        folder,
        label: meta?.title ? `${meta.title} (${monitor})` : `Wallpaper Engine ${monitor}`,
      });
    }
    if (results.length > 0) break;
  }
  results.sort((a, b) => a.monitor.localeCompare(b.monitor));
  return results;
}

/**
 * 自动探测当前桌面壁纸：
 * Windows 下优先检测正在运行的 Wallpaper Engine 各显示器壁纸，同时附带系统静态壁纸作为候补/回退。
 */
export async function detectDesktopWallpapers() {
  const candidates = [];

  if (process.platform === 'win32') {
    const ps = [
      "$weProcs = @(Get-Process wallpaper64,wallpaper32 -ErrorAction SilentlyContinue | Where-Object { $_.Path } | ForEach-Object { $_.Path })",
      "$weReg = (Get-ItemProperty -Path 'HKCU:\\Software\\WallpaperEngine' -Name 'installPath' -ErrorAction SilentlyContinue).installPath",
      "$wpReg = (Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'WallPaper' -ErrorAction SilentlyContinue).WallPaper",
      "@{ weProcs = $weProcs; weReg = $weReg; wpReg = $wpReg } | ConvertTo-Json -Compress",
    ].join('; ');
    const info = await execPowerShellJson(ps);

    const weDirs = new Set();
    if (Array.isArray(info?.weProcs)) {
      for (const exe of info.weProcs) {
        if (exe) weDirs.add(dirname(String(exe)));
      }
    }
    if (info?.weReg) weDirs.add(String(info.weReg));

    let weRunning = Array.isArray(info?.weProcs) && info.weProcs.length > 0;
    for (const dir of weDirs) {
      const cfgPath = join(dir, 'config.json');
      if (existsSync(cfgPath)) {
        const list = parseWeConfigWallpapers(cfgPath);
        for (const item of list) {
          candidates.push({ ...item, active: weRunning });
        }
      }
    }

    const wpReg = String(info?.wpReg || '').trim();
    if (wpReg && existsSync(wpReg)) {
      candidates.push({
        source: 'windows-registry',
        monitor: 'System',
        path: wpReg,
        folder: dirname(wpReg),
        label: `Windows 系统壁纸 (${basename(wpReg)})`,
        active: !weRunning || candidates.length === 0,
      });
    }

    const transcoded = join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
    if (transcoded && existsSync(transcoded)) {
      candidates.push({
        source: 'windows-transcoded',
        monitor: 'System',
        path: transcoded,
        folder: dirname(transcoded),
        label: 'Windows 缓存桌面壁纸 (TranscodedWallpaper)',
        active: candidates.length === 0,
      });
    }
  } else if (process.platform === 'darwin') {
    const out = await new Promise((r) => {
      execFile(
        'osascript',
        ['-e', 'tell application "System Events" to get picture of desktop 1'],
        { timeout: 3000 },
        (err, stdout) => r(err ? '' : String(stdout || '').trim())
      );
    });
    if (out && existsSync(out)) {
      candidates.push({
        source: 'macos',
        monitor: 'Desktop 1',
        path: out,
        folder: dirname(out),
        label: `macOS 桌面壁纸 (${basename(out)})`,
        active: true,
      });
    }
  } else {
    const out = await new Promise((r) => {
      execFile(
        'gsettings',
        ['get', 'org.gnome.desktop.background', 'picture-uri'],
        { timeout: 3000 },
        (err, stdout) => r(err ? '' : String(stdout || '').trim().replace(/^'|'$/g, '').replace(/^file:\/\//, ''))
      );
    });
    if (out && existsSync(out)) {
      candidates.push({
        source: 'linux-gnome',
        monitor: 'Desktop',
        path: out,
        folder: dirname(out),
        label: `Linux 桌面壁纸 (${basename(out)})`,
        active: true,
      });
    }
    const home = homedir();
    const fallback = join(home, '.config', 'wallpaper');
    if (candidates.length === 0 && existsSync(fallback) && statSync(fallback).isFile()) {
      candidates.push({
        source: 'linux-fallback',
        monitor: 'Desktop',
        path: fallback,
        folder: dirname(fallback),
        label: basename(fallback),
        active: true,
      });
    }
  }

  // Pick preferred active candidate
  const primary = candidates.find((c) => c.active && c.source === 'wallpaper-engine')
    || candidates.find((c) => c.active)
    || candidates[0]
    || null;

  return {
    primary,
    candidates,
  };
}
