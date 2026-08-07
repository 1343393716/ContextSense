/**
 * 浮层定位（纯函数，Node 环境可单测）。
 * 策略：优先显示在选区下方；下方放不下且上方放得下时翻到上方；
 *       水平方向对齐选区左缘；最终位置始终 clamp 到视口内（不溢出）。
 */
(function (global) {
  'use strict';

  var MARGIN = 8; // 浮层与视口边距
  var GAP = 8;    // 浮层与选区间距

  function clamp(v, min, max) {
    return Math.min(Math.max(v, min), max);
  }

  /**
   * @param {{top:number,left:number,width:number,height:number}} rect 选区矩形（视口坐标）
   * @param {{width:number,height:number}} viewport 视口尺寸
   * @param {{width:number,height:number}} size 浮层尺寸
   * @returns {{top:number,left:number,placement:'below'|'above'}}
   */
  function computePopoverPosition(rect, viewport, size) {
    var vw = Math.max(viewport.width || 0, 0);
    var vh = Math.max(viewport.height || 0, 0);
    var pw = Math.min(Math.max(size.width || 0, 0), Math.max(vw - MARGIN * 2, 0));
    var ph = Math.min(Math.max(size.height || 0, 0), Math.max(vh - MARGIN * 2, 0));
    var maxTop = Math.max(MARGIN, vh - ph - MARGIN); // 浮层顶部可放置的最大值（保证完整可见）

    var rectTop = Number(rect.top) || 0;
    var rectLeft = Number(rect.left) || 0;
    var rectBottom = rect.bottom !== undefined ? Number(rect.bottom) : rectTop + (Number(rect.height) || 0);

    var left = clamp(rectLeft, MARGIN, Math.max(MARGIN, vw - pw - MARGIN));
    var below = rectBottom + GAP;
    var top;
    var placement;

    if (below + ph <= vh - MARGIN) {
      top = below;
      placement = 'below';
    } else {
      var above = rectTop - GAP - ph;
      if (above >= MARGIN) {
        top = above;
        placement = 'above';
      } else {
        // 上下都放不下：保持下方（浮层内部可滚动）
        top = below;
        placement = 'below';
      }
    }

    // 最终统一 clamp：任何分支都不允许溢出视口
    return { top: Math.round(clamp(top, MARGIN, maxTop)), left: Math.round(left), placement: placement };
  }

  var api = { computePopoverPosition: computePopoverPosition, MARGIN: MARGIN, GAP: GAP };
  global.ContextPopover = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
