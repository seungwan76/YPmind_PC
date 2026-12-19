import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { createApp, extractTextFromPdfBuffer, formatGeminiErrorMessage } from './app.ts';

test('createApp: /api/analyze-pdf handles binary PDF and JSON errors gracefully', async (t) => {
  const app = createApp({
    getApiKey: () => '', // Test without key to verify error handling without calling Gemini API
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.close();
  });

  // 1. Missing API key with raw binary upload
  const rawPdfBuffer = Buffer.from('%PDF-1.4 test dummy pdf content for YPmind binary upload test');
  const res1 = await fetch(`${baseUrl}/api/analyze-pdf`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/pdf',
      'X-File-Name': encodeURIComponent('테스트_문서.pdf'),
    },
    body: rawPdfBuffer,
  });

  assert.equal(res1.status, 400);
  assert.match(res1.headers.get('content-type') || '', /application\/json/);
  const data1 = await res1.json();
  assert.equal(data1.success, false);
  assert.match(data1.error, /GEMINI_API_KEY/);

  // 2. Empty payload
  const res2 = await fetch(`${baseUrl}/api/analyze-pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf' },
    body: Buffer.alloc(0),
  });
  assert.equal(res2.status, 400);
  const data2 = await res2.json();
  assert.equal(data2.success, false);
  assert.match(data2.error, /유효한 PDF/);

  // 3. Legacy JSON format without API key
  const res3 = await fetch(`${baseUrl}/api/analyze-pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pdfBase64: 'JVBERi0xLjQgdGVzdA==',
      fileName: '레거시_문서.pdf',
    }),
  });
  assert.equal(res3.status, 400);
  const data3 = await res3.json();
  assert.equal(data3.success, false);
  assert.match(data3.error, /GEMINI_API_KEY/);

  // 4. Large 55MB PDF buffer (> 50MB, user scenario) accepted by express.raw without 413
  const largeBuffer = Buffer.alloc(55 * 1024 * 1024, 0x20); // 55MB buffer
  largeBuffer.write('%PDF-1.4 large test file');
  const res4 = await fetch(`${baseUrl}/api/analyze-pdf`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/pdf',
      'X-File-Name': encodeURIComponent('55MB_대용량_원자력_문서.pdf'),
    },
    body: largeBuffer,
  });
  // Without API key, it reaches the API key check (status 400 with JSON) instead of 413 HTML!
  assert.equal(res4.status, 400);
  assert.match(res4.headers.get('content-type') || '', /application\/json/);
  const data4 = await res4.json();
  assert.equal(data4.success, false);
  assert.equal(data4.code, 'MISSING_API_KEY');
  assert.match(data4.error, /GEMINI_API_KEY/);

  // 5. API Key status endpoint reports false when no key is configured
  const resStatus = await fetch(`${baseUrl}/api/api-key-status`);
  assert.equal(resStatus.status, 200);
  const statusData = await resStatus.json();
  assert.equal(statusData.hasApiKey, false);

  // 6. formatGeminiErrorMessage translates 503 high demand JSON into user-friendly Korean message
  const formatted503 = formatGeminiErrorMessage(
    new Error(
      '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
    )
  );
  assert.match(formatted503, /503/);
  assert.ok(!formatted503.startsWith('{'), 'Should not return raw JSON string');

  // 7. extractTextFromPdfBuffer decompresses FlateDecode PDF streams for 64MB+ fallback
  const compressedStream = zlib.deflateSync(
    Buffer.from('BT /F1 12 Tf (EME 3310 Software Configuration Management Standard Procedure) Tj ET', 'latin1')
  );
  const mockPdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + compressedStream.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'),
    compressedStream,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);
  const extracted = extractTextFromPdfBuffer(mockPdf);
  assert.match(extracted, /EME 3310 Software Configuration Management/);
});

test('createApp: creates ypimg folder next to exe and restores attached images even without .last_mindmap.json', async (t) => {
  const tempExeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ypmind-ypimg-test-'));
  const app = createApp({
    getApiKey: () => '',
    dataDir: tempExeDir,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.close();
    try {
      fs.rmSync(tempExeDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  // 1. ypimg directory is automatically created in dataDir (next to YPmind.exe)
  const ypimgDir = path.join(tempExeDir, 'ypimg');
  assert.ok(fs.existsSync(ypimgDir), 'ypimg folder must be created automatically in exe directory');

  // 2. Save an attached image via POST /api/ypimg
  const samplePngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const token = 'ypimg://img_test123_abc';

  const saveRes = await fetch(`${baseUrl}/api/ypimg`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, dataUrl: samplePngDataUrl }),
  });
  assert.equal(saveRes.status, 200);
  const saveData = await saveRes.json();
  assert.equal(saveData.success, true);
  assert.equal(saveData.savedCount, 1);

  // Verify physical image file exists in <exeDir>/ypimg/img_test123_abc.png
  const savedFilePath = path.join(ypimgDir, 'img_test123_abc.png');
  assert.ok(fs.existsSync(savedFilePath), 'Physical image file must exist inside ypimg folder');

  // 3. Ensure .last_mindmap.json does NOT exist
  const lastMindmapPath = path.join(tempExeDir, '.last_mindmap.json');
  assert.equal(fs.existsSync(lastMindmapPath), false);

  // 4. GET /api/ypimg and GET /api/last-mindmap both return the image from ypimg/ even without .last_mindmap.json
  const ypimgRes = await fetch(`${baseUrl}/api/ypimg`);
  assert.equal(ypimgRes.status, 200);
  const ypimgData = await ypimgRes.json();
  assert.equal(ypimgData.imageStore[token], samplePngDataUrl);

  const lastRes = await fetch(`${baseUrl}/api/last-mindmap`);
  assert.equal(lastRes.status, 200);
  const lastData = await lastRes.json();
  assert.equal(lastData.hasData, false);
  assert.equal(lastData.imageStore[token], samplePngDataUrl);

  // 5. GET /api/ypimg/file/:imageId streams the image file directly from ypimg/
  const fileRes = await fetch(`${baseUrl}/api/ypimg/file/img_test123_abc`);
  assert.equal(fileRes.status, 200);
  assert.match(fileRes.headers.get('content-type') || '', /image\/png/);
});

test('createApp: buffers frequent mindmap edits in memory and flushes to disk only on demand/quit', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ypmind-lazy-flush-'));
  const app = createApp({
    getApiKey: () => '',
    dataDir: tempDir,
    persistDebounceMs: 60_000, // 60s lazy flush window
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  const lastMindmapPath = path.join(tempDir, '.last_mindmap.json');

  // 1. Multiple rapid edits stay in RAM without touching .last_mindmap.json on disk
  for (let i = 1; i <= 5; i++) {
    const postRes = await fetch(`${baseUrl}/api/last-mindmap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        markdown: `# 마인드맵 버전 ${i}\n## 항목 ${i}`,
        documentTitle: '보안최적화_테스트',
      }),
    });
    assert.equal(postRes.status, 200);
  }

  assert.equal(
    fs.existsSync(lastMindmapPath),
    false,
    'Rapid edits must remain in memory without triggering disk writes before flush'
  );

  // 2. GET /api/last-mindmap?lite=1 immediately serves the latest in-memory edit
  const memRes = await fetch(`${baseUrl}/api/last-mindmap?lite=1`);
  const memData = await memRes.json();
  assert.equal(memData.hasData, true);
  assert.equal(memData.markdown, '# 마인드맵 버전 5\n## 항목 5');
  assert.equal(memData.documentTitle, '보안최적화_테스트');

  // 3. Explicit flush (used on window close / beforeunload / quit) writes to disk once
  const flushRes = await fetch(`${baseUrl}/api/flush-mindmap`, { method: 'POST' });
  assert.equal(flushRes.status, 200);
  assert.ok(fs.existsSync(lastMindmapPath), 'Explicit flush must persist .last_mindmap.json');

  const diskJson = JSON.parse(fs.readFileSync(lastMindmapPath, 'utf-8'));
  assert.equal(diskJson.markdown, '# 마인드맵 버전 5\n## 항목 5');

  // 4. Re-sending identical content with flush=1 skips redundant disk write
  const mtimeBefore = fs.statSync(lastMindmapPath).mtimeMs;
  await new Promise((r) => setTimeout(r, 30));
  await fetch(`${baseUrl}/api/last-mindmap?flush=1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      markdown: '# 마인드맵 버전 5\n## 항목 5',
      documentTitle: '보안최적화_테스트',
    }),
  });
  const mtimeAfter = fs.statSync(lastMindmapPath).mtimeMs;
  assert.equal(mtimeAfter, mtimeBefore, 'Unchanged content must not rewrite .last_mindmap.json');
});
