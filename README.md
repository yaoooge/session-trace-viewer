# Session Trace Viewer

一个完全在浏览器本地解析 session 文件的 Vue 3 + TypeScript 查看器。

## 支持格式

- HarmonyBot 导出的 Markdown session：识别 `thought`、`message_chunk`、`tool_call`、`plan` 等步骤，以及工具输入输出、状态和回合耗时。
- OpenCode JSON：识别 message/part、reasoning、工具调用、时间戳和 token usage。
- OpenCode 本地会话：可使用默认来源或指定 SQLite 文件，浏览列表并按标题、工作目录或 Session ID 搜索。默认来源的官方导出不可用或返回空内容时，自动回退到本地 SQLite 数据库。
- OpenCode `todowrite` 任务阶段：在时间线中标记同一待办的步骤，支持按 Task 折叠并汇总耗时、Token 和工具调用；对跨级更新的清单显示为合并区间，不伪造精确边界。
- STEP 口径：OpenCode 中一组 `step-start … step-finish` 算 1 个 STEP；组内的 tool、reasoning、text 等称为 PART。总览、Task、时间线和历史列表统一使用 STEP 数。
- STEP 多选：可独立选择多个语义 STEP，汇总其墙钟耗时、Token、工具调用、PART 和异常数。点击列表或耗时图中的 STEP，可在右侧抽屉查看 PART、原始输入输出和 Token。
- 过程分析：从当前会话统计重复读和命令、diff 与编辑热区、诊断事件与恢复。图表可切换上下文曲线和逐 STEP Token 消耗，并定位到原始步骤。可核对缓存计法时，消耗图支持扣除缓存读。
- 在「过程分析」点「会话改动」，再点带有 Diff 标记的文件名，可查看逐行增删、新旧行号和上下文。切换到「编辑记录」可追溯对应的 STEP 和 PART。只有行数的记录会提示缺少逐行差异。
- 「历史会话」可打开、重命名或移除已导入的会话，也可以批量将会话加入分组。会话、分组和对比基准均保存在当前浏览器的 IndexedDB 中。
- 在会话详情页可点标题旁的铅笔图标重命名。新名称会用于历史、分组对比和导出的归档。
- 会话详情页显示来源记录中的工作目录。历史列表可在「按工作目录筛选」中输入路径片段，并与搜索和来源筛选叠加。浏览 OpenCode 数据库或从历史添加会话到分组时，也可以按路径片段搜索。
- 分组对比：可在「分组对比」新建、搜索和编辑分组。从历史会话、文件或 OpenCode 数据库向分组添加会话。组内有至少两条会话时可比较耗时、总 Token、STEP、工具调用和工具异常，会话数量无固定上限。从分组移除会话后仍可在历史中打开。
- 每组柱以该指标的同口径最大值为 100%，基准有数据时优先采用基准口径。「原始值与基准差」展示原始数值和统计口径。工具差异表可打开筛选后的时间线。
- 「AI 分析」使用当前勾选和基准生成建议。通过「模型设置」选择 GLM、Kimi、DeepSeek 或 OpenAI 兼容端点，填 Model ID 与上下文窗口，再测试连接并保存。下次可从「已保存模型」切换或更新配置。选择「新建分析」可核对目标和完整记录。只有确认生成报告才会发送会话数据。 [AI 分析设计](docs/requirements/ai-session-comparison/DESIGN.md)

Markdown 本身没有逐次 token 时，界面会明确显示“未提供”，不会用估算值冒充真实数据。Markdown
中的 `duration` 是 assistant 响应耗时，并非完整 session 历时，因此只作为补充信息展示；OpenCode
JSON 的总耗时优先按“首次用户 Prompt → 最终 assistant 完成”的墙钟时间计算，因此包含中途用户确认等待、命令等待、设备操作及步骤间隔；
缺少消息级时间戳时才回退到 step 耗时求和。Task 耗时按该任务阶段的首尾时间跨度计算。若需要真实 token 和耗时，使用 OpenCode 原始 JSON 导出。

## 本地运行

使用 Node.js 22.13+（22.x）或 24+。在仓库根目录执行以下命令。`--include=dev` 确保安装开发和构建工具，即使已设置 `NODE_ENV=production`。Windows 上的 `npm ci` 会根据锁文件重新安装当前平台的依赖。

```sh
npm ci --include=dev
npm run dev
```

浏览器打开终端显示的本地地址。`npm run dev` 会同时启动 Vue 页面和只监听 `127.0.0.1`
的 Session API。JSON 和 Markdown 文件通过浏览器 File API 读取，OpenCode 数据库由本机 API 以只读方式打开。

模型历史默认存到 `~/.config/session-trace-viewer`。可通过 `XDG_CONFIG_HOME` 更改配置根目录，或用 `SESSION_TRACE_VIEWER_CONFIG_DIR` 指定模型配置目录。手动填写的 API Key 加密后存入本机数据库，解密密钥保存在同目录。环境变量提供的 Key 在请求时读取。

在「历史会话」点「导入会话」，或在分组内点「添加会话」，然后切换到「OpenCode 数据库」。最近会话和搜索结果按更新时间展示，每次显示 30 条，点击「加载更多」继续浏览。输入完整 Session ID 时也可直接点「读取 ID」。选择「自定义 SQLite」时，填入数据库的绝对路径或 `~/` 路径。从不同自定义数据库导入的同一 ID 会分别保存。

「历史数据库地址」保存在当前浏览器中，最多显示最近 12 个地址。打开「自定义 SQLite」时会带出上次使用的地址，也可以从下拉列表换用其他地址。

「默认 OpenCode」的数据库路径为 `~/.local/share/opencode/opencode.db`。如果设置了 `XDG_DATA_HOME`，则使用该目录下的 `opencode/opencode.db`。也可以在启动 API 时设置 `OPENCODE_DB_PATH` 来指定默认数据库，使按 ID 读取和浏览都直接使用该数据库。

## 导出和重新导入

在「历史会话」的操作栏或会话详情页选择「导出会话」，即可下载 `.session.json` 文件。导出保留原始文件名、会话名称和完整的原始内容。通过「导入会话」的「文件上传」选择该文件，可在其他浏览器或设备恢复 STEP、PART、耗时和 Token。从数据库导出的会话也可以直接通过文件恢复。

## 构建并启动

在仓库根目录安装完整依赖后执行以下命令，再打开 `http://127.0.0.1:4174` 访问页面和 API。

```sh
npm run build
npm start
```

## 验证

```sh
npm test
npm run build
```

## 工程文档

- [技术架构](docs/ARCHITECTURE.md)
- [界面设计规范](docs/DESIGN.md)
- [需求与原型](docs/requirements/README.md)
