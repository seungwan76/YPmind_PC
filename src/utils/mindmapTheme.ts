/**
 * YPmind - Predefined Visual Themes & Styling Engine
 * Supports toggling between:
 * - 'fluent-light' (Fluent Light)
 * - 'dark' (Dark Mode)
 * - 'high-contrast' (High Contrast)
 * - 'minimalist' (Minimalist)
 * Adjusts node colors, card surfaces, connector strokes, and background grid styles.
 */

import { MindmapNode, cloneTree } from './mindmapParser.ts';

export type MindmapThemeId =
  | 'fluent-light'
  | 'dark'
  | 'high-contrast'
  | 'minimalist';

export type GridPatternType = 'grid' | 'dots' | 'crosshair' | 'minimal-dots';

export interface MindmapThemeConfig {
  id: MindmapThemeId;
  name: string;
  labelKo: string;
  shortLabel: string;
  description: string;
  gridType: GridPatternType;
  canvasBgClass: string;
  canvasBgHex: string;
  gridStrokeHex: string;
  connectorUnderlayHex: string;
  connectorStrokeWidth: number;
  branchPalette: string[];
  // Canvas node card classes
  rootNodeClass: string;
  rootStrongTextClass: string;
  level1NodeClass: string;
  subNodeClass: string;
  nodeStrongTextClass: string;
  nodeNoteTextClass: string;
  nodeBorderFallbackHex: string;
  collapseBtnClass: string;
  collapsedBadgeClass: string;
  hudOverlayClass: string;
  // Export / Canvas 2D hex values
  exportRootFillStart: string;
  exportRootFillEnd: string;
  exportRootStroke: string;
  exportRootText: string;
  exportCardFill: string;
  exportCardText: string;
  exportCardNote: string;
}

export const MINDMAP_THEMES: Record<MindmapThemeId, MindmapThemeConfig> = {
  'fluent-light': {
    id: 'fluent-light',
    name: 'Fluent Light',
    labelKo: '플루언트 라이트 (Fluent Light)',
    shortLabel: 'Fluent Light',
    description: 'Windows 11 스타일의 밝은 모눈 그리드와 선명한 컬러 브랜치',
    gridType: 'grid',
    canvasBgClass: 'bg-theme-fluent-light',
    canvasBgHex: '#f8fafc',
    gridStrokeHex: '#cbd5e1',
    connectorUnderlayHex: '#ffffff',
    connectorStrokeWidth: 2.2,
    branchPalette: [
      '#2563eb', // Blue
      '#059669', // Emerald
      '#d97706', // Amber
      '#7c3aed', // Purple
      '#dc2626', // Red
      '#0891b2', // Cyan
      '#db2777', // Pink
      '#4f46e5', // Indigo
    ],
    rootNodeClass:
      'bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 text-white font-bold border-2 border-blue-400 shadow-md ring-2 ring-blue-500/20',
    rootStrongTextClass: 'text-white',
    level1NodeClass: 'bg-white text-slate-900 font-semibold border-2 shadow-xs',
    subNodeClass: 'bg-white text-slate-800 border text-xs shadow-2xs hover:shadow-xs',
    nodeStrongTextClass: 'text-slate-900',
    nodeNoteTextClass: 'text-slate-500',
    nodeBorderFallbackHex: '#e2e8f0',
    collapseBtnClass: 'bg-slate-100 text-slate-600 hover:bg-slate-200',
    collapsedBadgeClass: 'bg-amber-500 text-white hover:bg-amber-600',
    hudOverlayClass:
      'bg-white/90 text-slate-700 border-slate-300/80',
    exportRootFillStart: '#0f172a',
    exportRootFillEnd: '#1e3a8a',
    exportRootStroke: '#3b82f6',
    exportRootText: '#ffffff',
    exportCardFill: '#ffffff',
    exportCardText: '#0f172a',
    exportCardNote: '#64748b',
  },

  dark: {
    id: 'dark',
    name: 'Dark Mode',
    labelKo: '다크 모드 (Dark Mode)',
    shortLabel: 'Dark Mode',
    description: '어두운 딥 슬레이트 도트 배경과 네온 파스텔 포인트 컬러',
    gridType: 'dots',
    canvasBgClass: 'bg-theme-dark',
    canvasBgHex: '#0b1120',
    gridStrokeHex: '#334155',
    connectorUnderlayHex: '#0f172a',
    connectorStrokeWidth: 2.4,
    branchPalette: [
      '#38bdf8', // Sky Neon
      '#34d399', // Emerald Neon
      '#fbbf24', // Amber Glow
      '#c084fc', // Purple Glow
      '#fb7185', // Rose Glow
      '#2dd4bf', // Teal Glow
      '#818cf8', // Indigo Glow
      '#f472b6', // Pink Glow
    ],
    rootNodeClass:
      'bg-gradient-to-r from-indigo-950 via-slate-900 to-blue-950 text-sky-100 font-bold border-2 border-sky-400 shadow-lg ring-2 ring-sky-400/30',
    rootStrongTextClass: 'text-sky-200',
    level1NodeClass:
      'bg-slate-900/95 text-slate-100 font-semibold border-2 shadow-md',
    subNodeClass:
      'bg-slate-900/85 text-slate-200 border text-xs shadow-sm hover:bg-slate-800/90',
    nodeStrongTextClass: 'text-white',
    nodeNoteTextClass: 'text-slate-400',
    nodeBorderFallbackHex: '#334155',
    collapseBtnClass: 'bg-slate-800 text-slate-300 hover:bg-slate-700',
    collapsedBadgeClass: 'bg-sky-500 text-slate-950 hover:bg-sky-400',
    hudOverlayClass:
      'bg-slate-900/90 text-slate-200 border-slate-700',
    exportRootFillStart: '#090d16',
    exportRootFillEnd: '#1e1b4b',
    exportRootStroke: '#38bdf8',
    exportRootText: '#f0f9ff',
    exportCardFill: '#0f172a',
    exportCardText: '#f1f5f9',
    exportCardNote: '#94a3b8',
  },

  'high-contrast': {
    id: 'high-contrast',
    name: 'High Contrast',
    labelKo: '고대비 (High Contrast)',
    shortLabel: 'High Contrast',
    description: '순수 블랙 배경과 극대화된 명도 대비로 시인성을 높인 접근성 테마',
    gridType: 'crosshair',
    canvasBgClass: 'bg-theme-high-contrast',
    canvasBgHex: '#000000',
    gridStrokeHex: '#3f3f46',
    connectorUnderlayHex: '#000000',
    connectorStrokeWidth: 3.0,
    branchPalette: [
      '#facc15', // High-Contrast Yellow
      '#00ffff', // High-Contrast Cyan
      '#4ade80', // High-Contrast Green
      '#ff66ff', // High-Contrast Magenta
      '#fb923c', // High-Contrast Orange
      '#38bdf8', // High-Contrast Sky
      '#f87171', // High-Contrast Coral
      '#a3e635', // High-Contrast Lime
    ],
    rootNodeClass:
      'bg-black text-yellow-300 font-extrabold border-3 border-yellow-400 shadow-none ring-2 ring-yellow-300',
    rootStrongTextClass: 'text-yellow-300',
    level1NodeClass:
      'bg-black text-white font-bold border-2 shadow-none',
    subNodeClass:
      'bg-black text-white border-2 text-xs font-semibold shadow-none',
    nodeStrongTextClass: 'text-yellow-300',
    nodeNoteTextClass: 'text-cyan-300',
    nodeBorderFallbackHex: '#ffffff',
    collapseBtnClass: 'bg-zinc-900 text-yellow-300 border border-yellow-400 hover:bg-zinc-800',
    collapsedBadgeClass: 'bg-yellow-400 text-black font-extrabold hover:bg-yellow-300',
    hudOverlayClass:
      'bg-black text-yellow-300 border-yellow-400',
    exportRootFillStart: '#000000',
    exportRootFillEnd: '#000000',
    exportRootStroke: '#facc15',
    exportRootText: '#fde047',
    exportCardFill: '#000000',
    exportCardText: '#ffffff',
    exportCardNote: '#67e8f9',
  },

  minimalist: {
    id: 'minimalist',
    name: 'Minimalist',
    labelKo: '미니멀리스트 (Minimalist)',
    shortLabel: 'Minimalist',
    description: '따뜻한 페이퍼 톤 배경과 모노크롬 에디토리얼 잉크 스타일',
    gridType: 'minimal-dots',
    canvasBgClass: 'bg-theme-minimalist',
    canvasBgHex: '#fafaf9',
    gridStrokeHex: '#e7e5e4',
    connectorUnderlayHex: '#fafaf9',
    connectorStrokeWidth: 1.6,
    branchPalette: [
      '#292524', // Stone 800
      '#44403c', // Stone 700
      '#57534e', // Stone 600
      '#3f3f46', // Zinc 700
      '#52525b', // Zinc 600
      '#334155', // Slate 700
      '#475569', // Slate 600
      '#1c1917', // Stone 900
    ],
    rootNodeClass:
      'bg-stone-900 text-stone-50 font-bold border border-stone-700 shadow-xs',
    rootStrongTextClass: 'text-stone-100',
    level1NodeClass:
      'bg-stone-50 text-stone-900 font-semibold border border-stone-400 shadow-2xs',
    subNodeClass:
      'bg-white/95 text-stone-700 border border-stone-300 text-xs shadow-none',
    nodeStrongTextClass: 'text-stone-900',
    nodeNoteTextClass: 'text-stone-500',
    nodeBorderFallbackHex: '#d6d3d1',
    collapseBtnClass: 'bg-stone-200/80 text-stone-700 hover:bg-stone-300',
    collapsedBadgeClass: 'bg-stone-800 text-stone-100 hover:bg-stone-700',
    hudOverlayClass:
      'bg-stone-50/95 text-stone-700 border-stone-300',
    exportRootFillStart: '#1c1917',
    exportRootFillEnd: '#292524',
    exportRootStroke: '#44403c',
    exportRootText: '#fafaf9',
    exportCardFill: '#ffffff',
    exportCardText: '#1c1917',
    exportCardNote: '#78716c',
  },
};

export const THEME_LIST: MindmapThemeConfig[] = [
  MINDMAP_THEMES['fluent-light'],
  MINDMAP_THEMES['dark'],
  MINDMAP_THEMES['high-contrast'],
  MINDMAP_THEMES['minimalist'],
];

/**
 * Retrieve theme configuration safely with fallback to 'fluent-light'
 */
export function getThemeConfig(themeId?: MindmapThemeId | string): MindmapThemeConfig {
  if (themeId && themeId in MINDMAP_THEMES) {
    return MINDMAP_THEMES[themeId as MindmapThemeId];
  }
  return MINDMAP_THEMES['fluent-light'];
}

/**
 * Re-assign branch colors across a MindmapNode tree to match the target theme's palette.
 * Each level-1 branch gets a color from `theme.branchPalette` (by index), and its
 * descendants inherit that branch color so the entire mindmap updates cohesively.
 */
export function applyThemePaletteToTree(
  root: MindmapNode,
  themeId: MindmapThemeId
): MindmapNode {
  const theme = getThemeConfig(themeId);
  const cloned = cloneTree(root);

  function propagateBranchColor(node: MindmapNode, branchColor: string) {
    node.color = branchColor;
    for (const child of node.children) {
      propagateBranchColor(child, branchColor);
    }
  }

  cloned.children.forEach((branch, idx) => {
    const color = theme.branchPalette[idx % theme.branchPalette.length];
    propagateBranchColor(branch, color);
  });

  return cloned;
}
