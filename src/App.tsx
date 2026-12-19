/**
 * YPmind - PDF 분석 및 마인드맵 스튜디오
 * Windows 스타일 마인드맵 제작 및 계층적 노드 구조 편집/내보내기 애플리케이션
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  MindmapNode,
  parseMarkdownToMindmap,
  exportMindmapToMarkdown,
  addChildNode,
  addSiblingNode,
  deleteNode,
  updateNodeText,
  toggleNodeCollapse,
  toggleNodeInverted,
  toggleNodeStrikethrough,
  moveNodeOrder,
  promoteNode,
  demoteNode,
  reparentNode,
  moveOrReorderNode,
  DropPosition,
  setAllCollapsed,
  expandToLevel,
  countNodes,
  findNodeById,
  cloneTree,
  searchNodes,
  expandAncestorsOfNodes,
  getImageStoreSnapshot,
  hydrateImageStore,
  transferCollapsedStates,
  findMatchingNodeId,
  findNearestVisibleNodeId,
} from './utils/mindmapParser.ts';

import { WindowsTitleBar } from './components/WindowsTitleBar.tsx';
import { RibbonToolbar, ViewMode } from './components/RibbonToolbar.tsx';
import { MindmapCanvas } from './components/MindmapCanvas.tsx';
import { LayoutMode } from './utils/mindmapLayout.ts';
import {
  MindmapThemeId,
  applyThemePaletteToTree,
} from './utils/mindmapTheme.ts';
import { MarkdownEditor } from './components/MarkdownEditor.tsx';
import { NodeInspector } from './components/NodeInspector.tsx';
import { PdfAnalysisModal } from './components/PdfAnalysisModal.tsx';
import { MdAnalysisModal } from './components/MdAnalysisModal.tsx';
import { JsonAnalysisModal } from './components/JsonAnalysisModal.tsx';
import { ExcelAnalysisModal } from './components/ExcelAnalysisModal.tsx';
import { FlowSyncModal } from './components/FlowSyncModal.tsx';
import { ExportModal } from './components/ExportModal.tsx';
import { HelpShortcutsModal } from './components/HelpShortcutsModal.tsx';
import { StatusBar } from './components/StatusBar.tsx';
import { generateMindmapSvgString } from './utils/mindmapExporters.ts';

const STORAGE_KEY = 'ypmind_persisted_mindmap_v1';
const DEFAULT_VIEW_STORAGE_KEY = 'ypmind_default_view_mode_v1';

function loadDefaultViewMode(): ViewMode {
  try {
    const saved = localStorage.getItem(DEFAULT_VIEW_STORAGE_KEY);
    if (saved === 'canvas' || saved === 'split' || saved === 'editor') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'canvas';
}

const INITIAL_EMPTY_MD = `# 🧠 새 마인드맵
## 1. 첫 번째 주제
* 세부 아이디어 1
* 세부 아이디어 2
`;

const isDesktopRuntime =
  typeof window !== 'undefined' && Boolean((window as any).ypmindDesktop?.isDesktop);

function loadLocalPersistedMindmap(): { markdown: string; documentTitle: string } | null {
  if (isDesktopRuntime) return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.imageStore) {
        hydrateImageStore(parsed.imageStore);
      }
      if (parsed && typeof parsed.markdown === 'string' && parsed.markdown.trim()) {
        return {
          markdown: parsed.markdown,
          documentTitle: parsed.documentTitle || '새 마인드맵',
        };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

let persistDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersistPayload: { markdown: string; documentTitle: string } | null = null;
let lastSyncedSignature = '';

function flushPendingMindmapOnUnload() {
  if (persistDebounceTimer) {
    clearTimeout(persistDebounceTimer);
    persistDebounceTimer = null;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    if (pendingPersistPayload) {
      const payload = pendingPersistPayload;
      pendingPersistPayload = null;
      const blob = new Blob([JSON.stringify({ ...payload, flush: true })], {
        type: 'application/json',
      });
      navigator.sendBeacon('/api/last-mindmap?flush=1', blob);
      return;
    }
    navigator.sendBeacon('/api/flush-mindmap');
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPendingMindmapOnUnload);
}

function saveLocalPersistedMindmap(markdown: string, documentTitle: string) {
  const sig = `${documentTitle}\0${markdown}`;
  if (sig === lastSyncedSignature && !pendingPersistPayload) {
    return;
  }

  pendingPersistPayload = { markdown, documentTitle };

  if (persistDebounceTimer) {
    clearTimeout(persistDebounceTimer);
  }
  persistDebounceTimer = setTimeout(() => {
    persistDebounceTimer = null;
    const payload = pendingPersistPayload;
    pendingPersistPayload = null;
    if (!payload) return;

    const currentSig = `${payload.documentTitle}\0${payload.markdown}`;
    if (currentSig === lastSyncedSignature) return;
    lastSyncedSignature = currentSig;

    // In Electron desktop mode, skip localStorage writes to avoid continuous Chromium LevelDB
    // (.ldb / .log) disk modifications that trigger corporate AV/EDR/DRM file scans.
    if (!isDesktopRuntime) {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            markdown: payload.markdown,
            documentTitle: payload.documentTitle,
            savedAt: new Date().toISOString(),
          })
        );
      } catch {
        // ignore quota/storage errors
      }
    }

    // Sync lean markdown + documentTitle to backend in-memory store (lazily flushed to disk)
    fetch('/api/last-mindmap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }, 1500);
}

export default function App() {
  const initialPersisted = useMemo(() => loadLocalPersistedMindmap(), []);

  // Tree state (start in collapsed-all state for clean initial overview)
  const [root, setRoot] = useState<MindmapNode>(() =>
    setAllCollapsed(
      parseMarkdownToMindmap(initialPersisted ? initialPersisted.markdown : INITIAL_EMPTY_MD),
      true
    )
  );

  // Undo / Redo stacks
  const [past, setPast] = useState<MindmapNode[]>([]);
  const [future, setFuture] = useState<MindmapNode[]>([]);

  // Selection & UI (default to Root node selected so right-click gestures & shortcuts always have an active base node)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() => root.id);
  const [nodeSelectTrigger, setNodeSelectTrigger] = useState<number>(0);
  const [focusNodeRequest, setFocusNodeRequest] = useState<{
    id: string;
    trigger: number;
  } | null>(null);
  const [documentTitle, setDocumentTitle] = useState(
    initialPersisted ? initialPersisted.documentTitle : '새 마인드맵'
  );
  const [isModified, setIsModified] = useState(false);
  const [defaultViewMode, setDefaultViewMode] = useState<ViewMode>(loadDefaultViewMode);
  const [viewMode, setViewMode] = useState<ViewMode>(loadDefaultViewMode);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('balanced');
  const [themeId, setThemeId] = useState<MindmapThemeId>('fluent-light');
  const [autoLayoutTrigger, setAutoLayoutTrigger] = useState<number>(0);
  const [zoom, setZoom] = useState(1);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [inspectorPosition, setInspectorPosition] = useState<
    { x: number; y: number } | undefined
  >(undefined);

  // Node Search state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeSearchMatchIndex, setActiveSearchMatchIndex] = useState<number>(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Modals
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [isMdModalOpen, setIsMdModalOpen] = useState(false);
  const [isJsonModalOpen, setIsJsonModalOpen] = useState(false);
  const [isExcelModalOpen, setIsExcelModalOpen] = useState(false);
  const [isFlowSyncModalOpen, setIsFlowSyncModalOpen] = useState(false);
  const [pendingFlowSyncFile, setPendingFlowSyncFile] = useState<{
    fileName: string;
    content: string;
  } | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);
  const [isAiExpanding, setIsAiExpanding] = useState(false);

  // Active markdown representation
  const [currentMarkdown, setCurrentMarkdown] = useState<string>(() =>
    exportMindmapToMarkdown(root)
  );

  // Push tree to history before mutation
  const pushHistory = useCallback((current: MindmapNode) => {
    setPast((prev) => [...prev.slice(-30), cloneTree(current)]);
    setFuture([]);
    setIsModified(true);
  }, []);

  // Sync tree to markdown string and persist
  const updateTreeState = useCallback(
    (newRoot: MindmapNode, recordHistory: boolean = true) => {
      if (recordHistory) {
        pushHistory(root);
      }
      setRoot(newRoot);
      const md = exportMindmapToMarkdown(newRoot);
      setCurrentMarkdown(md);
      saveLocalPersistedMindmap(md, documentTitle);
    },
    [documentTitle, pushHistory, root]
  );

  // Undo
  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    setPast((prev) => prev.slice(0, prev.length - 1));
    setFuture((prev) => [cloneTree(root), ...prev]);
    setRoot(previous);
    setSelectedNodeId((prevId) =>
      prevId && findNodeById(previous, prevId) ? prevId : previous.id
    );
    const md = exportMindmapToMarkdown(previous);
    setCurrentMarkdown(md);
    saveLocalPersistedMindmap(md, documentTitle);
  }, [documentTitle, past, root]);

  // Redo
  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((prev) => prev.slice(1));
    setPast((prev) => [...prev, cloneTree(root)]);
    setRoot(next);
    setSelectedNodeId((prevId) =>
      prevId && findNodeById(next, prevId) ? prevId : next.id
    );
    const md = exportMindmapToMarkdown(next);
    setCurrentMarkdown(md);
    saveLocalPersistedMindmap(md, documentTitle);
  }, [documentTitle, future, root]);

  // Restore persisted last mindmap on startup without transferring multi-MB base64 images
  // (Images are served on-demand as static files via /api/ypimg/file/:imageId)
  useEffect(() => {
    const initialSnapshot = getImageStoreSnapshot();
    if (Object.keys(initialSnapshot).length > 0) {
      fetch('/api/ypimg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageStore: initialSnapshot }),
      }).catch(() => {});
    }

    fetch('/api/last-mindmap?lite=1')
      .then((res) => res.json())
      .then((data) => {
        if (data?.imageStore && typeof data.imageStore === 'object') {
          hydrateImageStore(data.imageStore);
        }
        if (data.success && data.hasData && data.markdown && data.markdown.trim()) {
          const parsed = setAllCollapsed(parseMarkdownToMindmap(data.markdown), true);
          const normalizedMd = exportMindmapToMarkdown(parsed);
          const resolvedTitle = data.documentTitle || '마인드맵';
          lastSyncedSignature = `${resolvedTitle}\0${normalizedMd}`;
          setRoot(parsed);
          setSelectedNodeId(parsed.id);
          setCurrentMarkdown(normalizedMd);
          setAutoLayoutTrigger((t) => t + 1);
          if (data.documentTitle) {
            setDocumentTitle(data.documentTitle);
          }
          if (!isDesktopRuntime) {
            try {
              localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({
                  markdown: normalizedMd,
                  documentTitle: resolvedTitle,
                })
              );
            } catch {}
          }
        }
      })
      .catch(() => {
        // Fallback already preloaded
      });
  }, []);

  // Selected Node reference
  const selectedNode = selectedNodeId ? findNodeById(root, selectedNodeId) : null;

  // Add Child Node
  const handleAddChild = useCallback(
    (parentId?: string, customText?: string) => {
      const targetParentId = parentId || selectedNodeId || root.id;
      const { updatedRoot, newId } = addChildNode(root, targetParentId, customText || '새 하위 항목');
      updateTreeState(updatedRoot);
      setSelectedNodeId(newId);
      setFocusNodeRequest((prev) => ({ id: newId, trigger: (prev?.trigger ?? 0) + 1 }));
    },
    [root, selectedNodeId, updateTreeState]
  );

  // Add Sibling Node
  const handleAddSibling = useCallback(
    (targetId?: string, customText?: string) => {
      const target = targetId || selectedNodeId;
      if (!target || target === root.id) {
        handleAddChild(root.id, customText);
        return;
      }
      const { updatedRoot, newId } = addSiblingNode(root, target, customText || '새 항목');
      updateTreeState(updatedRoot);
      setSelectedNodeId(newId);
      setFocusNodeRequest((prev) => ({ id: newId, trigger: (prev?.trigger ?? 0) + 1 }));
    },
    [handleAddChild, root, selectedNodeId, updateTreeState]
  );

  // Delete Node (select parent or root after deletion so a base node is always selected)
  const handleDeleteNode = useCallback(
    (targetId?: string) => {
      const target = targetId || selectedNodeId;
      if (!target || target === root.id) return;
      const updated = deleteNode(root, target);
      updateTreeState(updated);
      setSelectedNodeId(updated.id);
    },
    [root, selectedNodeId, updateTreeState]
  );

  // Promote Node (Move out 1 level)
  const handlePromoteNode = useCallback(
    (targetId?: string) => {
      const target = targetId || selectedNodeId;
      if (!target || target === root.id) return;
      const updated = promoteNode(root, target);
      updateTreeState(updated);
    },
    [root, selectedNodeId, updateTreeState]
  );

  // Demote Node (Make child of previous sibling)
  const handleDemoteNode = useCallback(
    (targetId?: string) => {
      const target = targetId || selectedNodeId;
      if (!target || target === root.id) return;
      const updated = demoteNode(root, target);
      updateTreeState(updated);
    },
    [root, selectedNodeId, updateTreeState]
  );

  // Move Up
  const handleMoveUp = useCallback(
    (targetId?: string) => {
      const target = targetId || selectedNodeId;
      if (!target || target === root.id) return;
      const updated = moveNodeOrder(root, target, 'up');
      updateTreeState(updated);
    },
    [root, selectedNodeId, updateTreeState]
  );

  // Move Down
  const handleMoveDown = useCallback(
    (targetId?: string) => {
      const target = targetId || selectedNodeId;
      if (!target || target === root.id) return;
      const updated = moveNodeOrder(root, target, 'down');
      updateTreeState(updated);
    },
    [root, selectedNodeId, updateTreeState]
  );

  // Update Text / Note / Images / Schedule
  const handleUpdateText = useCallback(
    (
      id: string,
      text: string,
      note?: string,
      images?: string[],
      schedule?: { startDate?: string; workingDays?: number }
    ) => {
      const updated = updateNodeText(root, id, text, note, images, schedule);
      updateTreeState(updated);
    },
    [root, updateTreeState]
  );

  // Update Node Color
  const handleUpdateColor = useCallback(
    (id: string, color: string) => {
      const cloned = cloneTree(root);
      const target = findNodeById(cloned, id);
      if (target) {
        target.color = color;
        // Optionally propagate to children if they don't have override
        target.children.forEach((c) => (c.color = color));
      }
      updateTreeState(cloned);
    },
    [root, updateTreeState]
  );

  // Switch Visual Theme (updates canvas background grid & branch palette)
  const handleChangeTheme = useCallback(
    (newThemeId: MindmapThemeId) => {
      setThemeId(newThemeId);
      setRoot((prev) => applyThemePaletteToTree(prev, newThemeId));
    },
    []
  );

  // Reparent or Reorder Same-Level Node (Drag & Drop)
  const handleReparentNode = useCallback(
    (sourceId: string, targetId: string, position: DropPosition = 'inside') => {
      const updated =
        position === 'inside'
          ? reparentNode(root, sourceId, targetId)
          : moveOrReorderNode(root, sourceId, targetId, position);
      updateTreeState(updated);
    },
    [root, updateTreeState]
  );

  const handleChangeDefaultViewMode = useCallback((mode: ViewMode) => {
    setDefaultViewMode(mode);
    setViewMode(mode);
    try {
      localStorage.setItem(DEFAULT_VIEW_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  // Collapse / Expand (if the currently selected node becomes hidden inside a collapsed ancestor, select that visible ancestor)
  const handleToggleCollapse = useCallback(
    (id: string) => {
      const updated = toggleNodeCollapse(root, id);
      // No need to record history for simple visual collapse toggle
      setRoot(updated);
      setSelectedNodeId((prevId) => findNearestVisibleNodeId(updated, prevId));
    },
    [root]
  );

  // Toggle selected node dark/inverted appearance (black background, white text)
  const handleToggleNodeInverted = useCallback(() => {
    if (!selectedNodeId) return;
    const updated = toggleNodeInverted(root, selectedNodeId);
    updateTreeState(updated);
  }, [root, selectedNodeId, updateTreeState]);

  // Toggle strikethrough on selected node title text
  const handleToggleNodeStrikethrough = useCallback(() => {
    if (!selectedNodeId) return;
    const updated = toggleNodeStrikethrough(root, selectedNodeId);
    updateTreeState(updated);
  }, [root, selectedNodeId, updateTreeState]);

  const handleCollapseAll = useCallback(() => {
    const updated = setAllCollapsed(root, true);
    setRoot(updated);
    setSelectedNodeId((prevId) => findNearestVisibleNodeId(updated, prevId));
    setAutoLayoutTrigger((t) => t + 1);
  }, [root]);

  const handleExpandAll = useCallback(() => {
    const updated = setAllCollapsed(root, false);
    setRoot(updated);
    setSelectedNodeId((prevId) => findNearestVisibleNodeId(updated, prevId));
    setAutoLayoutTrigger((t) => t + 1);
  }, [root]);

  const handleExpandToLevel = useCallback(
    (level: number) => {
      const updated = expandToLevel(root, level);
      setRoot(updated);
      setSelectedNodeId((prevId) => findNearestVisibleNodeId(updated, prevId));
      setAutoLayoutTrigger((t) => t + 1);
    },
    [root]
  );

  const treeStats = useMemo(() => countNodes(root), [root]);

  // AI Expand Node Ideas
  const handleAiExpandNode = useCallback(async () => {
    if (!selectedNode) return;
    setIsAiExpanding(true);
    try {
      const res = await fetch('/api/expand-node', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeText: selectedNode.text,
          parentContext: selectedNode.note || '',
          documentTopic: root.text,
        }),
      });
      const data = await res.json();
      if (data.suggestions && Array.isArray(data.suggestions) && data.suggestions.length > 0) {
        let currentRoot = cloneTree(root);
        for (const sug of data.suggestions) {
          const { updatedRoot } = addChildNode(currentRoot, selectedNode.id, sug);
          currentRoot = updatedRoot;
        }
        updateTreeState(currentRoot);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsAiExpanding(false);
    }
  }, [root, selectedNode, updateTreeState]);

  // Apply new Markdown from editor or PDF/.md analysis
  const handleApplyMarkdown = useCallback(
    (
      newMd: string,
      newDocName?: string,
      options?: { collapseAll?: boolean; fitView?: boolean }
    ) => {
      try {
        const parsed = parseMarkdownToMindmap(newMd);
        const finalTree = options?.collapseAll
          ? setAllCollapsed(parsed, true)
          : transferCollapsedStates(root, parsed);
        const normalizedMd = exportMindmapToMarkdown(finalTree);
        updateTreeState(finalTree);
        const title =
          newDocName ||
          (finalTree.text ? finalTree.text.replace(/^[#\s🧠]+/, '') : '마인드맵');
        setDocumentTitle(title);
        const matchedSelectedId = findMatchingNodeId(
          root,
          selectedNodeId,
          finalTree
        );
        setSelectedNodeId(matchedSelectedId || finalTree.id);
        saveLocalPersistedMindmap(normalizedMd, title);
        if (options?.fitView) {
          setAutoLayoutTrigger((t) => t + 1);
        }
      } catch (err) {
        console.error('Markdown parse error', err);
      }
    },
    [root, selectedNodeId, updateTreeState]
  );

  // Search Matches Computation
  const searchMatches = useMemo(
    () => searchNodes(root, searchQuery),
    [root, searchQuery]
  );

  const matchedNodeIds = useMemo(
    () => new Set(searchMatches.map((m) => m.id)),
    [searchMatches]
  );

  const activeMatchNodeId =
    searchMatches.length > 0
      ? searchMatches[activeSearchMatchIndex % searchMatches.length]?.id ?? null
      : null;

  const handleSearchQueryChange = useCallback(
    (newQuery: string) => {
      setSearchQuery(newQuery);
      setActiveSearchMatchIndex(0);
      if (newQuery.trim()) {
        const matches = searchNodes(root, newQuery);
        if (matches.length > 0) {
          const matchSet = new Set(matches.map((m) => m.id));
          setRoot((prev) => expandAncestorsOfNodes(prev, matchSet));
        }
      }
    },
    [root]
  );

  const handleNextSearchMatch = useCallback(() => {
    if (searchMatches.length === 0) return;
    setActiveSearchMatchIndex((prev) => (prev + 1) % searchMatches.length);
  }, [searchMatches.length]);

  const handlePrevSearchMatch = useCallback(() => {
    if (searchMatches.length === 0) return;
    setActiveSearchMatchIndex(
      (prev) => (prev - 1 + searchMatches.length) % searchMatches.length
    );
  }, [searchMatches.length]);

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
    setActiveSearchMatchIndex(0);
  }, []);

  // Reset to new clean mindmap (collapsed-all + fit-to-screen)
  const handleResetNew = useCallback(() => {
    const freshMd = `# 새 프로젝트 마인드맵\n## 1. 첫 번째 주제\n* 세부 아이디어 1\n* 세부 아이디어 2\n`;
    handleApplyMarkdown(freshMd, '새 프로젝트 마인드맵', {
      collapseAll: true,
      fitView: true,
    });
  }, [handleApplyMarkdown]);

  // Open PDF -> .md modal, requesting API_KEY first if not yet configured in desktop mode
  const handleOpenPdfModal = useCallback(async () => {
    if (window.ypmindDesktop?.getInfo && window.ypmindDesktop?.changeApiKey) {
      try {
        const info = await window.ypmindDesktop.getInfo();
        if (!info.hasApiKey) {
          const result = await window.ypmindDesktop.changeApiKey('pdf');
          if (!result?.changed && !result?.hasApiKey) {
            // Still open the modal so the user can see the inline API key prompt or select a file
          }
        }
      } catch {
        // ignore and open modal
      }
    }
    setIsPdfModalOpen(true);
  }, []);

  // Lazily generate vector SVG data URL of the final mindmap only when printing or ExportModal is open
  // so normal canvas interactions (pan, zoom, collapse/expand, node edits) never compute a second layout!
  const [isPrinting, setIsPrinting] = useState(false);

  useEffect(() => {
    const onBeforePrint = () => setIsPrinting(true);
    const onAfterPrint = () => setIsPrinting(false);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, []);

  const printMindmapSvgDataUrl = useMemo(() => {
    if (!isPrinting && !isExportModalOpen) return '';
    const svg = generateMindmapSvgString(root, layoutMode);
    return svg ? `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` : '';
  }, [root, layoutMode, isPrinting, isExportModalOpen]);

  const handleSelectNodeOnCanvas = useCallback((id: string | null) => {
    setSelectedNodeId(id);
    setNodeSelectTrigger((t) => t + 1);
  }, []);

  const handleContextMenuNodeOnCanvas = useCallback(
    (id: string, pos?: { x: number; y: number }) => {
      setSelectedNodeId(id);
      setNodeSelectTrigger((t) => t + 1);
      setInspectorPosition(pos);
      setIsInspectorOpen(true);
    },
    []
  );

  const handleAiExpandNodeOnCanvas = useCallback(
    (nid: string) => {
      setSelectedNodeId(nid);
      handleAiExpandNode();
    },
    [handleAiExpandNode]
  );

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+F / Cmd+F: Focus Node Search input
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // Don't trigger shortcuts if focus is inside an input or textarea
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        return;
      }

      // Ctrl+B (on selected node, outside text inputs): Toggle node black/white inverted style
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !e.shiftKey) {
        if (selectedNodeId) {
          e.preventDefault();
          handleToggleNodeInverted();
        }
        return;
      }

      // Ctrl+5 (on selected node, outside text inputs): Toggle strikethrough on node text
      if ((e.ctrlKey || e.metaKey) && (e.key === '5' || e.code === 'Digit5')) {
        if (selectedNodeId) {
          e.preventDefault();
          handleToggleNodeStrikethrough();
        }
        return;
      }

      // Undo: Ctrl+Z
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }

      // Redo: Ctrl+Y or Ctrl+Shift+Z
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Tab: Add child node
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) {
          handlePromoteNode();
        } else {
          handleAddChild();
        }
        return;
      }

      // Enter: Add sibling node
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddSibling();
        return;
      }

      // Delete / Backspace: Delete selected node
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId && selectedNodeId !== root.id) {
          e.preventDefault();
          handleDeleteNode();
        }
        return;
      }

      // Escape: Deselect node or close inspector
      if (e.key === 'Escape') {
        setSelectedNodeId(null);
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handleAddChild,
    handleAddSibling,
    handleDeleteNode,
    handlePromoteNode,
    handleRedo,
    handleToggleNodeInverted,
    handleToggleNodeStrikethrough,
    handleUndo,
    root.id,
    selectedNodeId,
  ]);

  return (
    <>
      <div className="no-print-screen flex flex-col h-screen w-screen overflow-hidden bg-slate-100 text-slate-800 font-sans select-none">
        {/* 1. Windows Native TitleBar */}
        <WindowsTitleBar
          documentTitle={documentTitle}
          isModified={isModified}
          onOpenPdfModal={handleOpenPdfModal}
          onOpenMdModal={() => setIsMdModalOpen(true)}
          onOpenJsonModal={() => setIsJsonModalOpen(true)}
          onOpenExcelModal={() => setIsExcelModalOpen(true)}
          onOpenFlowSyncModal={() => setIsFlowSyncModalOpen(true)}
          onNewMindmap={handleResetNew}
          onExportMarkdown={() => setIsExportModalOpen(true)}
          onExportImage={() => setIsExportModalOpen(true)}
          onToggleHelp={() => setIsHelpModalOpen(true)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onAddChild={() => handleAddChild()}
          onAddSibling={() => handleAddSibling()}
          onDeleteNode={() => handleDeleteNode()}
          selectedNodeId={selectedNodeId}
          onFitView={() => {
            setAutoLayoutTrigger((t) => t + 1);
          }}
        />

        {/* 2. Desktop Ribbon Toolbar */}
        <RibbonToolbar
          onOpenPdfModal={handleOpenPdfModal}
          onOpenMdModal={() => setIsMdModalOpen(true)}
          onOpenJsonModal={() => setIsJsonModalOpen(true)}
          onOpenExcelModal={() => setIsExcelModalOpen(true)}
          onOpenFlowSyncModal={() => setIsFlowSyncModalOpen(true)}
          onResetNew={handleResetNew}
        onAddChild={() => handleAddChild()}
        onAddSibling={() => handleAddSibling()}
        onDeleteNode={() => handleDeleteNode()}
        onPromoteNode={() => handlePromoteNode()}
        onDemoteNode={() => handleDemoteNode()}
        onMoveUp={() => handleMoveUp()}
        onMoveDown={() => handleMoveDown()}
        hasSelectedNode={Boolean(selectedNodeId && selectedNodeId !== root.id)}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        zoom={zoom}
        onZoomIn={() => setZoom((z) => Math.min(2.5, z + 0.1))}
        onZoomOut={() => setZoom((z) => Math.max(0.3, z - 0.1))}
        onZoomReset={() => setZoom(1)}
        onFitView={() => {
          setAutoLayoutTrigger((t) => t + 1);
        }}
        onCollapseAll={handleCollapseAll}
        onExpandAll={handleExpandAll}
        onExpandToLevel={handleExpandToLevel}
        maxTreeDepth={treeStats.maxDepth}
        layoutMode={layoutMode}
        onChangeLayoutMode={(mode) => {
          setLayoutMode(mode);
          setAutoLayoutTrigger((t) => t + 1);
        }}
        onAutoLayout={() => {
          setAutoLayoutTrigger((t) => t + 1);
        }}
        themeId={themeId}
        onChangeTheme={handleChangeTheme}
        searchQuery={searchQuery}
        onSearchQueryChange={handleSearchQueryChange}
        searchMatchCount={searchMatches.length}
        activeSearchMatchIndex={
          searchMatches.length > 0
            ? activeSearchMatchIndex % searchMatches.length
            : 0
        }
        onNextSearchMatch={handleNextSearchMatch}
        onPrevSearchMatch={handlePrevSearchMatch}
        onClearSearch={handleClearSearch}
        searchInputRef={searchInputRef}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        defaultViewMode={defaultViewMode}
        onChangeDefaultViewMode={handleChangeDefaultViewMode}
        onOpenExportModal={() => setIsExportModalOpen(true)}
        onAiExpandNode={handleAiExpandNode}
        isAiExpanding={isAiExpanding}
      />

      {/* 3. Main Workspace Area */}
      <main className="relative flex-1 flex overflow-hidden">
        {/* Left: Mindmap Canvas */}
        {(viewMode === 'canvas' || viewMode === 'split') && (
          <div
            className={`h-full relative overflow-hidden transition-all duration-150 ${
              viewMode === 'split' ? 'w-3/5 border-r border-slate-300' : 'w-full'
            }`}
          >
            <MindmapCanvas
              root={root}
              selectedNodeId={selectedNodeId}
              onSelectNode={handleSelectNodeOnCanvas}
              onContextMenuNode={handleContextMenuNodeOnCanvas}
              onUpdateText={handleUpdateText}
              onToggleCollapse={handleToggleCollapse}
              onAddChild={handleAddChild}
              onAddSibling={handleAddSibling}
              onDeleteNode={handleDeleteNode}
              onReparentNode={handleReparentNode}
              onAiExpandNode={handleAiExpandNodeOnCanvas}
              zoom={zoom}
              setZoom={setZoom}
              layoutStyle={layoutMode}
              autoLayoutTrigger={autoLayoutTrigger}
              themeId={themeId}
              onChangeTheme={handleChangeTheme}
              searchQuery={searchQuery}
              matchedNodeIds={matchedNodeIds}
              activeMatchNodeId={activeMatchNodeId}
              focusNodeRequest={focusNodeRequest}
            />
          </div>
        )}

        {/* Right: Markdown Source Editor */}
        {(viewMode === 'editor' || viewMode === 'split') && (
          <div
            className={`h-full relative overflow-hidden transition-all duration-150 ${
              viewMode === 'split' ? 'w-2/5' : 'w-full'
            }`}
          >
            <MarkdownEditor
              markdown={currentMarkdown}
              root={root}
              selectedNodeId={selectedNodeId}
              nodeSelectTrigger={nodeSelectTrigger}
              onChangeMarkdown={setCurrentMarkdown}
              onApplyToMindmap={handleApplyMarkdown}
              onExportMarkdown={() => setIsExportModalOpen(true)}
            />
          </div>
        )}
      </main>

      {/* 4. Windows Desktop Status Bar */}
      <StatusBar
        root={root}
        selectedNode={selectedNode}
        zoom={zoom}
        setZoom={setZoom}
        onOpenHelp={() => setIsHelpModalOpen(true)}
      />

      {/* Modals */}
      <NodeInspector
        isOpen={isInspectorOpen && Boolean(selectedNode)}
        node={selectedNode}
        initialPosition={inspectorPosition}
        onClose={() => setIsInspectorOpen(false)}
        onUpdateNode={handleUpdateText}
        onUpdateColor={handleUpdateColor}
        onAddChild={(pid, txt) => handleAddChild(pid, txt)}
        onAddSibling={(tid) => handleAddSibling(tid)}
        onDeleteNode={(nid) => handleDeleteNode(nid)}
        onPromoteNode={(nid) => handlePromoteNode(nid)}
        onDemoteNode={(nid) => handleDemoteNode(nid)}
        onMoveUp={(nid) => handleMoveUp(nid)}
        onMoveDown={(nid) => handleMoveDown(nid)}
      />
      <PdfAnalysisModal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        onApplyMarkdown={(md, name) =>
          handleApplyMarkdown(md, name, { collapseAll: true, fitView: true })
        }
      />

      <MdAnalysisModal
        isOpen={isMdModalOpen}
        onClose={() => setIsMdModalOpen(false)}
        onApplyMarkdown={(md, name) =>
          handleApplyMarkdown(md, name, { collapseAll: true, fitView: true })
        }
        defaultMarkdown={currentMarkdown}
      />

      <JsonAnalysisModal
        isOpen={isJsonModalOpen}
        onClose={() => setIsJsonModalOpen(false)}
        onDetectFlowJson={(fileName, content) => {
          setIsJsonModalOpen(false);
          setPendingFlowSyncFile({ fileName, content });
          setIsFlowSyncModalOpen(true);
        }}
        onApplyJson={(md, title, store) => {
          handleApplyMarkdown(md, title, { collapseAll: true, fitView: true });
          if (store && Object.keys(store).length > 0) {
            hydrateImageStore(store);
            fetch('/api/ypimg', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageStore: store }),
            }).catch(() => {});
            setRoot((prev) => cloneTree(prev));
          }
        }}
      />

      <ExcelAnalysisModal
        isOpen={isExcelModalOpen}
        onClose={() => setIsExcelModalOpen(false)}
        onApplyExcel={(md, title) =>
          handleApplyMarkdown(md, title, { collapseAll: true, fitView: true })
        }
      />

      <FlowSyncModal
        isOpen={isFlowSyncModalOpen}
        onClose={() => setIsFlowSyncModalOpen(false)}
        currentRoot={root}
        currentDocumentTitle={documentTitle}
        initialFlowFile={pendingFlowSyncFile}
        onConsumeInitialFlowFile={() => setPendingFlowSyncFile(null)}
        onApplySyncedMarkdown={(md, title, opts) =>
          handleApplyMarkdown(md, title, {
            collapseAll: Boolean(opts?.isExternalMdTarget),
            fitView: Boolean(opts?.isExternalMdTarget),
          })
        }
      />

      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        root={root}
        documentTitle={documentTitle}
        layoutMode={layoutMode}
      />

      <HelpShortcutsModal
        isOpen={isHelpModalOpen}
        onClose={() => setIsHelpModalOpen(false)}
      />
      </div>

      {/* Dedicated Print Area: Prints the final created Mindmap cleanly */}
      <div id="mindmap-print-root" className="print-only-mindmap">
        <div className="print-mindmap-header">
          <div style={{ fontWeight: 700, fontSize: '15px', color: '#0f172a' }}>
            {documentTitle}
          </div>
          <div style={{ fontSize: '11px', color: '#64748b' }}>
            YPmind 마인드맵 • 총 {treeStats.total}개 노드 ({layoutMode === 'balanced' ? '좌우 균형형' : '우측 트리형'})
          </div>
        </div>
        <div className="print-mindmap-figure">
          {printMindmapSvgDataUrl && (
            <img
              src={printMindmapSvgDataUrl}
              alt={`${documentTitle} 마인드맵 인쇄 이미지`}
              className="print-mindmap-img"
            />
          )}
        </div>
      </div>
    </>
  );
}
