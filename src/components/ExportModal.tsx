import React, { useState, useMemo } from 'react';
import {
  MindmapNode,
  exportMindmapToMarkdown,
  countNodes,
} from '../utils/mindmapParser.ts';
import { LayoutMode } from '../utils/mindmapLayout.ts';
import {
  exportMindmapToJson,
  exportMindmapToFlowJson,
  buildExcelMindmapData,
  exportMindmapToExcelTsv,
  exportMindmapToExcelWorkbook,
  getCleanRootTitle,
  exportMindmapToDrawioXml,
  generateMindmapSvgString,
  renderMindmapCanvasToPngDataUrl,
  ExportFormatType,
  ExcelTextRun,
} from '../utils/mindmapExporters.ts';
import {
  X,
  FileText,
  FileSpreadsheet,
  Download,
  Copy,
  Check,
  Image as ImageIcon,
  Printer,
  FileCode,
  Braces,
  Workflow,
  Eye,
  CalendarRange,
  FolderOpen,
  AlertCircle,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import {
  saveTextFile,
  saveBinaryFile,
  saveDataUrlOrSrcFile,
  revealSavedFile,
  SaveFileResult,
} from '../utils/fileSave.ts';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  root: MindmapNode;
  documentTitle: string;
  layoutMode?: LayoutMode;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  root,
  documentTitle,
  layoutMode = 'balanced',
}) => {
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const [downloadedType, setDownloadedType] = useState<string | null>(null);
  const [savingType, setSavingType] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
    savedPath?: string;
  } | null>(null);
  const [previewFormat, setPreviewFormat] = useState<ExportFormatType>('json');

  const stats = useMemo(() => countNodes(root), [root]);

  const markdownContent = useMemo(
    () => (isOpen ? exportMindmapToMarkdown(root) : ''),
    [isOpen, root]
  );

  const jsonContent = useMemo(
    () =>
      isOpen
        ? exportMindmapToJson(root, { documentTitle, layoutMode })
        : '',
    [isOpen, root, documentTitle, layoutMode]
  );

  const flowJsonContent = useMemo(
    () =>
      isOpen
        ? exportMindmapToFlowJson(root, { documentTitle })
        : '',
    [isOpen, root, documentTitle]
  );

  const excelTableData = useMemo(
    () =>
      isOpen
        ? buildExcelMindmapData(root, { documentTitle })
        : null,
    [isOpen, root, documentTitle]
  );

  const EXCEL_PREVIEW_LIMIT = 80;

  // Precompute HTML rowSpan map for the matrix preview (capped at EXCEL_PREVIEW_LIMIT)
  const excelMatrixPreviewSpans = useMemo(() => {
    if (!excelTableData) return [] as number[][];
    const slice = excelTableData.pathRows.slice(0, EXCEL_PREVIEW_LIMIT);
    const colCount = excelTableData.maxDepth + 1;
    const spans: number[][] = Array.from({ length: slice.length }, () =>
      Array(colCount).fill(1)
    );
    for (let lv = 0; lv < colCount; lv++) {
      let i = 0;
      while (i < slice.length) {
        const cell = slice[i].levels[lv];
        if (!cell) {
          spans[i][lv] = 1;
          i++;
          continue;
        }
        let j = i + 1;
        while (j < slice.length && slice[j].levels[lv]?.nodeId === cell.nodeId) {
          j++;
        }
        spans[i][lv] = j - i;
        for (let k = i + 1; k < j; k++) {
          spans[k][lv] = 0;
        }
        i = j;
      }
    }
    return spans;
  }, [excelTableData]);

  const drawioContent = useMemo(
    () =>
      isOpen
        ? exportMindmapToDrawioXml(root, { documentTitle, layoutMode })
        : '',
    [isOpen, root, documentTitle, layoutMode]
  );

  const svgContent = useMemo(
    () => (isOpen ? generateMindmapSvgString(root, layoutMode) : ''),
    [isOpen, root, layoutMode]
  );

  const svgPreviewDataUrl = useMemo(() => {
    if (!isOpen || !svgContent) return '';
    return `data:image/svg+xml;utf8,${encodeURIComponent(svgContent)}`;
  }, [isOpen, svgContent]);

  if (!isOpen) return null;

  // Safe filename
  const baseFilename = (documentTitle || 'YPmind_마인드맵')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();

  const rootTitleClean = getCleanRootTitle(root, documentTitle)
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  const flowFilename = `default_flow_${rootTitleClean || '마인드맵'}.json`;

  const finishSaveResult = (result: SaveFileResult, tag: string, fallbackName: string) => {
    setSavingType(null);
    if (result.canceled) {
      return;
    }
    if (result.ok) {
      setDownloadedType(tag);
      setSaveFeedback({
        kind: 'success',
        message: `저장 완료: ${result.fileName || fallbackName}`,
        savedPath: result.savedPath,
      });
      setTimeout(() => {
        setDownloadedType((prev) => (prev === tag ? null : prev));
      }, 2500);
    } else {
      setSaveFeedback({
        kind: 'error',
        message: result.error || '파일 저장에 실패했습니다.',
      });
    }
  };

  const triggerCopy = async (content: string, tag: string) => {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      // Fallback for environments where clipboard API is restricted
      const textarea = document.createElement('textarea');
      textarea.value = content;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedType(tag);
    setTimeout(() => setCopiedType(null), 2000);
  };

  // 1. Export Markdown (.md)
  const handleDownloadMarkdown = async () => {
    if (savingType) return;
    const filename = `${baseFilename}.md`;
    setSavingType('md');
    setSaveFeedback(null);
    const res = await saveTextFile({
      content: markdownContent,
      filename,
      mimeType: 'text/markdown;charset=utf-8',
      title: '마크다운(.md) 파일 저장',
      filters: [{ name: 'Markdown 문서 (*.md)', extensions: ['md', 'markdown'] }],
    });
    finishSaveResult(res, 'md', filename);
  };

  // 2. Export Structured JSON (.json)
  const handleDownloadJson = async () => {
    if (savingType) return;
    const filename = `${baseFilename}.json`;
    setSavingType('json');
    setSaveFeedback(null);
    const res = await saveTextFile({
      content: jsonContent,
      filename,
      mimeType: 'application/json;charset=utf-8',
      title: '구조화된 JSON(.json) 파일 저장',
      filters: [{ name: 'JSON 파일 (*.json)', extensions: ['json'] }],
    });
    finishSaveResult(res, 'json', filename);
  };

  // 2-1. Export Flow JSON (.json)
  const handleDownloadFlowJson = async () => {
    if (savingType) return;
    setSavingType('flow');
    setSaveFeedback(null);
    const res = await saveTextFile({
      content: flowJsonContent,
      filename: flowFilename,
      mimeType: 'application/json;charset=utf-8',
      title: 'Flow용 JSON(.json) 파일 저장',
      filters: [{ name: 'JSON 파일 (*.json)', extensions: ['json'] }],
    });
    finishSaveResult(res, 'flow', flowFilename);
  };

  // 2-2. Export Excel Workbook (.xlsx)
  const handleDownloadExcel = async () => {
    if (savingType) return;
    const filename = `${baseFilename}.xlsx`;
    setSavingType('excel');
    setSaveFeedback(null);
    try {
      const bytes = exportMindmapToExcelWorkbook(root, { documentTitle });
      const res = await saveBinaryFile({
        bytes,
        filename,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        title: '엑셀(.xlsx) 파일 저장',
        filters: [{ name: 'Excel 통합 문서 (*.xlsx)', extensions: ['xlsx'] }],
      });
      finishSaveResult(res, 'excel', filename);
    } catch (err: any) {
      finishSaveResult(
        {
          ok: false,
          canceled: false,
          error: err?.message || '엑셀 파일 생성 중 오류가 발생했습니다.',
        },
        'excel',
        filename
      );
    }
  };

  const handleCopyExcelTsv = async () => {
    const tsv = exportMindmapToExcelTsv(root, {
      documentTitle,
    });
    await triggerCopy(tsv, 'excel');
  };

  const renderExcelRichRuns = (runs: ExcelTextRun[], defaultBold: boolean = false) =>
    runs.map((run, idx) => {
      const isBold = run.bold || defaultBold;
      const cls = [
        isBold ? 'font-bold' : 'font-normal',
        run.strike ? 'line-through opacity-70' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return (
        <span key={idx} className={cls}>
          {run.text}
        </span>
      );
    });

  // 3. Export Draw.io Diagram (.drawio)
  const handleDownloadDrawio = async () => {
    if (savingType) return;
    const filename = `${baseFilename}.drawio`;
    setSavingType('drawio');
    setSaveFeedback(null);
    const res = await saveTextFile({
      content: drawioContent,
      filename,
      mimeType: 'application/vnd.jgraph.mxfile;charset=utf-8',
      title: 'Draw.io(.drawio) 파일 저장',
      filters: [{ name: 'Draw.io 다이어그램 (*.drawio)', extensions: ['drawio', 'xml'] }],
    });
    finishSaveResult(res, 'drawio', filename);
  };

  // 4. Export Canvas PNG Image (.png)
  const handleDownloadPng = async () => {
    if (savingType) return;
    const filename = `${baseFilename}.png`;
    setSavingType('png');
    setSaveFeedback(null);
    try {
      const dataUrl = renderMindmapCanvasToPngDataUrl(root, {
        layoutMode,
        documentTitle,
        scale: 2,
      });
      if (!dataUrl) {
        finishSaveResult(
          { ok: false, canceled: false, error: '캔버스 PNG 이미지를 생성하지 못했습니다.' },
          'png',
          filename
        );
        return;
      }
      const res = await saveDataUrlOrSrcFile({
        src: dataUrl,
        filename,
        title: 'PNG 이미지(.png) 저장',
        filters: [{ name: 'PNG 이미지 (*.png)', extensions: ['png'] }],
      });
      finishSaveResult(res, 'png', filename);
    } catch (err: any) {
      finishSaveResult(
        {
          ok: false,
          canceled: false,
          error: err?.message || 'PNG 이미지 저장 중 오류가 발생했습니다.',
        },
        'png',
        filename
      );
    }
  };

  // 5. Export Standalone Vector SVG (.svg)
  const handleDownloadSvg = async () => {
    if (savingType) return;
    const filename = `${baseFilename}.svg`;
    setSavingType('svg');
    setSaveFeedback(null);
    const res = await saveTextFile({
      content: svgContent,
      filename,
      mimeType: 'image/svg+xml;charset=utf-8',
      title: '벡터 SVG(.svg) 파일 저장',
      filters: [{ name: 'SVG 벡터 이미지 (*.svg)', extensions: ['svg'] }],
    });
    finishSaveResult(res, 'svg', filename);
  };

  // 6. Copy Plain Text Outline
  const handleCopyOutline = async () => {
    function toOutline(node: MindmapNode, indent: number): string {
      let result =
        '  '.repeat(indent) +
        (indent === 0 ? `[${node.text}]` : `• ${node.text}`);
      if (node.note) result += ` (${node.note})`;
      result += '\n';
      for (const child of node.children) {
        result += toOutline(child, indent + 1);
      }
      return result;
    }
    const outline = toOutline(root, 0);
    await triggerCopy(outline, 'outline');
  };

  // 7. Print the final created Mindmap
  const handlePrint = async () => {
    if (window.ypmindDesktop?.printMindmap) {
      await window.ypmindDesktop.printMindmap();
    } else {
      window.print();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="마인드맵 내보내기 및 공유"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 select-none"
    >
      <div className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-2xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200 text-xs max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-900 text-white shrink-0">
          <div className="flex items-center space-x-2.5">
            <Download className="w-4 h-4 text-emerald-400" />
            <div>
              <h3 className="font-bold text-sm">마인드맵 내보내기 & 다중 포맷 변환</h3>
              <p className="text-[11px] text-slate-400">
                현재 문서: {documentTitle} (총 {stats.total}개 노드 · 최대 {stats.maxDepth}단계)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="내보내기 창 닫기"
            className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {saveFeedback && (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border text-xs ${
                saveFeedback.kind === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              <div className="flex items-center space-x-2 min-w-0">
                {saveFeedback.kind === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                )}
                <span className="truncate font-medium" title={saveFeedback.savedPath || saveFeedback.message}>
                  {saveFeedback.message}
                </span>
              </div>
              {saveFeedback.kind === 'success' && saveFeedback.savedPath && (
                <button
                  type="button"
                  onClick={() => void revealSavedFile(saveFeedback.savedPath!)}
                  className="shrink-0 px-2.5 py-1 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-800 rounded font-semibold text-[11px] flex items-center space-x-1 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>폴더 열기</span>
                </button>
              )}
            </div>
          )}

          {/* Primary 4 Export Format Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* 1. Markdown (.md) */}
            <div
              onClick={() => setPreviewFormat('markdown')}
              className={`flex flex-col justify-between p-3.5 rounded-xl border transition-all cursor-pointer ${
                previewFormat === 'markdown'
                  ? 'bg-blue-50/60 border-blue-500 ring-1 ring-blue-500'
                  : 'bg-slate-50 border-slate-200 hover:border-blue-400'
              }`}
            >
              <div className="flex items-start space-x-3 mb-3">
                <div className="p-2 bg-blue-100 text-blue-700 rounded-lg shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-xs">마크다운 파일 (.md)</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    Obsidian, Notion, GitHub 등과 호환되는 표준 계층형 마크다운 문서
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end space-x-1.5 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerCopy(markdownContent, 'md');
                  }}
                  aria-label="마크다운 복사"
                  className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-medium flex items-center space-x-1 transition-colors"
                >
                  {copiedType === 'md' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedType === 'md' ? '복사됨' : '복사'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingType !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadMarkdown();
                  }}
                  aria-label="마크다운 파일(.md) 저장"
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded font-semibold flex items-center space-x-1 shadow-xs transition-colors"
                >
                  {savingType === 'md' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : downloadedType === 'md' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{savingType === 'md' ? '저장 중...' : downloadedType === 'md' ? '저장됨 (.md)' : '.md 저장'}</span>
                </button>
              </div>
            </div>

            {/* 2. Structured JSON (.json) */}
            <div
              onClick={() => setPreviewFormat('json')}
              className={`flex flex-col justify-between p-3.5 rounded-xl border transition-all cursor-pointer ${
                previewFormat === 'json'
                  ? 'bg-emerald-50/60 border-emerald-500 ring-1 ring-emerald-500'
                  : 'bg-slate-50 border-slate-200 hover:border-emerald-400'
              }`}
            >
              <div className="flex items-start space-x-3 mb-3">
                <div className="p-2 bg-emerald-100 text-emerald-700 rounded-lg shrink-0">
                  <Braces className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-xs">구조화된 JSON 파일 (.json)</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    노드 트리 계층, 메타데이터, 2D 배치 좌표를 포함한 표준 JSON 데이터
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end space-x-1.5 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerCopy(jsonContent, 'json');
                  }}
                  aria-label="JSON 복사"
                  className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-medium flex items-center space-x-1 transition-colors"
                >
                  {copiedType === 'json' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedType === 'json' ? '복사됨' : 'JSON 복사'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingType !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadJson();
                  }}
                  aria-label="구조화된 JSON 파일(.json) 저장"
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded font-semibold flex items-center space-x-1 shadow-xs transition-colors"
                >
                  {savingType === 'json' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : downloadedType === 'json' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{savingType === 'json' ? '저장 중...' : downloadedType === 'json' ? '저장됨 (.json)' : '.json 저장'}</span>
                </button>
              </div>
            </div>

            {/* 2-1. Flow JSON (.json) */}
            <div
              onClick={() => setPreviewFormat('flow')}
              className={`flex flex-col justify-between p-3.5 rounded-xl border transition-all cursor-pointer ${
                previewFormat === 'flow'
                  ? 'bg-indigo-50/60 border-indigo-500 ring-1 ring-indigo-500'
                  : 'bg-slate-50 border-slate-200 hover:border-indigo-400'
              }`}
            >
              <div className="flex items-start space-x-3 mb-3">
                <div className="p-2 bg-indigo-100 text-indigo-700 rounded-lg shrink-0">
                  <CalendarRange className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h4 className="font-bold text-slate-800 text-xs">Flow용 JSON파일 (.json)</h4>
                  <p
                    className="text-[11px] text-slate-500 leading-snug mt-0.5"
                    title={flowFilename}
                  >
                    시작날짜·Working Day가 설정된 최하위 노드를 [상위노드타이틀] 접두사와 함께 Weekly Flow(flow.html) 형식으로 내보내기
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end space-x-1.5 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerCopy(flowJsonContent, 'flow');
                  }}
                  aria-label="Flow JSON 복사"
                  className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-medium flex items-center space-x-1 transition-colors"
                >
                  {copiedType === 'flow' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedType === 'flow' ? '복사됨' : 'Flow JSON 복사'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingType !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadFlowJson();
                  }}
                  aria-label="Flow용 JSON파일(.json) 저장"
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded font-semibold flex items-center space-x-1 shadow-xs transition-colors"
                >
                  {savingType === 'flow' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : downloadedType === 'flow' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{savingType === 'flow' ? '저장 중...' : downloadedType === 'flow' ? '저장됨 (.json)' : 'Flow용 .json 저장'}</span>
                </button>
              </div>
            </div>

            {/* 2-2. Excel Workbook (.xlsx) */}
            <div
              onClick={() => setPreviewFormat('excel')}
              className={`flex flex-col justify-between p-3.5 rounded-xl border transition-all cursor-pointer ${
                previewFormat === 'excel'
                  ? 'bg-teal-50/60 border-teal-600 ring-1 ring-teal-600'
                  : 'bg-slate-50 border-slate-200 hover:border-teal-400'
              }`}
            >
              <div className="flex items-start space-x-3 mb-3">
                <div className="p-2 bg-teal-100 text-teal-700 rounded-lg shrink-0">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h4 className="font-bold text-slate-800 text-xs">엑셀 파일 (.xlsx)</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    레벨별 전개표(상위 노드 자동 세로 병합)로 내보내며 각 Level 셀에 메모·Bold·반전 서식을 유지
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end space-x-1.5 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyExcelTsv();
                  }}
                  aria-label="엑셀 표 복사"
                  className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-medium flex items-center space-x-1 transition-colors"
                >
                  {copiedType === 'excel' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedType === 'excel' ? '복사됨' : '표 복사'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingType !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadExcel();
                  }}
                  aria-label="엑셀 파일(.xlsx) 저장"
                  className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white rounded font-semibold flex items-center space-x-1 shadow-xs transition-colors"
                >
                  {savingType === 'excel' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : downloadedType === 'excel' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{savingType === 'excel' ? '저장 중...' : downloadedType === 'excel' ? '저장됨 (.xlsx)' : '.xlsx 저장'}</span>
                </button>
              </div>
            </div>

            {/* 3. Draw.io Diagram (.drawio) */}
            <div
              onClick={() => setPreviewFormat('drawio')}
              className={`flex flex-col justify-between p-3.5 rounded-xl border transition-all cursor-pointer ${
                previewFormat === 'drawio'
                  ? 'bg-orange-50/60 border-orange-500 ring-1 ring-orange-500'
                  : 'bg-slate-50 border-slate-200 hover:border-orange-400'
              }`}
            >
              <div className="flex items-start space-x-3 mb-3">
                <div className="p-2 bg-orange-100 text-orange-700 rounded-lg shrink-0">
                  <Workflow className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-xs">Draw.io 다이어그램 (.drawio)</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    diagrams.net / Draw.io에서 바로 열어 편집 가능한 노드·커넥터 XML 파일
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end space-x-1.5 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerCopy(drawioContent, 'drawio');
                  }}
                  aria-label="Draw.io XML 복사"
                  className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-medium flex items-center space-x-1 transition-colors"
                >
                  {copiedType === 'drawio' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedType === 'drawio' ? '복사됨' : 'XML 복사'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingType !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadDrawio();
                  }}
                  aria-label="Draw.io 파일(.drawio) 저장"
                  className="px-3 py-1.5 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white rounded font-semibold flex items-center space-x-1 shadow-xs transition-colors"
                >
                  {savingType === 'drawio' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : downloadedType === 'drawio' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{savingType === 'drawio' ? '저장 중...' : downloadedType === 'drawio' ? '저장됨 (.drawio)' : '.drawio 저장'}</span>
                </button>
              </div>
            </div>

            {/* 4. Canvas PNG Image (.png) & Vector (.svg) */}
            <div
              onClick={() => setPreviewFormat('png')}
              className={`flex flex-col justify-between p-3.5 rounded-xl border transition-all cursor-pointer ${
                previewFormat === 'png'
                  ? 'bg-purple-50/60 border-purple-500 ring-1 ring-purple-500'
                  : 'bg-slate-50 border-slate-200 hover:border-purple-400'
              }`}
            >
              <div className="flex items-start space-x-3 mb-3">
                <div className="p-2 bg-purple-100 text-purple-700 rounded-lg shrink-0">
                  <ImageIcon className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-xs">캔버스 이미지 (PNG / SVG)</h4>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    현재 마인드맵 캔버스의 전체 노드·곡선 연결선을 고해상도 이미지로 렌더링
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end space-x-1.5 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  disabled={savingType !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadSvg();
                  }}
                  aria-label="벡터 SVG 파일 저장"
                  className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-60 text-slate-700 rounded font-medium transition-colors"
                >
                  {savingType === 'svg' ? '저장 중...' : downloadedType === 'svg' ? 'SVG 완료' : 'SVG 저장'}
                </button>
                <button
                  type="button"
                  disabled={savingType !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadPng();
                  }}
                  aria-label="캔버스 PNG 이미지(.png) 저장"
                  className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white rounded font-semibold flex items-center space-x-1 shadow-xs transition-colors"
                >
                  {savingType === 'png' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : downloadedType === 'png' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{savingType === 'png' ? '저장 중...' : downloadedType === 'png' ? '저장됨 (.png)' : '.png 이미지 저장'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Live Format Preview Section */}
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-900 text-slate-100">
            <div className="flex items-center justify-between px-3.5 py-2 bg-slate-800 border-b border-slate-700">
              <div className="flex items-center space-x-1.5">
                <Eye className="w-3.5 h-3.5 text-emerald-400" />
                <span className="font-semibold text-[11px] text-slate-200">
                  포맷 미리보기
                </span>
              </div>
              <div className="flex items-center space-x-1">
                <button
                  type="button"
                  onClick={() => setPreviewFormat('markdown')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    previewFormat === 'markdown'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Markdown
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFormat('json')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    previewFormat === 'json'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFormat('flow')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    previewFormat === 'flow'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Flow JSON
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFormat('excel')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    previewFormat === 'excel'
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFormat('drawio')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    previewFormat === 'drawio'
                      ? 'bg-orange-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Draw.io XML
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFormat('png')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    previewFormat === 'png'
                      ? 'bg-purple-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  캔버스 미리보기
                </button>
              </div>
            </div>

            {previewFormat === 'png' ? (
              <div className="p-3 bg-slate-100 flex flex-col items-center justify-center max-h-44 overflow-hidden">
                {svgPreviewDataUrl && (
                  <img
                    src={svgPreviewDataUrl}
                    alt="마인드맵 캔버스 이미지 미리보기"
                    className="max-h-36 w-auto object-contain rounded border border-slate-300 bg-white shadow-xs"
                  />
                )}
              </div>
            ) : previewFormat === 'excel' && excelTableData ? (
              <div className="bg-white text-slate-800 select-text">
                <div className="flex items-center justify-between px-3 py-1.5 bg-slate-100 border-b border-slate-200 text-[11px]">
                  <span className="font-semibold text-teal-800">
                    시트: 레벨별 전개표 ({excelTableData.pathRows.length}개 경로 · 상위 노드 자동 세로 병합)
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Level 0 ~ Level {excelTableData.maxDepth} · 셀 내 메모 &amp; Bold 반영
                  </span>
                </div>

                <div className="max-h-48 overflow-auto">
                  <table
                    aria-label="엑셀 레벨별 전개표 미리보기"
                    className="w-full border-collapse text-[11px]"
                  >
                    <thead className="sticky top-0 z-10">
                      <tr>
                        <th className="px-2 py-1.5 bg-slate-800 text-white font-semibold border border-slate-700 text-center whitespace-nowrap">
                          No.
                        </th>
                        {excelTableData.levelHeaders.map((header) => (
                          <th
                            key={header}
                            className="px-2.5 py-1.5 bg-[#1E3A5F] text-white font-semibold border border-slate-700 text-left whitespace-nowrap"
                          >
                            {header}
                          </th>
                        ))}
                        {excelTableData.hasAnySchedule && (
                          <>
                            <th className="px-2 py-1.5 bg-slate-800 text-white font-semibold border border-slate-700 text-center whitespace-nowrap">
                              시작일
                            </th>
                            <th className="px-2 py-1.5 bg-slate-800 text-white font-semibold border border-slate-700 text-center whitespace-nowrap">
                              종료일
                            </th>
                            <th className="px-2 py-1.5 bg-slate-800 text-white font-semibold border border-slate-700 text-center whitespace-nowrap">
                              WD
                            </th>
                          </>
                        )}
                        {(excelTableData.hasAnyCompleted || excelTableData.hasAnySchedule) && (
                          <th className="px-2 py-1.5 bg-slate-800 text-white font-semibold border border-slate-700 text-center whitespace-nowrap">
                            상태
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {excelTableData.pathRows
                        .slice(0, EXCEL_PREVIEW_LIMIT)
                        .map((row, rowIdx) => (
                          <tr key={row.leafId} className="bg-white">
                            <td className="px-2 py-1.5 border border-slate-200 text-center text-slate-500 whitespace-nowrap align-middle">
                              {row.rowNumber}
                            </td>
                            {row.levels.map((cell, lv) => {
                              const span = excelMatrixPreviewSpans[rowIdx]?.[lv] ?? 1;
                              if (span === 0) return null;
                              const colBg = cell?.inverted
                                ? 'bg-slate-950 text-white border-slate-700'
                                : lv === 0
                                ? 'bg-blue-100/70 text-blue-950 border-slate-200'
                                : lv === 1
                                ? 'bg-blue-50/70 text-slate-900 border-slate-200'
                                : lv === 2
                                ? 'bg-slate-50 text-slate-800 border-slate-200'
                                : 'bg-white text-slate-700 border-slate-200';
                              const defaultBoldForRoot =
                                lv === 0 && Boolean(cell && !cell.hasExplicitBold);
                              return (
                                <td
                                  key={lv}
                                  rowSpan={span > 1 ? span : undefined}
                                  className={`px-2.5 py-1.5 border align-middle min-w-[130px] max-w-[240px] whitespace-pre-wrap break-words leading-snug ${colBg}`}
                                >
                                  {cell ? (
                                    <div>
                                      <div>
                                        {renderExcelRichRuns(cell.textRuns, defaultBoldForRoot)}
                                      </div>
                                      {cell.noteRuns.length > 0 && (
                                        <div
                                          className={`mt-1 pt-1 border-t text-[10px] ${
                                            cell.inverted
                                              ? 'border-slate-700 text-slate-300'
                                              : 'border-slate-200/80 text-slate-500'
                                          }`}
                                        >
                                          {renderExcelRichRuns(cell.noteRuns, false)}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    ''
                                  )}
                                </td>
                              );
                            })}
                            {excelTableData.hasAnySchedule && (
                              <>
                                <td className="px-2 py-1.5 border border-slate-200 text-center text-slate-600 whitespace-nowrap align-middle">
                                  {row.startDate || ''}
                                </td>
                                <td className="px-2 py-1.5 border border-slate-200 text-center text-slate-600 whitespace-nowrap align-middle">
                                  {row.endDate || ''}
                                </td>
                                <td className="px-2 py-1.5 border border-slate-200 text-center text-slate-600 whitespace-nowrap align-middle">
                                  {row.workingDays ?? ''}
                                </td>
                              </>
                            )}
                            {(excelTableData.hasAnyCompleted || excelTableData.hasAnySchedule) && (
                              <td
                                className={`px-2 py-1.5 border border-slate-200 text-center whitespace-nowrap align-middle ${
                                  row.completed ? 'bg-green-100 text-green-800 font-bold' : ''
                                }`}
                              >
                                {row.completed ? '완료' : ''}
                              </td>
                            )}
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                {excelTableData.pathRows.length > EXCEL_PREVIEW_LIMIT && (
                  <div className="px-3 py-1 bg-slate-50 border-t border-slate-200 text-[10px] text-slate-500 text-center">
                    미리보기는 상위 {EXCEL_PREVIEW_LIMIT}개 경로만 표시합니다. .xlsx 저장 시 전체{' '}
                    {excelTableData.pathRows.length}개 경로가 모두 포함됩니다.
                  </div>
                )}
              </div>
            ) : (
              <pre
                aria-label="내보내기 데이터 미리보기"
                className="p-3 text-[11px] font-mono text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap select-text leading-relaxed"
              >
                {previewFormat === 'markdown' && markdownContent}
                {previewFormat === 'json' && jsonContent}
                {previewFormat === 'flow' && flowJsonContent}
                {previewFormat === 'drawio' && drawioContent}
              </pre>
            )}
          </div>

          {/* Secondary Quick Actions Row: Plain Outline Copy & Browser PDF Print */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="flex items-center space-x-2.5">
                <div className="p-1.5 bg-slate-200 text-slate-700 rounded-lg shrink-0">
                  <FileCode className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-xs">들여쓰기 텍스트 개요</h4>
                  <p className="text-[10px] text-slate-500">메신저·이메일용 불릿 요약</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyOutline}
                className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-semibold flex items-center space-x-1 transition-colors"
              >
                {copiedType === 'outline' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedType === 'outline' ? '복사됨' : '개요 복사'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="flex items-center space-x-2.5">
                <div className="p-1.5 bg-amber-100 text-amber-700 rounded-lg shrink-0">
                  <Printer className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-xs">인쇄 및 PDF 문서 보관</h4>
                  <p className="text-[10px] text-slate-500">A4 인쇄 또는 브라우저 PDF</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handlePrint}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded font-semibold flex items-center space-x-1 shadow-xs transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>인쇄</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-100 border-t border-slate-200 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-slate-500">
            팁: 각 포맷 카드를 클릭하면 하단 미리보기 창에서 출력 구조를 확인할 수 있습니다.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded font-medium transition-colors"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
