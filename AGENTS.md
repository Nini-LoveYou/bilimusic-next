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

- 改前端提交前至少在 `app/` 执行 `npm run build`；改 Rust 至少在 `app/src-tauri/` 执行 `cargo test --lib`。
- 改前端（`app/src` 下的 `.tsx` / `.ts` / `.css`、`app/index.html`、`app/public` 等）默认走 `npx tauri dev` 热更新：在 `app/` 启动并保持终端和 dev 窗口运行，改字、样式、交互等保存文件即自动刷新/重载，不重新打包、不替换 `Programs` 里的安装版，也不重启 dev 进程。让用户改前端时先确认 dev 已启动，并告诉用户可以直接编辑 `app/src` 文件、保存查看，不用等 agent 走构建流程。
- 只有需要安装版验收、生成 release、改 Rust/Tauri 配置或依赖时，才走完整构建/替换流程。改 Rust 时 `tauri dev` 会重新编译并重启 dev 窗口。
- 测试阶段本机验收在 `app/` 执行 `npx tauri build --debug --no-bundle`，然后把 debug 产物替换到已安装目录；本机安装目录和桌面快捷方式默认使用 debug 构建，debug 版会显示控制台窗口，属预期现象。
- 正式发行构建在 `app/` 执行 `npx tauri build --no-bundle`，用于里程碑验收和最终发布。
- 需要保留 debug 同时试用 release 时，release 安装到独立目录并使用 `BiliMusic Next Release.lnk`；不要覆盖默认 debug 安装目录。
- 需要安装版验收时的代码改动流程：构建/测试 → 替换已安装程序（测试阶段为 debug）→ 重启 → 通知用户验收；不要用这套流程处理日常前端小改。
- 替换已安装程序前的旧版备份只滚存一份，每次直接覆盖同一位置：debug 用 `%TEMP%\bilimusic-debug-backup\BiliMusic Next.exe`，release 用 `%TEMP%\bilimusic-release-backup\BiliMusic Next.exe`；不要按日期或时间戳新建备份目录或备份文件（包含无扩展名的单文件），也不要保留多份历史备份。
- 纯文档改动不构建、不重启。
- 默认不截图、不录屏、不模拟鼠标键盘；只有用户明确要求时才操作电脑。
- 交付时报告实际执行的命令和结果；未运行的验证明确写“未运行”。
