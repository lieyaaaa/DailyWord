import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BACKUP_THRESHOLD,
  buildCSVBackup,
  buildJSONBackup,
  downloadText,
  importFromText,
  markBackedUp,
  MAX_IMPORT_BYTES,
  type ImportReport,
} from '../../core/BackupService';
import { downloadSheetHTML, printSheet } from '../../core/SheetExportService';
import { clearAll, countAll, countDue, countReviewLogs, getAllWords } from '../../db/wordRepo';
import { toDateKey } from '../../shared/date';

/** 数据管理：导出备份、导入恢复、清空数据 */
export function DataPanel() {
  const total = useLiveQuery(() => countAll(), []) ?? 0;
  const due = useLiveQuery(() => countDue(), []) ?? 0;
  const logs = useLiveQuery(() => countReviewLogs(), []) ?? 0;

  const [report, setReport] = useState<ImportReport>();
  const [message, setMessage] = useState('');

  const onExport = async (format: 'json' | 'csv') => {
    const content = format === 'json' ? await buildJSONBackup() : await buildCSVBackup();
    downloadText(
      `word-buddy-${toDateKey()}.${format}`,
      content,
      format === 'json' ? 'application/json' : 'text/csv',
    );
    await markBackedUp();
    setMessage(`已导出 ${format.toUpperCase()} 备份`);
  };

  const onImport = async (file: File) => {
    // 先按体积拦截：file.text() 会把整个文件读进内存，几十 MB 的文件直接卡死主线程
    if (file.size > MAX_IMPORT_BYTES) {
      setMessage(
        `文件过大（${(file.size / 1024 / 1024).toFixed(1)}MB），上限 ${MAX_IMPORT_BYTES / 1024 / 1024}MB，请拆分后再导入`,
      );
      return;
    }
    const text = await file.text();
    const format = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
    const result = await importFromText(text, format);
    setReport(result);
    setMessage(
      result.errors.length > 0
        ? `导入失败：${result.errors[0]}`
        : `导入完成：共 ${result.total} 条，成功 ${result.imported} 条，跳过 ${result.skipped} 条`,
    );
  };

  const onClear = async () => {
    if (!window.confirm('确定要清空全部单词与复习记录吗？此操作不可恢复，建议先导出备份。')) return;
    await clearAll();
    setMessage('已清空全部数据');
  };

  /** 艾宾浩斯记忆表：新窗口打开并调起打印（可另存 PDF） */
  const onPrintSheet = async () => {
    const words = await getAllWords();
    if (words.length === 0) {
      setMessage('词库为空，没有可导出的单词');
      return;
    }
    if (printSheet(words)) {
      setMessage('已在预览窗口打开记忆表，使用打印对话框可另存为 PDF');
    } else {
      setMessage('预览窗口被浏览器拦截，请允许弹出窗口后重试，或改用「下载记忆表 HTML」');
    }
  };

  /** 艾宾浩斯记忆表：下载自包含 HTML 文件 */
  const onDownloadSheet = async () => {
    const words = await getAllWords();
    if (words.length === 0) {
      setMessage('词库为空，没有可导出的单词');
      return;
    }
    const name = downloadSheetHTML(words);
    setMessage(`已下载记忆表：${name}（浏览器打开后 Ctrl+P 可转 PDF）`);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6">
      <section className="wb-card">
        <h3 className="text-sm font-semibold">数据概览</h3>
        <div className="mt-3 grid grid-cols-3 gap-3 text-center">
          <div className="rounded-lg bg-slate-50 py-3">
            <p className="text-xl font-semibold">{total}</p>
            <p className="text-xs text-slate-500">单词总数</p>
          </div>
          <div className="rounded-lg bg-slate-50 py-3">
            <p className="text-xl font-semibold text-red-500">{due}</p>
            <p className="text-xs text-slate-500">今日待复习</p>
          </div>
          <div className="rounded-lg bg-slate-50 py-3">
            <p className="text-xl font-semibold">{logs}</p>
            <p className="text-xs text-slate-500">复习记录</p>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          数据全部保存在本机 IndexedDB；超过 {BACKUP_THRESHOLD} 条时会自动提醒导出备份。
        </p>
      </section>

      <section className="wb-card">
        <h3 className="text-sm font-semibold">导出备份</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="wb-btn-primary" onClick={() => void onExport('json')}>
            导出 JSON（完整备份）
          </button>
          <button type="button" className="wb-btn-ghost" onClick={() => void onExport('csv')}>
            导出 CSV
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          JSON 含全部复习记录（推荐）；CSV 仅含单词与进度。
        </p>
      </section>

      <section className="wb-card">
        <h3 className="text-sm font-semibold">艾宾浩斯记忆表</h3>
        <p className="mt-1 text-xs text-slate-500">
          按词书分组的打印版单词表（No. / Word / Meaning），适合打印后脱离屏幕背诵。
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="wb-btn-primary" onClick={() => void onPrintSheet()}>
            打印 / 另存 PDF
          </button>
          <button type="button" className="wb-btn-ghost" onClick={() => void onDownloadSheet()}>
            下载记忆表 HTML
          </button>
        </div>
      </section>

      <section className="wb-card">
        <h3 className="text-sm font-semibold">导入恢复</h3>
        <input
          className="mt-3 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:text-brand-700"
          type="file"
          accept=".json,.csv,application/json,text/csv"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onImport(file);
          }}
        />
        {report ? (
          <p className="mt-2 text-xs text-slate-500">
            共 {report.total} 条 / 成功 {report.imported} 条 / 跳过 {report.skipped} 条
          </p>
        ) : null}
      </section>

      <section className="wb-card border-red-100">
        <h3 className="text-sm font-semibold text-red-600">危险操作</h3>
        <button type="button" className="wb-btn-ghost mt-3 text-red-600" onClick={() => void onClear()}>
          清空全部数据
        </button>
      </section>

      {message ? <p className="text-xs text-slate-500">{message}</p> : null}
    </div>
  );
}

export default DataPanel;
