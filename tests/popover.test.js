'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Popover = require('../extension/libs/popover.js');

test('下方放得下：显示在选区下方，左缘对齐', () => {
  const pos = Popover.computePopoverPosition(
    { top: 100, left: 50, width: 120, height: 20 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 }
  );
  assert.equal(pos.placement, 'below');
  assert.equal(pos.top, 128); // rect.bottom(120) + GAP(8)
  assert.equal(pos.left, 50);
});

test('下方放不下但上方放得下：翻到上方', () => {
  const pos = Popover.computePopoverPosition(
    { top: 700, left: 50, width: 120, height: 20 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 }
  );
  assert.equal(pos.placement, 'above');
  assert.equal(pos.top, 392); // rect.top(700) - GAP(8) - height(300)
});

test('上下都放不下：贴边 clamp 到视口内（允许内部滚动）', () => {
  const pos = Popover.computePopoverPosition(
    { top: 100, left: 50, width: 120, height: 760 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 }
  );
  assert.equal(pos.placement, 'below');
  assert.equal(pos.top, 800 - 300 - Popover.MARGIN); // 492，不再溢出视口
});

test('选区在视口上方：clamp 到 MARGIN（top 不为负）', () => {
  const pos = Popover.computePopoverPosition(
    { top: -400, left: 50, width: 120, height: 20 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 }
  );
  assert.equal(pos.top, Popover.MARGIN);
});

test('滚动跟随（clamp:false）：选区滚出视口上方时 top 为负（浮层随之滚出）', () => {
  const pos = Popover.computePopoverPosition(
    { top: -200, left: 50, width: 120, height: 20 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 },
    { clamp: false }
  );
  assert.equal(pos.placement, 'below');
  assert.equal(pos.top, -200 + 20 + Popover.GAP); // -172，已滚出视口上方
});

test('滚动跟随（clamp:false）：选区滚出视口下方时 top 超界（浮层随之滚出）', () => {
  const pos = Popover.computePopoverPosition(
    { top: 1200, left: 50, width: 120, height: 20 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 },
    { clamp: false }
  );
  assert.equal(pos.placement, 'above');
  assert.equal(pos.top, 1200 - Popover.GAP - 300); // 892 > 800，已滚出视口下方
});

test('水平越界：右侧 clamp 到视口内', () => {
  const pos = Popover.computePopoverPosition(
    { top: 100, left: 1200, width: 60, height: 20 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 }
  );
  assert.equal(pos.left, 1280 - 360 - Popover.MARGIN); // 912
});

test('水平越界：左侧 clamp 到 MARGIN', () => {
  const pos = Popover.computePopoverPosition(
    { top: 100, left: -30, width: 20, height: 20 },
    { width: 1280, height: 800 },
    { width: 360, height: 300 }
  );
  assert.equal(pos.left, Popover.MARGIN);
});

test('浮层大于视口：尺寸被限制且不越界', () => {
  const pos = Popover.computePopoverPosition(
    { top: 10, left: 0, width: 100, height: 10 },
    { width: 400, height: 300 },
    { width: 1000, height: 1000 }
  );
  assert.ok(pos.left >= Popover.MARGIN);
  assert.ok(pos.left <= 400 - (400 - Popover.MARGIN * 2) - Popover.MARGIN);
});
