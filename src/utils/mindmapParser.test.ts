import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMarkdownToMindmap,
  exportMindmapToMarkdown,
  addChildNode,
  addSiblingNode,
  deleteNode,
  updateNodeText,
  reparentNode,
  moveNodeOrder,
  promoteNode,
  demoteNode,
  countNodes,
  searchNodes,
  expandAncestorsOfNodes,
  setAllCollapsed,
} from './mindmapParser.ts';

test('parseMarkdownToMindmap extracts root and branches correctly', () => {
  const md = `# 마인드맵 제목
## 1. 개요
* 항목 1
* 항목 2
## 2. 세부사항
* 항목 3
  * 하위 항목 3-1
`;
  const tree = parseMarkdownToMindmap(md);
  assert.equal(tree.text, '마인드맵 제목');
  assert.equal(tree.level, 0);
  assert.equal(tree.children.length, 2);

  // Check branch 1
  const b1 = tree.children[0];
  assert.equal(b1.text, '1. 개요');
  assert.equal(b1.children.length, 2);
  assert.equal(b1.children[0].text, '항목 1');
  assert.equal(b1.children[1].text, '항목 2');

  // Check branch 2
  const b2 = tree.children[1];
  assert.equal(b2.text, '2. 세부사항');
  assert.equal(b2.children.length, 1);
  assert.equal(b2.children[0].text, '항목 3');
  assert.equal(b2.children[0].children.length, 1);
  assert.equal(b2.children[0].children[0].text, '하위 항목 3-1');
});

test('roundtrip exportMindmapToMarkdown produces valid markdown structure', () => {
  const originalMd = `# 프로젝트 계획
## 기획 단계
* 요구사항 정의
## 개발 단계
* 프론트엔드
* 백엔드
`;
  const tree = parseMarkdownToMindmap(originalMd);
  const exported = exportMindmapToMarkdown(tree);
  assert.ok(exported.includes('# 프로젝트 계획'));
  assert.ok(exported.includes('## 기획 단계'));
  assert.ok(exported.includes('* 요구사항 정의'));
  assert.ok(exported.includes('## 개발 단계'));
  assert.ok(exported.includes('* 프론트엔드'));
});

test('addChildNode and deleteNode work as expected', () => {
  const md = `# 루트
## 대분류
`;
  const tree = parseMarkdownToMindmap(md);
  const branchId = tree.children[0].id;

  const { updatedRoot, newId } = addChildNode(tree, branchId, '새로운 자식 노드');
  assert.equal(updatedRoot.children[0].children.length, 1);
  assert.equal(updatedRoot.children[0].children[0].text, '새로운 자식 노드');

  // Delete node
  const afterDelete = deleteNode(updatedRoot, newId);
  assert.equal(afterDelete.children[0].children.length, 0);
});

test('addSiblingNode inserts adjacent node correctly', () => {
  const md = `# 루트
## 브랜치 A
## 브랜치 C
`;
  const tree = parseMarkdownToMindmap(md);
  const branchAId = tree.children[0].id;

  const { updatedRoot } = addSiblingNode(tree, branchAId, '브랜치 B');
  assert.equal(updatedRoot.children.length, 3);
  assert.equal(updatedRoot.children[0].text, '브랜치 A');
  assert.equal(updatedRoot.children[1].text, '브랜치 B');
  assert.equal(updatedRoot.children[2].text, '브랜치 C');
});

test('moveNodeOrder swaps positions', () => {
  const md = `# 루트
## 1번
## 2번
`;
  const tree = parseMarkdownToMindmap(md);
  const node1Id = tree.children[0].id;

  const movedDown = moveNodeOrder(tree, node1Id, 'down');
  assert.equal(movedDown.children[0].text, '2번');
  assert.equal(movedDown.children[1].text, '1번');
});

test('promoteNode and demoteNode modify hierarchy depth', () => {
  const md = `# 루트
## 부모 A
* 자식 1
* 자식 2
`;
  const tree = parseMarkdownToMindmap(md);
  const child1Id = tree.children[0].children[0].id;
  const child2Id = tree.children[0].children[1].id;

  // Demote child 2 to become child of child 1
  const demoted = demoteNode(tree, child2Id);
  assert.equal(demoted.children[0].children.length, 1);
  assert.equal(demoted.children[0].children[0].children.length, 1);
  assert.equal(demoted.children[0].children[0].children[0].text, '자식 2');

  // Promote child 2 back up
  const promotedChildId = demoted.children[0].children[0].children[0].id;
  const promoted = promoteNode(demoted, promotedChildId);
  assert.equal(promoted.children[0].children.length, 2);
});

test('reparentNode moves node to another branch and prevents circular parentage', () => {
  const md = `# 루트
## 폴더 A
* 파일 1
## 폴더 B
`;
  const tree = parseMarkdownToMindmap(md);
  const file1Id = tree.children[0].children[0].id;
  const folderBId = tree.children[1].id;

  const reparented = reparentNode(tree, file1Id, folderBId);
  assert.equal(reparented.children[0].children.length, 0);
  assert.equal(reparented.children[1].children.length, 1);
  assert.equal(reparented.children[1].children[0].text, '파일 1');

  // Circular check: trying to make Folder A child of File 1 must fail
  const circularAttempt = reparentNode(reparented, folderBId, file1Id);
  assert.equal(circularAttempt.children.length, 2, 'Should not modify tree on circular dependency');
});

test('countNodes calculates total and max depth', () => {
  const md = `# 루트
## 1단
* 2단
  * 3단
`;
  const tree = parseMarkdownToMindmap(md);
  const counts = countNodes(tree);
  assert.equal(counts.total, 4); // root + 1단 + 2단 + 3단
  assert.equal(counts.maxDepth, 3);
});

test('searchNodes finds matching nodes across levels ignoring markdown asterisks and case', () => {
  const md = `# 품질보증 마인드맵
## 1. 개요
* **기준 규격**: KEPIC QAP-1
## 2. 보고서 양식
* **이상상태 보고서 (ANR)** 발행
* [부록 7.3] 이상상태 보고서 (ANR)
`;
  const tree = parseMarkdownToMindmap(md);
  const anrMatches = searchNodes(tree, 'anr');
  assert.equal(anrMatches.length, 2);

  const kepicMatches = searchNodes(tree, 'KEPIC');
  assert.equal(kepicMatches.length, 1);
  assert.ok(kepicMatches[0].text.includes('KEPIC QAP-1'));

  const emptyMatches = searchNodes(tree, '   ');
  assert.equal(emptyMatches.length, 0);
});

test('expandAncestorsOfNodes unfolds collapsed parent branches leading to matched node', () => {
  const md = `# 루트
## 브랜치 1
* 중간 노드
  * 숨겨진 타겟 노드 (TER)
## 브랜치 2
* 다른 노드
`;
  const tree = parseMarkdownToMindmap(md);
  const collapsedTree = setAllCollapsed(tree, true);
  assert.equal(collapsedTree.children[0].collapsed, true);
  assert.equal(collapsedTree.children[0].children[0].collapsed, true);
  assert.equal(collapsedTree.children[1].collapsed, true);

  const matches = searchNodes(collapsedTree, 'TER');
  assert.equal(matches.length, 1);

  const expanded = expandAncestorsOfNodes(
    collapsedTree,
    new Set(matches.map((m) => m.id))
  );

  // Branch 1 and its child should now be unfolded, while Branch 2 remains collapsed
  assert.equal(expanded.children[0].collapsed, false);
  assert.equal(expanded.children[0].children[0].collapsed, false);
  assert.equal(expanded.children[1].collapsed, true);
});

test('analyzeMarkdownStructure returns accurate node and heading statistics for a .md file', async () => {
  const { analyzeMarkdownStructure } = await import('./mindmapParser.ts');
  const md = `# 🧠 아키텍처 설계 마인드맵
## 1. 프론트엔드
### 1.1 컴포넌트 구조
* 리본 툴바
* 마인드맵 캔버스
## 2. 백엔드
* API 라우터
`;
  const analysis = analyzeMarkdownStructure(md);
  assert.equal(analysis.title, '아키텍처 설계 마인드맵');
  assert.equal(analysis.h2Count, 2);
  assert.equal(analysis.h3Count, 1);
  assert.equal(analysis.bulletCount, 3);
  assert.equal(analysis.totalNodes, 7);
  assert.equal(analysis.maxDepth, 3);
});

test('clampStickyNotePosition keeps draggable sticky note inside viewport bounds', async () => {
  const { clampStickyNotePosition } = await import('../components/NodeInspector.tsx');
  // Normal in-bounds coordinate stays unchanged
  const inside = clampStickyNotePosition(320, 180, 1440, 900, 360, 480);
  assert.deepEqual(inside, { x: 320, y: 180 });

  // Negative coordinates clamp to minimum margin (16px)
  const topLeft = clampStickyNotePosition(-50, -20, 1440, 900, 360, 480);
  assert.deepEqual(topLeft, { x: 16, y: 16 });

  // Overflow coordinates clamp to viewport - noteSize - margin
  const bottomRight = clampStickyNotePosition(2000, 1500, 1440, 900, 360, 480);
  assert.deepEqual(bottomRight, {
    x: 1440 - 360 - 16,
    y: 900 - 480 - 16,
  });
});

test('expandToLevel unfolds nodes strictly up to the target level and collapses deeper levels', async () => {
  const { expandToLevel } = await import('./mindmapParser.ts');
  const { computeMindmapLayout } = await import('./mindmapLayout.ts');

  const md = `# 루트 (Lv.0)
## 1. 대분류 (Lv.1)
### 1.1 중분류 (Lv.2)
* 소분류 항목 (Lv.3)
  * 세부 항목 (Lv.4)
## 2. 대분류 B (Lv.1)
* 항목 B-1 (Lv.2)
`;
  const tree = parseMarkdownToMindmap(md);

  // Level 1: only Root (0) and Lv.1 nodes are visible on layout
  const lv1Tree = expandToLevel(tree, 1);
  const lv1Layout = computeMindmapLayout(lv1Tree, 'balanced');
  assert.equal(
    Math.max(...lv1Layout.flatNodes.map((n) => n.node.level)),
    1,
    'Max visible level should be 1 when expandToLevel(tree, 1) is applied'
  );

  // Level 2: Root (0), Lv.1, and Lv.2 nodes are visible; Lv.3+ are collapsed
  const lv2Tree = expandToLevel(lv1Tree, 2);
  const lv2Layout = computeMindmapLayout(lv2Tree, 'balanced');
  assert.equal(
    Math.max(...lv2Layout.flatNodes.map((n) => n.node.level)),
    2,
    'Max visible level should be 2 when expandToLevel(tree, 2) is applied'
  );

  // Level 3: Root (0) through Lv.3 nodes are visible; Lv.4 is collapsed
  const lv3Tree = expandToLevel(lv2Tree, 3);
  const lv3Layout = computeMindmapLayout(lv3Tree, 'balanced');
  assert.equal(
    Math.max(...lv3Layout.flatNodes.map((n) => n.node.level)),
    3,
    'Max visible level should be 3 when expandToLevel(tree, 3) is applied'
  );
});

test('moveOrReorderNode and resolveDropPosition reorder nodes at the same level via drag and drop', async () => {
  const { moveOrReorderNode, resolveDropPosition } = await import('./mindmapParser.ts');

  const md = `# 루트
## 1. 첫 번째 브랜치
* 항목 A
* 항목 B
* 항목 C
## 2. 두 번째 브랜치
## 3. 세 번째 브랜치
`;
  const tree = parseMarkdownToMindmap(md);
  const branch1Id = tree.children[0].id;
  const branch2Id = tree.children[1].id;
  const branch3Id = tree.children[2].id;

  // Dragging branch 1 onto branch 2 (same level, center y=0.5) resolves to 'after'
  const pos1to2 = resolveDropPosition(tree, branch1Id, branch2Id, 0.5);
  assert.equal(pos1to2, 'after');

  const reorderedBranches = moveOrReorderNode(tree, branch1Id, branch2Id, pos1to2);
  assert.deepEqual(
    reorderedBranches.children.map((c) => c.text),
    ['2. 두 번째 브랜치', '1. 첫 번째 브랜치', '3. 세 번째 브랜치']
  );

  // Dragging branch 3 before branch 2 (top zone y=0.15) moves branch 3 to index 0
  const pos3to2 = resolveDropPosition(reorderedBranches, branch3Id, branch2Id, 0.15);
  assert.equal(pos3to2, 'before');
  const reorderedAgain = moveOrReorderNode(reorderedBranches, branch3Id, branch2Id, pos3to2);
  assert.deepEqual(
    reorderedAgain.children.map((c) => c.text),
    ['3. 세 번째 브랜치', '2. 두 번째 브랜치', '1. 첫 번째 브랜치']
  );

  // Reorder Level-2 leaf siblings (항목 C before 항목 A)
  const itemAId = tree.children[0].children[0].id;
  const itemCId = tree.children[0].children[2].id;
  const posCtoA = resolveDropPosition(tree, itemCId, itemAId, 0.5);
  assert.equal(posCtoA, 'before');
  const reorderedLeaves = moveOrReorderNode(tree, itemCId, itemAId, posCtoA);
  assert.deepEqual(
    reorderedLeaves.children[0].children.map((c) => c.text),
    ['항목 C', '항목 A', '항목 B']
  );
});

test('repeated parseMarkdownToMindmap and exportMindmapToMarkdown roundtrips do not multiply "> " prefixes', () => {
  const mdWithRepeatedArrows = `# 루트 주제
> > > 루트 메모

## 1. 하드웨어 품질
* 하드웨어 품질 : IEEE Std 603-2009
  > > > > > > PDD 개발 프로세스에는 하드웨어 및 소프트웨어 개발이 통합되어 있어야 한다.
`;

  let currentMd = mdWithRepeatedArrows;
  for (let i = 0; i < 5; i++) {
    const parsed = parseMarkdownToMindmap(currentMd);
    assert.equal(parsed.note, '루트 메모');
    assert.equal(
      parsed.children[0].children[0].note,
      'PDD 개발 프로세스에는 하드웨어 및 소프트웨어 개발이 통합되어 있어야 한다.'
    );
    currentMd = exportMindmapToMarkdown(parsed);
  }

  assert.ok(!currentMd.includes('> >'), 'Exported markdown must never contain duplicate "> >" prefixes');
  assert.ok(currentMd.includes('  > PDD 개발 프로세스에는 하드웨어 및 소프트웨어 개발이 통합되어 있어야 한다.'));
});

test('findNodeLocationInMarkdown locates exact line and character range for selected node', async () => {
  const { findNodeLocationInMarkdown } = await import('./mindmapParser.ts');
  const md = `# 루트 주제
## 1. 첫 번째 섹션
* 항목 A
  > 항목 A의 상세 메모
## 2. 두 번째 섹션
* 항목 B
`;
  const tree = parseMarkdownToMindmap(md);
  const itemA = tree.children[0].children[0];
  const itemB = tree.children[1].children[0];

  const locA = findNodeLocationInMarkdown(tree, itemA.id, md);
  assert.ok(locA);
  assert.equal(locA.lineIndex, 2);
  assert.equal(locA.endLineIndex, 3); // includes the "> 항목 A의 상세 메모" line
  assert.ok(md.slice(locA.startOffset, locA.endOffset).includes('* 항목 A'));
  assert.ok(md.slice(locA.startOffset, locA.endOffset).includes('> 항목 A의 상세 메모'));

  const locB = findNodeLocationInMarkdown(tree, itemB.id, md);
  assert.ok(locB);
  assert.equal(locB.lineIndex, 5);
  assert.equal(md.slice(locB.startOffset, locB.endOffset), '* 항목 B');
});

test('toggleMarkdownBoldInRange and markdownToBoldHtml handle Ctrl+B bold formatting', async () => {
  const { toggleMarkdownBoldInRange, markdownToBoldHtml } = await import('./mindmapParser.ts');
  const original = 'IEEE Std 603-2009 이외의 추가 요건';
  const bolded = toggleMarkdownBoldInRange(original, 0, 17);
  assert.equal(bolded.text, '**IEEE Std 603-2009** 이외의 추가 요건');

  // Pressing Ctrl+B again on the bolded range unwraps it
  const unbolded = toggleMarkdownBoldInRange(
    bolded.text,
    bolded.selectionStart,
    bolded.selectionEnd
  );
  assert.equal(unbolded.text, original);

  // markdownToBoldHtml converts **...** to <b>...</b>
  assert.equal(
    markdownToBoldHtml('**IEEE Std 603-2009** 이외의 추가 요건'),
    '<b>IEEE Std 603-2009</b> 이외의 추가 요건'
  );
});

test('node attached images register, resolve, and roundtrip cleanly in markdown', async () => {
  const {
    registerNodeImage,
    resolveNodeImageSrc,
    updateNodeText,
  } = await import('./mindmapParser.ts');

  const sampleDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const token = registerNodeImage(sampleDataUrl);
  assert.ok(token.startsWith('ypimg://img_'));
  assert.equal(resolveNodeImageSrc(token), sampleDataUrl);

  const tree = parseMarkdownToMindmap('# 루트\n## 1. 브랜치\n* 항목 1\n');
  const item1Id = tree.children[0].children[0].id;
  const updated = updateNodeText(tree, item1Id, '항목 1', '메모 내용', [sampleDataUrl]);
  const exportedMd = exportMindmapToMarkdown(updated);
  assert.ok(exportedMd.includes(`![첨부 이미지 1](${token})`));

  const reparsed = parseMarkdownToMindmap(exportedMd);
  const reparsedItem = reparsed.children[0].children[0];
  assert.equal(reparsedItem.note, '메모 내용');
  assert.deepEqual(reparsedItem.images, [token]);
  assert.equal(resolveNodeImageSrc(reparsedItem.images![0]), sampleDataUrl);
});

test('resolveRightClickGestureDirection distinguishes horizontal (child) and vertical (sibling) drags', async () => {
  const { resolveRightClickGestureDirection } = await import('./mindmapParser.ts');
  // Small movement below threshold returns null (normal right-click)
  assert.equal(resolveRightClickGestureDirection(5, -4, 24), null);
  // Horizontal movement (right or left) returns 'child'
  assert.equal(resolveRightClickGestureDirection(45, 10, 24), 'child');
  assert.equal(resolveRightClickGestureDirection(-50, -12, 24), 'child');
  // Vertical movement (up or down) returns 'sibling'
  assert.equal(resolveRightClickGestureDirection(8, 48, 24), 'sibling');
  assert.equal(resolveRightClickGestureDirection(-6, -42, 24), 'sibling');
});

test('createYpimgStorage saves attached images into ypimg folder and restores them when loading .md without .last_mindmap.json', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createYpimgStorage } = await import('../../server/app.ts');
  const {
    hydrateImageStore,
    resolveNodeImageSrc,
    parseMarkdownToMindmap,
  } = await import('./mindmapParser.ts');

  const tempExeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ypmind-exe-dir-'));
  try {
    const ypimg = createYpimgStorage(tempExeDir);

    // 1. ypimg folder is created next to YPmind.exe
    assert.ok(fs.existsSync(ypimg.ypimgDir));
    assert.equal(ypimg.ypimgDir, path.join(tempExeDir, 'ypimg'));

    // 2. Save an attached image into ypimg folder
    const sampleDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const token = 'ypimg://img_external_md_restore_test';
    assert.equal(ypimg.saveSingleImageToYpimg(token, sampleDataUrl), true);
    assert.ok(fs.existsSync(path.join(ypimg.ypimgDir, 'img_external_md_restore_test.png')));

    // 3. Even without .last_mindmap.json, readImagesFromYpimgDir reads all images from ypimg/
    assert.equal(fs.existsSync(path.join(tempExeDir, '.last_mindmap.json')), false);
    const restoredStore = ypimg.readImagesFromYpimgDir();
    assert.equal(restoredStore[token], sampleDataUrl);

    // 4. Hydrating IMAGE_STORE from ypimg/ allows loaded .md files to resolve the image
    hydrateImageStore(restoredStore);
    const loadedTree = parseMarkdownToMindmap(
      `# 외부에서 불러온 마인드맵\n## 1. 주제\n* 항목\n  > ![첨부 이미지 1](${token})\n`
    );
    const loadedItem = loadedTree.children[0].children[0];
    assert.deepEqual(loadedItem.images, [token]);
    assert.equal(resolveNodeImageSrc(loadedItem.images![0]), sampleDataUrl);
  } finally {
    fs.rmSync(tempExeDir, { recursive: true, force: true });
  }
});

test('parseMindmapJson parses .last_mindmap.json, standard tree JSON, and raw objects', async () => {
  const { parseMindmapJson } = await import('./mindmapParser.ts');

  // Case 1: .last_mindmap.json format with embedded imageStore
  const lastMindmapJson = JSON.stringify({
    version: '1.0',
    documentTitle: '프로젝트 기획',
    markdown: '# 프로젝트 기획\n## 1. 아키텍처\n* Electron + React\n',
    imageStore: {
      'ypimg://img_test1': 'data:image/png;base64,samplepng',
    },
  });
  const res1 = parseMindmapJson(lastMindmapJson);
  assert.equal(res1.title, '프로젝트 기획');
  assert.ok(res1.markdown.includes('## 1. 아키텍처'));
  assert.equal(res1.root.children.length, 1);
  assert.equal(res1.imageStore?.['ypimg://img_test1'], 'data:image/png;base64,samplepng');

  // Case 2: Tree JSON format ({ text, note, children })
  const treeJson = JSON.stringify({
    title: '시스템 구성도',
    root: {
      text: '시스템 구성도',
      children: [
        {
          text: '프론트엔드',
          children: [{ text: 'React' }, { text: 'Vite' }],
        },
        {
          text: '백엔드',
          children: [{ text: 'Node.js' }],
        },
      ],
    },
  });
  const res2 = parseMindmapJson(treeJson);
  assert.equal(res2.title, '시스템 구성도');
  assert.equal(res2.root.children.length, 2);
  assert.equal(res2.root.children[0].children.length, 2);

  // Case 3: Empty or invalid JSON throws appropriate error
  assert.throws(() => parseMindmapJson(''), /JSON 내용이 비어 있습니다/);
  assert.throws(() => parseMindmapJson('{ invalid json: '), /유효한 JSON 형식이 아닙니다/);
});

test('transferCollapsedStates preserves existing folded branch states when applying markdown changes', async () => {
  const {
    parseMarkdownToMindmap,
    transferCollapsedStates,
    toggleNodeCollapse,
    findMatchingNodeId,
  } = await import('./mindmapParser.ts');

  const originalMd = `# 메인 프로젝트
## 1. 기획 단계
* 요구사항 정의
* 일정 수립
## 2. 개발 단계
* 프론트엔드 개발
* 백엔드 API 구현
## 3. 배포 단계
* CI/CD 파이프라인
`;

  // 1. Parse and collapse branch 1 ("1. 기획 단계") and branch 3 ("3. 배포 단계")
  let tree = parseMarkdownToMindmap(originalMd);
  const branch1Id = tree.children[0].id;
  const branch3Id = tree.children[2].id;
  tree = toggleNodeCollapse(tree, branch1Id); // collapsed = true
  tree = toggleNodeCollapse(tree, branch3Id); // collapsed = true

  assert.equal(tree.children[0].collapsed, true);
  assert.equal(Boolean(tree.children[1].collapsed), false);
  assert.equal(tree.children[2].collapsed, true);

  // 2. User edits markdown in editor (e.g. modifies branch 2 text & adds an item to branch 1)
  const modifiedMd = `# 메인 프로젝트
## 1. 기획 단계
* 요구사항 정의 (완료)
* 일정 수립
* 예산 확정
## 2. 개발 단계 (진행 중)
* 프론트엔드 개발
* 백엔드 API 구현
## 3. 배포 단계
* CI/CD 파이프라인
`;

  const newParsed = parseMarkdownToMindmap(modifiedMd);
  // Default newly parsed nodes are uncollapsed
  assert.equal(Boolean(newParsed.children[0].collapsed), false);
  assert.equal(Boolean(newParsed.children[2].collapsed), false);

  // 3. transferCollapsedStates restores existing collapsed state for matching paths/nodes
  const preserved = transferCollapsedStates(tree, newParsed);
  assert.equal(preserved.children[0].collapsed, true, 'Branch 1 must maintain collapsed: true');
  assert.equal(Boolean(preserved.children[1].collapsed), false, 'Branch 2 remains expanded');
  assert.equal(preserved.children[2].collapsed, true, 'Branch 3 must maintain collapsed: true');

  // 4. findMatchingNodeId accurately tracks selected node
  const activeSelectedId = tree.children[1].children[0].id; // "프론트엔드 개발"
  const matchedId = findMatchingNodeId(tree, activeSelectedId, preserved);
  assert.ok(matchedId);
  const matchedNode = preserved.children[1].children[0];
  assert.equal(matchedId, matchedNode.id);
  assert.equal(matchedNode.text, '프론트엔드 개발');
});

test('calculateFittedImageModal calculates tightly fitted modal dimensions for wide, tall, and small images', async () => {
  const { calculateFittedImageModal } = await import('../components/NodeInspector.tsx');

  // Case 1: Large landscape image (1920x1080) on 1440x900 viewport
  const landscape = calculateFittedImageModal(1920, 1080, 1440, 900);
  assert.ok(landscape.width <= 1440 * 0.9 + 2, 'Must not exceed 90% viewport width');
  assert.ok(landscape.height <= 900 * 0.88 + 2, 'Must not exceed 88% viewport height');
  assert.ok(landscape.width > 1000, 'Wide image modal should be wide');
  assert.ok(landscape.x >= 16, 'x position must have margin from edge');
  assert.ok(landscape.y >= 16, 'y position must have margin from edge');

  // Case 2: Tall portrait image (600x1200) on 1440x900 viewport
  const portrait = calculateFittedImageModal(600, 1200, 1440, 900);
  assert.ok(portrait.height > portrait.width, 'Portrait image modal must be taller than wide');
  assert.ok(portrait.width < 600, 'Portrait image width should fit tightly without wide empty letterboxing');

  // Case 3: Small icon/image (150x100)
  const small = calculateFittedImageModal(150, 100, 1440, 900);
  assert.equal(small.width, 380, 'Small image modal width clamps to minimum 380px for toolbar controls');
  assert.equal(small.height, 280, 'Small image modal height clamps to minimum 280px');
});

test('toggleMarkdownStrikethroughInRange and markdownToBoldHtml handle Ctrl+5 strikethrough formatting', async () => {
  const { toggleMarkdownStrikethroughInRange, markdownToBoldHtml } = await import('./mindmapParser.ts');
  const original = '기존 요구사항 제외';
  const struck = toggleMarkdownStrikethroughInRange(original, 3, 7);
  assert.equal(struck.text, '기존 ~~요구사항~~ 제외');

  // Calling again on the same inner selection toggles strikethrough off
  const unstruck = toggleMarkdownStrikethroughInRange(
    struck.text,
    struck.selectionStart + 2,
    struck.selectionEnd - 2
  );
  assert.equal(unstruck.text, original);

  // markdownToBoldHtml converts ~~...~~ to <s>...</s>
  assert.equal(
    markdownToBoldHtml('기존 ~~요구사항~~ 제외'),
    '기존 <s>요구사항</s> 제외'
  );
});

test('toggleNodeInverted toggles inverted flag and persists via Markdown export/parse', async () => {
  const {
    parseMarkdownToMindmap,
    exportMindmapToMarkdown,
    toggleNodeInverted,
  } = await import('./mindmapParser.ts');

  const tree = parseMarkdownToMindmap('# 루트\n## 1. 브랜치\n* 강조 노드\n');
  const targetId = tree.children[0].children[0].id;

  const invertedTree = toggleNodeInverted(tree, targetId);
  assert.equal(invertedTree.children[0].children[0].inverted, true);

  const md = exportMindmapToMarkdown(invertedTree);
  assert.ok(md.includes('<!-- ypmind:inverted -->'));

  const reparsed = parseMarkdownToMindmap(md);
  assert.equal(reparsed.children[0].children[0].inverted, true);
  assert.equal(reparsed.children[0].children[0].note, undefined);

  const toggledBack = toggleNodeInverted(reparsed, reparsed.children[0].children[0].id);
  assert.equal(toggledBack.children[0].children[0].inverted, false);
});

test('toggleNodeStrikethrough toggles strikethrough on selected node text', async () => {
  const {
    parseMarkdownToMindmap,
    toggleNodeStrikethrough,
  } = await import('./mindmapParser.ts');

  const tree = parseMarkdownToMindmap('# 루트\n## 1. 브랜치\n* 완료된 항목\n');
  const targetId = tree.children[0].children[0].id;

  const struckTree = toggleNodeStrikethrough(tree, targetId);
  assert.equal(struckTree.children[0].children[0].text, '~~완료된 항목~~');

  const unstruckTree = toggleNodeStrikethrough(struckTree, targetId);
  assert.equal(unstruckTree.children[0].children[0].text, '완료된 항목');
});

test('leaf node schedule (startDate and workingDays) automatically computes earliest startDate and sum of workingDays for multi-level ancestors and roundtrips in Markdown', async () => {
  const {
    parseMarkdownToMindmap,
    exportMindmapToMarkdown,
    updateNodeText,
    getNodeScheduleInfo,
  } = await import('./mindmapParser.ts');

  const md = `# 최상위 프로젝트
## 1. 제어기 개발
### 1.1 하드웨어 설계
* 회로 설계
* 아트웍 및 PCB 제작
### 1.2 펌웨어 개발
* 부트로더 구현
## 2. 검증 시험
* 환경 시험
`;

  let tree = parseMarkdownToMindmap(md);
  const leaf1 = tree.children[0].children[0].children[0]; // 회로 설계
  const leaf2 = tree.children[0].children[0].children[1]; // 아트웍 및 PCB 제작
  const leaf3 = tree.children[0].children[1].children[0]; // 부트로더 구현
  const leaf4 = tree.children[1].children[0]; // 환경 시험

  tree = updateNodeText(tree, leaf1.id, leaf1.text, undefined, undefined, {
    startDate: '2026-07-20',
    workingDays: 5,
  });
  tree = updateNodeText(tree, leaf2.id, leaf2.text, undefined, undefined, {
    startDate: '2026-07-06',
    workingDays: 10,
  });
  tree = updateNodeText(tree, leaf3.id, leaf3.text, undefined, undefined, {
    startDate: '2026-08-03',
    workingDays: 8,
  });
  tree = updateNodeText(tree, leaf4.id, leaf4.text, undefined, undefined, {
    startDate: '2026-09-07',
    workingDays: 4,
  });

  // Check leaf nodes also have schedule summary synced into node.note
  const updatedLeaf1 = tree.children[0].children[0].children[0];
  const updatedLeaf2 = tree.children[0].children[0].children[1];
  assert.equal(updatedLeaf1.endDate, '2026-07-24');
  assert.equal(updatedLeaf1.note, '2026-07-20 ~ 2026-07-24 • 5일');
  assert.equal(updatedLeaf2.endDate, '2026-07-17');
  assert.equal(updatedLeaf2.note, '2026-07-06 ~ 2026-07-17 • 10일');

  // Check intermediate node 1.1 하드웨어 설계 (min: 2026-07-06, endDate: 2026-07-24, sum: 5 + 10 = 15)
  const hwSubBranch = tree.children[0].children[0];
  const hwSched = getNodeScheduleInfo(hwSubBranch);
  assert.equal(hwSched.isLeaf, false);
  assert.equal(hwSched.startDate, '2026-07-06');
  assert.equal(hwSched.endDate, '2026-07-24');
  assert.equal(hwSched.workingDays, 15);
  assert.equal(hwSubBranch.startDate, '2026-07-06');
  assert.equal(hwSubBranch.endDate, '2026-07-24');
  assert.equal(hwSubBranch.workingDays, 15);
  assert.equal(hwSubBranch.note, '2026-07-06 ~ 2026-07-24 • 15일');

  // Check level 1 branch 1. 제어기 개발 (min: 2026-07-06, endDate: 2026-08-03 + 8 workingDays = 2026-08-12, sum: 15 + 8 = 23)
  const devBranch = tree.children[0];
  assert.equal(devBranch.startDate, '2026-07-06');
  assert.equal(devBranch.endDate, '2026-08-12');
  assert.equal(devBranch.workingDays, 23);
  assert.equal(devBranch.note, '2026-07-06 ~ 2026-08-12 • 23일');

  // Check Root node (min: 2026-07-06, endDate: 2026-09-07 + 4 workingDays = 2026-09-10, sum: 23 + 4 = 27)
  assert.equal(tree.startDate, '2026-07-06');
  assert.equal(tree.endDate, '2026-09-10');
  assert.equal(tree.workingDays, 27);
  assert.equal(tree.note, '2026-07-06 ~ 2026-09-10 • 27일');

  // Roundtrip via Markdown
  const exported = exportMindmapToMarkdown(tree);
  assert.ok(exported.includes('<!-- ypmind:schedule startDate=2026-07-20 workingDays=5 -->'));
  const reparsed = parseMarkdownToMindmap(exported);
  assert.equal(reparsed.startDate, '2026-07-06');
  assert.equal(reparsed.endDate, '2026-09-10');
  assert.equal(reparsed.workingDays, 27);
  assert.equal(reparsed.note, '2026-07-06 ~ 2026-09-10 • 27일');
  assert.equal(reparsed.children[0].startDate, '2026-07-06');
  assert.equal(reparsed.children[0].endDate, '2026-08-12');
  assert.equal(reparsed.children[0].workingDays, 23);
  assert.equal(reparsed.children[0].note, '2026-07-06 ~ 2026-08-12 • 23일');
  assert.equal(reparsed.children[0].children[0].startDate, '2026-07-06');
  assert.equal(reparsed.children[0].children[0].endDate, '2026-07-24');
  assert.equal(reparsed.children[0].children[0].workingDays, 15);
  assert.equal(reparsed.children[0].children[0].note, '2026-07-06 ~ 2026-07-24 • 15일');

  // Verify that a leaf node with startDate but workingDays = 0 or undefined does NOT get auto schedule note
  let partialTree = parseMarkdownToMindmap(`# 루트\n## 브랜치\n* 작업 A\n`);
  const partialLeaf = partialTree.children[0].children[0];
  partialTree = updateNodeText(
    partialTree,
    partialLeaf.id,
    partialLeaf.text,
    undefined,
    undefined,
    { startDate: '2026-10-05', workingDays: undefined }
  );
  assert.equal(partialTree.children[0].children[0].note, undefined);
  assert.equal(partialTree.children[0].note, undefined);
  assert.equal(partialTree.note, undefined);

  partialTree = updateNodeText(
    partialTree,
    partialLeaf.id,
    partialLeaf.text,
    undefined,
    undefined,
    { startDate: '2026-10-05', workingDays: 0 }
  );
  assert.equal(partialTree.children[0].children[0].note, undefined);
  assert.equal(partialTree.children[0].note, undefined);
  assert.equal(partialTree.note, undefined);
});

test('findNearestVisibleNodeId returns visible target, nearest collapsed ancestor, or root fallback', async () => {
  const {
    parseMarkdownToMindmap,
    toggleNodeCollapse,
    setAllCollapsed,
    findNearestVisibleNodeId,
  } = await import('./mindmapParser.ts');

  const md = `# 루트
## 1. 브랜치 A
### 1.1 서브 브랜치 A-1
* 리프 노드 A-1-1
## 2. 브랜치 B
`;
  const tree = parseMarkdownToMindmap(md);
  const branchA = tree.children[0];
  const subBranchA1 = branchA.children[0];
  const leafA11 = subBranchA1.children[0];

  // 1. When all expanded, returns the node's own ID
  assert.equal(findNearestVisibleNodeId(tree, leafA11.id), leafA11.id);

  // 2. When subBranchA1 is collapsed, leafA11 is hidden -> returns subBranchA1.id (nearest visible ancestor)
  const collapsedSub = toggleNodeCollapse(tree, subBranchA1.id);
  assert.equal(findNearestVisibleNodeId(collapsedSub, leafA11.id), subBranchA1.id);

  // 3. When all branches are collapsed, leafA11 and subBranchA1 resolve to branchA.id (Level 1 visible branch)
  const collapsedAll = setAllCollapsed(tree, true);
  assert.equal(findNearestVisibleNodeId(collapsedAll, leafA11.id), branchA.id);
  assert.equal(findNearestVisibleNodeId(collapsedAll, subBranchA1.id), branchA.id);

  // 4. When targetId is null or not found in tree, falls back to root.id
  assert.equal(findNearestVisibleNodeId(collapsedAll, null), collapsedAll.id);
  assert.equal(findNearestVisibleNodeId(collapsedAll, 'non_existent_node_id'), collapsedAll.id);
});

test('getOverdueLeafNodeIds and isOverdueIncompleteLeaf detect only overdue, non-strikethrough leaf nodes', async () => {
  const {
    parseMarkdownToMindmap,
    updateNodeText,
    toggleNodeStrikethrough,
    getOverdueLeafNodeIds,
    isOverdueIncompleteLeaf,
  } = await import('./mindmapParser.ts');

  const md = `# 프로젝트
## 1. 진행 중 파트
* 지난 일정 미완료 항목
* ~~지난 일정 취소선 완료 항목~~
* 오늘 종료 예정 항목
* 미래 일정 항목
* 일정 미지정 항목
## ~~2. 완료된 상위 파트~~
* 상위 완료로 제외될 지난 일정 항목
`;
  let tree = parseMarkdownToMindmap(md);
  const branch1 = tree.children[0];
  const overdueLeaf = branch1.children[0];
  const completedLeaf = branch1.children[1];
  const dueTodayLeaf = branch1.children[2];
  const futureLeaf = branch1.children[3];
  const unscheduledLeaf = branch1.children[4];
  const ancestorCompletedLeaf = tree.children[1].children[0];

  // Reference date: 2026-12-04 (Friday)
  const refDate = '2026-12-04';

  // Ends 2026-11-27 (< 2026-12-04) -> OVERDUE
  tree = updateNodeText(tree, overdueLeaf.id, overdueLeaf.text, undefined, undefined, {
    startDate: '2026-11-23',
    workingDays: 5,
  });
  // Ends 2026-11-27 (< 2026-12-04), but has strikethrough -> NOT overdue
  tree = updateNodeText(tree, completedLeaf.id, completedLeaf.text, undefined, undefined, {
    startDate: '2026-11-23',
    workingDays: 5,
  });
  // Ends 2026-12-04 (=== 2026-12-04) -> NOT overdue yet
  tree = updateNodeText(tree, dueTodayLeaf.id, dueTodayLeaf.text, undefined, undefined, {
    startDate: '2026-11-30',
    workingDays: 5,
  });
  // Ends 2026-12-11 (> 2026-12-04) -> NOT overdue
  tree = updateNodeText(tree, futureLeaf.id, futureLeaf.text, undefined, undefined, {
    startDate: '2026-12-07',
    workingDays: 5,
  });
  // Ends 2026-11-20 (< 2026-12-04), but ancestor has strikethrough -> NOT overdue
  tree = updateNodeText(
    tree,
    ancestorCompletedLeaf.id,
    ancestorCompletedLeaf.text,
    undefined,
    undefined,
    {
      startDate: '2026-11-16',
      workingDays: 5,
    }
  );

  const overdueIds = getOverdueLeafNodeIds(tree, refDate);
  assert.equal(overdueIds.size, 1);
  assert.equal(overdueIds.has(overdueLeaf.id), true);
  assert.equal(overdueIds.has(completedLeaf.id), false);
  assert.equal(overdueIds.has(dueTodayLeaf.id), false);
  assert.equal(overdueIds.has(futureLeaf.id), false);
  assert.equal(overdueIds.has(unscheduledLeaf.id), false);
  assert.equal(overdueIds.has(ancestorCompletedLeaf.id), false);
  // Non-leaf parents must NEVER be marked overdue even if children are overdue
  assert.equal(overdueIds.has(tree.id), false);
  assert.equal(overdueIds.has(branch1.id), false);
  assert.equal(isOverdueIncompleteLeaf(tree.children[0], { referenceDate: refDate }), false);

  // Toggling strikethrough on the overdue leaf immediately clears its overdue status
  const resolvedTree = toggleNodeStrikethrough(tree, overdueLeaf.id);
  assert.equal(getOverdueLeafNodeIds(resolvedTree, refDate).size, 0);
});








