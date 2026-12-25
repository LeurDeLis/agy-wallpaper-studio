/**
 * @fileoverview 将当前仓库挂载或卸载到 Antigravity 全局插件目录 (`~/.gemini/config/plugins/wallpaper-studio`)。
 *
 * 用法：
 *   node scripts/install-plugin.mjs install    # 创建目录联接 (Windows Junction / Unix Symlink)
 *   node scripts/install-plugin.mjs uninstall  # 仅移除插件目录联接/副本（不删除源码仓库）
 *   node scripts/install-plugin.mjs status     # 查看安装状态
 */

import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(dirname(SCRIPT_DIR));
const PLUGINS_DIR = join(homedir(), '.gemini', 'config', 'plugins');
const TARGET_DIR = join(PLUGINS_DIR, 'wallpaper-studio');

const action = String(process.argv[2] || 'install').toLowerCase();

function describe() {
  if (!existsSync(TARGET_DIR)) {
    return { installed: false, target: TARGET_DIR, repo: REPO_ROOT };
  }
  const st = lstatSync(TARGET_DIR);
  const isLink = st.isSymbolicLink();
  let linkTarget = '';
  if (isLink) {
    try { linkTarget = readlinkSync(TARGET_DIR); } catch { /* ignore */ }
  }
  return { installed: true, isLink, linkTarget, target: TARGET_DIR, repo: REPO_ROOT };
}

if (action === 'status') {
  console.log(JSON.stringify(describe(), null, 2));
} else if (action === 'install') {
  mkdirSync(PLUGINS_DIR, { recursive: true });
  if (existsSync(TARGET_DIR)) {
    const info = describe();
    if (info.isLink && resolve(info.linkTarget) === REPO_ROOT) {
      console.log(JSON.stringify({ ok: true, alreadyInstalled: true, ...info }, null, 2));
      process.exit(0);
    }
    throw new Error(`目标目录已存在且不是指向本仓库的链接: ${TARGET_DIR}`);
  }
  symlinkSync(REPO_ROOT, TARGET_DIR, process.platform === 'win32' ? 'junction' : 'dir');
  console.log(JSON.stringify({ ok: true, action: 'installed', ...describe() }, null, 2));
} else if (action === 'uninstall') {
  if (!existsSync(TARGET_DIR)) {
    console.log(JSON.stringify({ ok: true, alreadyRemoved: true, target: TARGET_DIR }, null, 2));
    process.exit(0);
  }
  const st = lstatSync(TARGET_DIR);
  if (st.isSymbolicLink()) {
    unlinkSync(TARGET_DIR);
  } else {
    rmSync(TARGET_DIR, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ ok: true, action: 'uninstalled', target: TARGET_DIR }, null, 2));
} else {
  console.error('用法: node scripts/install-plugin.mjs [install|uninstall|status]');
  process.exit(1);
}
