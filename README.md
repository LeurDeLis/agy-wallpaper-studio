# Antigravity Wallpaper Studio

为 **Antigravity** 桌面客户端打造的轻量级壁纸与自适应主题插件。**零外部 npm 依赖、零修改客户端安装文件（不动 `app.asar`）**，通过右侧边栏原生 **Wallpaper Studio** 面板即可一站式换壁纸、吸色/自定义主题色、调节透明玻璃感并随时一键还原原生界面。

参考 [`antigravity-usage-monitor`](https://github.com/yuhuan2498281558/antigravity-usage-monitor) 的插件目录与 `SidecarApp` + 轻量 MCP 架构开发。

---

## 效果图

| 自定义主题色 · 暮紫罗 (`#c59bff`) | 自动吸色 · 默认琥珀金 (`V2`) |
| :---: | :---: |
| ![紫色主题效果图](assets/screenshots/preview-purple.jpg) | ![琥珀主题效果图](assets/screenshots/preview-amber.jpg) |

---

## 一句话让 AI 安装（推荐）

直接把下面这句话发给 Antigravity 对话框即可自动安装使用（请将仓库地址替换为你的实际 Git 仓库 URL）：

> 把 `https://github.com/<your-user>/agy-wallpaper-plugins` 克隆到 `~/.gemini/config/plugins/wallpaper-studio` 并启用插件

Windows PowerShell 等价手动命令：

```powershell
git clone https://github.com/<your-user>/agy-wallpaper-plugins "$env:USERPROFILE\.gemini\config\plugins\wallpaper-studio"
```

macOS / Linux 等价手动命令：

```bash
git clone https://github.com/<your-user>/agy-wallpaper-plugins ~/.gemini/config/plugins/wallpaper-studio
```

克隆完成后：
1. 在 **Customizations / Plugins** 中确认 `wallpaper-studio` 已启用（首次安装若未立即出现，重启一次 Antigravity 桌面客户端）。
2. 点击右侧栏 **`+`** 菜单，打开 **Wallpaper Studio** 标签页即可使用。

> 无需运行 `npm install`，也无需额外配置环境变量。所有用户上传的壁纸与配置均保存在插件数据目录 `${PLUGIN_DATA}`（默认 `~/.gemini/antigravity/sidecar_data/wallpaper-studio/panel/data/`），不会污染仓库目录。

### 本地开发挂载

如果你正在本地仓库目录中开发调试插件，可使用内置脚本建立目录联接（Windows Junction / Unix Symlink）：

```bash
node scripts/install-plugin.mjs install
# 查看状态 / 卸载联接
node scripts/install-plugin.mjs status
node scripts/install-plugin.mjs uninstall
```

---

## 核心功能

1. **壁纸路径直设**：粘贴任意本地图片路径、**Wallpaper Engine 创意工坊目录**或 `scene.pkg` 文件路径，自动提取无水印原图并设为应用壁纸（内置严格 JPEG/PNG/WEBP/GIF 头校验，提取失败自动回退预览图）。
2. **读取当前桌面壁纸**：
   - Windows：优先探测正在运行的 **Wallpaper Engine** 各显示器当前壁纸（支持选择 `Monitor0` / `Monitor1` / ...），未运行时自动回退读取系统静态壁纸（`WallPaper` / `TranscodedWallpaper`）。
   - macOS / Linux：支持读取桌面壁纸路径（`osascript` / `gsettings`）。
3. **上传单张图片**：在面板内点击或拖拽单张图片上传，持久化保存至插件数据目录，跨窗口/跨重启自动同步，并支持壁纸库内一键切换与删除。
4. **自动吸色 & 自定义主体颜色**：
   - **自动吸取壁纸主色**：根据当前壁纸自动提取高亮主色、用户气泡底色与深色磨砂底色（有 Python + Pillow 时使用高精度 HSV 加权算法；无 Python 环境时自动回退浏览器 Canvas 提取并持久化）。
   - **自定义主体颜色**：通过取色器、`#RRGGBB` 输入或快捷色盘自定义主体色，全界面（侧边栏高亮、顶栏边框、对话卡片、输入框、代码徽章、滚动条）实时联动跟随，一键恢复自动吸色。
5. **三套预设与透明度微调**：
   - `V1 金镜留白`：壁纸适度右移，平衡阅读与观赏。
   - `V2 琥珀浮窗`（默认）：主体居中透亮，低浓度通透玻璃卡片。
   - `V3 玄茶玉金`：高浓度深底护眼模式，适合长时间阅读编码。
   - 实时滑动调节**气泡浓度 / 壁纸亮度 / 背景压暗**。
6. **界面清爽无遮挡**：默认**不在聊天区顶部显示悬浮工具栏**，所有设置集中在右侧 **Wallpaper Studio** 插件面板中（面板内仍提供可选开关，需要时可随时开启聊天窗快捷悬浮条）。
7. **一键还原原生界面**：随时点击「还原原生」立即清除全部注入样式与图层，100% 恢复 Antigravity 原版界面。

---

## 对话 / MCP 工具

插件同时暴露轻量 MCP 工具，可直接用自然语言操作：

- `wallpaper_get_state`：查看当前壁纸、主体色、预设及探测到的桌面壁纸列表
- `wallpaper_set_path`：传入本地图片路径 / Wallpaper Engine 目录 / `scene.pkg`
- `wallpaper_use_desktop`：一键读取并应用当前桌面壁纸（可选 `monitor`）
- `wallpaper_set_accent`：自定义主体颜色（如 `#7cc4fa`）或传 `auto` 恢复自动吸色
- `wallpaper_apply_or_restore`：切换预设 / 调节透明度亮度或还原原生界面
- `wallpaper_open_studio`：打开 **Wallpaper Studio** 控制面板

---

## 目录结构

```text
agy-wallpaper-plugins/
├── plugin.json                        # Antigravity 插件清单
├── mcp_config.json                    # MCP 入口配置（${PLUGIN_ROOT} / ${PLUGIN_DATA}）
├── assets/
│   ├── logo.svg                       # 插件图标
│   ├── screenshots/                   # 实机效果图
│   └── wallpapers/empress-of-grace.jpg # 内置默认壁纸
├── scripts/
│   └── install-plugin.mjs             # 本地开发挂载/卸载脚本
├── sidecars/panel/
│   ├── sidecar.json                   # Sidecar 面板声明
│   ├── main.mjs                       # 官方 SidecarApp 入口（托管右侧面板与后台桥接）
│   ├── mcp-entry.mjs                  # MCP Stdio 入口与工具集
│   ├── bridge-daemon.mjs              # 独立后台守护进程（Sidecar 存活时自动让位）
│   ├── studio.html                    # 控制面板 UI（兼容 Sidecar / 本地桥接 / MCP App）
│   └── backend/                       # 配置、壁纸源解析、取色、CDP 客户端、受保护回环桥接
├── core/
│   ├── theme_runtime.js               # 客户端实时注入样式与主题变量运行时
│   └── palette.py                     # 可选高精度 HSV 主色提取（Pillow）
└── cli.py / plugin_studio.pyw / *.bat # 保留的独立 Python 工具（可选）
```

---

## 常见问题

- **切换壁纸或颜色后局部仍未刷新？**  
  请确认在 `Wallpaper Studio` 插件页更新/重启插件（关闭并重新打开右侧 `Wallpaper Studio` 标签页），或点击面板顶部的「应用 / 刷新」按钮。
- **Wallpaper Engine 某张壁纸导入失败或预览破图？**  
  部分加密/压缩纹理的 `scene.pkg` 不包含未压缩的 JPG/PNG 原图，插件会自动跳过非法字节并回退至该壁纸目录的 `preview.gif` / `preview.jpg` / `preview.png`。
- **想恢复默认显示或卸载？**  
  面板内点击「还原原生」即可恢复原版界面；在 **Customizations / Plugins** 中关闭或卸载 `wallpaper-studio` 即可。
