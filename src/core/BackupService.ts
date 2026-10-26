import type { NewWordInput, ReviewLog, Word } from '../db/types';
import { bulkAddReviewLogs, bulkAddWords, countAll, getAllReviewLogs, getAllWords } from '../db/wordRepo';
import { toDateKey } from '../shared/date';
import { env } from '../shared/env';

/**
 * 导入导出与备份提醒。
 * V1 支持 JSON / CSV；PDF 与 Word 导出在 V2 提供同名实现（预留接口，当前显式抛出）。
 */

export const EXPORT_FORMAT_VERSION = 1;
/** 数据量超过该阈值时提醒用户导出备份（可用 VITE_BACKUP_THRESHOLD 覆盖） */
export const BACKUP_THRESHOLD = env.backupThreshold;
/** 距上次备份超过该天数也提醒（可用 VITE_BACKUP_REMIND_DAYS 覆盖） */
export const BACKUP_REMIND_DAYS = env.backupRemindDays;

export interface ExportBundle {
  formatVersion: number;
  exportedAt: string;
  source: 'word-buddy';
  words: Word[];
  reviewLogs: ReviewLog[];
}

export type ExportFormat = 'json' | 'csv' | 'pdf' | 'docx';

export interface ImportReport {
  total: number;
  imported: number;
  skipped: number;
  errors: string[];
}

const CSV_HEADER = [
  'word',
  'phonetic',
  'definition',
  'dateTag',
  'tags',
  'example',
  'easeFactor',
  'interval',
  'nextReviewDate',
  'lapses',
] as const;

function flattenMeanings(word: Word): string {
  return word.meanings
    .map((m) => (m.partOfSpeech ? `${m.partOfSpeech} ${m.definition}` : m.definition))
    .join('; ');
}

function csvCell(value: string | number | undefined): string {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 单词列表 -> CSV 文本 */
export function toCSV(words: Word[]): string {
  const lines = [CSV_HEADER.join(',')];
  for (const w of words) {
    lines.push(
      [
        csvCell(w.word),
        csvCell(w.phonetic ?? ''),
        csvCell(flattenMeanings(w)),
        csvCell(w.dateTag),
        csvCell(w.tags.join('|')),
        csvCell(w.example ?? ''),
        csvCell(w.easeFactor),
        csvCell(w.interval),
        csvCell(w.nextReviewDate),
        csvCell(w.lapses),
      ].join(','),
    );
  }
  return lines.join('\n');
}

/** 极简 CSV 解析：支持双引号转义与换行包裹 */
export function parseCSV(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const [header, ...body] = rows;
  if (!header) return [];
  return body
    .filter((cells) => cells.some((c) => c.trim() !== ''))
    .map((cells) => {
      const record: Record<string, string> = {};
      header.forEach((key, index) => {
        record[key] = cells[index] ?? '';
      });
      return record;
    });
}

/** CSV 记录 -> 新建单词入参 */
function csvRecordToInput(record: Record<string, string>): NewWordInput {
  const definition = record['definition'] ?? '';
  return {
    word: record['word'] ?? '',
    phonetic: record['phonetic'] || undefined,
    meanings: definition
      ? definition.split(';').map((part) => {
          const trimmed = part.trim();
          const match = /^([a-z]+\.)\s*(.*)$/i.exec(trimmed);
          return match
            ? { partOfSpeech: match[1] ?? '', definition: match[2] ?? trimmed }
            : { partOfSpeech: '', definition: trimmed };
        })
      : [],
    dateTag: record['dateTag'] || toDateKey(),
    tags: (record['tags'] ?? '')
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean),
    example: record['example'] || undefined,
    source: 'import',
    nextReviewDate: record['nextReviewDate'] || undefined,
  };
}

/** 读取全量数据并序列化为 JSON 文本 */
export async function buildJSONBackup(): Promise<string> {
  const [words, reviewLogs] = await Promise.all([getAllWords(), getAllReviewLogs()]);
  const bundle: ExportBundle = {
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    source: 'word-buddy',
    words,
    reviewLogs,
  };
  return JSON.stringify(bundle, null, 2);
}

/** 读取全量单词并序列化为 CSV 文本 */
export async function buildCSVBackup(): Promise<string> {
  const words = await getAllWords();
  return toCSV(words);
}

/** 导入：自动识别 JSON / CSV */
export async function importFromText(text: string, format: ExportFormat = 'json'): Promise<ImportReport> {
  const report: ImportReport = { total: 0, imported: 0, skipped: 0, errors: [] };

  try {
    if (format === 'csv') {
      const records = parseCSV(text);
      report.total = records.length;
      const inputs = records
        .map(csvRecordToInput)
        .filter((i) => {
          const ok = i.word.trim().length > 0;
          if (!ok) report.skipped += 1;
          return ok;
        });
      report.imported = await bulkAddWords(inputs);
      return report;
    }

    const parsed = JSON.parse(text) as Partial<ExportBundle> | Word[];
    const words: Word[] = Array.isArray(parsed) ? parsed : (parsed.words ?? []);
    report.total = words.length;

    const inputs: NewWordInput[] = [];
    for (const w of words) {
      if (!w?.word) {
        report.skipped += 1;
        continue;
      }
      inputs.push({
        word: w.word,
        display: w.display,
        phonetic: w.phonetic,
        meanings: w.meanings ?? [],
        example: w.example,
        dateTag: w.dateTag || toDateKey(),
        tags: w.tags ?? [],
        source: 'import',
        nextReviewDate: w.nextReviewDate,
      });
    }
    report.imported = await bulkAddWords(inputs);

    // 复习流水只在全量备份（带 reviewLogs）时恢复
    const logs = Array.isArray(parsed) ? [] : parsed.reviewLogs ?? [];
    if (logs.length > 0) {
      // 丢弃旧主键，交给新库自增分配，避免 id 冲突导致整批失败
      const cleaned = logs
        .filter((l) => typeof l?.wordId === 'number')
        .map(({ id: _id, ...rest }) => rest);
      await bulkAddReviewLogs(cleaned);
    }
    return report;
  } catch (error) {
    report.errors.push(error instanceof Error ? error.message : String(error));
    return report;
  }
}

/** 触发浏览器下载 */
export function downloadText(filename: string, content: string, mime = 'application/json'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface BackupReminder {
  needed: boolean;
  count: number;
  reasons: string[];
}

/** 是否需要提醒导出备份：数据量超阈值 / 太久没备份 */
export async function checkBackupReminder(): Promise<BackupReminder> {
  const count = await countAll();
  const reasons: string[] = [];
  if (count > BACKUP_THRESHOLD) {
    reasons.push(`本地已有 ${count} 条单词，超过 ${BACKUP_THRESHOLD} 条，建议导出备份`);
  }

  const raw = await readStorage('lastBackupAt');
  const lastBackupAt = typeof raw === 'number' ? raw : 0;
  const days = lastBackupAt ? Math.floor((Date.now() - lastBackupAt) / 86_400_000) : Number.POSITIVE_INFINITY;
  if (count > 0 && days > BACKUP_REMIND_DAYS) {
    reasons.push(`已超过 ${BACKUP_REMIND_DAYS} 天未备份，建议导出一次`);
  }

  return { needed: reasons.length > 0, count, reasons };
}

export async function markBackedUp(): Promise<void> {
  await writeStorage('lastBackupAt', Date.now());
}

/** V2 预留：PDF / Word 导出接口 */
export async function exportDocument(_format: 'pdf' | 'docx'): Promise<never> {
  throw new Error('PDF / Word 导出将在 V2.0 提供，当前请先使用 JSON / CSV 导出');
}

/** chrome.storage 的小封装，非插件环境（vite dev）自动降级为 localStorage */
async function readStorage(key: string): Promise<unknown> {
  const storage = (globalThis as { chrome?: typeof chrome }).chrome?.storage?.local;
  if (storage) {
    return new Promise((resolve) => storage.get(key, (items) => resolve(items?.[key])));
  }
  const raw = localStorage.getItem(key);
  return raw ? JSON.parse(raw) : undefined;
}

async function writeStorage(key: string, value: unknown): Promise<void> {
  const storage = (globalThis as { chrome?: typeof chrome }).chrome?.storage?.local;
  if (storage) {
    await storage.set({ [key]: value });
    return;
  }
  localStorage.setItem(key, JSON.stringify(value));
}
