/**
 * 轻量 CSV 解析器（RFC 4180 子集）。
 * 支持：双引号包裹字段、"" 转义、字段内换行、CRLF / LF、UTF-8 BOM 自动去除。
 * 不依赖第三方库，便于在插件环境中处理词典文件。
 */

export function parseCsvRows(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i] as string;

    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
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

  // 丢弃全空行
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

export interface CsvTable {
  header: string[];
  rows: string[][];
}

/** 解析带表头的 CSV，返回 表头 + 数据行 */
export function parseCsvTable(text: string): CsvTable {
  const rows = parseCsvRows(text);
  const [header, ...body] = rows;
  if (!header) return { header: [], rows: [] };
  return { header, rows: body };
}

/** 按表头名取列值（找不到返回空串），大小写不敏感 */
export function pickColumn(row: string[], header: string[], name: string): string {
  const index = header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
  if (index < 0) return '';
  return (row[index] ?? '').trim();
}
