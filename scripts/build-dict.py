"""把下载好的 ECDict 全量词典裁剪为插件可携带的精简词典。

来源: https://github.com/skywind3000/ECDICT

用法:
    python scripts/build-dict.py                # 默认输出 public/data/ecdict-full.csv（按词频前 20000）
    python scripts/build-dict.py --topn 0 --tags cet4,cet6
    python scripts/build-dict.py --input dict/ecdict.csv --topn 30000
    python scripts/build-dict.py --tags cet4,cet6,ielts --topn 0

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
        default=20000,
        help="按词频保留前 N 条；0 表示不按词频截断（配合 --tags 使用）",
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
    return p.parse_args()


def load_rows(path: str, want_tags: set[str]) -> list[dict]:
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
            rows.append(
                {
                    "word": word,
                    "phonetic": get("phonetic"),
                    "translation": translation,
                    "pos": get("pos"),
                    "frq": int(frq_raw) if frq_raw.isdigit() else BIG,
                }
            )
    return rows


def main() -> None:
    args = parse_args()
    want_tags = {t.strip() for t in args.tags.split(",") if t.strip()}

    print(f"读取 {args.input} ...")
    rows = load_rows(args.input, want_tags)
    print(f"过滤后 {len(rows)} 条")

    # 同一词保留词频最高的一条
    best: dict[str, dict] = {}
    for row in rows:
        cur = best.get(row["word"])
        if cur is None or row["frq"] < cur["frq"]:
            best[row["word"]] = row

    items = sorted(best.values(), key=lambda r: r["frq"])
    if args.topn and args.topn > 0:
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
