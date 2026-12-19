/**
 * Tauri v2 Desktop Bridge
 *
 * Initializes `window.ypmindDesktop` synchronously before React mounts so existing
 * components (`App.tsx`, `WindowsTitleBar.tsx`, `PdfAnalysisModal.tsx`, `ExportModal.tsx`)
 * work identically on Tauri v2 + Rust backend without Electron.
 *
 * Also routes relative `/api/...` `fetch()` and `navigator.sendBeacon()` calls to the
 * embedded local Rust Axum API server (`window.__YPMIND_API_BASE__`).
 */
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    __YPMIND_API_BASE__?: string;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

export function getDesktopApiBase(): string {
  if (typeof window === 'undefined') return '';
  const base = window.__YPMIND_API_BASE__;
  return typeof base === 'string' && base.length > 0 ? base.replace(/\/+$/, '') : '';
}

export function resolveDesktopApiUrl(input: string): string {
  const base = getDesktopApiBase();
  if (base && input.startsWith('/api/')) {
    return `${base}${input}`;
  }
  return input;
}

function installApiFetchProxy() {
  if (typeof window === 'undefined') return;
  const base = getDesktopApiBase();
  if (!base) return;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return originalFetch(`${base}${input}`, init);
    }
    if (input instanceof URL && input.pathname.startsWith('/api/')) {
      return originalFetch(`${base}${input.pathname}${input.search}`, init);
    }
    return originalFetch(input, init);
  };

  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const originalBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null): boolean => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.startsWith('/api/')) {
        return originalBeacon(`${base}${urlStr}`, data);
      }
      return originalBeacon(url, data);
    };
  }
}

function installDesktopZoomShortcuts() {
  if (typeof window === 'undefined') return;
  let currentZoom = 1.0;

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.altKey) return;
    if (e.key === '=' || e.key === '+') {
      e.preventDefault();
      currentZoom = Math.min(2.5, Number((currentZoom + 0.1).toFixed(2)));
      void invoke('desktop_set_zoom', { factor: currentZoom });
    } else if (e.key === '-') {
      e.preventDefault();
      currentZoom = Math.max(0.5, Number((currentZoom - 0.1).toFixed(2)));
      void invoke('desktop_set_zoom', { factor: currentZoom });
    } else if (e.key === '0') {
      e.preventDefault();
      currentZoom = 1.0;
      void invoke('desktop_set_zoom', { factor: currentZoom });
    }
  });
}

function installGlobalExternalFileDropGuard() {
  if (typeof window === 'undefined') return;
  const isFileDrag = (e: DragEvent) =>
    Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));

  // Bubble-phase guard: if a modal dropzone already handled the event (stopPropagation/preventDefault),
  // leave it alone. Otherwise prevent WebView2 from navigating away to a dropped OS file.
  window.addEventListener('dragover', (e: DragEvent) => {
    if (isFileDrag(e) && !e.defaultPrevented) {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'none';
      }
    }
  });
  window.addEventListener('drop', (e: DragEvent) => {
    if (isFileDrag(e) && !e.defaultPrevented) {
      e.preventDefault();
    }
  });
}

function installTauriDesktopBridge() {
  if (!isTauriRuntime()) return;

  installApiFetchProxy();
  installDesktopZoomShortcuts();
  installGlobalExternalFileDropGuard();

  const appWindow = getCurrentWindow();

  (window as any).ypmindDesktop = {
    isDesktop: true,

    // Window controls
    minimize: () => {
      void appWindow.minimize();
    },
    maximize: () => {
      void appWindow.toggleMaximize();
    },
    close: () => {
      void invoke('desktop_flush_mindmap')
        .catch(() => {})
        .finally(() => {
          void appWindow.close();
        });
    },
    isMaximized: (): Promise<boolean> => appWindow.isMaximized(),
    onMaximizeChange: (callback: (isMaximized: boolean) => void) => {
      let active = true;
      let lastValue: boolean | null = null;
      let unlistenFn: (() => void) | null = null;

      appWindow
        .onResized(async () => {
          if (!active) return;
          try {
            const maximized = await appWindow.isMaximized();
            if (active && maximized !== lastValue) {
              lastValue = maximized;
              callback(maximized);
            }
          } catch {
            // ignore
          }
        })
        .then((unlisten) => {
          if (!active) {
            unlisten();
          } else {
            unlistenFn = unlisten;
          }
        })
        .catch(() => {});

      return () => {
        active = false;
        unlistenFn?.();
      };
    },

    // Main window app actions
    changeApiKey: (
      mode?: 'startup' | 'change' | 'pdf'
    ): Promise<{ changed: boolean; hasApiKey?: boolean }> =>
      invoke('open_api_key_dialog', { mode: mode ?? 'change' }),

    getInfo: (): Promise<{ version: string; envPath: string; hasApiKey: boolean }> =>
      invoke('desktop_get_info'),

    openNewWindow: (): Promise<{ ok: boolean }> => invoke('desktop_new_window'),

    printMindmap: (): Promise<{ ok: boolean; error?: string }> => invoke('desktop_print'),

    saveFile: (request: {
      defaultFilename: string;
      title?: string;
      textContent?: string;
      dataBase64?: string;
      dataUrl?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }): Promise<{
      ok: boolean;
      canceled: boolean;
      savedPath?: string;
      fileName?: string;
      error?: string;
    }> => invoke('desktop_save_file', { request }),

    revealFile: (path: string): Promise<{ ok: boolean; error?: string }> =>
      invoke('desktop_reveal_file', { path }),

    // API key dialog helpers
    submitApiKey: (
      key: string
    ): Promise<{ ok: boolean; error?: string; savedTo?: string }> =>
      invoke('key_dialog_submit', { key }),

    cancelKeyDialog: () => {
      void invoke('key_dialog_cancel');
    },

    openExternal: (url: string) => {
      void invoke('open_external_url', { url });
    },
  };
}

// Execute immediately at module load time (before App.tsx evaluates `isDesktopRuntime`)
installTauriDesktopBridge();
