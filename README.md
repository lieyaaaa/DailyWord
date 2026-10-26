# WordBuddy · 每日单词

离线优先的浏览器背单词插件（Chrome / Edge，Manifest V3）。每天随手记一个词，按艾宾浩斯 SM-2 间隔重复推送复习；造句环节由 LLM 出题、用户翻译、LLM 打分，形成人机协同闭环。

- **纯离线优先**：单词与复习记录全部存在本机 IndexedDB，核心链路不联网也能跑。
- **权限最小化**：默认只申请 `storage` 与 `alarms`；在线词典与 LLM 的域名走可选主机权限，用户授权后才发起请求。
- **分层严格**：业务规则一律在 `src/core`，React 组件只做渲染与事件转发。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| 构建 | Vite 5（多入口：popup / options / service worker + IIFE 的 content script） |
| UI | React 18 + TypeScript（strict） |
| 样式 | Tailwind CSS 3 |
| 存储 | Dexie.js 4（IndexedDB）+ dexie-react-hooks（liveQuery） |
| 词典 | ECDict 兼容 CSV（离线优先） |
| LLM | 智谱 GLM-4-Flash（免费）/ OpenRouter 免费模型 / 任意 OpenAI 兼容服务 |
| 运行环境 | Chrome / Edge 扩展 Manifest V3 |

---

## 快速开始

```bash
npm install
cp .env.example .env.local      # 可选：配置 LLM API Key（也可在插件「设置」页填写）
python scripts/seed-dict.py     # 可选：重新生成内置精简词典
npm run build                   # 类型检查 + 三入口构建 + content script 构建
```

加载插件：

1. 打开 `chrome://extensions`（Edge：`edge://extensions`），右上角开启「开发者模式」；
2. 「加载已解压的扩展程序」→ 选择项目根目录下的 **`dist/`**；
3. 首次使用 LLM 功能时，到设置页填 Key 并点「授权网络访问」。

> 改完代码要重新 `npm run build`，再回扩展页面点刷新。**内容脚本（划词气泡）在标签页里，需要额外刷新目标网页**才会生效。

---

## 目录结构

```
word-buddy/
├─ dict/                        # 全量词典存放目录（不入库，见 dict/README.md）
│  └─ ecdict.csv                # 自行下载的 ECDict 全量词典
├─ public/
│  ├─ manifest.json             # MV3 清单：content_scripts + 可选主机权限
│  └─ data/
│     ├─ ai-terms.json          # AI/编程术语表（112 条，**支持词组**，gen-ai-dict.py 生成）
│     ├─ ecdict-full.csv        # 用户裁剪后的全量 ECDict（build-dict.py 输出）
│     └─ ecdict-mini.csv        # 内置精简词典（约 400 条，由 seed-dict.py 生成）
├─ scripts/
│  ├─ seed-dict.py              # 生成内置精简词典
│  ├─ build-dict.py             # 全量 ECDict -> 精简词典（按词频/考试标签裁剪）
│  ├─ gen-ai-dict.py            # 生成 AI/编程术语 JSON 词典（可手工增删条目）
│  └─ gen-icons.py              # 生成 PNG 图标
├─ docs/
│  └─ debug-content-script.md   # 划词没反应时的逐步排查手册
├─ src/
│  ├─ content/index.ts          # Content Script：网页划词气泡（单词 + 词组）
│  ├─ background/index.ts       # Service Worker：徽章 + 划词落库 + 自检 Ping
│  │  └─ idbWriter.ts           # SW 里用裸 IndexedDB 直接写词、直接统计到期数
│  ├─ db/                       # 数据层（types / Dexie Schema / wordRepo）
│  ├─ core/                     # 业务层
│  │  ├─ SM2Engine.ts           # SM-2 间隔重复算法（纯函数）
│  │  ├─ DictionaryService.ts   # CSV + JSON 词典加载，支持词组，优先级与安全阀
│  │  ├─ AIDictionaryService.ts # LLM 兜底释义 -> 转成 DictionaryEntry
│  │  ├─ LLMService.ts          # LLM 调用：生成例句 / 翻译评分 / 密钥管理
│  │  ├─ SentenceCoachService.ts# 人机协同编排：出题 -> 评分 -> 计入 SM-2
│  │  ├─ ReviewService.ts       # 复习调度与事务落库
│  │  ├─ WordService.ts         # 录入编排 + 网页划词队列落库
│  │  ├─ Validator.ts           # 已降级为拼写检查器（checkSpelling）
│  │  └─ BackupService.ts       # JSON/CSV 导入导出 + 备份提醒
│  ├─ hooks/                    # useReviewQueue（会话队列）/ useDueWords / useWords / useBackupReminder
│  ├─ components/               # ErrorBoundary / WordCard / SentenceCoach / WordEditorModal
│  │                            # ReviewFilterBar（多词本筛选）/ DueBadge / BackupBanner / TagInput
│  ├─ pages/popup/              # 快捷查词录入（含手动补释义）
│  ├─ pages/options/            # ReviewPanel / LibraryPanel / DataPanel / SettingsPanel
│  │  └─ shared/                # date / text / csv / term（划词判定）/ chrome / env / constants
├─ popup.html  options.html
├─ vite.config.ts  vite.config.content.ts  tailwind.config.js  tsconfig.json
└─ .env.example  README.md  worklog.md
```

---

## 分层与依赖规则

```
UI(pages/components) ──> hooks ──> core(业务层) ──> db(数据层) ──> IndexedDB
content script ──message──> background ──storage 队列──> popup/options ──> core
```

1. **业务逻辑不得写在 React 组件内**——算法、校验、HTTP、IO 都在 `core`/`db`。
2. **IndexedDB 只能由 `src/db/wordRepo.ts` 访问**，其他层不得 `import { db }`。
3. **UI 组件的 Props 必须用 `interface` 显式声明**。
4. **`core` 层保持无 DOM 依赖**（除 `chrome.storage` 这类插件 API 的封装访问），便于单测。
5. **页面根组件必须包 `ErrorBoundary`**。
6. **环境变量只在 `src/shared/env.ts` 读取**，其余模块 `import { env }`。

### MV3 的三条硬限制（已在架构中规避）

| 限制 | 处理方式 |
| --- | --- |
| Service Worker 里不跑 Dexie | `background/idbWriter.ts` 用**裸 IndexedDB** 直接写 `words` 表、直接统计到期数更新徽章；写失败才降级到 storage 队列，由 Popup/Options 兜底归档 |
| `content_scripts` 不支持 ES Module | Content Script 用 `vite.config.content.ts` 单独打成 IIFE |
| page 中 fetch 第三方域名需要主机权限 | LLM/在线词典域名放 `optional_host_permissions`，设置页点击按钮按需申请 |

---

## 离线词典（ECDict）

### 开箱即用

仓库内置 `public/data/ecdict-mini.csv`（412 条高频词），不下载任何东西也能正常查词。

### 接入完整 ECDict（推荐）

```bash
# 1. 下载 ECDict 解压后放到 dict/ecdict.csv（详见 dict/README.md）
# 2. 裁剪为插件可携带的精简词典
python scripts/build-dict.py                       # 默认取词频最高的 20000 条
python scripts/build-dict.py --topn 50000          # 更大词库
python scripts/build-dict.py --tags cet6,ielts --topn 0   # 只取指定考试标签
# 3. 重新构建
npm run build
```

### AI / 编程术语 + 词组支持

```bash
python scripts/gen-ai-dict.py    # 重新生成 public/data/ai-terms.json（112 条术语）
```

- JSON 里可以直接手工增删词条，字段与 CSV 对齐（`word` / `phonetic` / `pos` / `translation` / `example` / `tags`）；
- **词组查词**：词条 key 归一化后是「小写 + 单个空格」，所以 `Model Context Protocol`、
  `model  context   protocol`、`model context protocols` 都能命中同一条记录（词组只对**最后一个词**做词形还原）；
- **优先级**：`ai-terms.json` > `ecdict-full.csv` > `ecdict-mini.csv`。
  术语表排第一是刻意的——否则 `RAG` 会被通用词典抢先解释为「抹布」。

### 词条数量与体积安全阀

浏览器扩展会把 `dist/` 整个打包、运行时还要全部驻留内存，所以 `DictionaryService` 设了两道阀：

| 阈值 | 行为 | 处理办法 |
| --- | --- | --- |
| 单文件 > 32 MB | 跳过该文件并打印指引 | `python scripts/build-dict.py --topn 20000` |
| 单文件 > 12 万条 | 只保留**靠前的高频词**（脚本输出已按词频排序） | 同上 |

> ⚠️ `scripts/build-dict.py` 的默认输出已从 `ecdict-mini.csv` 改为 `ecdict-full.csv`，
> 避免把 70 万条全量词典覆盖到仓库自带的种子词典上。如果你手上已有一个很大的 `ecdict-mini.csv`，
> 建议重新裁剪一次，体积控制在 20 MB 以内。

### AI 兜底释义

界面上凡是出现 **「使用 AI 获取释义」** 的位置，都会调 `LLMService.explainTerm`
（单词和词组通用），返回 `{partOfSpeech, definition, example, phonetic}`，然后：

- **录入前预览**：Popup 输入框旁 → 填进表单，确认后再保存；
- **入库后补全**：词库列表行的「AI 释义」/ 复习卡片的按钮 → 直接写回 `words` 表并把 `source` 置为 `ai`；
- **编辑弹窗**：一键生成释义与例句，可二次修改再保存。

失败分支不会抛异常，而是返回可读信息：`NO_API_KEY`（没填 Key）/ `NO_PERMISSION`（没授权域名）/
`TIMEOUT`（超时）/ `PARSE`（模型没返回 JSON）。

### 词典格式

精简版 5 列，与 ECDict 全量 11 列**共用同一套解析器**（按表头名取列）：

```
word,phonetic,translation,pos,frq
```

加载策略：**惰性加载**（首次查词才 fetch），命中结果缓存进内存 Map；查词会自动尝试复数 / 进行时 / 过去式的还原形式（`studies` → `study`，`model context protocols` → `model context protocol`）。

**未命中时的兜底**：Popup / 词库编辑弹窗明确提示「未找到释义，请手动补充」，可手填，也可点「使用 AI 获取释义」交给 LLM。

---

## 复习机制

### SM-2 调度

```
EF' = EF + (0.1 − (5 − q) × (0.08 + (5 − q) × 0.02))，下限 1.3
q < 3（遗忘）：n = 0，间隔回到 1 天，EF 下调后保留
q ≥ 3（记住）：n = n + 1，间隔 = 1 天 → 6 天 → round(上次间隔 × EF)
```

实测：新词连续评 5/5/4/3 → 间隔 **1 → 6 → 16 → 41 天**。组件用 `previewIntervals()` 在按钮上预览「+N 天」，调度与落库由 `ReviewService` 在一个 Dexie 事务内完成。

### 队列：会话（Session）模型

踩过的两个坑，都已在 `useReviewQueue` + `wordRepo.buildQueue` 里根治：

**坑 1**：早期直接用 liveQuery 的结果配 index 步进——每复习一个词都把 `nextReviewDate` 推到未来，
liveQuery 立刻重算，数组收缩重排，**队列没走完就跳「已完成」**。

**坑 2**：改进快照后，队列来源仍然只有「到期词」一种。用户在词库勾选了多个词也无从复习，
表现同样是「复习完一个就显示完成」。

现在一次复习 = 一次**会话快照**，支持三种来源，对外开放一个 `ReviewFilter`：

| scope | 来源 | 触发入口 |
| --- | --- | --- |
| `due` | 今日到期（默认） | 打开面板自动开始 |
| `book` | 多个日期词本 + 多个自定义词本联合 | 复习面板顶部的筛选器 |
| `selection` | 词库里勾选的具体 id | 词库底部的「批量复习 / 批量造句」 |

规则：

- 快照进 state 后**永不再算**，只按 `position` 步进；「已完成」的唯一判定是 `position >= queue.length`；
- 完成后提供 **「再复习这批词（N 个）」** 和「回到今日到期队列」两个按钮，想刷几轮刷几轮；
- 单词被删除等异常被 `try/catch` 兜住后仍然前进指针，绝不会卡死；
- 单个卡片可「跳过」（不写 SM-2，只前进指针）。

### 多词本联合筛选

复习面板顶部 `ReviewFilterBar`：

- 日期词本与自定义词本都是**多选勾选框**（可「全选日期」）；
- 「只复习已到期的单词」勾掉后，会复习该范围内的全部单词，适合考前突击；
- 底部实时显示命中数量，点「开始联合复习」开一轮新会话。

### 词库多选与批量操作

词库列表每行前面有 Checkbox，顶部「全选当前列表」，底部操作条：

- **批量复习** → 带着勾选的 id 切到复习页，开一轮 `selection` 会话；
- **批量造句** → 同上，且每个词自动展开 LLM 造句（`WordCard` 的 `defaultCoach`）；
- **删除所选** → `bulkRemoveWords` 一个事务内删除单词与复习流水。

筛选条件变化时会清掉已不在列表中的选中项，避免「看不见却仍被选中」。

### 造句人机协同（LLM）

1. 点击「造句复习（LLM）」→ `SentenceCoachService.draftPracticeSentence` 调用 LLM 生成含目标词的英文例句；
2. 用户写出**中文翻译**并提交 → `gradeTranslation` 让 LLM 按 `{"score","comment","suggestion"}` 返回 JSON 评分；
3. `LLMService.scoreToQuality` 把百分制折算为 SM-2 评分（未达标 0~2，达标 60→3 / 75→4 / 88+→5）；
4. `ReviewService.reviewByTranslation` 按该评分完成调度并写入 `reviewLogs`（含 `llmScore` / `llmComment`）。

**原来的本地规则校验已废弃**：`Validator` 降级为拼写检查器（`checkSpelling`），`validateSentence` 与 `ReviewService.reviewBySentence` 标记 `@deprecated`，仅作离线兜底。

**健壮性**：所有 LLM 请求都包了 `try/catch` + `AbortController` 超时（默认 25 s），返回 `LLMResult` 判别联合而非抛异常，UI 显示可读错误与重试按钮；模型输出非纯 JSON 时会提取首个 JSON 块兜底；LLM 不可用时降级为词库例句，并明确告知用户「提交翻译仍需 LLM 评分」。

---

## 网页划词收录

**数据流（V3）**：点击气泡后**立刻落地**，不需要等用户打开插件。

```
① 网页选中英文单词/词组，松开鼠标 → 选区旁出现气泡「＋ 添加到 WordBuddy」
② 点击气泡 → chrome.runtime.sendMessage({type:'CAPTURE_SELECTION', word, display, url, pageTitle})
③ Service Worker 用 src/background/idbWriter.ts 的裸 IndexedDB 直接写 words 表
   - 同一天同一个词 → 合并标签，不重复建条目
   - 顺手用 nextReviewDate 索引统计到期数，刷新工具栏徽章
④ 写库失败（隐私模式 / 库被占用）→ 降级到 chrome.storage 的 pendingWords 队列（上限 200）
   Popup / Options 下次打开时由 flushPendingWords 补录
```

`idbWriter.ts` 与 Dexie 共用同一个库名 `word-buddy`、版本 `1`、同一张 `words` 表与索引，
所以两边读写完全互通（**改 Dexie Schema 时务必同步改 idbWriter**）。

**收录规则**（`src/shared/term.ts`，纯函数可单测）：

- ✅ `abandon`、`Model Context Protocol`、`node.js`、`state-of-the-art`、`GPT-4`、`don't`
- ❌ 含中文、含换行、超过 6 个单词、超过 64 字符、纯数字

**隐私**：脚本只订阅 `mouseup` / `keyup` 读取 `window.getSelection()`，不遍历 DOM、不监听输入内容、
无定时器轮询，除用户主动划词外不读取任何页面内容。

**兜底入口**：选中后按 **Alt + Q** 可直接收录，不依赖气泡能否显示。

**排障**：气泡没出现？打开 [`docs/debug-content-script.md`](docs/debug-content-script.md)，
按「安装 → 注入 → 判定 → 通信」四步 2 分钟定位。设置页还有 **Ping 后台** 按钮和 **划词调试日志** 开关。

---

## LLM 配置

**推荐在插件「设置」页填写**（保存在 `chrome.storage.local`，运行时可改，不进构建产物）；
也支持构建期环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `VITE_LLM_PROVIDER` | `zhipu` | `zhipu` / `openrouter` / `custom` |
| `VITE_ZHIPU_API_KEY` | 空 | 智谱开放平台 Key（GLM-4-Flash 免费）：<https://open.bigmodel.cn> |
| `VITE_OPENROUTER_API_KEY` | 空 | OpenRouter Key：<https://openrouter.ai/keys> |
| `VITE_LLM_MODEL` | 空 | 留空用各服务商默认免费模型：智谱 `glm-4-flash`；OpenRouter `meta-llama/llama-3.3-70b-instruct:free`（免费模型会变动，设置页可改） |
| `VITE_LLM_BASE_URL` | 空 | `provider=custom` 时的 OpenAI 兼容根地址，如 `https://your-proxy/v1` |
| `VITE_LLM_TIMEOUT_MS` | `25000` | 单次请求超时 |
| `VITE_LLM_PASS_SCORE` | `60` | 判定掌握的分数线 |

> `.env*` 已被 `.gitignore` 忽略。**注意**：`VITE_` 变量会在构建时内联进产物，公开分享 `dist/` 等于泄露密钥——公开场景请用设置页填写的方式。

其余原有变量（词典端点、联网开关、提醒时间、备份阈值等）见 `.env.example`。

---

## 权限说明

| 权限 | 用途 |
| --- | --- |
| `storage` | 待复习数量、划词队列、LLM 设置、备份时间戳 |
| `alarms` | 每日刷新提醒与徽章 |
| `content_scripts`（`<all_urls>`） | 网页划词气泡（仅在用户松手选中文本时读取选区） |
| `optional_host_permissions` | `open.bigmodel.cn` / `openrouter.ai` / `api.dictionaryapi.dev`，默认不授予 |

---

## 数据模型

`words`：双层词本（`dateTag` 日期词本 + `tags[]` 自定义词本）+ SM-2 参数（`repetitions` / `interval` / `easeFactor` / `lapses` / `nextReviewDate`）+ `sentencePassCount`，`source` 支持 `manual | import | dictionary | web | ai`。

`reviewLogs`：每次复习写一条流水，`mode` 支持 `recall | sentence | translation`；翻译模式额外落 `llmScore`、`llmComment`。

索引：

```ts
words:      '++id, word, dateTag, *tags, nextReviewDate, [word+dateTag], updatedAt, lapses'
reviewLogs: '++id, wordId, reviewedAt, [wordId+reviewedAt]'
```

导入导出：JSON（全量备份，含复习流水）/ CSV；重复词条按 `[word+dateTag]` 合并标签；PDF/Word 导出保留 V2 接口。

---

## 常见问题

**Q：词收录了但没有释义怎么办？**
离线词典只内置了 412 条高频词。用 `scripts/build-dict.py` 接入完整 ECDict，或在 Popup / 词库「编辑」里手动补充。

**Q：点「造句复习」提示未配置 API Key？**
到设置页填写 Key 并点「授权网络访问」；或在 `.env.local` 写 `VITE_ZHIPU_API_KEY` 后重新构建（会被打包进产物，注意分享风险）。

**Q：划词气泡没出现？**
90% 是这两件事：① `chrome://extensions` 里加载的是 **dist/** 而不是项目根目录；② 改完代码后**目标网页没手动刷新**。
剩下的情况看 [`docs/debug-content-script.md`](docs/debug-content-script.md)，里面有每一步的预期日志。

**Q：划词能选中文短语吗？**
默认不行（规则里要求至少含一个拉丁字母）。放宽 `src/shared/term.ts` 的正则即可。

**Q：复习到一半显示已完成？**
V3 的会话快照队列不会中途跳走。若仍觉得漏词，多半是这批词压根没进队列：
用复习面板顶部的**多词本筛选器**（或在词库勾选后点「批量复习」）显式开一轮。

**Q：我的词典文件很大，插件变卡了？**
`public/data/*.csv` 会被完整打进 dist 并在首次查词时全量驻留内存。
请用 `python scripts/build-dict.py --topn 20000` 裁剪；超过 32 MB 的文件会被跳过并在控制台给出提示。

**Q：AI 释义点了没反应？**
先在设置页「Ping 后台」确认消息通道正常，再检查：Key 是否填写、是否点过「授权网络访问」、
`VITE_LLM_TIMEOUT_MS` 是否太小。错误信息会直接显示成中文提示（含错误码）。
