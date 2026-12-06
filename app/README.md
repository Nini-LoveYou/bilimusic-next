# BiliMusic Next

基于 Tauri 2 的 Windows 桌面音乐播放器：React 负责界面，Rust 负责 B 站 API、本地媒体、账号会话和媒体代理。

## 功能

- B 站搜索、扫码登录、收藏夹浏览与管理，支持 Hi-Res / FLAC / AAC 音质选择。
- B 站音频经本地代理播放；支持封面缓存、多尺寸变体、主色提取和黑胶视觉。
- 本地音乐文件与文件夹导入，读取并写入标题、艺人、专辑和封面标签。
- 歌单、我喜欢的音乐、播放历史、最近播放和完整播放队列。
- B 站歌曲下载：原生 FLAC 保留、MP4 封装 FLAC 无损提取、AAC 转 MP3 320K，支持断点续传、失败重试和标签写入。
- 下载内容管理：自定义目录、打开文件夹、定位文件、单曲/全部清理。

## 技术栈

- 前端：React 19、TypeScript、Vite、Zustand、dnd-kit。
- 后端：Rust、Tauri 2、axum、reqwest、lofty、symphonia、mp3lame-encoder。
- 测试：Rust 单元测试；前端 Vitest。

## 开发

```bash
cd app
npm install
npx tauri dev
```

只调试界面时可以运行 `npm run dev`，但 `invoke` 相关功能只在 Tauri 窗口内可用。

## 验证

```bash
# 前端类型检查与生产构建
cd app
npm run build

# 前端单元测试
npm test

# Rust 单元测试
cd app/src-tauri
cargo test --lib
```

## 打包

```bash
# 本机验收用 debug 构建
cd app
npx tauri build --debug --no-bundle

# 正式发布用 release 构建
npx tauri build --no-bundle
```

产物位于 `app/src-tauri/target/<profile>/bilimusic-next.exe`。安装、桌面快捷方式和数据目录约定见根目录 `项目索引.md`。

## 数据位置

- `npx tauri dev` 使用系统 AppData。
- 打包版把 `data` 和 `cache` 放在 exe 同级目录；安装目录不可写时回退 AppData。
- B 站登录 Cookie 在 Windows 上通过当前用户 DPAPI 加密后保存为 `account-session.bin`，旧版明文 `account-session.json` 和更早的 `bilibili-cookies.json` 会在首次启动时自动迁移并删除；旧 AppData 回滚备份中的文件不在自动清理范围内。
- 歌单、播放历史、下载任务和播放会话保存在 WebView 的 localStorage 中。

## 文档

- `项目索引.md`：目录导航与任务入口。
- `AGENTS.md`：协作约定与验证要求。
- `plan.md`：尚未完成的任务。
- `变更日志.md`：已完成任务与验证记录。
- `文档/视觉规范.md`：已确认的视觉与窗口行为。

## 说明

本项目仅用于个人学习和本地播放，不提供音源上传或分发能力。B 站内容的版权归原作者和平台所有。
