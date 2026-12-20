import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBoxShadow,
  parseCssColor,
  parseCssLength,
  parseLinearGradient,
  parseRadialGradient,
} from '../extension/lib/color-utils.js';

test('parseCssColor handles hex, rgb, rgba, CSS4 syntax, hsl and transparent', () => {
  assert.deepEqual(parseCssColor('#0f8'), { hex: '00FF88', alpha: 1 });
  assert.deepEqual(parseCssColor('#006b3f'), { hex: '006B3F', alpha: 1 });
  assert.deepEqual(parseCssColor('rgb(243, 112, 33)'), { hex: 'F37021', alpha: 1 });
  const rgba = parseCssColor('rgba(20, 36, 28, 0.45)');
  assert.equal(rgba.hex, '14241C');
  assert.ok(Math.abs(rgba.alpha - 0.45) < 0.001);

  const css4 = parseCssColor('rgb(255 255 255 / 50%)');
  assert.equal(css4.hex, 'FFFFFF');
  assert.ok(Math.abs(css4.alpha - 0.5) < 0.001);

  const hsl = parseCssColor('hsl(0, 100%, 50%)');
  assert.equal(hsl.hex, 'FF0000');
  assert.equal(hsl.alpha, 1);

  assert.deepEqual(parseCssColor('transparent'), { hex: '000000', alpha: 0 });
  assert.equal(parseCssColor('none'), null);
});

test('parseLinearGradient handles degrees, directions and multiple stops', () => {
  const g1 = parseLinearGradient('linear-gradient(135deg, #FFF5EE 0%, #FFFFFF 48%, #ECF7F1 100%)');
  assert.ok(g1);
  assert.equal(g1.angleDeg, 135);
  assert.equal(g1.stops.length, 3);
  assert.equal(g1.stops[0].color.hex, 'FFF5EE');
  assert.equal(g1.stops[1].pos, 0.48);
  assert.equal(g1.stops[2].color.hex, 'ECF7F1');

  const g2 = parseLinearGradient('linear-gradient(to right, rgba(0, 107, 63, 1), #F37021)');
  assert.ok(g2);
  assert.equal(g2.angleDeg, 90);
  assert.equal(g2.stops[0].pos, 0);
  assert.equal(g2.stops[1].pos, 1);
});

test('parseRadialGradient extracts stops skipping shape clause', () => {
  const rg = parseRadialGradient('radial-gradient(circle, rgba(0, 107, 63, 0.065) 0%, rgba(0, 107, 63, 0) 70%)');
  assert.ok(rg);
  assert.equal(rg.stops.length, 2);
  assert.equal(rg.stops[0].color.hex, '006B3F');
  assert.ok(Math.abs(rg.stops[0].color.alpha - 0.065) < 0.001);
  assert.equal(rg.stops[1].pos, 0.7);
});

test('parseBoxShadow skips inset and extracts first visible outer shadow', () => {
  const s = parseBoxShadow('inset 0 2px 4px rgba(0,0,0,0.5), 0px 10px 28px 2px rgba(20, 36, 28, 0.07)');
  assert.ok(s);
  assert.equal(s.offsetX, 0);
  assert.equal(s.offsetY, 10);
  assert.equal(s.blur, 28);
  assert.equal(s.spread, 2);
  assert.equal(s.color.hex, '14241C');
  assert.ok(Math.abs(s.color.alpha - 0.07) < 0.001);

  assert.equal(parseBoxShadow('none'), null);
  assert.equal(parseBoxShadow('inset 0 1px 2px #000'), null);
});

test('parseCssLength converts common units to px', () => {
  assert.equal(parseCssLength('16px'), 16);
  assert.equal(parseCssLength('1.5rem'), 24);
  assert.ok(Math.abs(parseCssLength('12pt') - 16) < 0.01);
  assert.equal(parseCssLength('auto'), 0);
});

