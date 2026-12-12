import type { Word } from '../db/types';
import { toDateKey } from '../shared/date';

/**
 * 艾宾浩斯记忆表导出：生成一张可打印的「抗遗忘单词表」（对照 LinkWord 风格）。
 *
 * 输出是**自包含 HTML**（无任何外链资源，样式全部内联），两种用法：
 *  1. 下载 .html 文件存档 / 分享；
 *  2. printSheet() 打开新窗口直接调起打印对话框 -> 另存为 PDF。
 *
 * 为什么选 HTML 而不是直接生成 PDF？
 *  浏览器里免依赖生成 PDF 只能引 pdfkit/jspdf 之类的库（几十 KB~几百 KB），
 *  而「HTML + 打印」由浏览器排版引擎负责分页、字体、页眉页脚，零依赖且
 *  中英混排效果更好。市面「导出 PDF」的轻量做法基本都是这条链路。
 */

export interface SheetOptions {
  /** 表格大标题，默认「艾宾浩斯抗遗忘」 */
  title?: string;
  /** 品牌副标，默认「WordBuddy · 终身学习系统」 */
  subtitle?: string;
  /** 显示在右上角的日期，默认今天 */
  date?: string;
}

/** HTML 转义（词典数据来自网络 / ECDict，直接内插会有 XSS 与排版风险） */
function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 音标统一包上 / /；已有斜杠或为空则原样 */
function wrapPhonetic(phonetic?: string): string {
  const p = (phonetic ?? '').trim();
  if (!p) return '';
  return p.startsWith('/') ? p : `/${p}`;
}

/** 释义压成一行：「n. 定义；v. 定义」（与词书排版一致） */
function flattenMeanings(word: Word): string {
  if (!word.meanings || word.meanings.length === 0) return '';
  return word.meanings
    .filter((m) => m.definition.trim())
    .map((m) => (m.partOfSpeech ? `${m.partOfSpeech} ${m.definition}` : m.definition))
    .join('；');
}

/**
 * 排序：日期词本升序（同一天按录入顺序），保证表内顺序稳定可复现。
 */
export function sortForSheet(words: Word[]): Word[] {
  return [...words].sort(
    (a, b) => a.dateTag.localeCompare(b.dateTag) || a.createdAt - b.createdAt,
  );
}

/** 生成自包含的可打印 HTML 文本 */
export function buildSheetHTML(words: Word[], options: SheetOptions = {}): string {
  const title = options.title ?? '艾宾浩斯抗遗忘';
  const subtitle = options.subtitle ?? 'WordBuddy · 终身学习系统';
  const date = options.date ?? toDateKey();
  const sorted = sortForSheet(words);

  // 按日期词本分组：组间插一条浅紫分隔行，方便对着当天的词本背
  let rows = '';
  let no = 0;
  let lastDateTag = '';
  for (const w of sorted) {
    if (w.dateTag !== lastDateTag) {
      lastDateTag = w.dateTag;
      const groupCount = sorted.filter((x) => x.dateTag === w.dateTag).length;
      rows += `
      <tr class="wb-group"><td colspan="3">词本 ${esc(w.dateTag)} · 共 ${groupCount} 词</td></tr>`;
    }
    no += 1;
    const phonetic = wrapPhonetic(w.phonetic);
    const meaning = flattenMeanings(w);
    rows += `
      <tr>
        <td class="wb-no">${no}</td>
        <td class="wb-word"><span class="wb-term">${esc(w.display || w.word)}</span>${
          phonetic ? `<span class="wb-phon">${esc(phonetic)}</span>` : ''
        }</td>
        <td class="wb-meaning">${
          meaning ? esc(meaning) : '<span class="wb-missing">（未填写释义）</span>'
        }</td>
      </tr>`;
  }

  if (sorted.length === 0) {
    rows = `<tr><td colspan="3" class="wb-empty">词库为空，先去添加单词吧</td></tr>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)} - ${esc(date)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: #f3f0fa; color: #2d2a3e; padding: 24px 12px;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .wb-sheet {
    max-width: 760px; margin: 0 auto; background: #fff;
    border-radius: 18px; padding: 28px 34px 34px;
    box-shadow: 0 8px 30px rgba(124, 92, 255, .12);
  }
  .wb-title { text-align: center; font-size: 22px; font-weight: 700; letter-spacing: 2px; }
  .wb-head { display: flex; justify-content: space-between; align-items: center; margin: 14px 2px 18px; }
  .wb-brand { color: #7c5cff; font-size: 12px; font-weight: 600; }
  .wb-date { color: #9a94b8; font-size: 12px; }
  .wb-date b { color: #4b4663; font-weight: 600; letter-spacing: 1px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  thead th {
    background: #7c5cff; color: #fff; text-align: left; font-style: italic;
    padding: 9px 12px; font-weight: 600; font-size: 13px;
  }
  thead th:first-child { border-radius: 10px 0 0 10px; width: 52px; }
  thead th:last-child { border-radius: 0 10px 10px 0; width: 44%; }
  tbody td { padding: 10px 12px; border-bottom: 1px dashed #e2dcf5; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #f6f3fd; }
  .wb-group td {
    background: #ece5ff !important; color: #6f5bd0; font-size: 11px;
    font-weight: 600; letter-spacing: 1px; padding: 6px 12px;
  }
  .wb-no { color: #b3a8e8; font-weight: 600; }
  .wb-term { font-weight: 700; font-size: 15px; color: #1f1b2e; }
  .wb-phon { display: block; color: #a49cc4; font-style: italic; font-size: 11.5px; margin-top: 2px; }
  .wb-meaning { line-height: 1.55; color: #3d3854; }
  .wb-missing { color: #c0b9d8; font-size: 12px; }
  .wb-empty { text-align: center; color: #a49cc4; padding: 40px 0; }
  .wb-tip { text-align: center; color: #9a94b8; font-size: 11px; margin-top: 14px; }
  @media print {
    body { background: #fff; padding: 0; }
    .wb-sheet { box-shadow: none; border-radius: 0; max-width: none; padding: 0; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    .wb-tip { display: none; }
    @page { size: A4; margin: 14mm; }
  }
</style>
</head>
<body>
  <main class="wb-sheet">
    <h1 class="wb-title">${esc(title)}</h1>
    <div class="wb-head">
      <span class="wb-brand">&#127760; ${esc(subtitle)}</span>
      <span class="wb-date">Date: <b>${esc(date)}</b></span>
    </div>
    <table>
      <thead>
        <tr><th>No.</th><th>Word</th><th>Meaning</th></tr>
      </thead>
      <tbody>${rows}
      </tbody>
    </table>
    <p class="wb-tip">共 ${sorted.length} 词 · 按 5min-30min-12h-1d-2d-4d-7d-15d 艾宾浩斯周期复习 · 打印时本提示不显示</p>
  </main>
</body>
</html>`;
}

/** 下载为 .html 文件 */
export function downloadSheetHTML(words: Word[], filename?: string): string {
  const html = buildSheetHTML(words);
  const name = filename ?? `wordbuddy-ebbinghaus-${toDateKey()}.html`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
  return name;
}

/**
 * 打开新窗口并调起打印对话框（用户可「另存为 PDF」）。
 * 返回 false 表示弹窗被浏览器拦截。
 */
export function printSheet(words: Word[], options?: SheetOptions): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.write(buildSheetHTML(words, options));
  win.document.close();
  // 等一轮渲染再调打印，避免空白页
  win.focus();
  win.setTimeout(() => win.print(), 300);
  return true;
}
