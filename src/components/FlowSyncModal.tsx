import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  CalendarRange,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Download,
  FileText,
  RefreshCw,
  Check,
  RotateCcw,
  Users,
} from 'lucide-react';
import {
  MindmapNode,
  parseMarkdownToMindmap,
  countNodes,
} from '../utils/mindmapParser.ts';
import {
  parseFlowExportJson,
  applyFlowJsonToMindmap,
  resolveDefaultFlowMemberId,
  ParsedFlowJson,
  FlowSyncResult,
  FlowSyncChangeKind,
} from '../utils/mindmapFlowSync.ts';
import { useFileDropZone } from '../utils/fileDrop.ts';
import { saveTextFile } from '../utils/fileSave.ts';

interface FlowSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentRoot: MindmapNode;
  currentDocumentTitle: string;
  initialFlowFile?: { fileName: string; content: string } | null;
  onConsumeInitialFlowFile?: () => void;
  onApplySyncedMarkdown: (
    markdown: string,
    documentTitle?: string,
    options?: { isExternalMdTarget?: boolean }
  ) => void;
}

const CHANGE_BADGE_STYLES: Record<
  FlowSyncChangeKind,
  { label: string; className: string }
> = {
  completed: {
    label: '완료(취소선)',
    className: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  },
  reopened: {
    label: '완료 해제',
    className: 'bg-amber-100 text-amber-800 border-amber-300',
  },
  schedule: {
    label: '일정 변경',
    className: 'bg-blue-100 text-blue-800 border-blue-300',
  },
  title: {
    label: '제목 변경',
    className: 'bg-purple-100 text-purple-800 border-purple-300',
  },
  added: {
    label: '신규 추가',
    className: 'bg-indigo-100 text-indigo-800 border-indigo-300',
  },
};

export const FlowSyncModal: React.FC<FlowSyncModalProps> = ({
  isOpen,
  onClose,
  currentRoot,
  currentDocumentTitle,
  initialFlowFile,
  onConsumeInitialFlowFile,
  onApplySyncedMarkdown,
}) => {
  const [flowFileName, setFlowFileName] = useState<string>('');
  const [rawFlowJsonText, setRawFlowJsonText] = useState<string>('');
  const [parsedFlow, setParsedFlow] = useState<ParsedFlowJson | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('__all__');
  const [addUnmatchedTasks, setAddUnmatchedTasks] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'diff' | 'markdown' | 'json'>('diff');
  const [downloadedMd, setDownloadedMd] = useState<boolean>(false);

  // Optional external target .md file (defaults to currently open mindmap when null)
  const [externalMdTarget, setExternalMdTarget] = useState<{
    fileName: string;
    documentTitle: string;
    root: MindmapNode;
  } | null>(null);

  const flowInputRef = useRef<HTMLInputElement | null>(null);
  const mdInputRef = useRef<HTMLInputElement | null>(null);

  const targetRoot = externalMdTarget ? externalMdTarget.root : currentRoot;
  const targetTitle = externalMdTarget
    ? externalMdTarget.documentTitle
    : currentDocumentTitle;
  const targetStats = useMemo(() => countNodes(targetRoot), [targetRoot]);

  // Accept handoff Flow JSON (e.g. if user opened a Flow JSON inside JsonAnalysisModal)
  useEffect(() => {
    if (!isOpen || !initialFlowFile) return;
    try {
      const parsed = parseFlowExportJson(initialFlowFile.content);
      setRawFlowJsonText(initialFlowFile.content);
      setFlowFileName(initialFlowFile.fileName);
      setParsedFlow(parsed);
      setSelectedMemberId(resolveDefaultFlowMemberId(targetRoot, parsed.members));
      setErrorMsg(null);
      setActiveTab('diff');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Flow JSON 파일 분석 중 오류가 발생했습니다.');
    } finally {
      onConsumeInitialFlowFile?.();
    }
  }, [isOpen, initialFlowFile, onConsumeInitialFlowFile, targetRoot]);

  const syncResult: FlowSyncResult | null = useMemo(() => {
    if (!parsedFlow) return null;
    try {
      return applyFlowJsonToMindmap(targetRoot, parsedFlow, {
        addUnmatchedTasks,
        memberIdFilter: selectedMemberId,
      });
    } catch {
      return null;
    }
  }, [targetRoot, parsedFlow, addUnmatchedTasks, selectedMemberId]);

  const loadFlowJsonContent = (content: string, fileName: string) => {
    if (!content.trim()) {
      setErrorMsg('선택한 Flow JSON 파일이 비어 있습니다.');
      return;
    }
    try {
      const parsed = parseFlowExportJson(content);
      setRawFlowJsonText(content);
      setFlowFileName(fileName);
      setParsedFlow(parsed);
      setSelectedMemberId(resolveDefaultFlowMemberId(targetRoot, parsed.members));
      setErrorMsg(null);
      setActiveTab('diff');
    } catch (err: any) {
      setParsedFlow(null);
      setErrorMsg(err?.message || 'Flow JSON 파일 분석 중 오류가 발생했습니다.');
    }
  };

  const readFlowJsonFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = (event.target?.result as string) || '';
      loadFlowJsonContent(content, file.name);
    };
    reader.onerror = () => {
      setErrorMsg('Flow JSON 파일을 읽는 중 오류가 발생했습니다.');
    };
    reader.readAsText(file, 'utf-8');
  };

  const readTargetMdFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = (event.target?.result as string) || '';
      if (!content.trim()) {
        setErrorMsg('선택한 .md 파일이 비어 있습니다.');
        return;
      }
      try {
        const parsedRoot = parseMarkdownToMindmap(content);
        const cleanFileTitle = file.name.replace(/\.(md|markdown|txt)$/i, '').trim();
        const docTitle =
          cleanFileTitle ||
          parsedRoot.text.replace(/^[#\s🧠]+/, '').replace(/\*\*/g, '').trim() ||
          '마인드맵';
        setExternalMdTarget({
          fileName: file.name,
          documentTitle: docTitle,
          root: parsedRoot,
        });
        if (parsedFlow) {
          setSelectedMemberId(resolveDefaultFlowMemberId(parsedRoot, parsedFlow.members));
        }
        setErrorMsg(null);
      } catch (err: any) {
        setErrorMsg(err?.message || '.md 파일 파싱 중 오류가 발생했습니다.');
      }
    };
    reader.onerror = () => {
      setErrorMsg('.md 파일을 읽는 중 오류가 발생했습니다.');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleDroppedFile = useCallback(
    (file: File) => {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
        readTargetMdFile(file);
      } else {
        readFlowJsonFile(file);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parsedFlow, targetRoot]
  );

  const { isDragOver, dropZoneProps } = useFileDropZone(handleDroppedFile);

  const handleDownloadSyncedMd = async () => {
    if (!syncResult) return;
    const baseName = (
      externalMdTarget?.fileName || `${targetTitle || 'YPmind_마인드맵'}.md`
    ).replace(/[\\/:*?"<>|]/g, '_');
    const finalName = baseName.toLowerCase().endsWith('.md')
      ? baseName
      : `${baseName}.md`;
    const res = await saveTextFile({
      content: syncResult.markdown,
      filename: finalName,
      mimeType: 'text/markdown;charset=utf-8',
      title: '반영된 마인드맵(.md) 파일 저장',
      filters: [{ name: 'Markdown 문서 (*.md)', extensions: ['md', 'markdown'] }],
    });
    if (res.ok) {
      setDownloadedMd(true);
      setErrorMsg(null);
      setTimeout(() => setDownloadedMd(false), 2200);
    } else if (!res.canceled && res.error) {
      setErrorMsg(res.error);
    }
  };

  const handleApplyToMindmap = () => {
    if (!syncResult) {
      setErrorMsg('반영할 Flow JSON 파일을 먼저 선택해주세요.');
      return;
    }
    onApplySyncedMarkdown(syncResult.markdown, targetTitle, {
      isExternalMdTarget: Boolean(externalMdTarget),
    });
    onClose();
  };

  if (!isOpen) return null;

  const hasChanges = Boolean(
    syncResult && (syncResult.updatedCount > 0 || syncResult.addedCount > 0)
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Flow JSON 불러오기 및 마인드맵(.md) 반영"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 select-none"
    >
      <div
        {...dropZoneProps}
        className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-linear-to-r from-indigo-950 via-slate-900 to-indigo-900 text-white shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="p-1.5 rounded-lg bg-indigo-500/25 text-indigo-300 border border-indigo-400/35">
              <CalendarRange className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm">Flow JSON 불러오기 및 마인드맵(.md) 반영</h3>
              <p className="text-[11px] text-slate-300">
                PMBOK Flow에서 수정한 완료(취소선)·일정·신규 항목을 마인드맵(.md)에 자동 병합합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Flow JSON 반영 창 닫기"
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

          {/* 1. Target Mindmap (.md) Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="flex items-center space-x-2 min-w-0">
              <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
              <div className="min-w-0">
                <div className="text-[10px] font-semibold text-slate-500">
                  {externalMdTarget ? '선택한 대상 .md 파일' : '반영 대상 (현재 열린 마인드맵)'}
                </div>
                <div
                  className="font-bold text-slate-800 text-xs truncate max-w-[320px]"
                  title={externalMdTarget?.fileName || targetTitle}
                >
                  {externalMdTarget ? externalMdTarget.fileName : targetTitle}
                  <span className="ml-1.5 font-normal text-slate-500">
                    (총 {targetStats.total}개 노드)
                  </span>
                </div>
              </div>
            </div>
            <div className="flex items-center space-x-1.5 shrink-0">
              <input
                ref={mdInputRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                aria-label="반영 대상 .md 파일 선택"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) readTargetMdFile(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => mdInputRef.current?.click()}
                className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-emerald-50 hover:border-emerald-400 text-slate-700 hover:text-emerald-800 rounded font-medium text-[11px] transition-colors"
              >
                다른 .md 파일 선택
              </button>
              {externalMdTarget && (
                <button
                  type="button"
                  onClick={() => {
                    setExternalMdTarget(null);
                    if (parsedFlow) {
                      setSelectedMemberId(
                        resolveDefaultFlowMemberId(currentRoot, parsedFlow.members)
                      );
                    }
                  }}
                  className="px-2 py-1 bg-slate-200/80 hover:bg-slate-300 text-slate-700 rounded font-medium text-[11px] flex items-center space-x-1 transition-colors"
                  title="현재 편집 중인 마인드맵으로 되돌리기"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>현재 문서</span>
                </button>
              )}
            </div>
          </div>

          {/* 2. Flow JSON File Dropzone */}
          <div
            onClick={() => flowInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all ${
              isDragOver
                ? 'border-indigo-600 bg-indigo-50 ring-2 ring-indigo-400/50 scale-[1.01]'
                : 'border-indigo-300 hover:border-indigo-500 bg-indigo-50/30 hover:bg-indigo-50/60'
            }`}
          >
            <input
              ref={flowInputRef}
              id="flow-sync-json-input"
              type="file"
              accept=".json,application/json,text/plain,text/json,*/*"
              aria-label="수정된 Flow JSON 파일 업로드"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) readFlowJsonFile(file);
                e.target.value = '';
              }}
              className="hidden"
            />
            <Upload className="w-6 h-6 text-indigo-600 mx-auto mb-1" />
            <p className="font-bold text-slate-800 text-xs">
              {flowFileName
                ? `선택된 Flow JSON: ${flowFileName}`
                : 'PMBOK Flow에서 수정한 .json 파일을 드래그하거나 클릭하여 선택'}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              예: default_flow_최지훈 업무리스트_modify.json (완료 상태 · 일정 · 신규 항목 자동 매칭)
            </p>
            <div className="mt-2 flex items-center justify-center">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  flowInputRef.current?.click();
                }}
                className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-semibold text-[11px] shadow-2xs transition-colors"
              >
                Flow .json 파일 선택 (PC 탐색기)
              </button>
            </div>
          </div>

          {/* Sync Options Bar (Member Filter & Add Unmatched Toggle) */}
          {parsedFlow && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px]">
              <label className="flex items-center space-x-2 cursor-pointer text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={addUnmatchedTasks}
                  onChange={(e) => setAddUnmatchedTasks(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>마인드맵에 없는 신규 Flow 항목을 새 노드로 추가</span>
              </label>

              {parsedFlow.members.length > 1 && (
                <div className="flex items-center space-x-1.5">
                  <Users className="w-3.5 h-3.5 text-indigo-600" />
                  <span className="text-slate-600 font-medium">대상 멤버:</span>
                  <select
                    aria-label="Flow 대상 멤버 선택"
                    value={selectedMemberId}
                    onChange={(e) => setSelectedMemberId(e.target.value)}
                    className="px-2 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-semibold text-slate-800 focus:outline-hidden focus:border-indigo-500"
                  >
                    <option value="__all__">전체 멤버 ({parsedFlow.tasks.length}건)</option>
                    {parsedFlow.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* 3. Sync Summary Dashboard */}
          {syncResult && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-1.5">
                  <CheckCircle2 className="w-4 h-4 text-indigo-600" />
                  <span className="font-bold text-slate-800 text-xs">
                    Flow 변경 사항 분석 결과
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    hasChanges
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-slate-200 text-slate-600 border-slate-300'
                  }`}
                >
                  {hasChanges
                    ? `반영 대상 ${syncResult.updatedCount + syncResult.addedCount}건 감지`
                    : '변경 사항 없음'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2 bg-white border border-slate-200 rounded-lg">
                  <div className="text-[10px] text-slate-500">전체 Flow 항목</div>
                  <div className="font-bold text-slate-900 text-sm">
                    {syncResult.totalTasks}건
                  </div>
                </div>
                <div className="p-2 bg-emerald-50/70 border border-emerald-200 rounded-lg">
                  <div className="text-[10px] text-emerald-700">업데이트 반영</div>
                  <div className="font-bold text-emerald-900 text-sm">
                    {syncResult.updatedCount}건
                  </div>
                </div>
                <div className="p-2 bg-indigo-50/70 border border-indigo-200 rounded-lg">
                  <div className="text-[10px] text-indigo-700">신규 노드 추가</div>
                  <div className="font-bold text-indigo-900 text-sm">
                    {syncResult.addedCount}건
                  </div>
                </div>
                <div className="p-2 bg-white border border-slate-200 rounded-lg">
                  <div className="text-[10px] text-slate-500">변경 없음</div>
                  <div className="font-bold text-slate-700 text-sm">
                    {syncResult.unchangedCount}건
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4. Tabbed View: Item Diff / Synced Markdown / Raw Flow JSON */}
          {syncResult && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <div className="inline-flex rounded-md border border-slate-300 p-0.5 bg-slate-100">
                  <button
                    type="button"
                    onClick={() => setActiveTab('diff')}
                    className={`px-2.5 py-0.5 text-[10px] font-medium rounded ${
                      activeTab === 'diff'
                        ? 'bg-white text-slate-900 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    항목별 반영 내역 ({syncResult.items.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('markdown')}
                    className={`px-2.5 py-0.5 text-[10px] font-medium rounded ${
                      activeTab === 'markdown'
                        ? 'bg-white text-slate-900 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    반영된 .md 미리보기
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('json')}
                    className={`px-2.5 py-0.5 text-[10px] font-medium rounded ${
                      activeTab === 'json'
                        ? 'bg-white text-slate-900 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Flow JSON 원문
                  </button>
                </div>
                <span className="text-[11px] text-slate-400">
                  {activeTab === 'markdown'
                    ? `${syncResult.markdown.split('\n').length}줄`
                    : activeTab === 'json'
                    ? `${rawFlowJsonText.split('\n').length}줄`
                    : `${syncResult.updatedCount + syncResult.addedCount}건 변경`}
                </span>
              </div>

              {activeTab === 'diff' ? (
                <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white">
                  {syncResult.items.length === 0 ? (
                    <div className="p-4 text-center text-slate-400 text-[11px]">
                      Flow JSON에 반영할 작업 항목(tasks)이 없습니다.
                    </div>
                  ) : (
                    syncResult.items.map((item) => (
                      <div
                        key={`${item.taskIndex}_${item.taskId || item.taskTitle}`}
                        className={`px-3 py-2 flex flex-col gap-1 ${
                          item.status === 'updated'
                            ? 'bg-emerald-50/40'
                            : item.status === 'added'
                            ? 'bg-indigo-50/40'
                            : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div
                              className={`font-semibold text-[11px] break-words ${
                                item.completed
                                  ? 'text-slate-600 line-through'
                                  : 'text-slate-800'
                              }`}
                            >
                              {item.taskTitle}
                            </div>
                            {item.startDate && (
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {item.startDate} ~ {item.endDate || item.startDate}
                                {item.workingDays ? ` • ${item.workingDays}일` : ''}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
                            {item.changes.length > 0 ? (
                              item.changes.map((ch, idx) => {
                                const badge = CHANGE_BADGE_STYLES[ch.kind];
                                return (
                                  <span
                                    key={idx}
                                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold whitespace-nowrap ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                );
                              })
                            ) : item.status === 'unmatched' ? (
                              <span className="px-1.5 py-0.5 rounded border bg-slate-100 text-slate-500 border-slate-300 text-[9.5px] font-semibold">
                                미매칭 (제외)
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded border bg-slate-100 text-slate-500 border-slate-200 text-[9.5px] font-medium">
                                변경 없음
                              </span>
                            )}
                          </div>
                        </div>
                        {item.changes.length > 0 && (
                          <div className="text-[10px] text-slate-600 space-y-0.5 pl-1 border-l-2 border-indigo-300">
                            {item.changes.map((ch, idx) => (
                              <div key={idx}>{ch.summary}</div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              ) : activeTab === 'markdown' ? (
                <textarea
                  value={syncResult.markdown}
                  readOnly
                  className="w-full h-44 bg-slate-900 text-slate-100 p-3 rounded-lg font-mono text-[11px] leading-relaxed border border-slate-700 focus:outline-hidden resize-none select-text"
                />
              ) : (
                <textarea
                  value={rawFlowJsonText}
                  onChange={(e) => {
                    const next = e.target.value;
                    setRawFlowJsonText(next);
                    try {
                      const parsed = parseFlowExportJson(next);
                      setParsedFlow(parsed);
                      setErrorMsg(null);
                    } catch {
                      setParsedFlow(null);
                    }
                  }}
                  className="w-full h-44 bg-slate-900 text-slate-100 p-3 rounded-lg font-mono text-[11px] leading-relaxed border border-slate-700 focus:outline-hidden focus:border-indigo-500 resize-none select-text"
                />
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded font-medium text-xs transition-colors"
          >
            취소
          </button>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={handleDownloadSyncedMd}
              disabled={!syncResult}
              className="flex items-center space-x-1 px-3 py-1.5 bg-white border border-indigo-300 hover:bg-indigo-50 disabled:opacity-50 disabled:cursor-not-allowed text-indigo-700 rounded font-semibold text-xs transition-colors"
              title="Flow 변경 사항이 반영된 .md 파일을 PC에 바로 저장"
            >
              {downloadedMd ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{downloadedMd ? '.md 저장됨' : '반영된 .md 저장'}</span>
            </button>

            <button
              type="button"
              onClick={handleApplyToMindmap}
              disabled={!syncResult}
              className="flex items-center space-x-1.5 px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded font-bold text-xs shadow-xs transition-all active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>마인드맵에 반영</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
