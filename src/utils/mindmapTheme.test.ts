import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownToMindmap } from './mindmapParser.ts';
import {
  MINDMAP_THEMES,
  THEME_LIST,
  getThemeConfig,
  applyThemePaletteToTree,
} from './mindmapTheme.ts';

const SAMPLE_MD = `# 프로젝트 마인드맵
## 1. 첫 번째 브랜치
* 세부 항목 1-1
## 2. 두 번째 브랜치
* 세부 항목 2-1
## 3. 세 번째 브랜치
* 세부 항목 3-1
`;

test('THEME_LIST contains all four required predefined visual styles', () => {
  const ids = THEME_LIST.map((t) => t.id);
  assert.deepEqual(ids, ['fluent-light', 'dark', 'high-contrast', 'minimalist']);
  assert.equal(MINDMAP_THEMES['fluent-light'].name, 'Fluent Light');
  assert.equal(MINDMAP_THEMES['dark'].name, 'Dark Mode');
  assert.equal(MINDMAP_THEMES['high-contrast'].name, 'High Contrast');
  assert.equal(MINDMAP_THEMES['minimalist'].name, 'Minimalist');
});

test('getThemeConfig returns matching theme or falls back to fluent-light', () => {
  assert.equal(getThemeConfig('dark').id, 'dark');
  assert.equal(getThemeConfig('high-contrast').id, 'high-contrast');
  assert.equal(getThemeConfig('minimalist').id, 'minimalist');
  assert.equal(getThemeConfig('unknown-theme').id, 'fluent-light');
});

test('applyThemePaletteToTree updates branch and descendant colors for each theme', () => {
  const initialRoot = parseMarkdownToMindmap(SAMPLE_MD);

  // Switch to High Contrast
  const highContrastTree = applyThemePaletteToTree(initialRoot, 'high-contrast');
  const hcPalette = MINDMAP_THEMES['high-contrast'].branchPalette;
  assert.equal(highContrastTree.children[0].color, hcPalette[0]);
  assert.equal(highContrastTree.children[0].children[0].color, hcPalette[0]);
  assert.equal(highContrastTree.children[1].color, hcPalette[1]);
  assert.equal(highContrastTree.children[2].color, hcPalette[2]);

  // Switch to Minimalist
  const minimalistTree = applyThemePaletteToTree(highContrastTree, 'minimalist');
  const minPalette = MINDMAP_THEMES['minimalist'].branchPalette;
  assert.equal(minimalistTree.children[0].color, minPalette[0]);
  assert.equal(minimalistTree.children[0].children[0].color, minPalette[0]);
  assert.equal(minimalistTree.children[1].color, minPalette[1]);
});
