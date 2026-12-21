import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../extension/content/extractor-helpers.js', import.meta.url), 'utf8');
const context = { globalThis: {} };
vm.runInNewContext(code, context);
const H = context.globalThis.__html2pptHelpers;

test('classifyControlAction maps PT/EN buttons and ignores disabled', () => {
  assert.equal(H.classifyControlAction({ id: 'homeBtn', title: 'Voltar ao início', disabled: false }), 'firstslide');
  assert.equal(H.classifyControlAction({ id: 'prevBtn', ariaLabel: 'Slide anterior', disabled: false }), 'previousslide');
  assert.equal(H.classifyControlAction({ id: 'nextBtn', ariaLabel: 'Próximo slide', disabled: false }), 'nextslide');
  assert.equal(H.classifyControlAction({ id: 'fullscreenToggleBtn', title: 'Maximizar (Tela Cheia)', disabled: false }), 'endshow');
  assert.equal(H.classifyControlAction({ id: 'fullscreenToggleBtn', title: 'Minimizar (Sair da Tela Cheia)', disabled: false }), 'endshow');

  // Disabled button returns null action unless ignoreDisabled is set
  assert.equal(H.classifyControlAction({ id: 'prevBtn', ariaLabel: 'Slide anterior', disabled: true }), null);
  assert.equal(
    H.classifyControlAction({ id: 'prevBtn', ariaLabel: 'Slide anterior', disabled: true }, { ignoreDisabled: true }),
    'previousslide'
  );

  // Regular content button is not classified as navigation control
  assert.equal(H.classifyControlAction({ id: 'openPubModal', text: 'Publicações Científicas (4)' }), null);
});

test('isPhotoSlotMeta detects photo slots and img tags accurately', () => {
  assert.equal(H.isPhotoSlotMeta({ tagName: 'IMG' }), true);
  assert.equal(H.isPhotoSlotMeta({ tagName: 'DIV', hasFileImageInput: true }), true);
  assert.equal(H.isPhotoSlotMeta({ tagName: 'DIV', hasDataPhotoSlot: true }), true);
  assert.equal(H.isPhotoSlotMeta({ tagName: 'DIV', className: 'avatar-upload reveal' }), true);
  assert.equal(H.isPhotoSlotMeta({ tagName: 'DIV', className: 'panel-avatar' }), true);
  assert.equal(H.isPhotoSlotMeta({ tagName: 'DIV', className: 'fact-chip' }), false);
});

test('deduplicateModalCaptures merges identical modals like UPB and CeDRI', () => {
  const captures = [
    { triggerId: 0, rawText: 'Publicações Acadêmicas (4)', modalElements: [{ type: 'shape' }], closeRect: { x: 1, y: 1, width: 30, height: 30 } },
    { triggerId: 1, rawText: 'UPB & CeDRI — Portugal\nMestrado e pesquisa', modalElements: [{ type: 'shape' }], closeRect: { x: 2, y: 2, width: 30, height: 30 } },
    { triggerId: 2, rawText: '  UPB & CeDRI — Portugal   Mestrado e pesquisa  ', modalElements: [{ type: 'shape' }], closeRect: { x: 2, y: 2, width: 30, height: 30 } },
  ];

  const { uniqueModals, triggerToModalIndex } = H.deduplicateModalCaptures(captures);
  assert.equal(uniqueModals.length, 2);
  assert.equal(triggerToModalIndex.get(0), 0);
  assert.equal(triggerToModalIndex.get(1), 1);
  assert.equal(triggerToModalIndex.get(2), 1);
});

test('sortElementsByPaintOrder respects layerPriority, zIndex and domOrder', () => {
  const items = [
    { id: 'hit', layerPriority: 5, zIndex: 100, domOrder: 0 },
    { id: 'modal', layerPriority: 4, zIndex: 10, domOrder: 0 },
    { id: 'ctrl', layerPriority: 3, zIndex: 50, domOrder: 0 },
    { id: 'hdr', layerPriority: 2, zIndex: 20, domOrder: 0 },
    { id: 'card2', layerPriority: 1, zIndex: 2, domOrder: 2 },
    { id: 'card1', layerPriority: 1, zIndex: 2, domOrder: 1 },
    { id: 'bg', layerPriority: 0, zIndex: 0, domOrder: 0 },
  ];
  const sorted = H.sortElementsByPaintOrder(items).map((x) => x.id);
  assert.deepEqual([...sorted], ['bg', 'card1', 'card2', 'hdr', 'ctrl', 'modal', 'hit']);
});

test('computeSlideFrameBounds anchors to dedicated slide container and computes CSS scale', () => {
  // Reference slide: 1280x720 scaled to 1024x576 inside a 1440x900 viewport
  const bounds = H.computeSlideFrameBounds(
    { left: 208, top: 162, width: 1024, height: 576 },
    1280,
    1440,
    900,
    true
  );
  assert.equal(bounds.originX, 208);
  assert.equal(bounds.originY, 162);
  assert.equal(bounds.width, 1024);
  assert.equal(bounds.height, 576);
  assert.equal(Math.round(bounds.cssScale * 100) / 100, 0.8);

  // Non-dedicated fallback (document.body) uses full viewport with scale 1
  const fallback = H.computeSlideFrameBounds(
    { left: 0, top: 0, width: 1440, height: 900 },
    1440,
    1440,
    900,
    false
  );
  assert.deepEqual(fallback, { originX: 0, originY: 0, width: 1440, height: 900, cssScale: 1 });
});

test('canConvertSvgToNative distinguishes simple shape/text SVGs from complex path/gradient SVGs', () => {
  // LEGO stack: <g>, <rect>, <text> without url() fills
  assert.equal(
    H.canConvertSvgToNative({ tagNames: ['g', 'rect', 'rect', 'text'], hasUrlPaint: false }),
    true
  );
  // Connector arrow: <defs>, <linearGradient>, <path>
  assert.equal(
    H.canConvertSvgToNative({ tagNames: ['defs', 'lineargradient', 'path', 'path'], hasUrlPaint: true }),
    false
  );
  // Rect with gradient url() fill should be rasterized to preserve gradient
  assert.equal(
    H.canConvertSvgToNative({ tagNames: ['defs', 'rect'], hasUrlPaint: true }),
    false
  );
  // Empty SVG
  assert.equal(H.canConvertSvgToNative({ tagNames: [], hasUrlPaint: false }), false);
});
