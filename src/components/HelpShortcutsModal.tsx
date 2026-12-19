import React from 'react';
import { HelpCircle, X, Keyboard, Sparkles, Brain, ArrowRight } from 'lucide-react';

interface HelpShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const HelpShortcutsModal: React.FC<HelpShortcutsModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  const shortcuts = [
    { key: 'Tab', desc: '선택한 노드의 하위(자식) 노드 추가' },
    { key: 'Enter', desc: '선택한 노드와 동일한 레벨의 형제 노드 추가' },
    { key: 'Delete / Backspace', desc: '선택한 노드 및 그 하위 트리 삭제' },
    { key: 'F2 / 더블클릭', desc: '노드 텍스트 인라인 수정' },
    { key: 'Shift + Tab', desc: '노드 계층 승격 (상위 레벨로 이동)' },
    { key: 'Ctrl + Z', desc: '실행 취소 (Undo)' },
    { key: 'Ctrl + Y', desc: '다시 실행 (Redo)' },
    { key: '드래그 & 드롭', desc: '노드를 다른 노드 위에 놓아 부모 재설정 (Reparent)' },
    { key: '마우스 휠', desc: '캔버스 상하/좌우 이동' },
    { key: 'Ctrl + 마우스 휠', desc: '캔버스 확대 / 축소' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 select-none">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-lg overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200 text-xs">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-900 text-white">
          <div className="flex items-center space-x-2">
            <HelpCircle className="w-4 h-4 text-blue-400" />
            <h3 className="font-bold text-sm">YPmind 단축키 및 사용 안내</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {/* Intro Card */}
          <div className="p-3.5 bg-linear-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-xl">
            <h4 className="font-bold text-blue-900 text-xs flex items-center space-x-1.5">
              <Brain className="w-4 h-4 text-blue-600" />
              <span>YPmind 마인드맵 스튜디오 특징</span>
            </h4>
            <p className="text-[11px] text-blue-800 mt-1 leading-relaxed">
              PDF 문서를 AI로 정밀 분석하여 표준 마크다운(.md) 구조로 변환하고, 계층적 노드 맵으로 시각화하여 자유롭게 편집/재구성/내보낼 수 있는 윈도우 스타일 데스크톱 애플리케이션입니다.
            </p>
          </div>

          {/* Shortcuts Table */}
          <div>
            <h4 className="font-bold text-slate-800 text-xs flex items-center space-x-1 mb-2">
              <Keyboard className="w-4 h-4 text-slate-600" />
              <span>핵심 단축키 가이드</span>
            </h4>
            <div className="border border-slate-200 rounded-lg overflow-hidden divide-y divide-slate-100">
              {shortcuts.map((s, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between px-3 py-2 bg-white hover:bg-slate-50 text-[11px]"
                >
                  <span className="text-slate-600">{s.desc}</span>
                  <kbd className="px-2 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono font-semibold text-slate-800 text-[10px] shadow-2xs">
                    {s.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-100 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded font-semibold transition-colors"
          >
            확인
          </button>
        </div>
      </div>
    </div>
  );
};
