/**
 * YPmind - Native Excel (.xlsx) Importer
 *
 * Pure TypeScript, zero-dependency OOXML (.xlsx) reader that parses Level-structured
 * Excel workbooks (both YPmind-exported `.xlsx` files — including after editing/re-saving
 * in Microsoft Excel — and external user-created Level spreadsheets) into a `MindmapNode`
 * tree and Markdown document.
 *
 * Key capabilities:
 *  - Central-Directory ZIP reader supporting both STORE (0) and DEFLATE-RAW (8) via native DecompressionStream
 *  - Pure-TS XML parser working identically in Browser, Electron, and Node.js
 *  - Preserves inline Bold (`**...**`) and Strikethrough (`~~...~~`) from both SharedStrings Rich Text (`<r><rPr>`)
 *    and cell-level `styles.xml` fonts (`Ctrl+B` in Excel)
 *  - Restores per-Level node `메모 / 세부설명` embedded inside each Level cell (via Rich Text memo font-size boundary,
 *    multi-line `Alt+Enter` lines, optional `[메모]` marker, Excel cell comments, or external `메모` column)
 *  - Handles vertical merged cells (`<mergeCells>`), blank-below-parent outline rows, repeated parent labels,
 *    schedules (`시작일` / Excel serial dates + `Working Day`), and completion status (`완료`)
 */

import type { MindmapNode } from './mindmapParser.ts';
import {
  BRANCH_COLORS,
  countNodes,
  exportMindmapToMarkdown,
  fixNodeLevels,
  generateId,
  recomputeScheduleHierarchy,
} from './mindmapParser.ts';

export interface ParsedExcelMindmapResult {
  root: MindmapNode;
  markdown: string;
  documentTitle: string;
  stats: {
    total: number;
    maxDepth: number;
  };
  sheetNames: string[];
  activeSheetIndex: number;
  activeSheetName: string;
  detectedLevelHeaders: string[];
  memoCount: number;
  invertedCount: number;
  scheduleCount: number;
  rowCount: number;
}

// ---------------------------------------------------------------------------
// 1. Minimal Pure-TS Central-Directory ZIP Reader (STORE + DEFLATE-RAW)
// ---------------------------------------------------------------------------

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('이 환경에서는 DEFLATE 압축 해제(DecompressionStream)를 지원하지 않습니다.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const safeBytes = new Uint8Array(compressed.byteLength);
  safeBytes.set(compressed);
  const writePromise = writer.write(safeBytes).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLength += value.byteLength;
  }
  await writePromise;

  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function readZipEntries(bytes: Uint8Array): Promise<Map<string, string>> {
  if (bytes.byteLength < 22) {
    throw new Error('유효한 .xlsx(ZIP) 파일이 아닙니다.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of file
  const minEocdPos = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minEocdPos; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('유효한 .xlsx(ZIP) 파일 구조를 찾을 수 없습니다.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  const entries = new Map<string, string>();
  let cdPos = centralDirOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cdPos + 46 > bytes.byteLength || view.getUint32(cdPos, true) !== 0x02014b50) {
      break;
    }
    const compressionMethod = view.getUint16(cdPos + 10, true);
    const compressedSize = view.getUint32(cdPos + 20, true);
    const nameLen = view.getUint16(cdPos + 28, true);
    const extraLen = view.getUint16(cdPos + 30, true);
    const commentLen = view.getUint16(cdPos + 32, true);
    const localHeaderOffset = view.getUint32(cdPos + 42, true);

    const nameBytes = bytes.subarray(cdPos + 46, cdPos + 46 + nameLen);
    const entryName = decoder.decode(nameBytes).replace(/\\/g, '/').replace(/^\/+/, '');
    cdPos += 46 + nameLen + extraLen + commentLen;

    // Only decode XML / rels text entries needed for OOXML parsing
    if (
      !entryName.endsWith('.xml') &&
      !entryName.endsWith('.rels')
    ) {
      continue;
    }

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      continue;
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let fileBytes: Uint8Array;
    if (compressionMethod === 0) {
      fileBytes = rawSlice;
    } else if (compressionMethod === 8) {
      fileBytes = await inflateRawBytes(rawSlice);
    } else {
      throw new Error(`지원하지 않는 ZIP 압축 방식(${compressionMethod})입니다.`);
    }

    entries.set(entryName, decoder.decode(fileBytes));
  }

  return entries;
}

// ---------------------------------------------------------------------------
// 2. Minimal Pure-TS XML Parser (Namespace-agnostic, Whitespace-preserving)
// ---------------------------------------------------------------------------

interface XmlNode {
  tag: string; // local name without namespace prefix
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeXmlEntities(str: string): string {
  if (!str.includes('&')) return str;
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, ent: string) => {
    if (ent === 'amp') return '&';
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      const code = parseInt(ent.slice(2), 16);
      return Number.isNaN(code) ? '' : String.fromCodePoint(code);
    }
    if (ent.startsWith('#')) {
      const code = parseInt(ent.slice(1), 10);
      return Number.isNaN(code) ? '' : String.fromCodePoint(code);
    }
    return '';
  });
}

function stripNamespace(name: string): string {
  const colonIdx = name.indexOf(':');
  return colonIdx >= 0 ? name.slice(colonIdx + 1) : name;
}

function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      const tail = xml.slice(i);
      if (tail) stack[stack.length - 1].text += decodeXmlEntities(tail);
      break;
    }

    if (lt > i) {
      const textChunk = xml.slice(i, lt);
      stack[stack.length - 1].text += decodeXmlEntities(textChunk);
    }

    // Comment <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      const cdata = end === -1 ? xml.slice(lt + 9) : xml.slice(lt + 9, end);
      stack[stack.length - 1].text += cdata;
      i = end === -1 ? len : end + 3;
      continue;
    }

    // Processing instruction <?...?> or DOCTYPE <!...>
    if (xml[lt + 1] === '?' || xml[lt + 1] === '!') {
      const end = xml.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Closing tag </name>
    if (xml[lt + 1] === '/') {
      const end = xml.indexOf('>', lt + 2);
      if (stack.length > 1) {
        stack.pop();
      }
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Opening or self-closing tag <name attr="val" ...>
    let pos = lt + 1;
    while (pos < len && !/[\s/>]/.test(xml[pos])) pos++;
    const rawTag = xml.slice(lt + 1, pos);
    const tag = stripNamespace(rawTag);
    const attrs: Record<string, string> = {};
    let selfClosing = false;

    while (pos < len) {
      while (pos < len && /\s/.test(xml[pos])) pos++;
      if (pos >= len) break;
      if (xml[pos] === '/' && xml[pos + 1] === '>') {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (xml[pos] === '>') {
        pos += 1;
        break;
      }

      const attrStart = pos;
      while (pos < len && !/[\s=/>]/.test(xml[pos])) pos++;
      const attrName = stripNamespace(xml.slice(attrStart, pos));

      while (pos < len && /\s/.test(xml[pos])) pos++;
      let attrVal = '';
      if (xml[pos] === '=') {
        pos++;
        while (pos < len && /\s/.test(xml[pos])) pos++;
        const quote = xml[pos];
        if (quote === '"' || quote === "'") {
          pos++;
          const valStart = pos;
          const valEnd = xml.indexOf(quote, pos);
          if (valEnd === -1) {
            attrVal = decodeXmlEntities(xml.slice(valStart));
            pos = len;
          } else {
            attrVal = decodeXmlEntities(xml.slice(valStart, valEnd));
            pos = valEnd + 1;
          }
        } else {
          const valStart = pos;
          while (pos < len && !/[\s/>]/.test(xml[pos])) pos++;
          attrVal = decodeXmlEntities(xml.slice(valStart, pos));
        }
      }
      if (attrName) {
        attrs[attrName] = attrVal;
      }
    }

    const node: XmlNode = { tag, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    i = pos;
  }

  return root.children[0] ?? root;
}

function findChild(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  return node?.children.find((c) => c.tag === tag);
}

function findChildren(node: XmlNode | undefined, tag: string): XmlNode[] {
  return node?.children.filter((c) => c.tag === tag) ?? [];
}

// ---------------------------------------------------------------------------
// 3. Coordinate, Date, Style, and Rich-Text Helpers
// ---------------------------------------------------------------------------

function letterToColIndex(letters: string): number {
  let result = 0;
  for (let i = 0; i < letters.length; i++) {
    result = result * 26 + (letters.charCodeAt(i) - 64);
  }
  return result - 1;
}

function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  return {
    col: letterToColIndex(m[1]),
    row: parseInt(m[2], 10),
  };
}

function parseRangeRef(
  ref: string
): { r1: number; c1: number; r2: number; c2: number } | null {
  const parts = ref.split(':');
  if (parts.length !== 2) return null;
  const start = parseCellRef(parts[0]);
  const end = parseCellRef(parts[1]);
  if (!start || !end) return null;
  return {
    r1: Math.min(start.row, end.row),
    c1: Math.min(start.col, end.col),
    r2: Math.max(start.row, end.row),
    c2: Math.max(start.col, end.col),
  };
}

function resolveOoxmlPath(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/');
  if (cleanTarget.startsWith('/')) {
    return cleanTarget.replace(/^\/+/, '');
  }
  const parts = [...baseDir.split('/').filter(Boolean), ...cleanTarget.split('/')];
  const resolved: string[] = [];
  for (const p of parts) {
    if (p === '.' || p === '') continue;
    if (p === '..') {
      resolved.pop();
    } else {
      resolved.push(p);
    }
  }
  return resolved.join('/');
}

interface ImportedRichRun {
  text: string;
  bold: boolean;
  strike: boolean;
  size?: number;
}

interface ParsedCellFontStyle {
  bold: boolean;
  strike: boolean;
  size?: number;
  isDateFormat: boolean;
  isInverted: boolean;
}

function isXmlBoolTrue(el: XmlNode | undefined): boolean {
  if (!el) return false;
  const val = el.attrs.val;
  if (val === undefined) return true; // <b/> means true
  return val !== '0' && val.toLowerCase() !== 'false';
}

function isDarkHexColor(rawHex: string | undefined): boolean {
  if (!rawHex) return false;
  const clean = rawHex.trim().replace(/^#/, '');
  const hex = clean.length === 8 ? clean.slice(2) : clean.length === 6 ? clean : '';
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.28;
}

function isInvertedSolidFill(fillEl: XmlNode): boolean {
  const patternFill = findChild(fillEl, 'patternFill');
  if (!patternFill) return false;
  const patternType = (patternFill.attrs.patternType || '').toLowerCase();
  if (patternType !== 'solid') return false;

  const fg = findChild(patternFill, 'fgColor');
  if (!fg) return false;

  if (fg.attrs.rgb) {
    return isDarkHexColor(fg.attrs.rgb);
  }
  // Excel Office standard theme: theme="1" is Dark 1 (Black), theme="3" is Dark 2 (Dark Slate)
  if (fg.attrs.theme !== undefined) {
    const themeIdx = parseInt(fg.attrs.theme, 10);
    const tint = fg.attrs.tint !== undefined ? parseFloat(fg.attrs.tint) : 0;
    if ((themeIdx === 1 || themeIdx === 3) && (Number.isNaN(tint) || tint < 0.35)) {
      return true;
    }
  }
  // Legacy indexed black palette entries (0 or 8)
  if (fg.attrs.indexed === '0' || fg.attrs.indexed === '8') {
    return true;
  }
  return false;
}

function parseStylesXml(xml: string | undefined): ParsedCellFontStyle[] {
  if (!xml) return [];
  const doc = parseXml(xml);

  // Custom date number formats
  const customDateFmtIds = new Set<number>();
  const numFmtsNode = findChild(doc, 'numFmts');
  for (const nf of findChildren(numFmtsNode, 'numFmt')) {
    const id = parseInt(nf.attrs.numFmtId || '', 10);
    const code = (nf.attrs.formatCode || '').toLowerCase();
    if (!Number.isNaN(id) && /[ymd]/.test(code) && !/\[h\]/.test(code)) {
      customDateFmtIds.add(id);
    }
  }

  const fonts: { bold: boolean; strike: boolean; size?: number }[] = [];
  const fontsNode = findChild(doc, 'fonts');
  for (const f of findChildren(fontsNode, 'font')) {
    const bold = isXmlBoolTrue(findChild(f, 'b'));
    const strike = isXmlBoolTrue(findChild(f, 'strike'));
    const szNode = findChild(f, 'sz');
    const size = szNode?.attrs.val ? parseFloat(szNode.attrs.val) : undefined;
    fonts.push({ bold, strike, size: Number.isNaN(size ?? NaN) ? undefined : size });
  }

  const invertedFills: boolean[] = [];
  const fillsNode = findChild(doc, 'fills');
  for (const fillEl of findChildren(fillsNode, 'fill')) {
    invertedFills.push(isInvertedSolidFill(fillEl));
  }

  const xfs: ParsedCellFontStyle[] = [];
  const cellXfsNode = findChild(doc, 'cellXfs');
  for (const xf of findChildren(cellXfsNode, 'xf')) {
    const fontId = parseInt(xf.attrs.fontId || '0', 10);
    const fillId = parseInt(xf.attrs.fillId || '0', 10);
    const numFmtId = parseInt(xf.attrs.numFmtId || '0', 10);
    const font = fonts[fontId] ?? { bold: false, strike: false };
    const isBuiltInDate =
      (numFmtId >= 14 && numFmtId <= 22) ||
      (numFmtId >= 27 && numFmtId <= 36) ||
      (numFmtId >= 45 && numFmtId <= 47) ||
      (numFmtId >= 50 && numFmtId <= 58);
    xfs.push({
      bold: font.bold,
      strike: font.strike,
      size: font.size,
      isDateFormat: isBuiltInDate || customDateFmtIds.has(numFmtId),
      isInverted: Boolean(invertedFills[fillId]),
    });
  }

  return xfs;
}

interface SharedStringEntry {
  plainText: string;
  runs: ImportedRichRun[] | null;
}

function parseRichElementRuns(parent: XmlNode): SharedStringEntry {
  const rNodes = findChildren(parent, 'r');
  if (rNodes.length > 0) {
    const runs: ImportedRichRun[] = [];
    for (const r of rNodes) {
      const rPr = findChild(r, 'rPr');
      const tNode = findChild(r, 't');
      const text = (tNode?.text ?? '').replace(/\r\n?/g, '\n');
      if (!text) continue;
      const bold = isXmlBoolTrue(findChild(rPr, 'b'));
      const strike = isXmlBoolTrue(findChild(rPr, 'strike'));
      const szNode = findChild(rPr, 'sz');
      const parsedSize = szNode?.attrs.val ? parseFloat(szNode.attrs.val) : undefined;
      runs.push({
        text,
        bold,
        strike,
        size: parsedSize !== undefined && !Number.isNaN(parsedSize) ? parsedSize : undefined,
      });
    }
    return {
      plainText: runs.map((r) => r.text).join(''),
      runs,
    };
  }

  // Plain <t> element (or concatenated <t> children)
  const tNodes = findChildren(parent, 't');
  const plainText = tNodes.map((t) => t.text).join('').replace(/\r\n?/g, '\n');
  return { plainText, runs: null };
}

function parseSharedStringsXml(xml: string | undefined): SharedStringEntry[] {
  if (!xml) return [];
  const doc = parseXml(xml);
  return findChildren(doc, 'si').map(parseRichElementRuns);
}

function parseCommentsXml(xml: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!xml) return map;
  const doc = parseXml(xml);
  const commentList = findChild(doc, 'commentList');
  for (const comment of findChildren(commentList, 'comment')) {
    const ref = (comment.attrs.ref || '').toUpperCase();
    const textEl = findChild(comment, 'text');
    if (!ref || !textEl) continue;
    const entry = parseRichElementRuns(textEl);
    const cleaned = entry.plainText.trim();
    if (cleaned) {
      map.set(ref, cleaned);
    }
  }
  return map;
}

/**
 * Serialize a list of rich runs for a single line into clean Markdown (`**bold**`, `~~strike~~`),
 * keeping leading/trailing whitespace outside markers so Markdown parses cleanly.
 */
function formatSingleLineRunsToMarkdown(
  runs: ImportedRichRun[],
  unwrapUniformBold: boolean = false
): string {
  // Merge adjacent runs with identical (bold, strike)
  const merged: { text: string; bold: boolean; strike: boolean }[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.bold === r.bold && prev.strike === r.strike) {
      prev.text += r.text;
    } else {
      merged.push({ text: r.text, bold: r.bold, strike: r.strike });
    }
  }

  if (merged.length === 0) return '';

  // For Root (Level 0) main text, unwrap uniform bold so `# 제목` stays clean
  if (unwrapUniformBold && merged.length === 1 && merged[0].bold && !merged[0].strike) {
    return merged[0].text.trim();
  }

  const out = merged
    .map((seg) => {
      if (!seg.bold && !seg.strike) return seg.text;
      const m = seg.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (!m || !m[2]) return seg.text;
      let core = m[2];
      if (seg.strike) core = `~~${core}~~`;
      if (seg.bold) core = `**${core}**`;
      return `${m[1]}${core}${m[3]}`;
    })
    .join('');

  return out.trim();
}

/**
 * Convert rich runs (possibly spanning multiple lines via `\n`) into clean per-line Markdown.
 */
function runsToMarkdownLines(
  runs: ImportedRichRun[],
  unwrapUniformBold: boolean = false
): string[] {
  const lines: ImportedRichRun[][] = [[]];
  for (const run of runs) {
    const parts = run.text.split('\n');
    for (let p = 0; p < parts.length; p++) {
      if (p > 0) lines.push([]);
      if (parts[p]) {
        lines[lines.length - 1].push({
          ...run,
          text: parts[p],
        });
      }
    }
  }

  return lines
    .map((lineRuns) => formatSingleLineRunsToMarkdown(lineRuns, unwrapUniformBold))
    .filter((line) => line.length > 0);
}

/**
 * Split a Level cell's runs into `{ textMarkdown, noteMarkdown }` so that:
 *  1. YPmind-exported cells (main runs sz >= 9.5, memo runs sz <= 9 after `\n`) split with 100% accuracy.
 *  2. Excel-edited / external multi-line cells (`Alt+Enter`) treat line 1 as node title and lines 2+ as memo.
 *  3. Optional `[메모]` / `[메모/세부설명]` markers or Excel cell comments are seamlessly restored to `note`.
 */
function splitCellIntoNodeTextAndMemo(
  runs: ImportedRichRun[],
  isRootLevel: boolean,
  excelComment?: string
): { text: string; note?: string } {
  const nonEmptyRuns = runs.filter((r) => r.text.length > 0);
  if (nonEmptyRuns.length === 0) {
    return { text: '', note: excelComment?.trim() || undefined };
  }

  // Rule A: Detect YPmind Rich-Text memo boundary (smaller font size <= 9 starting after a newline)
  const firstSizedRun = nonEmptyRuns.find((r) => r.size !== undefined);
  const mainSize = firstSizedRun?.size;
  let memoSplitRunIdx = -1;

  if (mainSize !== undefined && mainSize >= 9.5) {
    for (let i = 1; i < nonEmptyRuns.length; i++) {
      const cur = nonEmptyRuns[i];
      if (cur.size !== undefined && cur.size <= 9 && cur.size < mainSize) {
        const prevEndsWithNl = nonEmptyRuns[i - 1].text.endsWith('\n');
        const curStartsWithNl = cur.text.startsWith('\n');
        if (prevEndsWithNl || curStartsWithNl) {
          memoSplitRunIdx = i;
          break;
        }
      }
    }
  }

  let mainText = '';
  let memoLines: string[] = [];

  if (memoSplitRunIdx !== -1) {
    const mainPart = nonEmptyRuns.slice(0, memoSplitRunIdx).map((r) => ({ ...r }));
    const memoPart = nonEmptyRuns.slice(memoSplitRunIdx).map((r) => ({ ...r }));
    // Remove boundary newline cleanly
    if (memoPart[0].text.startsWith('\n')) {
      memoPart[0].text = memoPart[0].text.slice(1);
    } else if (mainPart[mainPart.length - 1].text.endsWith('\n')) {
      mainPart[mainPart.length - 1].text = mainPart[mainPart.length - 1].text.slice(0, -1);
    }

    mainText = runsToMarkdownLines(mainPart, isRootLevel).join(' ').trim();
    memoLines = runsToMarkdownLines(memoPart, false);
  } else {
    // Rule B: General multi-line split (Line 1 = node text, Lines 2+ = node memo)
    const allLines = runsToMarkdownLines(nonEmptyRuns, false);
    if (allLines.length === 0) {
      return { text: '', note: excelComment?.trim() || undefined };
    }

    // Re-evaluate first line with root bold unwrapping if applicable
    const firstLineRuns: ImportedRichRun[] = [];
    for (const run of nonEmptyRuns) {
      const nlIdx = run.text.indexOf('\n');
      if (nlIdx === -1) {
        firstLineRuns.push(run);
      } else {
        if (nlIdx > 0) {
          firstLineRuns.push({ ...run, text: run.text.slice(0, nlIdx) });
        }
        break;
      }
    }
    mainText = formatSingleLineRunsToMarkdown(firstLineRuns, isRootLevel) || allLines[0];
    memoLines = allLines.slice(1);
  }

  // Clean optional standalone `[메모]` header label if user typed one in Excel
  if (memoLines.length > 0) {
    const firstMemo = memoLines[0].trim();
    if (/^\[(?:메모|세부설명|메모\s*\/\s*세부설명|memo|note)\]$/i.test(firstMemo)) {
      memoLines = memoLines.slice(1);
    } else if (/^\[(?:메모|memo|note)\]\s+/i.test(firstMemo)) {
      memoLines[0] = firstMemo.replace(/^\[(?:메모|memo|note)\]\s+/i, '');
    }
  }

  if (excelComment && excelComment.trim()) {
    for (const line of excelComment.trim().split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) memoLines.push(trimmed);
    }
  }

  const note = memoLines.length > 0 ? memoLines.join('\n') : undefined;
  return { text: mainText, note };
}

/**
 * Parse ISO date string (`YYYY-MM-DD`, `YYYY.MM.DD`, `YYYY/MM/DD`) or Excel serial date number
 */
function parseExcelDateValue(raw: string, isNumeric: boolean): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const isoMatch = trimmed.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (isNumeric) {
    const serial = Number(trimmed);
    if (!Number.isNaN(serial) && serial >= 20000 && serial <= 80000) {
      // Excel epoch: 1899-12-30 (accounting for Excel's 1900 leap-year bug)
      const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000;
      const dt = new Date(ms);
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  return undefined;
}

// ---------------------------------------------------------------------------
// 4. Worksheet Cell Grid & Header Detection
// ---------------------------------------------------------------------------

interface ExtractedCell {
  row: number;
  col: number;
  plainText: string;
  runs: ImportedRichRun[];
  isNumeric: boolean;
  isDateFormat: boolean;
  isInverted: boolean;
  mergeAnchorKey?: string;
  comment?: string;
}

interface ParsedWorksheetGrid {
  maxRow: number;
  maxCol: number;
  cells: Map<string, ExtractedCell>; // key: `${row}:${col}`
  row1TitleCandidate?: string;
}

function parseWorksheetGrid(
  sheetXml: string,
  sharedStrings: SharedStringEntry[],
  cellStyles: ParsedCellFontStyle[],
  commentsMap: Map<string, string>
): ParsedWorksheetGrid {
  const doc = parseXml(sheetXml);
  const cells = new Map<string, ExtractedCell>();
  let maxRow = 0;
  let maxCol = 0;

  const sheetData = findChild(doc, 'sheetData');
  for (const rowEl of findChildren(sheetData, 'row')) {
    const rowNumFromAttr = parseInt(rowEl.attrs.r || '0', 10);
    for (const cEl of findChildren(rowEl, 'c')) {
      const refStr = (cEl.attrs.r || '').toUpperCase();
      const coord = parseCellRef(refStr);
      if (!coord) continue;
      const row = coord.row || rowNumFromAttr;
      const col = coord.col;
      if (row > maxRow) maxRow = row;
      if (col > maxCol) maxCol = col;

      const cellType = cEl.attrs.t || '';
      const styleIdx = parseInt(cEl.attrs.s || '0', 10);
      const style = cellStyles[styleIdx] ?? {
        bold: false,
        strike: false,
        isDateFormat: false,
        isInverted: false,
      };

      let plainText = '';
      let runs: ImportedRichRun[] = [];
      let isNumeric = false;

      if (cellType === 's') {
        const vNode = findChild(cEl, 'v');
        const sstIdx = parseInt(vNode?.text || '-1', 10);
        const entry = sharedStrings[sstIdx];
        if (entry) {
          plainText = entry.plainText;
          if (entry.runs && entry.runs.length > 0) {
            runs = entry.runs.map((r) => ({ ...r }));
          } else if (plainText) {
            runs = [
              {
                text: plainText,
                bold: style.bold,
                strike: style.strike,
                size: style.size,
              },
            ];
          }
        }
      } else if (cellType === 'inlineStr') {
        const isNode = findChild(cEl, 'is');
        if (isNode) {
          const entry = parseRichElementRuns(isNode);
          plainText = entry.plainText;
          if (entry.runs && entry.runs.length > 0) {
            runs = entry.runs.map((r) => ({ ...r }));
          } else if (plainText) {
            runs = [
              {
                text: plainText,
                bold: style.bold,
                strike: style.strike,
                size: style.size,
              },
            ];
          }
        }
      } else if (cellType === 'str') {
        const vNode = findChild(cEl, 'v');
        plainText = (vNode?.text || '').replace(/\r\n?/g, '\n');
        if (plainText) {
          runs = [
            {
              text: plainText,
              bold: style.bold,
              strike: style.strike,
              size: style.size,
            },
          ];
        }
      } else if (cellType === 'b') {
        const vNode = findChild(cEl, 'v');
        plainText = vNode?.text === '1' ? 'TRUE' : 'FALSE';
        runs = [{ text: plainText, bold: style.bold, strike: style.strike, size: style.size }];
      } else {
        const vNode = findChild(cEl, 'v');
        if (vNode && vNode.text.trim() !== '') {
          isNumeric = true;
          plainText = vNode.text.trim();
          runs = [{ text: plainText, bold: style.bold, strike: style.strike, size: style.size }];
        }
      }

      const comment = commentsMap.get(refStr);
      if (plainText || comment) {
        cells.set(`${row}:${col}`, {
          row,
          col,
          plainText,
          runs,
          isNumeric,
          isDateFormat: style.isDateFormat,
          isInverted: style.isInverted,
          comment,
        });
      }
    }
  }

  // Expand merged cells so every covered coordinate inherits its anchor's content & mergeAnchorKey
  const mergeCellsNode = findChild(doc, 'mergeCells');
  for (const mc of findChildren(mergeCellsNode, 'mergeCell')) {
    const range = parseRangeRef(mc.attrs.ref || '');
    if (!range) continue;
    const anchorKey = `${range.r1}:${range.c1}`;
    const anchorCell = cells.get(anchorKey);
    if (!anchorCell) continue;

    anchorCell.mergeAnchorKey = anchorKey;
    if (range.r2 > maxRow) maxRow = range.r2;
    if (range.c2 > maxCol) maxCol = range.c2;

    for (let r = range.r1; r <= range.r2; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        if (r === range.r1 && c === range.c1) continue;
        cells.set(`${r}:${c}`, {
          ...anchorCell,
          row: r,
          col: c,
          mergeAnchorKey: anchorKey,
        });
      }
    }
  }

  const row1Cell = cells.get('1:0');
  const row1TitleCandidate = row1Cell?.plainText.trim() || undefined;

  return { maxRow, maxCol, cells, row1TitleCandidate };
}

interface DetectedSheetLayout {
  headerRow: number;
  levelCols: { col: number; header: string; explicitLevelNum?: number }[];
  hasExplicitLevel0: boolean;
  startDateCol?: number;
  workingDaysCol?: number;
  statusCol?: number;
  externalMemoCol?: number;
}

const META_COL_PATTERNS = {
  no: /^(?:no\.?|#|번호|순번|연번|id|idx)$/i,
  wbs: /^(?:wbs|코드|code)$/i,
  levelBadge: /^(?:level|lv|레벨|깊이|depth)$/i,
  startDate: /^(?:시작일|시작날짜|시작|start\s*date|startdate|start)$/i,
  endDate: /^(?:종료일|완료일|마감일|종료|end\s*date|enddate|end)$/i,
  workingDays: /^(?:작업일(?:\(wd\))?|wd|working\s*days?|workingdays?|소요일|기간\(일\)|일수)$/i,
  status: /^(?:상태|완료|완료\s*여부|진행\s*상태|status|done|completed)$/i,
  memo: /^(?:메모|메모\s*\/\s*세부설명|세부\s*설명|설명|비고|참고|note|notes|memo|remarks?|description)$/i,
};

function parseExplicitLevelNumber(header: string): number | undefined {
  const h = header.trim();
  const m1 = h.match(/^(?:level|lv\.?|l|레벨)\s*(\d+)(?:\b|[\s(\-:]|$)/i);
  if (m1) return parseInt(m1[1], 10);
  const m2 = h.match(/^(\d+)\s*단계/);
  if (m2) return parseInt(m2[1], 10);
  const m3 = h.match(/^단계\s*(\d+)/);
  if (m3) return parseInt(m3[1], 10);
  return undefined;
}

function isHierarchyFallbackHeader(header: string): boolean {
  return /(?:루트|root|주제|대분류|중분류|소분류|세분류|세부\s*항목|항목|분류|카테고리|category|subcategory|topic|section|item|title|제목|구분)/i.test(
    header.trim()
  );
}

function detectSheetLayout(grid: ParsedWorksheetGrid): DetectedSheetLayout | null {
  const scanLimit = Math.min(grid.maxRow, 15);

  const inspectRow = (rowNum: number) => {
    const explicitLevelCols: { col: number; header: string; explicitLevelNum: number }[] = [];
    const fallbackLevelCols: { col: number; header: string }[] = [];
    const genericCols: { col: number; header: string }[] = [];
    let startDateCol: number | undefined;
    let workingDaysCol: number | undefined;
    let statusCol: number | undefined;
    let externalMemoCol: number | undefined;
    const seenAnchors = new Set<string>();

    for (let c = 0; c <= grid.maxCol; c++) {
      const cell = grid.cells.get(`${rowNum}:${c}`);
      if (!cell || !cell.plainText.trim()) continue;
      if (cell.mergeAnchorKey) {
        if (seenAnchors.has(cell.mergeAnchorKey)) continue;
        seenAnchors.add(cell.mergeAnchorKey);
      }
      const header = cell.plainText.trim();

      if (META_COL_PATTERNS.no.test(header) || META_COL_PATTERNS.wbs.test(header) || META_COL_PATTERNS.levelBadge.test(header)) {
        continue;
      }
      if (META_COL_PATTERNS.startDate.test(header)) {
        startDateCol = c;
        continue;
      }
      if (META_COL_PATTERNS.endDate.test(header)) {
        continue;
      }
      if (META_COL_PATTERNS.workingDays.test(header)) {
        workingDaysCol = c;
        continue;
      }
      if (META_COL_PATTERNS.status.test(header)) {
        statusCol = c;
        continue;
      }
      if (META_COL_PATTERNS.memo.test(header)) {
        externalMemoCol = c;
        continue;
      }

      const lvNum = parseExplicitLevelNumber(header);
      if (lvNum !== undefined) {
        explicitLevelCols.push({ col: c, header, explicitLevelNum: lvNum });
      } else if (isHierarchyFallbackHeader(header)) {
        fallbackLevelCols.push({ col: c, header });
      }
      genericCols.push({ col: c, header });
    }

    return {
      rowNum,
      explicitLevelCols,
      fallbackLevelCols,
      genericCols,
      startDateCol,
      workingDaysCol,
      statusCol,
      externalMemoCol,
    };
  };

  // Pass 1: Look for explicit `Level 0`, `Level 1`, `Level 2`, ... headers (preferred!)
  for (let r = 1; r <= scanLimit; r++) {
    const info = inspectRow(r);
    if (info.explicitLevelCols.length >= 1) {
      const hasExplicitLevel0 = info.explicitLevelCols[0].explicitLevelNum === 0;
      return {
        headerRow: r,
        levelCols: info.explicitLevelCols,
        hasExplicitLevel0,
        startDateCol: info.startDateCol,
        workingDaysCol: info.workingDaysCol,
        statusCol: info.statusCol,
        externalMemoCol: info.externalMemoCol,
      };
    }
  }

  // Pass 2: Look for Korean/English hierarchy headers (`대분류`, `중분류`, `소분류`, ...)
  for (let r = 1; r <= scanLimit; r++) {
    const info = inspectRow(r);
    if (info.fallbackLevelCols.length >= 2) {
      const firstHeader = info.fallbackLevelCols[0].header;
      const hasExplicitLevel0 = /(?:루트|root|대주제|제목)/i.test(firstHeader);
      return {
        headerRow: r,
        levelCols: info.fallbackLevelCols,
        hasExplicitLevel0,
        startDateCol: info.startDateCol,
        workingDaysCol: info.workingDaysCol,
        statusCol: info.statusCol,
        externalMemoCol: info.externalMemoCol,
      };
    }
  }

  // Pass 3: Any header row with >= 2 non-metadata columns
  for (let r = 1; r <= scanLimit; r++) {
    const info = inspectRow(r);
    if (info.genericCols.length >= 2) {
      return {
        headerRow: r,
        levelCols: info.genericCols,
        hasExplicitLevel0: false,
        startDateCol: info.startDateCol,
        workingDaysCol: info.workingDaysCol,
        statusCol: info.statusCol,
        externalMemoCol: info.externalMemoCol,
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// 5. Reconstruct MindmapNode Tree from Detected Level Columns
// ---------------------------------------------------------------------------

function buildMindmapTreeFromGrid(
  grid: ParsedWorksheetGrid,
  layout: DetectedSheetLayout,
  fallbackTitle: string
): {
  root: MindmapNode;
  documentTitle: string;
  memoCount: number;
  invertedCount: number;
  scheduleCount: number;
  rowCount: number;
} {
  const numLevels = layout.levelCols.length;
  const dataRows: {
    excelRow: number;
    cells: (ExtractedCell | null)[];
    startDate?: string;
    workingDays?: number;
    statusCompleted: boolean;
    externalMemo?: string;
  }[] = [];

  for (let r = layout.headerRow + 1; r <= grid.maxRow; r++) {
    const rowCells = layout.levelCols.map((lc) => {
      const cell = grid.cells.get(`${r}:${lc.col}`);
      return cell && cell.plainText.trim() ? cell : null;
    });
    if (rowCells.every((c) => c === null)) {
      continue; // Skip blank rows
    }

    let startDate: string | undefined;
    if (layout.startDateCol !== undefined) {
      const sdCell = grid.cells.get(`${r}:${layout.startDateCol}`);
      if (sdCell && sdCell.plainText.trim()) {
        startDate = parseExcelDateValue(
          sdCell.plainText,
          sdCell.isNumeric || sdCell.isDateFormat
        );
      }
    }

    let workingDays: number | undefined;
    if (layout.workingDaysCol !== undefined) {
      const wdCell = grid.cells.get(`${r}:${layout.workingDaysCol}`);
      if (wdCell && wdCell.plainText.trim()) {
        const parsed = parseFloat(wdCell.plainText.replace(/[^\d.]/g, ''));
        if (!Number.isNaN(parsed) && parsed > 0) {
          workingDays = Math.round(parsed);
        }
      }
    }

    let statusCompleted = false;
    if (layout.statusCol !== undefined) {
      const stCell = grid.cells.get(`${r}:${layout.statusCol}`);
      if (stCell) {
        const st = stCell.plainText.trim().toLowerCase();
        statusCompleted =
          st === '완료' || st === 'done' || st === 'completed' || st === 'true' || st === 'o' || st === '✓';
      }
    }

    let externalMemo: string | undefined;
    if (layout.externalMemoCol !== undefined) {
      const mCell = grid.cells.get(`${r}:${layout.externalMemoCol}`);
      if (mCell && mCell.plainText.trim()) {
        const lines = runsToMarkdownLines(mCell.runs, false);
        externalMemo = lines.length > 0 ? lines.join('\n') : mCell.plainText.trim();
      }
    }

    dataRows.push({
      excelRow: r,
      cells: rowCells,
      startDate,
      workingDays,
      statusCompleted,
      externalMemo,
    });
  }

  if (dataRows.length === 0) {
    throw new Error('선택한 엑셀 시트에서 불러올 Level 노드 데이터를 찾지 못했습니다.');
  }

  // Forward-fill unmerged blank upper-level cells (for outline-style user-authored spreadsheets)
  const resolvedRows = dataRows.map((dr) => ({ ...dr, cells: [...dr.cells] }));
  let prevResolved: (ExtractedCell | null)[] = Array(numLevels).fill(null);

  for (const row of resolvedRows) {
    let firstNonEmpty = -1;
    for (let lv = 0; lv < numLevels; lv++) {
      if (row.cells[lv]) {
        firstNonEmpty = lv;
        break;
      }
    }
    if (firstNonEmpty > 0) {
      for (let lv = 0; lv < firstNonEmpty; lv++) {
        if (prevResolved[lv]) {
          row.cells[lv] = prevResolved[lv];
        }
      }
    }
    prevResolved = [...row.cells];
  }

  // Determine whether Level 0 column represents a single shared Root node
  let useCol0AsRoot = false;
  if (layout.hasExplicitLevel0) {
    const distinctCol0 = new Set<string>();
    for (const row of resolvedRows) {
      const c0 = row.cells[0];
      if (c0) {
        distinctCol0.add(c0.plainText.trim());
      }
    }
    useCol0AsRoot = distinctCol0.size === 1;
  }

  const rootTitleFallback =
    (layout.headerRow > 1 && grid.row1TitleCandidate) || fallbackTitle || '엑셀 마인드맵';

  const root: MindmapNode = {
    id: generateId(),
    text: rootTitleFallback,
    level: 0,
    children: [],
  };

  if (useCol0AsRoot) {
    const firstCol0 = resolvedRows.find((r) => r.cells[0])?.cells[0];
    if (firstCol0) {
      const parsedRoot = splitCellIntoNodeTextAndMemo(
        firstCol0.runs,
        true,
        firstCol0.comment
      );
      if (parsedRoot.text) {
        root.text = parsedRoot.text;
      }
      if (parsedRoot.note) {
        root.note = parsedRoot.note;
      }
      if (firstCol0.isInverted) {
        root.inverted = true;
      }
    }
  }

  const startColIdx = useCol0AsRoot ? 1 : 0;

  interface ActivePathEntry {
    node: MindmapNode;
    mergeKey?: string;
    contentKey: string;
  }
  const activePath: (ActivePathEntry | null)[] = Array(numLevels).fill(null);
  let scheduleCount = 0;

  for (const row of resolvedRows) {
    let lastNonEmptyLv = -1;
    for (let lv = numLevels - 1; lv >= startColIdx; lv--) {
      if (row.cells[lv]) {
        lastNonEmptyLv = lv;
        break;
      }
    }

    let parentNode: MindmapNode = root;
    let leafNode: MindmapNode = root;

    for (let lv = startColIdx; lv <= lastNonEmptyLv; lv++) {
      const cell = row.cells[lv];
      if (!cell) continue;

      const parsed = splitCellIntoNodeTextAndMemo(cell.runs, false, cell.comment);
      if (!parsed.text) continue;

      const titleKey = parsed.text;
      const existing = activePath[lv];
      const isParentInThisRow = lv < lastNonEmptyLv;

      let shouldReuse = false;
      if (existing) {
        if (cell.mergeAnchorKey && existing.mergeKey === cell.mergeAnchorKey) {
          shouldReuse = true;
        } else if (
          !cell.mergeAnchorKey &&
          isParentInThisRow &&
          existing.contentKey === titleKey
        ) {
          shouldReuse = true;
        }
      }

      if (shouldReuse && existing) {
        if (parsed.note && existing.node.note !== parsed.note) {
          if (!existing.node.note) {
            existing.node.note = parsed.note;
          } else if (!existing.node.note.includes(parsed.note)) {
            existing.node.note = `${existing.node.note}\n${parsed.note}`;
          }
        }
        if (cell.isInverted) {
          existing.node.inverted = true;
        }
        parentNode = existing.node;
        leafNode = existing.node;
      } else {
        // Creating a new node at this level invalidates deeper activePath slots
        for (let d = lv + 1; d < numLevels; d++) {
          activePath[d] = null;
        }

        const newNode: MindmapNode = {
          id: generateId(),
          text: parsed.text,
          level: parentNode.level + 1,
          children: [],
          ...(parsed.note ? { note: parsed.note } : {}),
          ...(cell.isInverted ? { inverted: true } : {}),
        };

        if (parentNode === root) {
          newNode.color = BRANCH_COLORS[root.children.length % BRANCH_COLORS.length];
        } else if (parentNode.color) {
          newNode.color = parentNode.color;
        }

        parentNode.children.push(newNode);
        activePath[lv] = {
          node: newNode,
          mergeKey: cell.mergeAnchorKey,
          contentKey: titleKey,
        };
        parentNode = newNode;
        leafNode = newNode;
      }
    }

    // Apply row-level leaf metadata (external memo column, schedule, completion status)
    if (row.externalMemo) {
      leafNode.note = leafNode.note
        ? `${leafNode.note}\n${row.externalMemo}`
        : row.externalMemo;
    }

    if (row.startDate || (row.workingDays && row.workingDays > 0)) {
      if (row.startDate) leafNode.startDate = row.startDate;
      if (row.workingDays && row.workingDays > 0) leafNode.workingDays = row.workingDays;
      scheduleCount++;
    }

    if (row.statusCompleted && !leafNode.text.includes('~~')) {
      leafNode.text = `~~${leafNode.text}~~`;
    }
  }

  fixNodeLevels(root, 0);
  recomputeScheduleHierarchy(root);

  // Count total nodes that carry user memos or inverted styling
  let memoCount = 0;
  let invertedCount = 0;
  const countMeta = (n: MindmapNode) => {
    if (n.note && n.note.trim()) memoCount++;
    if (n.inverted) invertedCount++;
    n.children.forEach(countMeta);
  };
  countMeta(root);

  const cleanDocTitle = root.text
    .replace(/^[#\s🧠]+/, '')
    .replace(/\*\*/g, '')
    .replace(/~~/g, '')
    .trim();

  return {
    root,
    documentTitle: cleanDocTitle || rootTitleFallback,
    memoCount,
    invertedCount,
    scheduleCount,
    rowCount: resolvedRows.length,
  };
}

// ---------------------------------------------------------------------------
// 6. Public Entrypoint: Parse `.xlsx` Bytes -> Mindmap Tree & Markdown
// ---------------------------------------------------------------------------

export async function parseExcelWorkbookToMindmap(
  bytes: Uint8Array,
  options?: {
    fileName?: string;
    sheetIndex?: number;
  }
): Promise<ParsedExcelMindmapResult> {
  const zipEntries = await readZipEntries(bytes);

  const workbookXml = zipEntries.get('xl/workbook.xml');
  if (!workbookXml) {
    throw new Error('유효한 Excel(.xlsx) 통합 문서 구조(xl/workbook.xml)가 아닙니다.');
  }

  const workbookRelsXml = zipEntries.get('xl/_rels/workbook.xml.rels');
  const relTargetMap = new Map<string, string>();
  if (workbookRelsXml) {
    const relsDoc = parseXml(workbookRelsXml);
    for (const rel of findChildren(relsDoc, 'Relationship')) {
      const id = rel.attrs.Id;
      const target = rel.attrs.Target;
      if (id && target) {
        relTargetMap.set(id, resolveOoxmlPath('xl', target));
      }
    }
  }

  const wbDoc = parseXml(workbookXml);
  const sheetsNode = findChild(wbDoc, 'sheets');
  const sheetDefs = findChildren(sheetsNode, 'sheet').map((sh, idx) => {
    const name = sh.attrs.name || `Sheet${idx + 1}`;
    const rId = sh.attrs.id || '';
    const targetPath = relTargetMap.get(rId) || `xl/worksheets/sheet${idx + 1}.xml`;
    return { name, targetPath };
  });

  if (sheetDefs.length === 0) {
    throw new Error('엑셀 파일에 시트가 존재하지 않습니다.');
  }

  const sharedStrings = parseSharedStringsXml(zipEntries.get('xl/sharedStrings.xml'));
  const cellStyles = parseStylesXml(zipEntries.get('xl/styles.xml'));

  // Helper to load any sheet's comments if linked via xl/worksheets/_rels/sheetN.xml.rels
  const loadCommentsForSheet = (sheetPath: string): Map<string, string> => {
    const slashIdx = sheetPath.lastIndexOf('/');
    const dir = slashIdx >= 0 ? sheetPath.slice(0, slashIdx) : '';
    const file = slashIdx >= 0 ? sheetPath.slice(slashIdx + 1) : sheetPath;
    const relsPath = `${dir}/_rels/${file}.rels`.replace(/^\/+/, '');
    const sheetRelsXml = zipEntries.get(relsPath);
    if (!sheetRelsXml) return new Map();

    const relsDoc = parseXml(sheetRelsXml);
    for (const rel of findChildren(relsDoc, 'Relationship')) {
      if ((rel.attrs.Type || '').toLowerCase().includes('comments') && rel.attrs.Target) {
        const commentPath = resolveOoxmlPath(dir, rel.attrs.Target);
        return parseCommentsXml(zipEntries.get(commentPath));
      }
    }
    return new Map();
  };

  // Pick sheet: explicit sheetIndex if given, else first sheet with detectable Level headers
  let chosenIdx =
    options?.sheetIndex !== undefined &&
    options.sheetIndex >= 0 &&
    options.sheetIndex < sheetDefs.length
      ? options.sheetIndex
      : -1;

  let chosenGrid: ParsedWorksheetGrid | null = null;
  let chosenLayout: DetectedSheetLayout | null = null;

  if (chosenIdx !== -1) {
    const def = sheetDefs[chosenIdx];
    const sheetXml = zipEntries.get(def.targetPath);
    if (!sheetXml) {
      throw new Error(`시트 데이터(${def.name})를 읽을 수 없습니다.`);
    }
    const commentsMap = loadCommentsForSheet(def.targetPath);
    chosenGrid = parseWorksheetGrid(sheetXml, sharedStrings, cellStyles, commentsMap);
    chosenLayout = detectSheetLayout(chosenGrid);
  } else {
    for (let i = 0; i < sheetDefs.length; i++) {
      const def = sheetDefs[i];
      const sheetXml = zipEntries.get(def.targetPath);
      if (!sheetXml) continue;
      const commentsMap = loadCommentsForSheet(def.targetPath);
      const grid = parseWorksheetGrid(sheetXml, sharedStrings, cellStyles, commentsMap);
      const layout = detectSheetLayout(grid);
      if (layout) {
        chosenIdx = i;
        chosenGrid = grid;
        chosenLayout = layout;
        break;
      }
    }
  }

  if (chosenIdx === -1 || !chosenGrid || !chosenLayout) {
    throw new Error(
      'Level 계층 구조 열(예: Level 0, Level 1, Level 2 또는 대분류/중분류/소분류)을 찾을 수 없습니다.'
    );
  }

  const fallbackTitle =
    (options?.fileName || '').replace(/\.[^/.]+$/, '').trim() ||
    sheetDefs[chosenIdx].name ||
    '엑셀 마인드맵';

  const { root, documentTitle, memoCount, invertedCount, scheduleCount, rowCount } =
    buildMindmapTreeFromGrid(chosenGrid, chosenLayout, fallbackTitle);

  const markdown = exportMindmapToMarkdown(root);
  const stats = countNodes(root);

  return {
    root,
    markdown,
    documentTitle,
    stats,
    sheetNames: sheetDefs.map((s) => s.name),
    activeSheetIndex: chosenIdx,
    activeSheetName: sheetDefs[chosenIdx].name,
    detectedLevelHeaders: chosenLayout.levelCols.map((c) => c.header),
    memoCount,
    invertedCount,
    scheduleCount,
    rowCount,
  };
}
