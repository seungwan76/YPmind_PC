/**
 * YPmind - Mindmap Multi-Format Exporters
 * Supports exporting the mindmap hierarchy and canvas layout to:
 * 1. Structured JSON (.json)
 * 2. Flow JSON (.json)
 * 3. Excel Workbook (.xlsx)
 * 4. Draw.io / diagrams.net XML (.drawio)
 * 5. Standalone Vector SVG (.svg)
 * 6. High-Resolution Canvas PNG Image (.png)
 */

import {
  MindmapNode,
  countNodes,
  exportMindmapToMarkdown,
  calculateWorkingEndDate,
  isStrikethroughText,
} from './mindmapParser.ts';
import {
  computeMindmapLayout,
  LayoutMode,
  PositionedNode,
  wrapTextByVisualWidth,
} from './mindmapLayout.ts';

export { calculateWorkingEndDate };
export {
  buildExcelMindmapData,
  exportMindmapToExcelTsv,
  exportMindmapToExcelWorkbook,
  parseMarkdownRichRuns,
  cleanExcelNodeText,
  cleanExcelRawNote,
  cleanExcelNote,
  colIndexToLetter,
} from './mindmapExcelExporter.ts';
export type {
  ExcelTextRun,
  ExcelPathCell,
  ExcelPathRow,
  ExcelMindmapTableData,
} from './mindmapExcelExporter.ts';

export { parseExcelWorkbookToMindmap } from './mindmapExcelImporter.ts';
export type { ParsedExcelMindmapResult } from './mindmapExcelImporter.ts';
export {
  isFlowExportJson,
  parseFlowExportJson,
  applyFlowJsonToMindmap,
  splitFlowTaskTitle,
  resolveDefaultFlowMemberId,
} from './mindmapFlowSync.ts';
export type {
  FlowSyncTaskInput,
  ParsedFlowJson,
  FlowSyncItemStatus,
  FlowSyncChangeKind,
  FlowSyncChangeDetail,
  FlowSyncItemReport,
  FlowSyncOptions,
  FlowSyncResult,
} from './mindmapFlowSync.ts';

export type ExportFormatType = 'markdown' | 'json' | 'flow' | 'excel' | 'drawio' | 'png';

export interface FlowJsonMember {
  id: string;
  name: string;
}

export interface FlowJsonWeek {
  id: string;
  name: string;
}

export interface FlowJsonTask {
  id: string;
  memberId: string;
  weekId: string;
  order: number;
  title: string;
  completed: boolean;
  startDate: string;
  endDate: string;
}

export interface FlowExportJson {
  members: FlowJsonMember[];
  weeks: FlowJsonWeek[];
  tasks: FlowJsonTask[];
}

export interface StructuredJsonNode {
  id: string;
  text: string;
  cleanText: string;
  level: number;
  color?: string;
  note?: string;
  startDate?: string;
  endDate?: string;
  workingDays?: number;
  collapsed: boolean;
  position?: {
    x: number;
    y: number;
    width: number;
    height: number;
    direction: 'left' | 'right';
  };
  children: StructuredJsonNode[];
}

export interface StructuredMindmapJson {
  format: 'YPmind-Mindmap-JSON';
  version: '1.0';
  title: string;
  exportedAt: string;
  layoutMode: LayoutMode;
  stats: {
    totalNodes: number;
    maxDepth: number;
  };
  root: StructuredJsonNode;
}

/**
 * Strip markdown bold markers for clean display/export where appropriate
 */
export function stripMarkdownBold(text: string): string {
  return text.replace(/\*\*/g, '').replace(/➔/g, '→').trim();
}

/**
 * Escape XML special characters for Draw.io and SVG generation
 */
export function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Export the current MindmapNode tree (along with computed layout coordinates)
 * into a structured, human-readable JSON string.
 */
export function exportMindmapToJson(
  root: MindmapNode,
  options?: {
    documentTitle?: string;
    layoutMode?: LayoutMode;
    exportedAt?: string;
  }
): string {
  const layoutMode = options?.layoutMode ?? 'balanced';
  const { flatNodes } = computeMindmapLayout(root, layoutMode);
  const posMap = new Map<string, PositionedNode>();
  for (const item of flatNodes) {
    posMap.set(item.node.id, item);
  }

  const stats = countNodes(root);

  function buildJsonNode(node: MindmapNode): StructuredJsonNode {
    const pos = posMap.get(node.id);
    return {
      id: node.id,
      text: node.text,
      cleanText: stripMarkdownBold(node.text),
      level: node.level,
      ...(node.color ? { color: node.color } : {}),
      ...(node.note ? { note: node.note } : {}),
      ...(node.startDate ? { startDate: node.startDate } : {}),
      ...(node.endDate ? { endDate: node.endDate } : {}),
      ...(typeof node.workingDays === 'number' && node.workingDays > 0
        ? { workingDays: node.workingDays }
        : {}),
      collapsed: Boolean(node.collapsed),
      ...(pos
        ? {
            position: {
              x: Math.round(pos.x),
              y: Math.round(pos.y),
              width: Math.round(pos.width),
              height: Math.round(pos.height),
              direction: pos.direction,
            },
          }
        : {}),
      children: node.children.map(buildJsonNode),
    };
  }

  const payload: StructuredMindmapJson = {
    format: 'YPmind-Mindmap-JSON',
    version: '1.0',
    title: options?.documentTitle || stripMarkdownBold(root.text) || '마인드맵',
    exportedAt: options?.exportedAt || new Date().toISOString(),
    layoutMode,
    stats: {
      totalNodes: stats.total,
      maxDepth: stats.maxDepth,
    },
    root: buildJsonNode(root),
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Helper: Parse 'YYYY-MM-DD' into a local Date at noon to avoid timezone shifts.
 */
function parseIsoDateLocal(dateStr: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return null;
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

/**
 * Helper: Format Date to 'YYYY-MM-DD'
 */
function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Helper: Format Date to 'MM.DD'
 */
function formatShortMonthDay(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${m}.${d}`;
}

/**
 * Get the Monday (12:00:00) of the week containing the given date.
 */
function getMondayOfWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0);
  const day = d.getDay();
  const diffToMon = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diffToMon);
  return d;
}

/**
 * Format a Monday Date into Flow week label: e.g. `4월 4주차\n(04.27 ~ 05.01)`
 */
function formatFlowWeekName(monday: Date): string {
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  const monthNum = monday.getMonth() + 1;
  const weekOfMonth = Math.ceil(monday.getDate() / 7);
  return `${monthNum}월 ${weekOfMonth}주차\n(${formatShortMonthDay(monday)} ~ ${formatShortMonthDay(friday)})`;
}

/**
 * Deterministic short ID generator (9 chars alphanumeric, matching default_flow_title.json style)
 */
function makeFlowShortId(seedStr: string, index: number): string {
  let h1 = 0x811c9dc5 ^ index;
  for (let i = 0; i < seedStr.length; i++) {
    h1 ^= seedStr.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  const part1 = (h1 >>> 0).toString(36);
  const part2 = Math.abs(Math.imul(h1 ^ 0x5bd1e995, 0x27d4eb2d) >>> 0).toString(36);
  return (part1 + part2).padEnd(9, '0').slice(0, 9);
}

/**
 * Clean root node title for filename and member name (strips leading `#`, emoji, and markdown bold/strike).
 */
export function getCleanRootTitle(root: MindmapNode, fallbackTitle?: string): string {
  const raw = (root?.text || fallbackTitle || '마인드맵')
    .replace(/^[#\s🧠]+/, '')
    .replace(/\*\*/g, '')
    .replace(/~~/g, '')
    .trim();
  return raw || '마인드맵';
}

function cleanFlowNodeTitle(text: string): string {
  return stripMarkdownBold(text)
    .replace(/~~/g, '')
    .replace(/<\/?(?:s|strike|del|b|strong)\b[^>]*>/gi, '')
    .trim();
}

/**
 * Export leaf nodes that have both `startDate` and `workingDays` configured into
 * Weekly Flow (`flow.html` / `default_flow_title.json`) compatible JSON string.
 * Prepends `[상위노드타이틀]` to each task title when the leaf has a non-root parent node.
 */
export function exportMindmapToFlowJson(
  root: MindmapNode,
  options?: {
    documentTitle?: string;
  }
): string {
  const rootTitle = getCleanRootTitle(root, options?.documentTitle);
  const memberId = makeFlowShortId(`member_${rootTitle}`, 1);

  const scheduledLeaves: {
    leaf: MindmapNode;
    parentTitle?: string;
    ancestorCompleted: boolean;
  }[] = [];
  function collectScheduledLeaves(
    node: MindmapNode,
    parentNode: MindmapNode | null,
    parentCompleted: boolean
  ) {
    const selfCompleted = parentCompleted || isStrikethroughText(node.text);
    if (!node.children || node.children.length === 0) {
      if (
        node.startDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(node.startDate.trim()) &&
        typeof node.workingDays === 'number' &&
        node.workingDays > 0
      ) {
        const cleanParentTitle =
          parentNode && parentNode.level > 0
            ? cleanFlowNodeTitle(parentNode.text)
            : '';
        scheduledLeaves.push({
          leaf: node,
          parentTitle: cleanParentTitle || undefined,
          ancestorCompleted: selfCompleted,
        });
      }
      return;
    }
    for (const child of node.children) {
      collectScheduledLeaves(child, node, selfCompleted);
    }
  }
  collectScheduledLeaves(root, null, false);

  if (scheduledLeaves.length === 0) {
    const emptyPayload: FlowExportJson = {
      members: [{ id: memberId, name: rootTitle }],
      weeks: [],
      tasks: [],
    };
    return JSON.stringify(emptyPayload, null, 2);
  }

  // Compute start/end dates for each leaf task
  const rawTaskItems = scheduledLeaves.map(
    ({ leaf, parentTitle, ancestorCompleted }, idx) => {
      const startDate = leaf.startDate!.trim();
      const endDate = calculateWorkingEndDate(startDate, leaf.workingDays!);
      const startObj = parseIsoDateLocal(startDate)!;
      const endObj = parseIsoDateLocal(endDate)!;
      const baseTitle = cleanFlowNodeTitle(leaf.text) || leaf.text;
      const parentPrefix = parentTitle ? `[${parentTitle}]` : '';
      const title =
        parentPrefix && !baseTitle.startsWith(parentPrefix)
          ? `${parentPrefix} ${baseTitle}`
          : baseTitle;
      const completed = ancestorCompleted || isStrikethroughText(leaf.text);
      return {
        leaf,
        idx,
        title,
        completed,
        startDate,
        endDate,
        startMon: getMondayOfWeek(startObj),
        endMon: getMondayOfWeek(endObj),
      };
    }
  );

  // Find earliest Monday and latest Monday across all scheduled leaf tasks
  let minMon = rawTaskItems[0].startMon;
  let maxMon = rawTaskItems[0].endMon;
  for (const item of rawTaskItems) {
    if (item.startMon < minMon) minMon = item.startMon;
    if (item.endMon > maxMon) maxMon = item.endMon;
  }

  // Generate sequential weeks from minMon to maxMon (inclusive)
  const weeks: FlowJsonWeek[] = [];
  const mondayIsoToWeekId = new Map<string, string>();
  const curMon = new Date(minMon);
  let weekIdx = 0;
  while (curMon <= maxMon) {
    const monIso = formatIsoDate(curMon);
    const weekId =
      weekIdx < 4
        ? `w${weekIdx + 1}`
        : makeFlowShortId(`week_${monIso}`, weekIdx);
    weeks.push({
      id: weekId,
      name: formatFlowWeekName(curMon),
    });
    mondayIsoToWeekId.set(monIso, weekId);
    curMon.setDate(curMon.getDate() + 7);
    weekIdx++;
  }

  // Assign tasks to their starting week and compute per-week order
  const weekOrderCounter = new Map<string, number>();
  const tasks: FlowJsonTask[] = rawTaskItems.map((item) => {
    const monIso = formatIsoDate(item.startMon);
    const weekId = mondayIsoToWeekId.get(monIso) || weeks[0].id;
    const order = weekOrderCounter.get(weekId) ?? 0;
    weekOrderCounter.set(weekId, order + 1);

    return {
      id: makeFlowShortId(`task_${item.leaf.id}_${item.startDate}`, item.idx),
      memberId,
      weekId,
      order,
      title: item.title,
      completed: item.completed,
      startDate: item.startDate,
      endDate: item.endDate,
    };
  });

  const payload: FlowExportJson = {
    members: [
      {
        id: memberId,
        name: rootTitle,
      },
    ],
    weeks,
    tasks,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Export the current MindmapNode tree and its non-overlapping 2D layout
 * into a valid Draw.io (.drawio / diagrams.net) XML file.
 */
export function exportMindmapToDrawioXml(
  root: MindmapNode,
  options?: {
    documentTitle?: string;
    layoutMode?: LayoutMode;
  }
): string {
  const layoutMode = options?.layoutMode ?? 'balanced';
  const diagramName = escapeXml(
    options?.documentTitle || stripMarkdownBold(root.text) || 'YPmind Mindmap'
  );

  // Expand all nodes or use current visible layout
  const { flatNodes, bounds } = computeMindmapLayout(root, layoutMode);

  const padding = 80;
  const offsetX = padding - bounds.minX;
  const offsetY = padding - bounds.minY;
  const pageWidth = Math.max(1200, Math.ceil(bounds.width + padding * 2));
  const pageHeight = Math.max(800, Math.ceil(bounds.height + padding * 2));

  const cells: string[] = [];

  // Map from MindmapNode ID to safe Draw.io cell ID
  const cellIdMap = new Map<string, string>();
  flatNodes.forEach((item, index) => {
    cellIdMap.set(item.node.id, `yp_node_${index + 2}`);
  });

  // 1. Emit Vertex cells for each positioned node
  for (const item of flatNodes) {
    const cellId = cellIdMap.get(item.node.id)!;
    const x = Math.round(item.x + offsetX);
    const y = Math.round(item.y + offsetY);
    const width = Math.round(item.width);
    const height = Math.round(item.height);

    const cleanLabel = stripMarkdownBold(item.node.text);
    const labelWithNote = item.node.note
      ? `${escapeXml(cleanLabel)}&#xa;(${escapeXml(item.node.note)})`
      : escapeXml(cleanLabel);

    let style = '';
    if (item.isRoot) {
      style =
        'rounded=1;whiteSpace=wrap;html=1;arcSize=20;fillColor=#0f172a;strokeColor=#3b82f6;strokeWidth=3;fontColor=#ffffff;fontStyle=1;fontSize=14;shadow=1;';
    } else if (item.node.level === 1) {
      const stroke = item.color || '#2563eb';
      style = `rounded=1;whiteSpace=wrap;html=1;arcSize=18;fillColor=#ffffff;strokeColor=${stroke};strokeWidth=2;fontColor=#0f172a;fontStyle=1;fontSize=12;shadow=1;`;
    } else {
      const stroke = item.color || '#64748b';
      style = `rounded=1;whiteSpace=wrap;html=1;arcSize=14;fillColor=#f8fafc;strokeColor=${stroke};strokeWidth=1.5;fontColor=#1e293b;fontStyle=0;fontSize=11;`;
    }

    cells.push(
      `        <mxCell id="${cellId}" value="${labelWithNote}" style="${style}" vertex="1" parent="1">\n` +
        `          <mxGeometry x="${x}" y="${y}" width="${width}" height="${height}" as="geometry" />\n` +
        `        </mxCell>`
    );
  }

  // 2. Emit Edge cells connecting parent -> child
  let edgeCounter = 1;
  for (const parentItem of flatNodes) {
    const sourceCellId = cellIdMap.get(parentItem.node.id);
    if (!sourceCellId) continue;

    for (const childItem of parentItem.children) {
      const targetCellId = cellIdMap.get(childItem.node.id);
      if (!targetCellId) continue;

      const edgeId = `yp_edge_${edgeCounter++}`;
      const strokeColor = childItem.color || '#64748b';
      const strokeWidth = childItem.node.level === 1 ? 2.5 : 1.75;
      const exitX = childItem.direction === 'left' ? 0 : 1;
      const entryX = childItem.direction === 'left' ? 1 : 0;

      const edgeStyle =
        `edgeStyle=orthogonalEdgeStyle;curved=1;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;` +
        `exitX=${exitX};exitY=0.5;exitDx=0;exitDy=0;entryX=${entryX};entryY=0.5;entryDx=0;entryDy=0;` +
        `strokeColor=${strokeColor};strokeWidth=${strokeWidth};endArrow=none;`;

      cells.push(
        `        <mxCell id="${edgeId}" value="" style="${edgeStyle}" edge="1" parent="1" source="${sourceCellId}" target="${targetCellId}">\n` +
          `          <mxGeometry relative="1" as="geometry" />\n` +
          `        </mxCell>`
      );
    }
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<mxfile host="app.diagrams.net" agent="YPmind Mindmap Studio" version="24.0.0" type="device">`,
    `  <diagram id="ypmind-mindmap" name="${diagramName}">`,
    `    <mxGraphModel dx="${pageWidth}" dy="${pageHeight}" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${pageWidth}" pageHeight="${pageHeight}" math="0" shadow="0">`,
    `      <root>`,
    `        <mxCell id="0" />`,
    `        <mxCell id="1" parent="0" />`,
    ...cells,
    `      </root>`,
    `    </mxGraphModel>`,
    `  </diagram>`,
    `</mxfile>`,
    ``,
  ].join('\n');
}

const EXPORT_FONT_FAMILY = '"Noto Sans KR", "Malgun Gothic", "Segoe UI", sans-serif';

/**
 * Strip markdown bold/strikethrough markers for clean vector/raster node rendering.
 */
function stripInlineMarkersForExport(text: string): string {
  return text.replace(/\*\*|~~/g, '').replace(/➔/g, '→').trim();
}

/**
 * Wrap text into lines fitting within the node's visual width without truncating lines.
 * Aligned closely with `measureNodeDimensions` in `mindmapLayout.ts` for SVG / non-DOM contexts.
 */
function wrapNodeTextLines(
  text: string,
  nodeWidth: number = 240,
  isRoot: boolean = false,
  level: number = 2
): string[] {
  const clean = stripInlineMarkersForExport(text);
  if (!clean) return [''];

  const pxPerUnit = isRoot ? 8.2 : level === 1 ? 7.2 : 6.8;
  const horizontalChrome = isRoot ? 36 : 34;
  const usableWidth = Math.max(96, nodeWidth - horizontalChrome);
  const maxVisualUnitsPerLine = Math.max(10, usableWidth / pxPerUnit);
  return wrapTextByVisualWidth(clean, maxVisualUnitsPerLine);
}

/**
 * Wrap text into lines using actual 2D Canvas font metrics (`ctx.measureText`),
 * ensuring zero horizontal or vertical overflow across OS font rendering differences.
 */
function wrapTextByCanvasWidth(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number
): string[] {
  const clean = stripInlineMarkersForExport(rawText);
  if (!clean) return [''];

  const safeMaxWidth = Math.max(48, maxWidth);
  const paragraphs = clean.split(/\r?\n/);
  const lines: string[] = [];

  const pushHardWrappedToken = (token: string): string => {
    let chunk = '';
    for (const ch of token) {
      const candidate = chunk + ch;
      if (chunk && ctx.measureText(candidate).width > safeMaxWidth) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = candidate;
      }
    }
    return chunk;
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      if (!currentLine) {
        if (ctx.measureText(word).width <= safeMaxWidth) {
          currentLine = word;
        } else {
          currentLine = pushHardWrappedToken(word);
        }
      } else {
        const candidate = `${currentLine} ${word}`;
        if (ctx.measureText(candidate).width <= safeMaxWidth) {
          currentLine = candidate;
        } else {
          lines.push(currentLine);
          if (ctx.measureText(word).width <= safeMaxWidth) {
            currentLine = word;
          } else {
            currentLine = pushHardWrappedToken(word);
          }
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines.length > 0 ? lines : [''];
}

/**
 * Truncate a single-line caption with ellipsis so it never overflows `maxWidth`.
 */
function truncateTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (!singleLine) return '';
  if (ctx.measureText(singleLine).width <= maxWidth) return singleLine;
  const ellipsis = '…';
  let out = '';
  for (const ch of singleLine) {
    if (ctx.measureText(out + ch + ellipsis).width > maxWidth) break;
    out += ch;
  }
  return out ? `${out}${ellipsis}` : ellipsis;
}

/**
 * Generate a complete, standalone high-resolution SVG representation of the mindmap canvas
 */
export function generateMindmapSvgString(
  root: MindmapNode,
  layoutMode: LayoutMode = 'balanced'
): string {
  // Pass 1: measure widths & guarantee enough height for wrapped lines + padding + optional note
  const initialLayout = computeMindmapLayout(root, layoutMode);
  const measuredHeights: Record<string, number> = {};
  const preparedMap = new Map<
    string,
    {
      lines: string[];
      fontSize: number;
      lineHeight: number;
      fontWeight: string;
      paddingY: number;
      leftPad: number;
      noteText: string;
      noteLineHeight: number;
      noteGap: number;
    }
  >();

  for (const item of initialLayout.flatNodes) {
    const fontSize = item.isRoot ? 14 : item.node.level === 1 ? 12.5 : 11.5;
    const lineHeight = Math.ceil(fontSize * 1.42);
    const fontWeight = item.isRoot || item.node.level === 1 ? 'bold' : '600';
    const paddingY = item.isRoot ? 10 : item.node.level === 1 ? 9 : 8;
    const leftPad = !item.isRoot && item.node.level >= 2 && item.direction === 'right' ? 18 : 16;
    const lines = wrapNodeTextLines(item.node.text, item.width, item.isRoot, item.node.level);
    const noteText = (item.node.note || '').replace(/\s+/g, ' ').trim().slice(0, 34);
    const noteLineHeight = 13;
    const noteGap = noteText ? 4 : 0;
    const contentHeight = lines.length * lineHeight + (noteText ? noteGap + noteLineHeight : 0);
    const requiredHeight = Math.ceil(paddingY * 2 + contentHeight);

    measuredHeights[item.node.id] = Math.max(item.height, requiredHeight);
    preparedMap.set(item.node.id, {
      lines,
      fontSize,
      lineHeight,
      fontWeight,
      paddingY,
      leftPad,
      noteText,
      noteLineHeight,
      noteGap,
    });
  }

  // Pass 2: recompute non-overlapping layout using guaranteed node heights
  const { flatNodes, connections, bounds } = computeMindmapLayout(
    root,
    layoutMode,
    measuredHeights
  );
  const padding = 72;
  const offsetX = padding - bounds.minX;
  const offsetY = padding - bounds.minY;
  const width = Math.max(900, Math.ceil(bounds.width + padding * 2));
  const height = Math.max(600, Math.ceil(bounds.height + padding * 2));

  const connectionPaths = connections.map((conn) => {
    const x1 = conn.x1 + offsetX;
    const y1 = conn.y1 + offsetY;
    const x2 = conn.x2 + offsetX;
    const y2 = conn.y2 + offsetY;
    const dx = Math.abs(x2 - x1) * 0.5;
    const cx1 = conn.direction === 'right' ? x1 + dx : x1 - dx;
    const cx2 = conn.direction === 'right' ? x2 - dx : x2 + dx;
    const d = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;
    return (
      `  <path d="${d}" fill="none" stroke="${conn.color}" stroke-width="2.5" stroke-linecap="round" opacity="0.88" />\n` +
      `  <circle cx="${x2}" cy="${y2}" r="3.5" fill="${conn.color}" />`
    );
  });

  const nodeElements = flatNodes.map((item) => {
    const x = Math.round(item.x + offsetX);
    const y = Math.round(item.y + offsetY);
    const w = Math.round(item.width);
    const h = Math.round(item.height);
    const prep = preparedMap.get(item.node.id)!;
    const { lines, fontSize, lineHeight, fontWeight, leftPad, noteText, noteLineHeight, noteGap } =
      prep;

    const fill = item.isRoot ? '#0f172a' : '#ffffff';
    const stroke = item.isRoot ? '#3b82f6' : item.color || '#cbd5e1';
    const strokeWidth = item.isRoot ? 3 : item.node.level === 1 ? 2.2 : 1.5;
    const textColor = item.isRoot ? '#ffffff' : '#0f172a';

    const titleHeight = lines.length * lineHeight;
    const contentHeight = titleHeight + (noteText ? noteGap + noteLineHeight : 0);
    const contentTopY = y + (h - contentHeight) / 2;

    const tspans = lines
      .map((line, idx) => {
        const baselineY = Math.round(
          contentTopY + idx * lineHeight + lineHeight * 0.5 + fontSize * 0.35
        );
        return `<tspan x="${x + leftPad}" y="${baselineY}">${escapeXml(line)}</tspan>`;
      })
      .join('');

    const noteBaselineY = Math.round(
      contentTopY + titleHeight + noteGap + noteLineHeight * 0.5 + 3.5
    );
    const noteEl = noteText
      ? `<text x="${x + leftPad}" y="${noteBaselineY}" font-family="Noto Sans KR, Malgun Gothic, Segoe UI, sans-serif" font-size="10" fill="${
          item.isRoot ? '#93c5fd' : '#64748b'
        }">${escapeXml(noteText)}</text>`
      : '';

    const accentBar =
      !item.isRoot && item.node.level > 1
        ? `<rect x="${item.direction === 'left' ? x + w - 5 : x}" y="${y}" width="5" height="${h}" rx="2.5" fill="${
            item.color || '#2563eb'
          }" />`
        : '';

    return [
      `  <g>`,
      `    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`,
      accentBar ? `    ${accentBar}` : '',
      `    <text font-family="Noto Sans KR, Malgun Gothic, Segoe UI, sans-serif" font-size="${fontSize}" font-weight="${fontWeight}" fill="${textColor}">${tspans}</text>`,
      noteEl ? `    ${noteEl}` : '',
      `  </g>`,
    ]
      .filter(Boolean)
      .join('\n');
  });

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `  <defs>`,
    `    <pattern id="yp-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">`,
    `      <circle cx="2" cy="2" r="1.2" fill="#cbd5e1" opacity="0.65" />`,
    `    </pattern>`,
    `  </defs>`,
    `  <rect width="100%" height="100%" fill="#f8fafc" />`,
    `  <rect width="100%" height="100%" fill="url(#yp-dot-grid)" />`,
    ...connectionPaths,
    ...nodeElements,
    `</svg>`,
  ].join('\n');
}

/**
 * Draw rounded rectangle path on a 2D canvas context
 */
function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Render the actual visual Mindmap Canvas onto an HTMLCanvasElement and return a PNG Data URL.
 * Draws the full positioned node hierarchy, curved Bezier connections, colors, and node cards.
 */
export function renderMindmapCanvasToPngDataUrl(
  root: MindmapNode,
  options?: {
    layoutMode?: LayoutMode;
    documentTitle?: string;
    scale?: number;
  }
): string {
  const layoutMode = options?.layoutMode ?? 'balanced';

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Pass 1: measure every node using actual 2D canvas font metrics so wrapped text
  // never touches or overflows top/bottom/side node borders or neighboring nodes.
  const initialLayout = computeMindmapLayout(root, layoutMode);
  const measuredHeights: Record<string, number> = {};
  const preparedMap = new Map<
    string,
    {
      lines: string[];
      fontSize: number;
      lineHeight: number;
      fontWeight: string;
      leftPad: number;
      maxTextWidth: number;
      noteText: string;
      noteLineHeight: number;
      noteGap: number;
    }
  >();

  for (const item of initialLayout.flatNodes) {
    const fontSize = item.isRoot ? 13.5 : item.node.level === 1 ? 12.5 : 11.5;
    const lineHeight = Math.ceil(fontSize * 1.42);
    const fontWeight = item.isRoot || item.node.level === 1 ? 'bold' : '600';
    const paddingY = item.isRoot ? 10 : item.node.level === 1 ? 9 : 8;
    const hasAccentBar = !item.isRoot && item.node.level >= 2;
    const leftPad = hasAccentBar && item.direction === 'right' ? 18 : 16;
    const rightPad = hasAccentBar && item.direction === 'left' ? 18 : 16;
    const maxTextWidth = Math.max(80, item.width - leftPad - rightPad);

    ctx.font = `${fontWeight} ${fontSize}px ${EXPORT_FONT_FAMILY}`;
    const lines = wrapTextByCanvasWidth(ctx, item.node.text, maxTextWidth);

    const rawNote = (item.node.note || '').trim();
    const noteLineHeight = 14;
    let noteText = '';
    if (rawNote) {
      ctx.font = `10px ${EXPORT_FONT_FAMILY}`;
      noteText = truncateTextToWidth(ctx, rawNote, maxTextWidth);
    }
    const noteGap = noteText ? 4 : 0;
    const contentHeight = lines.length * lineHeight + (noteText ? noteGap + noteLineHeight : 0);
    const requiredHeight = Math.ceil(paddingY * 2 + contentHeight);

    measuredHeights[item.node.id] = Math.max(item.height, requiredHeight);
    preparedMap.set(item.node.id, {
      lines,
      fontSize,
      lineHeight,
      fontWeight,
      leftPad,
      maxTextWidth,
      noteText,
      noteLineHeight,
      noteGap,
    });
  }

  // Pass 2: recompute non-overlapping layout using exact canvas-measured node heights
  const { flatNodes, connections, bounds } = computeMindmapLayout(
    root,
    layoutMode,
    measuredHeights
  );

  const paddingTop = 96;
  const paddingSide = 72;
  const paddingBottom = 72;

  const logicalWidth = Math.max(1200, Math.ceil(bounds.width + paddingSide * 2));
  const logicalHeight = Math.max(
    750,
    Math.ceil(bounds.height + paddingTop + paddingBottom)
  );

  // Cap scale so total canvas dimensions stay well within browser memory limits
  const maxDimension = 4096;
  const requestedScale = options?.scale ?? 2;
  const scale = Math.min(
    requestedScale,
    maxDimension / logicalWidth,
    maxDimension / logicalHeight
  );

  canvas.width = Math.round(logicalWidth * scale);
  canvas.height = Math.round(logicalHeight * scale);

  ctx.scale(scale, scale);

  const offsetX = paddingSide - bounds.minX;
  const offsetY = paddingTop - bounds.minY;

  // 1. Studio Background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  // Subtle dot grid
  ctx.fillStyle = '#cbd5e1';
  for (let gx = 20; gx < logicalWidth; gx += 24) {
    for (let gy = 20; gy < logicalHeight; gy += 24) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 2. Top Header Watermark Bar
  const titleText =
    options?.documentTitle || stripMarkdownBold(root.text) || 'YPmind 마인드맵';
  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 16px ${EXPORT_FONT_FAMILY}`;
  ctx.fillText(titleText, 32, 38);

  ctx.fillStyle = '#64748b';
  ctx.font = `12px ${EXPORT_FONT_FAMILY}`;
  ctx.fillText(
    `YPmind Mindmap Studio  •  총 노드 ${flatNodes.length}개  •  레이아웃: ${
      layoutMode === 'balanced' ? '좌우 균형형' : '우측 트리형'
    }`,
    32,
    58
  );

  // 3. Draw Bezier Connection Curves
  for (const conn of connections) {
    const x1 = conn.x1 + offsetX;
    const y1 = conn.y1 + offsetY;
    const x2 = conn.x2 + offsetX;
    const y2 = conn.y2 + offsetY;
    const dx = Math.abs(x2 - x1) * 0.5;
    const cx1 = conn.direction === 'right' ? x1 + dx : x1 - dx;
    const cx2 = conn.direction === 'right' ? x2 - dx : x2 + dx;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.bezierCurveTo(cx1, y1, cx2, y2, x2, y2);
    ctx.strokeStyle = conn.color || '#2563eb';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.88;
    ctx.stroke();

    // Endpoint dot
    ctx.beginPath();
    ctx.arc(x2, y2, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = conn.color || '#2563eb';
    ctx.fill();
    ctx.restore();
  }

  // 4. Draw Positioned Node Cards
  for (const item of flatNodes) {
    const x = item.x + offsetX;
    const y = item.y + offsetY;
    const w = item.width;
    const h = item.height;

    ctx.save();

    // Card drop shadow
    ctx.shadowColor = 'rgba(15, 23, 42, 0.10)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 4;

    drawRoundedRect(ctx, x, y, w, h, 12);

    if (item.isRoot) {
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(1, '#1e3a8a');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#3b82f6';
      ctx.stroke();
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = item.node.level === 1 ? 2.2 : 1.4;
      ctx.strokeStyle = item.color || '#cbd5e1';
      ctx.stroke();
    }

    ctx.restore();

    // Side accent bar for sub-branch nodes (level >= 2)
    if (!item.isRoot && item.node.level >= 2) {
      ctx.save();
      ctx.fillStyle = item.color || '#2563eb';
      const barX = item.direction === 'left' ? x + w - 6 : x + 1;
      drawRoundedRect(ctx, barX, y + 2, 5, h - 4, 2.5);
      ctx.fill();
      ctx.restore();
    }

    // Node Text (vertically centered inside guaranteed box padding)
    const prep = preparedMap.get(item.node.id)!;
    const {
      lines,
      fontSize,
      lineHeight,
      fontWeight,
      leftPad,
      maxTextWidth,
      noteText,
      noteLineHeight,
      noteGap,
    } = prep;

    ctx.font = `${fontWeight} ${fontSize}px ${EXPORT_FONT_FAMILY}`;
    ctx.fillStyle = item.isRoot ? '#ffffff' : '#0f172a';
    ctx.textBaseline = 'middle';

    const titleHeight = lines.length * lineHeight;
    const contentHeight = titleHeight + (noteText ? noteGap + noteLineHeight : 0);
    const contentTopY = y + (h - contentHeight) / 2;

    lines.forEach((line, idx) => {
      const centerY = contentTopY + idx * lineHeight + lineHeight / 2;
      ctx.fillText(line, x + leftPad, centerY, maxTextWidth);
    });

    // Optional note caption positioned cleanly below the title block
    if (noteText) {
      ctx.font = `10px ${EXPORT_FONT_FAMILY}`;
      ctx.fillStyle = item.isRoot ? '#93c5fd' : '#64748b';
      const noteCenterY = contentTopY + titleHeight + noteGap + noteLineHeight / 2;
      ctx.fillText(noteText, x + leftPad, noteCenterY, maxTextWidth);
    }
  }

  return canvas.toDataURL('image/png');
}

export { exportMindmapToMarkdown };
