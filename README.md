# BiliMusic Next

基于 **Tauri 2 + React + Rust** 构建的轻量级 Windows 桌面音乐播放器，集成 **B 站音频/视频播放与收藏管理** 和 **本地音乐库管理**。

---

## 📦 下载与安装

- 前往 [GitHub Releases](https://github.com/Nini-LoveYou/bilimusic-next/releases/latest) 下载最新的 `*-setup.exe` 安装包。
- 仅支持 64 位 Windows，依赖系统的 WebView2 Runtime（Windows 11 和大多数 Windows 10 已自带）。
- 首次安装请使用 NSIS 安装包；直接复制裸 exe 不保证后续自动更新。之后有新版本时，进入「偏好与设置」即可在页头看到「新版本✨」，点开确认后自动下载、校验签名、安装并重启，数据会保留。
- 程序暂未做 Windows 代码签名，首次运行可能出现 SmartScreen 提示，可选择「更多信息 → 仍要运行」。

---

## ✨ 主要特性

### B 站音乐集成
- **账号与收藏夹**：支持 B 站扫码登录，同步、新建与管理个人收藏夹。
- **搜索与音质选择**：支持 B 站视频/音频搜索、多 P 分集选择以及音质切换，并支持同步视频画面播放。
- **剪贴板分享识别**：自动识别剪贴板中的 B 站视频链接或短链，弹窗一键播放或加入队列。

### 本地音乐与歌单
- **多方式导入**：支持选择本地音频文件、导入整个文件夹，以及拖拽文件/文件夹直接导入。
- **歌单与封面管理**：支持自建歌单、拖拽排序、封面裁剪与自定义封面，自动提取封面主色。
- **元数据编辑**：内置音频标签读写（基于 `lofty`），支持编辑曲目标题、艺人、专辑等信息。
- **本地媒体代理**：Rust 后端内置 Axum HTTP Range 媒体服务与封面缓存，保障本地与代理流媒体稳定播放。

### 播放体验与桌面交互
- **播放器与队列**：单全局音频实例搭配 Zustand 状态管理，支持播放队列抽屉、播放历史与首页概览。
- **多源歌词**：支持本地歌词读取、B 站视频字幕拉取与在线歌词搜索，提供歌词抽屉与全屏播放页。
- **灵动岛（Dynamic Island）**：支持桌面悬浮迷你灵动岛形态，配合系统托盘与全局快捷键快速唤起窗口。

### 下载中心与格式处理
- **下载管理**：支持后台下载队列、暂停/取消、进度同步、自定义下载目录与文件命名规则。
- **音频提取与转码**：支持从 MP4 容器提取原生 FLAC 音频流，以及转码输出 320kbps MP3 并写入元数据与封面。

### 个性化、备份与更新
- **外观与偏好**：支持明暗主题切换、主题色与字号调节、快捷键自定义。
- **数据备份与诊断**：支持用户数据 JSON 导入/导出备份与诊断日志导出。
- **应用内自动更新**：支持基于 GitHub Releases 与签名校验的 NSIS 安装包自动下载、校验与更新重启。

---

## 🛠 技术栈

| 层级 | 主要技术 |
| --- | --- |
| **桌面框架** | Tauri 2 (`single-instance`, `window-state`, `updater`, `dialog`, `opener`, `tray-icon`) |
| **前端** | React 19, TypeScript, Vite 8, Zustand 5, `@dnd-kit`, `qrcode.react` |
| **后端** | Rust (Edition 2024), Tokio, Axum 0.8, Reqwest |
| **音频与图像** | `lofty` (标签读写), `symphonia` (解码), `mp3lame-encoder` (MP3 编码), `image` (封面处理) |
| **测试** | Vitest + React Testing Library (前端), `cargo test` (Rust) |

---

## 📁 目录结构

```text
bilimusic-next/
├── app/                      # Tauri 应用主目录
│   ├── src/                  # React 前端页面、组件、Store 与样式 (App.css)
│   ├── src-tauri/            # Rust 后端与 Tauri 配置
│   │   ├── src/
│   │   │   ├── bilibili/     # B 站登录、搜索、播放、收藏夹、字幕与下载
│   │   │   ├── local_media/  # 本地曲目、封面缓存、歌词与元数据处理
│   │   │   ├── audio_convert.rs # FLAC 提取与 MP3 转码
│   │   │   ├── downloads.rs  # 下载队列与文件规则
│   │   │   ├── island.rs     # 灵动岛与托盘控制
│   │   │   ├── updater.rs    # 应用内检查更新、签名校验与进度上报
│   │   │   └── lib.rs        # Tauri 插件与命令注册入口
│   │   └── tauri.conf.json   # 应用与打包/更新配置
│   └── package.json
├── scripts/                  # 开发启动与版本管理脚本
│   ├── start-dev.cmd         # 启动 Tauri 开发环境
│   └── bump-version.ps1      # 同步更新前后端版本号
├── 文档/                     # 设计与视觉规范文档
├── .github/workflows/        # CI 自动构建与 Release 发布工作流
├── 项目索引.md               # 模块导航与发版说明
└── 变更日志.md               # 版本变更记录
```

---

## 🚀 开发与构建

### 环境要求
- **操作系统**：Windows (x64)
- **Node.js**：推荐 24.x（与 CI 环境一致）
- **Rust**：Stable 工具链（含 MSVC 构建工具与 WebView2 运行时）

### 本地开发
```powershell
cd app
npm install
npx tauri dev
```
也可以直接运行仓库根目录的 `scripts/start-dev.cmd`。

### 测试与构建
```powershell
# 前端构建与单元测试
cd app
npm run build
npm test

# Rust 单元测试
cd app/src-tauri
cargo test --lib
```

### 版本发布
本项目通过 GitHub Actions (`.github/workflows/release.yml`) 在推送 `vX.Y.Z` 标签时自动构建带更新签名的 Windows NSIS 安装包并发布 Release：

首次使用需在 GitHub 仓库的 `Settings → Secrets and variables → Actions` 配置 `TAURI_SIGNING_PRIVATE_KEY` 与 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（私钥和密码），之后每次发版：

```powershell
# 1. 同步更新版本号
.\scripts\bump-version.ps1 0.3.1

# 2. 更新 变更日志.md，完成上方构建与测试

# 3. 提交版本改动并打标签
git add -A
git commit -m "chore(release): v0.3.1 ..."
git tag -a v0.3.1 -m "BiliMusic Next v0.3.1"

# 4. 推送 main 与标签，触发 CI 发布
git push origin main
git push origin v0.3.1
```

工作流会校验标签与应用版本一致，再测试、构建 NSIS、签名并发布 GitHub Release。已安装旧版的用户下次进入设置页时会自动看到「新版本✨」。

---

## 📄 相关文档

- [项目索引](./项目索引.md) — 各模块代码入口、本机安装路径与发版细则
- [变更日志](./变更日志.md) — 历史版本功能与修复记录
- [AGENTS.md](./AGENTS.md) — 仓库开发约定与约束

---

## 📄 许可证

当前仓库未附带 `LICENSE` 开源许可证；代码公开可见不代表授予复制、修改或再分发许可。B 站内容的版权归原作者和平台所有。
