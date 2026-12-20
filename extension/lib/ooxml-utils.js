export const EMU_PER_INCH = 914400;
export const EMU_PER_PT = 12700;

export const SLIDE_16_9 = {
  width: 12192000, // 13.3333 in
  height: 6858000, // 7.5 in
};

const GENERIC_FONTS = new Set([
  'system-ui',
  '-apple-system',
  'blinkmacsystemfont',
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
]);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function escapeXml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function computeSlideMetrics(viewportWidth, viewportHeight, aspectMode = '16:9') {
  const vw = Math.max(1, Number(viewportWidth) || 1280);
  const vh = Math.max(1, Number(viewportHeight) || 720);

  if (aspectMode === 'viewport') {
    const slideWidthEmu = SLIDE_16_9.width;
    const rawHeight = Math.round(slideWidthEmu * (vh / vw));
    const slideHeightEmu = clamp(rawHeight, 4572000, 18288000);
    const scale = Math.min(slideWidthEmu / vw, slideHeightEmu / vh);
    const offsetX = Math.round((slideWidthEmu - vw * scale) / 2);
    const offsetY = Math.round((slideHeightEmu - vh * scale) / 2);
    return { slideWidthEmu, slideHeightEmu, scale, offsetX, offsetY };
  }

  const slideWidthEmu = SLIDE_16_9.width;
  const slideHeightEmu = SLIDE_16_9.height;
  const scale = Math.min(slideWidthEmu / vw, slideHeightEmu / vh);
  const offsetX = Math.round((slideWidthEmu - vw * scale) / 2);
  const offsetY = Math.round((slideHeightEmu - vh * scale) / 2);
  return { slideWidthEmu, slideHeightEmu, scale, offsetX, offsetY };
}

export function pxToEmuX(px, metrics) {
  return Math.round(metrics.offsetX + (Number(px) || 0) * metrics.scale);
}

export function pxToEmuY(px, metrics) {
  return Math.round(metrics.offsetY + (Number(px) || 0) * metrics.scale);
}

export function pxToEmuSize(px, metrics) {
  const num = Number(px) || 0;
  if (num <= 0) return 0;
  return Math.max(1, Math.round(num * metrics.scale));
}

export function pxToFontSizeHundredthsPt(px, metrics) {
  const num = Number(px) || 14;
  const hundredths = Math.round(((num * metrics.scale) / EMU_PER_PT) * 100);
  return clamp(hundredths, 400, 14400);
}

export function computeRoundRectAdj(radiusPx, widthPx, heightPx) {
  const minDim = Math.min(Number(widthPx) || 0, Number(heightPx) || 0);
  const radius = Math.max(0, Number(radiusPx) || 0);
  if (minDim <= 0 || radius <= 0) return 0;
  const ratio = Math.min(0.5, radius / minDim);
  return Math.round(ratio * 100000);
}

export function cssLinearAngleToOoxml(cssDeg) {
  const deg = Number(cssDeg) || 0;
  const ooxmlDeg = ((deg - 90) % 360 + 360) % 360;
  return Math.round(ooxmlDeg * 60000);
}

export function buildSrgbClrXml(color, extraOpacity = 1) {
  const hex = String(color?.hex || '000000').toUpperCase().replace(/[^0-9A-F]/g, '').padStart(6, '0').slice(0, 6);
  const baseAlpha = color?.alpha == null ? 1 : clamp(Number(color.alpha), 0, 1);
  const effectiveAlpha = clamp(baseAlpha * clamp(Number(extraOpacity ?? 1), 0, 1), 0, 1);
  if (effectiveAlpha < 0.999) {
    const alphaVal = Math.round(effectiveAlpha * 100000);
    return `<a:srgbClr val="${hex}"><a:alpha val="${alphaVal}"/></a:srgbClr>`;
  }
  return `<a:srgbClr val="${hex}"/>`;
}

export function buildOuterShadowXml(shadow, metrics, extraOpacity = 1) {
  if (!shadow || !shadow.color) return '';
  const dx = Number(shadow.offsetX) || 0;
  const dy = Number(shadow.offsetY) || 0;
  const blur = Math.max(0, Number(shadow.blur) || 0);
  const distEmu = Math.max(0, Math.round(Math.hypot(dx, dy) * metrics.scale));
  const blurEmu = Math.max(0, Math.round(blur * metrics.scale));
  const dirDeg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  const dirOoxml = Math.round(dirDeg * 60000);
  const clrXml = buildSrgbClrXml(shadow.color, extraOpacity);
  return `<a:effectLst><a:outerShdw blurRad="${blurEmu}" dist="${distEmu}" dir="${dirOoxml}" algn="tl" rotWithShape="0">${clrXml}</a:outerShdw></a:effectLst>`;
}

export function sanitizeFontFamily(fontFamilyStr) {
  if (!fontFamilyStr || typeof fontFamilyStr !== 'string') return 'Segoe UI';
  const candidates = fontFamilyStr.split(',').map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  for (const font of candidates) {
    if (!GENERIC_FONTS.has(font.toLowerCase())) {
      return font;
    }
  }
  return 'Segoe UI';
}

