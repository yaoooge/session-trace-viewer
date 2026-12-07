# Session Trace Viewer 技术架构

浏览器使用 Vue 3、Vite 和 TypeScript。会话在浏览器中解析和统计，历史以及分组存入 IndexedDB。OpenCode SQLite 由监听回环地址的 Node.js Session API 只读访问。工作区采用 `personal-workbench` 的应用外壳、业务模块、公开入口与共享主题模式。目录约束见 [AGENTS.md](../AGENTS.md)。

## 目录结构

```text
src/
├── main.ts / App.vue
├── app/                     # 工作区布局、导航和跨模块编排
├── modules/
│   ├── library/             # 导入、导出、历史、分组管理及持久化
│   ├── trace/               # 单会话概览、过程分析、执行时间线和详情
│   └── comparison/          # 分组成员比较、指标图表、工具差异和 AI 分析
├── domain/
│   └── trace/               # 会话契约、解析、STEP/PART、耗时及 Token 规则
├── platform/               # OpenCode 本机 API 等平台适配
└── shared/                 # 公共展示、格式化、交互和主题
```

`app` 通过各模块的 `index.ts` 组装视图和用例；模块使用 `domain/trace`、`platform` 和 `shared` 的公开能力。三个业务模块之间通过 `app` 传递数据和事件。共享领域代码保持纯 TypeScript。`components/`、`composables/` 和持久化子目录随实际文件建立。

测试放在根目录的 `tests/unit/` 和 `tests/integration/`。Node.js API 的实现位于 `server/`。

## 职责与复用

| 归属 | 职责 |
| --- | --- |
| `app` | 工作区管理顶栏、侧栏、面包屑、当前会话来源和返回目标。跨模块事件带上会话或分组标识。 |
| `library` | 接收文件和 OpenCode 来源，生成稳定的会话 ID，打开与导出原始记录。持有历史、分组及写入结果，集中刷新和旧记录兼容读取。保留现有 `sessionStore.ts` 的单一仓储及事务边界。历史列表和导入抽屉共同使用会话搜索条件。 |
| `trace` | 持有概览、过程、时间线页签和滚动位置，负责筛选、STEP 多选、Task 折叠、详情抽屉及证据定位。列表和耗时图消费同一份可见 STEP 投影和选择状态。保留过程分析的首次进入懒加载与切换会话时的重置。 |
| `comparison` | 消费当前分组和会话快照，持有指标/工具页签、显示维度、参与比较的成员及摘要缓存。通过类型化事件请求成员写入、设基准和跳转，由 `app` 交给 `library` 或 `trace`。对比摘要消费最小只读会话输入，缓存沿用记录对象身份。 |
| `domain/trace` | 保存共同使用的会话类型与纯规则。解析、详情与对比复用 STEP、耗时、Token 和异常归集。解析与归档使用原始输入的数据契约，IndexedDB 记录类型由 `library` 管理。 |
| `platform` | OpenCode Session API 客户端集中处理 fetch、响应收窄和取消信号。导入视图管理最近路径和检索状态。 |
| `shared` | 复用时间和日期格式、基础主题、通用按钮与弹层样式，以及背景点击判定。初始焦点、STEP/PART 返回层级和证据跳转由业务组件控制。图表交互和专属图例留在所属模块。 |

工作区将对比页的工具或异常条件传给单会话页。工具条件用 `undefined` 表示全量，用 `null` 表示未命名工具。将导入记录写入分组、从历史移除会话均使用跨两个对象仓库的 IndexedDB 事务。

历史和详情的重命名通过 `library` 更新同一条 IndexedDB 会话记录的标题。分组通过会话 ID 引用该记录，归档使用当前标题和原始内容。

OpenCode 工作目录来自会话自身的 `info.directory` 或 SQLite `session.directory`。数据库导入列表用该列搜索，旧数据库缺少该列时仍可按标题和 ID 搜索。历史记录缓存目录以支持路径搜索，旧 IndexedDB 记录读取时从已保存的原始内容恢复目录。

AI 分析复用 `comparison` 的指标和选中范围，浏览器通过 `platform` 把确认后的输入交给本机 Node API。模型配置历史存到本机 SQLite，由服务端加密保存手动输入的凭据。浏览器仅持久化当前配置 ID，发送时携带确认过的配置版本。工作区消费 STEP 证据事件，并通过 `trace` 的公开入口打开详情抽屉。 [AI 对比设计](requirements/ai-session-comparison/DESIGN.md)

边界测试检查跨模块内部导入、反向依赖、前端导入服务端源码及循环依赖。[测试实现](../tests/integration/architecture/frontendBoundaries.test.ts)

## 验收

| 范围 | 验收项 |
| --- | --- |
| 工程 | `npm test`、`npm run build` 通过；前端入口通过 `npm run dev` 打开；外壳只依赖公开入口，领域代码可脱离 Vue 和浏览器测试。 |
| 导入与存储 | HarmonyBot Markdown、OpenCode JSON、现有归档和本地数据库都能导入。旧 IndexedDB 记录可打开；缺失的历史数据库路径和旧 STEP 计数按现有规则恢复；同一个 Session ID 来自不同自定义 SQLite 时可分别保存；导出再导入能恢复原始内容及标题。 |
| 历史与分组 | 分组去重、添加、基准切换、移除和撤销符合现行行为；从组内移除仍可在历史打开，从历史删除同步维护各组成员及基准；导入到分组失败时维持原子性。 |
| 单会话与对比 | STEP/PART 口径、Token 缺失与真实零值、耗时来源、Task 阶段和同口径差值与基线一致。筛选、折叠、多选、对比跳转及回到原分组均可操作。 |
| 交互与样式 | 按 `DESIGN.md` 在 1024px 与 1440px 检查布局、对话框、图表和表格。覆盖 Escape、关闭后焦点恢复、证据跳转后的滚动与焦点，以及快速切换数据库时已取消请求的结果处理。 |
