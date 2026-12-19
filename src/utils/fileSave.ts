/**
 * Cross-runtime file save helper.
 *
 * - In Tauri v2 desktop mode, invokes the native Windows Save File Dialog via Rust
 *   (`window.ypmindDesktop.saveFile`) so every export format (.md, .json, .xlsx,
 *   .drawio, .png, .svg) saves reliably with real OS folder selection & overwrite prompts.
 * - In web browser mode, triggers a standard DOM `<a download>` click with deferred cleanup.
 */

export interface SaveFileFilter {
  name: string;
  extensions: string[];
}

export interface SaveFileResult {
  ok: boolean;
  canceled: boolean;
  savedPath?: string;
  fileName?: string;
  error?: string;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function triggerBrowserAnchorDownload(href: string, filename: string, shouldRevoke: boolean) {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (shouldRevoke) {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(href);
      } catch {
        // ignore
      }
    }, 1500);
  }
}

export async function saveTextFile(options: {
  content: string;
  filename: string;
  mimeType: string;
  title?: string;
  filters?: SaveFileFilter[];
}): Promise<SaveFileResult> {
  const desktopSave = typeof window !== 'undefined' ? window.ypmindDesktop?.saveFile : undefined;
  if (desktopSave) {
    try {
      return await desktopSave({
        defaultFilename: options.filename,
        title: options.title,
        textContent: options.content,
        filters: options.filters ?? [],
      });
    } catch (err: any) {
      return {
        ok: false,
        canceled: false,
        error: err?.message || String(err) || '파일 저장 중 오류가 발생했습니다.',
      };
    }
  }

  const blob = new Blob([options.content], { type: options.mimeType });
  const url = URL.createObjectURL(blob);
  triggerBrowserAnchorDownload(url, options.filename, true);
  return { ok: true, canceled: false, fileName: options.filename };
}

export async function saveBinaryFile(options: {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  title?: string;
  filters?: SaveFileFilter[];
}): Promise<SaveFileResult> {
  const desktopSave = typeof window !== 'undefined' ? window.ypmindDesktop?.saveFile : undefined;
  if (desktopSave) {
    try {
      return await desktopSave({
        defaultFilename: options.filename,
        title: options.title,
        dataBase64: uint8ArrayToBase64(options.bytes),
        filters: options.filters ?? [],
      });
    } catch (err: any) {
      return {
        ok: false,
        canceled: false,
        error: err?.message || String(err) || '파일 저장 중 오류가 발생했습니다.',
      };
    }
  }

  const blob = new Blob([options.bytes as BlobPart], { type: options.mimeType });
  const url = URL.createObjectURL(blob);
  triggerBrowserAnchorDownload(url, options.filename, true);
  return { ok: true, canceled: false, fileName: options.filename };
}

export async function saveDataUrlOrSrcFile(options: {
  src: string;
  filename: string;
  title?: string;
  filters?: SaveFileFilter[];
}): Promise<SaveFileResult> {
  const desktopSave = typeof window !== 'undefined' ? window.ypmindDesktop?.saveFile : undefined;
  if (desktopSave) {
    try {
      if (options.src.startsWith('data:')) {
        return await desktopSave({
          defaultFilename: options.filename,
          title: options.title,
          dataUrl: options.src,
          filters: options.filters ?? [],
        });
      }
      const res = await fetch(options.src);
      if (!res.ok) {
        return { ok: false, canceled: false, error: `이미지 데이터를 불러오지 못했습니다. (HTTP ${res.status})` };
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      return await desktopSave({
        defaultFilename: options.filename,
        title: options.title,
        dataBase64: uint8ArrayToBase64(bytes),
        filters: options.filters ?? [],
      });
    } catch (err: any) {
      return {
        ok: false,
        canceled: false,
        error: err?.message || String(err) || '이미지 저장 중 오류가 발생했습니다.',
      };
    }
  }

  triggerBrowserAnchorDownload(options.src, options.filename, false);
  return { ok: true, canceled: false, fileName: options.filename };
}

export async function revealSavedFile(savedPath: string): Promise<void> {
  if (typeof window !== 'undefined' && window.ypmindDesktop?.revealFile) {
    try {
      await window.ypmindDesktop.revealFile(savedPath);
    } catch {
      // ignore
    }
  }
}
