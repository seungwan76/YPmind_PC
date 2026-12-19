import React, { useState, useCallback } from 'react';
import {
  FileSpreadsheet,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Network,
  Layers,
  StickyNote,
  GitBranch,
  TableProperties,
} from 'lucide-react';
import {
  parseExcelWorkbookToMindmap,
  ParsedExcelMindmapResult,
} from '../utils/mindmapExporters.ts';
import { useFileDropZone } from '../utils/fileDrop.ts';

interface ExcelAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyExcel: (markdown: string, documentTitle?: string) => void;
}

export const ExcelAnalysisModal: React.FC<ExcelAnalysisModalProps> = ({
  isOpen,
  onClose,
  onApplyExcel,
}) => {
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [parseResult, setParseResult] = useState<ParsedExcelMindmapResult | null>(null);
  const [markdownText, setMarkdownText] = useState<string>('');
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runParse = useCallback(
    async (bytes: Uint8Array, fileName: string, sheetIndex?: number) => {
      setIsParsing(true);
      setErrorMsg(null);
      try {
        const result = await parseExcelWorkbookToMindmap(bytes, {
          fileName,
          sheetIndex,
        });
        setParseResult(result);
        setMarkdownText(result.markdown);
      } catch (err: any) {
        setParseResult(null);
        setMarkdownText('');
        setErrorMsg(err?.message || '엑셀(.xlsx) 파일 분석 중 오류가 발생했습니다.');
      } finally {
        setIsParsing(false);
      }
    },
    []
  );

  const readExcelFile = useCallback(
    (file: File) => {
      const lowerName = file.name.toLowerCase();
      const isXlsx =
        lowerName.endsWith('.xlsx') ||
        file.type ===
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

      if (!isXlsx) {
        setErrorMsg(
          '표준 Excel 통합 문서(.xlsx) 파일만 지원합니다. (.xls 파일은 Excel에서 .xlsx로 저장 후 불러와 주세요.)'
        );
        return;
      }

      const reader = new FileReader();
      reader.onload = async (event) => {
        const buf = event.target?.result as ArrayBuffer | null;
        if (!buf || buf.byteLength === 0) {
          setErrorMsg('선택한 엑셀 파일이 비어 있습니다.');
          return;
        }
        const bytes = new Uint8Array(buf);
        setSelectedFileName(file.name);
        setRawBytes(bytes);
        await runParse(bytes, file.name);
      };
      reader.onerror = () => {
        setErrorMsg('엑셀 파일을 읽는 중 오류가 발생했습니다.');
      };
      reader.readAsArrayBuffer(file);
    },
    [runParse]
  );

  const { isDragOver, dropZoneProps } = useFileDropZone(readExcelFile);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      readExcelFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  const handleSwitchSheet = async (sheetIdx: number) => {
    if (!rawBytes || !selectedFileName) return;
    await runParse(rawBytes, selectedFileName, sheetIdx);
  };

  const handleApplyToMindmap = () => {
    const targetMd = markdownText.trim();
    if (!targetMd) {
      setErrorMsg('분석할 .xlsx 파일을 먼저 선택해주세요.');
      return;
    }
    const docTitle =
      parseResult?.documentTitle ||
      selectedFileName.replace(/\.[^/.]+$/, '') ||
      '엑셀 마인드맵';
    onApplyExcel(targetMd, docTitle);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label=".xlsx 분석 및 마인드맵 생성"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 select-none"
    >
      <div
        {...dropZoneProps}
        className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-linear-to-r from-teal-950 via-slate-900 to-teal-900 text-white shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="p-1.5 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-400/30">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm">.xlsx 분석 및 마인드맵 생성</h3>
              <p className="text-[11px] text-slate-300">
                Level 형태로 작성된 Excel(.xlsx) 파일을 분석해 계층 구조·노드 메모·Bold·반전 서식을 복원합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label=".xlsx 분석 창 닫기"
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

          {/* 1. .xlsx File Upload Dropzone */}
          <div
            onClick={() => document.getElementById('xlsx-file-input')?.click()}
            className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-all ${
              isDragOver
                ? 'border-teal-600 bg-teal-50 ring-2 ring-teal-400/50 scale-[1.01]'
                : 'border-teal-300 hover:border-teal-500 bg-teal-50/30 hover:bg-teal-50/60'
            }`}
          >
            <input
              id="xlsx-file-input"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-label=".xlsx 파일 업로드"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-7 h-7 text-teal-600 mx-auto mb-1.5" />
            <p className="font-bold text-slate-800 text-xs">
              {isParsing
                ? '엑셀(.xlsx) 계층 구조를 분석 중입니다...'
                : selectedFileName
                ? `선택된 파일: ${selectedFileName}`
                : '.xlsx 파일을 이곳에 드래그하여 놓거나 클릭하여 열기'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              YPmind에서 내보낸 레벨별 전개표(.xlsx) 및 Level 0~N / 대·중·소분류 구조의 엑셀 파일을 지원합니다.
            </p>
            <div className="mt-2.5 flex items-center justify-center">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  document.getElementById('xlsx-file-input')?.click();
                }}
                className="px-3.5 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded font-semibold text-[11px] shadow-2xs transition-colors"
              >
                내 PC에서 .xlsx 파일 선택
              </button>
            </div>
          </div>

          {/* 2. Real-time Excel Structure & Memo Analysis Dashboard */}
          {parseResult && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-1.5">
                  <CheckCircle2 className="w-4 h-4 text-teal-600" />
                  <span className="font-bold text-slate-800 text-xs">
                    .xlsx 계층 구조 및 메모 분석 결과
                  </span>
                </div>
                {parseResult.sheetNames.length > 1 ? (
                  <div className="flex items-center space-x-1">
                    <span className="text-[10px] text-slate-500 font-medium">시트 선택:</span>
                    {parseResult.sheetNames.map((name, idx) => (
                      <button
                        key={name + idx}
                        type="button"
                        onClick={() => handleSwitchSheet(idx)}
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                          idx === parseResult.activeSheetIndex
                            ? 'bg-teal-600 text-white'
                            : 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="px-2 py-0.5 bg-teal-100 text-teal-900 border border-teal-300/60 rounded-full text-[10px] font-semibold">
                    시트: {parseResult.activeSheetName} ({parseResult.rowCount}행)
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
                  <StickyNote className="w-4 h-4 text-amber-600 shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-500">복원된 노드 메모</div>
                    <div className="font-bold text-slate-900 text-sm">
                      {parseResult.memoCount}개
                    </div>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center space-x-2">
                  <GitBranch className="w-4 h-4 text-teal-600 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500">루트 대주제</div>
                    <div
                      className="font-bold text-slate-900 text-xs truncate max-w-[95px]"
                      title={parseResult.documentTitle}
                    >
                      {parseResult.documentTitle}
                    </div>
                  </div>
                </div>
              </div>

              {/* Detected Level Columns */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <TableProperties className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="text-[10px] font-semibold text-slate-500">감지된 Level 열:</span>
                {parseResult.detectedLevelHeaders.map((header, idx) => (
                  <span
                    key={`${header}-${idx}`}
                    className="px-2 py-0.5 bg-teal-50 text-teal-800 border border-teal-200 rounded text-[10px] font-semibold"
                  >
                    {header}
                  </span>
                ))}
              </div>

              {parseResult.root.children.length > 0 && (
                <div className="pt-1">
                  <div className="text-[10px] font-semibold text-slate-500 mb-1">
                    감지된 주요 대분류 브랜치 ({parseResult.root.children.length}개):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {parseResult.root.children.slice(0, 12).map((branch) => (
                      <span
                        key={branch.id}
                        className="px-2 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-medium text-slate-700"
                      >
                        {branch.text.replace(/\*\*/g, '').replace(/~~/g, '')} ({branch.children.length})
                      </span>
                    ))}
                    {parseResult.root.children.length > 12 && (
                      <span className="px-2 py-0.5 text-[10px] text-slate-500">
                        외 {parseResult.root.children.length - 12}개
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. Editable Markdown Conversion Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="xlsx-markdown-preview-textarea"
                className="font-semibold text-slate-700 text-xs"
              >
                마크다운 변환 결과 확인 및 직접 편집
              </label>
              <span className="text-[11px] text-slate-400">
                {markdownText ? `${markdownText.split('\n').length}줄` : '0줄'}
              </span>
            </div>
            <textarea
              id="xlsx-markdown-preview-textarea"
              value={markdownText}
              onChange={(e) => setMarkdownText(e.target.value)}
              placeholder=".xlsx 파일을 선택하면 Level 계층·메모·Bold 서식이 반영된 마크다운 구조가 표시됩니다."
              className="w-full h-36 bg-slate-900 text-slate-100 p-3 rounded-lg font-mono text-[11px] leading-relaxed border border-slate-700 focus:outline-hidden focus:border-teal-500 resize-none select-text"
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
            disabled={!markdownText.trim() || isParsing}
            className="flex items-center space-x-1.5 px-4 py-1.5 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded font-bold text-xs shadow-xs transition-all active:scale-95"
          >
            <span>마인드맵 생성 및 적용</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
