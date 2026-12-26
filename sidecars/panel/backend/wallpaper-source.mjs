/**
 * @fileoverview 壁纸来源解析：
 * - 本地图片（JPG/PNG/WEBP/BMP/GIF/AVIF）与本地视频（MP4/WEBM/MOV/M4V/MKV）
 * - Wallpaper Engine 场景壁纸（`scene.pkg` 全格式：PNG/JPG/WEBP/GIF/BMP、4K 嵌入 MP4、LZ4+DXT1/DXT3/DXT5/RGBA8888）
 * - Wallpaper Engine 视频壁纸（`type: "video"`，零拷贝引用大体积 MP4 并提取预览封面）
 * - Wallpaper Engine 网页/应用壁纸（高分辨率资源或预览图回退）
 * - 当前系统桌面壁纸自动探测（Windows 优先运行中的 Wallpaper Engine 多屏壁纸 -> 系统壁纸；macOS/Linux）
 */

import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { readJsonFile } from './config-store.mjs';
import { extractBestMediaFromScenePkg } from './tex-decoder.mjs';

export const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.avif']);
export const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv']);
const LARGE_VIDEO_COPY_LIMIT_BYTES = 25 * 1024 * 1024; // Videos >25MB use zero-copy external reference

export function isImageExt(p) {
  return Boolean(p && IMAGE_EXTS.has(extname(String(p)).toLowerCase()));
}

export function isVideoExt(p) {
  return Boolean(p && VIDEO_EXTS.has(extname(String(p)).toLowerCase()));
}

export function sniffMediaExt(filePath) {
  try {
    const fd = openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    readSync(fd, buf, 0, 16, 0);
    closeSync(fd);
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return '.gif';
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
    if (buf[0] === 0x42 && buf[1] === 0x4d) return '.bmp';
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
      if (brand.includes('avif') || brand.includes('avis')) return '.avif';
      return '.mp4';
    }
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return '.webm';
  } catch {
    // ignore
  }
  return '.jpg';
}

function findPreviewFile(folder, meta = null) {
  const candidates = [meta?.preview, 'preview.jpg', 'preview.png', 'preview.webp', 'preview.gif'].filter(Boolean);
  for (const rel of candidates) {
    const full = join(folder, rel);
    if (existsSync(full)) {
      try {
        if (statSync(full).isFile() && statSync(full).size > 256) return full;
      } catch {
        // ignore
      }
    }
  }
  return '';
}

function findLargestDirectMedia(folder, maxDepth = 2) {
  const images = [];
  const videos = [];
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
        if (low.startsWith('preview')) continue;
        try {
          const sz = statSync(full).size;
          if (isVideoExt(low)) videos.push({ size: sz, path: full });
          else if (isImageExt(low)) images.push({ size: sz, path: full });
        } catch {
          // ignore
        }
      }
    }
  };
  walk(folder, 0);
  videos.sort((a, b) => b.size - a.size);
  images.sort((a, b) => b.size - a.size);
  return {
    largestVideo: videos[0]?.path || '',
    largestImage: images[0]?.path || '',
  };
}

function readWeProjectMeta(folder) {
  const pj = readJsonFile(join(folder, 'project.json'), null);
  if (!pj || typeof pj !== 'object') return null;
  return {
    title: String(pj.title || '').trim(),
    file: String(pj.file || '').trim(),
    preview: String(pj.preview || '').trim(),
    type: String(pj.type || '').trim().toLowerCase(),
  };
}

/**
 * 判断某目录是否为 Steam Wallpaper Engine 总工坊目录（如 `.../workshop/content/431960`）。
 */
export function scanWorkshopDirectory(folder) {
  const items = [];
  if (!folder || !existsSync(folder)) return items;
  let entries = [];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return items;
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const sub = join(folder, ent.name);
    const meta = readWeProjectMeta(sub);
    if (!meta && !existsSync(join(sub, 'scene.pkg'))) continue;
    items.push({
      id: ent.name,
      path: sub,
      title: meta?.title || ent.name,
      type: meta?.type || (existsSync(join(sub, 'scene.pkg')) ? 'scene' : 'unknown'),
      file: meta?.file || '',
      previewPath: findPreviewFile(sub, meta),
    });
  }
  return items;
}

/**
 * 解析任意用户输入的路径（图片 / 视频 / `.pkg` / Wallpaper Engine 单项目录）。
 */
export function resolveWallpaperInput(inputPath) {
  let clean = String(inputPath || '').trim();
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

  // Case 1: direct image file
  if (st.isFile() && isImageExt(abs)) {
    return {
      kind: 'file',
      mediaType: 'image',
      sourcePath: abs,
      suggestedName: basename(abs),
      sourceType: 'path',
      label: basename(abs),
      originPath: abs,
      posterPath: '',
      codec: extname(abs).slice(1).toLowerCase(),
    };
  }

  // Case 2: direct video file (.mp4 / .webm / .mov / .m4v / .mkv)
  if (st.isFile() && isVideoExt(abs)) {
    const folder = dirname(abs);
    const meta = readWeProjectMeta(folder);
    const posterPath = findPreviewFile(folder, meta);
    const useRef = st.size > LARGE_VIDEO_COPY_LIMIT_BYTES;
    return {
      kind: useRef ? 'external' : 'file',
      mediaType: 'video',
      sourcePath: abs,
      suggestedName: basename(abs),
      sourceType: meta ? 'we-video' : 'video',
      label: meta?.title || basename(abs),
      originPath: abs,
      posterPath,
      codec: extname(abs).slice(1).toLowerCase(),
    };
  }

  // Case 3: direct scene.pkg file
  if (st.isFile() && extname(abs).toLowerCase() === '.pkg') {
    const folder = dirname(abs);
    const meta = readWeProjectMeta(folder);
    const posterPath = findPreviewFile(folder, meta);
    const idSlug = basename(folder).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '_') || 'we_scene';
    try {
      const extracted = extractBestMediaFromScenePkg(abs);
      return {
        kind: 'buffer',
        mediaType: extracted.mediaType,
        buffer: extracted.buffer,
        suggestedName: `we_${idSlug}${extracted.ext}`,
        sourceType: extracted.mediaType === 'video' ? 'we-scene-video' : 'we-scene',
        label: meta?.title || `WE ${idSlug}`,
        originPath: abs,
        posterPath,
        width: extracted.width || 0,
        height: extracted.height || 0,
        codec: extracted.codec || 'tex',
        entryName: extracted.entryName || '',
      };
    } catch (pkgErr) {
      if (posterPath) {
        return {
          kind: 'file',
          mediaType: 'image',
          sourcePath: posterPath,
          suggestedName: `we_${idSlug}${sniffMediaExt(posterPath)}`,
          sourceType: 'we-preview',
          label: meta?.title ? `${meta.title} (预览图)` : `WE ${idSlug} (预览图)`,
          originPath: abs,
          posterPath: '',
          codec: 'preview-fallback',
        };
      }
      throw new Error(`无法从 scene.pkg 解码壁纸且未找到 preview 图: ${abs} (${pkgErr.message})`);
    }
  }

  // Case 4: extensionless image/video file (e.g. Windows TranscodedWallpaper)
  if (st.isFile()) {
    const ext = sniffMediaExt(abs);
    const isVid = VIDEO_EXTS.has(ext);
    return {
      kind: isVid && st.size > LARGE_VIDEO_COPY_LIMIT_BYTES ? 'external' : 'file',
      mediaType: isVid ? 'video' : 'image',
      sourcePath: abs,
      suggestedName: `${basename(abs)}${ext}`,
      sourceType: 'path',
      label: basename(abs),
      originPath: abs,
      posterPath: '',
      codec: ext.slice(1),
    };
  }

  // Case 5: directory (Wallpaper Engine workshop item folder OR ordinary media folder)
  if (st.isDirectory()) {
    const folderSlug = basename(abs).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '_') || 'folder_wp';
    const meta = readWeProjectMeta(abs);
    const posterPath = findPreviewFile(abs, meta);

    // 5a. project.json points directly to a video, image, or web HTML entry
    if (meta?.file) {
      const pFile = join(abs, meta.file);
      if (existsSync(pFile) && statSync(pFile).isFile()) {
        if (meta.type === 'web' || /\.(html|htm)$/i.test(pFile)) {
          return {
            kind: 'external',
            mediaType: 'web',
            sourcePath: abs,
            entryFile: meta.file.replace(/\\/g, '/'),
            suggestedName: `we_${folderSlug}.web`,
            sourceType: 'we-web',
            label: meta.title || basename(abs),
            originPath: abs,
            posterPath,
            codec: 'we-web',
          };
        }
        if (isVideoExt(pFile)) {
          const sz = statSync(pFile).size;
          return {
            kind: sz > LARGE_VIDEO_COPY_LIMIT_BYTES ? 'external' : 'file',
            mediaType: 'video',
            sourcePath: pFile,
            suggestedName: `we_${folderSlug}${extname(pFile).toLowerCase()}`,
            sourceType: 'we-video',
            label: meta.title || basename(pFile),
            originPath: pFile,
            posterPath,
            codec: extname(pFile).slice(1).toLowerCase(),
          };
        }
        if (isImageExt(pFile)) {
          return {
            kind: 'file',
            mediaType: 'image',
            sourcePath: pFile,
            suggestedName: `we_${folderSlug}${extname(pFile).toLowerCase()}`,
            sourceType: 'we-image',
            label: meta.title || basename(pFile),
            originPath: abs,
            posterPath: '',
            codec: extname(pFile).slice(1).toLowerCase(),
          };
        }
      }
    }

    // 5b. scene.pkg inside folder (full TEX/LZ4/DXT/MP4 decoding)
    const pkgPath = join(abs, 'scene.pkg');
    if (existsSync(pkgPath)) {
      const resolvedPkg = resolveWallpaperInput(pkgPath);
      return {
        ...resolvedPkg,
        originPath: abs,
      };
    }

    // 5c. Direct high-res video or image inside folder (non-preview)
    const { largestVideo, largestImage } = findLargestDirectMedia(abs);
    if (largestVideo && (meta?.type === 'video' || !largestImage)) {
      const sz = statSync(largestVideo).size;
      return {
        kind: sz > LARGE_VIDEO_COPY_LIMIT_BYTES ? 'external' : 'file',
        mediaType: 'video',
        sourcePath: largestVideo,
        suggestedName: `we_${folderSlug}${extname(largestVideo).toLowerCase()}`,
        sourceType: 'video',
        label: meta?.title || basename(largestVideo),
        originPath: largestVideo,
        posterPath,
        codec: extname(largestVideo).slice(1).toLowerCase(),
      };
    }
    if (largestImage) {
      return {
        kind: 'file',
        mediaType: 'image',
        sourcePath: largestImage,
        suggestedName: `we_${folderSlug}${extname(largestImage).toLowerCase()}`,
        sourceType: meta ? 'we-image' : 'path',
        label: meta?.title || basename(largestImage),
        originPath: abs,
        posterPath: '',
        codec: extname(largestImage).slice(1).toLowerCase(),
      };
    }

    // 5d. Check if user passed a parent Workshop collection directory (e.g. ...\workshop\content\431960)
    const workshopItems = scanWorkshopDirectory(abs);
    if (workshopItems.length > 0) {
      throw new Error(
        `检测到这是 Wallpaper Engine 创意工坊总目录（内含 ${workshopItems.length} 个壁纸项目），请点击「扫描工坊目录」或指定其中一个子目录（例如 ${workshopItems[0].id}）。`
      );
    }

    // 5e. preview fallback (for web/application wallpapers without direct image assets)
    if (posterPath) {
      return {
        kind: 'file',
        mediaType: 'image',
        sourcePath: posterPath,
        suggestedName: `we_${folderSlug}${sniffMediaExt(posterPath)}`,
        sourceType: 'we-preview',
        label: meta?.title ? `${meta.title} (预览图)` : basename(posterPath),
        originPath: abs,
        posterPath: '',
        codec: 'preview-fallback',
      };
    }

    throw new Error(`在目录中未找到可用壁纸图片、视频或 scene.pkg: ${abs}`);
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

    const weRunning = Array.isArray(info?.weProcs) && info.weProcs.length > 0;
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

  const primary = candidates.find((c) => c.active && c.source === 'wallpaper-engine')
    || candidates.find((c) => c.active)
    || candidates[0]
    || null;

  return {
    primary,
    candidates,
  };
}
