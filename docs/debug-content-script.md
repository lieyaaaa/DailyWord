# 网页划词没反应？按这份手册逐步定位

划词链路一共只有 4 个环节，任何一环断了都会「毫无反应」。按顺序验证，能在 2 分钟内定位到具体卡点：

```
① 安装      chrome://extensions 里加载的是 dist/ 目录，且扩展已启用、无报错
    ↓
② 注入      目标网页的 Console 出现 [WordBuddy][3.0.0] 划词功能已就绪
    ↓
③ 判定      选中文本后出现气泡按钮「＋ 添加到 WordBuddy」
    ↓
④ 通信      点击按钮后按钮变绿「✔ 已保存到 WordBuddy」，后台 Console 打印「划词已入库」
```

---

## 第 ① 步：确认加载的是 dist，且已经重新加载过

最常见的失败原因就在这里。

1. 打开 `chrome://extensions`，打开右上角「开发者模式」。
2. 找到 **WordBuddy · 每日单词**，点卡片上的 **↻ 刷新（重新加载）**。
3. 回到你测试的网页，**手动按 F5 刷新页面**——
   已经打开的标签页不会自动注入新版 Content Script，这是 MV3 的硬规则。
4. 确认查看详情里 **查看视图** 显示的是「Service Worker」且状态为「有效」。

> ❌ 常见错误：在「加载已解压的扩展」里选了项目根目录 `word-buddy`。
> 根目录没有 `manifest.json` 编译产物，**必须选 `word-buddy/dist`**。

> ❌ 网址不匹配：Content Script 在 `chrome://*`、`edge://*`、Chrome 应用商店页面里都不会注入。
> 请用普通 `http(s)` 页面测试，例如 `https://en.wikipedia.org/wiki/Machine_learning`。

---

## 第 ② 步：确认脚本真的注入了

在目标网页按 **F12 → Console**，正常应该看到：

```
[WordBuddy][3.0.0] 划词功能已就绪：选中英文单词或词组后松开鼠标即可
```

**看不到这行** → 脚本没注入，回到第 ① 步检查是不是选错了目录 / 没刷新页面。

也可以直接在 Console 里执行下面这行，确认 Service Worker 是否活着：

```js
chrome.runtime.sendMessage({ type: 'PING' }, console.log);
// 正常返回：{ok: true, version: "3.0.0", due: 3, pending: 0, debug: false}
// 报错 "Could not establish connection" → 扩展没启用或 ID 变了（重新加载后要刷新页面）
```

（插件「设置」页也有一个 **Ping 后台** 按钮，效果相同。）

---

## 第 ③ 步：确认选区判定通过

按钮不出现，说明文本被判定为「不是单词/词组」。打开详细日志再看一次：

- 插件右上角 → 打开全屏面板 → **设置** → **打开划词调试日志**
- 或者直接在网页 Console 里执行：

```js
chrome.storage.local.set({ wbDebugContentScript: true });
```

然后 **刷新网页**，选中文本，Console 会出现这类日志：

| 日志 | 含义 | 怎么办 |
| --- | --- | --- |
| `选区为空，隐藏气泡` | 浏览器没拿到选区 | 用鼠标拖选，不要用 Ctrl+C |
| `文本不像单词/词组，忽略： "xxx"` | 命中拒绝规则 | 见下方规则说明 |
| `气泡已显示 "xxx"` | 已显示 | 若界面上看不到，多半是被页面 CSS 遮挡，换个页面试试 |
| `准备发送划词 "xxx"` | 已点击 | 看第 ④ 步 |

**判定规则**（`src/shared/term.ts`）：

- ✅ 通过：`abandon`、`Model Context Protocol`、`node.js`、`state-of-the-art`、`GPT-4`、`don't`
- ❌ 拒绝：含中文 / 含换行 / 超过 6 个单词 / 超过 64 字符 / 以标点开头 / 纯数字

> 想收录中文短语？放宽 `src/shared/term.ts` 里的正则即可，改完重新 `npm run build`。

---

## 第 ④ 步：确认消息送达后台并落库

**先看网页 Console**，按钮文案会直接告诉你结果：

| 按钮反馈 | 原因 |
| --- | --- |
| `✔ 已保存到 WordBuddy` | 成功，直接写进了 IndexedDB |
| `✔ 今天已收录过` | 同一天同一个词已存在，只合并标签 |
| `✔ 已加入待收录队列` | 后台写库失败，降级到队列，打开插件弹窗时会自动补录 |
| `✖ 不符合词条格式` | 后台二次校验未通过（首尾标点已清理，通常是含了不可见字符） |
| `✖ 请刷新本页面` | 扩展被重载过，`chrome.runtime.id` 失效 —— **刷新页面即可** |
| `✖ 发送失败，请重试` | 看后台 Console |

**再看 Service Worker Console**：
`chrome://extensions` → WordBuddy 卡片 → **Service Worker** 链接 → 里面的 Console 会打印：

```
[WordBuddy][SW] 划词已入库： model context protocol created due=5
[WordBuddy][SW] 直接写库失败，降级到待收录队列： Error: ...
[WordBuddy][SW] 划词文本不符合词条特征，已忽略： "..."
```

---

## 兜底入口：Alt + Q

如果气泡按钮因为页面样式总是不显示（极少见），可以直接用快捷键：

1. 鼠标选中单词/词组
2. 按 **Alt + Q**
3. Console 会打印 `划词已入库`，不需要点任何按钮

---

## 数据到底存在哪？

点击后走的是这条路径（V3 新增，旧版要等打开弹窗才入库）：

```
网页气泡点击
   → chrome.runtime.sendMessage({type:'CAPTURE_SELECTION'})
   → Service Worker: src/background/idbWriter.ts 用裸 IndexedDB 直接写 words 表
   → 顺手重算 nextReviewDate <= 今天 的数量并刷新工具栏徽章
   → 写库失败才降级到 chrome.storage 的 pendingWords 队列（上限 200 条）
```

`idbWriter.ts` 写出来的记录和 Popup 里 Dexie 读写的记录完全通用——
两边共用同一个库名 `word-buddy`、同一个版本 `1`、同一张表 `words`，
因此插件里能立刻看到刚划的词，不需要任何同步逻辑。

> ⚠️ 若哪天改了 `src/db/db.ts` 里的 Dexie Schema（比如新增字段），
> **必须同步改 `src/background/idbWriter.ts` 里的库名/版本/索引**，否则两边会读到不同的表结构。
