import React, { useState, useMemo, useCallback } from 'react';
import {
  FileJson,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Network,
  Layers,
  Image as ImageIcon,
  FolderOpen,
  GitBranch,
} from 'lucide-react';
import {
  parseMindmapJson,
  ParsedMindmapJsonResult,
  hydrateImageStore,
  STORAGE_KEY_IMAGE_STORE,
} from '../utils/mindmapParser.ts';
import { isFlowExportJson } from '../utils/mindmapFlowSync.ts';
import { useFileDropZone } from '../utils/fileDrop.ts';

interface JsonAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyJson: (
    markdown: string,
    documentTitle?: string,
    imageStore?: Record<string, string>
  ) => void;
  onDetectFlowJson?: (fileName: string, content: string) => void;
}

export const JsonAnalysisModal: React.FC<JsonAnalysisModalProps> = ({
  isOpen,
  onClose,
  onApplyJson,
  onDetectFlowJson,
}) => {
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [rawJsonText, setRawJsonText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'markdown' | 'json'>('markdown');

  // Parse result derived from rawJsonText
  const parseResult: ParsedMindmapJsonResult | null = useMemo(() => {
    if (!rawJsonText.trim()) return null;
    try {
      return parseMindmapJson(rawJsonText);
    } catch {
      return null;
    }
  }, [rawJsonText]);

  const readJsonFile = useCallback((file: File) => {
    const isJsonOrText =
      file.name.toLowerCase().endsWith('.json') ||
      file.name.toLowerCase().endsWith('.txt') ||
      file.type === 'application/json' ||
      file.type === 'text/json' ||
      file.type === 'text/plain' ||
      file.type === 'application/octet-stream' ||
      file.type === '';

    if (!isJsonOrText) {
      setErrorMsg('JSON(.json) 또는 텍스트(.txt) 파일만 선택 가능합니다.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = (event.target?.result as string) || '';
      if (!content.trim()) {
        setErrorMsg('선택한 JSON 파일이 비어 있습니다.');
        return;
      }
      try {
        // Auto-detect PMBOK Flow JSON and hand off seamlessly to FlowSyncModal
        if (isFlowExportJson(content) && onDetectFlowJson) {
          setErrorMsg(null);
          onDetectFlowJson(file.name, content);
          return;
        }
        // Validate JSON by parsing
        const parsed = parseMindmapJson(content);
        setRawJsonText(content);
        setSelectedFileName(file.name);
        setErrorMsg(null);

        // Pre-hydrate any images found in the loaded JSON and sync them to <exeDir>/ypimg/
        if (parsed.imageStore && Object.keys(parsed.imageStore).length > 0) {
          hydrateImageStore(parsed.imageStore);
          fetch('/api/ypimg', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ imageStore: parsed.imageStore }),
          }).catch(() => {});
        }
      } catch (err: any) {
        setErrorMsg(err.message || 'JSON 파일 분석 중 오류가 발생했습니다.');
      }
    };
    reader.onerror = () => {
      setErrorMsg('JSON 파일을 읽는 중 오류가 발생했습니다.');
    };
    reader.readAsText(file, 'utf-8');
  }, [onDetectFlowJson]);

  const { isDragOver, dropZoneProps } = useFileDropZone(readJsonFile);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      readJsonFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  const handleLoadLastMindmap = async () => {
    setErrorMsg(null);
    try {
      // 1. Try server endpoint /api/last-mindmap?lite=1 so UI textarea never freezes on multi-MB base64 strings
      const res = await fetch('/api/last-mindmap?lite=1').catch(() => null);
      if (res && res.ok) {
        const data = await res.json();
        if (data?.success && data?.hasData && data?.markdown) {
          const payload = {
            markdown: data.markdown,
            documentTitle: data.documentTitle || '마지막_마인드맵',
            savedAt: new Date().toISOString(),
          };
          const jsonStr = JSON.stringify(payload, null, 2);
          setRawJsonText(jsonStr);
          setSelectedFileName('.last_mindmap.json');
          if (data.imageStore) {
            hydrateImageStore(data.imageStore);
          }
          return;
        }
      }

      // 2. Fallback to localStorage
      const savedMd =
        typeof window !== 'undefined'
          ? localStorage.getItem('ypmind_persisted_mindmap_v1')
          : null;
      let rawImageStore: Record<string, string> | undefined = undefined;
      let savedTitle = '마지막_마인드맵';
      if (savedMd) {
        try {
          const parsed = JSON.parse(savedMd);
          if (parsed?.markdown) {
            savedTitle = parsed.documentTitle || savedTitle;
            rawImageStore = parsed.imageStore;
            const payload = {
              markdown: parsed.markdown,
              documentTitle: savedTitle,
              imageStore: rawImageStore,
              savedAt: new Date().toISOString(),
            };
            setRawJsonText(JSON.stringify(payload, null, 2));
            setSelectedFileName('.last_mindmap.json');
            if (rawImageStore) {
              hydrateImageStore(rawImageStore);
            }
            return;
          }
        } catch {}
      }

      setErrorMsg('이전에 저장된 마인드맵이 없습니다. .json 파일을 직접 선택해주세요.');
    } catch {
      setErrorMsg('최종 마인드맵 데이터를 불러오지 못했습니다.');
    }
  };

  const handleApplyToMindmap = () => {
    if (!parseResult) {
      setErrorMsg('분석할 .json 파일을 선택하거나 유효한 JSON을 입력해주세요.');
      return;
    }

    try {
      if (parseResult.imageStore) {
        hydrateImageStore(parseResult.imageStore);
      }
      onApplyJson(
        parseResult.markdown,
        parseResult.documentTitle,
        parseResult.imageStore
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(`마인드맵 적용 실패: ${err.message || '알 수 없는 오류'}`);
    }
  };

  const formatBadgeText = useMemo(() => {
    if (!parseResult) return null;
    switch (parseResult.formatType) {
      case 'last_mindmap':
        return '최종 마인드맵 데이터 (.last_mindmap.json)';
      case 'structured_json':
        return 'YPmind 구조화 JSON (YPmind-Mindmap-JSON)';
      case 'mindmap_tree':
        return '마인드맵 노드 트리 (MindmapNode Tree)';
      default:
        return 'JSON 마인드맵';
    }
  }, [parseResult]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label=".json 분석 및 마인드맵 생성"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 select-none"
    >
      <div
        {...dropZoneProps}
        className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-linear-to-r from-amber-950 via-slate-900 to-amber-900 text-white shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="p-1.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-400/30">
              <FileJson className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm">.json 분석 및 마인드맵 생성</h3>
              <p className="text-[11px] text-slate-300">
                .last_mindmap.json 및 구조화 JSON 파일을 읽어와 계층 구조와 이미지를 복원합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label=".json 분석 창 닫기"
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

          {/* 1. .json File Upload Dropzone */}
          <div
            onClick={() => document.getElementById('json-file-input')?.click()}
            className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-all ${
              isDragOver
                ? 'border-amber-600 bg-amber-50 ring-2 ring-amber-400/50 scale-[1.01]'
                : 'border-amber-300 hover:border-amber-500 bg-amber-50/30 hover:bg-amber-50/60'
            }`}
          >
            <input
              id="json-file-input"
              type="file"
              accept=".json,application/json,text/plain,text/json,application/octet-stream,*/*"
              aria-label=".json 파일 업로드"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-7 h-7 text-amber-600 mx-auto mb-1.5" />
            <p className="font-bold text-slate-800 text-xs">
              {selectedFileName
                ? `선택된 파일: ${selectedFileName}`
                : '.json 파일을 이곳에 드래그하여 놓거나 클릭하여 열기'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              최종 저장된 마인드맵(.last_mindmap.json) 또는 YPmind 구조화 JSON 파일을 지원합니다.
            </p>
            <div className="mt-2.5 flex items-center justify-center space-x-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  document.getElementById('json-file-input')?.click();
                }}
                className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded font-semibold text-[11px] shadow-2xs transition-colors"
              >
                .json 파일 선택 (PC 탐색기)
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleLoadLastMindmap();
                }}
                className="px-3 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-medium text-[11px] flex items-center space-x-1 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
                <span>최종 마인드맵(.last_mindmap.json) 불러오기</span>
              </button>
            </div>
          </div>

          {/* 2. Real-time JSON Structure & Image Analysis Dashboard */}
          {parseResult && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-1.5">
                  <CheckCircle2 className="w-4 h-4 text-amber-600" />
                  <span className="font-bold text-slate-800 text-xs">
                    .json 구조 및 첨부 이미지 분석 결과
                  </span>
                </div>
                {formatBadgeText && (
                  <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300/60 rounded-full text-[10px] font-semibold">
                    {formatBadgeText}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <Network className="w-4 h-4 text-blue-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">생성될 총 노드</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {parseResult.stats.total}개
                    </div>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">최대 계층 깊이</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {parseResult.stats.maxDepth}단계
                    </div>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <ImageIcon className="w-4 h-4 text-purple-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">감지된 첨부 이미지</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {parseResult.imageCount}개
                    </div>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <GitBranch className="w-4 h-4 text-emerald-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">루트 대주제</div>
                    <div className="font-bold text-slate-900 text-xs truncate max-w-[90px]" title={parseResult.documentTitle}>
                      {parseResult.documentTitle}
                    </div>
                  </div>
                </div>
              </div>

              {parseResult.root.children.length > 0 && (
                <div className="pt-1">
                  <div className="text-[10px] font-semibold text-slate-500 mb-1">
                    주요 대분류 브랜치 ({parseResult.root.children.length}개):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {parseResult.root.children.map((branch) => (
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

          {/* 3. Preview Switch: Markdown preview vs. JSON raw */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <span className="font-semibold text-slate-700 text-xs">내용 미리보기</span>
                <div className="inline-flex rounded-md border border-slate-300 p-0.5 bg-slate-100">
                  <button
                    type="button"
                    onClick={() => setActiveTab('markdown')}
                    className={`px-2 py-0.5 text-[10px] font-medium rounded ${
                      activeTab === 'markdown'
                        ? 'bg-white text-slate-900 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    마크다운 변환 결과
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('json')}
                    className={`px-2 py-0.5 text-[10px] font-medium rounded ${
                      activeTab === 'json'
                        ? 'bg-white text-slate-900 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    JSON 원문
                  </button>
                </div>
              </div>
              <span className="text-[11px] text-slate-400">
                {activeTab === 'markdown'
                  ? `${(parseResult?.markdown || '').split('\n').length}줄`
                  : `${rawJsonText.split('\n').length}줄`}
              </span>
            </div>

            {activeTab === 'markdown' ? (
              <textarea
                id="json-markdown-preview-textarea"
                value={parseResult?.markdown || ''}
                readOnly
                placeholder="JSON 파일을 선택하면 마인드맵 마크다운 구조가 표시됩니다."
                className="w-full h-36 bg-slate-900 text-slate-100 p-3 rounded-lg font-mono text-[11px] leading-relaxed border border-slate-700 focus:outline-hidden resize-none select-text"
              />
            ) : (
              <textarea
                id="json-raw-textarea"
                value={
                  rawJsonText.length > 200000
                    ? `${rawJsonText.slice(0, 200000)}\n\n... [대용량 이미지 데이터(${(
                        rawJsonText.length /
                        1024 /
                        1024
                      ).toFixed(1)}MB) 생략됨 — 마인드맵 생성 시 전체 이미지가 정상 복원됩니다]`
                    : rawJsonText
                }
                readOnly={rawJsonText.length > 200000}
                onChange={(e) => {
                  if (rawJsonText.length <= 200000) {
                    setRawJsonText(e.target.value);
                  }
                }}
                placeholder='{\n  "markdown": "# 마인드맵 제목\\n## 대주제",\n  "imageStore": {}\n}'
                className="w-full h-36 bg-slate-900 text-slate-100 p-3 rounded-lg font-mono text-[11px] leading-relaxed border border-slate-700 focus:outline-hidden focus:border-amber-500 resize-none select-text"
              />
            )}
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
            disabled={!parseResult}
            className="flex items-center space-x-1.5 px-4 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded font-bold text-xs shadow-xs transition-all active:scale-95"
          >
            <span>마인드맵 생성 및 적용</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
