/**
 * YPmind - Native Excel (.xlsx) Exporter ("레벨별 전개표")
 *
 * Generates a standards-compliant OOXML (.xlsx) workbook with zero external dependencies,
 * focused on the `레벨별 전개표` (Merged Hierarchy Matrix) sheet:
 *  - Expands root-to-leaf paths across dynamic `Level 0 (루트)` ~ `Level N` columns.
 *  - Automatically vertically merges shared ancestor cells (matched strictly by node ID).
 *  - Embeds each Level node's own `메모 / 세부설명` directly inside that Level's cell.
 *  - Preserves inline Markdown/HTML Bold (`**...**`, `<b>`, `<strong>`) and Strikethrough
 *    (`~~...~~`, `<s>`) formatting using native OOXML Rich Text runs (`<si><r>...</r></si>`).
 */

import type { MindmapNode } from './mindmapParser.ts';
import { getNodeScheduleInfo, isStrikethroughText } from './mindmapParser.ts';

const AUTO_SCHEDULE_NOTE_LINE_REGEX =
  /^(?:📅\s*)?(?:\d{4}-\d{2}-\d{2}(?:\s*~\s*\d{4}-\d{2}-\d{2})?|미지정)\s*(?:•|\||·)\s*(?:🕒\s*)?\d+일$/;

export interface ExcelTextRun {
  text: string;
  bold: boolean;
  strike: boolean;
}

export interface ExcelPathCell {
  nodeId: string;
  rawText: string;
  text: string;
  textRuns: ExcelTextRun[];
  hasExplicitBold: boolean;
  rawNote: string;
  note: string;
  noteRuns: ExcelTextRun[];
  completed: boolean;
  inverted: boolean;
}

export interface ExcelPathRow {
  rowNumber: number;
  leafId: string;
  leafLevel: number;
  /** Length = maxDepth + 1; entries beyond leafLevel are null */
  levels: (ExcelPathCell | null)[];
  startDate?: string;
  endDate?: string;
  workingDays?: number;
  completed: boolean;
}

export interface ExcelMindmapTableData {
  title: string;
  exportedDate: string;
  maxDepth: number;
  totalNodes: number;
  hasAnySchedule: boolean;
  hasAnyCompleted: boolean;
  levelHeaders: string[];
  pathRows: ExcelPathRow[];
}

/**
 * Parse inline Markdown (`**bold**`, `~~strike~~`) and HTML (`<b>`, `<strong>`, `<s>`, `<strike>`, `<del>`)
 * into normalized, merged rich-text runs. Safely leaves unmatched markers as literal text.
 */
export function parseMarkdownRichRuns(
  raw: string,
  inheritedStrike: boolean = false
): { runs: ExcelTextRun[]; plainText: string; hasExplicitBold: boolean } {
  const normalized = (raw || '').replace(/\r\n?/g, '\n').replace(/➔/g, '→');
  if (!normalized) {
    return { runs: [], plainText: '', hasExplicitBold: false };
  }

  const rawRuns: ExcelTextRun[] = [];
  let bold = false;
  let strike = false;
  let hasExplicitBold = false;
  let buf = '';
  let i = 0;

  const flush = () => {
    if (!buf) return;
    rawRuns.push({
      text: buf,
      bold,
      strike: strike || inheritedStrike,
    });
    buf = '';
  };

  while (i < normalized.length) {
    // Markdown bold delimiter: **
    if (normalized[i] === '*' && normalized[i + 1] === '*') {
      if (bold) {
        flush();
        bold = false;
        i += 2;
        continue;
      }
      // Only open bold if a matching closing ** exists ahead
      if (normalized.indexOf('**', i + 2) !== -1) {
        flush();
        bold = true;
        hasExplicitBold = true;
        i += 2;
        continue;
      }
    }

    // Markdown strikethrough delimiter: ~~
    if (normalized[i] === '~' && normalized[i + 1] === '~') {
      if (strike) {
        flush();
        strike = false;
        i += 2;
        continue;
      }
      if (normalized.indexOf('~~', i + 2) !== -1) {
        flush();
        strike = true;
        i += 2;
        continue;
      }
    }

    // HTML inline formatting tags
    if (normalized[i] === '<') {
      const rest = normalized.slice(i);
      const tagMatch = rest.match(/^<(\/?)(b|strong|s|strike|del)\b[^>]*>/i);
      if (tagMatch) {
        const isClosing = tagMatch[1] === '/';
        const tagName = tagMatch[2].toLowerCase();
        flush();
        if (tagName === 'b' || tagName === 'strong') {
          bold = !isClosing;
          if (!isClosing) hasExplicitBold = true;
        } else {
          strike = !isClosing;
        }
        i += tagMatch[0].length;
        continue;
      }
    }

    buf += normalized[i];
    i++;
  }
  flush();

  // Merge adjacent runs with identical (bold, strike) styling
  const merged: ExcelTextRun[] = [];
  for (const run of rawRuns) {
    if (!run.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.bold === run.bold && prev.strike === run.strike) {
      prev.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }

  // Trim leading/trailing whitespace across the whole run list cleanly
  while (merged.length > 0) {
    const first = merged[0];
    const trimmed = first.text.replace(/^\s+/, '');
    if (trimmed.length === 0) {
      merged.shift();
    } else {
      first.text = trimmed;
      break;
    }
  }
  while (merged.length > 0) {
    const last = merged[merged.length - 1];
    const trimmed = last.text.replace(/\s+$/, '');
    if (trimmed.length === 0) {
      merged.pop();
    } else {
      last.text = trimmed;
      break;
    }
  }

  const plainText = merged.map((r) => r.text).join('');
  return { runs: merged, plainText, hasExplicitBold };
}

/**
 * Strip markdown formatting markers for crisp plain-text spreadsheet values
 */
export function cleanExcelNodeText(text: string): string {
  return parseMarkdownRichRuns(text).plainText;
}

/**
 * Extract user note text while stripping auto-generated schedule summary lines
 * (preserves inline markdown bold/strikethrough markers for rich-text rendering).
 */
export function cleanExcelRawNote(note?: string): string {
  if (!note) return '';
  return note
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !AUTO_SCHEDULE_NOTE_LINE_REGEX.test(line))
    .join('\n');
}

/**
 * Extract plain user note text (markdown markers stripped).
 */
export function cleanExcelNote(note?: string): string {
  return parseMarkdownRichRuns(cleanExcelRawNote(note)).plainText;
}

/**
 * Sanitize text for XML 1.0 (remove illegal control characters and escape XML entities)
 */
function sanitizeXmlText(unsafe: string): string {
  // Strip XML 1.0 disallowed control chars: 0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F, 0xFFFE, 0xFFFF
  const cleaned = unsafe.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Convert 0-based column index to Excel column letters (0 -> A, 25 -> Z, 26 -> AA)
 */
export function colIndexToLetter(colIndex: number): string {
  let n = colIndex + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

/**
 * Measure visual character width for Excel column auto-sizing (CJK/Hangul ~1.9x ASCII)
 */
function measureExcelVisualWidth(text: string): number {
  if (!text) return 0;
  let maxWidth = 0;
  for (const line of text.split(/\r?\n/)) {
    let w = 0;
    for (const ch of line) {
      const code = ch.codePointAt(0) ?? 0;
      if (
        (code >= 0x1100 && code <= 0x11ff) ||
        (code >= 0x3000 && code <= 0x9fff) ||
        (code >= 0xac00 && code <= 0xd7af) ||
        (code >= 0xff01 && code <= 0xff60) ||
        code > 0xffff
      ) {
        w += 1.9;
      } else if (code >= 65 && code <= 90) {
        w += 1.1;
      } else {
        w += 1.0;
      }
    }
    if (w > maxWidth) maxWidth = w;
  }
  return maxWidth;
}

/**
 * Estimate wrapped line count of a cell value given its Excel column width
 */
function estimateWrappedLines(text: string, colWidth: number): number {
  if (!text) return 1;
  const usableWidth = Math.max(8, colWidth - 3);
  let totalLines = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const w = measureExcelVisualWidth(rawLine);
    totalLines += Math.max(1, Math.ceil(w / usableWidth));
  }
  return Math.max(1, totalLines);
}

/**
 * Combine a node's plain text and memo for plain-text export (TSV) and sizing calculations
 */
function getCombinedCellPlainText(cell: ExcelPathCell): string {
  return cell.note ? `${cell.text}\n${cell.note}` : cell.text;
}

/**
 * Build structured `레벨별 전개표` table data for both Excel export and UI live preview.
 */
export function buildExcelMindmapData(
  root: MindmapNode,
  options?: {
    documentTitle?: string;
    exportedAt?: string;
  }
): ExcelMindmapTableData {
  // 1. Determine actual max depth & total nodes across tree
  let maxDepth = 0;
  let totalNodes = 0;
  const computeStats = (node: MindmapNode, depth: number) => {
    totalNodes++;
    if (depth > maxDepth) maxDepth = depth;
    for (const child of node.children) {
      computeStats(child, depth + 1);
    }
  };
  computeStats(root, 0);

  const pathRows: ExcelPathRow[] = [];
  let hasAnySchedule = false;
  let hasAnyCompleted = false;

  const visit = (
    node: MindmapNode,
    depth: number,
    ancestors: ExcelPathCell[],
    parentCompleted: boolean
  ) => {
    const completed = parentCompleted || isStrikethroughText(node.text);
    const parsedText = parseMarkdownRichRuns(node.text, completed);
    const rawNote = cleanExcelRawNote(node.note);
    const parsedNote = parseMarkdownRichRuns(rawNote, completed);
    const schedule = getNodeScheduleInfo(node);
    const isLeaf = !node.children || node.children.length === 0;

    if (
      schedule.startDate ||
      (typeof schedule.workingDays === 'number' && schedule.workingDays > 0)
    ) {
      hasAnySchedule = true;
    }
    if (completed) {
      hasAnyCompleted = true;
    }

    const currentCell: ExcelPathCell = {
      nodeId: node.id,
      rawText: node.text,
      text: parsedText.plainText || node.text,
      textRuns:
        parsedText.runs.length > 0
          ? parsedText.runs
          : [{ text: node.text, bold: false, strike: completed }],
      hasExplicitBold: parsedText.hasExplicitBold,
      rawNote,
      note: parsedNote.plainText,
      noteRuns: parsedNote.runs,
      completed,
      inverted: Boolean(node.inverted),
    };
    const nextAncestors = [...ancestors, currentCell];

    if (isLeaf) {
      const levels: (ExcelPathCell | null)[] = Array.from(
        { length: maxDepth + 1 },
        (_, idx) => nextAncestors[idx] ?? null
      );
      pathRows.push({
        rowNumber: pathRows.length + 1,
        leafId: node.id,
        leafLevel: depth,
        levels,
        startDate: schedule.startDate,
        endDate: schedule.endDate,
        workingDays: schedule.workingDays,
        completed,
      });
      return;
    }

    for (const child of node.children) {
      visit(child, depth + 1, nextAncestors, completed);
    }
  };

  visit(root, 0, [], false);

  const levelHeaders = Array.from({ length: maxDepth + 1 }, (_, lv) =>
    lv === 0 ? 'Level 0 (루트)' : `Level ${lv}`
  );

  const title =
    (options?.documentTitle && options.documentTitle.trim()) ||
    cleanExcelNodeText(root.text) ||
    'YPmind 마인드맵';

  const isoNow = options?.exportedAt || new Date().toISOString();
  const exportedDate = isoNow.slice(0, 10);

  return {
    title,
    exportedDate,
    maxDepth,
    totalNodes,
    hasAnySchedule,
    hasAnyCompleted,
    levelHeaders,
    pathRows,
  };
}

/**
 * Format `레벨별 전개표` as TSV (Tab-Separated Values) suitable for direct copy-paste into Excel.
 * Each Level cell includes that node's embedded `메모 / 세부설명` separated by newline.
 */
export function exportMindmapToExcelTsv(
  root: MindmapNode,
  options?: {
    documentTitle?: string;
    exportedAt?: string;
  }
): string {
  const data = buildExcelMindmapData(root, options);
  const includeStatus = data.hasAnyCompleted || data.hasAnySchedule;

  const escapeTsvCell = (val: string | number | undefined): string => {
    const str = val === undefined || val === null ? '' : String(val);
    if (/[\t\r\n"]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'No.',
    ...data.levelHeaders,
    ...(data.hasAnySchedule ? ['시작일', '종료일', '작업일(WD)'] : []),
    ...(includeStatus ? ['상태'] : []),
  ];

  const lines: string[] = [headers.map(escapeTsvCell).join('\t')];

  for (const row of data.pathRows) {
    const cells: (string | number | undefined)[] = [
      row.rowNumber,
      ...row.levels.map((c) => (c ? getCombinedCellPlainText(c) : '')),
      ...(data.hasAnySchedule
        ? [row.startDate ?? '', row.endDate ?? '', row.workingDays ?? '']
        : []),
      ...(includeStatus ? [row.completed ? '완료' : ''] : []),
    ];
    lines.push(cells.map(escapeTsvCell).join('\t'));
  }

  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// Minimal Pure-TypeScript ZIP Archive Builder (Method 0 STORE, UTF-8, CRC-32)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

interface ZipEntryInput {
  name: string;
  content: string;
}

function buildZipStore(entries: ZipEntryInput[], timestamp: Date): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = encodeDosDateTime(timestamp);

  const prepared = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = computeCrc32(dataBytes);
    return { nameBytes, dataBytes, crc, localHeaderOffset: 0 };
  });

  let localTotalSize = 0;
  let centralTotalSize = 0;
  for (const item of prepared) {
    item.localHeaderOffset = localTotalSize;
    localTotalSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralTotalSize += 46 + item.nameBytes.length;
  }

  const totalSize = localTotalSize + centralTotalSize + 22;
  const buffer = new ArrayBuffer(totalSize);
  const out = new Uint8Array(buffer);
  const view = new DataView(buffer);

  let offset = 0;

  // 1. Local File Headers + File Data
  for (const item of prepared) {
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(offset + 8, 0, true); // STORE
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.dataBytes.length, true);
    view.setUint32(offset + 22, item.dataBytes.length, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    offset += 30;

    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;

    out.set(item.dataBytes, offset);
    offset += item.dataBytes.length;
  }

  const centralDirOffset = offset;

  // 2. Central Directory File Headers
  for (const item of prepared) {
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.dataBytes.length, true);
    view.setUint32(offset + 24, item.dataBytes.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, item.localHeaderOffset, true);
    offset += 46;

    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;
  }

  // 3. End of Central Directory Record (EOCD)
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralTotalSize, true);
  view.setUint32(offset + 16, centralDirOffset, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

// ---------------------------------------------------------------------------
// OOXML Shared Strings Table (supports both Plain Text and Rich Text `<r>` runs)
// ---------------------------------------------------------------------------

interface StyledExcelRun {
  text: string;
  size: number;
  color: string;
  bold?: boolean;
  strike?: boolean;
}

class SharedStringsBuilder {
  private map = new Map<string, number>();
  private itemsXml: string[] = [];
  private totalCount = 0;

  private register(innerXml: string): number {
    this.totalCount++;
    const existing = this.map.get(innerXml);
    if (existing !== undefined) {
      return existing;
    }
    const idx = this.itemsXml.length;
    this.map.set(innerXml, idx);
    this.itemsXml.push(`<si>${innerXml}</si>`);
    return idx;
  }

  addPlain(value: string): number {
    const escaped = sanitizeXmlText(value);
    const preserve =
      value.length > 0 && (/^\s|\s$|\n|\t|  /.test(value))
        ? ' xml:space="preserve"'
        : '';
    return this.register(`<t${preserve}>${escaped}</t>`);
  }

  addRich(runs: StyledExcelRun[]): number {
    const runsXml = runs
      .filter((r) => r.text.length > 0)
      .map((run) => {
        const escaped = sanitizeXmlText(run.text);
        const preserve =
          /^\s|\s$|\n|\t|  /.test(run.text) ? ' xml:space="preserve"' : '';
        const rPrParts = [
          run.bold ? '<b/>' : '',
          run.strike ? '<strike/>' : '',
          `<sz val="${run.size}"/>`,
          `<color rgb="FF${run.color.replace('#', '').toUpperCase()}"/>`,
          `<rFont val="Malgun Gothic"/>`,
          `<family val="2"/>`,
        ];
        return `<r><rPr>${rPrParts.join('')}</rPr><t${preserve}>${escaped}</t></r>`;
      })
      .join('');
    if (!runsXml) {
      return this.addPlain('');
    }
    return this.register(runsXml);
  }

  toXml(): string {
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.totalCount}" uniqueCount="${this.itemsXml.length}">${this.itemsXml.join('')}</sst>`
    );
  }
}

// ---------------------------------------------------------------------------
// OOXML Styles Registry (Zero-off-by-one indexed builder)
// ---------------------------------------------------------------------------

interface ExcelStylePalette {
  xml: string;
  titleBanner: number;
  headerMeta: number;
  headerLevel: number;
  /** Level column cell styles [L0, L1, L2, L3+] — base Regular font so Bold runs stand out clearly */
  matrixLevelCol: number[];
  matrixLevelColCompleted: number[];
  matrixLevelColInverted: number[];
  matrixLevelColInvertedCompleted: number[];
  matrixCenter: number;
  statusDone: number;
}

function buildStylesRegistry(): ExcelStylePalette {
  const fonts: string[] = [];
  const fills: string[] = [];
  const borders: string[] = [];
  const cellXfs: string[] = [];

  const addFont = (opts: {
    size: number;
    color: string;
    bold?: boolean;
    strike?: boolean;
  }): number => {
    const idx = fonts.length;
    const parts = [
      opts.bold ? '<b/>' : '',
      opts.strike ? '<strike/>' : '',
      `<sz val="${opts.size}"/>`,
      `<color rgb="FF${opts.color.replace('#', '').toUpperCase()}"/>`,
      `<name val="Malgun Gothic"/>`,
      `<family val="2"/>`,
    ];
    fonts.push(`<font>${parts.join('')}</font>`);
    return idx;
  };

  const addFill = (hex?: string, pattern: 'none' | 'gray125' | 'solid' = 'solid'): number => {
    const idx = fills.length;
    if (pattern === 'none' || pattern === 'gray125') {
      fills.push(`<fill><patternFill patternType="${pattern}"/></fill>`);
    } else {
      const rgb = `FF${(hex || 'FFFFFF').replace('#', '').toUpperCase()}`;
      fills.push(
        `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`
      );
    }
    return idx;
  };

  const addBorder = (xml: string): number => {
    const idx = borders.length;
    borders.push(xml);
    return idx;
  };

  const addXf = (opts: {
    fontId: number;
    fillId: number;
    borderId: number;
    horizontal?: 'left' | 'center' | 'right';
    vertical?: 'top' | 'center' | 'bottom';
    wrapText?: boolean;
    indent?: number;
  }): number => {
    const idx = cellXfs.length;
    const alignParts: string[] = [];
    if (opts.horizontal) alignParts.push(`horizontal="${opts.horizontal}"`);
    alignParts.push(`vertical="${opts.vertical ?? 'center'}"`);
    if (opts.wrapText) alignParts.push(`wrapText="1"`);
    if (opts.indent && opts.indent > 0) alignParts.push(`indent="${opts.indent}"`);
    cellXfs.push(
      `<xf numFmtId="0" fontId="${opts.fontId}" fillId="${opts.fillId}" borderId="${opts.borderId}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">` +
        `<alignment ${alignParts.join(' ')}/>` +
        `</xf>`
    );
    return idx;
  };

  // --- Fonts ---
  const fDefault = addFont({ size: 10, color: '1E293B' });
  const fTitle = addFont({ size: 13, color: 'FFFFFF', bold: true });
  const fHeader = addFont({ size: 10, color: 'FFFFFF', bold: true });
  const fL0 = addFont({ size: 10.5, color: '1E3A8A' });
  const fL1 = addFont({ size: 10, color: '0F172A' });
  const fL2 = addFont({ size: 10, color: '1E293B' });
  const fL3 = addFont({ size: 9.5, color: '334155' });
  const fMeta = addFont({ size: 9.5, color: '475569' });
  const fStrike = addFont({ size: 9.5, color: '64748B', strike: true });
  const fInvL0 = addFont({ size: 10.5, color: 'FFFFFF' });
  const fInvL1 = addFont({ size: 10, color: 'FFFFFF' });
  const fInvL2 = addFont({ size: 10, color: 'FFFFFF' });
  const fInvL3 = addFont({ size: 9.5, color: 'FFFFFF' });
  const fInvStrike = addFont({ size: 9.5, color: '94A3B8', strike: true });
  const fStatusDone = addFont({ size: 9.5, color: '166534', bold: true });

  // --- Fills (Index 0 = none, Index 1 = gray125 MUST be preserved per OOXML spec) ---
  const fillNone = addFill(undefined, 'none');
  addFill(undefined, 'gray125');
  const fillNavy = addFill('0F172A');
  const fillHeaderMeta = addFill('1E293B');
  const fillHeaderLevel = addFill('1E3A5F');
  const fillMatrixL0 = addFill('DBEAFE');
  const fillMatrixL1 = addFill('EFF6FF');
  const fillMatrixL2 = addFill('F8FAFC');
  const fillWhite = addFill('FFFFFF');
  const fillInverted = addFill('111827');
  const fillStatusDone = addFill('DCFCE7');

  // --- Borders ---
  const bNone = addBorder('<border><left/><right/><top/><bottom/><diagonal/></border>');
  const bThin = addBorder(
    '<border>' +
      '<left style="thin"><color rgb="FFCBD5E1"/></left>' +
      '<right style="thin"><color rgb="FFCBD5E1"/></right>' +
      '<top style="thin"><color rgb="FFCBD5E1"/></top>' +
      '<bottom style="thin"><color rgb="FFCBD5E1"/></bottom>' +
      '<diagonal/>' +
    '</border>'
  );
  const bHeader = addBorder(
    '<border>' +
      '<left style="thin"><color rgb="FF334155"/></left>' +
      '<right style="thin"><color rgb="FF334155"/></right>' +
      '<top style="thin"><color rgb="FF334155"/></top>' +
      '<bottom style="medium"><color rgb="FF0F172A"/></bottom>' +
      '<diagonal/>' +
    '</border>'
  );
  const bDark = addBorder(
    '<border>' +
      '<left style="thin"><color rgb="FF1E293B"/></left>' +
      '<right style="thin"><color rgb="FF1E293B"/></right>' +
      '<top style="thin"><color rgb="FF1E293B"/></top>' +
      '<bottom style="thin"><color rgb="FF1E293B"/></bottom>' +
      '<diagonal/>' +
    '</border>'
  );

  // --- Cell XFs (Index 0 is Normal default) ---
  cellXfs.push(
    `<xf numFmtId="0" fontId="${fDefault}" fillId="${fillNone}" borderId="${bNone}" xfId="0"/>`
  );

  const titleBanner = addXf({
    fontId: fTitle,
    fillId: fillNavy,
    borderId: bDark,
    horizontal: 'left',
    vertical: 'center',
    indent: 1,
  });

  const headerMeta = addXf({
    fontId: fHeader,
    fillId: fillHeaderMeta,
    borderId: bHeader,
    horizontal: 'center',
    vertical: 'center',
    wrapText: true,
  });

  const headerLevel = addXf({
    fontId: fHeader,
    fillId: fillHeaderLevel,
    borderId: bHeader,
    horizontal: 'center',
    vertical: 'center',
    wrapText: true,
  });

  const matrixFills = [fillMatrixL0, fillMatrixL1, fillMatrixL2, fillWhite];
  const matrixFonts = [fL0, fL1, fL2, fL3];

  const matrixLevelCol = matrixFills.map((fillId, i) =>
    addXf({
      fontId: matrixFonts[i],
      fillId,
      borderId: bThin,
      horizontal: 'left',
      vertical: 'center',
      wrapText: true,
    })
  );

  const matrixLevelColCompleted = matrixFills.map((fillId) =>
    addXf({
      fontId: fStrike,
      fillId,
      borderId: bThin,
      horizontal: 'left',
      vertical: 'center',
      wrapText: true,
    })
  );

  const invertedFonts = [fInvL0, fInvL1, fInvL2, fInvL3];
  const matrixLevelColInverted = invertedFonts.map((fontId) =>
    addXf({
      fontId,
      fillId: fillInverted,
      borderId: bDark,
      horizontal: 'left',
      vertical: 'center',
      wrapText: true,
    })
  );

  const matrixLevelColInvertedCompleted = invertedFonts.map(() =>
    addXf({
      fontId: fInvStrike,
      fillId: fillInverted,
      borderId: bDark,
      horizontal: 'left',
      vertical: 'center',
      wrapText: true,
    })
  );

  const matrixCenter = addXf({
    fontId: fMeta,
    fillId: fillWhite,
    borderId: bThin,
    horizontal: 'center',
    vertical: 'center',
    wrapText: true,
  });

  const statusDone = addXf({
    fontId: fStatusDone,
    fillId: fillStatusDone,
    borderId: bThin,
    horizontal: 'center',
    vertical: 'center',
  });

  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
    `<fills count="${fills.length}">${fills.join('')}</fills>` +
    `<borders count="${borders.length}">${borders.join('')}</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${cellXfs.length}">${cellXfs.join('')}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`;

  return {
    xml,
    titleBanner,
    headerMeta,
    headerLevel,
    matrixLevelCol,
    matrixLevelColCompleted,
    matrixLevelColInverted,
    matrixLevelColInvertedCompleted,
    matrixCenter,
    statusDone,
  };
}

// ---------------------------------------------------------------------------
// Worksheet XML Builder (`레벨별 전개표`)
// ---------------------------------------------------------------------------

function makePlainStringCell(
  ref: string,
  styleIdx: number,
  value: string,
  sst: SharedStringsBuilder
): string {
  if (!value) {
    return `<c r="${ref}" s="${styleIdx}"/>`;
  }
  const sIdx = sst.addPlain(value);
  return `<c r="${ref}" s="${styleIdx}" t="s"><v>${sIdx}</v></c>`;
}

function makeRichLevelCell(
  ref: string,
  styleIdx: number,
  cell: ExcelPathCell,
  level: number,
  sst: SharedStringsBuilder
): string {
  const mainSizes = [10.5, 10, 10, 9.5];
  const mainColors = ['1E3A8A', '0F172A', '1E293B', '334155'];
  const bucket = Math.min(level, 3);
  const mainSize = mainSizes[bucket];
  const mainBaseColor = cell.inverted ? 'FFFFFF' : mainColors[bucket];
  const strikeColor = cell.inverted ? '94A3B8' : '64748B';
  const memoColor = cell.inverted ? 'CBD5E1' : '475569';
  const memoBoldColor = cell.inverted ? 'F1F5F9' : '334155';

  // Root node (Level 0) defaults to Bold unless the user applied selective **bold** inside it
  const defaultBoldForRoot = level === 0 && !cell.hasExplicitBold;

  const styledRuns: StyledExcelRun[] = [];

  for (const run of cell.textRuns) {
    styledRuns.push({
      text: run.text,
      size: mainSize,
      color: run.strike ? strikeColor : mainBaseColor,
      bold: run.bold || defaultBoldForRoot,
      strike: run.strike,
    });
  }

  // Embed this Level node's own memo/description directly inside the same cell below a line break
  if (cell.noteRuns.length > 0) {
    const firstNote = cell.noteRuns[0];
    styledRuns.push({
      text: `\n${firstNote.text}`,
      size: 9,
      color: firstNote.strike ? strikeColor : firstNote.bold ? memoBoldColor : memoColor,
      bold: firstNote.bold,
      strike: firstNote.strike,
    });
    for (let k = 1; k < cell.noteRuns.length; k++) {
      const nRun = cell.noteRuns[k];
      styledRuns.push({
        text: nRun.text,
        size: 9,
        color: nRun.strike ? strikeColor : nRun.bold ? memoBoldColor : memoColor,
        bold: nRun.bold,
        strike: nRun.strike,
      });
    }
  }

  const needsRichText =
    styledRuns.length > 1 ||
    styledRuns.some((r) => r.bold || r.strike) ||
    cell.noteRuns.length > 0;

  if (!needsRichText) {
    return makePlainStringCell(ref, styleIdx, cell.text, sst);
  }

  const sIdx = sst.addRich(styledRuns);
  return `<c r="${ref}" s="${styleIdx}" t="s"><v>${sIdx}</v></c>`;
}

function makeNumberCell(ref: string, styleIdx: number, value: number): string {
  return `<c r="${ref}" s="${styleIdx}"><v>${value}</v></c>`;
}

function buildTitleBannerRow(
  titleText: string,
  totalCols: number,
  styles: ExcelStylePalette,
  sst: SharedStringsBuilder
): { rowsXml: string[]; merges: string[] } {
  const lastCol = colIndexToLetter(totalCols - 1);
  const row1Cells: string[] = [];

  for (let c = 0; c < totalCols; c++) {
    const col = colIndexToLetter(c);
    row1Cells.push(
      c === 0
        ? makePlainStringCell(`${col}1`, styles.titleBanner, titleText, sst)
        : `<c r="${col}1" s="${styles.titleBanner}"/>`
    );
  }

  return {
    rowsXml: [`<row r="1" ht="30" customHeight="1">${row1Cells.join('')}</row>`],
    merges: totalCols > 1 ? [`A1:${lastCol}1`] : [],
  };
}

/**
 * Single Sheet: `레벨별 전개표`
 * Root-to-leaf full hierarchy matrix with:
 *  - Automatic vertical cell merging for shared ancestor nodes (matched strictly by node ID)
 *  - Each node's own `메모 / 세부설명` embedded directly inside its Level cell
 *  - Native OOXML Rich Text runs preserving inline Bold (`**...**`) and Strikethrough (`~~...~~`)
 */
function buildMatrixWorksheetXml(
  data: ExcelMindmapTableData,
  styles: ExcelStylePalette,
  sst: SharedStringsBuilder
): string {
  const includeStatus = data.hasAnyCompleted || data.hasAnySchedule;
  const levelColStart = 1; // A=No., B=Level 0, C=Level 1...
  const headers = [
    'No.',
    ...data.levelHeaders,
    ...(data.hasAnySchedule ? ['시작일', '종료일', '작업일(WD)'] : []),
    ...(includeStatus ? ['상태'] : []),
  ];
  const totalCols = headers.length;
  const lastCol = colIndexToLetter(totalCols - 1);

  // Calculate optimal column widths (accounting for both node text and embedded memo)
  const colWidths = headers.map((h) => Math.max(8, measureExcelVisualWidth(h) + 4));
  colWidths[0] = 6.5;

  for (const row of data.pathRows) {
    for (let lv = 0; lv <= data.maxDepth; lv++) {
      const cell = row.levels[lv];
      if (cell) {
        const combined = getCombinedCellPlainText(cell);
        colWidths[levelColStart + lv] = Math.min(
          48,
          Math.max(colWidths[levelColStart + lv], measureExcelVisualWidth(combined) + 4)
        );
      }
    }
  }

  for (let lv = 0; lv <= data.maxDepth; lv++) {
    colWidths[levelColStart + lv] = Math.max(18, colWidths[levelColStart + lv]);
  }
  let cursorCol = levelColStart + data.maxDepth + 1;
  if (data.hasAnySchedule) {
    colWidths[cursorCol++] = 13;
    colWidths[cursorCol++] = 13;
    colWidths[cursorCol++] = 12;
  }
  if (includeStatus) {
    colWidths[cursorCol++] = 9;
  }

  const colsXml = colWidths
    .map(
      (w, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(1)}" customWidth="1"/>`
    )
    .join('');

  const { rowsXml, merges } = buildTitleBannerRow(
    data.title,
    totalCols,
    styles,
    sst
  );

  // Row 2: Frozen Header Row
  const headerCells = headers.map((h, c) => {
    const isLevelCol = c >= levelColStart && c < levelColStart + data.maxDepth + 1;
    const styleIdx = isLevelCol ? styles.headerLevel : styles.headerMeta;
    return makePlainStringCell(`${colIndexToLetter(c)}2`, styleIdx, h, sst);
  });
  rowsXml.push(`<row r="2" ht="26" customHeight="1">${headerCells.join('')}</row>`);

  // Precompute vertical merge runs per level column by matching ancestor nodeId
  const rowCount = data.pathRows.length;
  const spanAt: number[][] = Array.from({ length: rowCount }, () =>
    Array(data.maxDepth + 1).fill(1)
  );
  // Precompute required wrapped lines per row (distributing merged parent heights evenly across all spanned rows)
  const requiredLinesPerRow: number[] = Array(rowCount).fill(1);
  const dataStartRow = 3;

  for (let lv = 0; lv <= data.maxDepth; lv++) {
    let i = 0;
    while (i < rowCount) {
      const cell = data.pathRows[i].levels[lv];
      if (!cell) {
        spanAt[i][lv] = 1;
        i++;
        continue;
      }
      let j = i + 1;
      while (j < rowCount && data.pathRows[j].levels[lv]?.nodeId === cell.nodeId) {
        j++;
      }
      const span = j - i;
      spanAt[i][lv] = span;
      for (let k = i + 1; k < j; k++) {
        spanAt[k][lv] = 0;
      }
      if (span > 1) {
        const colLetter = colIndexToLetter(levelColStart + lv);
        merges.push(`${colLetter}${i + dataStartRow}:${colLetter}${j + dataStartRow - 1}`);
      }

      const combined = getCombinedCellPlainText(cell);
      const neededLines = estimateWrappedLines(combined, colWidths[levelColStart + lv]);
      const distributedLines = Math.ceil(neededLines / span);
      for (let k = i; k < j; k++) {
        if (distributedLines > requiredLinesPerRow[k]) {
          requiredLinesPerRow[k] = distributedLines;
        }
      }

      i = j;
    }
  }

  // Emit rows (all cells inside merged regions emit `<c r="..." s="..."/>` so Excel renders full borders)
  for (let i = 0; i < rowCount; i++) {
    const row = data.pathRows[i];
    const rNum = i + dataStartRow;
    const cells: string[] = [];

    cells.push(makeNumberCell(`A${rNum}`, styles.matrixCenter, row.rowNumber));

    for (let lv = 0; lv <= data.maxDepth; lv++) {
      const bucket = Math.min(lv, 3);
      const cellData = row.levels[lv];
      const ref = `${colIndexToLetter(levelColStart + lv)}${rNum}`;
      const styleIdx = cellData?.inverted
        ? cellData.completed
          ? styles.matrixLevelColInvertedCompleted[bucket]
          : styles.matrixLevelColInverted[bucket]
        : cellData?.completed
        ? styles.matrixLevelColCompleted[bucket]
        : styles.matrixLevelCol[bucket];

      const span = spanAt[i][lv];
      if (cellData && span >= 1) {
        cells.push(makeRichLevelCell(ref, styleIdx, cellData, lv, sst));
      } else {
        cells.push(`<c r="${ref}" s="${styleIdx}"/>`);
      }
    }

    // Optional schedule columns
    let metaCol = levelColStart + data.maxDepth + 1;
    if (data.hasAnySchedule) {
      cells.push(
        makePlainStringCell(
          `${colIndexToLetter(metaCol++)}${rNum}`,
          styles.matrixCenter,
          row.startDate || '',
          sst
        )
      );
      cells.push(
        makePlainStringCell(
          `${colIndexToLetter(metaCol++)}${rNum}`,
          styles.matrixCenter,
          row.endDate || '',
          sst
        )
      );
      const wdRef = `${colIndexToLetter(metaCol++)}${rNum}`;
      if (typeof row.workingDays === 'number' && row.workingDays > 0) {
        cells.push(makeNumberCell(wdRef, styles.matrixCenter, row.workingDays));
      } else {
        cells.push(`<c r="${wdRef}" s="${styles.matrixCenter}"/>`);
      }
    }

    // Optional status column
    if (includeStatus) {
      const statusRef = `${colIndexToLetter(metaCol++)}${rNum}`;
      if (row.completed) {
        cells.push(makePlainStringCell(statusRef, styles.statusDone, '완료', sst));
      } else {
        cells.push(`<c r="${statusRef}" s="${styles.matrixCenter}"/>`);
      }
    }

    const rowHeight = Math.min(240, Math.max(22, requiredLinesPerRow[i] * 15.5 + 8));
    rowsXml.push(
      `<row r="${rNum}" ht="${rowHeight.toFixed(1)}" customHeight="1">${cells.join('')}</row>`
    );
  }

  const lastRowNum = Math.max(2, rowCount + 2);
  const dimensionRef = `A1:${lastCol}${lastRowNum}`;
  const mergeXml =
    merges.length > 0
      ? `<mergeCells count="${merges.length}">${merges
          .map((m) => `<mergeCell ref="${m}"/>`)
          .join('')}</mergeCells>`
      : '';

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="${dimensionRef}"/>` +
    `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="22"/>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml.join('')}</sheetData>` +
    mergeXml +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
    `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `</worksheet>`
  );
}

// ---------------------------------------------------------------------------
// Public API: Generate Complete Native .xlsx Workbook Bytes (Single Sheet)
// ---------------------------------------------------------------------------

export function exportMindmapToExcelWorkbook(
  root: MindmapNode,
  options?: {
    documentTitle?: string;
    exportedAt?: string;
  }
): Uint8Array<ArrayBuffer> {
  const data = buildExcelMindmapData(root, options);
  const styles = buildStylesRegistry();
  const sst = new SharedStringsBuilder();

  const sheet1Xml = buildMatrixWorksheetXml(data, styles, sst);
  const sharedStringsXml = sst.toXml();

  const isoNow = options?.exportedAt || new Date().toISOString();
  const timestamp = Number.isNaN(Date.parse(isoNow)) ? new Date() : new Date(isoNow);
  const safeTitle = sanitizeXmlText(data.title);

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
    `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    `<sheet name="레벨별 전개표" sheetId="1" r:id="rId1"/>` +
    `</sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`;

  const coreXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${safeTitle}</dc:title>` +
    `<dc:creator>YPmind</dc:creator>` +
    `<cp:lastModifiedBy>YPmind</cp:lastModifiedBy>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:modified>` +
    `</cp:coreProperties>`;

  const appXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">` +
    `<Application>YPmind</Application>` +
    `<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant></vt:vector></HeadingPairs>` +
    `<TitlesOfParts><vt:vector size="1" baseType="lpstr"><vt:lpstr>레벨별 전개표</vt:lpstr></vt:vector></TitlesOfParts>` +
    `</Properties>`;

  return buildZipStore(
    [
      { name: '[Content_Types].xml', content: contentTypesXml },
      { name: '_rels/.rels', content: rootRelsXml },
      { name: 'docProps/core.xml', content: coreXml },
      { name: 'docProps/app.xml', content: appXml },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
      { name: 'xl/styles.xml', content: styles.xml },
      { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
      { name: 'xl/worksheets/sheet1.xml', content: sheet1Xml },
    ],
    timestamp
  );
}
