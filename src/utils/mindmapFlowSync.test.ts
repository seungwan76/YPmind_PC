import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseMarkdownToMindmap,
  calculateWorkingDaysBetween,
  calculateWorkingEndDate,
  isStrikethroughText,
  getOverdueLeafNodeIds,
} from './mindmapParser.ts';
import { exportMindmapToFlowJson } from './mindmapExporters.ts';
import {
  isFlowExportJson,
  parseFlowExportJson,
  applyFlowJsonToMindmap,
  splitFlowTaskTitle,
} from './mindmapFlowSync.ts';

test('calculateWorkingDaysBetween is the inverse of calculateWorkingEndDate across multi-week schedules', () => {
  assert.equal(calculateWorkingDaysBetween('2026-11-16', '2026-11-20'), 5);
  assert.equal(calculateWorkingDaysBetween('2026-11-30', '2026-12-11'), 10);
  assert.equal(calculateWorkingDaysBetween('2026-11-30', '2026-12-18'), 15);
  assert.equal(calculateWorkingDaysBetween('2026-07-06', '2026-07-31'), 20);
  assert.equal(calculateWorkingDaysBetween('2026-11-16', '2026-11-16'), 1);
  // Round-trip check
  for (const days of [1, 3, 5, 10, 15, 20]) {
    const end = calculateWorkingEndDate('2026-11-16', days);
    assert.equal(calculateWorkingDaysBetween('2026-11-16', end), days);
  }
});

test('isFlowExportJson distinguishes Flow JSON from YPmind structured/.last_mindmap JSON', () => {
  assert.equal(
    isFlowExportJson({ members: [], weeks: [], tasks: [] }),
    true
  );
  assert.equal(
    isFlowExportJson({ markdown: '# 루트\n## 항목', documentTitle: '테스트' }),
    false
  );
  assert.equal(
    isFlowExportJson({
      format: 'YPmind-Mindmap-JSON',
      root: { id: 'r', text: '루트', children: [] },
    }),
    false
  );
  assert.equal(isFlowExportJson('not json'), false);
});

test('splitFlowTaskTitle extracts optional [parentTitle] prefix and task body', () => {
  assert.deepEqual(
    splitFlowTaskTitle('[BaseLine(2차)(Pri.1)] RTM 작성'),
    { prefixParent: 'BaseLine(2차)(Pri.1)', body: 'RTM 작성' }
  );
  assert.deepEqual(
    splitFlowTaskTitle('[개발 환경 구축 (Pri.3)] 동적 단위 툴(유니티) 세팅'),
    {
      prefixParent: '개발 환경 구축 (Pri.3)',
      body: '동적 단위 툴(유니티) 세팅',
    }
  );
  assert.deepEqual(splitFlowTaskTitle('원자력품질팀 감사 대응(Pri.1)'), {
    prefixParent: '',
    body: '원자력품질팀 감사 대응(Pri.1)',
  });
});

test('applyFlowJsonToMindmap applies completion, schedule edits, reopening, bold preservation, and new tasks cleanly', () => {
  const md = `# 최지훈 업무리스트
## BaseLine(2차)(Pri.1)
> 12월 11일 까지 완료 예정
* TAG 작성
  > <!-- ypmind:schedule startDate=2026-11-16 workingDays=5 -->
* **RTM 작성**
  > <!-- ypmind:schedule startDate=2026-11-30 workingDays=10 -->
## 원자력품질팀 감사 대응(Pri.1)
> 12월 셋째 주 예정
> <!-- ypmind:schedule startDate=2026-11-30 workingDays=15 -->
## 개발 환경 구축 (Pri.3)
* ~~동적 단위 툴(유니티) 세팅~~
  > <!-- ypmind:schedule startDate=2026-11-16 workingDays=5 -->
`;
  const root = parseMarkdownToMindmap(md);
  const exported = JSON.parse(exportMindmapToFlowJson(root, { documentTitle: '최지훈 업무리스트' }));

  // Simulate edits made in PMBOK Flow:
  // 1. TAG 작성 -> reschedule from 2026-11-16 (5d) to 2026-11-23 ~ 2026-12-04 (10d)
  exported.tasks[0].startDate = '2026-11-23';
  exported.tasks[0].endDate = '2026-12-04';
  // 2. **RTM 작성** -> mark completed: true
  exported.tasks[1].completed = true;
  // 3. 원자력품질팀 감사 대응(Pri.1) -> unchanged
  // 4. 동적 단위 툴(유니티) 세팅 -> reopen (completed: false)
  exported.tasks[3].completed = false;
  // 5. Add a brand-new task under existing parent BaseLine(2차)(Pri.1)
  exported.tasks.push({
    id: 'newtask01',
    memberId: exported.members[0].id,
    weekId: exported.weeks[0].id,
    order: 5,
    title: '[BaseLine(2차)(Pri.1)] 신규 검증 항목',
    completed: false,
    startDate: '2026-12-07',
    endDate: '2026-12-11',
  });

  const result = applyFlowJsonToMindmap(root, exported, {
    addUnmatchedTasks: true,
  });

  assert.equal(result.totalTasks, 5);
  assert.equal(result.updatedCount, 3);
  assert.equal(result.addedCount, 1);
  assert.equal(result.unchangedCount, 1);
  assert.equal(result.unmatchedCount, 0);

  const baseline = result.updatedRoot.children[0];
  // 1. TAG 작성 schedule updated
  assert.equal(baseline.children[0].startDate, '2026-11-23');
  assert.equal(baseline.children[0].workingDays, 10);
  assert.equal(baseline.children[0].endDate, '2026-12-04');
  // 2. **RTM 작성** completed with strikethrough while keeping bold
  assert.equal(isStrikethroughText(baseline.children[1].text), true);
  assert.ok(baseline.children[1].text.includes('**RTM 작성**'));
  // 5. New leaf added under BaseLine(2차)(Pri.1)
  assert.equal(baseline.children.length, 3);
  assert.equal(baseline.children[2].text, '신규 검증 항목');
  assert.equal(baseline.children[2].startDate, '2026-12-07');
  assert.equal(baseline.children[2].workingDays, 5);
  assert.equal(baseline.children[2].endDate, '2026-12-11');

  // 4. 동적 단위 툴(유니티) 세팅 reopened (strikethrough removed)
  const devEnv = result.updatedRoot.children[2];
  assert.equal(isStrikethroughText(devEnv.children[0].text), false);
  assert.equal(devEnv.children[0].text, '동적 단위 툴(유니티) 세팅');

  // Ancestor schedule summary rolled up automatically:
  // BaseLine workingDays = 10 (TAG) + 10 (RTM) + 5 (신규) = 25
  assert.equal(baseline.workingDays, 25);
  assert.equal(baseline.startDate, '2026-11-23');
  assert.equal(baseline.endDate, '2026-12-11');

  // Markdown output contains updated strikethrough & schedule comments cleanly
  assert.ok(result.markdown.includes('~~**RTM 작성**~~'));
  assert.ok(result.markdown.includes('* 동적 단위 툴(유니티) 세팅'));
  assert.ok(result.markdown.includes('* 신규 검증 항목'));
  assert.ok(
    result.markdown.includes('<!-- ypmind:schedule startDate=2026-11-23 workingDays=10 -->')
  );
  // Original non-schedule memo preserved
  assert.ok(result.markdown.includes('12월 11일 까지 완료 예정'));
});

test('applyFlowJsonToMindmap accurately syncs real sample release/2026.11.11_업무리스트_최지훈.md with default_flow_최지훈 업무리스트_modify.json', () => {
  const mdPath = path.resolve('release', '2026.11.11_업무리스트_최지훈.md');
  const flowModifyPath = path.resolve(
    'release',
    'default_flow_최지훈 업무리스트_modify.json'
  );
  if (!fs.existsSync(mdPath) || !fs.existsSync(flowModifyPath)) {
    return;
  }

  const rawMd = fs.readFileSync(mdPath, 'utf-8');
  const rawFlowJson = fs.readFileSync(flowModifyPath, 'utf-8');
  assert.equal(isFlowExportJson(rawFlowJson), true);

  const root = parseMarkdownToMindmap(rawMd);
  const result = applyFlowJsonToMindmap(root, rawFlowJson, {
    addUnmatchedTasks: false,
  });

  // 4 tasks in sample: 2 updated (RTM 작성, 동적 단위 툴(유니티) 세팅), 2 unchanged (TAG 작성, 원자력품질팀 감사 대응)
  assert.equal(result.totalTasks, 4);
  assert.equal(result.updatedCount, 2);
  assert.equal(result.unchangedCount, 2);
  assert.equal(result.addedCount, 0);
  assert.equal(result.unmatchedCount, 0);

  // Verify the exact 2 updated leaf nodes now have strikethrough
  const baseline = result.updatedRoot.children[0];
  assert.equal(baseline.children[0].text, 'TAG 작성');
  assert.equal(baseline.children[1].text, '~~RTM 작성~~');

  const audit = result.updatedRoot.children[1];
  assert.equal(audit.text, '원자력품질팀 감사 대응(Pri.1)');

  const devEnv = result.updatedRoot.children[2];
  assert.equal(devEnv.children[1].text, '~~동적 단위 툴(유니티) 세팅~~');

  // Verify overdue check on 2026-12-12: only TAG 작성 remains overdue after sync!
  const overdueAfter = getOverdueLeafNodeIds(result.updatedRoot, '2026-12-12');
  assert.equal(overdueAfter.size, 1);
  assert.equal(overdueAfter.has(baseline.children[0].id), true);
  assert.equal(overdueAfter.has(baseline.children[1].id), false);
  assert.equal(overdueAfter.has(devEnv.children[1].id), false);

  // Re-parsing exported markdown preserves the exact synced result
  const reparsed = parseMarkdownToMindmap(result.markdown);
  assert.equal(reparsed.children[0].children[1].text, '~~RTM 작성~~');
  assert.equal(reparsed.children[2].children[1].text, '~~동적 단위 툴(유니티) 세팅~~');
});

test('applyFlowJsonToMindmap filters by matching member when Flow JSON contains multiple members', () => {
  const md = `# 최지훈
## 1. 안전등급 제어기기
* TR 107330 매트릭스 테이블 작성
  > <!-- ypmind:schedule startDate=2026-07-06 workingDays=5 -->
`;
  const root = parseMarkdownToMindmap(md);
  const multiMemberFlow = {
    members: [
      { id: 'm1', name: '최지훈' },
      { id: 'm2', name: '김철수' },
    ],
    weeks: [{ id: 'w1', name: '7월 1주차\n(07.06 ~ 07.10)' }],
    tasks: [
      {
        id: 't1',
        memberId: 'm1',
        weekId: 'w1',
        order: 0,
        title: '[1. 안전등급 제어기기] TR 107330 매트릭스 테이블 작성',
        completed: true,
        startDate: '2026-07-06',
        endDate: '2026-07-10',
      },
      {
        id: 't2',
        memberId: 'm2',
        weekId: 'w1',
        order: 0,
        title: '[타인 업무] 다른 팀원 작업',
        completed: false,
        startDate: '2026-07-06',
        endDate: '2026-07-10',
      },
    ],
  };

  const parsed = parseFlowExportJson(multiMemberFlow);
  const res = applyFlowJsonToMindmap(root, parsed);
  assert.equal(res.selectedMemberId, 'm1');
  assert.equal(res.totalTasks, 1);
  assert.equal(res.updatedCount, 1);
  assert.equal(res.addedCount, 0);
  assert.equal(
    res.updatedRoot.children[0].children[0].text,
    '~~TR 107330 매트릭스 테이블 작성~~'
  );
});
