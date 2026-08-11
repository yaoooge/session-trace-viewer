# Session Trace Viewer

一个完全在浏览器本地解析 session 文件的 Vue 3 + TypeScript 查看器。

## 支持格式

- HarmonyBot 导出的 Markdown session：识别 `thought`、`message_chunk`、`tool_call`、`plan` 等步骤，以及工具输入输出、状态和回合耗时。
- OpenCode JSON：识别 message/part、reasoning、工具调用、时间戳和 token usage。
- OpenCode Session ID：通过本机服务读取原始会话；官方导出不可解析时自动回退到本地 SQLite 数据库。
- OpenCode `todowrite` 任务阶段：在时间线中标记同一待办的步骤，支持按 Task 折叠并汇总耗时、Token 和工具调用；对跨级更新的清单显示为合并区间，不伪造精确边界。
- STEP 口径：OpenCode 中一组 `step-start … step-finish` 算 1 个 STEP；组内的 tool、reasoning、text 等称为 PART。总览、Task、时间线和历史列表统一使用 STEP 数。
- STEP 多选：可独立选择多个语义 STEP，汇总其墙钟耗时、Token、工具调用、PART 和异常数；Task 与 STEP 折叠不会清除选择。
- 已上传的 session 会保存到浏览器 IndexedDB，可从左侧列表重新打开、重命名或移除。

Markdown 本身没有逐次 token 时，界面会明确显示“未提供”，不会用估算值冒充真实数据。Markdown
中的 `duration` 是 assistant 响应耗时，并非完整 session 历时，因此只作为补充信息展示；OpenCode
JSON 的总耗时优先按“首次用户 Prompt → 最终 assistant 完成”的墙钟时间计算，因此包含中途用户确认等待、命令等待、设备操作及步骤间隔；
缺少消息级时间戳时才回退到 step 耗时求和。Task 耗时按该任务阶段的首尾时间跨度计算。若需要真实 token 和耗时，使用 OpenCode 原始 JSON 导出。

## 本地运行

```bash
npm install
npm run dev
```

浏览器打开终端显示的本地地址。`npm run dev` 会同时启动 Vue 页面和只监听 `127.0.0.1`
的 Session API。上传文件通过浏览器 File API 读取；Session ID 则从本机 OpenCode 数据源读取，
不会发送到外部服务。

默认数据库路径为 `~/.local/share/opencode/opencode.db`。如安装位置不同，可在启动 API 时设置
`OPENCODE_DB_PATH`。构建后可通过 `npm start` 在 `http://127.0.0.1:4174` 同时访问页面和 API。

## 验证

```bash
npm test
npm run build
```
