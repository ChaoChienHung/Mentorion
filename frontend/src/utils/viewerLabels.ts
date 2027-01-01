import type { HighlightLabels } from '../markdown-viewer/highlights.ts';
import type { Labels } from '../markdown-viewer/render.ts';

/** The Viewer's own text; its defaults are in English. */
export const VIEWER_LABELS: Labels = {
  copy: '複製程式碼', copied: '已複製', zoom: '放大', close: '關閉', zoomIn: '放大', zoomOut: '縮小',
  table: '表格，可以左右捲動', imageFailed: '圖片載入失敗', loadImage: '載入圖片', done: '已完成', notDone: '未完成', badMath: '公式有錯', diagram: '圖',
  summaryImage: '圖', summaryTable: '表格', summaryCode: '程式碼',
};

export const HIGHLIGHT_LABELS_ZH: HighlightLabels = {
  colors: { yellow: '黃色', green: '綠色', blue: '藍色', pink: '粉紅色' },
  bold: '粗體',
  remove: '刪除標記',
  toolbar: '標記',
};
