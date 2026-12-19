import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  FileText,
  Copy,
  Check,
  RefreshCw,
  Download,
  Heading1,
  Heading2,
  Heading3,
  List,
  Bold,
  Indent,
} from 'lucide-react';
import {
  MindmapNode,
  findNodeLocationInMarkdown,
  toggleMarkdownBoldInRange,
  toggleMarkdownStrikethroughInRange,
} from '../utils/mindmapParser.ts';

interface MarkdownEditorProps {
  markdown: string;
  root?: MindmapNode;
  selectedNodeId?: string | null;
  nodeSelectTrigger?: number;
  onChangeMarkdown: (newMd: string) => void;
  onApplyToMindmap: (md: string) => void;
  onExportMarkdown: () => void;
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  markdown,
  root,
  selectedNodeId,
  nodeSelectTrigger = 0,
  onChangeMarkdown,
  onApplyToMindmap,
  onExportMarkdown,
}) => {
  const [localText, setLocalText] = useState(markdown);
  const [copied, setCopied] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lineNumbersRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const highlightMarkRef = useRef<HTMLElement>(null);

  // Sync external markdown changes to local textarea if not actively typing
  useEffect(() => {
    setLocalText(markdown);
    setIsDirty(false);
  }, [markdown]);

  // Compute exact line & character range for the currently selected mindmap node
  const activeNodeLocation = useMemo(() => {
    if (!root || !selectedNodeId) return null;
    return findNodeLocationInMarkdown(root, selectedNodeId, localText);
  }, [root, selectedNodeId, localText]);

  // Automatically scroll to the selected node's markdown section when a node is selected
  useEffect(() => {
    if (!selectedNodeId || !activeNodeLocation || !textareaRef.current) return;

    const frameId = requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      // Measure exact pixel offset via the mirror backdrop <mark> (accounts for wrapped lines)
      let targetTop = activeNodeLocation.lineIndex * 19.5;
      let markHeight = 20;
      if (highlightMarkRef.current) {
        targetTop = highlightMarkRef.current.offsetTop;
        markHeight = highlightMarkRef.current.offsetHeight;
      }

      const nextScrollTop = Math.max(
        0,
        targetTop - Math.max(36, (textarea.clientHeight - markHeight) / 3)
      );

      textarea.scrollTo({
        top: nextScrollTop,
        behavior: 'smooth',
      });
      if (backdropRef.current) {
        backdropRef.current.scrollTo({
          top: nextScrollTop,
          behavior: 'smooth',
        });
      }
      if (lineNumbersRef.current) {
        lineNumbersRef.current.scrollTo({
          top: nextScrollTop,
          behavior: 'smooth',
        });
      }

      // Set selection range on textarea without stealing focus from canvas shortcuts
      try {
        textarea.setSelectionRange(
          activeNodeLocation.startOffset,
          activeNodeLocation.endOffset
        );
      } catch {
        // ignore
      }
    });

    return () => cancelAnimationFrame(frameId);
  }, [selectedNodeId, nodeSelectTrigger, activeNodeLocation?.startOffset, activeNodeLocation?.endOffset]);

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const top = e.currentTarget.scrollTop;
    const left = e.currentTarget.scrollLeft;
    if (lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = top;
    }
    if (backdropRef.current) {
      backdropRef.current.scrollTop = top;
      backdropRef.current.scrollLeft = left;
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setLocalText(val);
    setIsDirty(true);
    onChangeMarkdown(val);
  };

  const handleApply = () => {
    onApplyToMindmap(localText);
    setIsDirty(false);
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(localText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Helper to insert markdown tags at cursor
  const insertFormatting = (prefix: string, suffix: string = '') => {
    if (!textareaRef.current) return;
    const el = textareaRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = el.value.substring(start, end);
    const replacement = `${prefix}${selected || '내용'}${suffix}`;

    const newContent =
      el.value.substring(0, start) + replacement + el.value.substring(end);
    setLocalText(newContent);
    setIsDirty(true);
    onChangeMarkdown(newContent);

    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + replacement.length - suffix.length);
    }, 10);
  };

  const lineCount = localText.split('\n').length;

  return (
    <div className="flex flex-col h-full bg-[#1e2430] text-slate-200 border-l border-slate-700/80 font-mono text-xs select-text">
      {/* Editor Header / Action Ribbon */}
      <div className="flex items-center justify-between px-3 py-2 bg-[#181d26] border-b border-slate-700 text-xs select-none">
        <div className="flex items-center space-x-2">
          <FileText className="w-4 h-4 text-blue-400" />
          <span className="font-semibold text-slate-300">Markdown 소스 에디터</span>
          {activeNodeLocation && (
            <button
              type="button"
              onClick={() => {
                if (textareaRef.current) {
                  textareaRef.current.focus();
                  textareaRef.current.setSelectionRange(
                    activeNodeLocation.startOffset,
                    activeNodeLocation.endOffset
                  );
                }
              }}
              className="px-1.5 py-0.5 rounded text-[10px] bg-blue-500/20 text-blue-300 border border-blue-500/40 hover:bg-blue-500/30 transition-colors"
              title="선택된 노드의 마크다운 위치 (클릭 시 커서 포커스)"
            >
              📍 {activeNodeLocation.lineIndex + 1}행
            </button>
          )}
          {isDirty && (
            <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30">
              미적용 변경
            </span>
          )}
        </div>

        <div className="flex items-center space-x-1.5">
          <button
            type="button"
            onClick={handleApply}
            className={`flex items-center space-x-1 px-2.5 py-1 rounded transition-all font-sans font-medium text-xs ${
              isDirty
                ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-xs animate-pulse'
                : 'bg-slate-700 hover:bg-slate-600 text-slate-300'
            }`}
            title="마크다운 내용을 시각적 마인드맵에 즉시 반영"
          >
            <RefreshCw className="w-3 h-3" />
            <span>마인드맵 반영</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center space-x-1 px-2 py-1 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded transition-colors"
            title="마크다운 텍스트 복사"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span className="hidden sm:inline">{copied ? '복사됨' : '복사'}</span>
          </button>

          <button
            type="button"
            onClick={onExportMarkdown}
            className="p-1 hover:bg-slate-700 text-slate-400 hover:text-white rounded transition-colors"
            title=".md 파일 다운로드"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Formatting Quick Buttons */}
      <div className="flex items-center space-x-1 px-3 py-1 bg-[#13171f] border-b border-slate-800 text-slate-400 text-[11px] select-none">
        <button
          type="button"
          onClick={() => insertFormatting('\n# ')}
          className="px-1.5 py-0.5 hover:bg-slate-700 hover:text-white rounded"
          title="H1 루트 제목 (# )"
        >
          <Heading1 className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => insertFormatting('\n## ')}
          className="px-1.5 py-0.5 hover:bg-slate-700 hover:text-white rounded"
          title="H2 대주제 브랜치 (## )"
        >
          <Heading2 className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => insertFormatting('\n### ')}
          className="px-1.5 py-0.5 hover:bg-slate-700 hover:text-white rounded"
          title="H3 중주제 브랜치 (### )"
        >
          <Heading3 className="w-3 h-3" />
        </button>
        <span className="text-slate-700">|</span>
        <button
          type="button"
          onClick={() => insertFormatting('\n* ')}
          className="px-1.5 py-0.5 hover:bg-slate-700 hover:text-white rounded"
          title="글머리 기호 (* )"
        >
          <List className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => insertFormatting('\n  * ')}
          className="px-1.5 py-0.5 hover:bg-slate-700 hover:text-white rounded"
          title="들여쓴 하위 목록 (  * )"
        >
          <Indent className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => insertFormatting('**', '**')}
          className="px-1.5 py-0.5 hover:bg-slate-700 hover:text-white rounded font-bold"
          title="굵게 (**강조**)"
        >
          <Bold className="w-3 h-3" />
        </button>
      </div>

      {/* Line Numbers + Textarea Container */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Line Numbers */}
        <div
          ref={lineNumbersRef}
          className="w-10 bg-[#161a22] text-slate-600 text-right py-3 select-none text-[11px] overflow-hidden leading-relaxed shrink-0"
        >
          {Array.from({ length: Math.max(lineCount, 1) }).map((_, i) => {
            const isHighlightedLine =
              activeNodeLocation !== null &&
              i >= activeNodeLocation.lineIndex &&
              i <= activeNodeLocation.endLineIndex;
            return (
              <div
                key={i}
                className={`pr-2 transition-colors ${
                  isHighlightedLine
                    ? 'bg-blue-500/30 text-blue-300 font-bold border-r-2 border-blue-400'
                    : ''
                }`}
              >
                {i + 1}
              </div>
            );
          })}
        </div>

        {/* Mirror Highlight Backdrop for Selected Mindmap Node */}
        <div className="relative flex-1 flex overflow-hidden">
          <div
            ref={backdropRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 p-3 text-xs leading-relaxed overflow-hidden font-mono whitespace-pre-wrap break-words text-transparent select-none"
          >
            {activeNodeLocation ? (
              <>
                <span>{localText.slice(0, activeNodeLocation.startOffset)}</span>
                <mark
                  ref={highlightMarkRef}
                  className="bg-blue-500/25 text-transparent rounded-xs ring-2 ring-blue-400/50"
                >
                  {localText.slice(
                    activeNodeLocation.startOffset,
                    activeNodeLocation.endOffset
                  )}
                </mark>
                <span>{localText.slice(activeNodeLocation.endOffset)}</span>
              </>
            ) : (
              localText
            )}
          </div>

          {/* Textarea */}
          <textarea
            ref={textareaRef}
            value={localText}
            onChange={handleChange}
            onScroll={handleScroll}
            onBlur={handleApply}
            onKeyDown={(e) => {
              const isMod = e.ctrlKey || e.metaKey;
              const isBold = isMod && e.key.toLowerCase() === 'b';
              const isStrike = isMod && (e.key === '5' || e.code === 'Digit5');
              if (isBold || isStrike) {
                e.preventDefault();
                const el = e.currentTarget;
                const toggleFn = isBold
                  ? toggleMarkdownBoldInRange
                  : toggleMarkdownStrikethroughInRange;
                const { text: nextVal, selectionStart, selectionEnd } =
                  toggleFn(
                    localText,
                    el.selectionStart ?? 0,
                    el.selectionEnd ?? 0
                  );
                if (nextVal !== localText) {
                  setLocalText(nextVal);
                  setIsDirty(true);
                  onChangeMarkdown(nextVal);
                  requestAnimationFrame(() => {
                    el.setSelectionRange(selectionStart, selectionEnd);
                  });
                }
              }
            }}
            spellCheck={false}
            className="relative z-10 flex-1 p-3 bg-transparent text-slate-200 resize-none focus:outline-hidden text-xs leading-relaxed overflow-auto font-mono selection:bg-blue-600/40"
            placeholder="# 마인드맵 제목&#10;## 1. 개요&#10;* 항목 1&#10;  * 세부 내용"
          />
        </div>
      </div>

      {/* Editor Footer Status */}
      <div className="flex items-center justify-between px-3 py-1 bg-[#13171f] border-t border-slate-800 text-[10px] text-slate-500 select-none">
        <span>
          줄 수: {lineCount}줄
          {activeNodeLocation ? ` • 선택 노드: ${activeNodeLocation.lineIndex + 1}행` : ''}
        </span>
        <span>UTF-8 | Markdown Outline</span>
      </div>
    </div>
  );
};
