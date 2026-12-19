/**
 * YPmind - Mindmap Data Structure & Parser Utilities
 * Handles parsing hierarchical markdown to node tree and vice versa,
 * along with tree mutation helpers.
 */

export interface MindmapNode {
  id: string;
  text: string;
  level: number; // 0 = root, 1 = main branch, 2 = sub branch, etc.
  collapsed?: boolean;
  children: MindmapNode[];
  color?: string;
  note?: string;
  images?: string[];
  inverted?: boolean;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD (computed completion date)
  workingDays?: number; // Number of working days
}

// Compact image registry so large base64 data URLs stay clean in Markdown editor
export const STORAGE_KEY_IMAGE_STORE = 'ypmind_image_store_v1';
const IMAGE_STORE = new Map<string, string>();

/** Normalizes any `ypimg://id`, `ypimg/id.png`, `./ypimg/id.png` reference into `ypimg://id`. */
export function normalizeYpimgToken(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('ypimg://') || /^(?:\.\/)?ypimg[\\/]/i.test(trimmed)) {
    const safeId = extractSafeYpimgId(trimmed);
    return safeId ? `ypimg://${safeId}` : null;
  }
  return null;
}

/** Returns true if the given `ypimg://` token already has image data loaded in memory. */
export function hasNodeImage(token: string): boolean {
  const normalized = normalizeYpimgToken(token);
  if (!normalized) return true;
  return IMAGE_STORE.has(normalized);
}

/** Collects every unique `ypimg://` token referenced by nodes in the tree. */
export function collectImageTokens(root: MindmapNode): string[] {
  const set = new Set<string>();
  const walk = (n: MindmapNode) => {
    (n.images || []).forEach((img) => {
      const t = normalizeYpimgToken(img);
      if (t) set.add(t);
    });
    n.children.forEach(walk);
  };
  walk(root);
  return Array.from(set);
}

function hashStringFnv1a(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function extractSafeYpimgId(raw: string): string {
  return raw
    .trim()
    .replace(/^ypimg:\/\//i, '')
    .replace(/^(?:\.\/)?ypimg[\\/]/i, '')
    .replace(/\.(png|jpe?g|gif|webp|svg)$/i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Register a data URL or image source and return a compact `ypimg://...` token
 * (or return as-is if already a short URL/token). Also persists newly added
 * images to the `ypimg` folder next to `YPmind.exe` when running in the app.
 */
export function registerNodeImage(src: string): string {
  const trimmed = src.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('ypimg://') || /^(?:\.\/)?ypimg[\\/]/i.test(trimmed)) {
    const safeId = extractSafeYpimgId(trimmed);
    return safeId ? `ypimg://${safeId}` : trimmed;
  }
  if (trimmed.startsWith('data:image/')) {
    const token = `ypimg://img_${hashStringFnv1a(trimmed)}_${trimmed.length.toString(36)}`;
    const isNew = !IMAGE_STORE.has(token);
    IMAGE_STORE.set(token, trimmed);
    if (isNew && typeof window !== 'undefined' && typeof fetch === 'function') {
      fetch('/api/ypimg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, dataUrl: trimmed }),
      }).catch(() => {});
    }
    return token;
  }
  return trimmed;
}

/**
 * Resolve a `ypimg://...` token back to its full `data:image/...` Data URL for rendering,
 * or fall back to `/api/ypimg/file/<id>` (served from `<YPmind.exe dir>/ypimg/`) in the browser.
 */
export function resolveNodeImageSrc(src: string): string {
  if (!src) return '';
  const trimmed = src.trim();
  if (trimmed.startsWith('ypimg://') || /^(?:\.\/)?ypimg[\\/]/i.test(trimmed)) {
    const safeId = extractSafeYpimgId(trimmed);
    const normalizedToken = safeId ? `ypimg://${safeId}` : trimmed;
    const cached = IMAGE_STORE.get(normalizedToken) || IMAGE_STORE.get(trimmed);
    if (cached) {
      return cached;
    }
    if (safeId && typeof window !== 'undefined') {
      const apiBase =
        typeof (window as any).__YPMIND_API_BASE__ === 'string'
          ? (window as any).__YPMIND_API_BASE__.replace(/\/+$/, '')
          : '';
      return `${apiBase}/api/ypimg/file/${encodeURIComponent(safeId)}`;
    }
    return normalizedToken;
  }
  return trimmed;
}

export function getImageStoreSnapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  IMAGE_STORE.forEach((val, key) => {
    out[key] = val;
  });
  return out;
}

export function hydrateImageStore(snapshot?: Record<string, string> | null): void {
  if (!snapshot || typeof snapshot !== 'object') return;
  for (const [k, v] of Object.entries(snapshot)) {
    if (typeof k === 'string' && typeof v === 'string' && v) {
      IMAGE_STORE.set(k, v);
    }
  }
}

export function generateId(): string {
  return 'node_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now().toString(36);
}

// Preset color palettes for visual branch differentiation
export const BRANCH_COLORS = [
  '#2563eb', // Blue
  '#059669', // Emerald
  '#d97706', // Amber
  '#7c3aed', // Purple
  '#dc2626', // Red
  '#0891b2', // Cyan
  '#db2777', // Pink
  '#4f46e5', // Indigo
];

/**
 * Deep clone a mindmap node tree
 */
export function cloneTree(node: MindmapNode): MindmapNode {
  return {
    ...node,
    ...(node.images ? { images: [...node.images] } : {}),
    children: node.children.map(cloneTree),
  };
}

/**
 * Parse structured markdown into a MindmapNode tree.
 * Supports:
 * - H1 (#) as root or main topic
 * - H2 (##) as main branches
 * - H3 (###), H4 (####) as sub-branches
 * - Indented bullet points (* or -) as child leaves and sub-trees
 */
export function parseMarkdownToMindmap(markdown: string): MindmapNode {
  const lines = markdown.split('\n');

  let root: MindmapNode = {
    id: generateId(),
    text: '마인드맵',
    level: 0,
    children: [],
  };

  // Stack of nodes to maintain hierarchical parentage
  // Each item stores { node, depth }
  // depth: H1=1, H2=2, H3=3, H4=4, H5=5, bullets start after highest heading or based on indent
  const stack: { node: MindmapNode; depth: number }[] = [];
  let rootAssigned = false;

  for (let rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Check for Headings (#, ##, ###, ...)
    const headingMatch = rawLine.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const headingLevel = headingMatch[1].length;
      const text = headingMatch[2].trim();

      if (headingLevel === 1 && !rootAssigned) {
        root.text = text;
        rootAssigned = true;
        stack.length = 0;
        stack.push({ node: root, depth: 1 });
        continue;
      }

      // If we find another H1 or H2+, find the right parent in stack
      const newNode: MindmapNode = {
        id: generateId(),
        text,
        level: headingLevel,
        children: [],
      };

      // Assign branch color to main branches (depth 2)
      if (headingLevel === 2) {
        const colorIdx = root.children.length % BRANCH_COLORS.length;
        newNode.color = BRANCH_COLORS[colorIdx];
      }

      // Pop until stack top has depth < headingLevel
      while (stack.length > 0 && stack[stack.length - 1].depth >= headingLevel) {
        stack.pop();
      }

      const parent = stack.length > 0 ? stack[stack.length - 1].node : root;
      newNode.level = parent.level + 1;
      parent.children.push(newNode);
      stack.push({ node: newNode, depth: headingLevel });
      continue;
    }

    // Check for Bullet points (*, -, +) with indentation
    const bulletMatch = rawLine.match(/^(\s*)([*+-]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const leadingSpaces = bulletMatch[1].length;
      const text = bulletMatch[3].trim();

      // Heading depth base: top of stack if heading exists, else 1
      const baseDepth = stack.length > 0 ? stack[0].depth : 1;
      // Calculate indent tier (2 spaces or 4 spaces = 1 tier)
      const indentTier = Math.floor(leadingSpaces / 2);
      // We position bullet points deeper than the current context heading
      // Find current active heading in stack
      let activeHeadingIndex = stack.length - 1;
      while (activeHeadingIndex >= 0 && stack[activeHeadingIndex].depth > 100) {
        activeHeadingIndex--;
      }
      const activeHeadingDepth = activeHeadingIndex >= 0 ? stack[activeHeadingIndex].depth : baseDepth;
      // Use offset 100 to differentiate bullet depths from heading levels
      const bulletDepth = 100 + activeHeadingDepth * 10 + indentTier;

      const newNode: MindmapNode = {
        id: generateId(),
        text,
        level: 1, // Will update based on parent
        children: [],
      };

      while (stack.length > 0 && stack[stack.length - 1].depth >= bulletDepth) {
        stack.pop();
      }

      const parent = stack.length > 0 ? stack[stack.length - 1].node : root;
      newNode.level = parent.level + 1;
      // Inherit parent branch color if available
      if (parent.color) {
        newNode.color = parent.color;
      }
      parent.children.push(newNode);
      stack.push({ node: newNode, depth: bulletDepth });
      continue;
    }

    // If it's a continuation line or note text under a node (strip any leading '> ' prefixes)
    if (stack.length > 0 && trimmed.length > 0) {
      const cleanedNote = trimmed.replace(/^(?:>\s*)+/, '').trim();
      if (cleanedNote.length > 0) {
        const target = stack[stack.length - 1].node;
        const imgMatch = cleanedNote.match(/^!\[[^\]]*\]\(([^)]+)\)$/);
        const scheduleMatch = cleanedNote.match(
          /^<!--\s*ypmind:schedule\s+startDate=([^\s>]+)\s+workingDays=([^\s>]+)\s*-->$/
        );
        if (cleanedNote === '<!-- ypmind:inverted -->') {
          target.inverted = true;
        } else if (scheduleMatch) {
          const parsedStart = scheduleMatch[1] !== 'none' ? scheduleMatch[1] : undefined;
          const parsedDays = Number(scheduleMatch[2]);
          if (parsedStart && /^\d{4}-\d{2}-\d{2}$/.test(parsedStart)) {
            target.startDate = parsedStart;
          }
          if (!Number.isNaN(parsedDays) && parsedDays > 0) {
            target.workingDays = parsedDays;
          }
        } else if (imgMatch && imgMatch[1].trim()) {
          const tokenOrUrl = registerNodeImage(imgMatch[1].trim());
          if (!target.images) {
            target.images = [tokenOrUrl];
          } else if (!target.images.includes(tokenOrUrl)) {
            target.images.push(tokenOrUrl);
          }
        } else {
          if (!target.note) {
            target.note = cleanedNote;
          } else {
            target.note += '\n' + cleanedNote;
          }
        }
      }
    }
  }

  // Ensure root level is 0
  root.level = 0;
  fixNodeLevels(root, 0);
  recomputeScheduleHierarchy(root);
  return root;
}

export interface NodeScheduleInfo {
  startDate?: string;
  endDate?: string;
  workingDays?: number;
  isLeaf: boolean;
}

function parseIsoDateLocal(dateStr: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return null;
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calculate endDate (YYYY-MM-DD) from startDate (YYYY-MM-DD) and workingDays (number >= 1).
 * Counts Monday..Friday as working days. If startDate falls on Saturday/Sunday,
 * moves forward to the next Monday as Day 1.
 */
export function calculateWorkingEndDate(startDateStr: string, workingDays: number): string {
  const start = parseIsoDateLocal(startDateStr);
  if (!start) return startDateStr;
  const days = Math.max(1, Math.round(workingDays));
  const cur = new Date(start);

  // Move to Monday if starting on weekend
  if (cur.getDay() === 6) {
    cur.setDate(cur.getDate() + 2);
  } else if (cur.getDay() === 0) {
    cur.setDate(cur.getDate() + 1);
  }

  let remaining = days - 1;
  while (remaining > 0) {
    cur.setDate(cur.getDate() + 1);
    const day = cur.getDay();
    if (day !== 0 && day !== 6) {
      remaining--;
    }
  }
  return formatIsoDate(cur);
}

/**
 * Calculate the number of working days (Monday..Friday, inclusive) between
 * startDateStr ('YYYY-MM-DD') and endDateStr ('YYYY-MM-DD').
 * Returns at least 1 when both dates are valid ISO dates.
 */
export function calculateWorkingDaysBetween(
  startDateStr: string,
  endDateStr: string
): number | undefined {
  const start = parseIsoDateLocal(startDateStr);
  const end = parseIsoDateLocal(endDateStr);
  if (!start || !end) return undefined;
  if (end < start) return 1;

  const cur = new Date(start);
  let workingDays = 0;
  while (cur <= end) {
    const day = cur.getDay();
    if (day !== 0 && day !== 6) {
      workingDays++;
    }
    cur.setDate(cur.getDate() + 1);
  }
  return Math.max(1, workingDays);
}

/**
 * Returns true if the given node text contains markdown strikethrough (`~~...~~`)
 * or HTML strikethrough tags (`<s>`, `<strike>`, `<del>`).
 */
export function isStrikethroughText(text: string): boolean {
  if (!text) return false;
  return (
    /~~[\s\S]+?~~/.test(text) ||
    /<(s|strike|del)\b[^>]*>[\s\S]+?<\/\1>/i.test(text)
  );
}

const AUTO_SCHEDULE_NOTE_LINE_REGEX =
  /^(?:📅\s*)?(?:\d{4}-\d{2}-\d{2}(?:\s*~\s*\d{4}-\d{2}-\d{2})?|미지정)\s*(?:•|\||·)\s*(?:🕒\s*)?\d+일$/;

/**
 * Formats the schedule summary string (`YYYY-MM-DD ~ YYYY-MM-DD • N일`) displayed
 * in the node's "세부 설명 / 메모" (`node.note`) and on the mindmap canvas for both
 * leaf nodes and non-leaf nodes when both startDate and workingDays (> 0) are present.
 */
export function formatNodeScheduleSummary(info: NodeScheduleInfo): string | undefined {
  if (
    !info.startDate ||
    typeof info.workingDays !== 'number' ||
    info.workingDays <= 0
  ) {
    return undefined;
  }
  const periodPart = `${info.startDate} ~ ${info.endDate || info.startDate}`;
  const daysPart = `${info.workingDays}일`;
  return `${periodPart} • ${daysPart}`;
}

export const formatNonLeafScheduleSummary = formatNodeScheduleSummary;

function syncNodeScheduleNote(node: MindmapNode, info: NodeScheduleInfo): void {
  const existingLines = (node.note || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !AUTO_SCHEDULE_NOTE_LINE_REGEX.test(l));

  const summaryLine = formatNodeScheduleSummary(info);
  const nextLines = summaryLine ? [summaryLine, ...existingLines] : existingLines;
  node.note = nextLines.length > 0 ? nextLines.join('\n') : undefined;
}

/**
 * Recursively computes schedule (startDate = earliest start date among leaf descendants,
 * endDate = latest completion date calculated by adding each leaf's workingDays to its startDate,
 * workingDays = sum of workingDays of leaf descendants) for any non-leaf node,
 * and returns the computed schedule for the given node.
 * Leaf nodes without a valid workingDays (> 0) do not produce an active schedule display.
 */
export function getNodeScheduleInfo(node: MindmapNode): NodeScheduleInfo {
  if (!node.children || node.children.length === 0) {
    const validStart =
      node.startDate && /^\d{4}-\d{2}-\d{2}$/.test(node.startDate)
        ? node.startDate
        : undefined;
    const validDays =
      typeof node.workingDays === 'number' && node.workingDays > 0
        ? node.workingDays
        : undefined;
    return {
      startDate: validStart,
      endDate:
        validStart && validDays
          ? calculateWorkingEndDate(validStart, validDays)
          : undefined,
      workingDays: validDays,
      isLeaf: true,
    };
  }

  let earliestStart: string | undefined = undefined;
  let latestEnd: string | undefined = undefined;
  let totalWorkingDays = 0;
  let hasWorkingDays = false;

  const visit = (n: MindmapNode) => {
    if (!n.children || n.children.length === 0) {
      const hasValidDays =
        typeof n.workingDays === 'number' && n.workingDays > 0;
      if (!hasValidDays) {
        return;
      }
      totalWorkingDays += n.workingDays!;
      hasWorkingDays = true;

      if (n.startDate && /^\d{4}-\d{2}-\d{2}$/.test(n.startDate)) {
        if (!earliestStart || n.startDate < earliestStart) {
          earliestStart = n.startDate;
        }
        const leafEnd = calculateWorkingEndDate(n.startDate, n.workingDays!);
        if (!latestEnd || leafEnd > latestEnd) {
          latestEnd = leafEnd;
        }
      }
      return;
    }
    for (const child of n.children) {
      visit(child);
    }
  };

  visit(node);

  return {
    startDate: hasWorkingDays ? earliestStart : undefined,
    endDate: hasWorkingDays ? latestEnd : undefined,
    workingDays: hasWorkingDays ? totalWorkingDays : undefined,
    isLeaf: false,
  };
}

/**
 * Updates all non-leaf nodes in the tree so their `startDate`, `endDate`, `workingDays`,
 * and `note` reflect the earliest `startDate`, final completion `endDate`, and sum of
 * `workingDays` of their leaf descendants.
 */
export function recomputeScheduleHierarchy(node: MindmapNode): void {
  if (!node.children || node.children.length === 0) {
    const leafInfo = getNodeScheduleInfo(node);
    node.endDate = leafInfo.endDate;
    syncNodeScheduleNote(node, leafInfo);
    return;
  }
  node.children.forEach(recomputeScheduleHierarchy);
  const info = getNodeScheduleInfo(node);
  node.startDate = info.startDate;
  node.endDate = info.endDate;
  node.workingDays = info.workingDays;
  syncNodeScheduleNote(node, info);
}

/**
 * Returns local calendar date string in 'YYYY-MM-DD' format.
 */
export function getLocalTodayIso(referenceDate: Date | string = new Date()): string {
  if (typeof referenceDate === 'string') {
    const trimmed = referenceDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return formatIsoDate(parsed);
  }
  if (referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())) {
    return formatIsoDate(referenceDate);
  }
  return formatIsoDate(new Date());
}

/**
 * Returns true if the given node is a leaf node with a scheduled end date
 * strictly earlier than today (`endDate < today`) and is NOT marked completed
 * via strikethrough.
 */
export function isOverdueIncompleteLeaf(
  node: MindmapNode,
  options?: {
    referenceDate?: Date | string;
    ancestorCompleted?: boolean;
  }
): boolean {
  if (node.children && node.children.length > 0) return false;
  if (options?.ancestorCompleted || isStrikethroughText(node.text)) return false;

  const schedule = getNodeScheduleInfo(node);
  if (!schedule.isLeaf || !schedule.endDate) return false;

  const todayIso = getLocalTodayIso(options?.referenceDate);
  return schedule.endDate < todayIso;
}

/**
 * Collects IDs of all overdue incomplete leaf nodes in the mindmap tree.
 * A leaf node is overdue if its scheduled endDate is strictly before today
 * and neither the leaf nor any ancestor is marked completed with strikethrough.
 */
export function getOverdueLeafNodeIds(
  root: MindmapNode,
  referenceDate?: Date | string
): Set<string> {
  const todayIso = getLocalTodayIso(referenceDate);
  const overdueIds = new Set<string>();

  function traverse(node: MindmapNode, ancestorCompleted: boolean) {
    const selfCompleted = ancestorCompleted || isStrikethroughText(node.text);
    if (!node.children || node.children.length === 0) {
      if (
        !selfCompleted &&
        isOverdueIncompleteLeaf(node, {
          referenceDate: todayIso,
          ancestorCompleted: false,
        })
      ) {
        overdueIds.add(node.id);
      }
      return;
    }
    for (const child of node.children) {
      traverse(child, selfCompleted);
    }
  }

  traverse(root, false);
  return overdueIds;
}

/**
 * Ensure all levels in the tree reflect their actual depth
 */
export function fixNodeLevels(node: MindmapNode, currentLevel: number): void {
  node.level = currentLevel;
  node.children.forEach((child) => fixNodeLevels(child, currentLevel + 1));
}

function appendCleanNoteLines(
  lines: string[],
  note: string | undefined,
  images: string[] | undefined,
  prefix: string,
  inverted?: boolean,
  startDate?: string,
  workingDays?: number,
  isLeaf?: boolean
): void {
  if (note) {
    for (const rawLine of note.split(/\r?\n/)) {
      const cleaned = rawLine.trim().replace(/^(?:>\s*)+/, '').trim();
      if (cleaned) {
        lines.push(`${prefix}${cleaned}`);
      }
    }
  }
  if (images && images.length > 0) {
    images.forEach((imgSrc, idx) => {
      const token = registerNodeImage(imgSrc);
      if (token) {
        lines.push(`${prefix}![첨부 이미지 ${idx + 1}](${token})`);
      }
    });
  }
  if (inverted) {
    lines.push(`${prefix}<!-- ypmind:inverted -->`);
  }
  if (isLeaf && (startDate || (typeof workingDays === 'number' && workingDays > 0))) {
    const sVal = startDate && startDate.trim() ? startDate.trim() : 'none';
    const wVal = typeof workingDays === 'number' && workingDays > 0 ? String(workingDays) : '0';
    lines.push(`${prefix}<!-- ypmind:schedule startDate=${sVal} workingDays=${wVal} -->`);
  }
}

/**
 * Convert MindmapNode tree back to clean Markdown
 */
export function exportMindmapToMarkdown(root: MindmapNode): string {
  const lines: string[] = [];

  // Root as H1
  lines.push(`# ${root.text}`);
  appendCleanNoteLines(
    lines,
    root.note,
    root.images,
    '> ',
    root.inverted,
    root.startDate,
    root.workingDays,
    root.children.length === 0
  );
  lines.push('');

  function traverse(node: MindmapNode, depth: number) {
    for (const child of node.children) {
      const isChildLeaf = child.children.length === 0;
      if (depth === 1) {
        // H2 branch
        lines.push(`## ${child.text}`);
        appendCleanNoteLines(
          lines,
          child.note,
          child.images,
          '> ',
          child.inverted,
          child.startDate,
          child.workingDays,
          isChildLeaf
        );
        lines.push('');
      } else if (depth === 2 && child.children.length > 0) {
        // H3 sub-branch if it has children
        lines.push(`### ${child.text}`);
        appendCleanNoteLines(
          lines,
          child.note,
          child.images,
          '> ',
          child.inverted,
          child.startDate,
          child.workingDays,
          isChildLeaf
        );
        lines.push('');
      } else {
        // Bullet list with indentation
        const indentLevel = Math.max(0, depth - (depth > 2 ? 3 : 2));
        const indent = '  '.repeat(indentLevel);
        lines.push(`${indent}* ${child.text}`);
        appendCleanNoteLines(
          lines,
          child.note,
          child.images,
          `${indent}  > `,
          child.inverted,
          child.startDate,
          child.workingDays,
          isChildLeaf
        );
      }

      if (child.children.length > 0) {
        traverse(child, depth + 1);
      }
    }
  }

  traverse(root, 1);
  return lines.join('\n').trim() + '\n';
}

/**
 * Find node by ID
 */
export function findNodeById(root: MindmapNode, id: string): MindmapNode | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findNodeById(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * Find parent node and child index by child ID
 */
export function findParentNode(
  root: MindmapNode,
  id: string
): { parent: MindmapNode | null; index: number } {
  for (let i = 0; i < root.children.length; i++) {
    if (root.children[i].id === id) {
      return { parent: root, index: i };
    }
    const found = findParentNode(root.children[i], id);
    if (found.parent) return found;
  }
  return { parent: null, index: -1 };
}

/**
 * Add a child node
 */
export function addChildNode(
  root: MindmapNode,
  parentId: string,
  text: string = '새 하위 항목'
): { updatedRoot: MindmapNode; newId: string } {
  const cloned = cloneTree(root);
  const parent = findNodeById(cloned, parentId);
  const newId = generateId();

  if (parent) {
    const newNode: MindmapNode = {
      id: newId,
      text,
      level: parent.level + 1,
      children: [],
      color: parent.color || (parent.level === 0 ? BRANCH_COLORS[parent.children.length % BRANCH_COLORS.length] : undefined),
    };
    parent.children.push(newNode);
    parent.collapsed = false; // Expand parent when child added
    recomputeScheduleHierarchy(cloned);
  }

  return { updatedRoot: cloned, newId };
}

/**
 * Add a sibling node (after targetId)
 */
export function addSiblingNode(
  root: MindmapNode,
  targetId: string,
  text: string = '새 항목'
): { updatedRoot: MindmapNode; newId: string } {
  const cloned = cloneTree(root);
  const { parent, index } = findParentNode(cloned, targetId);
  const newId = generateId();

  if (parent && index !== -1) {
    const targetNode = parent.children[index];
    const newNode: MindmapNode = {
      id: newId,
      text,
      level: targetNode.level,
      children: [],
      color: targetNode.color,
    };
    parent.children.splice(index + 1, 0, newNode);
    recomputeScheduleHierarchy(cloned);
    return { updatedRoot: cloned, newId };
  } else if (targetId === cloned.id) {
    // If target is root, add as child
    return addChildNode(root, targetId, text);
  }

  return { updatedRoot: cloned, newId: targetId };
}

/**
 * Delete node by ID (cannot delete root)
 */
export function deleteNode(root: MindmapNode, targetId: string): MindmapNode {
  if (root.id === targetId) return root; // Cannot delete root
  const cloned = cloneTree(root);
  const { parent, index } = findParentNode(cloned, targetId);
  if (parent && index !== -1) {
    parent.children.splice(index, 1);
    recomputeScheduleHierarchy(cloned);
  }
  return cloned;
}

/**
 * Update text, note, attached images, and/or schedule of node
 */
export function updateNodeText(
  root: MindmapNode,
  targetId: string,
  newText: string,
  note?: string,
  images?: string[],
  schedule?: { startDate?: string; workingDays?: number }
): MindmapNode {
  const cloned = cloneTree(root);
  const node = findNodeById(cloned, targetId);
  if (node) {
    node.text = newText;
    if (note !== undefined) {
      const cleanedNote = note
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/^(?:>\s*)+/, '').trim())
        .filter(Boolean)
        .join('\n');
      node.note = cleanedNote || undefined;
    }
    if (images !== undefined) {
      const registered = images.map((src) => registerNodeImage(src)).filter(Boolean);
      node.images = registered.length > 0 ? registered : undefined;
    }
    if (schedule !== undefined && (!node.children || node.children.length === 0)) {
      const sDate = schedule.startDate?.trim();
      node.startDate = sDate && /^\d{4}-\d{2}-\d{2}$/.test(sDate) ? sDate : undefined;
      const wDays = Number(schedule.workingDays);
      node.workingDays = !Number.isNaN(wDays) && wDays > 0 ? wDays : undefined;
    }
    recomputeScheduleHierarchy(cloned);
  }
  return cloned;
}

/**
 * Toggle collapse state
 */
export function toggleNodeCollapse(root: MindmapNode, targetId: string): MindmapNode {
  const cloned = cloneTree(root);
  const node = findNodeById(cloned, targetId);
  if (node) {
    node.collapsed = !node.collapsed;
  }
  return cloned;
}

/**
 * Move node up or down among siblings
 */
export function moveNodeOrder(
  root: MindmapNode,
  targetId: string,
  direction: 'up' | 'down'
): MindmapNode {
  const cloned = cloneTree(root);
  const { parent, index } = findParentNode(cloned, targetId);
  if (!parent || index === -1) return root;

  const targetIdx = direction === 'up' ? index - 1 : index + 1;
  if (targetIdx < 0 || targetIdx >= parent.children.length) return root;

  const [moved] = parent.children.splice(index, 1);
  parent.children.splice(targetIdx, 0, moved);
  return cloned;
}

/**
 * Promote node: move one level up (become sibling of current parent)
 */
export function promoteNode(root: MindmapNode, targetId: string): MindmapNode {
  const cloned = cloneTree(root);
  const { parent: currentParent, index } = findParentNode(cloned, targetId);
  if (!currentParent || currentParent.id === cloned.id) return root; // Already under root or root itself

  const { parent: grandParent, index: parentIndex } = findParentNode(cloned, currentParent.id);
  if (!grandParent) return root;

  const [nodeToPromote] = currentParent.children.splice(index, 1);
  // Insert right after the parent
  grandParent.children.splice(parentIndex + 1, 0, nodeToPromote);
  fixNodeLevels(cloned, 0);
  recomputeScheduleHierarchy(cloned);
  return cloned;
}

/**
 * Demote node: become child of previous sibling
 */
export function demoteNode(root: MindmapNode, targetId: string): MindmapNode {
  const cloned = cloneTree(root);
  const { parent, index } = findParentNode(cloned, targetId);
  if (!parent || index <= 0) return root; // Cannot demote first sibling

  const previousSibling = parent.children[index - 1];
  const [nodeToDemote] = parent.children.splice(index, 1);
  previousSibling.children.push(nodeToDemote);
  previousSibling.collapsed = false;
  fixNodeLevels(cloned, 0);
  recomputeScheduleHierarchy(cloned);
  return cloned;
}

/**
 * Reparent node: drag and drop support
 */
export function reparentNode(
  root: MindmapNode,
  sourceId: string,
  targetParentId: string,
  targetIndex?: number
): MindmapNode {
  if (sourceId === targetParentId || sourceId === root.id) return root;
  const cloned = cloneTree(root);

  // Prevent dragging a node into its own descendant!
  const sourceNode = findNodeById(cloned, sourceId);
  if (!sourceNode) return root;
  if (findNodeById(sourceNode, targetParentId)) {
    return root; // Target is descendant of source
  }

  // Remove source from current parent
  const { parent: oldParent, index: oldIndex } = findParentNode(cloned, sourceId);
  if (!oldParent) return root;
  const [draggedNode] = oldParent.children.splice(oldIndex, 1);

  // Add to target parent
  const targetParent = findNodeById(cloned, targetParentId);
  if (!targetParent) return root;

  if (targetIndex !== undefined && targetIndex >= 0 && targetIndex <= targetParent.children.length) {
    targetParent.children.splice(targetIndex, 0, draggedNode);
  } else {
    targetParent.children.push(draggedNode);
  }
  targetParent.collapsed = false;

  fixNodeLevels(cloned, 0);
  recomputeScheduleHierarchy(cloned);
  return cloned;
}

export type DropPosition = 'before' | 'after' | 'inside';

/**
 * Determine whether nodeA appears before nodeB in preorder traversal of root.
 */
function isNodeBeforeInTree(root: MindmapNode, nodeAId: string, nodeBId: string): boolean {
  let foundA = false;
  let result = false;

  function traverse(node: MindmapNode): boolean {
    if (node.id === nodeAId) {
      foundA = true;
    } else if (node.id === nodeBId) {
      result = foundA;
      return true;
    }
    for (const child of node.children) {
      if (traverse(child)) return true;
    }
    return false;
  }

  traverse(root);
  return result;
}

/**
 * Resolve drop position ('before' | 'after' | 'inside') based on source/target node levels
 * and the cursor's relative vertical position (0..1) within the target node.
 * - For nodes at the SAME level, defaults to same-level reordering ('before' or 'after').
 * - For nodes at DIFFERENT levels, top/bottom 25% reorders at target's level, center 50% nests 'inside'.
 */
export function resolveDropPosition(
  root: MindmapNode,
  sourceId: string,
  targetId: string,
  relativeY: number
): DropPosition {
  if (!sourceId || !targetId || sourceId === targetId) return 'inside';
  const sourceNode = findNodeById(root, sourceId);
  const targetNode = findNodeById(root, targetId);
  if (!sourceNode || !targetNode || targetNode.level === 0) {
    return 'inside';
  }

  // Same level: prioritize reordering among same-level nodes
  if (sourceNode.level === targetNode.level) {
    if (relativeY < 0.35) return 'before';
    if (relativeY > 0.65) return 'after';
    return isNodeBeforeInTree(root, sourceId, targetId) ? 'after' : 'before';
  }

  // Different levels: top/bottom edge reorders as sibling, center nests as child
  if (relativeY < 0.25) return 'before';
  if (relativeY > 0.75) return 'after';
  return 'inside';
}

/**
 * Reorder a node before/after a target node (same level) or move it inside as a child.
 */
export function moveOrReorderNode(
  root: MindmapNode,
  sourceId: string,
  targetId: string,
  position: DropPosition
): MindmapNode {
  if (sourceId === targetId || sourceId === root.id) return root;
  const cloned = cloneTree(root);

  const sourceNode = findNodeById(cloned, sourceId);
  if (!sourceNode) return root;

  // Prevent moving a node into or relative to its own descendant
  if (findNodeById(sourceNode, targetId)) {
    return root;
  }

  if (position === 'inside' || targetId === cloned.id) {
    return reparentNode(root, sourceId, targetId);
  }

  // Remove source node from its current parent first
  const { parent: oldParent, index: oldIndex } = findParentNode(cloned, sourceId);
  if (!oldParent || oldIndex === -1) return root;
  const [draggedNode] = oldParent.children.splice(oldIndex, 1);

  // Locate target node and its parent after removal so targetIndex is exact
  const { parent: targetParent, index: targetIndex } = findParentNode(cloned, targetId);
  if (!targetParent || targetIndex === -1) return root;

  const insertIndex = position === 'before' ? targetIndex : targetIndex + 1;
  targetParent.children.splice(insertIndex, 0, draggedNode);
  targetParent.collapsed = false;

  fixNodeLevels(cloned, 0);
  recomputeScheduleHierarchy(cloned);
  return cloned;
}

/**
 * Returns the ID of the nearest visible ancestor of targetId (or targetId itself if it is currently visible).
 * If targetId is not found in the tree, returns root.id.
 */
export function findNearestVisibleNodeId(
  root: MindmapNode,
  targetId: string | null | undefined
): string {
  if (!targetId) return root.id;

  let visibleResult: string | null = null;

  function traverse(
    node: MindmapNode,
    firstCollapsedAncestorId: string | null
  ): boolean {
    if (node.id === targetId) {
      visibleResult = firstCollapsedAncestorId || node.id;
      return true;
    }
    const nextCollapsedAncestorId =
      firstCollapsedAncestorId || (node.collapsed ? node.id : null);
    for (const child of node.children) {
      if (traverse(child, nextCollapsedAncestorId)) {
        return true;
      }
    }
    return false;
  }

  traverse(root, null);
  return visibleResult || root.id;
}

/**
 * Expand or collapse all nodes in the tree
 */
export function setAllCollapsed(root: MindmapNode, collapsed: boolean): MindmapNode {
  const cloned = cloneTree(root);
  function apply(node: MindmapNode) {
    if (node.level === 0) {
      node.collapsed = false;
    } else if (node.level > 0 && node.children.length > 0) {
      node.collapsed = collapsed;
    }
    node.children.forEach(apply);
  }
  apply(cloned);
  return cloned;
}

/**
 * Expand tree nodes up to a specific hierarchy level (targetLevel) and collapse deeper levels.
 * For example, targetLevel = 1 shows Root (level 0) and Level 1 branches;
 * targetLevel = 2 shows Root, Level 1, and Level 2 nodes while collapsing Level 3+.
 */
export function expandToLevel(root: MindmapNode, targetLevel: number): MindmapNode {
  const normalizedLevel = Math.max(0, Math.floor(targetLevel));
  const cloned = cloneTree(root);
  function apply(node: MindmapNode) {
    if (node.children.length > 0) {
      node.collapsed = node.level >= normalizedLevel;
    } else {
      node.collapsed = false;
    }
    node.children.forEach(apply);
  }
  apply(cloned);
  return cloned;
}

/**
 * Calculate node count and max depth
 */
export function countNodes(root: MindmapNode): { total: number; maxDepth: number } {
  let total = 0;
  let maxDepth = 0;

  function count(node: MindmapNode, depth: number) {
    total++;
    if (depth > maxDepth) maxDepth = depth;
    for (const child of node.children) {
      count(child, depth + 1);
    }
  }

  count(root, 0);
  return { total, maxDepth };
}

/**
 * Search nodes whose text or note contains the query string (case-insensitive).
 */
export function searchNodes(root: MindmapNode, query: string): MindmapNode[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  const matches: MindmapNode[] = [];

  function traverse(node: MindmapNode) {
    const cleanText = node.text.replace(/\*\*/g, '').toLowerCase();
    const cleanNote = (node.note || '').toLowerCase();
    if (cleanText.includes(normalized) || cleanNote.includes(normalized)) {
      matches.push(node);
    }
    for (const child of node.children) {
      traverse(child);
    }
  }

  traverse(root);
  return matches;
}

/**
 * Ensure all ancestor branches leading to any node in targetIds are expanded (collapsed = false)
 * so matched nodes are visible on the mindmap canvas.
 */
export function expandAncestorsOfNodes(
  root: MindmapNode,
  targetIds: Set<string>
): MindmapNode {
  if (targetIds.size === 0) return root;
  const cloned = cloneTree(root);

  function markAndExpand(node: MindmapNode): boolean {
    let hasMatchedDescendant = false;
    for (const child of node.children) {
      if (markAndExpand(child)) {
        hasMatchedDescendant = true;
      }
    }
    if (hasMatchedDescendant) {
      node.collapsed = false;
    }
    return targetIds.has(node.id) || hasMatchedDescendant;
  }

  markAndExpand(cloned);
  return cloned;
}

export interface MarkdownAnalysisResult {
  title: string;
  totalNodes: number;
  maxDepth: number;
  h2Count: number;
  h3Count: number;
  bulletCount: number;
  lineCount: number;
  root: MindmapNode;
}

/**
 * Analyze a .md file's raw markdown content, extracting structural statistics
 * and the parsed MindmapNode hierarchy.
 */
export function analyzeMarkdownStructure(markdown: string): MarkdownAnalysisResult {
  const lines = markdown.split('\n');
  let h2Count = 0;
  let h3Count = 0;
  let bulletCount = 0;
  let lineCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    lineCount++;

    if (/^##\s+/.test(trimmed)) {
      h2Count++;
    } else if (/^#{3,6}\s+/.test(trimmed)) {
      h3Count++;
    } else if (/^([*+-]|\d+\.)\s+/.test(trimmed)) {
      bulletCount++;
    }
  }

  const root = parseMarkdownToMindmap(markdown);
  const { total, maxDepth } = countNodes(root);
  const cleanTitle = root.text.replace(/^[#\s🧠]+/, '').replace(/\*\*/g, '').trim() || '마인드맵';

  return {
    title: cleanTitle,
    totalNodes: total,
    maxDepth,
    h2Count,
    h3Count,
    bulletCount,
    lineCount,
    root,
  };
}

export interface MarkdownNodeLocation {
  lineIndex: number; // 0-based start line index
  endLineIndex: number; // 0-based end line index (including note lines)
  startOffset: number; // character offset of start of line
  endOffset: number; // character offset of end of node section
}

/**
 * Locate the exact line and character range in a Markdown string corresponding
 * to a specific MindmapNode ID (using pre-order tree position + text matching).
 */
export function findNodeLocationInMarkdown(
  root: MindmapNode,
  targetNodeId: string,
  markdown: string
): MarkdownNodeLocation | null {
  if (!targetNodeId || !markdown) return null;

  const orderedNodes: MindmapNode[] = [];
  function collectPreOrder(node: MindmapNode) {
    orderedNodes.push(node);
    for (const child of node.children) {
      collectPreOrder(child);
    }
  }
  collectPreOrder(root);

  const targetPreOrderIdx = orderedNodes.findIndex((n) => n.id === targetNodeId);
  if (targetPreOrderIdx === -1) return null;
  const targetNode = orderedNodes[targetPreOrderIdx];
  const normalizeText = (s: string) => s.replace(/\*\*/g, '').trim();
  const targetCleanText = normalizeText(targetNode.text);

  const rawLines = markdown.split('\n');
  const lineStartOffsets: number[] = [];
  let runningOffset = 0;
  for (let i = 0; i < rawLines.length; i++) {
    lineStartOffsets.push(runningOffset);
    runningOffset += rawLines[i].length + 1; // +1 for '\n'
  }

  interface ParsedEntry extends MarkdownNodeLocation {
    cleanText: string;
  }

  const entries: ParsedEntry[] = [];
  let hasExplicitH1 = false;

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const headingMatch = rawLine.match(/^(#{1,6})\s+(.+)$/);
    const bulletMatch = !headingMatch
      ? rawLine.match(/^(\s*)([*+-]|\d+\.)\s+(.+)$/)
      : null;

    if (headingMatch || bulletMatch) {
      if (headingMatch && headingMatch[1].length === 1 && entries.length === 0) {
        hasExplicitH1 = true;
      }
      const rawText = headingMatch ? headingMatch[2].trim() : bulletMatch![3].trim();
      let endLine = i;
      // Include immediately following note / continuation lines (e.g. "> ...")
      while (endLine + 1 < rawLines.length) {
        const nextRaw = rawLines[endLine + 1];
        const nextTrimmed = nextRaw.trim();
        if (!nextTrimmed) break;
        if (/^(#{1,6})\s+/.test(nextRaw) || /^(\s*)([*+-]|\d+\.)\s+/.test(nextRaw)) {
          break;
        }
        endLine++;
      }

      const startOffset = lineStartOffsets[i];
      const endOffset = lineStartOffsets[endLine] + rawLines[endLine].length;
      entries.push({
        lineIndex: i,
        endLineIndex: endLine,
        startOffset,
        endOffset,
        cleanText: normalizeText(rawText),
      });
    }
  }

  if (entries.length === 0) return null;

  // If markdown has no explicit H1 root heading, orderedNodes[0] is synthetic root
  const expectedEntryIdx = hasExplicitH1
    ? targetPreOrderIdx
    : Math.max(0, targetPreOrderIdx - 1);

  if (
    expectedEntryIdx >= 0 &&
    expectedEntryIdx < entries.length &&
    entries[expectedEntryIdx].cleanText === targetCleanText
  ) {
    const { lineIndex, endLineIndex, startOffset, endOffset } =
      entries[expectedEntryIdx];
    return { lineIndex, endLineIndex, startOffset, endOffset };
  }

  // Fallback: find the matching text entry closest to expectedEntryIdx
  let bestMatch: ParsedEntry | null = null;
  let bestDistance = Infinity;
  entries.forEach((entry, idx) => {
    if (entry.cleanText === targetCleanText) {
      const dist = Math.abs(idx - expectedEntryIdx);
      if (dist < bestDistance) {
        bestDistance = dist;
        bestMatch = entry;
      }
    }
  });

  if (bestMatch) {
    const { lineIndex, endLineIndex, startOffset, endOffset } =
      bestMatch as ParsedEntry;
    return { lineIndex, endLineIndex, startOffset, endOffset };
  }

  // Secondary fallback: clamp expectedEntryIdx
  const clamped = entries[Math.min(entries.length - 1, Math.max(0, expectedEntryIdx))];
  return {
    lineIndex: clamped.lineIndex,
    endLineIndex: clamped.endLineIndex,
    startOffset: clamped.startOffset,
    endOffset: clamped.endOffset,
  };
}

/**
 * Convert Markdown string (with **bold**, ~~strikethrough~~ syntax and newlines) into safe HTML
 * for rendering inside a rich contentEditable field.
 */
export function markdownToBoldHtml(md: string): string {
  if (!md) return '';
  const escaped = md
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const withRich = escaped
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>');
  return withRich.replace(/\r?\n/g, '<br>');
}

/**
 * Serialize a rich contentEditable DOM node back to Markdown
 * (converting <b>/<strong> to **...** and <s>/<strike>/<del>/line-through to ~~...~~).
 */
export function serializeDomNodeToMarkdown(
  node: Node,
  insideBold: boolean = false,
  insideStrike: boolean = false
): string {
  if (node.nodeType === 3) {
    // TEXT_NODE
    return node.textContent || '';
  }
  if (node.nodeType !== 1) {
    // Not ELEMENT_NODE
    return '';
  }
  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (tag === 'BR') {
    return '\n';
  }

  const styleWeight = el.style?.fontWeight || '';
  const isBoldElement =
    tag === 'B' ||
    tag === 'STRONG' ||
    styleWeight === 'bold' ||
    Number(styleWeight) >= 600;

  const textDeco = `${el.style?.textDecoration || ''} ${el.style?.textDecorationLine || ''}`;
  const isStrikeElement =
    tag === 'S' ||
    tag === 'STRIKE' ||
    tag === 'DEL' ||
    textDeco.includes('line-through');

  const nextInsideBold = insideBold || isBoldElement;
  const nextInsideStrike = insideStrike || isStrikeElement;
  let inner = '';
  el.childNodes.forEach((child) => {
    inner += serializeDomNodeToMarkdown(child, nextInsideBold, nextInsideStrike);
  });

  const wrapLinesWithMarker = (content: string, marker: string): string => {
    const leadingMatch = content.match(/^(\s*)/);
    const trailingMatch = content.match(/(\s*)$/);
    const leading = leadingMatch ? leadingMatch[1] : '';
    const trailing = trailingMatch ? trailingMatch[1] : '';
    const core = content.slice(leading.length, content.length - trailing.length);
    if (!core) return content;
    const wrappedCore = core
      .split('\n')
      .map((line) => (line.trim() ? `${marker}${line}${marker}` : line))
      .join('\n');
    return `${leading}${wrappedCore}${trailing}`;
  };

  let result = inner;
  if (isStrikeElement && !insideStrike && result.length > 0) {
    result = wrapLinesWithMarker(result, '~~');
  }
  if (isBoldElement && !insideBold && result.length > 0) {
    result = wrapLinesWithMarker(result, '**');
  }
  if ((isStrikeElement && !insideStrike) || (isBoldElement && !insideBold)) {
    return result;
  }

  if (tag === 'DIV' || tag === 'P') {
    const prev = el.previousSibling;
    const needsLeadingNewline =
      prev !== null &&
      !(
        prev.nodeType === 1 &&
        (prev as HTMLElement).tagName.toUpperCase() === 'BR'
      );
    return (needsLeadingNewline ? '\n' : '') + inner;
  }

  return inner;
}

/**
 * Toggle a symmetric Markdown inline marker (e.g. '**' or '~~') around the given
 * [selectionStart, selectionEnd] range in a plain string.
 */
function toggleMarkdownMarkerInRange(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  marker: string
): { text: string; selectionStart: number; selectionEnd: number } {
  if (selectionStart === selectionEnd) {
    return { text: value, selectionStart, selectionEnd };
  }

  const mLen = marker.length;
  const selected = value.slice(selectionStart, selectionEnd);

  // Case 1: Selection itself starts and ends with marker
  if (
    selected.length >= mLen * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    const unwrapped = selected.slice(mLen, -mLen);
    const nextText =
      value.slice(0, selectionStart) + unwrapped + value.slice(selectionEnd);
    return {
      text: nextText,
      selectionStart,
      selectionEnd: selectionStart + unwrapped.length,
    };
  }

  // Case 2: Selection is immediately surrounded by marker
  if (
    selectionStart >= mLen &&
    value.slice(selectionStart - mLen, selectionStart) === marker &&
    value.slice(selectionEnd, selectionEnd + mLen) === marker
  ) {
    const nextText =
      value.slice(0, selectionStart - mLen) +
      selected +
      value.slice(selectionEnd + mLen);
    return {
      text: nextText,
      selectionStart: selectionStart - mLen,
      selectionEnd: selectionEnd - mLen,
    };
  }

  // Case 3: Wrap selected text in marker (preserving leading/trailing spaces outside marker)
  const leadingSpaces = selected.match(/^(\s*)/)?.[1] || '';
  const trailingSpaces = selected.match(/(\s*)$/)?.[1] || '';
  const core = selected.slice(
    leadingSpaces.length,
    selected.length - trailingSpaces.length
  );
  if (!core) {
    return { text: value, selectionStart, selectionEnd };
  }

  const wrapped = `${leadingSpaces}${marker}${core}${marker}${trailingSpaces}`;
  const nextText =
    value.slice(0, selectionStart) + wrapped + value.slice(selectionEnd);
  return {
    text: nextText,
    selectionStart: selectionStart + leadingSpaces.length,
    selectionEnd: selectionStart + leadingSpaces.length + core.length + mLen * 2,
  };
}

/**
 * Toggle Markdown **bold** around the given [selectionStart, selectionEnd] range
 * in a plain string, returning the updated text and new selection range.
 */
export function toggleMarkdownBoldInRange(
  value: string,
  selectionStart: number,
  selectionEnd: number
): { text: string; selectionStart: number; selectionEnd: number } {
  return toggleMarkdownMarkerInRange(value, selectionStart, selectionEnd, '**');
}

/**
 * Toggle Markdown ~~strikethrough~~ around the given [selectionStart, selectionEnd] range
 * in a plain string, returning the updated text and new selection range.
 */
export function toggleMarkdownStrikethroughInRange(
  value: string,
  selectionStart: number,
  selectionEnd: number
): { text: string; selectionStart: number; selectionEnd: number } {
  return toggleMarkdownMarkerInRange(value, selectionStart, selectionEnd, '~~');
}

/**
 * Toggle a node's dark/inverted appearance (black background with white text).
 */
export function toggleNodeInverted(root: MindmapNode, targetId: string): MindmapNode {
  const newRoot = cloneTree(root);
  const target = findNodeById(newRoot, targetId);
  if (target) {
    target.inverted = !target.inverted;
  }
  return newRoot;
}

/**
 * Toggle ~~strikethrough~~ across a node's title text.
 */
export function toggleNodeStrikethrough(root: MindmapNode, targetId: string): MindmapNode {
  const newRoot = cloneTree(root);
  const target = findNodeById(newRoot, targetId);
  if (target && target.text.length > 0) {
    if (isStrikethroughText(target.text)) {
      target.text = target.text
        .replace(/~~/g, '')
        .replace(/<\/?(?:s|strike|del)\b[^>]*>/gi, '');
    } else {
      target.text = toggleMarkdownStrikethroughInRange(
        target.text,
        0,
        target.text.length
      ).text;
    }
  }
  return newRoot;
}

export type RightClickGestureAction = 'child' | 'sibling' | null;

/**
 * Determine whether a right-click mouse drag gesture corresponds to
 * adding a child node (horizontal movement) or sibling node (vertical movement).
 */
export function resolveRightClickGestureDirection(
  dx: number,
  dy: number,
  threshold: number = 24
): RightClickGestureAction {
  const distance = Math.hypot(dx, dy);
  if (distance < threshold) return null;
  return Math.abs(dx) >= Math.abs(dy) ? 'child' : 'sibling';
}

/**
 * Result of parsing a mindmap JSON file (.last_mindmap.json, Structured JSON, or Node Tree)
 */
export interface ParsedMindmapJsonResult {
  root: MindmapNode;
  markdown: string;
  documentTitle: string;
  title: string;
  formatType: 'last_mindmap' | 'structured_json' | 'mindmap_tree';
  imageStore?: Record<string, string>;
  stats: {
    total: number;
    maxDepth: number;
  };
  imageCount: number;
}

/**
 * Converts a structured JSON node or generic JSON node tree into a typed MindmapNode.
 */
function convertJsonNodeToMindmapNode(raw: any, currentLevel: number = 0): MindmapNode {
  const id = typeof raw?.id === 'string' && raw.id ? raw.id : generateId();
  const text =
    typeof raw?.text === 'string'
      ? raw.text
      : typeof raw?.cleanText === 'string'
      ? raw.cleanText
      : '새 노드';
  const level = typeof raw?.level === 'number' ? raw.level : currentLevel;
  const collapsed = Boolean(raw?.collapsed);
  const color = typeof raw?.color === 'string' ? raw.color : undefined;
  const note = typeof raw?.note === 'string' ? raw.note : undefined;
  const images = Array.isArray(raw?.images) ? raw.images.map(String) : undefined;

  const rawChildren = Array.isArray(raw?.children) ? raw.children : [];
  const children = rawChildren.map((child: any) =>
    convertJsonNodeToMindmapNode(child, level + 1)
  );
  const startDate =
    typeof raw?.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate)
      ? raw.startDate
      : undefined;
  const workingDays =
    typeof raw?.workingDays === 'number' && raw.workingDays > 0
      ? raw.workingDays
      : undefined;

  return {
    id,
    text,
    level,
    collapsed,
    ...(color ? { color } : {}),
    ...(note ? { note } : {}),
    ...(images ? { images } : {}),
    ...(startDate ? { startDate } : {}),
    ...(workingDays ? { workingDays } : {}),
    children,
  };
}

/**
 * Parses and validates mindmap JSON formats, supporting:
 * 1. `.last_mindmap.json` / workspace backup: `{ markdown: string, documentTitle?: string, imageStore?: Record<string, string>, savedAt?: string }`
 * 2. `StructuredMindmapJson` (`format: 'YPmind-Mindmap-JSON'`): `{ format, title, root: StructuredJsonNode, ... }`
 * 3. Generic MindmapNode JSON: `{ root: MindmapNode }` or direct root node `{ id, text, children }`
 */
export function parseMindmapJson(rawInput: string | object): ParsedMindmapJsonResult {
  let data: any;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      throw new Error('JSON 내용이 비어 있습니다.');
    }
    try {
      data = JSON.parse(trimmed);
    } catch (e: any) {
      throw new Error(`유효한 JSON 형식이 아닙니다: ${e.message || '파싱 실패'}`);
    }
  } else {
    data = rawInput;
  }

  if (!data || typeof data !== 'object') {
    throw new Error('유효한 JSON 객체가 아닙니다.');
  }

  // Format 1: .last_mindmap.json format with a markdown string
  if (typeof data.markdown === 'string' && data.markdown.trim()) {
    const parsedRoot = parseMarkdownToMindmap(data.markdown);
    const documentTitle =
      (typeof data.documentTitle === 'string' && data.documentTitle.trim()) ||
      (typeof data.title === 'string' && data.title.trim()) ||
      (parsedRoot.text ? parsedRoot.text.replace(/^[#\s🧠]+/, '').trim() : '마인드맵');
    const imageStore =
      data.imageStore && typeof data.imageStore === 'object'
        ? (data.imageStore as Record<string, string>)
        : undefined;

    const stats = countNodes(parsedRoot);
    const tokens = collectImageTokens(parsedRoot);
    const storeCount = imageStore ? Object.keys(imageStore).length : 0;
    const imageCount = Math.max(tokens.length, storeCount);

    return {
      root: parsedRoot,
      markdown: data.markdown,
      documentTitle,
      title: documentTitle,
      formatType: 'last_mindmap',
      imageStore,
      stats,
      imageCount,
    };
  }

  // Format 2: StructuredMindmapJson or object containing a root node
  const rootCandidate = data.root || (data.id && (data.text || data.children) ? data : null);
  if (rootCandidate && typeof rootCandidate === 'object') {
    const parsedRoot = convertJsonNodeToMindmapNode(rootCandidate, 0);
    recomputeScheduleHierarchy(parsedRoot);
    const generatedMarkdown = exportMindmapToMarkdown(parsedRoot);
    const documentTitle =
      (typeof data.title === 'string' && data.title.trim()) ||
      (typeof data.documentTitle === 'string' && data.documentTitle.trim()) ||
      (parsedRoot.text ? parsedRoot.text.replace(/^[#\s🧠]+/, '').trim() : '마인드맵');
    const imageStore =
      data.imageStore && typeof data.imageStore === 'object'
        ? (data.imageStore as Record<string, string>)
        : undefined;

    const stats = countNodes(parsedRoot);
    const tokens = collectImageTokens(parsedRoot);
    const storeCount = imageStore ? Object.keys(imageStore).length : 0;
    const imageCount = Math.max(tokens.length, storeCount);

    return {
      root: parsedRoot,
      markdown: generatedMarkdown,
      documentTitle,
      title: documentTitle,
      formatType: data.format === 'YPmind-Mindmap-JSON' ? 'structured_json' : 'mindmap_tree',
      imageStore,
      stats,
      imageCount,
    };
  }

  throw new Error(
    '지원되지 않는 마인드맵 JSON 형식입니다. .last_mindmap.json({ markdown }) 또는 구조화 JSON({ root }) 파일이어야 합니다.'
  );
}

/**
 * Preserves collapsed states from existingRoot to newRoot when markdown is updated or reapplied from the editor.
 */
export function transferCollapsedStates(
  oldRoot: MindmapNode,
  newRoot: MindmapNode
): MindmapNode {
  const pathToCollapsed = new Map<string, boolean>();
  const levelTextToCollapsed = new Map<string, boolean>();

  const buildKeys = (node: MindmapNode, pathSegments: string[]) => {
    const currentPath = [...pathSegments, node.text.trim()];
    const pathKey = currentPath.join(' > ');
    const levelKey = `${node.level}:::${node.text.trim()}`;

    if (node.collapsed !== undefined) {
      pathToCollapsed.set(pathKey, Boolean(node.collapsed));
      levelTextToCollapsed.set(levelKey, Boolean(node.collapsed));
    }

    node.children.forEach((child) => buildKeys(child, currentPath));
  };

  buildKeys(oldRoot, []);

  const applyKeys = (node: MindmapNode, pathSegments: string[]) => {
    const currentPath = [...pathSegments, node.text.trim()];
    const pathKey = currentPath.join(' > ');
    const levelKey = `${node.level}:::${node.text.trim()}`;

    if (pathToCollapsed.has(pathKey)) {
      node.collapsed = pathToCollapsed.get(pathKey);
    } else if (levelTextToCollapsed.has(levelKey)) {
      node.collapsed = levelTextToCollapsed.get(levelKey);
    }

    node.children.forEach((child) => applyKeys(child, currentPath));
  };

  applyKeys(newRoot, []);
  return newRoot;
}

/**
 * Finds a matching node ID in newRoot corresponding to oldSelectedId in oldRoot.
 */
export function findMatchingNodeId(
  oldRoot: MindmapNode,
  oldSelectedId: string | null,
  newRoot: MindmapNode
): string | null {
  if (!oldSelectedId) return null;
  const oldNode = findNodeById(oldRoot, oldSelectedId);
  if (!oldNode) return null;

  if (findNodeById(newRoot, oldSelectedId)) return oldSelectedId;

  let foundId: string | null = null;
  const walk = (node: MindmapNode) => {
    if (foundId) return;
    if (node.level === oldNode.level && node.text.trim() === oldNode.text.trim()) {
      foundId = node.id;
      return;
    }
    node.children.forEach(walk);
  };
  walk(newRoot);
  return foundId;
}



