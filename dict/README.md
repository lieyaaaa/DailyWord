# 词典数据目录

本目录用于放置**全量离线词典**（体积大，不入库，已被 `.gitignore` 忽略）。

## 方案 A：使用内置精简词典（开箱即用）

仓库已内置 `public/data/ecdict-mini.csv`（约 200 条高频词，ECDict 兼容格式），
由 `scripts/seed-dict.py` 生成。不下载任何东西也能正常查词。

```bash
python scripts/seed-dict.py     # 重新生成内置精简词典
```

## 方案 B：接入完整 ECDict（推荐，约 77 万词）

1. 下载 ECDict：
   - 仓库主页：<https://github.com/skywind3000/ECDICT>
   - 直接下载地址（ECDict 的 release 分流）：
     `https://github.com/skywind3000/ECDICT/releases/download/1.0.28/ecdict.zip`
     （若链接失效，打开 Releases 页面选择最新的 ecdict 压缩包即可）
2. 解压后得到 `ecdict.csv`（约 240 MB，**带 UTF-8 BOM**），放到本目录下：

   ```
   dict/ecdict.csv
   ```

3. 运行构建脚本，按需求裁剪为插件可携带的精简词典：

   ```bash
   # 默认：取词频 frq 最高的 20000 条，输出到 public/data/ecdict-mini.csv
   python scripts/build-dict.py

   # 自定义数量与输出路径
   python scripts/build-dict.py --input dict/ecdict.csv --output public/data/ecdict-mini.csv --topn 30000

   # 只抽取指定考试标签（ECDict 的 tag 字段：zk / gk / cet4 / cet6 / ielts / toefl / gre）
   python scripts/build-dict.py --tags cet4,cet6,ielts --topn 0
   ```

4. 执行 `npm run build`，精简词典会随插件一起打包。

### ECDict 原始 CSV 字段

```
word, phonetic, definition, translation, pos, collins, oxford, bnc, frq, exchange, detail
```

- `word` 单词　`phonetic` 音标　`definition` 英文释义　`translation` 中文释义
- `pos` 词性占比（如 `n:50/v:50`）　`collins`/`oxford` 星级标记　`bnc`/`frq` 词频次序
- `exchange` 词形变化（如 `p:abandoned/d:abandoning`）

### 精简词典格式（本项目生成）

```
word,phonetic,translation,pos,frq
```

`DictionaryService` 的解析器按**表头名**定位列，因此两种格式（5 列精简版、
11 列完整版）用同一套代码都能正确读取。

## 体积参考

| 规模 | 行数 | CSV 体积 | 加载耗时（首次） |
| --- | --- | --- | --- |
| 内置种子 | ~200 | ~20 KB | 可忽略 |
| topn 20000 | 2 万 | ~2 MB | 约 100~300 ms |
| topn 50000 | 5 万 | ~5 MB | 约 0.5~1 s |

首次加载后结果缓存在内存 Map 中，同一会话内不再重复解析；解析是惰性的，
只在第一次查词时触发，不会拖慢插件首屏。
