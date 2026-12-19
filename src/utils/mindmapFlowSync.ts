/**
 * YPmind - Flow JSON -> Mindmap (.md) Sync Engine
 *
 * Imports a Flow JSON file (`default_flow_*.json`, edited in PMBOK Flow / flow.html)
 * and applies task updates (completion strikethrough, startDate/workingDays schedule,
 * title edits, and optional newly added Flow tasks) back onto a YPmind MindmapNode tree
 * while preserving all existing hierarchy, memos, bold styling, images, and non-scheduled nodes.
 */

import {
  MindmapNode,
  BRANCH_COLORS,
  cloneTree,
  generateId,
  fixNodeLevels,
  recomputeScheduleHierarchy,
  exportMindmapToMarkdown,
  calculateWorkingEndDate,
  calculateWorkingDaysBetween,
  isStrikethroughText,
  toggleMarkdownStrikethroughInRange,
  getNodeScheduleInfo,
} from './mindmapParser.ts';
import type {
  FlowJsonMember,
  FlowJsonWeek,
  FlowJsonTask,
} from './mindmapExporters.ts';
import { getCleanRootTitle, stripMarkdownBold } from './mindmapExporters.ts';

export interface FlowSyncTaskInput {
  id?: string;
  memberId?: string;
  weekId?: string;
  order?: number;
  title: string;
  completed?: boolean;
  startDate?: string;
  endDate?: string;
}

export interface ParsedFlowJson {
  members: FlowJsonMember[];
  weeks: FlowJsonWeek[];
  tasks: FlowSyncTaskInput[];
}

export type FlowSyncItemStatus = 'updated' | 'added' | 'unchanged' | 'unmatched';

export type FlowSyncChangeKind =
  | 'completed'
  | 'reopened'
  | 'schedule'
  | 'title'
  | 'added';

export interface FlowSyncChangeDetail {
  kind: FlowSyncChangeKind;
  summary: string;
}

export interface FlowSyncItemReport {
  taskIndex: number;
  taskId?: string;
  taskTitle: string;
  memberId?: string;
  status: FlowSyncItemStatus;
  matchedNodeId?: string;
  matchedParentTitle?: string;
  matchedNodeTextBefore?: string;
  matchedNodeTextAfter?: string;
  changes: FlowSyncChangeDetail[];
  startDate?: string;
  endDate?: string;
  workingDays?: number;
  completed: boolean;
}

export interface FlowSyncOptions {
  /** When true, Flow tasks that do not match an existing leaf are added as new nodes. Default: true */
  addUnmatchedTasks?: boolean;
  /** Optional Flow member ID filter ('__all__' or omitted = auto-match root title if multiple members exist, else all) */
  memberIdFilter?: string;
}

export interface FlowSyncResult {
  updatedRoot: MindmapNode;
  markdown: string;
  members: FlowJsonMember[];
  selectedMemberId: string | '__all__';
  totalTasks: number;
  updatedCount: number;
  addedCount: number;
  unchangedCount: number;
  unmatchedCount: number;
  items: FlowSyncItemReport[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(val?: string): val is string {
  return typeof val === 'string' && ISO_DATE_RE.test(val.trim());
}

function cleanFlowTitle(text: string): string {
  return stripMarkdownBold(text || '')
    .replace(/~~/g, '')
    .replace(/<\/?(?:s|strike|del|b|strong)\b[^>]*>/gi, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeMatchKey(text: string): string {
  return cleanFlowTitle(text).replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Splits an optional leading `[parentTitle] taskBody` prefix from a Flow task title.
 */
export function splitFlowTaskTitle(rawTitle: string): {
  prefixParent: string;
  body: string;
} {
  const trimmed = (rawTitle || '').trim();
  const match = trimmed.match(/^\[([^\]]+)\]\s*([\s\S]+)$/);
  if (match) {
    return {
      prefixParent: match[1].trim(),
      body: match[2].trim(),
    };
  }
  return {
    prefixParent: '',
    body: trimmed,
  };
}

/**
 * Deterministic short ID matching `exportMindmapToFlowJson` so same-session roundtrips
 * can even match tasks whose titles were renamed in Flow.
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
 * Returns true if the parsed JSON object (or JSON string) is a Weekly Flow JSON payload
 * (`{ members, weeks, tasks }`) rather than a YPmind `.last_mindmap.json` or tree JSON.
 */
export function isFlowExportJson(rawInput: unknown): boolean {
  let data: any = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return false;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return false;
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (typeof data.markdown === 'string' && data.markdown.trim()) return false;
  if (data.root && typeof data.root === 'object') return false;
  if (!Array.isArray(data.tasks)) return false;

  const hasFlowContainers =
    Array.isArray(data.members) || Array.isArray(data.weeks);
  if (hasFlowContainers) return true;

  return (
    data.tasks.length > 0 &&
    data.tasks.every((t: any) => t && typeof t === 'object' && typeof t.title === 'string')
  );
}

/**
 * Parses and validates a Weekly Flow JSON string or object.
 */
export function parseFlowExportJson(rawInput: string | object): ParsedFlowJson {
  let data: any;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      throw new Error('Flow JSON 내용이 비어 있습니다.');
    }
    try {
      data = JSON.parse(trimmed);
    } catch (e: any) {
      throw new Error(`유효한 JSON 형식이 아닙니다: ${e.message || '파싱 실패'}`);
    }
  } else {
    data = rawInput;
  }

  if (!isFlowExportJson(data)) {
    throw new Error(
      'Flow용 JSON 형식이 아닙니다. members, weeks, tasks 배열을 포함한 Flow JSON 파일이어야 합니다.'
    );
  }

  const members: FlowJsonMember[] = Array.isArray(data.members)
    ? data.members
        .filter((m: any) => m && typeof m.id === 'string')
        .map((m: any) => ({
          id: String(m.id),
          name: typeof m.name === 'string' ? m.name : String(m.id),
        }))
    : [];

  const weeks: FlowJsonWeek[] = Array.isArray(data.weeks)
    ? data.weeks
        .filter((w: any) => w && typeof w.id === 'string')
        .map((w: any) => ({
          id: String(w.id),
          name: typeof w.name === 'string' ? w.name : String(w.id),
        }))
    : [];

  const tasks: FlowSyncTaskInput[] = (data.tasks as any[])
    .filter((t) => t && typeof t === 'object' && typeof t.title === 'string')
    .map((t) => ({
      id: typeof t.id === 'string' ? t.id : undefined,
      memberId: typeof t.memberId === 'string' ? t.memberId : undefined,
      weekId: typeof t.weekId === 'string' ? t.weekId : undefined,
      order: typeof t.order === 'number' ? t.order : undefined,
      title: String(t.title),
      completed: Boolean(t.completed),
      startDate: isValidIsoDate(t.startDate) ? t.startDate.trim() : undefined,
      endDate: isValidIsoDate(t.endDate) ? t.endDate.trim() : undefined,
    }));

  return { members, weeks, tasks };
}

/**
 * Resolve which memberId to sync by default when a Flow JSON contains multiple members.
 */
export function resolveDefaultFlowMemberId(
  root: MindmapNode,
  members: FlowJsonMember[]
): string | '__all__' {
  if (members.length <= 1) {
    return '__all__';
  }
  const rootKey = normalizeMatchKey(getCleanRootTitle(root));
  if (!rootKey) return '__all__';

  const exact = members.find((m) => normalizeMatchKey(m.name) === rootKey);
  if (exact) return exact.id;

  const partial = members.find((m) => {
    const mKey = normalizeMatchKey(m.name);
    return mKey.length > 0 && (rootKey.includes(mKey) || mKey.includes(rootKey));
  });
  return partial ? partial.id : '__all__';
}

interface IndexedLeaf {
  node: MindmapNode;
  parentNode: MindmapNode | null;
  cleanLeafTitle: string;
  cleanParentTitle: string;
  expectedFlowTitle: string;
  ancestorCompleted: boolean;
  hasSchedule: boolean;
  startDate?: string;
  endDate?: string;
  workingDays?: number;
  scheduledIdx: number; // index among scheduled leaves (-1 if unscheduled)
}

function setNodeTextStrikethrough(text: string, completed: boolean): string {
  if (!text) return text;
  if (completed) {
    if (isStrikethroughText(text)) return text;
    return toggleMarkdownStrikethroughInRange(text, 0, text.length).text;
  }
  if (!isStrikethroughText(text)) return text;
  return text
    .replace(/~~/g, '')
    .replace(/<\/?(?:s|strike|del)\b[^>]*>/gi, '');
}

function formatScheduleLabel(
  startDate?: string,
  endDate?: string,
  workingDays?: number
): string {
  if (!startDate || !workingDays || workingDays <= 0) return '미지정';
  return `${startDate} ~ ${endDate || startDate} (${workingDays}일)`;
}

/**
 * Applies edits from a Flow JSON (`default_flow_*.json`) onto a cloned MindmapNode tree,
 * returning the updated tree, regenerated markdown, and a detailed per-task diff report.
 */
export function applyFlowJsonToMindmap(
  root: MindmapNode,
  rawFlowInput: string | object | ParsedFlowJson,
  options?: FlowSyncOptions
): FlowSyncResult {
  const parsed: ParsedFlowJson =
    typeof rawFlowInput === 'object' &&
    rawFlowInput !== null &&
    'tasks' in rawFlowInput &&
    Array.isArray((rawFlowInput as ParsedFlowJson).tasks) &&
    Array.isArray((rawFlowInput as ParsedFlowJson).members) &&
    Array.isArray((rawFlowInput as ParsedFlowJson).weeks)
      ? (rawFlowInput as ParsedFlowJson)
      : parseFlowExportJson(rawFlowInput as string | object);

  const addUnmatchedTasks = options?.addUnmatchedTasks ?? true;
  const selectedMemberId =
    options?.memberIdFilter ?? resolveDefaultFlowMemberId(root, parsed.members);

  const filteredTasks =
    selectedMemberId === '__all__'
      ? parsed.tasks
      : parsed.tasks.filter((t) => t.memberId === selectedMemberId);

  const clonedRoot = cloneTree(root);
  recomputeScheduleHierarchy(clonedRoot);

  // Index all leaf nodes in the target mindmap
  const leaves: IndexedLeaf[] = [];
  let scheduledCounter = 0;

  function collectLeaves(
    node: MindmapNode,
    parentNode: MindmapNode | null,
    parentCompleted: boolean
  ) {
    const selfCompleted = parentCompleted || isStrikethroughText(node.text);
    if (!node.children || node.children.length === 0) {
      const sched = getNodeScheduleInfo(node);
      const hasSchedule = Boolean(
        sched.startDate && typeof sched.workingDays === 'number' && sched.workingDays > 0
      );
      const cleanLeafTitle = cleanFlowTitle(node.text);
      const cleanParentTitle =
        parentNode && parentNode.level > 0 ? cleanFlowTitle(parentNode.text) : '';
      const parentPrefix = cleanParentTitle ? `[${cleanParentTitle}]` : '';
      const expectedFlowTitle =
        parentPrefix && !cleanLeafTitle.startsWith(parentPrefix)
          ? `${parentPrefix} ${cleanLeafTitle}`
          : cleanLeafTitle;

      leaves.push({
        node,
        parentNode,
        cleanLeafTitle,
        cleanParentTitle,
        expectedFlowTitle,
        ancestorCompleted: parentCompleted,
        hasSchedule,
        startDate: sched.startDate,
        endDate: sched.endDate,
        workingDays: sched.workingDays,
        scheduledIdx: hasSchedule ? scheduledCounter++ : -1,
      });
      return;
    }
    for (const child of node.children) {
      collectLeaves(child, node, selfCompleted);
    }
  }
  collectLeaves(clonedRoot, null, false);

  // Pre-build deterministic Flow ID map for same-session match support
  const flowIdToLeaf = new Map<string, IndexedLeaf>();
  for (const leaf of leaves) {
    if (leaf.hasSchedule && leaf.startDate && leaf.scheduledIdx >= 0) {
      const expectedId = makeFlowShortId(
        `task_${leaf.node.id}_${leaf.startDate}`,
        leaf.scheduledIdx
      );
      flowIdToLeaf.set(expectedId, leaf);
    }
  }

  const pickBestCandidate = (
    candidates: IndexedLeaf[],
    task: FlowSyncTaskInput
  ): IndexedLeaf | undefined => {
    if (candidates.length === 0) return undefined;
    if (candidates.length === 1) return candidates[0];
    // Prefer matching startDate + endDate, then matching startDate, then scheduled leaf
    const exactDates = candidates.find(
      (c) =>
        task.startDate &&
        c.startDate === task.startDate &&
        (!task.endDate || c.endDate === task.endDate)
    );
    if (exactDates) return exactDates;
    const sameStart = candidates.find(
      (c) => task.startDate && c.startDate === task.startDate
    );
    if (sameStart) return sameStart;
    const scheduled = candidates.find((c) => c.hasSchedule);
    return scheduled || candidates[0];
  };

  const claimedLeafIds = new Set<string>();
  const items: FlowSyncItemReport[] = [];

  // Helper to locate an existing parent node by clean title for newly added Flow tasks
  const findExistingParentByTitle = (title: string): MindmapNode | null => {
    const key = normalizeMatchKey(title);
    if (!key) return null;
    let branchMatch: MindmapNode | null = null;
    let leafMatch: MindmapNode | null = null;

    function walk(node: MindmapNode) {
      if (node.level > 0 && normalizeMatchKey(node.text) === key) {
        if (node.children.length > 0 && !branchMatch) {
          branchMatch = node;
        } else if (node.children.length === 0 && !leafMatch) {
          leafMatch = node;
        }
      }
      for (const child of node.children) {
        walk(child);
      }
    }
    walk(clonedRoot);
    return branchMatch || leafMatch;
  };

  filteredTasks.forEach((task, taskIndex) => {
    const rawTitle = (task.title || '').trim();
    const split = splitFlowTaskTitle(rawTitle);
    const taskFullKey = normalizeMatchKey(rawTitle);
    const taskParentKey = normalizeMatchKey(split.prefixParent);
    const taskBodyKey = normalizeMatchKey(split.body);

    const availableLeaves = () =>
      leaves.filter((l) => !claimedLeafIds.has(l.node.id));

    let matched: IndexedLeaf | undefined;
    let matchedByRenameFallback = false;

    // Tier 1: Exact expectedFlowTitle match (`[parentTitle] leafTitle` or root-child `leafTitle`)
    if (!matched && taskFullKey) {
      const cands = availableLeaves().filter(
        (l) => normalizeMatchKey(l.expectedFlowTitle) === taskFullKey
      );
      matched = pickBestCandidate(cands, task);
    }

    // Tier 2: Explicit `[parentTitle]` + `body` match
    if (!matched && taskParentKey && taskBodyKey) {
      const cands = availableLeaves().filter(
        (l) =>
          normalizeMatchKey(l.cleanParentTitle) === taskParentKey &&
          normalizeMatchKey(l.cleanLeafTitle) === taskBodyKey
      );
      matched = pickBestCandidate(cands, task);
    }

    // Tier 3: Leaf title match (supports legacy Flow JSON without `[parent]` prefix)
    if (!matched) {
      const cands = availableLeaves().filter((l) => {
        const leafKey = normalizeMatchKey(l.cleanLeafTitle);
        return (
          (taskFullKey && leafKey === taskFullKey) ||
          (taskBodyKey && leafKey === taskBodyKey)
        );
      });
      matched = pickBestCandidate(cands, task);
    }

    // Tier 4: Deterministic Flow ID match (same-session rename detection)
    if (!matched && task.id) {
      const byId = flowIdToLeaf.get(task.id);
      if (byId && !claimedLeafIds.has(byId.node.id)) {
        matched = byId;
        matchedByRenameFallback = true;
      }
    }

    // Tier 5: Same parent + exact schedule match (unique unmatched scheduled leaf renamed in Flow)
    if (!matched && taskParentKey && task.startDate && task.endDate) {
      const cands = availableLeaves().filter(
        (l) =>
          l.hasSchedule &&
          normalizeMatchKey(l.cleanParentTitle) === taskParentKey &&
          l.startDate === task.startDate &&
          l.endDate === task.endDate
      );
      if (cands.length === 1) {
        matched = cands[0];
        matchedByRenameFallback = true;
      }
    }

    // Resolve target schedule values from the Flow task
    const nextStartDate = isValidIsoDate(task.startDate)
      ? task.startDate.trim()
      : undefined;
    let nextWorkingDays: number | undefined;
    let nextEndDate: string | undefined;

    if (nextStartDate) {
      if (isValidIsoDate(task.endDate)) {
        if (
          matched &&
          matched.startDate === nextStartDate &&
          matched.workingDays &&
          matched.endDate === task.endDate.trim()
        ) {
          nextWorkingDays = matched.workingDays;
        } else {
          nextWorkingDays = calculateWorkingDaysBetween(
            nextStartDate,
            task.endDate.trim()
          );
        }
      } else if (matched?.workingDays && matched.workingDays > 0) {
        nextWorkingDays = matched.workingDays;
      } else {
        nextWorkingDays = 1;
      }
      if (nextWorkingDays && nextWorkingDays > 0) {
        nextEndDate = calculateWorkingEndDate(nextStartDate, nextWorkingDays);
      }
    }

    const nextCompleted = Boolean(task.completed);

    if (matched) {
      claimedLeafIds.add(matched.node.id);
      const changes: FlowSyncChangeDetail[] = [];
      const textBefore = matched.node.text;

      // 1. Optional title update when matched via ID / parent+schedule rename fallback
      if (matchedByRenameFallback) {
        const nextCleanBody =
          taskParentKey &&
          normalizeMatchKey(matched.cleanParentTitle) === taskParentKey &&
          split.body
            ? cleanFlowTitle(split.body)
            : cleanFlowTitle(rawTitle);
        if (
          nextCleanBody &&
          normalizeMatchKey(nextCleanBody) !==
            normalizeMatchKey(matched.cleanLeafTitle)
        ) {
          const hadStrike = isStrikethroughText(matched.node.text);
          matched.node.text = hadStrike
            ? setNodeTextStrikethrough(nextCleanBody, true)
            : nextCleanBody;
          changes.push({
            kind: 'title',
            summary: `제목 변경: "${matched.cleanLeafTitle}" → "${nextCleanBody}"`,
          });
        }
      }

      // 2. Completion (strikethrough) update
      const currentLeafStrike = isStrikethroughText(matched.node.text);
      const currentEffectiveCompleted =
        matched.ancestorCompleted || currentLeafStrike;

      if (nextCompleted && !currentEffectiveCompleted) {
        matched.node.text = setNodeTextStrikethrough(matched.node.text, true);
        changes.push({
          kind: 'completed',
          summary: '상태 변경: 미완료 → 완료(취소선)',
        });
      } else if (!nextCompleted && currentLeafStrike) {
        matched.node.text = setNodeTextStrikethrough(matched.node.text, false);
        changes.push({
          kind: 'reopened',
          summary: '상태 변경: 완료(취소선) → 미완료',
        });
      }

      // 3. Schedule update
      if (nextStartDate && nextWorkingDays && nextWorkingDays > 0) {
        const prevStart = matched.startDate;
        const prevDays = matched.workingDays;
        const prevEnd = matched.endDate;
        if (prevStart !== nextStartDate || prevDays !== nextWorkingDays) {
          matched.node.startDate = nextStartDate;
          matched.node.workingDays = nextWorkingDays;
          matched.node.endDate = nextEndDate;
          changes.push({
            kind: 'schedule',
            summary: `일정 변경: ${formatScheduleLabel(
              prevStart,
              prevEnd,
              prevDays
            )} → ${formatScheduleLabel(nextStartDate, nextEndDate, nextWorkingDays)}`,
          });
        }
      }

      items.push({
        taskIndex,
        taskId: task.id,
        taskTitle: rawTitle,
        memberId: task.memberId,
        status: changes.length > 0 ? 'updated' : 'unchanged',
        matchedNodeId: matched.node.id,
        matchedParentTitle: matched.cleanParentTitle || undefined,
        matchedNodeTextBefore: textBefore,
        matchedNodeTextAfter: matched.node.text,
        changes,
        startDate: nextStartDate ?? matched.startDate,
        endDate: nextEndDate ?? matched.endDate,
        workingDays: nextWorkingDays ?? matched.workingDays,
        completed: nextCompleted,
      });
      return;
    }

    // Unmatched task: optionally add as a new leaf node under matching/new parent
    if (addUnmatchedTasks && rawTitle) {
      let targetParent: MindmapNode = clonedRoot;
      let resolvedParentTitle = '';

      if (split.prefixParent) {
        const existingParent = findExistingParentByTitle(split.prefixParent);
        if (existingParent) {
          targetParent = existingParent;
          resolvedParentTitle = cleanFlowTitle(existingParent.text);
        } else {
          const newBranch: MindmapNode = {
            id: generateId(),
            text: split.prefixParent,
            level: 1,
            color:
              BRANCH_COLORS[clonedRoot.children.length % BRANCH_COLORS.length],
            children: [],
          };
          clonedRoot.children.push(newBranch);
          targetParent = newBranch;
          resolvedParentTitle = split.prefixParent;
        }
      }

      const rawLeafTitle = cleanFlowTitle(
        split.prefixParent && split.body ? split.body : rawTitle
      );
      const finalLeafText = nextCompleted
        ? setNodeTextStrikethrough(rawLeafTitle, true)
        : rawLeafTitle;

      const newLeaf: MindmapNode = {
        id: generateId(),
        text: finalLeafText,
        level: targetParent.level + 1,
        color:
          targetParent.color ||
          (targetParent.level === 0
            ? BRANCH_COLORS[targetParent.children.length % BRANCH_COLORS.length]
            : undefined),
        ...(nextStartDate ? { startDate: nextStartDate } : {}),
        ...(nextEndDate ? { endDate: nextEndDate } : {}),
        ...(nextWorkingDays && nextWorkingDays > 0
          ? { workingDays: nextWorkingDays }
          : {}),
        children: [],
      };
      targetParent.children.push(newLeaf);

      items.push({
        taskIndex,
        taskId: task.id,
        taskTitle: rawTitle,
        memberId: task.memberId,
        status: 'added',
        matchedNodeId: newLeaf.id,
        matchedParentTitle: resolvedParentTitle || undefined,
        matchedNodeTextAfter: finalLeafText,
        changes: [
          {
            kind: 'added',
            summary: resolvedParentTitle
              ? `신규 노드 추가 ([${resolvedParentTitle}] 하위)`
              : '신규 노드 추가 (루트 하위)',
          },
        ],
        startDate: nextStartDate,
        endDate: nextEndDate,
        workingDays: nextWorkingDays,
        completed: nextCompleted,
      });
      return;
    }

    items.push({
      taskIndex,
      taskId: task.id,
      taskTitle: rawTitle,
      memberId: task.memberId,
      status: 'unmatched',
      changes: [],
      startDate: nextStartDate,
      endDate: nextEndDate,
      workingDays: nextWorkingDays,
      completed: nextCompleted,
    });
  });

  fixNodeLevels(clonedRoot, 0);
  recomputeScheduleHierarchy(clonedRoot);
  const markdown = exportMindmapToMarkdown(clonedRoot);

  return {
    updatedRoot: clonedRoot,
    markdown,
    members: parsed.members,
    selectedMemberId,
    totalTasks: filteredTasks.length,
    updatedCount: items.filter((i) => i.status === 'updated').length,
    addedCount: items.filter((i) => i.status === 'added').length,
    unchangedCount: items.filter((i) => i.status === 'unchanged').length,
    unmatchedCount: items.filter((i) => i.status === 'unmatched').length,
    items,
  };
}
