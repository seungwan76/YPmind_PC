import React, { useState } from 'react';
import {
  Brain,
  Minus,
  Square,
  X,
  FileText,
  Sparkles,
  Download,
  FolderOpen,
  Save,
  HelpCircle,
  Eye,
  Undo2,
  Redo2,
  Plus,
  Trash2,
  Key,
  Copy,
  FileJson,
  FileSpreadsheet,
  CalendarRange,
} from 'lucide-react';

declare global {
  interface Window {
    ypmindDesktop?: {
      isDesktop: boolean;
      minimize: () => void;
      maximize: () => void;
      close: () => void;
      isMaximized: () => Promise<boolean>;
      onMaximizeChange: (cb: (maximized: boolean) => void) => () => void;
      changeApiKey: (
        mode?: 'startup' | 'change' | 'pdf'
      ) => Promise<{ changed: boolean; hasApiKey?: boolean }>;
      getInfo: () => Promise<{ version: string; envPath: string; hasApiKey: boolean }>;
      openNewWindow?: () => Promise<{ ok: boolean }>;
      printMindmap?: () => Promise<{ ok: boolean; error?: string }>;
      saveFile?: (request: {
        defaultFilename: string;
        title?: string;
        textContent?: string;
        dataBase64?: string;
        dataUrl?: string;
        filters?: Array<{ name: string; extensions: string[] }>;
      }) => Promise<{
        ok: boolean;
        canceled: boolean;
        savedPath?: string;
        fileName?: string;
        error?: string;
      }>;
      revealFile?: (path: string) => Promise<{ ok: boolean; error?: string }>;
    };
  }
}

interface WindowsTitleBarProps {
  documentTitle: string;
  isModified?: boolean;
  onOpenPdfModal: () => void;
  onOpenMdModal: () => void;
  onOpenJsonModal?: () => void;
  onOpenExcelModal?: () => void;
  onOpenFlowSyncModal?: () => void;
  onNewMindmap: () => void;
  onExportMarkdown: () => void;
  onExportImage: () => void;
  onToggleHelp: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onAddChild: () => void;
  onAddSibling: () => void;
  onDeleteNode: () => void;
  selectedNodeId: string | null;
  onFitView?: () => void;
}

export const WindowsTitleBar: React.FC<WindowsTitleBarProps> = ({
  documentTitle,
  isModified,
  onOpenPdfModal,
  onOpenMdModal,
  onOpenJsonModal,
  onOpenExcelModal,
  onOpenFlowSyncModal,
  onNewMindmap,
  onExportMarkdown,
  onExportImage,
  onToggleHelp,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onAddChild,
  onAddSibling,
  onDeleteNode,
  selectedNodeId,
  onFitView,
}) => {
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const onFitViewRef = React.useRef(onFitView);
  onFitViewRef.current = onFitView;

  React.useEffect(() => {
    let initialLoaded = false;
    let fitTimer: ReturnType<typeof setTimeout> | null = null;

    if (window.ypmindDesktop?.isMaximized) {
      window.ypmindDesktop.isMaximized().then((val) => {
        setIsMaximized(val);
        initialLoaded = true;
      });
    } else {
      initialLoaded = true;
    }

    if (window.ypmindDesktop?.onMaximizeChange) {
      const cleanup = window.ypmindDesktop.onMaximizeChange((val) => {
        setIsMaximized(val);
        if (initialLoaded) {
          if (fitTimer) clearTimeout(fitTimer);
          fitTimer = setTimeout(() => {
            onFitViewRef.current?.();
          }, 80);
        }
      });
      return () => {
        if (fitTimer) clearTimeout(fitTimer);
        cleanup();
      };
    }
  }, []);

  const toggleMenu = (menuName: string) => {
    setActiveMenu(activeMenu === menuName ? null : menuName);
  };

  const closeMenu = () => setActiveMenu(null);

  const handleMinimize = () => {
    window.ypmindDesktop?.minimize();
  };

  const handleMaximize = () => {
    if (window.ypmindDesktop?.maximize) {
      window.ypmindDesktop.maximize();
    } else {
      setIsMaximized((prev) => !prev);
      setTimeout(() => {
        onFitViewRef.current?.();
      }, 60);
    }
  };

  const handleClose = () => {
    window.ypmindDesktop?.close();
  };

  const handleChangeApiKey = async () => {
    closeMenu();
    if (window.ypmindDesktop?.changeApiKey) {
      await window.ypmindDesktop.changeApiKey();
    }
  };

  return (
    <header
      data-tauri-drag-region
      className="relative bg-[#1e293b] text-slate-200 text-xs border-b border-slate-700/80 select-none z-50"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      onDoubleClick={handleMaximize}
    >
      <div
        data-tauri-drag-region
        className="flex items-center justify-between h-9 px-3"
      >
        {/* Left: App Logo & Window Title & Menu Items */}
        <div
          className="flex items-center space-x-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {/* Logo */}
          <div className="flex items-center space-x-1.5 px-1 py-0.5 rounded bg-blue-600/30 border border-blue-500/40 text-blue-400 font-semibold tracking-wide shadow-xs">
            <Brain className="w-3.5 h-3.5 text-blue-400" />
            <span className="font-bold tracking-tight text-white">YPmind</span>
          </div>

          <span className="text-slate-500 text-xs">|</span>

          {/* Menus */}
          <div className="relative flex items-center space-x-0.5">
            {/* File Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('file')}
                className={`px-2 py-1 rounded transition-colors text-slate-300 hover:text-white hover:bg-slate-700/60 ${
                  activeMenu === 'file' ? 'bg-slate-700 text-white' : ''
                }`}
              >
                파일(F)
              </button>
              {activeMenu === 'file' && (
                <div
                  className="absolute left-0 top-full mt-1 w-56 bg-slate-800 border border-slate-700 rounded-md shadow-xl py-1 text-slate-200 z-50"
                  onMouseLeave={closeMenu}
                >
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onOpenPdfModal();
                    }}
                    className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>PDF 분석 및 열기...</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onOpenMdModal();
                    }}
                    className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
                    <span>.md 분석 및 열기</span>
                  </button>
                  {onOpenJsonModal && (
                    <button
                      type="button"
                      onClick={() => {
                        closeMenu();
                        onOpenJsonModal();
                      }}
                      className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                    >
                      <FileJson className="w-3.5 h-3.5 text-amber-400" />
                      <span>.json 분석 및 열기</span>
                    </button>
                  )}
                  {onOpenExcelModal && (
                    <button
                      type="button"
                      onClick={() => {
                        closeMenu();
                        onOpenExcelModal();
                      }}
                      className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-teal-400" />
                      <span>.xlsx 분석 및 열기</span>
                    </button>
                  )}
                  {onOpenFlowSyncModal && (
                    <button
                      type="button"
                      onClick={() => {
                        closeMenu();
                        onOpenFlowSyncModal();
                      }}
                      className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                    >
                      <CalendarRange className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Flow JSON 반영 및 동기화</span>
                    </button>
                  )}
                  <div className="h-px bg-slate-700 my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onExportMarkdown();
                    }}
                    className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-400" />
                    <span>마크다운 (.md) 저장</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onExportImage();
                    }}
                    className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                  >
                    <Download className="w-3.5 h-3.5 text-purple-400" />
                    <span>이미지 (PNG/SVG) 내보내기</span>
                  </button>
                  <div className="h-px bg-slate-700 my-1" />
                  {window.ypmindDesktop?.openNewWindow && (
                    <button
                      type="button"
                      onClick={() => {
                        closeMenu();
                        window.ypmindDesktop?.openNewWindow?.();
                      }}
                      className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                    >
                      <Plus className="w-3.5 h-3.5 text-sky-400" />
                      <span>새 창 열기</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onNewMindmap();
                    }}
                    className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                  >
                    <FileText className="w-3.5 h-3.5 text-emerald-400" />
                    <span>새 마인드맵</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleChangeApiKey}
                    className="w-full flex items-center space-x-2 px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left text-amber-300"
                  >
                    <Key className="w-3.5 h-3.5 text-amber-400" />
                    <span>Gemini API Key 설정...</span>
                  </button>
                </div>
              )}
            </div>

            {/* Edit Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('edit')}
                className={`px-2 py-1 rounded transition-colors text-slate-300 hover:text-white hover:bg-slate-700/60 ${
                  activeMenu === 'edit' ? 'bg-slate-700 text-white' : ''
                }`}
              >
                편집(E)
              </button>
              {activeMenu === 'edit' && (
                <div
                  className="absolute left-0 top-full mt-1 w-48 bg-slate-800 border border-slate-700 rounded-md shadow-xl py-1 text-slate-200 z-50"
                  onMouseLeave={closeMenu}
                >
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={() => {
                      closeMenu();
                      onUndo();
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 text-left ${
                      canUndo ? 'hover:bg-blue-600 hover:text-white' : 'text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center space-x-2">
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>실행 취소</span>
                    </div>
                    <span className="text-[10px] text-slate-400">Ctrl+Z</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={() => {
                      closeMenu();
                      onRedo();
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 text-left ${
                      canRedo ? 'hover:bg-blue-600 hover:text-white' : 'text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center space-x-2">
                      <Redo2 className="w-3.5 h-3.5" />
                      <span>다시 실행</span>
                    </div>
                    <span className="text-[10px] text-slate-400">Ctrl+Y</span>
                  </button>
                  <div className="h-px bg-slate-700 my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onAddChild();
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                  >
                    <div className="flex items-center space-x-2">
                      <Plus className="w-3.5 h-3.5" />
                      <span>하위 노드 추가</span>
                    </div>
                    <span className="text-[10px] text-slate-400">Tab</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onAddSibling();
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-blue-600 hover:text-white text-left"
                  >
                    <div className="flex items-center space-x-2">
                      <Plus className="w-3.5 h-3.5" />
                      <span>형제 노드 추가</span>
                    </div>
                    <span className="text-[10px] text-slate-400">Enter</span>
                  </button>
                  <button
                    type="button"
                    disabled={!selectedNodeId}
                    onClick={() => {
                      closeMenu();
                      onDeleteNode();
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 text-left ${
                      selectedNodeId ? 'hover:bg-red-600 hover:text-white text-red-300' : 'text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center space-x-2">
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>노드 삭제</span>
                    </div>
                    <span className="text-[10px] text-slate-400">Del</span>
                  </button>
                </div>
              )}
            </div>

            {/* Help Menu */}
            <button
              type="button"
              onClick={onToggleHelp}
              className="px-2 py-1 rounded transition-colors text-slate-300 hover:text-white hover:bg-slate-700/60"
            >
              도움말(H)
            </button>
          </div>
        </div>

        {/* Center: Active Document Name (Windows Desktop Style) */}
        <div
          data-tauri-drag-region
          className="hidden sm:flex items-center justify-center flex-1 h-full space-x-2 text-slate-300 font-medium"
        >
          <span data-tauri-drag-region className="text-slate-400 text-xs">
            {documentTitle} {isModified ? '• (수정됨)' : ''}
          </span>
        </div>

        {/* Right: Windows Native Window Buttons */}
        <div
          className="flex items-center h-full -mr-3"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            title="최소화"
            aria-label="최소화"
            onClick={handleMinimize}
            className="w-10 h-9 inline-flex items-center justify-center hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title={isMaximized ? "이전 크기로 복원" : "최대화"}
            aria-label="최대화"
            onClick={handleMaximize}
            className="w-10 h-9 inline-flex items-center justify-center hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
          >
            {isMaximized ? <Copy className="w-3 h-3 rotate-180" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            type="button"
            title="닫기"
            aria-label="닫기"
            onClick={handleClose}
            className="w-10 h-9 inline-flex items-center justify-center hover:bg-red-600 text-slate-400 hover:text-white transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
