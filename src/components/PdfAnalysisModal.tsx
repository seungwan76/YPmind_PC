import React, { useState, useEffect, useCallback } from 'react';
import {
  Upload,
  Sparkles,
  X,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Loader2,
  Key,
} from 'lucide-react';
import { useFileDropZone } from '../utils/fileDrop.ts';

interface PdfAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyMarkdown: (markdown: string, documentTitle?: string) => void;
}

export const PdfAnalysisModal: React.FC<PdfAnalysisModalProps> = ({
  isOpen,
  onClose,
  onApplyMarkdown,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStage, setLoadingStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewMd, setPreviewMd] = useState<string | null>(null);
  const [docName, setDocName] = useState<string>('');
  const [hasApiKey, setHasApiKey] = useState<boolean>(true);
  const [inlineApiKey, setInlineApiKey] = useState<string>('');
  const [isSavingKey, setIsSavingKey] = useState<boolean>(false);

  const checkApiKeyStatus = useCallback(async (): Promise<boolean> => {
    try {
      if (window.ypmindDesktop?.getInfo) {
        const info = await window.ypmindDesktop.getInfo();
        setHasApiKey(Boolean(info.hasApiKey));
        return Boolean(info.hasApiKey);
      }
      const res = await fetch('/api/api-key-status');
      const data = await res.json();
      const configured = Boolean(data?.hasApiKey);
      setHasApiKey(configured);
      return configured;
    } catch {
      return hasApiKey;
    }
  }, [hasApiKey]);

  useEffect(() => {
    if (isOpen) {
      checkApiKeyStatus();
    }
  }, [isOpen, checkApiKeyStatus]);

  const acceptPdfFile = useCallback((file: File) => {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMsg('PDF 파일(.pdf)만 선택 가능합니다.');
      return;
    }
    setSelectedFile(file);
    setErrorMsg(null);
  }, []);

  const { isDragOver, dropZoneProps } = useFileDropZone(acceptPdfFile);

  if (!isOpen) return null;

  const handleSaveInlineApiKey = async (): Promise<boolean> => {
    const trimmed = inlineApiKey.trim();
    if (!trimmed) {
      setErrorMsg('PDF를 .md로 변환하려면 Gemini API Key를 입력해주세요.');
      return false;
    }
    setIsSavingKey(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/api-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: trimmed }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || '유효하지 않은 API Key입니다.');
        return false;
      }
      setHasApiKey(true);
      setInlineApiKey('');
      return true;
    } catch (err: any) {
      setErrorMsg(err.message || 'API Key 저장 중 오류가 발생했습니다.');
      return false;
    } finally {
      setIsSavingKey(false);
    }
  };

  const requestDesktopApiKeyDialog = async (): Promise<boolean> => {
    if (window.ypmindDesktop?.changeApiKey) {
      const res = await window.ypmindDesktop.changeApiKey('pdf');
      const nowHasKey = Boolean(res?.changed || res?.hasApiKey);
      if (nowHasKey) {
        setHasApiKey(true);
        setErrorMsg(null);
        return true;
      }
      return checkApiKeyStatus();
    }
    return false;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      acceptPdfFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  const handleRunAnalysis = async () => {
    if (!selectedFile) {
      setErrorMsg('분석할 PDF 파일을 선택해주세요.');
      return;
    }

    // Check if API_KEY is configured before starting PDF -> .md conversion
    let keyConfigured = await checkApiKeyStatus();
    if (!keyConfigured) {
      if (inlineApiKey.trim()) {
        keyConfigured = await handleSaveInlineApiKey();
      } else if (window.ypmindDesktop?.changeApiKey) {
        keyConfigured = await requestDesktopApiKeyDialog();
      }
      if (!keyConfigured) {
        setErrorMsg(
          'PDF를 마크다운(.md)으로 변환하려면 Gemini API Key 입력이 필요합니다. 아래 입력란에 API Key를 입력하거나 설정 창에서 등록해주세요.'
        );
        return;
      }
    }

    setIsLoading(true);
    setErrorMsg(null);
    setPreviewMd(null);

    try {
      const fileSizeMb = (selectedFile.size / 1024 / 1024).toFixed(1);
      setDocName(selectedFile.name.replace(/\.[^/.]+$/, ''));
      const isLargeFile = selectedFile.size > 15 * 1024 * 1024;

      setLoadingStage(`1/3: PDF 문서 업로드 중... (${fileSizeMb} MB)`);

      const headers: Record<string, string> = {
        'Content-Type': 'application/pdf',
        'X-File-Name': encodeURIComponent(selectedFile.name),
      };
      if (customPrompt.trim()) {
        headers['X-Custom-Prompt'] = encodeURIComponent(customPrompt.trim());
      }

      setLoadingStage(
        isLargeFile
          ? `2/3: 대용량 PDF 문서(${fileSizeMb} MB)를 AI 모델에 전달하여 정밀 분석 중... (모델 부하 시 자동 우회 처리됩니다)`
          : `2/3: PDF 문서를 정밀 분석하여 마크다운(.md) 계층 구조를 추출 중...`
      );

      const response = await fetch('/api/analyze-pdf', {
        method: 'POST',
        headers,
        body: selectedFile,
      });

      const responseText = await response.text();
      let data: any;
      try {
        data = JSON.parse(responseText);
      } catch {
        if (!response.ok) {
          throw new Error(`서버 오류 (${response.status}): 파일이 너무 크거나 처리 중 문제가 발생했습니다.`);
        }
        throw new Error(`응답 처리 오류: ${responseText.slice(0, 150)}`);
      }

      if (!response.ok || !data.success) {
        if (data?.code === 'MISSING_API_KEY') {
          setHasApiKey(false);
          if (window.ypmindDesktop?.changeApiKey) {
            await requestDesktopApiKeyDialog();
          }
        }
        throw new Error(data.error || 'PDF 분석에 실패했습니다.');
      }

      setLoadingStage('3/3: 마인드맵 마크다운(.md) 생성 완료!');
      setPreviewMd(data.markdown);
      if (data.fileName) {
        setDocName(data.fileName);
      }
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || 'PDF 분석 중 오류가 발생했습니다.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleApply = () => {
    if (previewMd) {
      onApplyMarkdown(previewMd, docName);
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PDF 분석 및 .md 생성"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 select-none"
    >
      <div
        {...dropZoneProps}
        className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-linear-to-r from-slate-900 via-slate-800 to-indigo-950 text-white">
          <div className="flex items-center space-x-2">
            <div className="p-1 rounded bg-blue-500/20 text-blue-400 border border-blue-400/30">
              <Sparkles className="w-4 h-4 text-yellow-300" />
            </div>
            <div>
              <h3 className="font-bold text-sm">PDF 분석 및 마크다운(.md) 생성</h3>
              <p className="text-[11px] text-slate-300">
                업로드한 PDF 문서를 분석하여 체계적인 .md 파일 및 시각적 마인드맵을 생성합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="PDF 분석 창 닫기"
            className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          {/* API Key Prompt Banner when GEMINI_API_KEY is not yet configured */}
          {!hasApiKey && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2 text-amber-900 font-bold">
                  <Key className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>PDF를 .md로 변환하려면 Gemini API Key 입력이 필요합니다</span>
                </div>
                {window.ypmindDesktop?.changeApiKey && (
                  <button
                    type="button"
                    onClick={requestDesktopApiKeyDialog}
                    className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded font-semibold text-[11px] shadow-2xs transition-colors"
                  >
                    API Key 설정 창 열기
                  </button>
                )}
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                .md 파일 열기 및 마인드맵 편집은 API Key 없이도 가능하며, AI 기반 PDF → .md 변환 시에만 Gemini API Key가 사용됩니다.
              </p>
              <div className="flex items-center space-x-2">
                <input
                  type="password"
                  value={inlineApiKey}
                  onChange={(e) => setInlineApiKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveInlineApiKey();
                    }
                  }}
                  placeholder="Gemini API Key 입력 (AIzaSy...)"
                  className="flex-1 px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-amber-600 select-text"
                />
                <button
                  type="button"
                  disabled={isSavingKey || !inlineApiKey.trim()}
                  onClick={handleSaveInlineApiKey}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold text-xs disabled:opacity-40 transition-colors"
                >
                  {isSavingKey ? '확인 중...' : 'API Key 저장'}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center space-x-2 p-3 bg-red-50 text-red-700 border border-red-200 rounded-lg">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="space-y-3">
            {/* Drag and Drop Box */}
            <div
              className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
                isDragOver
                  ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-400/50 scale-[1.01]'
                  : 'border-slate-300 hover:border-blue-500 bg-slate-50/50 hover:bg-blue-50/20'
              }`}
              onClick={() => document.getElementById('pdf-file-input')?.click()}
            >
              <input
                id="pdf-file-input"
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFileChange}
                className="hidden"
              />
              <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="font-semibold text-slate-700">
                {selectedFile ? selectedFile.name : 'PDF 파일을 드래그하여 놓거나 클릭하여 선택'}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                보고서, 규정집, 기획서 등 모든 PDF 문서를 지원합니다.
              </p>
              {selectedFile && (
                <div className="mt-2 inline-flex items-center space-x-1 px-2.5 py-1 bg-blue-100 text-blue-700 rounded-full text-[11px] font-medium">
                  <CheckCircle2 className="w-3 h-3 text-blue-600" />
                  <span>
                    {(selectedFile.size / 1024 / 1024).toFixed(2)} MB 선택됨
                    {selectedFile.size > 15 * 1024 * 1024 ? ' (대용량 문서 지원)' : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Optional Custom Focus Input */}
            <div>
              <label
                htmlFor="pdf-custom-prompt"
                className="block font-medium text-slate-600 text-[11px] mb-1"
              >
                추출 중점 사항 (선택)
              </label>
              <input
                id="pdf-custom-prompt"
                type="text"
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="예: 핵심 업무 절차와 필수 산출물 양식을 중심으로 계층화해줘"
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500"
              />
            </div>

            {/* Action Button */}
            <div className="flex justify-end">
              <button
                type="button"
                disabled={isLoading || !selectedFile}
                onClick={handleRunAnalysis}
                className="flex items-center space-x-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded font-semibold shadow-xs transition-colors disabled:opacity-40"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>PDF 분석 진행 중...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-yellow-300" />
                    <span>업로드 PDF 분석 시작</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Loading Indicator */}
          {isLoading && (
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl space-y-2 animate-pulse">
              <div className="flex items-center space-x-2 text-blue-800 font-semibold">
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                <span>{loadingStage}</span>
              </div>
              <div className="w-full bg-blue-200 h-1.5 rounded-full overflow-hidden">
                <div className="bg-blue-600 h-full w-2/3 animate-progress" />
              </div>
              <p className="text-[11px] text-blue-600">
                문서의 목차와 세부 조항을 파악하여 최적의 마인드맵 노드 계층 트리로 변환하고 있습니다...
              </p>
            </div>
          )}

          {/* Generated Markdown Preview */}
          {previewMd && (
            <div className="space-y-2 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 flex items-center space-x-1">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>생성된 마크다운 (.md) 미리보기</span>
                </span>
                <span className="text-[11px] text-slate-500">
                  총 {previewMd.split('\n').length}줄 구성
                </span>
              </div>

              <div className="bg-slate-900 text-slate-200 p-3 rounded-lg font-mono text-[11px] max-h-48 overflow-y-auto leading-relaxed border border-slate-700">
                <pre className="whitespace-pre-wrap">{previewMd}</pre>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 bg-slate-100 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded font-medium text-xs transition-colors"
          >
            취소
          </button>

          <button
            type="button"
            disabled={!previewMd}
            onClick={handleApply}
            className="flex items-center space-x-1 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-bold text-xs shadow-xs transition-all disabled:opacity-40 active:scale-95"
          >
            <span>마인드맵 캔버스에 적용</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
