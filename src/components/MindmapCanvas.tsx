import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  MindmapNode,
  DropPosition,
  resolveDropPosition,
  toggleMarkdownBoldInRange,
  toggleMarkdownStrikethroughInRange,
  resolveRightClickGestureDirection,
  RightClickGestureAction,
  resolveNodeImageSrc,
  findNodeById,
  findNearestVisibleNodeId,
  getLocalTodayIso,
  getOverdueLeafNodeIds,
} from '../utils/mindmapParser.ts';
import {
  computeMindmapLayout,
  LayoutMode,
  PositionedNode,
  ConnectionLine,
} from '../utils/mindmapLayout.ts';
import {
  ChevronDown,
  Plus,
  Trash2,
  Edit2,
  GripVertical,
  GripHorizontal,
  Check,
  X,
  FileText,
  LayoutGrid,
  Palette,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  clampStickyNotePosition,
  clampModalDimensions,
  calculateFittedImageModal,
} from './NodeInspector.tsx';
import { saveDataUrlOrSrcFile } from '../utils/fileSave.ts';
import {
  MindmapThemeId,
   MindmapThemeConfig,
  THEME_LIST,
  getThemeConfig,
} from '../utils/mindmapTheme.ts';

interface MindmapCanvasProps {
  root: MindmapNode;
  selectedNodeId: string | null;
  onSelectNode: (id: string | null) => void;
  onContextMenuNode?: (id: string, position?: { x: number; y: number }) => void;
  onUpdateText: (id: string, text: string) => void;
  onToggleCollapse: (id: string) => void;
  onAddChild: (parentId: string) => void;
  onAddSibling: (targetId: string) => void;
  onDeleteNode: (id: string) => void;
  onReparentNode: (
    sourceId: string,
    targetId: string,
    position?: DropPosition
  ) => void;
  onAiExpandNode: (nodeId: string) => void;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  layoutStyle?: LayoutMode;
  autoLayoutTrigger?: number;
  themeId?: MindmapThemeId;
  onChangeTheme?: (theme: MindmapThemeId) => void;
  searchQuery?: string;
  matchedNodeIds?: Set<string>;
  activeMatchNodeId?: string | null;
  focusNodeRequest?: { id: string; trigger: number } | null;
}

function renderHighlightedSegment(text: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  return parts.map((sub, idx) =>
    sub.toLowerCase() === trimmed.toLowerCase() ? (
      <mark
        key={idx}
        className="bg-amber-300 text-slate-950 px-0.5 rounded-xs font-extrabold shadow-2xs"
      >
        {sub}
      </mark>
    ) : (
      <React.Fragment key={idx}>{sub}</React.Fragment>
    )
  );
}

function renderRichInlineMarkdown(
  text: string,
  query: string,
  strongClassName: string,
  keyPrefix: string = 'm'
): React.ReactNode {
  if (!text) return null;
  const tokenRegex = /(\*\*[^*]+\*\*|~~[^~]+~~)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className={strongClassName}>
          {renderRichInlineMarkdown(part.slice(2, -2), query, strongClassName, key)}
        </strong>
      );
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return (
        <s
          key={key}
          className="line-through decoration-current"
          style={{ textDecoration: 'line-through', textDecorationThickness: '1.5px' }}
        >
          {renderRichInlineMarkdown(part.slice(2, -2), query, strongClassName, key)}
        </s>
      );
    }
    return (
      <React.Fragment key={key}>
        {renderHighlightedSegment(part, query)}
      </React.Fragment>
    );
  });
}

const MemoizedConnectionsSvg = React.memo<{
  connections: ConnectionLine[];
  themeConfig: MindmapThemeConfig;
}>(({ connections, themeConfig }) => {
  return (
    <svg
      width="1"
      height="1"
      className="canvas-bg-svg absolute top-0 left-0 pointer-events-none overflow-visible"
      style={{ zIndex: 0 }}
    >
      {connections.map((c) => {
        const dx = Math.abs(c.x2 - c.x1);
        const sign = c.direction === 'left' ? -1 : 1;
        const cx1 = c.x1 + sign * dx * 0.48;
        const cy1 = c.y1;
        const cx2 = c.x2 - sign * dx * 0.48;
        const cy2 = c.y2;
        const pathData = `M ${c.x1} ${c.y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${c.x2} ${c.y2}`;
        const strokeColor = c.color || '#3b82f6';

        return (
          <g key={c.id} data-connector-id={c.id}>
            <path
              d={pathData}
              fill="none"
              stroke={themeConfig.connectorUnderlayHex}
              strokeWidth={themeConfig.connectorStrokeWidth + 1.8}
              strokeLinecap="round"
            />
            <path
              data-testid="connector-colored-path"
              d={pathData}
              fill="none"
              stroke={strokeColor}
              strokeWidth={themeConfig.connectorStrokeWidth}
              strokeLinecap="round"
            />
            <circle
              cx={c.x2}
              cy={c.y2}
              r={themeConfig.id === 'high-contrast' ? '4' : '3'}
              fill={strokeColor}
            />
          </g>
        );
      })}
    </svg>
  );
});
MemoizedConnectionsSvg.displayName = 'MemoizedConnectionsSvg';

interface MindmapNodeCardProps {
  item: PositionedNode;
  isSelected: boolean;
  isEditing: boolean;
  editingText: string;
  editInputRef: React.RefObject<HTMLInputElement | null>;
  isDragTarget: boolean;
  dropPosition: DropPosition | null;
  isDragging: boolean;
  hasActiveSearch: boolean;
  isSearchMatch: boolean;
  isFocusedSearchMatch: boolean;
  isOverdue: boolean;
  searchQuery: string;
  themeConfig: MindmapThemeConfig;
  suppressNextContextMenuRef: React.MutableRefObject<boolean>;
  onNodeMouseDown: (e: React.MouseEvent, node: MindmapNode, isRoot: boolean) => void;
  onDragStart: (e: React.DragEvent, nodeId: string) => void;
  onDragOver: (e: React.DragEvent, nodeId: string) => void;
  onDragLeave: (e: React.DragEvent, nodeId: string) => void;
  onDrop: (e: React.DragEvent, nodeId: string) => void;
  onDragEnd: () => void;
  onSelectNode: (id: string) => void;
  onContextMenuNode?: (id: string, position?: { x: number; y: number }) => void;
  onStartEditing: (node: MindmapNode) => void;
  onChangeEditingText: (val: string) => void;
  onSaveEditing: () => void;
  onCancelEditing: () => void;
  onToggleCollapse: (id: string) => void;
  onAddChild: (id: string) => void;
  onAddSibling: (id: string) => void;
  onDeleteNode: (id: string) => void;
  onImageLoad: () => void;
  onOpenImagePreview: (nodeText: string, images: string[], index: number) => void;
}

const MemoizedNodeCard = React.memo<MindmapNodeCardProps>(
  ({
    item,
    isSelected,
    isEditing,
    editingText,
    editInputRef,
    isDragTarget,
    dropPosition,
    isDragging,
    hasActiveSearch,
    isSearchMatch,
    isFocusedSearchMatch,
    isOverdue,
    searchQuery,
    themeConfig,
    suppressNextContextMenuRef,
    onNodeMouseDown,
    onDragStart,
    onDragOver,
    onDragLeave,
    onDrop,
    onDragEnd,
    onSelectNode,
    onContextMenuNode,
    onStartEditing,
    onChangeEditingText,
    onSaveEditing,
    onCancelEditing,
    onToggleCollapse,
    onAddChild,
    onAddSibling,
    onDeleteNode,
    onImageLoad,
    onOpenImagePreview,
  }) => {
    const { node, x, y, width, height, color, isRoot, direction } = item;
    const [isHovered, setIsHovered] = useState(false);
    const hasChildren = node.children.length > 0;
    const isCollapsed = Boolean(node.collapsed);
    const isLeftBranch = !isRoot && direction === 'left';

    return (
      <div
        data-node-id={node.id}
        data-node-level={node.level}
        data-search-match={isSearchMatch ? 'true' : undefined}
        data-search-active={isFocusedSearchMatch ? 'true' : undefined}
        data-overdue={isOverdue ? 'true' : undefined}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onMouseDown={(e) => onNodeMouseDown(e, node, isRoot)}
        onDragStart={(e) => onDragStart(e, node.id)}
        onDragOver={(e) => onDragOver(e, node.id)}
        onDragLeave={(e) => onDragLeave(e, node.id)}
        onDrop={(e) => onDrop(e, node.id)}
        onDragEnd={onDragEnd}
        onClick={(e) => {
          e.stopPropagation();
          onSelectNode(node.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (suppressNextContextMenuRef.current) {
            suppressNextContextMenuRef.current = false;
            return;
          }
          onSelectNode(node.id);
          onContextMenuNode?.(node.id, { x: e.clientX, y: e.clientY });
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onStartEditing(node);
        }}
        style={{
          left: `${x}px`,
          top: `${y}px`,
          width: `${width}px`,
          minHeight: `${height}px`,
          height: `${height}px`,
          zIndex: isDragging
            ? 60
            : isFocusedSearchMatch
            ? 40
            : isSelected || isSearchMatch || isHovered
            ? 30
            : isOverdue
            ? 25
            : isRoot
            ? 20
            : 10,
        }}
        className={`group absolute rounded-lg transition-colors duration-100 flex flex-col justify-center px-3 py-[3px] cursor-pointer ${
          isSearchMatch
            ? 'bg-amber-50 text-slate-900 font-semibold border-2 border-amber-400 shadow-md'
            : isOverdue
            ? 'bg-red-50 text-red-950 font-semibold border-2 border-red-400 shadow-md'
            : node.inverted
            ? 'bg-black text-white border border-slate-700 shadow-md'
            : isRoot
            ? themeConfig.rootNodeClass
            : node.level === 1
            ? themeConfig.level1NodeClass
            : themeConfig.subNodeClass
        } ${
          isFocusedSearchMatch
            ? 'ring-4 ring-amber-500 ring-offset-2 border-amber-600 shadow-xl scale-[1.03]'
            : isSearchMatch
            ? 'ring-2 ring-amber-400/80 border-amber-500'
            : isSelected && isOverdue
            ? 'ring-3 ring-blue-500 ring-offset-2 border-red-600 shadow-lg'
            : isOverdue
            ? 'ring-4 ring-red-500 ring-offset-2 border-red-600 shadow-xl scale-[1.03]'
            : isSelected
            ? 'ring-3 ring-blue-500 ring-offset-2 border-blue-600 shadow-md'
            : ''
        } ${
          hasActiveSearch && !isSearchMatch ? 'opacity-45 hover:opacity-90' : ''
        } ${
          isDragTarget && dropPosition === 'inside'
            ? 'ring-4 ring-emerald-500 scale-105 bg-emerald-50 border-dashed border-emerald-600'
            : isDragTarget && (dropPosition === 'before' || dropPosition === 'after')
            ? 'ring-2 ring-blue-500 bg-blue-50/70'
            : ''
        } ${isDragging ? 'node-dragging' : ''}`}
      >
        {/* Same-Level Reorder & Child Drop Visual Indicators */}
        {isDragTarget && dropPosition === 'before' && (
          <div
            data-testid="drop-indicator-before"
            className="pointer-events-none absolute -top-2.5 left-0 right-0 z-50 flex items-center"
          >
            <div className="w-2.5 h-2.5 rounded-full bg-blue-600 -ml-1 shadow-xs" />
            <div className="flex-1 h-1 bg-blue-600 rounded-full shadow-xs" />
            <span className="ml-1 px-1.5 py-0.2 bg-blue-600 text-white text-[9px] font-bold rounded shadow-xs whitespace-nowrap">
              ▲ 위로 순서 이동
            </span>
          </div>
        )}
        {isDragTarget && dropPosition === 'after' && (
          <div
            data-testid="drop-indicator-after"
            className="pointer-events-none absolute -bottom-2.5 left-0 right-0 z-50 flex items-center"
          >
            <div className="w-2.5 h-2.5 rounded-full bg-blue-600 -ml-1 shadow-xs" />
            <div className="flex-1 h-1 bg-blue-600 rounded-full shadow-xs" />
            <span className="ml-1 px-1.5 py-0.2 bg-blue-600 text-white text-[9px] font-bold rounded shadow-xs whitespace-nowrap">
              ▼ 아래로 순서 이동
            </span>
          </div>
        )}
        {isDragTarget && dropPosition === 'inside' && (
          <span
            data-testid="drop-indicator-inside"
            className="pointer-events-none absolute -top-5 right-2 z-50 px-1.5 py-0.5 bg-emerald-600 text-white text-[9px] font-bold rounded shadow-xs whitespace-nowrap"
          >
            ↳ 하위 노드로 이동
          </span>
        )}

        {/* Active Search Match & Overdue Schedule Focus Indicator Pills */}
        {(isFocusedSearchMatch || isOverdue) && (
          <div className="absolute -top-5 left-2 flex items-center gap-1 pointer-events-none">
            {isFocusedSearchMatch && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-extrabold text-[9px] shadow-sm tracking-tight whitespace-nowrap">
                검색 포커스
              </span>
            )}
            {isOverdue && (
              <span
                data-testid="overdue-focus-badge"
                className="px-1.5 py-0.5 rounded bg-red-600 text-white font-extrabold text-[9px] shadow-sm tracking-tight whitespace-nowrap"
              >
                일정 초과
              </span>
            )}
          </div>
        )}

        {/* Dynamic Accent Border Color for non-root */}
        {!isRoot && !isSelected && !isSearchMatch && !isOverdue && (
          <div
            className="absolute inset-0 rounded-lg pointer-events-none"
            style={{
              borderLeftWidth: isLeftBranch ? '1px' : '5px',
              borderRightWidth: isLeftBranch ? '5px' : '1px',
              borderLeftColor: isLeftBranch
                ? node.level === 1
                  ? themeConfig.id === 'high-contrast'
                    ? color || '#ffffff'
                    : `${color}66`
                  : themeConfig.nodeBorderFallbackHex
                : color || '#3b82f6',
              borderRightColor: isLeftBranch
                ? color || '#3b82f6'
                : node.level === 1
                ? themeConfig.id === 'high-contrast'
                  ? color || '#ffffff'
                  : `${color}66`
                : themeConfig.nodeBorderFallbackHex,
              borderTopColor:
                node.level === 1
                  ? themeConfig.id === 'high-contrast'
                    ? color || '#ffffff'
                    : `${color}66`
                  : themeConfig.nodeBorderFallbackHex,
              borderBottomColor:
                node.level === 1
                  ? themeConfig.id === 'high-contrast'
                    ? color || '#ffffff'
                    : `${color}66`
                  : themeConfig.nodeBorderFallbackHex,
            }}
          />
        )}

        {/* Node Card Content */}
        <div
          data-node-content-id={node.id}
          data-is-root={isRoot ? 'true' : 'false'}
          className={`relative flex items-center justify-between gap-1.5 w-full ${
            isLeftBranch ? 'flex-row-reverse' : 'flex-row'
          }`}
        >
          {/* Drag Handle */}
          {!isRoot && (
            <span
              className="opacity-0 group-hover:opacity-60 transition-opacity cursor-grab active:cursor-grabbing text-slate-400 shrink-0 -mx-1"
              title="드래그하여 같은 레벨 순서 변경 또는 다른 노드의 하위로 이동"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>
          )}

          {/* Main Text Content or Editing Input */}
          <div className="flex-1 min-w-0">
            {isEditing ? (
              <div
                className="flex items-center space-x-1"
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  ref={editInputRef}
                  type="text"
                  value={editingText}
                  onChange={(e) => onChangeEditingText(e.target.value)}
                  onKeyDown={(e) => {
                    const isMod = e.ctrlKey || e.metaKey;
                    const isBold = isMod && e.key.toLowerCase() === 'b';
                    const isStrike =
                      isMod && (e.key === '5' || e.code === 'Digit5');
                    if (isBold || isStrike) {
                      e.preventDefault();
                      const el = e.currentTarget;
                      const toggleFn = isBold
                        ? toggleMarkdownBoldInRange
                        : toggleMarkdownStrikethroughInRange;
                      const { text: nextVal, selectionStart, selectionEnd } =
                        toggleFn(
                          editingText,
                          el.selectionStart ?? 0,
                          el.selectionEnd ?? 0
                        );
                      onChangeEditingText(nextVal);
                      requestAnimationFrame(() => {
                        el.setSelectionRange(selectionStart, selectionEnd);
                      });
                      return;
                    }
                    if (e.key === 'Enter') onSaveEditing();
                    if (e.key === 'Escape') onCancelEditing();
                  }}
                  className="w-full text-xs px-2 py-0.5 rounded bg-white text-slate-900 border border-blue-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={onSaveEditing}
                  className="p-1 hover:bg-emerald-100 text-emerald-600 rounded"
                  title="저장 (Enter)"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onCancelEditing}
                  className="p-1 hover:bg-red-100 text-red-600 rounded"
                  title="취소 (Esc)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="w-full">
                <span
                  className={`block leading-snug break-words whitespace-pre-wrap select-none ${
                    isRoot
                      ? 'text-sm font-bold tracking-tight text-center'
                      : node.level === 1
                      ? 'text-xs font-semibold'
                      : 'text-[11.5px]'
                  }`}
                  title={node.text}
                >
                  {renderRichInlineMarkdown(
                    node.text,
                    searchQuery,
                    `font-extrabold ${
                      isSearchMatch
                        ? 'text-slate-900'
                        : isOverdue
                        ? 'text-red-950'
                        : node.inverted
                        ? 'text-white'
                        : isRoot
                        ? themeConfig.rootStrongTextClass
                        : themeConfig.nodeStrongTextClass
                    }`
                  )}
                </span>
                {node.note && (
                  <p
                    className={`text-[10px] break-words whitespace-pre-wrap mt-0.5 font-normal leading-tight ${
                      isSearchMatch
                        ? 'text-slate-600'
                        : isOverdue
                        ? 'text-red-700'
                        : node.inverted
                        ? 'text-slate-200'
                        : themeConfig.nodeNoteTextClass
                    }`}
                  >
                    {renderRichInlineMarkdown(
                      node.note,
                      searchQuery,
                      `font-bold ${
                        isSearchMatch
                          ? 'text-slate-900'
                          : isOverdue
                          ? 'text-red-950'
                          : node.inverted
                          ? 'text-white'
                          : themeConfig.nodeStrongTextClass
                      }`
                    )}
                  </p>
                )}
                {node.images && node.images.length > 0 && (
                  <div className="mt-1 flex items-center flex-wrap gap-1">
                    {node.images.map((imgToken, imgIdx) => {
                      const resolvedSrc = resolveNodeImageSrc(imgToken);
                      return (
                        <img
                          key={`${imgToken}_${imgIdx}`}
                          src={resolvedSrc}
                          loading="lazy"
                          decoding="async"
                          alt={`노드 첨부 이미지 ${imgIdx + 1}`}
                          onLoad={onImageLoad}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenImagePreview(node.text, node.images!, imgIdx);
                          }}
                          className="w-9 h-9 object-cover rounded border border-slate-300/80 shadow-2xs hover:ring-2 hover:ring-blue-500 transition-transform hover:scale-105 cursor-pointer bg-white"
                          title="클릭하여 첨부 이미지 크게 보기"
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Expand/Collapse Button (if has children) */}
          {hasChildren && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse(node.id);
              }}
              className={`shrink-0 flex items-center justify-center rounded-full transition-colors ${
                isRoot
                  ? 'bg-blue-900/60 text-white hover:bg-blue-900 w-5 h-5 text-[10px]'
                  : isCollapsed
                  ? `${themeConfig.collapsedBadgeClass} px-1.5 py-0.5 text-[10px] font-bold shadow-2xs`
                  : `${themeConfig.collapseBtnClass} w-5 h-5 text-[10px]`
              }`}
              title={isCollapsed ? `${node.children.length}개 항목 펼치기` : '접기'}
            >
              {isCollapsed ? (
                <span className="flex items-center space-x-0.5">
                  <Plus className="w-2.5 h-2.5" />
                  <span>{node.children.length}</span>
                </span>
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}
        </div>

        {/* Quick Action Ribbon — only mounted in DOM when node is selected or hovered */}
        {(isSelected || isHovered) && !isEditing && !isDragging && (
          <div
            data-testid="node-quick-actions"
            className="absolute -bottom-8 left-1/2 -translate-x-1/2 flex items-center space-x-1 bg-slate-900/95 text-white px-2.5 py-1 rounded-md shadow-lg border border-slate-700/80 text-[10.5px] z-50 pointer-events-auto backdrop-blur-xs transition-opacity whitespace-nowrap"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => onAddChild(node.id)}
              className="flex items-center space-x-0.5 hover:text-blue-300 px-1 py-0.5 rounded hover:bg-slate-800"
              title="하위 자식 노드 추가 (Tab)"
            >
              <Plus className="w-3 h-3 text-blue-400" />
              <span>자식</span>
            </button>
            <span className="text-slate-600">|</span>
            <button
              type="button"
              onClick={() => onAddSibling(node.id)}
              className="flex items-center space-x-0.5 hover:text-indigo-300 px-1 py-0.5 rounded hover:bg-slate-800"
              title="형제 노드 추가 (Enter)"
            >
              <Plus className="w-3 h-3 text-indigo-400" />
              <span>형제</span>
            </button>
            <span className="text-slate-600">|</span>
            <button
              type="button"
              onClick={() => onStartEditing(node)}
              className="flex items-center space-x-0.5 hover:text-emerald-300 px-1 py-0.5 rounded hover:bg-slate-800"
              title="내용 수정 (더블클릭/F2)"
            >
              <Edit2 className="w-3 h-3 text-emerald-400" />
              <span>수정</span>
            </button>
            {!isRoot && (
              <>
                <span className="text-slate-600">|</span>
                <button
                  type="button"
                  onClick={() => onDeleteNode(node.id)}
                  className="flex items-center space-x-0.5 hover:text-red-300 px-1 py-0.5 rounded hover:bg-slate-800"
                  title="노드 삭제 (Del)"
                >
                  <Trash2 className="w-3 h-3 text-red-400" />
                  <span>삭제</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  }
);
MemoizedNodeCard.displayName = 'MemoizedNodeCard';

export const MindmapCanvas: React.FC<MindmapCanvasProps> = ({
  root,
  selectedNodeId,
  onSelectNode,
  onContextMenuNode,
  onUpdateText,
  onToggleCollapse,
  onAddChild,
  onAddSibling,
  onDeleteNode,
  onReparentNode,
  zoom,
  setZoom,
  layoutStyle = 'balanced',
  autoLayoutTrigger = 0,
  themeId = 'fluent-light',
  onChangeTheme,
  searchQuery = '',
  matchedNodeIds,
  activeMatchNodeId = null,
  focusNodeRequest = null,
}) => {
  const themeConfig = useMemo(() => getThemeConfig(themeId), [themeId]);
  const [todayIso, setTodayIso] = useState<string>(() => getLocalTodayIso());

  useEffect(() => {
    const syncToday = () => {
      const next = getLocalTodayIso();
      setTodayIso((prev) => (prev === next ? prev : next));
    };
    const timer = window.setInterval(syncToday, 60_000);
    window.addEventListener('focus', syncToday);
    document.addEventListener('visibilitychange', syncToday);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncToday);
      document.removeEventListener('visibilitychange', syncToday);
    };
  }, []);

  const overdueLeafNodeIds = useMemo(
    () => getOverdueLeafNodeIds(root, todayIso),
    [root, todayIso]
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 60, y: 40 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const livePanRef = useRef<{ x: number; y: number }>({ x: 60, y: 40 });
  const panRafRef = useRef<number | null>(null);
  const [showLayoutToast, setShowLayoutToast] = useState(false);

  // In-place inline editing
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);

  // Drag and drop state
  const [draggedNodeId, setDraggedNodeId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<DropPosition | null>(null);
  const [isPointerTracking, setIsPointerTracking] = useState(false);
  const pendingMouseDragRef = useRef<{
    nodeId: string;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const activeDropRef = useRef<{
    targetId: string | null;
    position: DropPosition | null;
  }>({ targetId: null, position: null });

  // Dynamically measured DOM heights per node ID to guarantee long text never overflows
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});
  const [imageLoadTick, setImageLoadTick] = useState<number>(0);
  const imageLoadRafRef = useRef<number | null>(null);

  const scheduleImageLoadTick = useCallback(() => {
    if (imageLoadRafRef.current !== null) return;
    imageLoadRafRef.current = requestAnimationFrame(() => {
      imageLoadRafRef.current = null;
      setImageLoadTick((t) => t + 1);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (imageLoadRafRef.current !== null) {
        cancelAnimationFrame(imageLoadRafRef.current);
      }
      if (panRafRef.current !== null) {
        cancelAnimationFrame(panRafRef.current);
      }
    };
  }, []);

  // Canvas-level image preview modal when clicking an attached image thumbnail on a node
  const [canvasPreviewImage, setCanvasPreviewImage] = useState<{
    nodeText?: string;
    images: string[];
    index: number;
  } | null>(null);
  const [canvasPreviewPos, setCanvasPreviewPos] = useState<{ x: number; y: number }>({
    x: 420,
    y: 120,
  });
  const [isCanvasPreviewDragging, setIsCanvasPreviewDragging] = useState(false);
  const canvasPreviewDragOffsetRef = useRef<{ dx: number; dy: number }>({
    dx: 0,
    dy: 0,
  });
  const canvasPreviewModalRef = useRef<HTMLDivElement | null>(null);

  // Resizable Canvas Image Preview Modal size & zoom
  const [canvasPreviewSize, setCanvasPreviewSize] = useState<{ width: number; height: number }>({
    width: 580,
    height: 440,
  });
  const [isCanvasPreviewResizing, setIsCanvasPreviewResizing] = useState(false);
  const [canvasPreviewZoom, setCanvasPreviewZoom] = useState<number>(1);
  const canvasPreviewResizeStartRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  }>({ startX: 0, startY: 0, startW: 580, startH: 440 });

  const activeCanvasPreviewSrc = useMemo(() => {
    if (!canvasPreviewImage || !canvasPreviewImage.images[canvasPreviewImage.index]) return '';
    return resolveNodeImageSrc(canvasPreviewImage.images[canvasPreviewImage.index]);
  }, [canvasPreviewImage]);

  // Recalculate canvas image preview modal to be full/fitted to the image dimensions (꽉 찬 사이즈)
  useEffect(() => {
    if (!canvasPreviewImage || !activeCanvasPreviewSrc) return;
    const img = new Image();
    img.onload = () => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
      const fitted = calculateFittedImageModal(
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        vw,
        vh
      );
      setCanvasPreviewSize({ width: fitted.width, height: fitted.height });
      setCanvasPreviewPos({ x: fitted.x, y: fitted.y });
    };
    img.src = activeCanvasPreviewSrc;
  }, [canvasPreviewImage?.index, activeCanvasPreviewSrc]);

  useEffect(() => {
    if (!isCanvasPreviewDragging) return;

    const handlePreviewMove = (e: MouseEvent) => {
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const modalW = canvasPreviewModalRef.current?.offsetWidth || canvasPreviewSize.width;
      const modalH = canvasPreviewModalRef.current?.offsetHeight || canvasPreviewSize.height;
      const nextX = e.clientX - canvasPreviewDragOffsetRef.current.dx;
      const nextY = e.clientY - canvasPreviewDragOffsetRef.current.dy;
      setCanvasPreviewPos(
        clampStickyNotePosition(nextX, nextY, vw, vh, modalW, modalH)
      );
    };

    const handlePreviewUp = () => {
      setIsCanvasPreviewDragging(false);
    };

    window.addEventListener('mousemove', handlePreviewMove);
    window.addEventListener('mouseup', handlePreviewUp);
    return () => {
      window.removeEventListener('mousemove', handlePreviewMove);
      window.removeEventListener('mouseup', handlePreviewUp);
    };
  }, [isCanvasPreviewDragging, canvasPreviewSize.height, canvasPreviewSize.width]);

  // Global listeners while resizing the Canvas Image Preview Modal
  useEffect(() => {
    if (!isCanvasPreviewResizing) return;

    const handleResizeMove = (clientX: number, clientY: number) => {
      const dx = clientX - canvasPreviewResizeStartRef.current.startX;
      const dy = clientY - canvasPreviewResizeStartRef.current.startY;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
      const minW = 280;
      const minH = 200;
      const maxW = Math.max(minW, vw - canvasPreviewPos.x - 16);
      const maxH = Math.max(minH, vh - canvasPreviewPos.y - 16);

      const targetW = canvasPreviewResizeStartRef.current.startW + dx;
      const targetH = canvasPreviewResizeStartRef.current.startH + dy;

      const clamped = clampModalDimensions(targetW, targetH, minW, minH, maxW, maxH);
      setCanvasPreviewSize(clamped);
    };

    const onPointerMove = (e: PointerEvent) => handleResizeMove(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        if (e.cancelable) e.preventDefault();
        handleResizeMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const onMouseMove = (e: MouseEvent) => handleResizeMove(e.clientX, e.clientY);
    const onResizeEnd = () => setIsCanvasPreviewResizing(false);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onResizeEnd);
    window.addEventListener('pointercancel', onResizeEnd);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onResizeEnd);
    window.addEventListener('touchcancel', onResizeEnd);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onResizeEnd);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onResizeEnd);
      window.removeEventListener('pointercancel', onResizeEnd);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onResizeEnd);
      window.removeEventListener('touchcancel', onResizeEnd);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onResizeEnd);
    };
  }, [isCanvasPreviewResizing, canvasPreviewPos.x, canvasPreviewPos.y]);

  // Right-click mouse drag gesture state (Horizontal = Child Node, Vertical = Sibling Node)
  const rightClickGestureRef = useRef<{
    targetNodeId: string;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    action: RightClickGestureAction;
    triggered: boolean;
  } | null>(null);
  const suppressNextContextMenuRef = useRef<boolean>(false);
  const [activeGesture, setActiveGesture] = useState<{
    targetNodeId: string;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    action: RightClickGestureAction;
  } | null>(null);

  // Focus edit input when activated
  useEffect(() => {
    if (editingNodeId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingNodeId]);

  // Compute non-overlapping, balanced layout via dedicated layout engine
  const { rootItem, flatNodes, connections, bounds } = useMemo(
    () => computeMindmapLayout(root, layoutStyle, measuredHeights),
    [root, layoutStyle, measuredHeights]
  );

  // Sync actual rendered DOM text heights so multi-line nodes never overflow their box
  useEffect(() => {
    if (!containerRef.current) return;
    const frameId = requestAnimationFrame(() => {
      if (!containerRef.current) return;
      const contentEls = containerRef.current.querySelectorAll<HTMLElement>(
        '[data-node-content-id]'
      );
      if (contentEls.length === 0) return;

      const measuredEntries: Array<[string, number]> = [];
      contentEls.forEach((el) => {
        const nodeId = el.getAttribute('data-node-content-id');
        if (!nodeId) return;
        const isRootNode = el.getAttribute('data-is-root') === 'true';
        const requiredHeight = Math.ceil(el.offsetHeight + (isRootNode ? 10 : 8));
        if (requiredHeight > 0) {
          measuredEntries.push([nodeId, requiredHeight]);
        }
      });

      if (measuredEntries.length === 0) return;

      setMeasuredHeights((prev) => {
        let hasChange = false;
        let nextHeights: Record<string, number> | null = null;
        for (const [nodeId, requiredHeight] of measuredEntries) {
          if (Math.abs((prev[nodeId] || 0) - requiredHeight) >= 1) {
            if (!nextHeights) nextHeights = { ...prev };
            nextHeights[nodeId] = requiredHeight;
            hasChange = true;
          }
        }
        return hasChange && nextHeights ? nextHeights : prev;
      });
    });

    return () => cancelAnimationFrame(frameId);
  }, [root, layoutStyle, editingNodeId, imageLoadTick]);

  // Helper to center root or fit the entire mindmap cleanly in the viewport
  const centerAndBalanceView = useCallback(
    (fitAll: boolean = true) => {
      if (!containerRef.current || !rootItem) return;
      const containerW = containerRef.current.clientWidth || 850;
      const containerH = containerRef.current.clientHeight || 720;

      if (fitAll && bounds.width > 0 && bounds.height > 0) {
        const paddingX = 64;
        const paddingY = 64;
        const scaleX = (containerW - paddingX) / bounds.width;
        const scaleY = (containerH - paddingY) / bounds.height;
        const optimalZoom = Math.min(1.0, Math.max(0.45, Math.min(scaleX, scaleY)));

        const centerX = bounds.minX + bounds.width / 2;
        const centerY = bounds.minY + bounds.height / 2;

        setZoom(Number(optimalZoom.toFixed(2)));
        setPan({
          x: Math.round(containerW / 2 - centerX * optimalZoom),
          y: Math.round(containerH / 2 - centerY * optimalZoom),
        });
      } else {
        const rootCenterX = rootItem.x + rootItem.width / 2;
        const rootCenterY = rootItem.y + rootItem.height / 2;
        const targetX =
          layoutStyle === 'balanced'
            ? containerW / 2 - rootCenterX
            : 60 - rootItem.x;
        const targetY = containerH / 2 - rootCenterY;
        setPan({
          x: Math.round(targetX),
          y: Math.round(targetY),
        });
      }
    },
    [bounds, layoutStyle, rootItem, setZoom]
  );

  // Center and fit view on initial mount
  useEffect(() => {
    centerAndBalanceView(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const centerAndBalanceViewRef = useRef(centerAndBalanceView);
  centerAndBalanceViewRef.current = centerAndBalanceView;

  // Respond to explicit Auto-Layout, Fit-to-Screen, or Expand triggers only
  useEffect(() => {
    if (autoLayoutTrigger > 0) {
      centerAndBalanceViewRef.current(true);
      setShowLayoutToast(true);
      const timer = setTimeout(() => setShowLayoutToast(false), 2600);
      return () => clearTimeout(timer);
    }
  }, [autoLayoutTrigger]);

  // Smoothly pan to center the currently focused search match node
  useEffect(() => {
    if (!activeMatchNodeId || !containerRef.current) return;
    const matchedItem = flatNodes.find((item) => item.node.id === activeMatchNodeId);
    if (!matchedItem) return;

    const containerW = containerRef.current.clientWidth || 850;
    const containerH = containerRef.current.clientHeight || 720;
    const nodeCenterX = matchedItem.x + matchedItem.width / 2;
    const nodeCenterY = matchedItem.y + matchedItem.height / 2;

    setPan({
      x: Math.round(containerW / 2 - nodeCenterX * zoom),
      y: Math.round(containerH / 2 - nodeCenterY * zoom),
    });
  }, [activeMatchNodeId, flatNodes, zoom]);

  // Keep newly created child/sibling node visible & focused without changing zoom
  const flatNodesRef = useRef(flatNodes);
  flatNodesRef.current = flatNodes;
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    if (!focusNodeRequest || !containerRef.current) return;
    if (document.activeElement instanceof HTMLButtonElement) {
      document.activeElement.blur();
    }
    const targetItem = flatNodesRef.current.find(
      (item) => item.node.id === focusNodeRequest.id
    );
    if (!targetItem) return;

    const containerW = containerRef.current.clientWidth || 850;
    const containerH = containerRef.current.clientHeight || 720;
    const curZoom = zoomRef.current;
    const curPan = panRef.current;
    const margin = 48;

    const screenLeft = targetItem.x * curZoom + curPan.x;
    const screenRight = (targetItem.x + targetItem.width) * curZoom + curPan.x;
    const screenTop = targetItem.y * curZoom + curPan.y;
    const screenBottom = (targetItem.y + targetItem.height) * curZoom + curPan.y;

    const isOutOfView =
      screenLeft < margin ||
      screenRight > containerW - margin ||
      screenTop < margin ||
      screenBottom > containerH - margin;

    if (isOutOfView) {
      const nodeCenterX = targetItem.x + targetItem.width / 2;
      const nodeCenterY = targetItem.y + targetItem.height / 2;
      setPan({
        x: Math.round(containerW / 2 - nodeCenterX * curZoom),
        y: Math.round(containerH / 2 - nodeCenterY * curZoom),
      });
    }
  }, [focusNodeRequest]);

  // Handle Canvas Panning & Right-Click Gesture Start on Canvas
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button === 2) {
      const clickedNodeEl = (e.target as HTMLElement).closest('[data-node-id]');
      const clickedNodeId = clickedNodeEl?.getAttribute('data-node-id');
      const rawTargetId =
        clickedNodeId && findNodeById(root, clickedNodeId)
          ? clickedNodeId
          : selectedNodeId;
      const targetNodeId = findNearestVisibleNodeId(root, rawTargetId);
      if (targetNodeId) {
        if (selectedNodeId !== targetNodeId) {
          onSelectNode(targetNodeId);
        }
        rightClickGestureRef.current = {
          targetNodeId,
          startX: e.clientX,
          startY: e.clientY,
          currentX: e.clientX,
          currentY: e.clientY,
          action: null,
          triggered: false,
        };
        setIsPointerTracking(true);
      }
      return;
    }

    if (
      e.target === containerRef.current ||
      (e.target as HTMLElement).classList.contains('canvas-bg')
    ) {
      setIsPanning(true);
      const startOffset = { x: e.clientX - pan.x, y: e.clientY - pan.y };
      panStartRef.current = startOffset;
      livePanRef.current = pan;
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isPanning) {
      const nextPan = {
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      };
      livePanRef.current = nextPan;
      // Directly update GPU transform for instant 0-latency feedback
      if (worldRef.current) {
        worldRef.current.style.transform = `translate3d(${nextPan.x}px, ${nextPan.y}px, 0) scale(${zoomRef.current})`;
      }
      // Throttle React state sync to animation frames
      if (panRafRef.current === null) {
        panRafRef.current = requestAnimationFrame(() => {
          panRafRef.current = null;
          setPan(livePanRef.current);
        });
      }
    }
  };

  const handleMouseUp = () => {
    if (isPanning) {
      if (panRafRef.current !== null) {
        cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
      setPan(livePanRef.current);
      setIsPanning(false);
    }
  };

  // Zoom via wheel
  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
      setZoom((prev) => Math.min(2.5, Math.max(0.3, prev * zoomFactor)));
    } else {
      setPan((prev) => {
        const next = {
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        };
        livePanRef.current = next;
        return next;
      });
    }
  };

  // Start in-place editing
  const startEditing = useCallback((node: MindmapNode) => {
    setEditingNodeId(node.id);
    setEditingText(node.text);
  }, []);

  const saveEditing = useCallback(() => {
    if (editingNodeId) {
      if (editingText.trim()) {
        onUpdateText(editingNodeId, editingText.trim());
      }
      setEditingNodeId(null);
    }
  }, [editingNodeId, editingText, onUpdateText]);

  const cancelEditing = useCallback(() => {
    setEditingNodeId(null);
  }, []);

  // Mouse-based Drag and Drop & Right-Click Gesture (Horizontal = Child, Vertical = Sibling)
  // Only attach global window mousemove/mouseup listeners while a drag or gesture is actively initiated!
  useEffect(() => {
    if (!isPointerTracking) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      // 1. Check Right-Click Gesture Drag
      const gesture = rightClickGestureRef.current;
      if (gesture) {
        const dx = e.clientX - gesture.startX;
        const dy = e.clientY - gesture.startY;
        const action = resolveRightClickGestureDirection(dx, dy, 24);
        gesture.currentX = e.clientX;
        gesture.currentY = e.clientY;
        gesture.action = action;
        if (action !== null) {
          gesture.triggered = true;
          setActiveGesture({
            targetNodeId: gesture.targetNodeId,
            startX: gesture.startX,
            startY: gesture.startY,
            currentX: e.clientX,
            currentY: e.clientY,
            action,
          });
        } else if (gesture.triggered) {
          setActiveGesture(null);
        }
        return;
      }

      // 2. Check Left-Click Node Drag & Reorder
      const pending = pendingMouseDragRef.current;
      if (!pending) return;

      const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
      if (!pending.active) {
        if (dist < 6) return;
        pending.active = true;
        setDraggedNodeId(pending.nodeId);
      }

      const els = document.elementsFromPoint(e.clientX, e.clientY);
      let matchedNodeEl: HTMLElement | null = null;
      for (const el of els) {
        const candidate = el.closest('[data-node-id]') as HTMLElement | null;
        if (
          candidate &&
          candidate.getAttribute('data-node-id') !== pending.nodeId
        ) {
          matchedNodeEl = candidate;
          break;
        }
      }

      if (matchedNodeEl) {
        const targetId = matchedNodeEl.getAttribute('data-node-id')!;
        const rect = matchedNodeEl.getBoundingClientRect();
        const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
        const computedPos = resolveDropPosition(root, pending.nodeId, targetId, relY);
        if (
          activeDropRef.current.targetId !== targetId ||
          activeDropRef.current.position !== computedPos
        ) {
          activeDropRef.current = { targetId, position: computedPos };
          setDropTargetId(targetId);
          setDropPosition(computedPos);
        }
      } else if (activeDropRef.current.targetId !== null) {
        activeDropRef.current = { targetId: null, position: null };
        setDropTargetId(null);
        setDropPosition(null);
      }
    };

    const handleWindowMouseUp = () => {
      setIsPointerTracking(false);

      // 1. Complete Right-Click Gesture if active
      if (rightClickGestureRef.current) {
        const gesture = rightClickGestureRef.current;
        rightClickGestureRef.current = null;
        setActiveGesture(null);

        if (gesture.triggered && gesture.action) {
          suppressNextContextMenuRef.current = true;
          if (gesture.action === 'child') {
            onAddChild(gesture.targetNodeId);
          } else if (gesture.action === 'sibling') {
            onAddSibling(gesture.targetNodeId);
          }
          return;
        }
      }

      // 2. Complete Left-Click Node Drag & Drop
      const pending = pendingMouseDragRef.current;
      if (!pending) return;

      if (
        pending.active &&
        activeDropRef.current.targetId &&
        activeDropRef.current.position
      ) {
        onReparentNode(
          pending.nodeId,
          activeDropRef.current.targetId,
          activeDropRef.current.position
        );
      }

      pendingMouseDragRef.current = null;
      activeDropRef.current = { targetId: null, position: null };
      setDraggedNodeId(null);
      setDropTargetId(null);
      setDropPosition(null);
    };

    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [isPointerTracking, onAddChild, onAddSibling, onReparentNode, onSelectNode, root]);

  const handleNodeMouseDown = useCallback(
    (e: React.MouseEvent, node: MindmapNode, isRoot: boolean) => {
      if (e.button === 2) {
        e.stopPropagation();
        const targetNodeId = node.id;
        if (selectedNodeId !== node.id) {
          onSelectNode(node.id);
        }
        rightClickGestureRef.current = {
          targetNodeId,
          startX: e.clientX,
          startY: e.clientY,
          currentX: e.clientX,
          currentY: e.clientY,
          action: null,
          triggered: false,
        };
        setIsPointerTracking(true);
        return;
      }
      if (e.button !== 0 || isRoot || editingNodeId === node.id) return;
      if ((e.target as HTMLElement).closest('button, input, textarea')) return;
      e.stopPropagation();
      pendingMouseDragRef.current = {
        nodeId: node.id,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
      };
      setIsPointerTracking(true);
    },
    [editingNodeId, onSelectNode, selectedNodeId]
  );

  // HTML5 Drag and Drop handlers (fallback for synthetic drag events)
  const handleDragStart = useCallback((e: React.DragEvent, nodeId: string) => {
    e.stopPropagation();
    setDraggedNodeId(nodeId);
    e.dataTransfer.setData('text/plain', nodeId);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleDragOver = useCallback(
    (e: React.DragEvent, nodeId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const activeSourceId = draggedNodeId || e.dataTransfer.getData('text/plain');
      if (activeSourceId && activeSourceId !== nodeId) {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
        const computedPos = resolveDropPosition(root, activeSourceId, nodeId, relY);
        setDropTargetId(nodeId);
        setDropPosition(computedPos);
        e.dataTransfer.dropEffect = 'move';
      }
    },
    [draggedNodeId, root]
  );

  const handleDragLeave = useCallback(
    (e: React.DragEvent, nodeId: string) => {
      e.stopPropagation();
      if (dropTargetId === nodeId) {
        setDropTargetId(null);
        setDropPosition(null);
      }
    },
    [dropTargetId]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent, targetId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const sourceId = draggedNodeId || e.dataTransfer.getData('text/plain');
      if (sourceId && sourceId !== targetId) {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
        const finalPosition =
          dropTargetId === targetId && dropPosition
            ? dropPosition
            : resolveDropPosition(root, sourceId, targetId, relY);
        onReparentNode(sourceId, targetId, finalPosition);
      }
      setDraggedNodeId(null);
      setDropTargetId(null);
      setDropPosition(null);
    },
    [draggedNodeId, dropPosition, dropTargetId, onReparentNode, root]
  );

  const handleDragEnd = useCallback(() => {
    setDraggedNodeId(null);
    setDropTargetId(null);
    setDropPosition(null);
  }, []);

  const handleOpenImagePreview = useCallback(
    (nodeText: string, images: string[], index: number) => {
      setCanvasPreviewZoom(1);
      setCanvasPreviewImage({
        nodeText,
        images,
        index,
      });
    },
    []
  );

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="region"
      aria-label="마인드맵 시각화 캔버스"
      data-theme={themeConfig.id}
      data-grid-style={themeConfig.gridType}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onContextMenu={(e) => {
        e.preventDefault();
        if (suppressNextContextMenuRef.current) {
          suppressNextContextMenuRef.current = false;
        }
      }}
      onWheel={handleWheel}
      className={`relative w-full h-full overflow-hidden transition-colors duration-200 ${themeConfig.canvasBgClass} cursor-grab ${
        isPanning ? 'cursor-grabbing' : ''
      }`}
    >
      {/* Auto-Layout Status Confirmation Toast */}
      {showLayoutToast && (
        <div
          role="status"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-50 flex items-center space-x-2 bg-indigo-950/90 text-white px-3.5 py-1.5 rounded-full shadow-lg border border-indigo-400/40 text-xs backdrop-blur-xs animate-in fade-in slide-in-from-top-2 duration-200"
        >
          <LayoutGrid className="w-3.5 h-3.5 text-indigo-300" />
          <span className="font-medium">
            자동 레이아웃 정렬 완료 ({layoutStyle === 'balanced' ? '좌우 균형 트리' : '우측 정렬 트리'} · 노드 겹침 0건)
          </span>
        </div>
      )}

      {/* Visual Canvas World (Panned and Zoomed with GPU layer promotion & zero pan transition lag) */}
      <div
        ref={worldRef}
        className="canvas-bg absolute top-0 left-0 origin-top-left select-none overflow-visible will-change-transform"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          width: '1px',
          height: '1px',
        }}
      >
        {/* SVG Connector Lines (Memoized so pan/zoom/selection never re-renders SVG paths) */}
        <MemoizedConnectionsSvg connections={connections} themeConfig={themeConfig} />

        {/* Nodes Layer (Memoized per-node so pan/zoom/selection only updates affected node) */}
        {flatNodes.map((item) => {
          const { node } = item;
          const isSelected = selectedNodeId === node.id;
          const isEditing = editingNodeId === node.id;
          const isDragTarget = dropTargetId === node.id;
          const isDragging = draggedNodeId === node.id;
          const hasActiveSearch = searchQuery.trim().length > 0;
          const isSearchMatch = Boolean(hasActiveSearch && matchedNodeIds?.has(node.id));
          const isFocusedSearchMatch = Boolean(
            hasActiveSearch && activeMatchNodeId === node.id
          );
          const isOverdue = overdueLeafNodeIds.has(node.id);

          return (
            <MemoizedNodeCard
              key={node.id}
              item={item}
              isSelected={isSelected}
              isEditing={isEditing}
              editingText={isEditing ? editingText : ''}
              editInputRef={editInputRef}
              isDragTarget={isDragTarget}
              dropPosition={isDragTarget ? dropPosition : null}
              isDragging={isDragging}
              hasActiveSearch={hasActiveSearch}
              isSearchMatch={isSearchMatch}
              isFocusedSearchMatch={isFocusedSearchMatch}
              isOverdue={isOverdue}
              searchQuery={searchQuery}
              themeConfig={themeConfig}
              suppressNextContextMenuRef={suppressNextContextMenuRef}
              onNodeMouseDown={handleNodeMouseDown}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onDragEnd={handleDragEnd}
              onSelectNode={onSelectNode}
              onContextMenuNode={onContextMenuNode}
              onStartEditing={startEditing}
              onChangeEditingText={setEditingText}
              onSaveEditing={saveEditing}
              onCancelEditing={cancelEditing}
              onToggleCollapse={onToggleCollapse}
              onAddChild={onAddChild}
              onAddSibling={onAddSibling}
              onDeleteNode={onDeleteNode}
              onImageLoad={scheduleImageLoadTick}
              onOpenImagePreview={handleOpenImagePreview}
            />
          );
        })}
      </div>

      {/* Floating Quick Theme Switcher Overlay (Bottom-Left) */}
      {onChangeTheme && (
        <div
          role="group"
          aria-label="캔버스 테마 빠른 전환"
          className={`absolute bottom-4 left-4 flex items-center space-x-1 backdrop-blur-xs border rounded-lg shadow-md px-2 py-1 text-[11px] z-40 select-none transition-colors ${themeConfig.hudOverlayClass}`}
        >
          <Palette className="w-3.5 h-3.5 mr-1 opacity-80 shrink-0" />
          {THEME_LIST.map((t) => {
            const isActive = themeConfig.id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTheme(t.id)}
                aria-pressed={isActive}
                title={t.description}
                className={`px-2 py-0.5 rounded font-medium transition-all flex items-center space-x-1 ${
                  isActive
                    ? 'bg-indigo-600 text-white font-semibold shadow-2xs'
                    : 'hover:bg-black/10 opacity-80 hover:opacity-100'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0 border border-white/40"
                  style={{ backgroundColor: t.branchPalette[0] }}
                />
                <span>{t.shortLabel}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Floating Canvas Quick Navigation Overlay */}
      <div
        className={`absolute bottom-4 right-4 flex items-center space-x-2 backdrop-blur-xs border rounded-lg shadow-md px-2.5 py-1.5 text-xs z-40 select-none transition-colors ${themeConfig.hudOverlayClass}`}
      >
        <span className="text-[11px] font-medium text-slate-500">배율:</span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.3, z - 0.1))}
          className="p-1 hover:bg-slate-100 rounded text-slate-700"
          title="축소 (-)"
        >
          -
        </button>
        <span className="font-mono text-slate-800 font-semibold text-xs min-w-10 text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.5, z + 0.1))}
          className="p-1 hover:bg-slate-100 rounded text-slate-700"
          title="확대 (+)"
        >
          +
        </button>
        <div className="h-3 w-px bg-slate-300 mx-1" />
        <button
          type="button"
          onClick={() => centerAndBalanceView(true)}
          className="px-2 py-0.5 hover:bg-indigo-50 text-indigo-700 rounded text-[11px] font-semibold"
          title="전체 마인드맵 화면 맞춤"
        >
          전체 맞춤
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            centerAndBalanceView(false);
          }}
          className="px-2 py-0.5 hover:bg-slate-100 rounded text-slate-700 text-[11px] font-medium"
          title="루트 중심 초기화 (100%)"
        >
          초기화
        </button>
      </div>

      {/* Empty State / Hint Overlay */}
      {flatNodes.length === 1 && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-white/95 border border-slate-300 rounded-xl p-6 shadow-xl text-center max-w-sm pointer-events-none">
          <FileText className="w-8 h-8 text-blue-600 mx-auto mb-2" />
          <h4 className="font-bold text-slate-800 text-sm">마인드맵 시작하기</h4>
          <p className="text-xs text-slate-500 mt-1">
            상단의 <strong>PDF 분석</strong>을 클릭하여 문서를 불러오거나, 노드를 선택 후 <strong>Tab</strong> 키를 눌러 하위 브랜치를 추가하세요.
          </p>
        </div>
      )}

      {/* Right-Click Drag Gesture Visual Overlay */}
      {activeGesture && activeGesture.action && (
        <div
          data-testid="right-click-gesture-overlay"
          className="pointer-events-none fixed inset-0 z-50"
        >
          <svg className="w-full h-full">
            <line
              x1={activeGesture.startX}
              y1={activeGesture.startY}
              x2={activeGesture.currentX}
              y2={activeGesture.currentY}
              stroke={activeGesture.action === 'child' ? '#2563eb' : '#7c3aed'}
              strokeWidth="2.5"
              strokeDasharray="5 4"
            />
            <circle
              cx={activeGesture.startX}
              cy={activeGesture.startY}
              r="4"
              fill={activeGesture.action === 'child' ? '#2563eb' : '#7c3aed'}
            />
            <circle
              cx={activeGesture.currentX}
              cy={activeGesture.currentY}
              r="5"
              fill={activeGesture.action === 'child' ? '#2563eb' : '#7c3aed'}
            />
          </svg>
          <div
            style={{
              left: `${activeGesture.currentX + 14}px`,
              top: `${activeGesture.currentY - 16}px`,
            }}
            className={`fixed px-2.5 py-1 rounded-full text-white text-xs font-bold shadow-lg border backdrop-blur-xs flex items-center space-x-1.5 ${
              activeGesture.action === 'child'
                ? 'bg-blue-600/95 border-blue-400'
                : 'bg-purple-600/95 border-purple-400'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>
              {activeGesture.action === 'child'
                ? '↔ 수평 이동: 자식 노드 추가'
                : '↕ 상하 이동: 형제 노드 추가'}
            </span>
          </div>
        </div>
      )}

      {/* Canvas Node Image Preview Popup Modal (Non-dimmed background & Draggable) */}
      {canvasPreviewImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="첨부 이미지 미리보기"
          onClick={(e) => {
            e.stopPropagation();
            setCanvasPreviewImage(null);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setCanvasPreviewImage(null);
          }}
          className="fixed inset-0 z-[90] bg-transparent select-none"
        >
          <div
            ref={canvasPreviewModalRef}
            data-testid="canvas-image-preview-modal"
            data-pos-x={canvasPreviewPos.x}
            data-pos-y={canvasPreviewPos.y}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            style={{
              left: `${canvasPreviewPos.x}px`,
              top: `${canvasPreviewPos.y}px`,
              width: `${canvasPreviewSize.width}px`,
              height: `${canvasPreviewSize.height}px`,
            }}
            className={`fixed max-w-[calc(100vw-24px)] max-h-[86vh] bg-slate-900 border-2 border-slate-700 rounded-xl shadow-[0_22px_48px_-10px_rgba(15,23,42,0.5),0_8px_20px_-6px_rgba(15,23,42,0.3)] flex flex-col overflow-hidden transition-shadow ${
              isCanvasPreviewDragging ? 'shadow-2xl ring-2 ring-blue-400/80' : ''
            }`}
          >
            <div
              data-testid="canvas-image-preview-drag-handle"
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement).closest('button')) return;
                e.preventDefault();
                e.stopPropagation();
                canvasPreviewDragOffsetRef.current = {
                  dx: e.clientX - canvasPreviewPos.x,
                  dy: e.clientY - canvasPreviewPos.y,
                };
                setIsCanvasPreviewDragging(true);
              }}
              className={`flex items-center justify-between px-4 py-2 bg-slate-950 border-b border-slate-800 text-slate-200 text-xs gap-4 shrink-0 ${
                isCanvasPreviewDragging ? 'cursor-grabbing' : 'cursor-move'
              }`}
              title="마우스로 드래그하여 이미지 팝업 위치 이동"
            >
              <div className="flex items-center space-x-2 min-w-0 flex-1 overflow-hidden pr-2">
                <span className="font-bold text-slate-100 shrink-0">
                  📷 첨부 이미지 미리보기
                </span>
                {canvasPreviewImage.nodeText && (
                  <>
                    <span className="text-slate-500 shrink-0">|</span>
                    <span
                      className="font-semibold text-blue-300 truncate max-w-[280px]"
                      title={canvasPreviewImage.nodeText.trim()}
                    >
                      {canvasPreviewImage.nodeText.trim()}
                    </span>
                  </>
                )}
                <span className="text-[11px] text-slate-400 shrink-0 font-mono">
                  ({canvasPreviewImage.index + 1}/{canvasPreviewImage.images.length})
                </span>
              </div>
              <div className="flex items-center space-x-1">
                <button
                  type="button"
                  onClick={() =>
                    setCanvasPreviewZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))))
                  }
                  className="p-1 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                  title="축소"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono text-slate-400 w-10 text-center">
                  {Math.round(canvasPreviewZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCanvasPreviewZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))
                  }
                  className="p-1 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                  title="확대"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setCanvasPreviewZoom(1)}
                  className="p-1 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                  title="원본 비율 (100%)"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!activeCanvasPreviewSrc) return;
                    void saveDataUrlOrSrcFile({
                      src: activeCanvasPreviewSrc,
                      filename: `node-image-${canvasPreviewImage.index + 1}.png`,
                      title: '첨부 이미지 저장',
                      filters: [
                        { name: '이미지 파일 (*.png;*.jpg;*.webp)', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
                      ],
                    });
                  }}
                  className="p-1 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                  title="이미지 다운로드"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <span
                  className="p-1 text-slate-400 hover:text-white"
                  title="드래그하여 이동"
                >
                  <GripHorizontal className="w-4 h-4" />
                </span>
                <button
                  type="button"
                  onClick={() => setCanvasPreviewImage(null)}
                  aria-label="이미지 미리보기 닫기"
                  className="p-1 hover:bg-red-600/80 rounded text-slate-300 hover:text-white transition-colors ml-0.5"
                  title="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Image Viewport */}
            <div className="relative flex-1 flex items-center justify-center overflow-hidden p-2.5 w-full h-full bg-[#0b0f19]">
              {canvasPreviewImage.images.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setCanvasPreviewImage((prev) =>
                      prev
                        ? {
                            ...prev,
                            index:
                              (prev.index - 1 + prev.images.length) %
                              prev.images.length,
                          }
                        : null
                    )
                  }
                  className="absolute left-3 z-10 p-2 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white border border-slate-700 shadow-lg transition-colors"
                  title="이전 이미지"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <img
                src={activeCanvasPreviewSrc}
                alt="첨부 이미지 원본"
                style={{
                  transform: `scale(${canvasPreviewZoom})`,
                  transformOrigin: 'center center',
                }}
                className="max-w-full max-h-full object-contain rounded transition-transform duration-150 select-none pointer-events-none"
              />

              {canvasPreviewImage.images.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setCanvasPreviewImage((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index + 1) % prev.images.length,
                          }
                        : null
                    )
                  }
                  className="absolute right-3 z-10 p-2 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white border border-slate-700 shadow-lg transition-colors"
                  title="다음 이미지"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Bottom-right Corner Resize Handle (Mouse / Touch draggable) */}
            <div
              data-testid="canvas-image-preview-resize-handle"
              onPointerDown={(e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                e.stopPropagation();
                try {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                } catch {}
                canvasPreviewResizeStartRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  startW: canvasPreviewModalRef.current?.offsetWidth || canvasPreviewSize.width,
                  startH: canvasPreviewModalRef.current?.offsetHeight || canvasPreviewSize.height,
                };
                setIsCanvasPreviewResizing(true);
              }}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                canvasPreviewResizeStartRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  startW: canvasPreviewModalRef.current?.offsetWidth || canvasPreviewSize.width,
                  startH: canvasPreviewModalRef.current?.offsetHeight || canvasPreviewSize.height,
                };
                setIsCanvasPreviewResizing(true);
              }}
              onTouchStart={(e) => {
                if (e.touches.length > 0) {
                  e.stopPropagation();
                  const touch = e.touches[0];
                  canvasPreviewResizeStartRef.current = {
                    startX: touch.clientX,
                    startY: touch.clientY,
                    startW: canvasPreviewModalRef.current?.offsetWidth || canvasPreviewSize.width,
                    startH: canvasPreviewModalRef.current?.offsetHeight || canvasPreviewSize.height,
                  };
                  setIsCanvasPreviewResizing(true);
                }
              }}
              style={{ touchAction: 'none' }}
              className="absolute bottom-0 right-0 w-7 h-7 flex items-center justify-center cursor-nwse-resize text-slate-400 hover:text-white transition-colors z-20"
              title="마우스 또는 터치로 드래그하여 창 크기 조절"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M22 22H20V20H22V22ZM22 18H20V16H22V18ZM18 22H16V20H18V22ZM22 14H20V12H22V14ZM18 18H16V16H18V18ZM14 22H12V20H14V22Z" />
              </svg>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
