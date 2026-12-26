/**
 * @fileoverview GitHub 插件版本检查与本地化更新器 (`updater.mjs`)。
 *
 * 零外部 npm 依赖，支持双通道本地更新：
 * 1. Git 通道（仓库含 `.git`）：严格工作区干净度门禁 + 分支门禁 + 快进拓扑校验 + `git merge --ff-only`；
 * 2. ZIP 通道（无 `.git` 的压缩包安装）：从 GitHub 下载归档 ZIP，纯 Node.js (`zlib.inflateRawSync`) 解压至临时目录校验后安全覆盖（保留用户数据目录 `${PLUGIN_DATA}`）。
 * 支持可选 HTTP 代理（手动配置 / 环境变量 / Windows 系统代理）。
 */

import { execFile } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import tls from 'node:tls';
import { inflateRawSync } from 'node:zlib';
import { PLUGIN_ROOT, readJsonFile, resolveDataDir, writeJsonFile } from './config-store.mjs';

export const DEFAULT_GITHUB_REPO = 'LeurDeLis/agy-wallpaper-studio';
const UPDATE_TIMEOUT_MS = 18_000;
const MAX_REDIRECTS = 5;
const PROTECTED_TOP_DIRS = new Set(['.git', 'archive', 'node_modules']);

export function isValidSemver(raw) {
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(raw || '').trim().replace(/^v/i, ''));
}

export function compareSemver(a, b) {
  const pa = String(a || '0.0.0').trim().replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').trim().replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function parseGitHubRepo(raw) {
  const text = String(raw || '').trim();
  if (!text) return parseGitHubRepo(DEFAULT_GITHUB_REPO);
  const ssh = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(text);
  if (ssh) {
    return {
      owner: ssh[1],
      repo: ssh[2],
      slug: `${ssh[1]}/${ssh[2]}`,
      httpsUrl: `https://github.com/${ssh[1]}/${ssh[2]}`,
      gitHttpsUrl: `https://github.com/${ssh[1]}/${ssh[2]}.git`,
    };
  }
  const urlMatch = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i.exec(text);
  if (urlMatch) {
    return {
      owner: urlMatch[1],
      repo: urlMatch[2],
      slug: `${urlMatch[1]}/${urlMatch[2]}`,
      httpsUrl: `https://github.com/${urlMatch[1]}/${urlMatch[2]}`,
      gitHttpsUrl: `https://github.com/${urlMatch[1]}/${urlMatch[2]}.git`,
    };
  }
  const slugMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text);
  if (slugMatch) {
    return {
      owner: slugMatch[1],
      repo: slugMatch[2],
      slug: `${slugMatch[1]}/${slugMatch[2]}`,
      httpsUrl: `https://github.com/${slugMatch[1]}/${slugMatch[2]}`,
      gitHttpsUrl: `https://github.com/${slugMatch[1]}/${slugMatch[2]}.git`,
    };
  }
  return parseGitHubRepo(DEFAULT_GITHUB_REPO);
}

export function readLocalManifest(pluginRoot = PLUGIN_ROOT) {
  const manifest = readJsonFile(join(pluginRoot, 'plugin.json'), {}) || {};
  const rawRepo =
    typeof manifest.repository === 'string'
      ? manifest.repository
      : typeof manifest.repository?.url === 'string'
        ? manifest.repository.url
        : DEFAULT_GITHUB_REPO;
  return {
    name: String(manifest.name || 'wallpaper-studio'),
    displayName: String(manifest.displayName || 'Wallpaper Studio'),
    version: String(manifest.version || '1.0.0').trim(),
    repo: parseGitHubRepo(rawRepo),
  };
}

function execAsync(cmd, args, { cwd = PLUGIN_ROOT, env = process.env, timeoutMs = UPDATE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { cwd, env, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || stdout || err.message || err).trim();
          return reject(new Error(detail || `${cmd} failed`));
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

async function detectWindowsSystemProxy() {
  if (process.platform !== 'win32') return '';
  try {
    const { stdout } = await execAsync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$p=Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -ErrorAction SilentlyContinue; if($p -and $p.ProxyEnable -eq 1 -and $p.ProxyServer){$p.ProxyServer}",
      ],
      { timeoutMs: 3000 }
    );
    const raw = stdout.trim();
    if (!raw) return '';
    // Handle format "http=127.0.0.1:7897;https=127.0.0.1:7897" or "127.0.0.1:7897"
    const httpsEntry = raw
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.toLowerCase().startsWith('https='));
    const value = httpsEntry ? httpsEntry.slice(6) : raw.includes('=') ? raw.split('=')[1] : raw;
    if (!value) return '';
    return /^https?:\/\//i.test(value) ? value : `http://${value}`;
  } catch {
    return '';
  }
}

export async function resolveEffectiveProxy(explicitProxy = '') {
  const manual = String(explicitProxy || '').trim();
  if (manual) {
    return /^https?:\/\//i.test(manual) ? manual : `http://${manual}`;
  }
  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    '';
  if (String(envProxy).trim()) return String(envProxy).trim();
  return await detectWindowsSystemProxy();
}

function buildGitEnvWithProxy(proxyUrl) {
  if (!proxyUrl) return process.env;
  return {
    ...process.env,
    HTTP_PROXY: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    https_proxy: proxyUrl,
  };
}

function requestBufferDirect(targetUrl, { headers = {}, timeoutMs = UPDATE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const mod = parsed.protocol === 'http:' ? http : https;
    const req = mod.request(
      parsed,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'Antigravity-Wallpaper-Studio-Updater',
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', reject);
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`请求超时: ${parsed.hostname}`)));
    req.on('error', reject);
    req.end();
  });
}

function requestBufferViaHttpProxy(targetUrl, proxyUrl, { headers = {}, timeoutMs = UPDATE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(targetUrl);
    const proxy = new URL(proxyUrl);
    const targetPort = Number(target.port || (target.protocol === 'https:' ? 443 : 80));

    if (target.protocol !== 'https:') {
      const req = http.request(
        {
          host: proxy.hostname,
          port: Number(proxy.port || 80),
          method: 'GET',
          path: targetUrl,
          headers: {
            Host: target.host,
            'User-Agent': 'Antigravity-Wallpaper-Studio-Updater',
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
          res.on('error', reject);
        }
      );
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`代理请求超时: ${proxy.host}`)));
      req.on('error', reject);
      req.end();
      return;
    }

    const connectReq = http.request({
      host: proxy.hostname,
      port: Number(proxy.port || 80),
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: { Host: `${target.hostname}:${targetPort}` },
    });
    connectReq.setTimeout(timeoutMs, () => connectReq.destroy(new Error(`代理 CONNECT 超时: ${proxy.host}`)));
    connectReq.on('error', reject);
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new Error(`代理 CONNECT 失败 (HTTP ${res.statusCode})`));
      }
      const tlsSock = tls.connect({
        socket,
        servername: target.hostname,
      });
      const req = https.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          createConnection: () => tlsSock,
          headers: {
            Host: target.host,
            'User-Agent': 'Antigravity-Wallpaper-Studio-Updater',
            Connection: 'close',
            ...headers,
          },
        },
        (httpsRes) => {
          const chunks = [];
          httpsRes.on('data', (c) => chunks.push(c));
          httpsRes.on('end', () => {
            resolve({
              status: httpsRes.statusCode || 0,
              headers: httpsRes.headers,
              body: Buffer.concat(chunks),
            });
          });
          httpsRes.on('error', reject);
        }
      );
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`通过代理请求超时: ${target.hostname}`)));
      req.on('error', reject);
      req.end();
    });
    connectReq.end();
  });
}

async function fetchBufferFollowRedirects(url, { proxyUrl = '', headers = {}, timeoutMs = UPDATE_TIMEOUT_MS } = {}) {
  let currentUrl = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = proxyUrl
      ? await requestBufferViaHttpProxy(currentUrl, proxyUrl, { headers, timeoutMs })
      : await requestBufferDirect(currentUrl, { headers, timeoutMs });
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      currentUrl = new URL(res.headers.location, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('重定向次数过多');
}

async function fetchJsonOptional(url, opts) {
  const res = await fetchBufferFollowRedirects(url, {
    ...opts,
    headers: { Accept: 'application/vnd.github+json', ...(opts?.headers || {}) },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}`);
  }
  return JSON.parse(res.body.toString('utf8'));
}

export async function inspectLocalGitState(pluginRoot = PLUGIN_ROOT) {
  if (!existsSync(join(pluginRoot, '.git'))) {
    return { isGitRepo: false, branch: '', commit: '', dirty: false, dirtyCount: 0, remoteUrl: '' };
  }
  try {
    const [br, rev, st, rem] = await Promise.all([
      execAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: pluginRoot, timeoutMs: 4000 }).catch(() => ({ stdout: '' })),
      execAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: pluginRoot, timeoutMs: 4000 }).catch(() => ({ stdout: '' })),
      execAsync('git', ['status', '--porcelain'], { cwd: pluginRoot, timeoutMs: 4000 }).catch(() => ({ stdout: '' })),
      execAsync('git', ['remote', 'get-url', 'origin'], { cwd: pluginRoot, timeoutMs: 4000 }).catch(() => ({ stdout: '' })),
    ]);
    const dirtyLines = st.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return {
      isGitRepo: true,
      branch: br.stdout.trim(),
      commit: rev.stdout.trim(),
      dirty: dirtyLines.length > 0,
      dirtyCount: dirtyLines.length,
      remoteUrl: rem.stdout.trim(),
    };
  } catch {
    return { isGitRepo: true, branch: '', commit: '', dirty: false, dirtyCount: 0, remoteUrl: '' };
  }
}

export function readCachedUpdateState(dataDir = resolveDataDir()) {
  return readJsonFile(join(dataDir, 'update-state.json'), null);
}

function saveCachedUpdateState(state, dataDir = resolveDataDir()) {
  try {
    writeJsonFile(join(dataDir, 'update-state.json'), state);
  } catch {
    // ignore
  }
}

/**
 * 通过 Git Smart HTTP (`info/refs?service=git-upload-pack`) 读取默认分支、最新 Commit SHA 与最新 SemVer Tag。
 * 优势：不消耗 `api.github.com` 匿名限额（共享代理 IP 不会遇到 403 Rate Limit），且无需本机安装 git。
 */
async function fetchGitSmartRefs(repo, { proxyUrl = '', timeoutMs = 10_000 } = {}) {
  const url = `${repo.gitHttpsUrl}/info/refs?service=git-upload-pack`;
  const res = await fetchBufferFollowRedirects(url, {
    proxyUrl,
    timeoutMs,
    headers: { 'User-Agent': 'git/2.45.0' },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}`);
  }
  const text = res.body.toString('utf8');
  let defaultBranch = '';
  const heads = new Map();
  const tags = [];

  const symMatch = /symref=HEAD:refs\/heads\/([^\s\0]+)/.exec(text);
  if (symMatch) defaultBranch = symMatch[1].trim();

  // Parse pkt-line refs: "<4-hex-len><sha> <refname>..."
  for (const line of text.split('\n')) {
    const m = /([0-9a-f]{40,64})\s+([^\s\0]+)/i.exec(line);
    if (!m) continue;
    const sha = m[1];
    const ref = m[2];
    if (ref.startsWith('refs/heads/')) {
      heads.set(ref.slice('refs/heads/'.length), sha);
    } else if (ref.startsWith('refs/tags/') && !ref.endsWith('^{}')) {
      const tag = ref.slice('refs/tags/'.length);
      if (isValidSemver(tag)) tags.push(tag);
    }
  }
  tags.sort((a, b) => compareSemver(b, a));

  return {
    defaultBranch,
    heads,
    latestTag: tags[0] || '',
  };
}

/**
 * 检查 GitHub 最新版本：
 * 优先走无 API 限额通道（Git Smart HTTP `info/refs` + `raw.githubusercontent.com/plugin.json`），
 * 再按需补充 GitHub Release 说明，全部失败且在 Git 仓库时回退 `git fetch`。
 */
export async function checkForUpdate({
  pluginRoot = PLUGIN_ROOT,
  dataDir = resolveDataDir(),
  repoUrl = '',
  proxyUrl = '',
  branch = '',
} = {}) {
  const local = readLocalManifest(pluginRoot);
  const gitState = await inspectLocalGitState(pluginRoot);
  const repo = repoUrl
    ? parseGitHubRepo(repoUrl)
    : gitState.remoteUrl && gitState.remoteUrl.includes('github.com')
      ? parseGitHubRepo(gitState.remoteUrl)
      : local.repo;
  const effectiveProxy = await resolveEffectiveProxy(proxyUrl);

  let targetBranch = String(branch || '').trim();
  let remoteVersion = '';
  let remoteCommit = '';
  let remoteCommitMsg = '';
  let remoteCommitDate = '';
  let releaseTag = '';
  let releaseUrl = repo.httpsUrl;
  let releaseNotes = '';
  let zipUrl = '';
  let checkSource = 'github-smart-http';
  let httpsError = '';

  try {
    // 1. Primary (no API rate limit): Git Smart HTTP info/refs -> default branch, latest commit SHA, latest semver tag
    try {
      const smart = await fetchGitSmartRefs(repo, { proxyUrl: effectiveProxy, timeoutMs: 10_000 });
      if (!targetBranch && smart.defaultBranch) {
        targetBranch = smart.defaultBranch;
      }
      const chosenBr = targetBranch || gitState.branch || 'master';
      const headSha = smart.heads.get(chosenBr) || smart.heads.get('main') || smart.heads.get('master') || '';
      if (headSha) {
        remoteCommit = headSha.slice(0, 7);
        if (!targetBranch) {
          targetBranch = smart.heads.has(chosenBr) ? chosenBr : (smart.heads.has('main') ? 'main' : 'master');
        }
      }
      if (smart.latestTag) {
        releaseTag = smart.latestTag;
        remoteVersion = smart.latestTag.replace(/^v/i, '');
        releaseUrl = `${repo.httpsUrl}/releases/tag/${encodeURIComponent(smart.latestTag)}`;
        zipUrl = `${repo.httpsUrl}/archive/refs/tags/${encodeURIComponent(smart.latestTag)}.zip`;
      }
    } catch (err) {
      httpsError = String(err?.message || err);
    }

    const candidateBranches = targetBranch
      ? [targetBranch]
      : [gitState.branch, 'master', 'main'].filter((v, i, a) => v && a.indexOf(v) === i);

    // 2. Primary (no API rate limit): Fetch remote plugin.json via raw.githubusercontent.com
    for (const br of candidateBranches) {
      try {
        const rawManifest = await fetchJsonOptional(
          `https://raw.githubusercontent.com/${repo.slug}/${encodeURIComponent(br)}/plugin.json`,
          { proxyUrl: effectiveProxy, timeoutMs: 10_000 }
        );
        targetBranch = br;
        if (rawManifest?.version && isValidSemver(rawManifest.version)) {
          if (!remoteVersion || compareSemver(rawManifest.version, remoteVersion) > 0) {
            remoteVersion = String(rawManifest.version).trim();
          }
        }
        break;
      } catch (err) {
        httpsError = String(err?.message || err);
      }
    }

    if (targetBranch && !zipUrl) {
      zipUrl = `https://github.com/${repo.slug}/archive/refs/heads/${encodeURIComponent(targetBranch)}.zip`;
    }

    // 3. Optional enhancement (short timeout, completely ignored on 403 rate limit / 404): Release notes
    try {
      const rel = await fetchJsonOptional(`https://api.github.com/repos/${repo.slug}/releases/latest`, {
        proxyUrl: effectiveProxy,
        timeoutMs: 3500,
      });
      if (rel && rel.tag_name) {
        releaseTag = String(rel.tag_name).trim();
        releaseUrl = String(rel.html_url || releaseUrl);
        releaseNotes = String(rel.body || '').trim().slice(0, 600);
        if (rel.zipball_url) zipUrl = String(rel.zipball_url);
        if (isValidSemver(releaseTag)) {
          const tagVer = releaseTag.replace(/^v/i, '');
          if (!remoteVersion || compareSemver(tagVer, remoteVersion) > 0) {
            remoteVersion = tagVer;
          }
        }
      }
    } catch {
      // Ignore rate limit / no releases
    }
  } catch (err) {
    httpsError = String(err?.message || err);
  }

  // Fallback to git fetch if HTTPS failed and .git is available
  if (!remoteVersion && !remoteCommit && gitState.isGitRepo) {
    const br = targetBranch || gitState.branch || 'master';
    const gitEnv = buildGitEnvWithProxy(effectiveProxy);
    try {
      await execAsync('git', ['fetch', '--depth=1', repo.gitHttpsUrl, br], {
        cwd: pluginRoot,
        env: gitEnv,
        timeoutMs: 15_000,
      }).catch(async () => {
        await execAsync('git', ['fetch', 'origin', br], { cwd: pluginRoot, env: gitEnv, timeoutMs: 15_000 });
      });
      const rev = await execAsync('git', ['rev-parse', '--short', 'FETCH_HEAD'], { cwd: pluginRoot, timeoutMs: 4000 });
      remoteCommit = rev.stdout.trim();
      const showManifest = await execAsync('git', ['show', 'FETCH_HEAD:plugin.json'], { cwd: pluginRoot, timeoutMs: 4000 });
      const parsed = JSON.parse(showManifest.stdout);
      if (parsed?.version) remoteVersion = String(parsed.version).trim();
      targetBranch = br;
      checkSource = 'git-fetch';
      httpsError = '';
    } catch (gitErr) {
      throw new Error(
        `无法连接 GitHub 检查更新（HTTPS: ${httpsError || '失败'}；Git: ${String(gitErr?.message || gitErr).slice(0, 140)}）。如网络受限请在下方填写本地 HTTP 代理（如 http://127.0.0.1:7897）。`
      );
    }
  }

  if (!remoteVersion && !remoteCommit) {
    throw new Error(
      `无法连接 GitHub (${repo.slug})：${httpsError || '请求失败'}。如网络受限请在下方填写本地 HTTP 代理（如 http://127.0.0.1:7897）。`
    );
  }

  const semverDiff = remoteVersion ? compareSemver(remoteVersion, local.version) : 0;
  let updateAvailable = false;
  let updateReason = 'up_to_date';
  if (semverDiff > 0) {
    updateAvailable = true;
    updateReason = 'new_version';
  } else if (
    semverDiff === 0 &&
    gitState.isGitRepo &&
    remoteCommit &&
    gitState.commit &&
    !remoteCommit.startsWith(gitState.commit) &&
    !gitState.commit.startsWith(remoteCommit)
  ) {
    updateAvailable = true;
    updateReason = 'new_commit';
  }

  const result = {
    ok: true,
    repo: repo.slug,
    repoUrl: repo.httpsUrl,
    branch: targetBranch || gitState.branch || 'master',
    localVersion: local.version,
    remoteVersion: remoteVersion || local.version,
    localCommit: gitState.commit,
    remoteCommit,
    remoteCommitMsg,
    remoteCommitDate,
    releaseTag,
    releaseUrl,
    releaseNotes,
    zipUrl,
    isGitRepo: gitState.isGitRepo,
    isDirty: gitState.dirty,
    dirtyCount: gitState.dirtyCount,
    updateAvailable,
    updateReason,
    checkSource,
    proxyUsed: effectiveProxy || '',
    checkedAt: Date.now(),
  };

  saveCachedUpdateState(result, dataDir);
  return result;
}

/**
 * 纯 Node.js ZIP 解压器（支持 Store=0 与 Deflate=8，防止目录穿越）。
 */
export function extractZipBufferToDir(zipBuffer, destDir) {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const eocdSig = 0x06054b50;
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  for (let i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === eocdSig) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('无效的 ZIP 归档（未找到 EOCD 尾部标记）');
  }
  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  let pos = cdOffset;
  const entries = [];
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > zipBuffer.length || zipBuffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('ZIP 中央目录头损坏');
    }
    const method = zipBuffer.readUInt16LE(pos + 10);
    const compSize = zipBuffer.readUInt32LE(pos + 20);
    const nameLen = zipBuffer.readUInt16LE(pos + 28);
    const extraLen = zipBuffer.readUInt16LE(pos + 30);
    const commentLen = zipBuffer.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(pos + 42);
    const rawName = zipBuffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;
    entries.push({ rawName, method, compSize, localHeaderOffset });
  }

  // Strip GitHub single top-level directory wrapper (e.g. "agy-wallpaper-studio-master/")
  const firstSlashSet = new Set(
    entries
      .map((e) => e.rawName.split('/')[0])
      .filter(Boolean)
  );
  const stripPrefix = firstSlashSet.size === 1 ? `${[...firstSlashSet][0]}/` : '';

  const rootResolved = resolve(destDir);
  mkdirSync(rootResolved, { recursive: true });
  let extractedCount = 0;

  for (const entry of entries) {
    let relName = entry.rawName.replace(/\\/g, '/');
    if (stripPrefix && relName.startsWith(stripPrefix)) {
      relName = relName.slice(stripPrefix.length);
    }
    if (!relName || relName.endsWith('/')) continue;
    const norm = normalize(relName).replace(/\\/g, '/');
    if (norm.startsWith('../') || norm.startsWith('/') || norm.includes('/../')) {
      throw new Error(`ZIP 包含非法路径: ${entry.rawName}`);
    }
    const topDir = norm.split('/')[0];
    if (PROTECTED_TOP_DIRS.has(topDir)) continue;

    const lh = entry.localHeaderOffset;
    if (lh + 30 > zipBuffer.length || zipBuffer.readUInt32LE(lh) !== 0x04034b50) {
      throw new Error(`ZIP 本地文件头损坏: ${entry.rawName}`);
    }
    const lhNameLen = zipBuffer.readUInt16LE(lh + 26);
    const lhExtraLen = zipBuffer.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const compBuf = zipBuffer.subarray(dataStart, dataStart + entry.compSize);

    let outBuf;
    if (entry.method === 0) {
      outBuf = compBuf;
    } else if (entry.method === 8) {
      outBuf = inflateRawSync(compBuf);
    } else {
      throw new Error(`不支持的 ZIP 压缩方式 (${entry.method}): ${entry.rawName}`);
    }

    const outPath = resolve(rootResolved, norm);
    if (!outPath.startsWith(rootResolved)) {
      throw new Error(`ZIP 路径越界: ${entry.rawName}`);
    }
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, outBuf);
    extractedCount++;
  }

  return extractedCount;
}

async function verifyCoreFiles(dir) {
  const manifestPath = join(dir, 'plugin.json');
  if (!existsSync(manifestPath)) {
    throw new Error('更新包缺少 plugin.json');
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!manifest?.name || !manifest?.version) {
    throw new Error('更新包 plugin.json 缺少 name 或 version');
  }
  const required = ['sidecars/panel/main.mjs', 'sidecars/panel/mcp-entry.mjs', 'core/theme_runtime.js'];
  for (const rel of required) {
    const full = join(dir, rel);
    if (!existsSync(full) || statSync(full).size === 0) {
      throw new Error(`更新包缺少核心文件: ${rel}`);
    }
  }
  for (const mjs of ['sidecars/panel/main.mjs', 'sidecars/panel/mcp-entry.mjs']) {
    await execAsync(process.execPath, ['--check', join(dir, mjs)], { cwd: dir, timeoutMs: 8000 });
  }
  return manifest;
}

function copyOverlayFiles(srcDir, dstDir) {
  const walk = (cur) => {
    for (const ent of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, ent.name);
      const rel = relative(srcDir, full).replace(/\\/g, '/');
      const top = rel.split('/')[0];
      if (PROTECTED_TOP_DIRS.has(top)) continue;
      const target = join(dstDir, rel);
      if (ent.isDirectory()) {
        mkdirSync(target, { recursive: true });
        walk(full);
      } else if (ent.isFile()) {
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(full, target);
      }
    }
  };
  walk(srcDir);
}

/**
 * 执行本地化更新：有 `.git` 走安全 Git Fast-Forward；无 `.git` 走 GitHub ZIP 校验覆盖。
 */
export async function performLocalUpdate({
  pluginRoot = PLUGIN_ROOT,
  dataDir = resolveDataDir(),
  repoUrl = '',
  proxyUrl = '',
  branch = '',
} = {}) {
  const localBefore = readLocalManifest(pluginRoot);
  const gitBefore = await inspectLocalGitState(pluginRoot);
  const repo = repoUrl
    ? parseGitHubRepo(repoUrl)
    : gitBefore.remoteUrl && gitBefore.remoteUrl.includes('github.com')
      ? parseGitHubRepo(gitBefore.remoteUrl)
      : localBefore.repo;
  const effectiveProxy = await resolveEffectiveProxy(proxyUrl);

  // Channel A: Git Fast-Forward
  if (gitBefore.isGitRepo) {
    if (gitBefore.dirty) {
      throw new Error(`本地仓库有 ${gitBefore.dirtyCount} 项未提交修改，为保护你的改动已中止更新；请先提交/清理后再试。`);
    }
    const targetBranch = String(branch || gitBefore.branch || 'master').trim();
    if (!['main', 'master'].includes(targetBranch) && !targetBranch.startsWith('release/')) {
      throw new Error(`当前位于非发布分支 "${targetBranch}"，已中止自动快进更新。`);
    }

    const gitEnv = buildGitEnvWithProxy(effectiveProxy);
    try {
      await execAsync('git', ['fetch', repo.gitHttpsUrl, targetBranch], {
        cwd: pluginRoot,
        env: gitEnv,
        timeoutMs: 25_000,
      });
    } catch {
      await execAsync('git', ['fetch', 'origin', targetBranch], {
        cwd: pluginRoot,
        env: gitEnv,
        timeoutMs: 25_000,
      });
    }

    const fetchSha = (await execAsync('git', ['rev-parse', 'FETCH_HEAD'], { cwd: pluginRoot, timeoutMs: 4000 })).stdout.trim();
    const headSha = (await execAsync('git', ['rev-parse', 'HEAD'], { cwd: pluginRoot, timeoutMs: 4000 })).stdout.trim();
    if (fetchSha === headSha) {
      return {
        ok: true,
        updated: false,
        alreadyUpToDate: true,
        channel: 'git',
        previousVersion: localBefore.version,
        newVersion: localBefore.version,
        previousCommit: gitBefore.commit,
        newCommit: gitBefore.commit,
        needsReload: false,
        message: `当前已是最新版本 (v${localBefore.version} · ${gitBefore.commit})`,
      };
    }

    // Verify fast-forward only (no diverged history)
    try {
      await execAsync('git', ['merge-base', '--is-ancestor', 'HEAD', 'FETCH_HEAD'], { cwd: pluginRoot, timeoutMs: 4000 });
    } catch {
      throw new Error('本地提交与 GitHub 远端已分叉，无法执行安全快进更新，请手动处理 Git 合并。');
    }

    await execAsync('git', ['merge', '--ff-only', 'FETCH_HEAD'], { cwd: pluginRoot, timeoutMs: 12_000 });
    const manifestAfter = await verifyCoreFiles(pluginRoot);
    const newCommit = (await execAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: pluginRoot, timeoutMs: 4000 })).stdout.trim();

    const out = {
      ok: true,
      updated: true,
      alreadyUpToDate: false,
      channel: 'git',
      previousVersion: localBefore.version,
      newVersion: String(manifestAfter.version || localBefore.version),
      previousCommit: gitBefore.commit,
      newCommit,
      needsReload: true,
      message: `已通过 Git 快进更新至 v${manifestAfter.version} (${newCommit})，关闭并重新打开面板即可加载新版本。`,
    };
    saveCachedUpdateState({ ...out, repo: repo.slug, branch: targetBranch, updateAvailable: false, checkedAt: Date.now() }, dataDir);
    return out;
  }

  // Channel B: GitHub Archive ZIP Overlay (non-git installs)
  const check = await checkForUpdate({ pluginRoot, dataDir, repoUrl: repo.httpsUrl, proxyUrl: effectiveProxy, branch });
  const zipUrl = check.zipUrl || `https://github.com/${repo.slug}/archive/refs/heads/${encodeURIComponent(check.branch || 'master')}.zip`;
  const resp = await fetchBufferFollowRedirects(zipUrl, { proxyUrl: effectiveProxy, timeoutMs: 35_000 });
  if (resp.status < 200 || resp.status >= 300 || resp.body.length < 1024) {
    throw new Error(`下载 GitHub 更新包失败 (HTTP ${resp.status})`);
  }

  const stageDir = mkdtempSync(join(tmpdir(), 'agy-wp-update-'));
  const backupDir = mkdtempSync(join(tmpdir(), 'agy-wp-backup-'));
  const criticalFiles = ['plugin.json', 'sidecars/panel/main.mjs', 'sidecars/panel/mcp-entry.mjs', 'core/theme_runtime.js'];
  try {
    const count = extractZipBufferToDir(resp.body, stageDir);
    if (count < 3) {
      throw new Error('更新包内容异常（文件数过少）');
    }
    const manifestAfter = await verifyCoreFiles(stageDir);

    // Backup critical files before overlay
    for (const rel of criticalFiles) {
      const src = join(pluginRoot, rel);
      if (existsSync(src)) {
        const dst = join(backupDir, rel);
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(src, dst);
      }
    }

    try {
      copyOverlayFiles(stageDir, pluginRoot);
      await verifyCoreFiles(pluginRoot);
    } catch (overlayErr) {
      // Roll back critical files on overlay error
      for (const rel of criticalFiles) {
        const bak = join(backupDir, rel);
        if (existsSync(bak)) {
          copyFileSync(bak, join(pluginRoot, rel));
        }
      }
      throw overlayErr;
    }

    const out = {
      ok: true,
      updated: true,
      alreadyUpToDate: false,
      channel: 'zip',
      previousVersion: localBefore.version,
      newVersion: String(manifestAfter.version || localBefore.version),
      previousCommit: '',
      newCommit: check.remoteCommit || '',
      needsReload: true,
      message: `已从 GitHub 下载并更新至 v${manifestAfter.version}，关闭并重新打开面板即可生效。`,
    };
    saveCachedUpdateState({ ...out, repo: repo.slug, branch: check.branch, updateAvailable: false, checkedAt: Date.now() }, dataDir);
    return out;
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
    rmSync(backupDir, { recursive: true, force: true });
  }
}
