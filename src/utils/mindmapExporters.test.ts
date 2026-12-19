import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { parseMarkdownToMindmap, updateNodeText } from './mindmapParser.ts';
import {
  exportMindmapToJson,
  exportMindmapToFlowJson,
  buildExcelMindmapData,
  exportMindmapToExcelTsv,
  exportMindmapToExcelWorkbook,
  parseExcelWorkbookToMindmap,
  parseMarkdownRichRuns,
  colIndexToLetter,
  calculateWorkingEndDate,
  exportMindmapToDrawioXml,
  generateMindmapSvgString,
  escapeXml,
  StructuredMindmapJson,
  FlowExportJson,
} from './mindmapExporters.ts';

const SAMPLE_MD = `# 🧠 소프트웨어 품질보증 절차서 (IL-NQAP-0303)
## 1. 개요
* **목적**: 원자력 시설 컴퓨터 SW 신뢰성 확보
* **기준 규격**: KEPIC QAP-1 & QAP-2 <필수>
## 2. 통제 프로세스
### 2.1 문제점 보고
* **이상상태 보고서 (ANR)** 발행
`;

test('exportMindmapToJson produces structured JSON with node hierarchy and layout coordinates', () => {
  const root = parseMarkdownToMindmap(SAMPLE_MD);
  const jsonString = exportMindmapToJson(root, {
    documentTitle: '소프트웨어 품질보증 절차서',
    layoutMode: 'balanced',
    exportedAt: '2026-10-23T00:00:00.000Z',
  });

  const parsed = JSON.parse(jsonString) as StructuredMindmapJson;
  assert.equal(parsed.format, 'YPmind-Mindmap-JSON');
  assert.equal(parsed.version, '1.0');
  assert.equal(parsed.title, '소프트웨어 품질보증 절차서');
  assert.equal(parsed.layoutMode, 'balanced');
  assert.equal(parsed.stats.totalNodes, 7);
  assert.equal(parsed.stats.maxDepth, 3);

  assert.equal(parsed.root.level, 0);
  assert.equal(parsed.root.children.length, 2);
  assert.ok(parsed.root.position, 'Root node should include computed layout position');
  assert.equal(
    parsed.root.children[0].children[0].cleanText,
    '목적: 원자력 시설 컴퓨터 SW 신뢰성 확보'
  );
});

test('exportMindmapToDrawioXml generates valid Draw.io mxfile XML with vertices and edges', () => {
  const root = parseMarkdownToMindmap(SAMPLE_MD);
  const xml = exportMindmapToDrawioXml(root, {
    documentTitle: 'QA & V&V <절차서>',
    layoutMode: 'balanced',
  });

  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<mxfile host="app.diagrams.net"'));
  assert.ok(xml.includes('name="QA &amp; V&amp;V &lt;절차서&gt;"'));

  // 7 nodes -> 7 vertex mxCells
  const vertexMatches = xml.match(/vertex="1"/g) || [];
  assert.equal(vertexMatches.length, 7);

  // 6 parent-child links -> 6 edge mxCells
  const edgeMatches = xml.match(/edge="1"/g) || [];
  assert.equal(edgeMatches.length, 6);

  // Special XML characters inside node text should be escaped
  assert.ok(xml.includes('KEPIC QAP-1 &amp; QAP-2 &lt;필수&gt;'));
});

test('generateMindmapSvgString produces standalone SVG with Bezier paths and node text', () => {
  const root = parseMarkdownToMindmap(SAMPLE_MD);
  const svg = generateMindmapSvgString(root, 'tree');

  assert.ok(svg.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('<path d="M '));
  assert.ok(svg.includes('이상상태 보고서 (ANR) 발행'));
  assert.ok(svg.includes('</svg>'));
});

test('generateMindmapSvgString guarantees box height fits all wrapped Korean+English lines without border overlap', () => {
  const md = `# 🧠 KEPIC-END 1100 전기 1급 기기 검증 마인드맵
## 1. 개요 및 적용 기준 (Scope & General)
## 2. 핵심 용어 정의 (Definitions)
## 3. 기기 검증의 기본 원칙 (Principles of Qualification)
## 4. 검증 방법론 (Qualification Methods)
## 5. 검증 프로그램 계획 및 수행 상세 (Program Implementation)
## 6. 개조 관리 및 문서화 요건 (Modifications & Documentation)
`;
  const root = parseMarkdownToMindmap(md);
  const svg = generateMindmapSvgString(root, 'balanced');

  const groupMatches = svg.match(/<g>[\s\S]*?<\/g>/g) || [];
  assert.equal(groupMatches.length, 7);

  for (const group of groupMatches) {
    const rectMatch = group.match(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/);
    assert.ok(rectMatch, `Expected rect in group: ${group}`);
    const rectY = Number(rectMatch[2]);
    const rectH = Number(rectMatch[4]);
    const fontMatch = group.match(/font-size="([\d.]+)"/);
    const fontSize = fontMatch ? Number(fontMatch[1]) : 12;
    const tspanYs = [...group.matchAll(/<tspan[^>]*y="(\d+)"/g)].map((m) => Number(m[1]));
    assert.ok(tspanYs.length >= 1, `Expected tspan lines in group: ${group}`);

    const firstTop = tspanYs[0] - fontSize * 0.85;
    const lastBottom = tspanYs[tspanYs.length - 1] + fontSize * 0.25;
    assert.ok(
      firstTop >= rectY + 4,
      `Top text (${firstTop}) too close to top border (${rectY}) in group: ${group}`
    );
    assert.ok(
      lastBottom <= rectY + rectH - 4,
      `Bottom text (${lastBottom}) too close to bottom border (${rectY + rectH}) in group: ${group}`
    );
  }
});

test('escapeXml escapes all 5 XML entities', () => {
  assert.equal(
    escapeXml('A & B < C > D "E" \'F\''),
    'A &amp; B &lt; C &gt; D &quot;E&quot; &apos;F&apos;'
  );
});

test('calculateWorkingEndDate and exportMindmapToFlowJson produce flow.html / default_flow_title.json compatible JSON for scheduled leaf nodes only', () => {
  // 5 working days from Monday 2026-07-20 is Friday 2026-07-24
  assert.equal(calculateWorkingEndDate('2026-07-20', 5), '2026-07-24');
  // 10 working days from Monday 2026-07-20 is Friday 2026-07-31 (skips Sat/Sun)
  assert.equal(calculateWorkingEndDate('2026-07-20', 10), '2026-07-31');

  const md = `# 최지훈
## 1. 안전등급 제어기기
* TR 107330 매트릭스 테이블 작성(서팀장 요청)
* ~~DPS 4종 FPGA 검토 의견 반영 (1차)~~
* **~~굵은 글씨 취소선 완료 업무~~**
* 일정 미지정 최하위 노드
## CAOS (Pri.2)
### **MPC5777 작업**
* Bring Up
* [MPC5777 작업] 이미 접두사 포함 항목
`;
  let root = parseMarkdownToMindmap(md);
  const leaf1 = root.children[0].children[0];
  const leaf2 = root.children[0].children[1];
  const leaf3 = root.children[0].children[2];
  const leaf4 = root.children[1].children[0].children[0];
  const leaf5 = root.children[1].children[0].children[1];

  root = updateNodeText(root, leaf1.id, leaf1.text, undefined, undefined, {
    startDate: '2026-07-06',
    workingDays: 20, // 4 weeks -> ends 2026-07-31
  });
  root = updateNodeText(root, leaf2.id, leaf2.text, undefined, undefined, {
    startDate: '2026-07-20',
    workingDays: 5, // 1 week -> ends 2026-07-24
  });
  root = updateNodeText(root, leaf3.id, leaf3.text, undefined, undefined, {
    startDate: '2026-07-20',
    workingDays: 3, // ends 2026-07-22
  });
  root = updateNodeText(root, leaf4.id, leaf4.text, undefined, undefined, {
    startDate: '2026-07-27',
    workingDays: 5, // ends 2026-07-31
  });
  root = updateNodeText(root, leaf5.id, leaf5.text, undefined, undefined, {
    startDate: '2026-07-27',
    workingDays: 2, // ends 2026-07-28
  });

  const flowJsonStr = exportMindmapToFlowJson(root, { documentTitle: '최지훈' });
  const flowData = JSON.parse(flowJsonStr) as FlowExportJson;

  assert.equal(flowData.members.length, 1);
  assert.equal(flowData.members[0].name, '최지훈');

  // Only the 5 scheduled leaf nodes should be exported as tasks, prefixed with [상위노드타이틀]
  assert.equal(flowData.tasks.length, 5);
  assert.equal(
    flowData.tasks[0].title,
    '[1. 안전등급 제어기기] TR 107330 매트릭스 테이블 작성(서팀장 요청)'
  );
  assert.equal(flowData.tasks[0].startDate, '2026-07-06');
  assert.equal(flowData.tasks[0].endDate, '2026-07-31');
  assert.equal(flowData.tasks[0].completed, false);

  assert.equal(
    flowData.tasks[1].title,
    '[1. 안전등급 제어기기] DPS 4종 FPGA 검토 의견 반영 (1차)'
  );
  assert.equal(flowData.tasks[1].startDate, '2026-07-20');
  assert.equal(flowData.tasks[1].endDate, '2026-07-24');
  assert.equal(flowData.tasks[1].completed, true);

  assert.equal(
    flowData.tasks[2].title,
    '[1. 안전등급 제어기기] 굵은 글씨 취소선 완료 업무'
  );
  assert.equal(flowData.tasks[2].startDate, '2026-07-20');
  assert.equal(flowData.tasks[2].endDate, '2026-07-22');
  assert.equal(flowData.tasks[2].completed, true);

  // Nested level-2 parent with bold markdown strips ** and prefixes cleanly
  assert.equal(flowData.tasks[3].title, '[MPC5777 작업] Bring Up');
  assert.equal(flowData.tasks[3].startDate, '2026-07-27');
  assert.equal(flowData.tasks[3].endDate, '2026-07-31');
  assert.equal(flowData.tasks[3].completed, false);

  // Leaf already starting with [parentTitle] does not get duplicated
  assert.equal(flowData.tasks[4].title, '[MPC5777 작업] 이미 접두사 포함 항목');

  // Weeks should span from 2026-07-06 to 2026-07-31 (4 weeks)
  assert.equal(flowData.weeks.length, 4);
  assert.ok(flowData.weeks[0].name.includes('(07.06 ~ 07.10)'));
  assert.ok(flowData.weeks[2].name.includes('(07.20 ~ 07.24)'));
  assert.equal(flowData.tasks[0].weekId, flowData.weeks[0].id);
  assert.equal(flowData.tasks[1].weekId, flowData.weeks[2].id);
});

/**
 * Minimal ZIP reader helper for verifying stored OOXML .xlsx package structure & entries in unit tests
 */
function parseZipStoreEntries(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, string>();
  let offset = 0;

  while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const compressionMethod = view.getUint16(offset + 8, true);
    assert.equal(compressionMethod, 0, 'Expected STORE compression method (0)');
    const compSize = view.getUint32(offset + 18, true);
    const uncompSize = view.getUint32(offset + 22, true);
    assert.equal(compSize, uncompSize);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    const content = decoder.decode(bytes.subarray(dataStart, dataStart + compSize));
    entries.set(name, content);
    offset = dataStart + compSize;
  }

  return entries;
}

test('colIndexToLetter converts 0-based indices to Excel column letters', () => {
  assert.equal(colIndexToLetter(0), 'A');
  assert.equal(colIndexToLetter(25), 'Z');
  assert.equal(colIndexToLetter(26), 'AA');
  assert.equal(colIndexToLetter(27), 'AB');
  assert.equal(colIndexToLetter(51), 'AZ');
  assert.equal(colIndexToLetter(52), 'BA');
});

test('parseMarkdownRichRuns parses inline bold, adjacent ****, strikethrough, and preserves unmatched markers', () => {
  const res1 = parseMarkdownRichRuns(
    '**대응 방안**: **[관련없음]** **품질보증계획서(****QAM)****에 명시** - 검토'
  );
  assert.deepEqual(res1.runs, [
    { text: '대응 방안', bold: true, strike: false },
    { text: ': ', bold: false, strike: false },
    { text: '[관련없음]', bold: true, strike: false },
    { text: ' ', bold: false, strike: false },
    { text: '품질보증계획서(QAM)에 명시', bold: true, strike: false },
    { text: ' - 검토', bold: false, strike: false },
  ]);
  assert.equal(res1.hasExplicitBold, true);

  const res2 = parseMarkdownRichRuns('**~~굵은 취소선~~** 일반');
  assert.deepEqual(res2.runs, [
    { text: '굵은 취소선', bold: true, strike: true },
    { text: ' 일반', bold: false, strike: false },
  ]);

  const res3 = parseMarkdownRichRuns('계산식 2 ** 3');
  assert.deepEqual(res3.runs, [{ text: '계산식 2 ** 3', bold: false, strike: false }]);
  assert.equal(res3.hasExplicitBold, false);
});

test('buildExcelMindmapData embeds memos and bold runs inside every Level cell for 레벨별 전개표', () => {
  const md = `# 품질감사점검표(RAI-26-01)
## **1. 개요**
> 상위 섹션 **핵심 메모**
* **목적**: SW 신뢰성 확보
  > 감사 **핵심** 항목
* ~~**기준 규격**: KEPIC QAP-1 & QAP-2~~
## 2. 통제 프로세스
### **[2.1]** 문제점 보고
> [의견] 상위 Level 2 메모
* 이상상태 보고서 (ANR) 발행
`;
  let root = parseMarkdownToMindmap(md);
  const leaf1 = root.children[0].children[0];
  root = updateNodeText(root, leaf1.id, leaf1.text, '감사 **핵심** 항목', undefined, {
    startDate: '2026-11-23',
    workingDays: 5,
  });

  const data = buildExcelMindmapData(root, {
    documentTitle: '품질감사점검표(RAI-26-01)',
    exportedAt: '2026-11-23T10:00:00.000Z',
  });

  assert.equal(data.maxDepth, 3);
  assert.equal(data.totalNodes, 7);
  assert.equal(data.hasAnySchedule, true);
  assert.equal(data.hasAnyCompleted, true);
  assert.deepEqual(data.levelHeaders, ['Level 0 (루트)', 'Level 1', 'Level 2', 'Level 3']);

  // 3 leaf paths
  assert.equal(data.pathRows.length, 3);

  // Level 1 parent cell carries its own embedded memo + bold runs
  const l1Cell = data.pathRows[0].levels[1]!;
  assert.equal(l1Cell.text, '1. 개요');
  assert.equal(l1Cell.textRuns[0].bold, true);
  assert.equal(l1Cell.note, '상위 섹션 핵심 메모');
  assert.deepEqual(l1Cell.noteRuns, [
    { text: '상위 섹션 ', bold: false, strike: false },
    { text: '핵심 메모', bold: true, strike: false },
  ]);

  // Leaf cell carries its own clean memo (auto-schedule summary stripped) + bold runs
  const l2LeafCell = data.pathRows[0].levels[2]!;
  assert.equal(l2LeafCell.note, '감사 핵심 항목');
  assert.deepEqual(l2LeafCell.textRuns, [
    { text: '목적', bold: true, strike: false },
    { text: ': SW 신뢰성 확보', bold: false, strike: false },
  ]);
  assert.equal(data.pathRows[0].startDate, '2026-11-23');
  assert.equal(data.pathRows[0].endDate, '2026-11-27');
  assert.equal(data.pathRows[0].workingDays, 5);

  // Level 2 parent node in row 3 carries its own memo & partial bold
  const l2ParentCell = data.pathRows[2].levels[2]!;
  assert.equal(l2ParentCell.note, '[의견] 상위 Level 2 메모');
  assert.deepEqual(l2ParentCell.textRuns, [
    { text: '[2.1]', bold: true, strike: false },
    { text: ' 문제점 보고', bold: false, strike: false },
  ]);
  assert.equal(data.pathRows[2].levels[3]?.text, '이상상태 보고서 (ANR) 발행');
});

test('exportMindmapToExcelWorkbook produces single-sheet 레벨별 전개표 with Rich Text bold, embedded memos, and ID-based vertical merges', () => {
  // Include two distinct branches that both have a child named "공통 항목" to verify ID-based merging
  const md = `# 감사 대응 계획 <2026>
## **A. 설계 부서**
### **[공통]** 공통 항목
> **담당**: 설계팀
* **항목 A-1** & 검증
  > 경로: U:\\docs\\A1
* 항목 A-2
## B. 품질 부서
### 공통 항목
* 항목 B-1
`;
  const root = parseMarkdownToMindmap(md);
  const bytes = exportMindmapToExcelWorkbook(root, {
    documentTitle: '감사 대응 계획 <2026>',
    exportedAt: '2026-11-23T10:00:00.000Z',
  });

  // Verify ZIP signature
  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const entries = parseZipStoreEntries(bytes);
  const requiredFiles = [
    '[Content_Types].xml',
    '_rels/.rels',
    'docProps/core.xml',
    'docProps/app.xml',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/sharedStrings.xml',
    'xl/worksheets/sheet1.xml',
  ];
  for (const file of requiredFiles) {
    assert.ok(entries.has(file), `Missing OOXML entry: ${file}`);
  }
  // Must be single-sheet only (no sheet2.xml)
  assert.equal(entries.has('xl/worksheets/sheet2.xml'), false);

  const workbookXml = entries.get('xl/workbook.xml')!;
  assert.ok(workbookXml.includes('name="레벨별 전개표"'));
  assert.equal(workbookXml.includes('계층 트리'), false);

  const sharedStringsXml = entries.get('xl/sharedStrings.xml')!;
  // No standalone "메모 / 세부설명" column header
  assert.equal(sharedStringsXml.includes('>메모 / 세부설명<'), false);
  // Inline bold runs use OOXML `<r><rPr><b/>...<rFont val="Malgun Gothic"/>...`
  assert.ok(
    sharedStringsXml.includes('<r><rPr><b/>') &&
      sharedStringsXml.includes('<rFont val="Malgun Gothic"/>')
  );
  // Partial bold run + regular run + embedded memo run inside the same `<si>`
  assert.ok(sharedStringsXml.includes('>항목 A-1</t></r>'));
  assert.ok(sharedStringsXml.includes(' &amp; 검증</t></r>'));
  assert.ok(sharedStringsXml.includes('\n경로: U:\\docs\\A1</t></r>'));
  // Parent node's own memo with bold run embedded in parent cell `<si>`
  assert.ok(sharedStringsXml.includes('\n담당</t></r>'));
  assert.ok(sharedStringsXml.includes(': 설계팀</t></r>'));

  const sheet1Xml = entries.get('xl/worksheets/sheet1.xml')!;
  // Row 2 is now the frozen Header row (subtitle metadata row removed)
  assert.ok(sheet1Xml.includes('ySplit="2" topLeftCell="A3"'));
  assert.ok(sheet1Xml.includes('state="frozen"'));
  assert.equal(sharedStringsXml.includes('최대 Level'), false);
  // 3 leaf rows start at Row 3: Row 3 (A-1), Row 4 (A-2), Row 5 (B-1)
  // Level 0 (col B) spans all 3 rows -> B3:B5
  assert.ok(sheet1Xml.includes('<mergeCell ref="B3:B5"/>'));
  // Level 1 (col C) for "A. 설계 부서" spans rows 3..4 -> C3:C4
  assert.ok(sheet1Xml.includes('<mergeCell ref="C3:C4"/>'));
  // Level 2 (col D) for A's "[공통] 공통 항목" spans rows 3..4 -> D3:D4 (NOT merged with B's row 5!)
  assert.ok(sheet1Xml.includes('<mergeCell ref="D3:D4"/>'));
  assert.ok(!sheet1Xml.includes('<mergeCell ref="D3:D5"/>'));
});

test('exportMindmapToExcelTsv exports 레벨별 전개표 with embedded memos for clipboard paste', () => {
  const md = `# 루트
## 1. 분기
> 분기 메모
* 하위 항목
  > 하위 메모
`;
  const root = parseMarkdownToMindmap(md);
  const tsv = exportMindmapToExcelTsv(root);

  assert.ok(tsv.startsWith('No.\tLevel 0 (루트)\tLevel 1\tLevel 2\r\n'));
  // Embedded memos are quoted with newline inside their respective Level cells
  assert.ok(tsv.includes('"1. 분기\n분기 메모"'));
  assert.ok(tsv.includes('"하위 항목\n하위 메모"'));
});

/**
 * Helper: Re-pack a stored ZIP into a DEFLATE (method 8) ZIP like Microsoft Excel saves.
 */
function repackZipAsDeflate(storeZip: Uint8Array): Uint8Array {
  const entries = parseZipStoreEntries(storeZip);
  const encoder = new TextEncoder();
  const parts: { nameBytes: Uint8Array; compBytes: Uint8Array; uncompLen: number; offset: number }[] = [];

  let localTotal = 0;
  let centralTotal = 0;
  for (const [name, content] of entries.entries()) {
    const nameBytes = encoder.encode(name);
    const rawBytes = encoder.encode(content);
    const compBytes = new Uint8Array(zlib.deflateRawSync(rawBytes));
    parts.push({ nameBytes, compBytes, uncompLen: rawBytes.length, offset: localTotal });
    localTotal += 30 + nameBytes.length + compBytes.length;
    centralTotal += 46 + nameBytes.length;
  }

  const out = new Uint8Array(localTotal + centralTotal + 22);
  const view = new DataView(out.buffer);
  let pos = 0;

  for (const p of parts) {
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 0x0800, true);
    view.setUint16(pos + 8, 8, true); // DEFLATE
    view.setUint32(pos + 18, p.compBytes.length, true);
    view.setUint32(pos + 22, p.uncompLen, true);
    view.setUint16(pos + 26, p.nameBytes.length, true);
    pos += 30;
    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;
    out.set(p.compBytes, pos);
    pos += p.compBytes.length;
  }

  const cdStart = pos;
  for (const p of parts) {
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 20, true);
    view.setUint16(pos + 8, 0x0800, true);
    view.setUint16(pos + 10, 8, true); // DEFLATE
    view.setUint32(pos + 20, p.compBytes.length, true);
    view.setUint32(pos + 24, p.uncompLen, true);
    view.setUint16(pos + 28, p.nameBytes.length, true);
    view.setUint32(pos + 42, p.offset, true);
    pos += 46;
    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;
  }

  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 8, parts.length, true);
  view.setUint16(pos + 10, parts.length, true);
  view.setUint32(pos + 12, centralTotal, true);
  view.setUint32(pos + 16, cdStart, true);
  return out;
}

test('parseExcelWorkbookToMindmap round-trips YPmind .xlsx (including DEFLATE) restoring every Level node, memo, bold, inverted style, and schedule', async () => {
  const md = `# 품질감사점검표(RAI-26-01)
> 전체 감사 대응 루트 메모
## **1. 제1장 조직**
> **피감사부서**: 품질보증팀
> <!-- ypmind:inverted -->
### **[1.1]** 조직 구조 및 책임
> [의견] 상위 Level 2 메모 1줄
> **핵심**: 상위 Level 2 메모 2줄
* **대응 방안**: SDP 문서 일치 유지
  > **문서위치**: U:\\docs\\SDP
  > <!-- ypmind:inverted -->
* ~~**완료 항목**: 검토 완료~~
## **2. 제2장 품질보증계획**
### **[1.1]** 조직 구조 및 책임
* 독립 항목 B-1
`;
  let originalRoot = parseMarkdownToMindmap(md);
  const leafTarget = originalRoot.children[0].children[0].children[0];
  originalRoot = updateNodeText(
    originalRoot,
    leafTarget.id,
    leafTarget.text,
    '**문서위치**: U:\\docs\\SDP',
    undefined,
    { startDate: '2026-11-23', workingDays: 5 }
  );

  // Export and also re-pack as DEFLATE (simulating Excel Save)
  const storedXlsx = exportMindmapToExcelWorkbook(originalRoot, {
    documentTitle: '품질감사점검표(RAI-26-01)',
    exportedAt: '2026-11-23T12:00:00.000Z',
  });
  const deflatedXlsx = repackZipAsDeflate(storedXlsx);

  for (const bytes of [storedXlsx, deflatedXlsx]) {
    const imported = await parseExcelWorkbookToMindmap(bytes, {
      fileName: '품질감사점검표.xlsx',
    });

    assert.equal(imported.activeSheetName, '레벨별 전개표');
    assert.equal(imported.stats.total, 8);
    assert.equal(imported.stats.maxDepth, 3);
    assert.equal(imported.invertedCount, 2);
    assert.equal(imported.root.text, '품질감사점검표(RAI-26-01)');
    assert.ok(imported.root.note?.includes('전체 감사 대응 루트 메모'));
    assert.ok(!imported.root.inverted);

    // Level 1 branch 1: bold + memo + inverted restored on Level 1 node (NOT lost or shifted to leaves!)
    const ch1 = imported.root.children[0];
    assert.equal(ch1.text, '**1. 제1장 조직**');
    assert.ok(ch1.note?.includes('**피감사부서**: 품질보증팀'));
    assert.equal(ch1.inverted, true);

    // Level 2 parent: partial bold + multi-line memo with bold restored on Level 2 node (not inverted)
    const l2 = ch1.children[0];
    assert.equal(l2.text, '**[1.1]** 조직 구조 및 책임');
    assert.ok(l2.note?.includes('[의견] 상위 Level 2 메모 1줄'));
    assert.ok(l2.note?.includes('**핵심**: 상위 Level 2 메모 2줄'));
    assert.ok(!l2.inverted);

    // Level 3 leaf 1: partial bold + memo + inverted + schedule restored!
    const leaf1 = l2.children[0];
    assert.equal(leaf1.text, '**대응 방안**: SDP 문서 일치 유지');
    assert.ok(leaf1.note?.includes('**문서위치**: U:\\docs\\SDP'));
    assert.equal(leaf1.inverted, true);
    assert.equal(leaf1.startDate, '2026-11-23');
    assert.equal(leaf1.workingDays, 5);
    assert.equal(leaf1.endDate, '2026-11-27');

    // Level 3 leaf 2: strikethrough + bold restored!
    const leaf2 = l2.children[1];
    assert.ok(leaf2.text.includes('~~'));
    assert.ok(leaf2.text.includes('완료 항목'));
    assert.ok(!leaf2.inverted);

    // Level 1 branch 2 with identically-named Level 2 stayed distinct & non-inverted
    const ch2 = imported.root.children[1];
    assert.equal(ch2.text, '**2. 제2장 품질보증계획**');
    assert.ok(!ch2.inverted);
    assert.equal(ch2.children[0].text, '**[1.1]** 조직 구조 및 책임');
    assert.equal(ch2.children[0].note, undefined);
    assert.equal(ch2.children[0].children[0].text, '독립 항목 B-1');

    // Verify markdown roundtrip cleanly re-parses back into the exact same tree & inverted flags
    const reparsed = parseMarkdownToMindmap(imported.markdown);
    assert.equal(reparsed.children.length, 2);
    assert.equal(reparsed.children[0].inverted, true);
    assert.equal(reparsed.children[0].children[0].children[0].inverted, true);
    assert.ok(!reparsed.children[1].inverted);
    assert.ok(reparsed.children[0].children[0].note?.includes('상위 Level 2 메모 2줄'));
  }
});
