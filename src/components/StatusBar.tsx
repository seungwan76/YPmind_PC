import React, { useMemo } from 'react';
import {
  Layers,
  ZoomIn,
  ZoomOut,
  CheckCircle,
  Info,
} from 'lucide-react';
import { MindmapNode, countNodes } from '../utils/mindmapParser.ts';

interface StatusBarProps {
  root: MindmapNode;
  selectedNode: MindmapNode | null;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  onOpenHelp: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  root,
  selectedNode,
  zoom,
  setZoom,
  onOpenHelp,
}) => {
  const { total, maxDepth } = useMemo(() => countNodes(root), [root]);

  return (
    <footer className="h-6 bg-[#181d26] border-t border-slate-700/80 text-slate-400 text-[11px] px-3 flex items-center justify-between select-none z-30">
      {/* Left: Node statistics & Selection status */}
      <div className="flex items-center space-x-3">
        <div className="flex items-center space-x-1.5 text-slate-300">
          <Layers className="w-3 h-3 text-blue-400" />
          <span>총 노드: <strong>{total}</strong>개</span>
          <span className="text-slate-600">|</span>
          <span>최대 계층: <strong>{maxDepth}</strong>단계</span>
        </div>

        {selectedNode && (
          <div className="hidden sm:flex items-center space-x-1 text-slate-300">
            <span className="text-slate-600">|</span>
            <span className="text-slate-400">선택됨:</span>
            <span className="text-blue-300 font-medium truncate max-w-48">
              "{selectedNode.text}"
            </span>
          </div>
        )}
      </div>

      {/* Center: Quick Shortcut tip */}
      <div className="hidden md:flex items-center space-x-2 text-slate-400 text-[10px]">
        <span>단축키:</span>
        <kbd className="px-1 py-0.2 bg-slate-800 border border-slate-700 rounded text-slate-300">Tab</kbd>
        <span>자식 노드</span>
        <kbd className="px-1 py-0.2 bg-slate-800 border border-slate-700 rounded text-slate-300">Enter</kbd>
        <span>형제 노드</span>
        <kbd className="px-1 py-0.2 bg-slate-800 border border-slate-700 rounded text-slate-300">Del</kbd>
        <span>삭제</span>
      </div>

      {/* Right: Zoom slider & Sync Status */}
      <div className="flex items-center space-x-2.5">
        <div className="flex items-center space-x-1">
          <CheckCircle className="w-3 h-3 text-emerald-400" />
          <span className="text-slate-300">동기화 완료</span>
        </div>

        <span className="text-slate-600">|</span>

        {/* Zoom Slider */}
        <div className="flex items-center space-x-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.3, z - 0.1))}
            className="hover:text-white"
            title="축소"
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <input
            type="range"
            min="30"
            max="200"
            value={Math.round(zoom * 100)}
            onChange={(e) => setZoom(Number(e.target.value) / 100)}
            className="w-16 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
          />
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, z + 0.1))}
            className="hover:text-white"
            title="확대"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          <span className="font-mono text-slate-300 min-w-8 text-right">
            {Math.round(zoom * 100)}%
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenHelp}
          className="p-0.5 hover:bg-slate-700 text-slate-400 hover:text-white rounded transition-colors"
          title="도움말 및 단축키"
        >
          <Info className="w-3.5 h-3.5" />
        </button>
      </div>
    </footer>
  );
};
