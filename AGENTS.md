# BiliMusic Next · Agent 约定

## 上下文选择

- 目标明确：先用 `rg` 搜索组件名、类名或中文文案，只读命中的文件和章节，不要通读整份文档；命中不足再查 `项目索引.md`。
- 目标模糊、要求“继续/接手/看看项目”：读 `项目索引.md` 和 `plan.md`；按需读 `文档/视觉规范.md` 的对应章节；`变更日志.md` 只按关键词搜索，不整篇读。
- 项目索引是导航，不是完整清单。路径失效时先搜索，再修正索引。
- 不要假设自己记得上一条对话；重要决策必须写进文档。

## 协作

- 开工先执行 `git status --short`；未提交改动视为其他人正在进行的工作。
- 只改任务范围，不重排、不格式化无关代码。
- `plan.md` 是活文档：开始时写任务，完成后删除；结果和验证写入 `变更日志.md`。
- 完成任务并通过验证后，默认在本地提交一次；同一任务反复修改只在稳定点提交，不每改一行提交。
- 纯文档改动可单独提交，不需要构建；代码改动提交前按「验证与验收」执行对应构建/测试。
- 提交信息用 `type(scope): 中文描述`，并在末尾追加 `Agent: <display name> (<canonical task name>)`，例如 `Agent: Codex (/root)`；需要时再追加 `Task: <task-slug>`，用于区分执行 agent。
- 保持仓库作者身份统一，不改 `git config`；不创建分支、不改写历史、不 push，除非用户明确要求。
- 不提交构建产物、依赖目录、临时截图或本机账号数据。

## 硬约束

- React 只通过 `invoke` 调用 Rust；命令必须在 `app/src-tauri/src/lib.rs` 的 `invoke_handler` 中注册。
- B 站网络、登录、搜索、收藏夹和播放流解析放在 `app/src-tauri/src/bilibili.rs`。
- 本地文件、音频元数据、封面和 Range/HTTP 媒体服务放在 `app/src-tauri/src/local_media.rs`。
- 全局只能存在一个用于播放的 `HTMLAudioElement`；播放状态由 Zustand 管理。
- `app/src/App.css` 是唯一全量样式入口；视觉以 `文档/视觉规范.md` 为准。
- 持久化键必须兼容旧数据；不记录 Cookie、令牌、完整本机路径或用户媒体内容。

## 验证与验收

- 前端改动先用 `npx tauri dev` 给用户看，没运行就自己启动；改 Rust 时 dev 自动重编译并重启。用户确认前不构建、不测试、不提交，也不替换安装版。
- 用户确认后、提交前：前端在 `app/` 执行 `npm run build`，Rust 在 `app/src-tauri/` 执行 `cargo test --lib`；通过后本地提交。
- 安装版验收：在 `app/` 执行 `npx tauri build --debug --no-bundle`，替换默认 debug 安装目录并重启；debug 版带控制台窗口属正常。
- 发 release：在 `app/` 执行 `npx tauri build --no-bundle`，安装到独立的 `Programs\BiliMusic Next Release`，用 `BiliMusic Next Release.lnk` 启动；不覆盖 debug。
- 替换前备份旧 exe，覆盖固定位置：debug `%TEMP%\bilimusic-debug-backup\BiliMusic Next.exe`，release `%TEMP%\bilimusic-release-backup\BiliMusic Next.exe`。不留时间戳或多份备份。
- 纯文档改动不构建、不重启。
- 默认不截图、不录屏、不模拟鼠标键盘；只有用户明确要求时才操作电脑。
- 交付时报告实际执行的命令和结果；未运行的验证明确写“未运行”。
