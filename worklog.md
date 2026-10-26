# 开发日志 · WordBuddy

> 记录每个阶段的进展、关键决策与验证结果。新条目追加在文件末尾，已写内容不修改。

## 项目概况

| 项 | 内容 |
| --- | --- |
| 项目 | WordBuddy · 每日单词（浏览器背单词插件） |
| 技术栈 | Vite 5 + React 18 + TypeScript(strict) + Dexie 4 + Tailwind 3 |
| 目标平台 | Chrome / Edge 扩展，Manifest V3 |
| 当前版本 | v0.1.0 |
| 仓库路径 | `C:/Users/user/WorkBuddy/每日记录/word-buddy` |

---

## 2026-10-24 · 工程骨架与核心算法落地

### 完成内容

**工程化**
- 搭建 Vite 多入口构建：`popup.html` / `options.html` / `src/background/index.ts`，通过 `rollupOptions.output.entryFileNames` 把 Service Worker 单独输出为 `background/service-worker.js`。
- TypeScript strict 全量开启（`noUnusedLocals` / `noUnusedParameters` 等），`npm run build` = `tsc --noEmit && vite build`。
- Tailwind 3 接入并抽出 `.wb-btn / .wb-input / .wb-card / .wb-tag` 组件类；Popup 固定 400px 宽，Options 全屏。
- 图标用 `scripts/gen-icons.py` 生成（纯标准库写 PNG，无需 Pillow）。
- `npm install` + `npm run build` 通过；产物 `dist/` 结构完整（manifest、图标、离线词典、三份入口）。

**数据层 `src/db/`**
- `types.ts`：定义 `Word`（双层词本 + SM-2 参数）、`ReviewLog`、`NewWordInput`。
- `db.ts`：Dexie Schema v1，`words` 建 `++id, word, dateTag, *tags, nextReviewDate, [word+dateTag], updatedAt, lapses`，`reviewLogs` 建 `++id, wordId, reviewedAt, [wordId+reviewedAt]`。
- `wordRepo.ts`：唯一读写出口，含当天同词去重合并标签、到期查询（`belowOrEqual(today)`）、日期/自定义词本筛选、标签聚合、易错词排行。

**业务层 `src/core/`**
- `SM2Engine.ts`：纯函数实现，EF 更新公式 + 间隔 1/6/×EF 三阶段 + 遗忘归零 + EF 下限 1.3，另提供 `previewIntervals()` 供 UI 预览。
- `Validator.ts`：Levenshtein 编辑距离 + 词形变体生成（复数/过去式/进行时/`y→ies`/CVC 双写）+ 按词长自适应容差 + 拼写体检与修正建议 + 防照抄例句。
- `DictionaryService.ts`：离线优先（内存缓存 → 本地 JSON → 在线 API），在线请求超时静默降级。
- `ReviewService.ts`：回忆式 / 造句式两条复习路径，造句质量分折算 SM-2 评分，落库用 Dexie 事务同时更新单词与写流水。
- `WordService.ts`：录入编排，自动补全释义并打上日期词本标签。
- `BackupService.ts`：JSON/CSV 导出、CSV 解析器（支持引号转义）、导入去重合并、备份提醒（>5000 条或 >7 天），PDF/Word 导出留 `exportDocument()` 占位。

**UI 层**
- `ErrorBoundary` 包裹 popup 与 options 入口；所有组件 Props 用 `interface` 声明。
- `hooks`：`useDueWords`（liveQuery + 同步徽章数量）、`useWords`、`useBackupReminder`。
- `components`：`WordCard`（SM-2 调用示例）、`SentenceComposer`、`TagInput`、`DueBadge`、`BackupBanner`。
- `pages/popup`：查词 → 预览释义 → 选自定义词本 → 加入今日词本。
- `pages/options`：复习 / 词库 / 数据三个面板（复习、浏览筛选、导入导出与清空）。

**后台**
- `background/index.ts`：只在 `onInstalled` / `onStartup` / `onAlarm` 刷新徽章，**完全不引用 Dexie**（MV3 Service Worker 无 IndexedDB），待复习数量由 Popup 写入 `chrome.storage.local`。

### 关键决策

| 决策 | 原因 |
| --- | --- |
| Service Worker 不碰 IndexedDB | MV3 的 SW 环境没有 IndexedDB，直接引用 Dexie 会导致后台报错 |
| 权限只申请 `storage` + `alarms` | 权限最小化；在线词典改用 `optional_host_permissions`，用户授权才联网 |
| 业务层放 `core`、读写收口到 `wordRepo` | 组件可随时替换（如换闪卡 UI）而不动算法；便于单测 |
| 日期键统一用本地时区 `YYYY-MM-DD` | 避免 `toISOString()` 的 UTC 偏移造成跨天错误 |
| 本地词典惰性加载 | 不拖慢 Popup 首屏 |
| 备份阈值 5000 条 / 7 天 | 满足「数据量大或退出前提醒导出」的非功能要求 |

### 验证结果

- `npm run build`：TypeScript 零错误，62 个模块打包成功；`background/service-worker.js` 仅 0.91 kB（确认未把 Dexie 打进 SW）。
- SM-2 实测：新词评 5/5/4/3 → 间隔 1 → 6 → 16 → 41 天，EF 2.5 → 2.6 → 2.7 → 2.56；评 2 分 → 次数归零、间隔 1 天、EF 降至 2.24；EF 触底锁定 1.3。
- Validator 实测：`abandoned` 命中 `abandon` 变体并通过（90 分）；重复堆词判不通过；短句缺目标词判不通过；`study → studies/studied`、`stop → stopped/stopping` 变体生成正确。

### 下一步

- [ ] 补充 `SM2Engine` / `Validator` 的单元测试（vitest + fake-indexeddb）
- [ ] 单词释义与标签的编辑能力（当前仅新增 / 删除）
- [ ] 复习统计图表（按日期的完成量、正确率）
- [ ] V2.0：PDF / Word 导出、云同步

---

## 2026-10-24 · 补齐工程文档与配置

### 完成内容

- `.gitignore`：忽略 `node_modules`、`dist`、`.env*`（保留 `.env.example`）、日志、编辑器目录、用户导出的备份文件。
- `.env.example`：列出全部可配项（词典 API / 联网开关 / 超时、提醒时间、备份阈值与天数、调试开关）。
- `src/shared/env.ts`：环境变量统一入口，带安全默认值，非法值静默回退；`DictionaryService`、`WordService`、`BackupService`、`background` 改为从这里读配置，避免出现「配置项写了但没人用」。
- `README.md`：技术栈、快速开始（含加载 `dist/` 的注意事项）、目录结构、分层依赖规则、MV3 两条硬限制的规避方式、数据模型与索引、SM-2 与造句校验规则、导入导出格式、环境变量表、权限说明、路线图、常见问题。
- `worklog.md`：本文件，项目概况 + 分阶段日志 + 下一步待办。

### 验证结果

- 配置项接入后重新执行 `npm run build`，类型检查与打包通过。

---

## 2026-10-24 · V2 重构：离线词典修复、LLM 人机协同、划词收录

### 一、修复离线词典与释义编辑

- **真实词典落地**：内置 `public/data/ecdict-mini.csv`（412 条高频词，ECDict 兼容格式，由 `scripts/seed-dict.py` 生成）；新建 `dict/` 目录 + `dict/README.md` 说明如何下载全量 ECDict（skywind3000/ECDICT），并新增 `scripts/build-dict.py` 支持按词频（`--topn`）或考试标签（`--tags cet4,cet6`）裁剪生成精简词典。
- **DictionaryService 重写**：改为 CSV 加载，新增 `src/shared/csv.ts` 解析器（处理引号转义、字段内换行、UTF-8 BOM），按**表头名**取列，因此精简版（5 列）与 ECDict 全量（11 列）共用一套代码；按优先级尝试 `ecdict-full.csv` → `ecdict-mini.csv`，惰性加载 + 内存缓存 + 32MB 体积保护；查词自动还原复数/进行时/过去式（`studies → study`）。
- **释义编辑 UI**：新增 `WordEditorModal`（单词 / 音标 / 多行释义 / 例句 / 自定义标签），词库列表每条增加「编辑」按钮，保存走 `updateWord`。
- **未命中兜底**：`CaptureWordResult` 新增 `hasDefinition`；Popup 提示「未找到释义，请手动补充」并提供手填释义框；词库列表对无释义词条标黄提示。
- 删除已被替代的 `public/data/dictionary-min.json`。

### 二、造句重构：引入 LLM（人机协同）

- 新增 `src/core/LLMService.ts`：智谱 GLM-4-Flash（默认免费）/ OpenRouter / 自建 OpenAI 兼容服务；`generateSentence` 生成例句、`gradeTranslation` 返回 JSON 评分、`scoreToQuality` 折算 SM-2、`testConnection` 连通自检。
  - 健壮性：全部请求 `try/catch` + `AbortController` 超时（默认 25s）；返回 `LLMResult` 判别联合而非抛错；`extractJsonObject` 兜底提取首个 JSON 块；错误码区分 NO_API_KEY / NO_PERMISSION / TIMEOUT / PARSE 等，UI 直接展示可读提示。
  - 密钥优先级：chrome.storage（设置页运行时填写，不进产物） > 构建期 `VITE_ZHIPU_API_KEY` / `VITE_OPENROUTER_API_KEY`。
- 新增 `src/core/SentenceCoachService.ts` 编排两步流程；`ReviewService.reviewByTranslation` 负责按 LLM 折算后的评分落库（`mode: 'translation'`，日志含 `llmScore` / `llmComment`）。
- 新增 `SentenceCoach.tsx`：例句 → 中文翻译 → 评分/点评/参考译文 → 「下一个单词」；LLM 不可用时降级为词库例句并明确提示。
- **Validator 降级为拼写检查器**：新增 `checkSpelling()`；`validateSentence` 与 `ReviewService.reviewBySentence` 标记 `@deprecated`，删除已无引用的 `SentenceComposer.tsx`。
- 新增 `SettingsPanel`（服务商/模型/密钥/分数线/超时、授权网络访问、测试连接、词典装载状态），Options 增加「设置」Tab。

### 三、修复复习流程中断 BUG

- 根因：复习面板直接用 liveQuery 的 due 列表 + index 步进，每复习一个词 `nextReviewDate` 被推到未来 → liveQuery 重算 → 数组收缩重排 → 队列未走完就跳到「已完成」，中间单词被跳过。
- 修复：新增 `src/hooks/useReviewQueue.ts`，**进入面板取一次快照**，之后只按 `position` 步进；「已完成」唯一判定为 `position >= queue.length`；异常（如单词被删）try/catch 后仍前进指针；提供 `restart()` 再检查一轮。
- `ReviewPanel` 改为消费该 hook，`WordCard` 用 `key={word.id}` 保证切换词条时内部状态重置。

### 四、新增网页划词收录

- 新增 `src/content/index.ts`（IIFE 打包）：只监听 `mouseup`，读取 selection，符合单词特征时显示气泡「添加到 WordBuddy」，点击才把该词发给后台。隐私约束写在文件头注释：不遍历 DOM、不监听键盘、无轮询。
- `manifest.json` 新增 `content_scripts`（matches `<all_urls>`，run_at `document_idle`）与 LLM 域名的 `optional_host_permissions`。
- 新增 `vite.config.content.ts`（lib / IIFE → `dist/content/content-script.js`），`package.json` 的 build 串联两次构建。
- **数据流绕开 SW 限制**：后台不碰 Dexie，只去重写入 `chrome.storage.local` 的 `pendingWords` 队列（上限 200）；Popup/Options 打开时 `WordService.flushPendingWords()` 统一落库（source `'web'`、默认标签「网页划词」、失败条目保留队列重试）。

### 五、类型与文档

- `db/types.ts` 更新：`WordSource` 增加 `'web'`；`ReviewMode` 增加 `'translation'`；`ReviewLog` 增加 `llmScore` / `llmComment`；新增 `PendingWord`。
- `shared/constants.ts` 增加 `STORAGE_KEY_PENDING_WORDS` / `MAX_PENDING_WORDS`；`shared/env.ts` 增加 LLM 相关 7 个变量；`.env.example` 同步；`.gitignore` 忽略 `dict/*.csv` 与 `ecdict-full.csv`。
- `README.md` / `worklog.md` 全面更新（含 LLM 配置表、划词隐私说明、垂直到词典接入步骤）。

### 验证结果

- `npm run build`（tsc strict + 主构建 + content 构建）全部通过：
  - `background/service-worker.js` 1.59 kB（确认未引入 Dexie / React）
  - `content/content-script.js` 3.76 kB，产物头部为 `(function () { 'use strict';`，确认是 IIFE 而非 ESM
  - `dist/data/ecdict-mini.csv` 已随包输出
- CSV 解析器实测：412 行正确解析；含引号转义的复杂字段解析正确；`pickColumn` 按表头名取值正常。

### 下一步

- [ ] 给 `SM2Engine` / `Validator.checkSpelling` / `csv` 解析器补单元测试（vitest）
- [ ] LLM 翻译历史回看（reviewLogs 已存 llmScore/llmComment，缺 UI）
- [ ] 划词气泡支持短语（多词）与"加入时带例句"选项
- [ ] PDF / Word 导出（V2.0 占位仍在）

---

## 阶段三（2026-10-25）：BUG 修复 + 词组/AI 词典 + 词库多选 + 划词重构

用户反馈四个问题：① 复习完一个词就显示「已完成」且无法重复复习；② 不会认 `Model Context Protocol` 这类词组、缺 AI 词汇；③ 词库不能多选批量操作；④ 网页划词完全没反应。逐项处理如下。

### 一、复习队列重构成「会话 Session」模型

- 复盘出两个叠加的根因：
  1. 旧版 liveQuery + index 步进（阶段二已修）；
  2. **队列来源只有「到期词」一种**——用户在词库勾选了多个词也没有入口启动复习，表现同样是「只复习一个就完成」。
- `src/db/types.ts` 新增 `ReviewScope = 'due' | 'selection' | 'book'` 与 `ReviewFilter`，把「复习什么」变成显式入参。
- `src/db/wordRepo.ts` 新增 `buildQueue(filter)` / `countQueue(filter)` / `getWordsByIds` / `bulkRemoveWords`，`listWords` 支持 `dateTags[]` / `tags[]` 多选。
- `src/hooks/useReviewQueue.ts` 重写：一次会话 = 一次快照，`start(filter)` / `startSelection(ids)` / `restart()` 三个入口；用自增 `token` 保证同 filter 也能重开一轮；`finished` 唯一判定为 `position >= queue.length`。
- `src/components/ReviewFilterBar.tsx`（新）：日期词本 + 自定义词本全部改为多选勾选框，支持全选/重置，「只复习已到期」开关，底部实时命中数 + 「开始联合复习」。
- `ReviewPanel`：完成后提供「再复习这批词（N 个）」与「回到今日到期队列」；`WordCard` 新增 `onSkip`。
- `Options.tsx` 改为四个面板常驻挂载（`display` 切换）——切 Tab 不再丢失队列进度（这是「复习到一半像重来」的另一个诱因）。

### 二、词库多选与批量操作

- `LibraryPanel` 每行加 Checkbox，顶部「全选当前列表」，底部批量条：批量复习 / 批量造句 / 删除所选 / 取消选择。
- 筛选条件变化时自动剔除已不可见的选中项，避免「看不见却仍被选中」。
- 跨 Tab 通过 `Options` 顶层的 `ReviewRequest{token, wordIds, mode, title}` 传递，mode=coach 时 `WordCard.defaultCoach` 让每个词自动展开 LLM 造句。

### 三、词组识别 + AI 术语词典 + AI 兜底释义

- `scripts/gen-ai-dict.py`（新）→ `public/data/ai-terms.json`，**112 条** AI/编程术语（含 `Model Context Protocol`、`context engineering`、`prompt injection`、`RAG`…），带英文例句，可手工增删。
- `DictionaryService` 重写：
  - 数据源改为 JSON 术语表优先（否则 `RAG` 会被通用词典解释为「抹布」），顺序 `ai-terms.json > ecdict-full.csv > ecdict-mini.csv`；
  - `candidateKeys` 支持词组——只对**最后一个单词**做词形还原（`model context protocols` → `model context protocol`）；
  - 新增 `byteSize()` 用 Blob 精确按字节判定体积（`string.length` 对中文会低估），> 32 MB 跳过并给出裁剪命令；> 12 万条只保留靠前的高频词；
  - 支持两种 JSON 写法（`entries` 数组 / 对象字典）。
- **发现一个用户环境问题**：`public/data/ecdict-mini.csv` 已被 45 MB / 768740 条的全量数据覆盖（`scripts/build-dict.py` 旧版默认输出覆盖到了它），首次查词要把 76 万条全量驻留内存。已把脚本默认输出改为 `ecdict-full.csv`，并加上文的两道安全阀。
- AI 兜底：`LLMService.explainTerm`（新）+ `core/AIDictionaryService.ts`（新，转成 `DictionaryEntry`）+ `WordService.defineByAI({term}|{wordId})`（预览 / 直接写库，`source='ai'`）。
- UI 四处入口：Popup 未命中提示条、词库行「AI 释义」、复习卡片缺释义时、`WordEditorModal`「使用 AI 获取释义」。

### 四、网页划词全链路重写

- `src/shared/term.ts`（新）：划词判定抽成纯函数，支持词组/连字符/撇号/点号/数字开头技术词，拒绝中文长句、>6 词、>64 字符、纯数字。
- `src/content/index.ts` 重写：
  - 气泡改用 **fixed 定位**（旧版 `absolute + scrollY` 在滚动容器/transform 页面里会偏移甚至跑出视口）；
  - `keyup`（Shift/方向键扩展选择）与 **Alt+Q** 兜底收录；
  - `chrome.runtime.id` 存活检测 → 扩展重载后提示「请刷新本页面」；
  - 每一步都有 `[WordBuddy][3.0.0]` 前缀日志，详细日志由 `wbDebugContentScript` 开关控制（设置页可切）。
- `src/background/idbWriter.ts`（新）：Service Worker 里用**裸 IndexedDB** 直接写 `words` 表（同一天同词合并标签），并用 `nextReviewDate` 索引直接统计到期数刷新徽章——**点了就入库，不用再等打开弹窗**；写失败才降级到 storage 队列。
- `Background` 新增 `PING` / `SET_DEBUG` 消息；`SettingsPanel` 新增「Ping 后台」按钮与调试开关。
- `docs/debug-content-script.md`（新）：安装 → 注入 → 判定 → 通信 四步排查手册，含每条预期日志、错误文案对照表、常见坑清单。
- `manifest.json`：v0.3.0，`options_page` 收敛为 `options_ui`，移除冗余的宽域名可选权限。

### 五、工程修正

- `src/shared/env.ts` 改用 `safeMeta()` 兜底读取 `import.meta.env`——原先直接写 `import.meta.env.X`，在非 Vite 环境（Node 单元测试 / esbuild 直跑）会抛 TypeError。
- 由于 Vite 会把 `public/` 原样打进 dist，45 MB 词典会让整个扩展包膨胀；体积与条目数两道阀 + 控制台指引已就位。

### 验证结果

- `npm run build`（tsc strict + 主构建 + content 构建）通过：
  - `background/service-worker.js` 5.36 kB（无 Dexie/React）
  - `content/content-script.js` 9.24 kB，`node --check` 语法通过
  - `dist/data/ai-terms.json`、`dist/data/ecdict-mini.csv` 均随包输出
- 划词规则单测（Node + esbuild）：10/10 用例通过，含 `Model Context Protocol` / `GPT-4` / `don't` 通过，中文长句与纯数字拒绝。
- 词组查词实测：`Model Context Protocol` → 命中且 display 保留原大小写并标记 `phrase`；`model context protocols` → 经词形还原命中同一条；`large language models` → `large language model`；`abandoned` → 命中。
- CSV/JSON 解析器实测：`ai-terms.json` 112 条与 `ecdict-mini.csv` 合并装载正常（当前该 CSV 已被用户替换成 45 MB / 768740 条全量数据，会命中 12 万条上限并在控制台给出裁剪指引）。

### 下一步

- [ ] vitest 单测：SM2Engine / term.ts / csv.ts / DictionaryService（含体积阀）
- [ ] 建议用户把 45 MB 的 `ecdict-mini.csv` 重新裁剪（或移回 `dict/ecdict.csv`）
- [ ] 划词气泡增加「立即查词（显示释义）」选项
- [ ] LLM 翻译历史回看 UI
- [ ] PDF / Word 导出（接口仍占位）
