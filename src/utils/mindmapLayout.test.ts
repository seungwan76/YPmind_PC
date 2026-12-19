import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownToMindmap } from './mindmapParser.ts';
import {
  computeMindmapLayout,
  findOverlappingNodePairs,
  measureNodeDimensions,
} from './mindmapLayout.ts';

const SAMPLE_COMPLEX_MD = `# 🧠 소프트웨어 품질보증 절차서 (IL-NQAP-0303) 마인드맵

## 1. 개요 (Overview)
* **목적**: 원자력 시설 컴퓨터 SW 신뢰성 확보 (요구사항 만족 설계 및 검증)
* **적용 범위**: 원자력 시설의 설계, 건설, 운전, 유지보수 등에 적용되는 SW 개발 및 관리
* **기준 규격**: KEPIC QAP-1 (설계관리), KEPIC QAP-2 (원자력시설용 컴퓨터 SW 품질보증요건) 등
* **SW 생명주기 (Lifecycle)**: 계획 ➔ 요건 ➔ 설계 ➔ 구현 ➔ 통합 ➔ 검증 ➔ 운영 및 유지보수 ➔ 폐기

## 2. 역할과 책임 (Roles & Responsibilities)
* **품질보증팀장**: SW 품질보증 전반적 감사
* **SW 연구개발팀장**: SW 전 과정 검토/승인, 방침/계획서 수립, 불일치사항/형상관리 확인
* **SW 연구개발 담당자**: SW 개발 및 QA 절차 이행, 프로세스 전반 형상관리 수행
* **SW 확인 및 검증 담당자**: 철저하게 설계에 참여하지 않은 독립적인 인원으로 구성되어 V&V 수행

## 3. 핵심 업무 절차 (Business Procedures)
### 3.1 일반 원칙
* 양방향 추적성 보장 및 문서화 관리
* **독립성**: 설계 문서 검토 및 확인(V&V)은 설계를 수행하지 않은 자 또는 제3자 조직이 수행

### 3.2 단계별 수행 업무 (생명주기별)
* **계획 수립 (Planning)**:
  * 출력물: 11종의 계획서 (SW 관리, 개발, 통합, 설치, QA, 유지보수, 교육, 운전, 배포, 위험관리)
* **요건 (Requirements)**:
  * 활동: 기능, 성능, 인터페이스, 보안 등 분석
  * 출력물: SW 요구사항 명세서

## 4. 기록 관리 및 양식 (Records & Forms)
* **문서 보존**: 비영구보존 품질보증기록으로 분류되며, 효력 상실 후 3년 보관
* **주요 사용 양식**:
  * [부록 7.1] SW 설계 출력문서 (갑/을)
  * [부록 7.2] 시험부적합사항 보고서 (TER)
  * [부록 7.3] 이상상태 보고서 (ANR)
`;

test('computeMindmapLayout in tree mode produces zero overlapping nodes', () => {
  const root = parseMarkdownToMindmap(SAMPLE_COMPLEX_MD);
  const { flatNodes, connections, bounds } = computeMindmapLayout(root, 'tree');

  assert.ok(flatNodes.length > 20, 'Should position all nodes');
  assert.equal(connections.length, flatNodes.length - 1, 'Every non-root node has 1 connection');
  assert.ok(bounds.width > 400 && bounds.height > 400, 'Bounds are computed accurately');

  const overlaps = findOverlappingNodePairs(flatNodes, 4);
  assert.equal(overlaps.length, 0, 'No two nodes should overlap in tree mode');
});

test('computeMindmapLayout in balanced mode distributes branches left and right without overlap', () => {
  const root = parseMarkdownToMindmap(SAMPLE_COMPLEX_MD);
  const { flatNodes, rootItem } = computeMindmapLayout(root, 'balanced');

  const leftNodes = flatNodes.filter((n) => !n.isRoot && n.direction === 'left');
  const rightNodes = flatNodes.filter((n) => !n.isRoot && n.direction === 'right');

  assert.ok(leftNodes.length > 0, 'Should have nodes positioned on the left of root');
  assert.ok(rightNodes.length > 0, 'Should have nodes positioned on the right of root');

  for (const lNode of leftNodes) {
    assert.ok(
      lNode.x + lNode.width <= rootItem.x,
      'Left branch nodes must be strictly to the left of root'
    );
  }
  for (const rNode of rightNodes) {
    assert.ok(
      rNode.x >= rootItem.x + rootItem.width,
      'Right branch nodes must be strictly to the right of root'
    );
  }

  const overlaps = findOverlappingNodePairs(flatNodes, 4);
  assert.equal(overlaps.length, 0, 'No two nodes should overlap in balanced mode');
});

test('measureNodeDimensions scales height when long Korean text wraps across lines', () => {
  const shortNode = {
    id: 'n1',
    text: '짧은 제목',
    level: 2,
    children: [],
  };
  const longNode = {
    id: 'n2',
    text: '원자력 시설의 설계, 건설, 운전, 유지보수 등에 적용되는 컴퓨터 소프트웨어 개발 및 품질보증 절차',
    level: 2,
    children: [],
  };

  const shortDim = measureNodeDimensions(shortNode, false);
  const longDim = measureNodeDimensions(longNode, false);

  assert.ok(longDim.textLines > shortDim.textLines, 'Long text should wrap into multiple lines');
  assert.ok(longDim.height > shortDim.height, 'Multi-line node should have taller height');

  // Verify very long paragraph (5+ lines) is not capped at 4 lines and dynamically scales height
  const veryLongNode = {
    id: 'n3',
    text: '소프트웨어 형상관리(Configuration Management)는 소프트웨어 생명주기 전 과정에 걸쳐 생성되는 모든 산출물(요구사항 명세서, 설계 문서, 소스코드, 테스트 케이스, 운영 매뉴얼 등)의 변경 사항을 체계적으로 식별, 통제, 기록 및 감사하여 무결성과 추적성을 유지하는 핵심 품질보증 활동입니다.',
    level: 2,
    children: [],
  };
  const veryLongDim = measureNodeDimensions(veryLongNode, false);
  assert.ok(
    veryLongDim.textLines >= 5,
    `Very long node text should wrap into >= 5 lines without 4-line cap, got ${veryLongDim.textLines}`
  );
  assert.ok(
    veryLongDim.height > longDim.height + 20,
    'Very long node height should dynamically grow beyond 4-line height'
  );
});

test('single-child nodes (no siblings, y1 === y2) receive valid non-white branch connector colors', () => {
  const root = parseMarkdownToMindmap(SAMPLE_COMPLEX_MD);
  const { connections } = computeMindmapLayout(root, 'balanced');

  const horizontalConnections = connections.filter((c) => c.y1 === c.y2);
  assert.ok(
    horizontalConnections.length > 0,
    'Sample mindmap contains single-child nodes with horizontal connection lines'
  );

  for (const conn of horizontalConnections) {
    assert.ok(
      conn.color && conn.color.toLowerCase() !== '#ffffff',
      `Single-child connector ${conn.id} must have a visible branch color, got ${conn.color}`
    );
  }
});

