# Antigravity Wallpaper Studio

**简体中文** | [English](README.en.md)

为 **Antigravity** 桌面客户端打造的轻量级壁纸、动态视频与自适应主题插件。**零外部 npm 依赖、零修改客户端安装文件（不动 `app.asar`）**，通过右侧边栏原生 **Wallpaper Studio** 面板即可一站式更换静态/动态壁纸、吸色或自定义主题色、微调气泡浓度/壁纸模糊/背景压暗、在线检查 GitHub 更新，并随时一键还原原生界面。

---

## 内置 9 套精选壁纸实机效果

插件开箱即内置 **9 套精选壁纸**（**3 套 1080p 30fps 动态视频壁纸** + **6 套 2K 高清静态壁纸，自动联动专属氛围微动效**），以下均为 Antigravity 客户端实机截图（自动吸色）：

| 1. 凤冠美人（默认 · 柔光飘落） | 2. 伊蕾娜 · 闲憩微息（动态视频） | 3. GTA VI · 罪恶都市夜景（动态视频） |
| :---: | :---: | :---: |
| ![凤冠美人](assets/screenshots/builtin-01-empress-of-grace.jpg) | ![伊蕾娜 · 闲憩微息](assets/screenshots/builtin-02-elaina-night.jpg) | ![GTA VI · 罪恶都市夜景](assets/screenshots/builtin-03-gta-vice-city.jpg) |

| 4. 共振 · 暗红光影（极光呼吸） | 5. 剑来 · 宁姚（动态视频） | 6. 完美世界 · 云曦星球（流光星尘） |
| :---: | :---: | :---: |
| ![共振 · 暗红光影](assets/screenshots/builtin-04-resonance.jpg) | ![剑来 · 宁姚](assets/screenshots/builtin-05-ningyao-jianlai.jpg) | ![完美世界 · 云曦星球](assets/screenshots/builtin-06-yunxi-planet.jpg) |

| 7. 星河入梦 · 申鹤（流光星尘） | 8. 仙逆 · 入魔（极光呼吸） | 9. 伽罗 · 金箔竹影（柔光飘落） |
| :---: | :---: | :---: |
| ![星河入梦 · 申鹤](assets/screenshots/builtin-07-shenhe-starry.jpg) | ![仙逆 · 入魔](assets/screenshots/builtin-08-xianni-rumo.jpg) | ![伽罗 · 金箔竹影](assets/screenshots/builtin-09-garo.jpg) |

---

## 一句话让 AI 安装（推荐）

直接把下面这句话发给 Antigravity 对话框即可自动安装并启用：

> 把 `https://github.com/LeurDeLis/agy-wallpaper-studio` 克隆到 `~/.gemini/config/plugins/wallpaper-studio` 并启用插件

### 手动安装命令

Windows PowerShell：

```powershell
git clone https://github.com/LeurDeLis/agy-wallpaper-studio "$env:USERPROFILE\.gemini\config\plugins\wallpaper-studio"
```

macOS / Linux：

```bash
git clone https://github.com/LeurDeLis/agy-wallpaper-studio ~/.gemini/config/plugins/wallpaper-studio
```

安装完成后：
1. 在 **Customizations / Plugins** 中确认 `wallpaper-studio` 已启用（首次安装如列表未即时刷新，重启一次 Antigravity 桌面客户端）。
2. 点击右上角 **`+` → `插件` → `Wallpaper Studio`** 打开控制面板即可使用。

> 无需 `npm install`，也无需额外环境变量。所有个人配置与壁纸库均统一保存在 Sidecar 持久化目录（默认 `~/.gemini/antigravity/sidecar_data/wallpaper-studio/panel/data/`），Sidecar 面板、MCP 工具与后台守护进程共享同一份配置并采用原子写入，重启客户端或更新插件时不会丢失（若旧版曾写入 `plugin_data/wallpaper-studio/` 会自动一次性迁移）。

### 本地开发挂载

如果你在本地仓库目录开发调试，可使用内置脚本建立目录联接（Windows Junction / Unix Symlink）：

```bash
node scripts/install-plugin.mjs install
node scripts/install-plugin.mjs status
node scripts/install-plugin.mjs uninstall
```

---

## 核心功能

1. **全格式壁纸路径直设**：
   - 本地静态/动态图片（`.jpg` / `.png` / `.webp` / `.gif` / `.bmp` / `.avif`）与本地视频（`.mp4` / `.webm` / `.mov` / `.m4v` / `.mkv`）。
   - **Wallpaper Engine 场景壁纸（`scene.pkg`）**：纯 Node.js 解码 `TEXV/TEXI/TEXB`，支持内嵌 PNG/JPG/WEBP、**4K 内嵌 MP4 视频纹理**，以及 **LZ4 + DXT1 / DXT3 / DXT5 / RGBA8888** 压缩纹理无损还原。
   - **Wallpaper Engine 视频 / 网页壁纸**：直接支持 `type: "video"`（大体积 4K 视频零拷贝 `Range 206` 流式播放，不重复占用硬盘）与 `type: "web"`（沙盒渲染本地 `index.html` 动态网页壁纸）。
   - **Steam 创意工坊总目录扫描**：直接粘贴如 `...\steamapps\workshop\content\431960` 总目录即可自动扫描全部工坊壁纸并一键点击应用。
2. **读取当前桌面壁纸**：
   - Windows：优先探测正在运行的 **Wallpaper Engine** 各显示器当前壁纸（支持选择 `Monitor0` / `Monitor1` / ...），未运行时自动回退读取系统静态壁纸（`WallPaper` / `TranscodedWallpaper`）。
   - macOS / Linux：支持自动读取当前桌面壁纸（`osascript` / `gsettings`）。
3. **单图 / 短视频上传与壁纸库管理**：在面板内点击或拖拽上传图片或短视频，自动生成视频封面缩略图并持久化保存，支持一键切换与删除。
4. **自动吸色 & 自定义主体颜色**：
   - **自动吸取壁纸主色**：根据当前壁纸自动提取高亮主色、用户气泡底色与深色磨砂底色（自动同步聊天界面与控制面板本身配色）。
   - **自定义主体颜色**：支持取色器、`#RRGGBB` 输入与快捷色盘，聊天界面与 **Wallpaper Studio** 控制面板同步响应，一键恢复自动吸色。
5. **动态壁纸与主题联动氛围动效（零依赖）**：
   - **原生视频动态引擎**：硬件解码播放 MP4/WebM/内嵌 MP4 动态壁纸，支持播放/暂停、倍速调节（`0.5x–1.5x`）、**窗口失焦自动休眠**（后台 GPU 占用归零）与**节能降模糊**。
   - **静态图 / Scene 氛围微动效**：为任意静态壁纸提供 4 种主题色联动动效——`呼吸微视差`、`流光星尘`、`柔光飘落`、`极光呼吸`，支持强度调节与帧率上限（`24 / 30 / 60 fps`）。
6. **精简预设、背景微调与亮区护字开关**：
   - 三套预设：`V1 金镜留白` / `V2 琥珀浮窗`（默认）/ `V3 玄茶玉金`。
   - 核心滑块：`气泡浓度`（5%–95%）、`壁纸模糊`（0–24px 背景高斯模糊）与 `背景压暗`（0%–60% 亮暗调节）。
   - **亮区文字防遮挡双开关**（壁纸局部过亮时可按需开启，支持独立或叠加）：
     - `护字卡片层`（方案一）：为每轮 AI 回复套上单张统一的毛玻璃护字卡片（无嵌套子框），并为行内代码与文件链接加上高对比深色胶囊底。
     - `局部高光压暗`（方案三）：实时分析壁纸 20×12 区域亮度，仅对过亮区域局部平滑补黑，暗部保持 0% 遮罩。
7. **深浅色模式全兼容 & 严格隔离其他插件**：
   - 同时适配 Antigravity 深色与浅色主题（覆盖 Tailwind v4 `--color-*` 前景色变量，确保浅色客户端下聊天文字依然清晰可读）。
   - 主题与透明样式仅作用于当前聊天界面与左侧边栏，不覆盖全局 `:root`/`body` 原生变量，确保用量监控等其他插件的页面、弹窗和悬停预览保持原生不透明清晰度。
   - 默认不在聊天区顶部显示悬浮工具条，设置完全集中在右侧 **Wallpaper Studio** 面板。
8. **GitHub 检查更新与本地化更新**：
   - 通过无 `api.github.com` 限额的 **Git Smart HTTP + Raw** 通道检查 `https://github.com/LeurDeLis/agy-wallpaper-studio` 最新版本。
   - Git 克隆安装走安全快进更新（自动拦截脏工作区保护本地改动）；ZIP 安装走纯 Node.js 下载校验覆盖；支持可选 HTTP 代理配置，更新后自动热重启后端。
9. **一键还原原生界面**：点击「还原原生」立即清除全部注入图层与样式，100% 恢复 Antigravity 原版界面。

---

## 对话 / MCP 工具

插件内置 MCP 服务 `wallpaper-studio_host`，可直接在对话中用自然语言调用：

- `wallpaper_get_state`：查看当前壁纸、主体色、预设及探测到的桌面壁纸列表
- `wallpaper_set_path`：传入本地图片/视频路径、Wallpaper Engine 目录或 `scene.pkg`
- `wallpaper_use_desktop`：一键读取并应用当前桌面壁纸（可选 `monitor`）
- `wallpaper_set_accent`：自定义主体颜色（如 `#f48fb1`）或传 `auto` 恢复自动吸色
- `wallpaper_apply_or_restore`：切换预设、调节 `alpha` / `wallpaperBlur` / `dim` / `ambientEffect` / `videoPlaybackRate` 或还原原生界面
- `wallpaper_check_update`：检查 GitHub 新版本或执行本地化更新（`action: "check" | "apply"`）
- `wallpaper_open_studio`：查看当前运行状态与本地面板链接

---

## 目录结构

```text
agy-wallpaper-studio/
├── plugin.json                        # Antigravity 插件清单
├── mcp_config.json                    # MCP 入口配置（${PLUGIN_ROOT} / ${PLUGIN_DATA}）
├── README.md / README.en.md           # 中 / 英文说明文档
├── assets/
│   ├── logo.svg                       # 插件图标
│   ├── screenshots/                   # 9 套内置壁纸实机效果图
│   └── wallpapers/                    # 9 套内置精选壁纸（6 静态 + 3 动态视频与封面）
├── scripts/
│   └── install-plugin.mjs             # 本地开发挂载/卸载脚本
├── sidecars/panel/
│   ├── sidecar.json                   # Sidecar 面板声明
│   ├── main.mjs                       # 官方 SidecarApp 入口（含后端变更热重启）
│   ├── mcp-entry.mjs                  # MCP Stdio 入口与工具集
│   ├── bridge-daemon.mjs              # 独立后台守护进程（与 Sidecar 共享配置与租约，Sidecar 存活时动态让权）
│   ├── studio.html                    # 控制面板 UI（主题色随配置同步）
│   └── backend/                       # 配置、PKG/TEX/LZ4/DXT 解码、壁纸源、取色、CDP、更新器、回环桥接
└── core/
    ├── theme_runtime.js               # 聊天界面实时注入、视频播放与氛围动效运行时
    └── palette.py                     # 可选高精度 HSV 主色提取（Pillow）
```

---

## 常见问题

- **更新后控制面板没有立刻显示新界面？**  
  点击面板右上角的 **`↻`** 刷新按钮，或关闭并重新打开 `Wallpaper Studio` 标签页即可。
- **检查更新时网络超时？**  
  在「5. 插件设置与 GitHub 更新」中填入本地 HTTP 代理地址（例如 `http://127.0.0.1:7897`）后再点击检查更新即可。
- **想恢复原版界面或卸载？**  
  在面板顶部点击「还原原生」即可立即还原；在 **Customizations / Plugins** 中禁用或卸载 `wallpaper-studio` 即可。

---

## 更新日志

- **v1.1.4**：修复设置其他壁纸后重启 Antigravity 回退为默认第一张壁纸的问题——统一 Sidecar / MCP / Daemon 数据目录与跨进程共享租约，加入 JSON 原子写入、守护进程动态让权及 DOM 壁纸 ID / 过期端口自动自愈（兼容旧 `plugin_data` 配置自动迁移）。
- **v1.1.3**：全面兼容 Antigravity 浅色模式（覆盖 Tailwind v4 `--color-*` 前景色变量与显式浅色文字）。
- **v1.1.2**：优化「护字卡片层」视觉样式，每轮 AI 回复合并为单张统一毛玻璃卡片，去除嵌套子框。
- **v1.1.1**：Sidecar 始终绑定独立回环媒体桥接端口，修复重启后端口残留导致的图片/视频加载失败。
- **v1.1.0**：内置 9 套精选壁纸（含动态视频与氛围微动效）、完整 `scene.pkg`/视频/网页壁纸支持、护字双开关、插件样式隔离与 GitHub 本地化更新器。
