import React, { useState, useMemo, useCallback } from 'react';
import {
  FileCode,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Network,
  Layers,
  GitBranch,
  ListTree,
  FolderOpen,
} from 'lucide-react';
import {
  analyzeMarkdownStructure,
} from '../utils/mindmapParser.ts';
import { useFileDropZone } from '../utils/fileDrop.ts';

interface MdAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyMarkdown: (markdown: string, documentTitle?: string) => void;
  defaultMarkdown?: string;
}

export const MdAnalysisModal: React.FC<MdAnalysisModalProps> = ({
  isOpen,
  onClose,
  onApplyMarkdown,
  defaultMarkdown = '',
}) => {
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [markdownText, setMarkdownText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeMd = markdownText.trim() ? markdownText : defaultMarkdown;

  const analysis = useMemo(() => {
    if (!activeMd.trim()) return null;
    return analyzeMarkdownStructure(activeMd);
  }, [activeMd]);

  const readMdFile = useCallback((file: File) => {
    const lowerName = file.name.toLowerCase();
    const isMdOrText =
      lowerName.endsWith('.md') ||
      lowerName.endsWith('.markdown') ||
      lowerName.endsWith('.txt') ||
      file.type === 'text/markdown' ||
      file.type === 'text/plain' ||
      file.type === '';

    if (!isMdOrText) {
      setErrorMsg('마크다운(.md, .markdown) 또는 텍스트(.txt) 파일만 선택 가능합니다.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = (event.target?.result as string) || '';
      if (!content.trim()) {
        setErrorMsg('선택한 .md 파일이 비어 있습니다.');
        return;
      }
      setMarkdownText(content);
      setSelectedFileName(file.name);
      setErrorMsg(null);
    };
    reader.onerror = () => {
      setErrorMsg('.md 파일을 읽는 중 오류가 발생했습니다.');
    };
    reader.readAsText(file, 'utf-8');
  }, []);

  const { isDragOver, dropZoneProps } = useFileDropZone(readMdFile);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      readMdFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  const handleLoadWorkspaceMd = async () => {
    try {
      setErrorMsg(null);
      const res = await fetch('/api/last-mindmap?lite=1');
      const data = await res.json();
      if (data.success && data.hasData && data.markdown && data.markdown.trim()) {
        setMarkdownText(data.markdown);
        setSelectedFileName(data.documentTitle || '마지막_마인드맵.md');
      } else {
        setErrorMsg('이전에 저장된 마인드맵이 없습니다. .md 파일을 직접 선택해주세요.');
      }
    } catch {
      setErrorMsg('마지막 마인드맵을 불러오지 못했습니다.');
    }
  };

  const handleApplyToMindmap = () => {
    const targetMd = activeMd.trim();
    if (!targetMd) {
      setErrorMsg('분석할 .md 파일을 선택하거나 마크다운 내용을 입력해주세요.');
      return;
    }
    const docTitle =
      analysis?.title ||
      selectedFileName.replace(/\.[^/.]+$/, '') ||
      '마인드맵 문서';
    onApplyMarkdown(targetMd, docTitle);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label=".md 분석 및 마인드맵 생성"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 select-none"
    >
      <div
        {...dropZoneProps}
        className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-linear-to-r from-emerald-950 via-slate-900 to-teal-950 text-white shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
              <FileCode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm">.md 분석 및 마인드맵 생성</h3>
              <p className="text-[11px] text-slate-300">
                .md (Markdown) 파일을 읽어와 계층 구조를 분석하고 마인드맵 노드로 시각화합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label=".md 분석 창 닫기"
            className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          {errorMsg && (
            <div className="flex items-center space-x-2 p-3 bg-red-50 text-red-700 border border-red-200 rounded-lg">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 1. .md File Upload Dropzone */}
          <div
            onClick={() => document.getElementById('md-file-input')?.click()}
            className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-all ${
              isDragOver
                ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-400/50 scale-[1.01]'
                : 'border-emerald-300 hover:border-emerald-500 bg-emerald-50/30 hover:bg-emerald-50/60'
            }`}
          >
            <input
              id="md-file-input"
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              aria-label=".md 파일 업로드"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-7 h-7 text-emerald-600 mx-auto mb-1.5" />
            <p className="font-bold text-slate-800 text-xs">
              {selectedFileName
                ? `선택된 파일: ${selectedFileName}`
                : '.md 파일을 이곳에 드래그하여 놓거나 클릭하여 열기'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              # 제목(H1~H4) 및 * 글머리 기호 계층을 자동 파싱하여 마인드맵 트리를 구성합니다.
            </p>
            <div className="mt-2.5 flex items-center justify-center space-x-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  document.getElementById('md-file-input')?.click();
                }}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-semibold text-[11px] shadow-2xs transition-colors"
              >
                내 PC에서 .md 파일 선택
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleLoadWorkspaceMd();
                }}
                className="px-3 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-medium text-[11px] flex items-center space-x-1 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-emerald-600" />
                <span>마지막 마인드맵 불러오기</span>
              </button>
            </div>
          </div>

          {/* 2. Real-time .md Structure Analysis Dashboard */}
          {analysis && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span className="font-bold text-slate-800 text-xs">
                    .md 계층 구조 분석 결과
                  </span>
                </div>
                <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-semibold">
                  루트 주제: {analysis.title}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <Network className="w-4 h-4 text-blue-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">생성될 총 노드</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {analysis.totalNodes}개
                    </div>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">최대 계층 깊이</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {analysis.maxDepth}단계
                    </div>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <GitBranch className="w-4 h-4 text-emerald-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">대주제 (H2)</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {analysis.h2Count}개 브랜치
                    </div>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <ListTree className="w-4 h-4 text-amber-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">세부 항목 (Bullet)</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {analysis.bulletCount}개
                    </div>
                  </div>
                </div>
              </div>

              {analysis.root.children.length > 0 && (
                <div className="pt-1">
                  <div className="text-[10px] font-semibold text-slate-500 mb-1">
                    감지된 주요 대분류 브랜치 ({analysis.root.children.length}개):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {analysis.root.children.map((branch) => (
                      <span
                        key={branch.id}
                        className="px-2 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-medium text-slate-700"
                      >
                        {branch.text.replace(/\*\*/g, '')} ({branch.children.length})
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. Editable .md Content Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="md-analysis-textarea"
                className="font-semibold text-slate-700 text-xs"
              >
                .md 파일 원문 확인 및 직접 편집
              </label>
              <span className="text-[11px] text-slate-400">
                {activeMd.split('\n').length}줄
              </span>
            </div>
            <textarea
              id="md-analysis-textarea"
              value={activeMd}
              onChange={(e) => setMarkdownText(e.target.value)}
              placeholder="# 마인드맵 제목&#10;## 1. 대주제&#10;* 세부 항목 1&#10;  * 하위 항목 1-1"
              className="w-full h-36 bg-slate-900 text-slate-100 p-3 rounded-lg font-mono text-[11px] leading-relaxed border border-slate-700 focus:outline-hidden focus:border-emerald-500 resize-none select-text"
            />
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 bg-slate-100 border-t border-slate-200 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded font-medium text-xs transition-colors"
          >
            취소
          </button>

          <button
            type="button"
            onClick={handleApplyToMindmap}
            className="flex items-center space-x-1.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-bold text-xs shadow-xs transition-all active:scale-95"
          >
            <span>마인드맵 생성 및 적용</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
