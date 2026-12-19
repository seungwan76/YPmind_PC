import React from 'react';
import {
  Sparkles,
  FolderOpen,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Columns,
  Network,
  Download,
  Undo2,
  Redo2,
  FileCode,
  LayoutGrid,
  GitBranch,
  Search,
  ChevronUp,
  ChevronDown,
  X,
  Palette,
  FileJson,
  FileSpreadsheet,
  CalendarRange,
} from 'lucide-react';
import { LayoutMode } from '../utils/mindmapLayout.ts';
import { MindmapThemeId, THEME_LIST } from '../utils/mindmapTheme.ts';

export type ViewMode = 'split' | 'canvas' | 'editor';

interface RibbonToolbarProps {
  onOpenPdfModal: () => void;
  onOpenMdModal: () => void;
  onOpenJsonModal?: () => void;
  onOpenExcelModal?: () => void;
  onOpenFlowSyncModal?: () => void;
  onResetNew: () => void;
  onAddChild: () => void;
  onAddSibling: () => void;
  onDeleteNode: () => void;
  onPromoteNode: () => void;
  onDemoteNode: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  hasSelectedNode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onFitView: () => void;
  onCollapseAll: () => void;
  onExpandAll: () => void;
  onExpandToLevel: (level: number) => void;
  maxTreeDepth?: number;
  layoutMode: LayoutMode;
  onChangeLayoutMode: (mode: LayoutMode) => void;
  onAutoLayout: () => void;
  themeId: MindmapThemeId;
  onChangeTheme: (theme: MindmapThemeId) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  searchMatchCount: number;
  activeSearchMatchIndex: number;
  onNextSearchMatch: () => void;
  onPrevSearchMatch: () => void;
  onClearSearch: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  defaultViewMode: ViewMode;
  onChangeDefaultViewMode: (mode: ViewMode) => void;
  onOpenExportModal: () => void;
  onAiExpandNode: () => void;
  isAiExpanding?: boolean;
}

export const RibbonToolbar: React.FC<RibbonToolbarProps> = ({
  onOpenPdfModal,
  onOpenMdModal,
  onOpenJsonModal,
  onOpenExcelModal,
  onOpenFlowSyncModal,
  onAddChild,
  onAddSibling,
  onDeleteNode,
  onPromoteNode,
  onDemoteNode,
  onMoveUp,
  onMoveDown,
  hasSelectedNode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFitView,
  onCollapseAll,
  onExpandAll,
  onExpandToLevel,
  maxTreeDepth = 5,
  layoutMode,
  onChangeLayoutMode,
  onAutoLayout,
  themeId,
  onChangeTheme,
  searchQuery,
  onSearchQueryChange,
  searchMatchCount,
  activeSearchMatchIndex,
  onNextSearchMatch,
  onPrevSearchMatch,
  onClearSearch,
  searchInputRef,
  viewMode,
  onChangeViewMode,
  defaultViewMode,
  onChangeDefaultViewMode,
  onOpenExportModal,
  onAiExpandNode,
  isAiExpanding,
}) => {
  const [levelInput, setLevelInput] = React.useState<string>('2');

  const handleLevelInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setLevelInput(raw);
    const parsed = parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= 1) {
      onExpandToLevel(parsed);
    }
  };

  const handleTriggerLevelExpand = () => {
    const parsed = parseInt(levelInput, 10);
    if (!Number.isNaN(parsed) && parsed >= 1) {
      onExpandToLevel(parsed);
    }
  };

  return (
    <div className="bg-slate-50 border-b border-slate-200 shadow-xs px-2 py-1 flex flex-wrap items-center justify-between gap-1 text-[11px] select-none w-full">
      {/* Left Groups: File/AI + Hierarchy + Auto-Layout + View */}
      <div className="flex items-center flex-wrap gap-1 min-w-0">
        {/* Group 1: PDF & .md Analysis */}
        <div className="flex items-center space-x-1 pr-1 border-r border-slate-300 shrink-0">
          <button
            type="button"
            onClick={onOpenPdfModal}
            className="flex items-center space-x-1 px-1.5 py-1 bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded font-medium shadow-xs transition-all active:scale-95 whitespace-nowrap"
            title="PDF 문서를 분석하여 자동으로 마크다운 및 마인드맵 생성"
          >
            <Sparkles className="w-3 h-3 text-yellow-300 animate-pulse shrink-0" />
            <span className="font-semibold">PDF 분석 (.md)</span>
          </button>

          <button
            type="button"
            onClick={onOpenMdModal}
            className="flex items-center space-x-1 px-1.5 py-1 bg-white border border-slate-300 hover:bg-emerald-50 hover:border-emerald-400 text-slate-700 hover:text-emerald-800 rounded font-medium transition-colors whitespace-nowrap"
            title=".md 파일을 읽어와 계층 구조를 분석하고 마인드맵 생성"
          >
            <FolderOpen className="w-3 h-3 text-emerald-600 shrink-0" />
            <span className="font-semibold">.md 분석</span>
          </button>

          {onOpenJsonModal && (
            <button
              type="button"
              onClick={onOpenJsonModal}
              className="flex items-center space-x-1 px-1.5 py-1 bg-white border border-slate-300 hover:bg-amber-50 hover:border-amber-400 text-slate-700 hover:text-amber-800 rounded font-medium transition-colors whitespace-nowrap"
              title=".json (.last_mindmap.json) 파일을 읽어와 계층 구조와 이미지를 분석/복원"
            >
              <FileJson className="w-3 h-3 text-amber-600 shrink-0" />
              <span className="font-semibold">.json 분석</span>
            </button>
          )}

          {onOpenExcelModal && (
            <button
              type="button"
              onClick={onOpenExcelModal}
              className="flex items-center space-x-1 px-1.5 py-1 bg-white border border-slate-300 hover:bg-teal-50 hover:border-teal-400 text-slate-700 hover:text-teal-800 rounded font-medium transition-colors whitespace-nowrap"
              title=".xlsx 엑셀 파일의 Level 계층 구조와 노드 메모를 분석해 마인드맵으로 불러오기"
            >
              <FileSpreadsheet className="w-3 h-3 text-teal-600 shrink-0" />
              <span className="font-semibold">.xlsx 분석</span>
            </button>
          )}

          {onOpenFlowSyncModal && (
            <button
              type="button"
              onClick={onOpenFlowSyncModal}
              className="flex items-center space-x-1 px-1.5 py-1 bg-white border border-slate-300 hover:bg-indigo-50 hover:border-indigo-400 text-slate-700 hover:text-indigo-800 rounded font-medium transition-colors whitespace-nowrap"
              title="PMBOK Flow에서 수정한 Flow JSON(.json)을 불러와 현재 마인드맵(.md)에 반영"
            >
              <CalendarRange className="w-3 h-3 text-indigo-600 shrink-0" />
              <span className="font-semibold">Flow 반영</span>
            </button>
          )}
        </div>

        {/* Group 2: History (Undo / Redo) */}
        <div className="flex items-center space-x-0.5 pr-1 border-r border-slate-300 shrink-0">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            className={`p-1 rounded transition-colors ${
              canUndo ? 'hover:bg-slate-200 text-slate-700' : 'text-slate-300 cursor-not-allowed'
            }`}
            title="실행 취소 (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            className={`p-1 rounded transition-colors ${
              canRedo ? 'hover:bg-slate-200 text-slate-700' : 'text-slate-300 cursor-not-allowed'
            }`}
            title="다시 실행 (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Group 3: Node Hierarchy Modification */}
        <div className="flex items-center space-x-1 pr-1 border-r border-slate-300 shrink-0">
          <div className="flex items-center bg-white border border-slate-300 rounded overflow-hidden shadow-2xs">
            <button
              type="button"
              onClick={onAddChild}
              className="flex items-center space-x-0.5 px-1.5 py-1 hover:bg-blue-50 text-slate-700 hover:text-blue-700 transition-colors border-r border-slate-200 whitespace-nowrap"
              title="선택된 노드의 하위에 새 노드 추가 (Tab)"
            >
              <Plus className="w-3 h-3 text-blue-600 shrink-0" />
              <span>하위</span>
            </button>
            <button
              type="button"
              onClick={onAddSibling}
              className="flex items-center space-x-0.5 px-1.5 py-1 hover:bg-blue-50 text-slate-700 hover:text-blue-700 transition-colors whitespace-nowrap"
              title="선택된 노드와 같은 레벨에 새 형제 노드 추가 (Enter)"
            >
              <Plus className="w-3 h-3 text-indigo-600 shrink-0" />
              <span>형제</span>
            </button>
          </div>

          {/* Move & Level adjustment */}
          <div className="flex items-center bg-white border border-slate-300 rounded overflow-hidden shadow-2xs">
            <button
              type="button"
              disabled={!hasSelectedNode}
              onClick={onPromoteNode}
              className={`p-1 hover:bg-slate-100 transition-colors border-r border-slate-200 ${
                hasSelectedNode ? 'text-slate-700' : 'text-slate-300 cursor-not-allowed'
              }`}
              title="레벨 올리기 / 상위로 승격 (Shift+Tab)"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!hasSelectedNode}
              onClick={onDemoteNode}
              className={`p-1 hover:bg-slate-100 transition-colors border-r border-slate-200 ${
                hasSelectedNode ? 'text-slate-700' : 'text-slate-300 cursor-not-allowed'
              }`}
              title="레벨 내리기 / 하위로 강등"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!hasSelectedNode}
              onClick={onMoveUp}
              className={`p-1 hover:bg-slate-100 transition-colors border-r border-slate-200 ${
                hasSelectedNode ? 'text-slate-700' : 'text-slate-300 cursor-not-allowed'
              }`}
              title="위로 이동"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!hasSelectedNode}
              onClick={onMoveDown}
              className={`p-1 hover:bg-slate-100 transition-colors ${
                hasSelectedNode ? 'text-slate-700' : 'text-slate-300 cursor-not-allowed'
              }`}
              title="아래로 이동"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* AI Sub-node expansion */}
          <button
            type="button"
            disabled={!hasSelectedNode || isAiExpanding}
            onClick={onAiExpandNode}
            className={`flex items-center space-x-1 px-1.5 py-1 rounded border transition-colors whitespace-nowrap ${
              hasSelectedNode
                ? 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100 shadow-2xs'
                : 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
            }`}
            title="선택된 노드의 세부 하위 아이디어를 AI로 자동 추천"
          >
            <Sparkles className={`w-3 h-3 text-purple-600 shrink-0 ${isAiExpanding ? 'animate-spin' : ''}`} />
            <span>AI 확장</span>
          </button>

          {/* Delete node */}
          <button
            type="button"
            disabled={!hasSelectedNode}
            onClick={onDeleteNode}
            className={`p-1 rounded transition-colors ${
              hasSelectedNode ? 'hover:bg-red-50 text-red-600' : 'text-slate-300 cursor-not-allowed'
            }`}
            title="선택한 노드 삭제 (Del)"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Group 4: Auto-Layout & Balanced Tree Alignment */}
        <div className="flex items-center space-x-1 pr-1 border-r border-slate-300 shrink-0">
          <button
            type="button"
            onClick={onAutoLayout}
            className="flex items-center space-x-1 px-1.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded font-semibold shadow-2xs transition-all active:scale-95 whitespace-nowrap"
            title="노드 겹침을 방지하고 시각적으로 균형 잡힌 트리 구조로 자동 정렬 및 화면 맞춤"
          >
            <LayoutGrid className="w-3 h-3 text-indigo-600 shrink-0" />
            <span>자동 레이아웃</span>
          </button>

          <div className="flex items-center bg-white border border-slate-300 rounded overflow-hidden shadow-2xs text-[11px] whitespace-nowrap">
            <button
              type="button"
              onClick={() => onChangeLayoutMode('balanced')}
              className={`px-1.5 py-1 transition-colors border-r border-slate-200 ${
                layoutMode === 'balanced'
                  ? 'bg-indigo-600 text-white font-semibold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
              title="루트 노드를 중심으로 좌우 대칭 균형 배치"
            >
              좌우균형
            </button>
            <button
              type="button"
              onClick={() => onChangeLayoutMode('tree')}
              className={`px-1.5 py-1 transition-colors ${
                layoutMode === 'tree'
                  ? 'bg-indigo-600 text-white font-semibold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
              title="계층별 수직 열을 맞춘 우측 트리 배치"
            >
              우측트리
            </button>
          </div>
        </div>

        {/* Group 5: Canvas Zoom & Fold */}
        <div className="flex items-center space-x-0.5 pr-1 border-r border-slate-300 shrink-0">
          <button
            type="button"
            onClick={onZoomOut}
            className="p-1 hover:bg-slate-200 text-slate-700 rounded transition-colors"
            title="축소"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomReset}
            className="px-1 py-0.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-mono text-[11px]"
            title="기본 배율 (100%)"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={onZoomIn}
            className="p-1 hover:bg-slate-200 text-slate-700 rounded transition-colors"
            title="확대"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onFitView}
            className="p-1 hover:bg-slate-200 text-slate-700 rounded transition-colors"
            title="화면에 맞춤"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <span className="text-slate-300 mx-0.5">|</span>

          <button
            type="button"
            onClick={onExpandAll}
            className="px-1.5 py-0.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded whitespace-nowrap"
            title="모든 브랜치 펼치기"
          >
            모두 펴기
          </button>
          <button
            type="button"
            onClick={onCollapseAll}
            className="px-1.5 py-0.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded whitespace-nowrap"
            title="모든 하위 브랜치 접기"
          >
            모두 접기
          </button>

          {/* Level 펴기 (Expand up to specified Level) */}
          <div
            className="flex items-center bg-white border border-slate-300 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 rounded overflow-hidden shadow-2xs whitespace-nowrap"
            title="숫자를 입력하면 해당 계층(Level)까지만 펼치고 하위 노드는 접습니다"
          >
            <button
              type="button"
              data-testid="expand-level-button"
              onClick={handleTriggerLevelExpand}
              className="px-1.5 py-0.5 bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-700 font-medium border-r border-slate-200 transition-colors whitespace-nowrap"
            >
              Level 펴기
            </button>
            <input
              type="number"
              min={1}
              max={Math.max(1, maxTreeDepth)}
              value={levelInput}
              onChange={handleLevelInputChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleTriggerLevelExpand();
                }
              }}
              aria-label="Level 펴기"
              data-testid="expand-level-input"
              className="w-8 px-0.5 py-0.5 text-center font-mono font-bold text-blue-700 bg-white focus:outline-hidden text-[11px]"
            />
          </div>
        </div>
      </div>

      {/* Right Groups: Theme Switcher + Node Search Bar + View Switcher & Export */}
      <div className="flex items-center flex-wrap gap-1 shrink-0 ml-auto">
        {/* Theme Switcher */}
        <div
          className="flex items-center bg-white border border-slate-300 hover:border-indigo-400 rounded px-1.5 py-0.5 shadow-2xs transition-colors"
          title="마인드맵 시각 테마 및 배경 그리드 스타일 전환"
        >
          <Palette className="w-3.5 h-3.5 text-indigo-600 mr-1 shrink-0" />
          <select
            value={themeId}
            onChange={(e) => onChangeTheme(e.target.value as MindmapThemeId)}
            aria-label="테마 스타일"
            className="bg-transparent text-slate-800 font-semibold text-[11px] py-0.5 pr-0.5 focus:outline-hidden cursor-pointer max-w-[115px] 2xl:max-w-none truncate"
          >
            {THEME_LIST.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.name}
              </option>
            ))}
          </select>
        </div>

        {/* Node Search Bar */}
        <div className="flex items-center bg-white border border-slate-300 focus-within:border-amber-500 focus-within:ring-1 focus-within:ring-amber-500 rounded px-1.5 py-0.5 shadow-2xs transition-all">
          <Search className="w-3.5 h-3.5 text-slate-400 mr-1 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) {
                  onPrevSearchMatch();
                } else {
                  onNextSearchMatch();
                }
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClearSearch();
              }
            }}
            placeholder="노드 검색 (Ctrl+F)..."
            aria-label="노드 검색"
            className="w-24 2xl:w-32 bg-transparent text-slate-800 placeholder:text-slate-400 focus:outline-hidden text-[11px] py-0.5"
          />
          {searchQuery.trim() !== '' && (
            <div className="flex items-center space-x-0.5 ml-1 pl-1 border-l border-slate-200">
              <span
                className={`px-1 py-0.2 rounded text-[10px] font-mono font-semibold whitespace-nowrap ${
                  searchMatchCount > 0
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                {searchMatchCount > 0
                  ? `${activeSearchMatchIndex + 1}/${searchMatchCount}`
                  : '0건'}
              </span>
              <button
                type="button"
                disabled={searchMatchCount === 0}
                onClick={onPrevSearchMatch}
                aria-label="이전 검색 결과"
                title="이전 일치 노드 (Shift+Enter)"
                className="p-0.5 hover:bg-slate-100 text-slate-600 rounded disabled:opacity-30"
              >
                <ChevronUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={searchMatchCount === 0}
                onClick={onNextSearchMatch}
                aria-label="다음 검색 결과"
                title="다음 일치 노드 (Enter)"
                className="p-0.5 hover:bg-slate-100 text-slate-600 rounded disabled:opacity-30"
              >
                <ChevronDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onClearSearch}
                aria-label="검색어 지우기"
                title="검색 초기화 (Esc)"
                className="p-0.5 hover:bg-slate-200 text-slate-500 hover:text-slate-800 rounded"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* View Mode Toggle */}
        <div className="flex items-center bg-slate-200/80 p-0.5 rounded border border-slate-300">
          <button
            type="button"
            onClick={() => onChangeViewMode('canvas')}
            className={`flex items-center space-x-1 px-1.5 py-1 rounded transition-colors whitespace-nowrap ${
              viewMode === 'canvas' ? 'bg-white text-blue-700 font-medium shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            title="마인드맵 캔버스만 보기"
          >
            <Network className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">마인드맵</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('split')}
            className={`flex items-center space-x-1 px-1.5 py-1 rounded transition-colors whitespace-nowrap ${
              viewMode === 'split' ? 'bg-white text-blue-700 font-medium shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            title="마인드맵과 마크다운 에디터 나란히 보기"
          >
            <Columns className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">분할 뷰</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('editor')}
            className={`flex items-center space-x-1 px-1.5 py-1 rounded transition-colors whitespace-nowrap ${
              viewMode === 'editor' ? 'bg-white text-blue-700 font-medium shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
            title="마크다운 에디터만 보기"
          >
            <FileCode className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">마크다운</span>
          </button>
          <select
            value={defaultViewMode}
            onChange={(e) => onChangeDefaultViewMode(e.target.value as ViewMode)}
            title="프로그램 시작 시 기본으로 열릴 뷰 설정"
            aria-label="시작 기본 뷰 설정"
            className="ml-1 px-1 py-1 bg-white border border-slate-300 rounded text-[11px] text-slate-700 font-medium focus:outline-hidden focus:ring-1 focus:ring-blue-500 cursor-pointer"
          >
            <option value="canvas">시작: 마인드맵</option>
            <option value="split">시작: 분할 뷰</option>
            <option value="editor">시작: 마크다운</option>
          </select>
        </div>

        {/* Export Button */}
        <button
          type="button"
          onClick={onOpenExportModal}
          className="flex items-center space-x-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-medium shadow-xs transition-colors whitespace-nowrap shrink-0"
          title="마크다운 파일 다운로드 또는 이미지(PNG/SVG)로 내보내기"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="font-semibold">내보내기</span>
        </button>
      </div>
    </div>
  );
};
