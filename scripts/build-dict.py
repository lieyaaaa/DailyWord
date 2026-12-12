"""把下载好的 ECDict 全量词典裁剪为插件可携带的精简词典。

来源: https://github.com/skywind3000/ECDICT

用法:
    python scripts/build-dict.py                # 默认输出 public/data/ecdict-full.csv
                                                # （全部有词频词 + 带考试标签的无词频词，约 4.3 万条）
    python scripts/build-dict.py --topn 30000   # 只保留词频前 3 万
    python scripts/build-dict.py --topn 0 --no-keep-tagged   # 只要有词频的词
    python scripts/build-dict.py --tags cet4,cet6 --topn 0   # 只要考试标签词

输出格式与内置种子词典一致（5 列），DictionaryService 用同一套解析器读取：
    word,phonetic,translation,pos,frq
"""
from __future__ import annotations

import argparse
import csv
import os
import sys

csv.field_size_limit(10 * 1024 * 1024)  # ECDict 单行的 detail 字段很长

OUTPUT_HEADER = ["word", "phonetic", "translation", "pos", "frq"]
BIG = 10**9


def parse_args() -> argparse.Namespace:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    p = argparse.ArgumentParser(description="从 ECDict 全量词典生成精简词典")
    p.add_argument("--input", default=os.path.join(root, "dict", "ecdict.csv"))
    p.add_argument(
        "--output",
        # 注意：不要再覆盖仓库自带的 public/data/ecdict-mini.csv（约 400 条种子词）。
    # 全量裁剪结果应落到 ecdict-full.csv，它在 DictionaryService 里优先级更高。
    default=os.path.join(root, "public", "data", "ecdict-full.csv"),
    )
    p.add_argument(
        "--topn",
        type=int,
        default=0,
        help="按词频保留前 N 条；0 表示不按词频截断（默认，保留全部有词频的词）",
    )
    p.add_argument(
        "--keep-tagged",
        dest="keep_tagged",
        action="store_true",
        default=True,
        help="无词频但带考试标签（zk/gk/cet4/cet6/ky/toefl/ielts/gre 等）的词也保留（默认开启）",
    )
    p.add_argument(
        "--no-keep-tagged",
        dest="keep_tagged",
        action="store_false",
        help="关闭带标签无词频词的收录",
    )
    p.add_argument(
        "--tags",
        default="",
        help="只保留包含这些考试标签的词，逗号分隔，如 cet4,cet6,ielts",
    )
    p.add_argument(
        "--max-translation",
        type=int,
        default=60,
        help="中文释义最大字符数，超出截断（默认 60）",
    )
    p.add_argument(
        "--include-unranked",
        action="store_true",
        help="有词频排名的词不足 topn 时，补入无词频（frq=0）的词",
    )
    return p.parse_args()


def load_rows(path: str, want_tags: set[str], keep_tagged: bool = True) -> list[dict]:
    if not os.path.exists(path):
        sys.exit(
            f"找不到输入文件：{path}\n"
            "请先下载 ECDict 解压后放到 dict/ecdict.csv，参见 dict/README.md"
        )

    rows: list[dict] = []
    # utf-8-sig 自动去掉 ECDict 自带的 BOM
    with open(path, "r", encoding="utf-8-sig", newline="") as fp:
        reader = csv.DictReader(fp)
        if not reader.fieldnames:
            sys.exit("词典文件为空或缺少表头")
        fields = {name.strip(): name for name in reader.fieldnames}
        for col in ("word", "translation"):
            if col not in fields:
                sys.exit(f"词典缺少必需列：{col}（当前表头：{reader.fieldnames}）")

        for raw in reader:
            word = (raw.get(fields["word"]) or "").strip().lower()
            translation = (raw.get(fields["translation"]) or "").strip()
            if not word or not translation or translation == "null":
                continue

            def get(col: str) -> str:
                name = fields.get(col)
                return (raw.get(name) or "").strip() if name else ""

            if want_tags:
                tag = get("tag")
                if not any(t and t in tag for t in want_tags):
                    continue

            frq_raw = get("frq")
            # ECDict 里 frq=0 表示「无词频数据」（全量 77 万条中有 72.8 万条都是 0）。
            # 早期版本把它当成 0 参与升序排序，于是前 2 万个名额全被 'hood / 'tween
            # 这类生僻词占满，abandon(2182)、world(123) 反而进不去——
            # 用户看到的现象就是「词典明明加载了，常用词却全查不到」。
            # 这里把 0 与非法值统一映射为 BIG，让无词频的词沉到末尾。
            frq = int(frq_raw) if frq_raw.isdigit() and int(frq_raw) > 0 else BIG
            if frq >= BIG and not (keep_tagged and get("tag")):
                # 无词频：只有带考试标签的词才值得收录（其余 36 万条大多是
                # 人名地名与极生僻词，全收只会拖慢加载、几乎查不到）
                continue
            rows.append(
                {
                    "word": word,
                    "phonetic": get("phonetic"),
                    "translation": translation,
                    "pos": get("pos"),
                    "frq": frq,
                    "tag": get("tag"),
                }
            )
    return rows


def main() -> None:
    args = parse_args()
    want_tags = {t.strip() for t in args.tags.split(",") if t.strip()}

    print(f"读取 {args.input} ...")
    rows = load_rows(args.input, want_tags, args.keep_tagged)
    print(f"过滤后 {len(rows)} 条")

    # 同一词保留词频最高的一条
    best: dict[str, dict] = {}
    for row in rows:
        cur = best.get(row["word"])
        if cur is None or row["frq"] < cur["frq"]:
            best[row["word"]] = row

    # 有词频排名的词按排名升序（越小越常用）；无词频的（BIG）沉底。
    # 二级键用 word 保证同排名时输出稳定，避免每次生成结果抖动。
    items = sorted(best.values(), key=lambda r: (r["frq"], r["word"]))
    ranked = sum(1 for r in items if r["frq"] < BIG)
    print(f"其中有词频排名 {ranked} 条，无词频 {len(items) - ranked} 条（默认排在末尾）")

    if args.include_unranked and args.topn and args.topn > 0 and len(items) > args.topn:
        # 有排名的词不够 N 条时，用无词频词补齐（按字母序，稳定可复现）
        head = [r for r in items if r["frq"] < BIG][: args.topn]
        rest = [r for r in items if r["frq"] >= BIG][: args.topn - len(head)]
        items = head + rest
    elif args.topn and args.topn > 0:
        items = items[: args.topn]

    limit = max(args.max_translation, 8)
    out_rows = []
    for i, item in enumerate(items, start=1):
        translation = item["translation"]
        if len(translation) > limit:
            translation = translation[: limit - 1] + "…"
        out_rows.append(
            {
                "word": item["word"],
                "phonetic": item["phonetic"],
                "translation": translation,
                "pos": item["pos"],
                "frq": i,
            }
        )

    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    with open(args.output, "w", encoding="utf-8", newline="") as fp:
        writer = csv.DictWriter(fp, fieldnames=OUTPUT_HEADER)
        writer.writeheader()
        writer.writerows(out_rows)

    size_mb = os.path.getsize(args.output) / 1024 / 1024
    print(f"已写出 {len(out_rows)} 条 -> {args.output}（{size_mb:.2f} MB）")
    print("下一步：npm run build")


if __name__ == "__main__":
    main()
