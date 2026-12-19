import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  MindmapNode,
  markdownToBoldHtml,
  serializeDomNodeToMarkdown,
  registerNodeImage,
  resolveNodeImageSrc,
  getNodeScheduleInfo,
  isStrikethroughText,
  toggleMarkdownStrikethroughInRange,
} from '../utils/mindmapParser.ts';
import { saveDataUrlOrSrcFile } from '../utils/fileSave.ts';
import {
  X,
  GripHorizontal,
  Pin,
  Bold,
  ImagePlus,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Calendar,
  Clock,
} from 'lucide-react';

export function clampStickyNotePosition(
  x: number,
  y: number,
  viewportW: number,
  viewportH: number,
  noteW: number = 360,
  noteH: number = 480
): { x: number; y: number } {
  const margin = 16;
  const maxX = Math.max(margin, viewportW - noteW - margin);
  const maxY = Math.max(margin, viewportH - noteH - margin);
  return {
    x: Math.min(Math.max(margin, Math.round(x)), maxX),
    y: Math.min(Math.max(margin, Math.round(y)), maxY),
  };
}

export function clampModalDimensions(
  width: number,
  height: number,
  minWidth: number = 280,
  minHeight: number = 200,
  maxWidth: number = 1600,
  maxHeight: number = 1200
): { width: number; height: number } {
  const safeMaxW = Math.max(minWidth, maxWidth);
  const safeMaxH = Math.max(minHeight, maxHeight);
  return {
    width: Math.min(safeMaxW, Math.max(minWidth, Math.round(width))),
    height: Math.min(safeMaxH, Math.max(minHeight, Math.round(height))),
  };
}

/**
 * Calculates default modal dimensions so that the image preview window opens
 * tightly fitted to the attached image's natural aspect ratio and dimensions,
 * without excessive letterboxing, while staying within safe viewport margins.
 */
export function calculateFittedImageModal(
  imgW: number,
  imgH: number,
  viewportW: number = typeof window !== 'undefined' ? window.innerWidth : 1440,
  viewportH: number = typeof window !== 'undefined' ? window.innerHeight : 900
): { width: number; height: number; x: number; y: number } {
  const safeImgW = Math.max(1, imgW || 800);
  const safeImgH = Math.max(1, imgH || 600);

  // Chrome dimensions: Header bar (~44px) + content container margins/padding (~20px)
  const headerH = 44;
  const chromeW = 20;
  const chromeH = headerH + 20;

  // Maximum allowed boundaries in viewport (leave margin on screen)
  const maxModalW = Math.max(380, Math.min(Math.round(viewportW * 0.90), viewportW - 32));
  const maxModalH = Math.max(280, Math.min(Math.round(viewportH * 0.88), viewportH - 48));

  const maxContentW = Math.max(180, maxModalW - chromeW);
  const maxContentH = Math.max(140, maxModalH - chromeH);

  // Scale down so both width and height fit inside the max available area.
  // If the image is smaller than max content area, scale is 1 (natural size).
  const scale = Math.min(1, maxContentW / safeImgW, maxContentH / safeImgH);
  const targetContentW = Math.round(safeImgW * scale);
  const targetContentH = Math.round(safeImgH * scale);

  // Minimum modal width & height so title and zoom buttons fit comfortably
  const minModalW = 380;
  const minModalH = 280;

  const modalW = Math.min(
    maxModalW,
    Math.max(minModalW, targetContentW + chromeW)
  );
  const modalH = Math.min(
    maxModalH,
    Math.max(minModalH, targetContentH + chromeH)
  );

  const x = Math.max(16, Math.round((viewportW - modalW) / 2));
  const y = Math.max(16, Math.round((viewportH - modalH) / 2));

  return { width: modalW, height: modalH, x, y };
}

/**
 * Read an image File and compress/resize it into a clean Data URL.
 */
async function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Failed to read image file'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 1440;
        let targetW = img.naturalWidth || img.width;
        let targetH = img.naturalHeight || img.height;
        if (targetW > maxDim || targetH > maxDim) {
          const ratio = Math.min(maxDim / targetW, maxDim / targetH);
          targetW = Math.round(targetW * ratio);
          targetH = Math.round(targetH * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, targetW);
        canvas.height = Math.max(1, targetH);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outputMime =
          file.type === 'image/png' && file.size < 600 * 1024
            ? 'image/png'
            : 'image/jpeg';
        resolve(canvas.toDataURL(outputMime, 0.86));
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.onerror = () => reject(reader.error || new Error('File read error'));
    reader.readAsDataURL(file);
  });
}

interface NodeInspectorProps {
  isOpen?: boolean;
  node: MindmapNode | null;
  initialPosition?: { x: number; y: number };
  onClose: () => void;
  onUpdateNode: (
    id: string,
    text: string,
    note?: string,
    images?: string[],
    schedule?: { startDate?: string; workingDays?: number }
  ) => void;
  onUpdateColor?: (id: string, color: string) => void;
  onAddChild?: (parentId: string, text?: string) => void;
  onAddSibling?: (targetId: string) => void;
  onDeleteNode?: (id: string) => void;
  onPromoteNode?: (id: string) => void;
  onDemoteNode?: (id: string) => void;
  onMoveUp?: (id: string) => void;
  onMoveDown?: (id: string) => void;
}

export const NodeInspector: React.FC<NodeInspectorProps> = ({
  isOpen = true,
  node,
  initialPosition,
  onClose,
  onUpdateNode,
}) => {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [startDate, setStartDate] = useState('');
  const [workingDays, setWorkingDays] = useState('');
  const [previewImageIndex, setPreviewImageIndex] = useState<number | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(1);

  // Draggable Sticky Note position
  const [position, setPosition] = useState<{ x: number; y: number }>({
    x: 420,
    y: 120,
  });
  const [isDragging, setIsDragging] = useState(false);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const modalRef = useRef<HTMLDivElement | null>(null);

  // Draggable Image Preview Modal position
  const [previewPosition, setPreviewPosition] = useState<{ x: number; y: number }>({
    x: 790,
    y: 120,
  });
  const [isPreviewDragging, setIsPreviewDragging] = useState(false);
  const previewDragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const previewModalRef = useRef<HTMLDivElement | null>(null);

  // Resizable Image Preview Modal size & state
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number }>({
    width: 600,
    height: 480,
  });
  const [isPreviewResizing, setIsPreviewResizing] = useState(false);
  const previewResizeStartRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  }>({ startX: 0, startY: 0, startW: 600, startH: 480 });

  const titleEditorRef = useRef<HTMLDivElement | null>(null);
  const noteEditorRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Populate rich contentEditable editors when opened or when switching nodes
  useEffect(() => {
    if (node && isOpen) {
      if (titleEditorRef.current) {
        titleEditorRef.current.innerHTML = markdownToBoldHtml(node.text);
      }
      if (noteEditorRef.current) {
        noteEditorRef.current.innerHTML = markdownToBoldHtml(node.note || '');
      }
    }
  }, [node?.id, isOpen]);

  useEffect(() => {
    if (node && isOpen) {
      setText(node.text);
      setNote(node.note || '');
      setImages(node.images ? [...node.images] : []);
      const sched = getNodeScheduleInfo(node);
      setStartDate(sched.startDate || '');
      setWorkingDays(sched.workingDays !== undefined ? String(sched.workingDays) : '');
      setPreviewImageIndex(null);
      setPreviewZoom(1);
      if (
        titleEditorRef.current &&
        document.activeElement !== titleEditorRef.current
      ) {
        titleEditorRef.current.innerHTML = markdownToBoldHtml(node.text);
      }
      if (
        noteEditorRef.current &&
        document.activeElement !== noteEditorRef.current
      ) {
        noteEditorRef.current.innerHTML = markdownToBoldHtml(node.note || '');
      }
    }
  }, [
    node?.id,
    node?.text,
    node?.note,
    node?.startDate,
    node?.endDate,
    node?.workingDays,
    node?.children?.length,
    isOpen,
  ]);

  // Initialize position when opened
  useEffect(() => {
    if (!isOpen || !node) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const rawX = initialPosition ? initialPosition.x + 14 : Math.round((vw - 360) / 2);
    const rawY = initialPosition ? initialPosition.y - 24 : Math.round((vh - 380) / 2);
    setPosition(clampStickyNotePosition(rawX, rawY, vw, vh, 360, 380));
  }, [isOpen, node?.id, initialPosition]);

  // Global mouse move / up listeners while dragging the Sticky Note
  useEffect(() => {
    if (!isDragging) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const noteW = modalRef.current?.offsetWidth || 360;
      const noteH = modalRef.current?.offsetHeight || 380;
      const nextX = e.clientX - dragOffsetRef.current.dx;
      const nextY = e.clientY - dragOffsetRef.current.dy;
      setPosition(clampStickyNotePosition(nextX, nextY, vw, vh, noteW, noteH));
    };

    const handleWindowMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [isDragging]);

  // Global mouse move / up listeners while dragging the Image Preview Popup Modal
  useEffect(() => {
    if (!isPreviewDragging) return;

    const handlePreviewMouseMove = (e: MouseEvent) => {
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const modalW = previewModalRef.current?.offsetWidth || previewSize.width;
      const modalH = previewModalRef.current?.offsetHeight || previewSize.height;
      const nextX = e.clientX - previewDragOffsetRef.current.dx;
      const nextY = e.clientY - previewDragOffsetRef.current.dy;
      setPreviewPosition(clampStickyNotePosition(nextX, nextY, vw, vh, modalW, modalH));
    };

    const handlePreviewMouseUp = () => {
      setIsPreviewDragging(false);
    };

    window.addEventListener('mousemove', handlePreviewMouseMove);
    window.addEventListener('mouseup', handlePreviewMouseUp);
    return () => {
      window.removeEventListener('mousemove', handlePreviewMouseMove);
      window.removeEventListener('mouseup', handlePreviewMouseUp);
    };
  }, [isPreviewDragging, previewSize.height, previewSize.width]);

  // Global listeners while resizing the Image Preview Popup Modal
  useEffect(() => {
    if (!isPreviewResizing) return;

    const handleResizeMove = (clientX: number, clientY: number) => {
      const dx = clientX - previewResizeStartRef.current.startX;
      const dy = clientY - previewResizeStartRef.current.startY;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
      const minW = 280;
      const minH = 200;
      const maxW = Math.max(minW, vw - previewPosition.x - 16);
      const maxH = Math.max(minH, vh - previewPosition.y - 16);

      const targetW = previewResizeStartRef.current.startW + dx;
      const targetH = previewResizeStartRef.current.startH + dy;

      const clamped = clampModalDimensions(targetW, targetH, minW, minH, maxW, maxH);
      setPreviewSize(clamped);
    };

    const onPointerMove = (e: PointerEvent) => handleResizeMove(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        if (e.cancelable) e.preventDefault();
        handleResizeMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const onMouseMove = (e: MouseEvent) => handleResizeMove(e.clientX, e.clientY);
    const onResizeEnd = () => setIsPreviewResizing(false);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onResizeEnd);
    window.addEventListener('pointercancel', onResizeEnd);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onResizeEnd);
    window.addEventListener('touchcancel', onResizeEnd);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onResizeEnd);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onResizeEnd);
      window.removeEventListener('pointercancel', onResizeEnd);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onResizeEnd);
      window.removeEventListener('touchcancel', onResizeEnd);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onResizeEnd);
    };
  }, [isPreviewResizing, previewPosition.x, previewPosition.y]);

  const readCurrentMarkdownValues = useCallback(() => {
    const currentTitle = titleEditorRef.current
      ? serializeDomNodeToMarkdown(titleEditorRef.current)
      : text;
    const currentNote = noteEditorRef.current
      ? serializeDomNodeToMarkdown(noteEditorRef.current)
      : note;
    return { currentTitle, currentNote };
  }, [note, text]);

  const applyChanges = useCallback(
    (
      nextImagesOverride?: string[],
      scheduleOverride?: { startDate?: string; workingDays?: string }
    ) => {
      if (!node) return;
      const { currentTitle, currentNote } = readCurrentMarkdownValues();
      const trimmedText = currentTitle.trim() || node.text;
      const trimmedNote = currentNote.trim();
      const existingNote = (node.note || '').trim();
      const targetImages = nextImagesOverride !== undefined ? nextImagesOverride : images;
      const existingImages = node.images || [];
      const imagesChanged =
        targetImages.length !== existingImages.length ||
        targetImages.some((img, i) => img !== existingImages[i]);

      const isLeaf = !node.children || node.children.length === 0;
      const nextStartStr = (
        scheduleOverride?.startDate !== undefined
          ? scheduleOverride.startDate
          : startDate
      ).trim();
      const nextDaysStr = (
        scheduleOverride?.workingDays !== undefined
          ? scheduleOverride.workingDays
          : workingDays
      ).trim();
      const parsedDays = nextDaysStr ? Number(nextDaysStr) : undefined;
      const normalizedStart =
        nextStartStr && /^\d{4}-\d{2}-\d{2}$/.test(nextStartStr)
          ? nextStartStr
          : undefined;
      const normalizedDays =
        parsedDays !== undefined && !Number.isNaN(parsedDays) && parsedDays > 0
          ? parsedDays
          : undefined;

      const scheduleChanged =
        isLeaf &&
        (normalizedStart !== (node.startDate || undefined) ||
          normalizedDays !==
            (typeof node.workingDays === 'number' && node.workingDays > 0
              ? node.workingDays
              : undefined));

      setText(currentTitle);
      setNote(currentNote);

      if (
        trimmedText !== node.text ||
        trimmedNote !== existingNote ||
        imagesChanged ||
        scheduleChanged
      ) {
        onUpdateNode(
          node.id,
          trimmedText,
          currentNote,
          targetImages,
          isLeaf
            ? { startDate: normalizedStart, workingDays: normalizedDays }
            : undefined
        );
      }
    },
    [images, node, onUpdateNode, readCurrentMarkdownValues, startDate, workingDays]
  );

  const handleAddImageFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!node) return;
      const files = Array.from(fileList).filter((f) =>
        f.type.startsWith('image/')
      );
      if (files.length === 0) return;

      const addedTokens: string[] = [];
      for (const file of files) {
        try {
          const dataUrl = await readImageFileAsDataUrl(file);
          const token = registerNodeImage(dataUrl);
          if (token) addedTokens.push(token);
        } catch (err) {
          console.error('Failed to process attached image:', err);
        }
      }

      if (addedTokens.length > 0) {
        const nextImages = [...images, ...addedTokens];
        setImages(nextImages);
        applyChanges(nextImages);
      }
    },
    [applyChanges, images, node]
  );

  const handleRemoveImage = useCallback(
    (idxToRemove: number) => {
      const nextImages = images.filter((_, idx) => idx !== idxToRemove);
      setImages(nextImages);
      if (previewImageIndex !== null) {
        if (nextImages.length === 0) {
          setPreviewImageIndex(null);
        } else if (previewImageIndex >= nextImages.length) {
          setPreviewImageIndex(nextImages.length - 1);
        }
      }
      applyChanges(nextImages);
    },
    [applyChanges, images, previewImageIndex]
  );

  const handleToggleBoldSelection = useCallback(() => {
    document.execCommand('bold', false);
    if (!node) return;
    const { currentTitle, currentNote } = readCurrentMarkdownValues();
    setText(currentTitle);
    setNote(currentNote);
    const trimmedText = currentTitle.trim() || node.text;
    const isLeaf = !node.children || node.children.length === 0;
    const parsedDays = workingDays.trim() ? Number(workingDays.trim()) : undefined;
    onUpdateNode(
      node.id,
      trimmedText,
      currentNote,
      images,
      isLeaf
        ? {
            startDate: startDate.trim() || undefined,
            workingDays:
              parsedDays !== undefined && !Number.isNaN(parsedDays) && parsedDays > 0
                ? parsedDays
                : undefined,
          }
        : undefined
    );
  }, [images, node, onUpdateNode, readCurrentMarkdownValues, startDate, workingDays]);

  const handleToggleStrikethroughSelection = useCallback(() => {
    if (!node) return;
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    const hasRangeSelection = Boolean(
      sel && !sel.isCollapsed && sel.toString().trim().length > 0
    );
    if (hasRangeSelection) {
      document.execCommand('strikeThrough', false);
    } else if (titleEditorRef.current) {
      const currentRaw =
        serializeDomNodeToMarkdown(titleEditorRef.current).trim() || node.text;
      const nextRaw = isStrikethroughText(currentRaw)
        ? currentRaw
            .replace(/~~/g, '')
            .replace(/<\/?(?:s|strike|del)\b[^>]*>/gi, '')
        : toggleMarkdownStrikethroughInRange(currentRaw, 0, currentRaw.length).text;
      titleEditorRef.current.innerHTML = markdownToBoldHtml(nextRaw);
    }
    const { currentTitle, currentNote } = readCurrentMarkdownValues();
    setText(currentTitle);
    setNote(currentNote);
    const trimmedText = currentTitle.trim() || node.text;
    const isLeaf = !node.children || node.children.length === 0;
    const parsedDays = workingDays.trim() ? Number(workingDays.trim()) : undefined;
    onUpdateNode(
      node.id,
      trimmedText,
      currentNote,
      images,
      isLeaf
        ? {
            startDate: startDate.trim() || undefined,
            workingDays:
              parsedDays !== undefined && !Number.isNaN(parsedDays) && parsedDays > 0
                ? parsedDays
                : undefined,
          }
        : undefined
    );
  }, [images, node, onUpdateNode, readCurrentMarkdownValues, startDate, workingDays]);

  const handleApplyAndClose = useCallback(() => {
    applyChanges();
    onClose();
  }, [applyChanges, onClose]);

  const activePreviewSrc =
    previewImageIndex !== null && images[previewImageIndex]
      ? resolveNodeImageSrc(images[previewImageIndex])
      : null;

  // Recalculate preview modal size to fit the attached image fully (꽉 찬 사이즈) whenever image is opened/changed
  useEffect(() => {
    if (!isOpen || !node || previewImageIndex === null || !activePreviewSrc) return;
    const img = new Image();
    img.onload = () => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
      const fitted = calculateFittedImageModal(
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        vw,
        vh
      );
      setPreviewSize({ width: fitted.width, height: fitted.height });
      setPreviewPosition({ x: fitted.x, y: fitted.y });
    };
    img.src = activePreviewSrc;
  }, [isOpen, node, previewImageIndex, activePreviewSrc]);

  if (!isOpen || !node) return null;

  const handleStartDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    // Ignore drag start if clicking a button inside header
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    dragOffsetRef.current = {
      dx: e.clientX - position.x,
      dy: e.clientY - position.y,
    };
    setIsDragging(true);
  };

  const handleStartPreviewDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    e.preventDefault();
    e.stopPropagation();
    previewDragOffsetRef.current = {
      dx: e.clientX - previewPosition.x,
      dy: e.clientY - previewPosition.y,
    };
    setIsPreviewDragging(true);
  };

  const isRoot = node.level === 0;
  const scheduleInfo = getNodeScheduleInfo(node);
  const isLeafNode = scheduleInfo.isLeaf;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="노드 속성 및 계층 편집"
      data-testid="node-inspector-backdrop"
      onClick={() => {
        if (previewImageIndex !== null) {
          setPreviewImageIndex(null);
          return;
        }
        handleApplyAndClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (previewImageIndex !== null) {
          setPreviewImageIndex(null);
          return;
        }
        handleApplyAndClose();
      }}
      className="fixed inset-0 z-50 bg-transparent select-none"
    >
      {/* Translucent Decorative Masking Tape on top of Sticky Note */}
      <div
        ref={modalRef}
        data-testid="node-inspector-modal"
        data-pos-x={position.x}
        data-pos-y={position.y}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        style={{
          left: `${position.x}px`,
          top: `${position.y}px`,
        }}
        className={`fixed w-[356px] h-[380px] max-w-[calc(100vw-24px)] max-h-[86vh] bg-[#fef9c3] border-2 border-amber-300/90 rounded-sm shadow-[0_18px_38px_-8px_rgba(15,23,42,0.32),0_6px_14px_-4px_rgba(15,23,42,0.16)] flex flex-col text-xs text-amber-950 transition-shadow ${
          isDragging ? 'shadow-2xl ring-2 ring-amber-400/70' : ''
        }`}
      >
        {/* Top Translucent Tape Strip */}
        <div className="pointer-events-none absolute -top-2.5 left-1/2 -translate-x-1/2 w-24 h-5 bg-amber-100/75 border border-amber-300/60 shadow-2xs -rotate-1 z-10" />

        {/* Sticky Note Draggable Top Adhesive Header Bar */}
        <div
          data-testid="sticky-note-drag-handle"
          onMouseDown={handleStartDrag}
          className={`flex items-center justify-between px-3.5 py-2.5 bg-[#fde047] border-b border-amber-300/90 shrink-0 ${
            isDragging ? 'cursor-grabbing' : 'cursor-move'
          }`}
          title="마우스로 드래그하여 스티키 노트 위치 이동"
        >
          <div className="flex items-center space-x-1.5">
            <Pin className="w-3.5 h-3.5 text-amber-800 -rotate-12 shrink-0" />
            <span className="font-extrabold text-xs text-amber-950 tracking-tight">
              노드 속성 및 계층 편집
            </span>
            <span className="px-1.5 py-0.2 bg-amber-900/10 text-amber-900 rounded text-[10px] font-bold">
              {isRoot ? 'Root' : `Lv.${node.level}`}
            </span>
          </div>

          <div className="flex items-center space-x-1">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleToggleBoldSelection();
              }}
              className="flex items-center space-x-0.5 px-1.5 py-0.5 bg-amber-900/10 hover:bg-amber-900/20 text-amber-950 rounded text-[10px] font-bold transition-colors"
              title="선택한 텍스트 굵게 변경 (Ctrl+B)"
            >
              <Bold className="w-3 h-3" />
              <span>Ctrl+B</span>
            </button>
            <span
              className="p-1 text-amber-800/70 hover:text-amber-950"
              title="드래그하여 이동"
            >
              <GripHorizontal className="w-4 h-4" />
            </span>
            <button
              type="button"
              onClick={handleApplyAndClose}
              aria-label="수정 적용 및 닫기"
              className="p-1 text-amber-900/70 hover:text-amber-950 hover:bg-amber-400/50 rounded transition-colors"
              title="적용 후 닫기 (바깥 클릭)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sticky Note Paper Body: 3:2 Vertical Split between Node Text & Note */}
        <div className="flex-1 flex flex-col gap-3 p-3.5 min-h-0 overflow-hidden bg-linear-to-b from-[#fef9c3] via-[#fefce8] to-[#fef08a]/60">
          {/* Node Title Input (Ratio 3) */}
          <div className="flex-[3] flex flex-col min-h-0">
            <div className="flex items-center justify-between gap-1.5 mb-1 shrink-0">
              <label
                htmlFor="node-inspector-title-input"
                className="block text-[11px] font-bold text-amber-900 shrink-0"
              >
                📌 노드 텍스트 (제목)
              </label>

              {/* Schedule Info on the right of "노드 텍스트" */}
              <div className="flex items-center gap-1 min-w-0">
                {isLeafNode ? (
                  <>
                    <div
                      className="flex items-center bg-white/90 border border-amber-400/90 rounded px-1 py-0.5 shadow-2xs"
                      title="최하위 노드 시작 날짜 입력"
                    >
                      <Calendar className="w-3 h-3 text-amber-800 mr-0.5 shrink-0" />
                      <input
                        type="date"
                        aria-label="시작 날짜"
                        data-testid="leaf-start-date-input"
                        value={startDate}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setStartDate(nextVal);
                          applyChanges(undefined, { startDate: nextVal, workingDays });
                        }}
                        className="text-[10px] font-semibold text-slate-800 bg-transparent focus:outline-hidden w-[92px] cursor-pointer"
                      />
                    </div>
                    <div
                      className="flex items-center bg-white/90 border border-amber-400/90 rounded px-1 py-0.5 shadow-2xs"
                      title="최하위 노드 Working Day(소요 영업일) 입력"
                    >
                      <Clock className="w-3 h-3 text-amber-800 mr-0.5 shrink-0" />
                      <input
                        type="number"
                        min={1}
                        step={1}
                        placeholder="일수"
                        aria-label="Working Day"
                        data-testid="leaf-working-days-input"
                        value={workingDays}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setWorkingDays(nextVal);
                          applyChanges(undefined, { startDate, workingDays: nextVal });
                        }}
                        className="text-[10px] font-semibold text-slate-800 bg-transparent focus:outline-hidden w-8 text-right"
                      />
                      <span className="text-[9px] font-bold text-amber-900 ml-0.5">
                        일
                      </span>
                    </div>
                  </>
                ) : (
                  <div
                    data-testid="parent-computed-schedule"
                    className="flex items-center gap-1.5 px-1.5 py-0.5 bg-amber-200/75 border border-amber-400/80 rounded text-[10px] font-bold text-amber-950 shadow-2xs whitespace-nowrap shrink-0"
                    title="하위 최하위 노드들의 시작~최종 완료 기간 및 Working Day 합계 (자동 계산)"
                  >
                    <span className="flex items-center gap-0.5">
                      <Calendar className="w-2.5 h-2.5 text-amber-800 shrink-0" />
                      <span>
                        {scheduleInfo.startDate &&
                        scheduleInfo.workingDays &&
                        scheduleInfo.workingDays > 0
                          ? `${scheduleInfo.startDate} ~ ${scheduleInfo.endDate || scheduleInfo.startDate}`
                          : '미지정'}
                      </span>
                    </span>
                    <span className="text-amber-700/70">•</span>
                    <span className="flex items-center gap-0.5">
                      <Clock className="w-2.5 h-2.5 text-amber-800 shrink-0" />
                      <span>
                        {scheduleInfo.workingDays !== undefined
                          ? `${scheduleInfo.workingDays}일`
                          : '0일'}
                      </span>
                    </span>
                  </div>
                )}
              </div>
            </div>
            <div
              id="node-inspector-title-input"
              ref={titleEditorRef}
              role="textbox"
              aria-multiline="true"
              aria-label="노드 텍스트 (제목)"
              contentEditable
              suppressContentEditableWarning
              onInput={() => {
                if (titleEditorRef.current) {
                  setText(serializeDomNodeToMarkdown(titleEditorRef.current));
                }
              }}
              onBlur={() => applyChanges()}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleToggleBoldSelection();
                  return;
                }
                if ((e.ctrlKey || e.metaKey) && (e.key === '5' || e.code === 'Digit5')) {
                  e.preventDefault();
                  e.stopPropagation();
                  handleToggleStrikethroughSelection();
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleApplyAndClose();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  handleApplyAndClose();
                }
              }}
              className="flex-1 w-full px-2.5 py-2 bg-white/85 border border-amber-400/80 rounded text-slate-800 font-normal focus:outline-hidden focus:bg-white focus:border-amber-600 focus:ring-1 focus:ring-amber-500 text-xs shadow-inner overflow-y-auto select-text leading-relaxed whitespace-pre-wrap break-words [&_b]:font-extrabold [&_b]:text-slate-950 [&_strong]:font-extrabold [&_strong]:text-slate-950 [&_s]:line-through [&_del]:line-through [&_strike]:line-through"
            />
          </div>

          {/* Lined Sticky Memo Pad for Note / Description & Attached Images (Ratio 2) */}
          <div
            className="flex-[2] flex flex-col min-h-0"
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            onDrop={(e) => {
              if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                handleAddImageFiles(e.dataTransfer.files);
              }
            }}
          >
            <div className="flex items-center justify-between mb-1 shrink-0">
              <label
                htmlFor="node-inspector-note-input"
                className="block text-[11px] font-bold text-amber-900"
              >
                📝 세부 설명 / 메모 (Sticky Memo)
              </label>
              <div className="flex items-center space-x-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      handleAddImageFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center space-x-1 px-1.5 py-0.5 bg-amber-300/70 hover:bg-amber-400/80 border border-amber-500/60 text-amber-950 rounded text-[10px] font-bold transition-colors shadow-2xs"
                  title="세부 설명/메모에 이미지 추가 (클립보드 Ctrl+V 붙여넣기 가능)"
                >
                  <ImagePlus className="w-3 h-3 text-amber-900" />
                  <span>이미지 추가</span>
                </button>
              </div>
            </div>

            <div className="flex-1 flex flex-col min-h-0 bg-amber-50/70 border border-amber-400/70 rounded focus-within:bg-amber-50 focus-within:border-amber-600 overflow-hidden">
              <div
                id="node-inspector-note-input"
                ref={noteEditorRef}
                role="textbox"
                aria-multiline="true"
                aria-label="세부 설명 / 메모 (Note)"
                contentEditable
                suppressContentEditableWarning
                onInput={() => {
                  if (noteEditorRef.current) {
                    setNote(serializeDomNodeToMarkdown(noteEditorRef.current));
                  }
                }}
                onPaste={(e) => {
                  const items = e.clipboardData?.items;
                  if (!items) return;
                  const imageFiles: File[] = [];
                  for (let i = 0; i < items.length; i++) {
                    if (items[i].type.startsWith('image/')) {
                      const f = items[i].getAsFile();
                      if (f) imageFiles.push(f);
                    }
                  }
                  if (imageFiles.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    handleAddImageFiles(imageFiles);
                  }
                }}
                onBlur={() => applyChanges()}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleToggleBoldSelection();
                    return;
                  }
                  if ((e.ctrlKey || e.metaKey) && (e.key === '5' || e.code === 'Digit5')) {
                    e.preventDefault();
                    e.stopPropagation();
                    handleToggleStrikethroughSelection();
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    handleApplyAndClose();
                  }
                }}
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(transparent, transparent 21px, rgba(217, 119, 6, 0.18) 21px, rgba(217, 119, 6, 0.18) 22px)',
                  lineHeight: '22px',
                }}
                className="flex-1 w-full px-2.5 py-1 text-slate-800 font-normal focus:outline-hidden text-xs overflow-y-auto select-text whitespace-pre-wrap break-words [&_b]:font-extrabold [&_b]:text-slate-950 [&_strong]:font-extrabold [&_strong]:text-slate-950 [&_s]:line-through [&_del]:line-through [&_strike]:line-through"
              />

              {/* Attached Images Thumbnail Strip */}
              {images.length > 0 && (
                <div className="px-2 py-1.5 bg-amber-100/80 border-t border-amber-300/80 flex items-center gap-2 overflow-x-auto shrink-0">
                  {images.map((imgToken, idx) => {
                    const resolvedSrc = resolveNodeImageSrc(imgToken);
                    return (
                      <div
                        key={`${imgToken}_${idx}`}
                        className="relative group/img shrink-0 w-11 h-11 rounded border border-amber-400 bg-white overflow-hidden shadow-2xs"
                      >
                        <img
                          src={resolvedSrc}
                          alt={`첨부 이미지 ${idx + 1}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewZoom(1);
                            setPreviewImageIndex(idx);
                          }}
                          className="w-full h-full object-cover cursor-pointer hover:scale-105 transition-transform"
                          title="클릭하여 원본 이미지 팝업 보기"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveImage(idx);
                          }}
                          aria-label={`첨부 이미지 ${idx + 1} 삭제`}
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-red-600/90 hover:bg-red-700 text-white flex items-center justify-center opacity-0 group-hover/img:opacity-100 transition-opacity shadow-xs"
                          title="이미지 삭제"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Note Footer with Folded Corner Accent */}
        <div className="relative px-3.5 py-2 bg-[#fde047]/80 border-t border-amber-300/90 flex items-center justify-between shrink-0">
          <span className="text-[10px] font-medium text-amber-900/90">
            상단 바 드래그 이동 • 노트 밖 클릭 시 자동 반영
          </span>
          <button
            type="button"
            onClick={handleApplyAndClose}
            className="px-3 py-1 bg-amber-900 hover:bg-amber-950 text-amber-50 rounded font-bold text-[11px] transition-colors shadow-2xs"
          >
            적용 및 닫기
          </button>
        </div>
      </div>

      {/* Full-Size Image Preview Popup Modal (Non-dimmed background & Draggable) */}
      {previewImageIndex !== null && activePreviewSrc && (
        <div
          ref={previewModalRef}
          role="dialog"
          aria-modal="true"
          aria-label="첨부 이미지 미리보기"
          data-testid="node-image-preview-modal"
          data-pos-x={previewPosition.x}
          data-pos-y={previewPosition.y}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          style={{
            left: `${previewPosition.x}px`,
            top: `${previewPosition.y}px`,
            width: `${previewSize.width}px`,
            height: `${previewSize.height}px`,
          }}
          className={`fixed z-[90] max-w-[calc(100vw-24px)] max-h-[86vh] bg-slate-900 border-2 border-slate-700 rounded-xl shadow-[0_22px_48px_-10px_rgba(15,23,42,0.5),0_8px_20px_-6px_rgba(15,23,42,0.3)] flex flex-col overflow-hidden select-none transition-shadow ${
            isPreviewDragging ? 'shadow-2xl ring-2 ring-blue-400/80' : ''
          }`}
        >
          {/* Draggable Modal Header */}
          <div
            data-testid="image-preview-drag-handle"
            onMouseDown={handleStartPreviewDrag}
            className={`flex items-center justify-between px-4 py-2.5 bg-slate-950 border-b border-slate-800 text-slate-200 text-xs gap-6 shrink-0 ${
              isPreviewDragging ? 'cursor-grabbing' : 'cursor-move'
            }`}
            title="마우스로 드래그하여 이미지 팝업 위치 이동"
          >
            <div className="flex items-center space-x-2 min-w-0 flex-1 overflow-hidden pr-2">
              <span className="font-bold text-slate-100 shrink-0">
                📷 첨부 이미지 미리보기
              </span>
              {node?.text && (
                <>
                  <span className="text-slate-500 shrink-0">|</span>
                  <span
                    className="font-semibold text-blue-300 truncate max-w-[280px]"
                    title={node.text.trim()}
                  >
                    {node.text.trim()}
                  </span>
                </>
              )}
              <span className="text-[11px] text-slate-400 shrink-0 font-mono">
                ({previewImageIndex + 1}/{images.length})
              </span>
            </div>
            <div className="flex items-center space-x-1">
              <button
                type="button"
                onClick={() =>
                  setPreviewZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))))
                }
                className="p-1.5 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                title="축소"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-[11px] font-mono text-slate-400 w-12 text-center">
                {Math.round(previewZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setPreviewZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))
                }
                className="p-1.5 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                title="확대"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewZoom(1)}
                className="p-1.5 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                title="원본 비율 (100%)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!activePreviewSrc) return;
                  void saveDataUrlOrSrcFile({
                    src: activePreviewSrc,
                    filename: `node-image-${previewImageIndex + 1}.png`,
                    title: '첨부 이미지 저장',
                    filters: [
                      { name: '이미지 파일 (*.png;*.jpg;*.webp)', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
                    ],
                  });
                }}
                className="p-1.5 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                title="이미지 다운로드"
              >
                <Download className="w-4 h-4" />
              </button>
              <span
                className="p-1.5 text-slate-400 hover:text-white"
                title="드래그하여 이동"
              >
                <GripHorizontal className="w-4 h-4" />
              </span>
              <button
                type="button"
                onClick={() => setPreviewImageIndex(null)}
                aria-label="이미지 미리보기 닫기"
                className="p-1.5 hover:bg-red-600/80 rounded text-slate-300 hover:text-white transition-colors ml-0.5"
                title="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Image Viewport */}
          <div className="relative flex-1 flex items-center justify-center overflow-hidden p-2.5 w-full h-full bg-[#0b0f19]">
            {images.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setPreviewImageIndex(
                    (prev) => ((prev ?? 0) - 1 + images.length) % images.length
                  )
                }
                className="absolute left-3 z-10 p-2 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white border border-slate-700 shadow-lg transition-colors"
                title="이전 이미지"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={activePreviewSrc}
              alt={`첨부 이미지 ${previewImageIndex + 1} 원본`}
              style={{
                transform: `scale(${previewZoom})`,
                transformOrigin: 'center center',
              }}
              className="max-w-full max-h-full object-contain rounded transition-transform duration-150 select-none pointer-events-none"
            />

            {images.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setPreviewImageIndex(
                    (prev) => ((prev ?? 0) + 1) % images.length
                  )
                }
                className="absolute right-3 z-10 p-2 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white border border-slate-700 shadow-lg transition-colors"
                title="다음 이미지"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Bottom-right Corner Resize Handle (Mouse / Touch draggable) */}
          <div
            data-testid="image-preview-resize-handle"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              e.stopPropagation();
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch {}
              previewResizeStartRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                startW: previewModalRef.current?.offsetWidth || previewSize.width,
                startH: previewModalRef.current?.offsetHeight || previewSize.height,
              };
              setIsPreviewResizing(true);
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              previewResizeStartRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                startW: previewModalRef.current?.offsetWidth || previewSize.width,
                startH: previewModalRef.current?.offsetHeight || previewSize.height,
              };
              setIsPreviewResizing(true);
            }}
            onTouchStart={(e) => {
              if (e.touches.length > 0) {
                e.stopPropagation();
                const t = e.touches[0];
                previewResizeStartRef.current = {
                  startX: t.clientX,
                  startY: t.clientY,
                  startW: previewModalRef.current?.offsetWidth || previewSize.width,
                  startH: previewModalRef.current?.offsetHeight || previewSize.height,
                };
                setIsPreviewResizing(true);
              }
            }}
            style={{ touchAction: 'none' }}
            className="absolute bottom-0 right-0 w-7 h-7 flex items-center justify-center cursor-nwse-resize text-slate-400 hover:text-white transition-colors z-20"
            title="마우스 또는 터치로 드래그하여 창 크기 조절"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M22 22H20V20H22V22ZM22 18H20V16H22V18ZM18 22H16V20H18V22ZM22 14H20V12H22V14ZM18 18H16V16H18V18ZM14 22H12V20H14V22Z" />
            </svg>
          </div>
        </div>
      )}
    </div>
  );
};
