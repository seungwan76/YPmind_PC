/**
 * Shared HTML5 file drag-and-drop helpers for analysis/import modals.
 */
import type React from 'react';
import { useState, useRef, useCallback, useEffect } from 'react';

export function isFileDragEvent(e: React.DragEvent): boolean {
  const dt = e.dataTransfer;
  if (!dt) return false;
  if (dt.types && Array.from(dt.types).includes('Files')) return true;
  if (dt.files && dt.files.length > 0) return true;
  if (dt.items && Array.from(dt.items).some((item) => item.kind === 'file')) return true;
  return false;
}

export function extractDroppedFile(e: React.DragEvent): File | null {
  const dt = e.dataTransfer;
  if (!dt) return null;
  if (dt.files && dt.files.length > 0) {
    return dt.files[0];
  }
  if (dt.items) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }
  return null;
}

/**
 * Flicker-free drag-and-drop state hook for modal dropzones.
 * Uses a depth counter so moving over child icons/text never clears the highlight.
 */
export function useFileDropZone(onFile: (file: File) => void) {
  const [isDragOver, setIsDragOver] = useState(false);
  const depthRef = useRef(0);

  const reset = useCallback(() => {
    depthRef.current = 0;
    setIsDragOver(false);
  }, []);

  useEffect(() => {
    if (!isDragOver) return;
    window.addEventListener('dragend', reset);
    window.addEventListener('drop', reset);
    return () => {
      window.removeEventListener('dragend', reset);
      window.removeEventListener('drop', reset);
    };
  }, [isDragOver, reset]);

  const onDragEnter = useCallback((e: React.DragEvent) => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depthRef.current += 1;
    setIsDragOver(true);
  }, []);

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragOver) {
      setIsDragOver(true);
    }
  }, [isDragOver]);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) {
      setIsDragOver(false);
    }
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      if (!isFileDragEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depthRef.current = 0;
      setIsDragOver(false);
      const file = extractDroppedFile(e);
      if (file) {
        onFile(file);
      }
    },
    [onFile]
  );

  return {
    isDragOver,
    reset,
    dropZoneProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}
