import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { GoogleGenAI, createPartFromUri, MediaResolution } from '@google/genai';

/**
 * Ordered model fallback list so transient 503 ("high demand") spikes or
 * large-document quota limits on one model seamlessly fall over to available models.
 */
const MODEL_FALLBACK_CHAIN = [
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-pro',
];

const LARGE_PDF_MODEL_CHAIN = [
  'gemini-2.5-flash',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-pro',
];

/**
 * Format raw Gemini SDK JSON error messages into clear Korean user-facing messages.
 */
export function formatGeminiErrorMessage(err: any): string {
  const raw = String(err?.message || err || '').trim();
  if (!raw) return 'PDF 분석 중 알 수 없는 오류가 발생했습니다.';

  if (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.toLowerCase().includes('high demand') ||
    raw.toLowerCase().includes('overloaded')
  ) {
    return '현재 AI 모델 서버의 요청량이 일시적으로 집중(503 High Demand)되어 응답이 지연되었습니다. 잠시 후 다시 시도해주세요.';
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return 'API 호출 한도(Quota/Rate Limit)를 초과했습니다. 잠시 기다린 후 다시 시도하거나 API Key 요금제를 확인해주세요.';
  }
  if (raw.includes('401') || raw.includes('403') || raw.includes('API_KEY_INVALID')) {
    return '유효하지 않은 Gemini API Key입니다. 상단 메뉴 [파일(F) → Gemini API Key 설정...]에서 키를 확인해주세요.';
  }

  // Try parsing raw JSON error body if present
  try {
    const jsonStart = raw.indexOf('{');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(raw.slice(jsonStart));
      if (parsed?.error?.message) {
        return `AI 분석 오류 (${parsed.error.code || 'ERROR'}): ${parsed.error.message}`;
      }
    }
  } catch {
    // ignore JSON parse failure
  }

  return raw;
}

/**
 * Extract readable text from a PDF buffer locally (decompressing FlateDecode streams
 * and decoding UTF-16BE / PDF string literals) as a fallback when a very large PDF (>50MB)
 * exceeds Gemini's multimodal single-PDF size limit or triggers persistent 503 errors.
 */
export function extractTextFromPdfBuffer(pdfBuffer: Buffer, maxChars: number = 180000): string {
  const chunks: string[] = [];
  let totalLen = 0;

  const decodeHexText = (hex: string): string => {
    const clean = hex.replace(/\s+/g, '');
    if (clean.length < 2) return '';
    const bytes = Buffer.from(clean, 'hex');
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      // UTF-16BE
      let out = '';
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        if (code >= 0x20 && code !== 0xfffd) {
          out += String.fromCharCode(code);
        }
      }
      return out;
    }
    return bytes.toString('utf8').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  };

  const decodeLiteralText = (lit: string): string => {
    return lit
      .replace(/\\(\d{3})/g, (_m, oct) => String.fromCharCode(parseInt(oct, 8)))
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  };

  const extractFromDecodedStream = (text: string) => {
    // Match hex strings <FEFF...> or literal strings (...)
    const hexRegex = /<([0-9A-Fa-f]{4,})>/g;
    let match: RegExpExecArray | null;
    while ((match = hexRegex.exec(text)) !== null && totalLen < maxChars) {
      const decoded = decodeHexText(match[1]).trim();
      if (decoded.length >= 2 && /[가-힣a-zA-Z0-9]/.test(decoded)) {
        chunks.push(decoded);
        totalLen += decoded.length + 1;
      }
    }

    const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    while ((match = litRegex.exec(text)) !== null && totalLen < maxChars) {
      const decoded = decodeLiteralText(match[1]).trim();
      if (decoded.length >= 2 && /[가-힣a-zA-Z0-9]/.test(decoded)) {
        chunks.push(decoded);
        totalLen += decoded.length + 1;
      }
    }
  };

  // Scan PDF streams (up to first 40MB for fast extraction)
  const scanLimit = Math.min(pdfBuffer.length, 40 * 1024 * 1024);
  const streamMarker = Buffer.from('stream');
  const endstreamMarker = Buffer.from('endstream');
  let offset = 0;

  while (offset < scanLimit && totalLen < maxChars) {
    const startIdx = pdfBuffer.indexOf(streamMarker, offset);
    if (startIdx === -1 || startIdx >= scanLimit) break;

    // Ensure it's 'stream' and not 'endstream'
    if (startIdx >= 3 && pdfBuffer.subarray(startIdx - 3, startIdx).toString() === 'end') {
      offset = startIdx + 6;
      continue;
    }

    let dataStart = startIdx + 6;
    if (pdfBuffer[dataStart] === 0x0d && pdfBuffer[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (pdfBuffer[dataStart] === 0x0a || pdfBuffer[dataStart] === 0x0d) {
      dataStart += 1;
    } else {
      offset = startIdx + 6;
      continue;
    }

    const endIdx = pdfBuffer.indexOf(endstreamMarker, dataStart);
    if (endIdx === -1 || endIdx - dataStart > 4 * 1024 * 1024) {
      offset = dataStart + 1;
      continue;
    }

    let streamEnd = endIdx;
    if (pdfBuffer[streamEnd - 2] === 0x0d && pdfBuffer[streamEnd - 1] === 0x0a) {
      streamEnd -= 2;
    } else if (pdfBuffer[streamEnd - 1] === 0x0a || pdfBuffer[streamEnd - 1] === 0x0d) {
      streamEnd -= 1;
    }

    const rawSlice = pdfBuffer.subarray(dataStart, streamEnd);
    try {
      const inflated = zlib.inflateSync(rawSlice);
      extractFromDecodedStream(inflated.toString('latin1'));
    } catch {
      // Not a standard zlib FlateDecode stream or image stream; skip
    }

    offset = endIdx + 9;
  }

  return chunks.join(' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Shared Express application factory used by both the dev server (server.ts)
 * and the standalone Windows executable (electron/main.ts).
 */
export interface AppOptions {
  /** Returns the current Gemini API key (empty string if not configured). */
  getApiKey: () => string;
  /** Optional setter to update the runtime Gemini API key dynamically. */
  setApiKey?: (key: string) => void;
  /** Storage directory for persisting the last mindmap (e.g. next to the exe or cwd) */
  dataDir?: string;
  /**
   * Idle delay (ms) before flushing in-memory mindmap edits to `.last_mindmap.json` on disk.
   * Reduces frequent file-modification scans by corporate AV/EDR/DRM agents during editing.
   * Defaults to 30000ms (30s); pass 0 for immediate writes.
   */
  persistDebounceMs?: number;
  /** Optional fallback reader - deprecated */
  readDefaultMd?: () => string | null;
}

/**
 * Persistent image folder (`ypimg`) manager located in the executable directory (`storageDir`).
 * Uses an in-memory index & base64 cache so corporate security agents are not triggered by
 * repeated directory scans, file stats, or redundant image writes.
 */
export function createYpimgStorage(storageDir: string) {
  const ypimgDir = path.join(storageDir, 'ypimg');
  let dirExistsConfirmed = false;
  let dirScanned = false;
  const imageIndex = new Map<
    string,
    { filePath: string; mime: string; dataUrl?: string }
  >();

  const mimeFromExt = (ext: string): string | null => {
    switch (ext) {
      case '.png':
        return 'image/png';
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.webp':
        return 'image/webp';
      case '.gif':
        return 'image/gif';
      case '.svg':
        return 'image/svg+xml';
      default:
        return null;
    }
  };

  const ensureYpimgDir = () => {
    if (dirExistsConfirmed) return;
    try {
      if (!fs.existsSync(ypimgDir)) {
        fs.mkdirSync(ypimgDir, { recursive: true });
      }
      dirExistsConfirmed = true;
    } catch (e) {
      console.warn('Failed to create ypimg directory:', e);
    }
  };
  ensureYpimgDir();

  const sanitizeYpimgId = (rawTokenOrId: string): string => {
    return String(rawTokenOrId || '')
      .trim()
      .replace(/^ypimg:\/\//i, '')
      .replace(/^(?:\.\/)?ypimg[\\/]/i, '')
      .replace(/\.(png|jpe?g|gif|webp|svg)$/i, '')
      .replace(/[^a-zA-Z0-9_-]/g, '');
  };

  const ensureDirScanned = () => {
    if (dirScanned) return;
    dirScanned = true;
    try {
      ensureYpimgDir();
      const files = fs.readdirSync(ypimgDir, { withFileTypes: true });
      for (const entry of files) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        const mime = mimeFromExt(ext);
        if (!mime) continue;
        const safeId = sanitizeYpimgId(path.basename(entry.name, ext));
        if (!safeId || imageIndex.has(safeId)) continue;
        imageIndex.set(safeId, {
          filePath: path.join(ypimgDir, entry.name),
          mime,
        });
      }
    } catch (e) {
      console.warn('Failed to scan ypimg directory:', e);
    }
  };

  const saveSingleImageToYpimg = (tokenOrId: string, dataUrl: string): boolean => {
    const safeId = sanitizeYpimgId(tokenOrId);
    if (!safeId || typeof dataUrl !== 'string') return false;
    const trimmed = dataUrl.trim();

    ensureDirScanned();
    const existing = imageIndex.get(safeId);
    if (existing) {
      if (!existing.dataUrl && trimmed.startsWith('data:image/')) {
        existing.dataUrl = trimmed;
      }
      return true;
    }

    const match = trimmed.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) return false;

    const mimeSubtype = match[1].toLowerCase();
    const base64Data = match[2];
    let ext = '.png';
    if (mimeSubtype === 'jpeg' || mimeSubtype === 'jpg') ext = '.jpg';
    else if (mimeSubtype === 'webp') ext = '.webp';
    else if (mimeSubtype === 'gif') ext = '.gif';
    else if (mimeSubtype.includes('svg')) ext = '.svg';

    const mime = mimeFromExt(ext) || 'image/png';

    try {
      dirExistsConfirmed = false;
      ensureYpimgDir();
      const filePath = path.join(ypimgDir, `${safeId}${ext}`);
      if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
      }
      imageIndex.set(safeId, { filePath, mime, dataUrl: trimmed });
      return true;
    } catch (e) {
      console.warn(`Failed to save image ${safeId} to ypimg directory:`, e);
      return false;
    }
  };

  const saveImageStoreToYpimg = (imageStore?: Record<string, string> | null) => {
    if (!imageStore || typeof imageStore !== 'object') return;
    for (const [token, dataUrl] of Object.entries(imageStore)) {
      if (typeof token === 'string' && typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
        saveSingleImageToYpimg(token, dataUrl);
      }
    }
  };

  const readImagesFromYpimgDir = (): Record<string, string> => {
    const store: Record<string, string> = {};
    try {
      ensureDirScanned();
      for (const [safeId, entry] of imageIndex.entries()) {
        if (!entry.dataUrl) {
          try {
            const base64 = fs.readFileSync(entry.filePath).toString('base64');
            entry.dataUrl = `data:${entry.mime};base64,${base64}`;
          } catch {
            imageIndex.delete(safeId);
            continue;
          }
        }
        store[`ypimg://${safeId}`] = entry.dataUrl;
      }
    } catch (e) {
      console.warn('Failed to read ypimg directory:', e);
    }
    return store;
  };

  const findYpimgFileById = (
    rawId: string
  ): { filePath: string; mime: string } | null => {
    const safeId = sanitizeYpimgId(rawId);
    if (!safeId) return null;
    ensureDirScanned();

    const cached = imageIndex.get(safeId);
    if (cached) {
      return { filePath: cached.filePath, mime: cached.mime };
    }

    // Fallback single lookup in case a file was added externally at runtime
    try {
      const exts = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];
      for (const ext of exts) {
        const candidatePath = path.join(ypimgDir, `${safeId}${ext}`);
        if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
          const mime = mimeFromExt(ext) || 'image/png';
          imageIndex.set(safeId, { filePath: candidatePath, mime });
          return { filePath: candidatePath, mime };
        }
      }
    } catch {
      // ignore
    }
    return null;
  };

  return {
    ypimgDir,
    ensureYpimgDir,
    sanitizeYpimgId,
    saveSingleImageToYpimg,
    saveImageStoreToYpimg,
    readImagesFromYpimgDir,
    findYpimgFileById,
  };
}

export function createApp({
  getApiKey,
  setApiKey,
  dataDir,
  persistDebounceMs = 30_000,
}: AppOptions) {
  const app = express();

  // Support direct binary PDF stream uploads up to 300MB
  app.use(express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '300mb' }));
  // Support JSON / URL-encoded bodies up to 300MB
  app.use(express.json({ limit: '300mb' }));
  app.use(express.urlencoded({ extended: true, limit: '300mb' }));

  const storageDir = dataDir || process.cwd();
  const lastMindmapPath = path.join(storageDir, '.last_mindmap.json');
  const {
    ypimgDir,
    saveSingleImageToYpimg,
    saveImageStoreToYpimg,
    readImagesFromYpimgDir,
    findYpimgFileById,
  } = createYpimgStorage(storageDir);

  // In-memory mindmap cache & deferred disk writer to minimize corporate AV/DRM file scans
  let inMemoryMindmap: {
    markdown: string;
    documentTitle: string;
    savedAt: string;
  } | null = null;
  let diskHydrated = false;
  let dirtyMindmap = false;
  let lastDiskPayloadKey = '';
  let diskFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const makePayloadKey = (docTitle: string, md: string) => `${docTitle}\0${md}`;

  const hydrateMindmapFromDiskOnce = () => {
    if (diskHydrated) return;
    diskHydrated = true;
    try {
      if (!fs.existsSync(lastMindmapPath)) return;
      const raw = fs.readFileSync(lastMindmapPath, 'utf-8');
      const parsed = JSON.parse(raw);
      const hasEmbeddedImages =
        parsed?.imageStore &&
        typeof parsed.imageStore === 'object' &&
        Object.keys(parsed.imageStore).length > 0;
      if (hasEmbeddedImages) {
        saveImageStoreToYpimg(parsed.imageStore);
      }
      if (parsed && typeof parsed.markdown === 'string' && parsed.markdown.trim()) {
        const docTitle = parsed.documentTitle || '마인드맵';
        inMemoryMindmap = {
          markdown: parsed.markdown,
          documentTitle: docTitle,
          savedAt: parsed.savedAt || new Date().toISOString(),
        };
        lastDiskPayloadKey = makePayloadKey(docTitle, parsed.markdown);

        // If legacy .last_mindmap.json contained multi-MB embedded base64 images, slim it once in background
        if (hasEmbeddedImages) {
          fs.promises
            .writeFile(
              lastMindmapPath,
              JSON.stringify(inMemoryMindmap, null, 2),
              'utf-8'
            )
            .catch(() => {});
        }
      }
    } catch {
      // Ignore corrupt or inaccessible persistence file
    }
  };

  const flushMindmapToDiskSync = () => {
    if (diskFlushTimer) {
      clearTimeout(diskFlushTimer);
      diskFlushTimer = null;
    }
    if (!dirtyMindmap || !inMemoryMindmap) return;
    const key = makePayloadKey(inMemoryMindmap.documentTitle, inMemoryMindmap.markdown);
    if (key === lastDiskPayloadKey) {
      dirtyMindmap = false;
      return;
    }
    try {
      fs.writeFileSync(
        lastMindmapPath,
        JSON.stringify(inMemoryMindmap, null, 2),
        'utf-8'
      );
      lastDiskPayloadKey = key;
      dirtyMindmap = false;
    } catch (e) {
      console.warn('Failed to flush .last_mindmap.json synchronously:', e);
    }
  };

  const flushMindmapToDiskAsync = async () => {
    if (diskFlushTimer) {
      clearTimeout(diskFlushTimer);
      diskFlushTimer = null;
    }
    if (!dirtyMindmap || !inMemoryMindmap) return;
    const snapshot = { ...inMemoryMindmap };
    const key = makePayloadKey(snapshot.documentTitle, snapshot.markdown);
    if (key === lastDiskPayloadKey) {
      dirtyMindmap = false;
      return;
    }
    try {
      await fs.promises.writeFile(
        lastMindmapPath,
        JSON.stringify(snapshot, null, 2),
        'utf-8'
      );
      lastDiskPayloadKey = key;
      if (
        inMemoryMindmap &&
        makePayloadKey(inMemoryMindmap.documentTitle, inMemoryMindmap.markdown) === key
      ) {
        dirtyMindmap = false;
      }
    } catch (e) {
      console.warn('Failed to flush .last_mindmap.json asynchronously:', e);
    }
  };

  const updatePersistedMindmap = async (
    markdown: string,
    documentTitle: string,
    immediateFlush: boolean = false
  ) => {
    hydrateMindmapFromDiskOnce();
    const docTitle = documentTitle || '마인드맵';
    const nextKey = makePayloadKey(docTitle, markdown);

    inMemoryMindmap = {
      markdown,
      documentTitle: docTitle,
      savedAt: new Date().toISOString(),
    };

    if (nextKey === lastDiskPayloadKey) {
      dirtyMindmap = false;
      if (diskFlushTimer) {
        clearTimeout(diskFlushTimer);
        diskFlushTimer = null;
      }
      return;
    }

    dirtyMindmap = true;

    if (immediateFlush || persistDebounceMs <= 0) {
      await flushMindmapToDiskAsync();
      return;
    }

    if (diskFlushTimer) {
      clearTimeout(diskFlushTimer);
    }
    diskFlushTimer = setTimeout(() => {
      diskFlushTimer = null;
      void flushMindmapToDiskAsync();
    }, persistDebounceMs);
    diskFlushTimer.unref?.();
  };

  // Expose synchronous flush hook for Electron app lifecycle (before-quit / window-all-closed)
  app.locals.flushMindmapSync = flushMindmapToDiskSync;
  process.once('exit', flushMindmapToDiskSync);

  // Helper to read persisted mindmap from memory (loading disk at most once)
  const readPersistedMindmap = (includeImages: boolean = true): {
    markdown: string;
    documentTitle: string;
    imageStore?: Record<string, string>;
  } | null => {
    hydrateMindmapFromDiskOnce();
    if (!inMemoryMindmap || !inMemoryMindmap.markdown.trim()) {
      return null;
    }
    const ypimgStore = includeImages ? readImagesFromYpimgDir() : undefined;
    return {
      markdown: inMemoryMindmap.markdown,
      documentTitle: inMemoryMindmap.documentTitle,
      ...(includeImages ? { imageStore: ypimgStore || {} } : {}),
    };
  };

  // Defer initial hydration to next tick so app startup is non-blocking
  setImmediate(() => {
    hydrateMindmapFromDiskOnce();
  }).unref?.();

  // Lazily create (and re-create if the key changes) the Google GenAI client
  let cachedKey = '';
  let cachedClient: GoogleGenAI | null = null;
  const getAi = () => {
    const key = getApiKey();
    if (!cachedClient || cachedKey !== key) {
      cachedKey = key;
      cachedClient = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return cachedClient;
  };

  /**
   * Call generateContent with automatic exponential backoff retry and multi-model
   * fallback so temporary 503 ("high demand") spikes or rate limits never fail a request.
   */
  const generateContentWithFallback = async (params: {
    contents: any;
    config?: any;
    models?: string[];
  }) => {
    const modelsToTry = params.models || MODEL_FALLBACK_CHAIN;
    let lastError: any = null;

    for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
      const modelName = modelsToTry[mIdx];
      // Up to 2 attempts on the primary models if 503/429 occurs
      const maxAttempts = mIdx < 2 ? 2 : 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          console.log(
            `[Gemini API] Calling model '${modelName}' (attempt ${attempt}/${maxAttempts})...`
          );
          const response = await getAi().models.generateContent({
            model: modelName,
            contents: params.contents,
            config: params.config,
          });
          if (response && response.text) {
            return response;
          }
          throw new Error(`Model ${modelName} returned empty response`);
        } catch (err: any) {
          lastError = err;
          const errStr = String(err?.message || err || '');
          console.warn(
            `[Gemini API] Model '${modelName}' attempt ${attempt} failed:`,
            errStr.slice(0, 220)
          );

          // If invalid API key (401/403), fail immediately without retrying other models
          if (errStr.includes('401') || errStr.includes('403') || errStr.includes('API_KEY_INVALID')) {
            throw err;
          }

          const isRetryable =
            errStr.includes('503') ||
            errStr.includes('UNAVAILABLE') ||
            errStr.toLowerCase().includes('high demand') ||
            errStr.includes('429') ||
            errStr.includes('RESOURCE_EXHAUSTED') ||
            errStr.includes('500') ||
            errStr.includes('502') ||
            errStr.includes('504') ||
            errStr.toLowerCase().includes('fetch failed');

          if (isRetryable && attempt < maxAttempts) {
            const delayMs = 1500 * attempt + Math.floor(Math.random() * 500);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          // Move to next model in fallback chain
          break;
        }
      }
    }

    throw lastError || new Error('모든 AI 모델 호출에 실패했습니다.');
  };

  // API: Check whether GEMINI_API_KEY is currently configured
  app.get('/api/api-key-status', (_req, res) => {
    const key = (getApiKey() || '').trim();
    return res.json({
      success: true,
      hasApiKey: Boolean(key),
    });
  });

  // API: Set / update GEMINI_API_KEY at runtime (for web/fallback or desktop sync)
  app.post('/api/api-key', async (req, res) => {
    try {
      const rawKey = String(req.body?.apiKey ?? '').trim().replace(/^["']|["']$/g, '');
      if (!rawKey) {
        return res.status(400).json({ ok: false, error: 'API Key를 입력해주세요.' });
      }

      // Lightweight validation check
      try {
        const checkRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(rawKey)}`,
          { signal: AbortSignal.timeout(8000) }
        );
        if ([400, 401, 403].includes(checkRes.status)) {
          return res.status(400).json({
            ok: false,
            error: '유효하지 않은 Gemini API Key입니다. 키를 다시 확인해주세요.',
          });
        }
      } catch {
        // Offline or timeout: accept and let runtime calls handle
      }

      if (setApiKey) {
        setApiKey(rawKey);
      } else {
        process.env.GEMINI_API_KEY = rawKey;
      }

      return res.json({ ok: true, hasApiKey: true });
    } catch (error: any) {
      return res.status(500).json({ ok: false, error: error.message });
    }
  });

  // API: Get all attached images stored in <YPmind.exe dir>/ypimg/
  app.get('/api/ypimg', (_req, res) => {
    const ypimgStore = readImagesFromYpimgDir();
    return res.json({
      success: true,
      ypimgDir,
      imageStore: ypimgStore,
    });
  });

  // API: Save one or more attached images into <YPmind.exe dir>/ypimg/
  app.post('/api/ypimg', (req, res) => {
    try {
      const { token, dataUrl, imageStore } = req.body || {};
      let savedCount = 0;
      if (typeof token === 'string' && typeof dataUrl === 'string') {
        if (saveSingleImageToYpimg(token, dataUrl)) {
          savedCount++;
        }
      }
      if (imageStore && typeof imageStore === 'object') {
        for (const [k, v] of Object.entries(imageStore)) {
          if (typeof k === 'string' && typeof v === 'string') {
            if (saveSingleImageToYpimg(k, v)) {
              savedCount++;
            }
          }
        }
      }
      return res.json({
        success: true,
        savedCount,
        ypimgDir,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error.message });
    }
  });

  // API: Serve an attached image file directly from <YPmind.exe dir>/ypimg/
  app.get('/api/ypimg/file/:imageId', (req, res) => {
    const found = findYpimgFileById(req.params.imageId || '');
    if (!found) {
      return res.status(404).json({ success: false, error: 'Image not found in ypimg folder' });
    }
    res.setHeader('Content-Type', found.mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.sendFile(found.filePath);
  });

  // API: Get last saved mindmap (supports ?lite=1 to skip reading multi-MB base64 images from ypimg/)
  app.get('/api/last-mindmap', (req, res) => {
    const isLite = req.query.lite === '1' || req.query.lite === 'true';
    const persisted = readPersistedMindmap(!isLite);
    if (persisted) {
      return res.json({
        success: true,
        hasData: true,
        markdown: persisted.markdown,
        documentTitle: persisted.documentTitle,
        ...(isLite ? {} : { imageStore: persisted.imageStore || {} }),
      });
    }
    const ypimgStore = isLite ? undefined : readImagesFromYpimgDir();
    return res.json({
      success: true,
      hasData: false,
      markdown: '',
      documentTitle: '',
      ...(isLite ? {} : { imageStore: ypimgStore || {} }),
    });
  });

  // API: Save last mindmap in memory and lazily flush to disk (or flush immediately if ?flush=1 / body.flush=true)
  app.post('/api/last-mindmap', async (req, res) => {
    try {
      const { markdown, documentTitle, imageStore, flush } = req.body || {};
      if (typeof markdown !== 'string') {
        return res.status(400).json({ success: false, error: 'Markdown string is required' });
      }

      if (imageStore && typeof imageStore === 'object') {
        saveImageStoreToYpimg(imageStore);
      }

      const immediateFlush =
        flush === true || req.query.flush === '1' || req.query.flush === 'true';
      await updatePersistedMindmap(markdown, documentTitle || '마인드맵', immediateFlush);

      return res.json({ success: true, flushed: immediateFlush || persistDebounceMs <= 0 });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error.message });
    }
  });

  // API: Explicit flush endpoint for window close / beforeunload
  app.post('/api/flush-mindmap', async (_req, res) => {
    try {
      await flushMindmapToDiskAsync();
      return res.json({ success: true });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error.message });
    }
  });

  // API: Compatibility route for default-md (returns last persisted mindmap, or empty if none)
  app.get(['/api/default-md', '/api/sample-data'], (_req, res) => {
    const persisted = readPersistedMindmap(false);
    if (persisted) {
      return res.json({
        success: true,
        fileName: persisted.documentTitle,
        markdown: persisted.markdown,
      });
    }
    return res.json({
      success: true,
      fileName: '',
      markdown: '',
    });
  });

  // API: Analyze uploaded PDF and generate mindmap Markdown
  // Supports both raw binary PDF streams (up to 300MB) and legacy base64 JSON
  app.post('/api/analyze-pdf', async (req, res) => {
    let uploadedFileResource: any = null;

    try {
      let pdfBuffer: Buffer | null = null;
      let fileName = '문서 마인드맵';
      let customPrompt = '';

      // 1. Extract PDF buffer & metadata from raw stream or JSON
      if (Buffer.isBuffer(req.body) && req.body.length > 0) {
        pdfBuffer = req.body;

        const headerFileName = req.headers['x-file-name'];
        if (headerFileName) {
          try {
            fileName = decodeURIComponent(String(headerFileName));
          } catch {
            fileName = String(headerFileName);
          }
        } else if (req.query.fileName) {
          fileName = String(req.query.fileName);
        }

        const headerPrompt = req.headers['x-custom-prompt'];
        if (headerPrompt) {
          try {
            customPrompt = decodeURIComponent(String(headerPrompt));
          } catch {
            customPrompt = String(headerPrompt);
          }
        } else if (req.query.customPrompt) {
          customPrompt = String(req.query.customPrompt);
        }
      } else if (req.body && typeof req.body === 'object') {
        const { pdfBase64 } = req.body;
        if (pdfBase64) {
          const base64Data = pdfBase64.replace(/^data:application\/pdf;base64,/, '');
          pdfBuffer = Buffer.from(base64Data, 'base64');
          fileName = req.body.fileName || '문서 마인드맵';
          customPrompt = req.body.customPrompt || '';
        }
      }

      if (!pdfBuffer || pdfBuffer.length === 0) {
        return res.status(400).json({ success: false, error: '유효한 PDF 파일 데이터가 필요합니다.' });
      }

      if (!getApiKey()) {
        return res.status(400).json({
          success: false,
          code: 'MISSING_API_KEY',
          error: 'GEMINI_API_KEY가 설정되어 있지 않습니다. API Key를 입력한 후 다시 시도해주세요.',
        });
      }

      const sizeMbNum = pdfBuffer.length / 1024 / 1024;
      const sizeMb = sizeMbNum.toFixed(2);
      const isLargePdf = pdfBuffer.length > 15 * 1024 * 1024;
      console.log(`[PDF Analysis] Processing '${fileName}' (${sizeMb} MB)`);

      const systemInstruction = `당신은 문서 분석 및 계층적 마인드맵(Mind Map) 구조화 전문가입니다.
주어진 PDF 문서를 꼼꼼히 분석하여, 문서의 핵심 골격과 세부 요건을 시각화하기 가장 적합한 계층적 Markdown 구조로 변환하세요.

작성 규칙:
1. 최상위 루트 노드는 '# 🧠 [문서 제목 또는 핵심 주제] 마인드맵' 형식의 단일 H1으로 시작합니다.
2. 대분류는 '## 1. 대주제명 (영문 또는 보충설명)' 형식의 H2로 작성합니다.
3. 중분류는 '### 1.1 소주제명' 형식의 H3를 사용하거나, 바로 글머리 기호('*')로 작성합니다.
4. 세부 항목은 계층적 글머리 기호 ('* **키워드**: 설명' 또는 2단계 들여쓰기 '  * 세부내용')로 체계적으로 표현합니다.
5. 핵심 용어, 약어, 주요 절차와 단계별 산출물을 누락 없이 명확하게 구조화합니다.
6. 마크다운 본문 외에 잡담이나 서론, 결론 멘트는 일절 출력하지 말고 순수 마크다운만 반환하세요.`;

      const userPrompt = customPrompt
        ? `다음 PDF 문서를 분석하여 마인드맵용 Markdown으로 구조화해주세요. 추가 요청사항: ${customPrompt}`
        : `첨부된 PDF 문서를 완벽하게 분석하여 한눈에 파악할 수 있는 체계적인 마인드맵 마크다운(.md)으로 변환해주세요.`;

      let markdownOutput = '';
      let multimodalError: any = null;

      // Attempt 1: Multimodal PDF processing (inlineData for <=15MB, in-memory Blob upload via Files API for >15MB)
      try {
        let filePart: any;

        if (isLargePdf) {
          console.log(`[PDF Analysis] Large PDF (${sizeMb} MB) detected. Streaming directly from memory via Gemini Files API...`);
          // Stream directly from memory Blob without creating a temp .pdf file in %TEMP%,
          // avoiding heavy corporate DLP/DRM/AV file-creation scans on large PDFs.
          const pdfBytesView = new Uint8Array(
            pdfBuffer.buffer as ArrayBuffer,
            pdfBuffer.byteOffset,
            pdfBuffer.byteLength
          );
          const pdfBlob = new Blob([pdfBytesView], { type: 'application/pdf' });

          const uploadResult = await getAi().files.upload({
            file: pdfBlob,
            config: {
              mimeType: 'application/pdf',
              displayName: fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`,
            },
          });
          uploadedFileResource = uploadResult;

          let fileInfo = await getAi().files.get({ name: uploadResult.name as string });
          let waitSeconds = 0;
          // Allow up to 240s for 50MB+ PDFs
          while (fileInfo.state === 'PROCESSING' && waitSeconds < 240) {
            await new Promise((r) => setTimeout(r, 2000));
            waitSeconds += 2;
            fileInfo = await getAi().files.get({ name: uploadResult.name as string });
          }

          if (fileInfo.state === 'FAILED') {
            throw new Error('Gemini 서버에서 대용량 PDF 파일 전처리에 실패했습니다.');
          }

          if (!uploadResult.uri) {
            throw new Error('Gemini 서버에서 파일 URI를 수신하지 못했습니다.');
          }

          filePart = createPartFromUri(uploadResult.uri, uploadResult.mimeType || 'application/pdf');
        } else {
          // Under 15MB: fast inlineData without upload roundtrip
          filePart = {
            inlineData: {
              mimeType: 'application/pdf',
              data: pdfBuffer.toString('base64'),
            },
          };
        }

        // For large PDFs (>15MB), use MEDIA_RESOLUTION_LOW to reduce vision token spikes by 50-75%
        // while preserving 100% of native PDF text extraction, and prefer high-capacity Flash models first.
        const response = await generateContentWithFallback({
          models: isLargePdf ? LARGE_PDF_MODEL_CHAIN : MODEL_FALLBACK_CHAIN,
          contents: [
            {
              role: 'user',
              parts: [
                filePart,
                {
                  text: userPrompt,
                },
              ],
            },
          ],
          config: {
            systemInstruction,
            temperature: 0.2,
            ...(isLargePdf
              ? { mediaResolution: MediaResolution.MEDIA_RESOLUTION_LOW }
              : {}),
          },
        });

        markdownOutput = response.text || '';
      } catch (err: any) {
        multimodalError = err;
        console.warn(
          `[PDF Analysis] Multimodal PDF generation failed for '${fileName}' (${sizeMb} MB):`,
          err?.message || err
        );

        // Attempt 2: Fallback for very large PDFs (>50MB limit) or persistent 503 multimodal overload:
        // Extract text locally from the PDF streams and run text-mode mindmap generation!
        const extractedText = extractTextFromPdfBuffer(pdfBuffer);
        if (extractedText.length >= 100) {
          console.log(
            `[PDF Analysis] Falling back to local PDF text extraction (${extractedText.length} chars) for '${fileName}'...`
          );
          const fallbackResponse = await generateContentWithFallback({
            models: LARGE_PDF_MODEL_CHAIN,
            contents: `문서 파일명: "${fileName}" (${sizeMb} MB)\n\n${userPrompt}\n\n[추출된 PDF 문서 본문 내용]:\n${extractedText}`,
            config: {
              systemInstruction,
              temperature: 0.2,
            },
          });
          markdownOutput = fallbackResponse.text || '';
        } else {
          // Even if the PDF is a pure scanned image PDF > 50MB where stream text extraction is minimal,
          // try one final time with document metadata & filename structure if appropriate, or rethrow.
          throw multimodalError;
        }
      }

      const cleanedMarkdown = markdownOutput
        .replace(/^```markdown\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      // Update in-memory state and flush newly analyzed PDF mindmap once
      await updatePersistedMindmap(cleanedMarkdown, fileName, true);

      return res.json({
        success: true,
        fileName,
        markdown: cleanedMarkdown,
      });
    } catch (error: any) {
      console.error('PDF Analysis Error:', error);
      return res.status(500).json({
        success: false,
        error: formatGeminiErrorMessage(error),
      });
    } finally {
      // Delete remote Gemini Files API resource to avoid quota accumulation
      if (uploadedFileResource && uploadedFileResource.name) {
        try {
          await getAi().files.delete({ name: uploadedFileResource.name });
        } catch (e) {
          console.warn('Failed to delete temporary Gemini file:', e);
        }
      }
    }
  });

  // API: Expand or generate child ideas for a selected node
  app.post('/api/expand-node', async (req, res) => {
    try {
      const { nodeText, parentContext, documentTopic } = req.body;
      if (!nodeText) {
        return res.status(400).json({ error: 'Node text is required' });
      }

      if (!getApiKey()) {
        return res.json({
          suggestions: [
            `${nodeText} 세부 실행 계획`,
            `${nodeText} 검토 및 승인 기준`,
            `${nodeText} 담당자 및 관리 지침`,
            `${nodeText} 산출물 및 기록 양식`,
          ],
        });
      }

      const response = await generateContentWithFallback({
        models: MODEL_FALLBACK_CHAIN,
        contents: `문서 주제: "${documentTopic || '문서 분석 및 기획'}"
부모 맥락: "${parentContext || ''}"
현재 노드: "${nodeText}"

이 마인드맵 노드를 구체화할 3~5개의 적절한 하위 자식 노드 항목을 간결한 한국어로 제안해주세요.
각 줄에 하위 항목 이름만 1개씩 출력하세요. 번호나 기호는 붙이지 마세요.`,
      });

      const lines = (response.text || '')
        .split('\n')
        .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter((l) => l.length > 0 && l.length < 50)
        .slice(0, 5);

      res.json({ suggestions: lines });
    } catch (error: any) {
      res.status(500).json({ error: formatGeminiErrorMessage(error) });
    }
  });

  // Express error handler middleware to prevent HTML error responses
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[Server Error Handler]:', err);
    const status = typeof err.status === 'number' ? err.status : (typeof err.statusCode === 'number' ? err.statusCode : 500);
    const message = err.type === 'entity.too.large'
      ? '업로드한 파일 크기가 서버 허용 한도(300MB)를 초과했습니다.'
      : (err.message || '요청 처리 중 오류가 발생했습니다.');
    return res.status(status).json({ success: false, error: message });
  });

  return app;
}
