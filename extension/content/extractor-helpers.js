(() => {
  if (globalThis.__html2pptHelpers) return;

  const NAMED_COLORS = {
    white: { hex: 'FFFFFF', alpha: 1 },
    black: { hex: '000000', alpha: 1 },
    red: { hex: 'FF0000', alpha: 1 },
    green: { hex: '008000', alpha: 1 },
    blue: { hex: '0000FF', alpha: 1 },
    orange: { hex: 'FFA500', alpha: 1 },
    gray: { hex: '808080', alpha: 1 },
    grey: { hex: '808080', alpha: 1 },
    transparent: { hex: '000000', alpha: 0 },
  };

  const DIRECTION_ANGLES = {
    'to top': 0,
    'to right': 90,
    'to bottom': 180,
    'to left': 270,
    'to top right': 45,
    'to right top': 45,
    'to bottom right': 135,
    'to right bottom': 135,
    'to bottom left': 225,
    'to left bottom': 225,
    'to top left': 315,
    'to left top': 315,
  };

  function stripAccents(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function byteToHex(n) {
    return clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();
  }

  function rgbToHex(r, g, b) {
    return `${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
  }

  function parseAlpha(str) {
    if (str == null || str === '') return 1;
    const t = String(str).trim();
    if (t.endsWith('%')) {
      const val = parseFloat(t.slice(0, -1));
      return Number.isFinite(val) ? clamp(val / 100, 0, 1) : 1;
    }
    const val = parseFloat(t);
    return Number.isFinite(val) ? clamp(val, 0, 1) : 1;
  }

  function parseChannel(str, max = 255) {
    const t = String(str).trim();
    if (t.endsWith('%')) {
      const val = parseFloat(t.slice(0, -1));
      return Number.isFinite(val) ? (val / 100) * max : NaN;
    }
    const val = parseFloat(t);
    return Number.isFinite(val) ? val : NaN;
  }

  function parseAngleToken(token) {
    const s = String(token).trim().toLowerCase();
    const match = s.match(/^(-?\d*\.?\d+)(deg|rad|grad|turn)?$/);
    if (!match) return NaN;
    const val = parseFloat(match[1]);
    const unit = match[2] || 'deg';
    if (unit === 'rad') return (val * 180) / Math.PI;
    if (unit === 'grad') return val * 0.9;
    if (unit === 'turn') return val * 360;
    return val;
  }

  function parseCssLength(str) {
    if (typeof str === 'number') return Number.isFinite(str) ? str : 0;
    if (!str || typeof str !== 'string') return 0;
    const match = str.trim().match(/^(-?\d*\.?\d+)(px|pt|em|rem|%)?$/i);
    if (!match) return 0;
    const num = parseFloat(match[1]);
    const unit = (match[2] || 'px').toLowerCase();
    if (!Number.isFinite(num)) return 0;
    if (unit === 'pt') return num * (96 / 72);
    if (unit === 'em' || unit === 'rem') return num * 16;
    return num;
  }

  function parseCssColor(str) {
    if (!str || typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    if (!s || s === 'none' || s === 'inherit' || s === 'initial' || s === 'currentcolor') {
      return null;
    }
    if (NAMED_COLORS[s]) return { ...NAMED_COLORS[s] };
    if (s.startsWith('#')) {
      const hex = s.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        const r = parseInt(hex[0] + hex[0], 16);
        const g = parseInt(hex[1] + hex[1], 16);
        const b = parseInt(hex[2] + hex[2], 16);
        const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
        if ([r, g, b].some(Number.isNaN)) return null;
        return { hex: rgbToHex(r, g, b), alpha: clamp(a, 0, 1) };
      }
      if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        if ([r, g, b].some(Number.isNaN)) return null;
        return { hex: rgbToHex(r, g, b), alpha: clamp(a, 0, 1) };
      }
      return null;
    }
    const rgbMatch = s.match(/^rgba?\(([^)]+)\)$/);
    if (rgbMatch) {
      const inner = rgbMatch[1].trim();
      let channelsPart = inner;
      let alphaPart = null;
      if (inner.includes('/')) {
        const parts = inner.split('/');
        channelsPart = parts[0].trim();
        alphaPart = parts[1].trim();
      }
      const tokens = channelsPart.includes(',')
        ? channelsPart.split(',').map((t) => t.trim())
        : channelsPart.split(/\s+/).filter(Boolean);
      if (tokens.length < 3) return null;
      const r = parseChannel(tokens[0], 255);
      const g = parseChannel(tokens[1], 255);
      const b = parseChannel(tokens[2], 255);
      if ([r, g, b].some(Number.isNaN)) return null;
      const alpha = alphaPart != null
        ? parseAlpha(alphaPart)
        : (tokens.length >= 4 ? parseAlpha(tokens[3]) : 1);
      return { hex: rgbToHex(r, g, b), alpha };
    }
    const hslMatch = s.match(/^hsla?\(([^)]+)\)$/);
    if (hslMatch) {
      const inner = hslMatch[1].trim();
      let channelsPart = inner;
      let alphaPart = null;
      if (inner.includes('/')) {
        const parts = inner.split('/');
        channelsPart = parts[0].trim();
        alphaPart = parts[1].trim();
      }
      const tokens = channelsPart.includes(',')
        ? channelsPart.split(',').map((t) => t.trim())
        : channelsPart.split(/\s+/).filter(Boolean);
      if (tokens.length < 3) return null;
      const h = ((parseAngleToken(tokens[0]) % 360) + 360) % 360;
      const sat = clamp(parseFloat(tokens[1].replace('%', '')) / 100, 0, 1);
      const lig = clamp(parseFloat(tokens[2].replace('%', '')) / 100, 0, 1);
      const c = (1 - Math.abs(2 * lig - 1)) * sat;
      const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
      const m = lig - c / 2;
      let r = 0, g = 0, b = 0;
      if (h < 60) { r = c; g = x; }
      else if (h < 120) { r = x; g = c; }
      else if (h < 180) { g = c; b = x; }
      else if (h < 240) { g = x; b = c; }
      else if (h < 300) { r = x; b = c; }
      else { r = c; b = x; }
      const alpha = alphaPart != null
        ? parseAlpha(alphaPart)
        : (tokens.length >= 4 ? parseAlpha(tokens[3]) : 1);
      return { hex: rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255), alpha };
    }
    return null;
  }

  function splitTopLevelComma(input) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(input.slice(start, i).trim());
        start = i + 1;
      }
    }
    const tail = input.slice(start).trim();
    if (tail) parts.push(tail);
    return parts;
  }

  function extractFunctionArgs(input, fnName) {
    if (!input || typeof input !== 'string') return null;
    const lower = input.toLowerCase();
    const target = `${fnName.toLowerCase()}(`;
    const idx = lower.indexOf(target);
    if (idx === -1) return null;
    let depth = 0;
    const start = idx + target.length;
    for (let i = idx + fnName.length; i < input.length; i++) {
      if (input[i] === '(') depth++;
      else if (input[i] === ')') {
        depth--;
        if (depth === 0) return input.slice(start, i).trim();
      }
    }
    return null;
  }

  function parseColorStop(rawStop) {
    const stop = rawStop.trim();
    if (!stop) return null;
    let colorStr = '';
    let rest = '';
    const fnMatch = stop.match(/^((?:rgba?|hsla?)\([^)]+\))(.*)$/i);
    if (fnMatch) {
      colorStr = fnMatch[1].trim();
      rest = fnMatch[2].trim();
    } else {
      const parts = stop.split(/\s+/);
      colorStr = parts[0];
      rest = parts.slice(1).join(' ').trim();
    }
    const color = parseCssColor(colorStr);
    if (!color) return null;
    let pos = null;
    if (rest) {
      const pctMatch = rest.match(/(-?\d*\.?\d+)%/);
      if (pctMatch) pos = clamp(parseFloat(pctMatch[1]) / 100, 0, 1);
    }
    return { color, pos };
  }

  function normalizeStops(stops) {
    if (stops.length === 0) return [];
    if (stops.length === 1) {
      return [
        { color: stops[0].color, pos: 0 },
        { color: stops[0].color, pos: 1 },
      ];
    }
    const out = stops.map((s) => ({ color: s.color, pos: s.pos }));
    if (out[0].pos == null) out[0].pos = 0;
    if (out[out.length - 1].pos == null) out[out.length - 1].pos = 1;
    let prevFixed = 0;
    for (let i = 1; i < out.length; i++) {
      if (out[i].pos != null) {
        const gap = i - prevFixed;
        if (gap > 1) {
          const sp = out[prevFixed].pos;
          const ep = out[i].pos;
          for (let j = 1; j < gap; j++) out[prevFixed + j].pos = sp + ((ep - sp) * j) / gap;
        }
        prevFixed = i;
      }
    }
    return out;
  }

  function parseLinearGradient(bgImage) {
    const args = extractFunctionArgs(bgImage, 'linear-gradient');
    if (!args) return null;
    const parts = splitTopLevelComma(args);
    if (parts.length < 2) return null;
    let angleDeg = 180;
    let startIdx = 0;
    const first = parts[0].trim().toLowerCase();
    if (DIRECTION_ANGLES[first] != null) {
      angleDeg = DIRECTION_ANGLES[first];
      startIdx = 1;
    } else if (/^-?\d*\.?\d+(deg|rad|grad|turn)$/.test(first)) {
      angleDeg = parseAngleToken(first);
      startIdx = 1;
    }
    angleDeg = ((angleDeg % 360) + 360) % 360;
    const rawStops = [];
    for (let i = startIdx; i < parts.length; i++) {
      const parsed = parseColorStop(parts[i]);
      if (parsed) rawStops.push(parsed);
    }
    const stops = normalizeStops(rawStops);
    if (stops.length < 2) return null;
    return { angleDeg, stops };
  }

  function parseRadialGradient(bgImage) {
    const args = extractFunctionArgs(bgImage, 'radial-gradient');
    if (!args) return null;
    const parts = splitTopLevelComma(args);
    if (parts.length < 2) return null;
    let startIdx = 0;
    const first = parts[0].trim().toLowerCase();
    if (
      (first.startsWith('circle') ||
        first.startsWith('ellipse') ||
        first.startsWith('closest-') ||
        first.startsWith('farthest-') ||
        first.startsWith('at ') ||
        /\bat\b/.test(first)) &&
      !parseColorStop(parts[0])
    ) {
      startIdx = 1;
    }
    const rawStops = [];
    for (let i = startIdx; i < parts.length; i++) {
      const parsed = parseColorStop(parts[i]);
      if (parsed) rawStops.push(parsed);
    }
    const stops = normalizeStops(rawStops);
    if (stops.length < 2) return null;
    return { stops };
  }

  function parseBoxShadow(str) {
    if (!str || typeof str !== 'string') return null;
    const trimmed = str.trim();
    if (!trimmed || trimmed === 'none') return null;
    const shadows = splitTopLevelComma(trimmed);
    for (const raw of shadows) {
      if (/\binset\b/i.test(raw)) continue;
      let color = null;
      let remaining = raw;
      const fnMatch = remaining.match(/(?:rgba?|hsla?)\([^)]+\)/i);
      if (fnMatch) {
        color = parseCssColor(fnMatch[0]);
        remaining = remaining.replace(fnMatch[0], ' ').trim();
      } else {
        const hexMatch = remaining.match(/#[0-9a-f]{3,8}\b/i);
        if (hexMatch) {
          color = parseCssColor(hexMatch[0]);
          remaining = remaining.replace(hexMatch[0], ' ').trim();
        }
      }
      if (!color) color = { hex: '000000', alpha: 0.25 };
      if (color.alpha <= 0.001) continue;
      const nums = remaining.split(/\s+/).filter(Boolean).map((t) => parseCssLength(t));
      if (nums.length < 2) continue;
      const offsetX = nums[0] || 0;
      const offsetY = nums[1] || 0;
      const blur = Math.max(0, nums[2] || 0);
      const spread = nums[3] || 0;
      if (offsetX === 0 && offsetY === 0 && blur === 0 && spread === 0) continue;
      return { offsetX, offsetY, blur, spread, color };
    }
    return null;
  }

  /**
   * Classifies a navigation control element into a native PowerPoint action.
   * Returns null if disabled or not recognized.
   */
  function classifyControlAction(meta, options = {}) {
    if (!meta) return null;
    if (meta.disabled && !options.ignoreDisabled) return null;

    const hay = stripAccents(
      [meta.id, meta.className, meta.title, meta.ariaLabel, meta.text].filter(Boolean).join(' ')
    );
    if (!hay.trim()) return null;

    // Order matters: check fullscreen/minimize/maximize before generic terms
    if (
      /\b(fullscreen|full-screen|tela cheia|maximizar|minimizar|maximize|minimize|sair da tela|alternar tela)\b/.test(hay)
    ) {
      return 'endshow';
    }
    if (/\b(home|inicio|first|primeiro|firstslide|homebtn)\b/.test(hay)) {
      return 'firstslide';
    }
    if (/\b(prev|previous|anterior|voltar|back|prevbtn|previousslide)\b/.test(hay)) {
      return 'previousslide';
    }
    if (/\b(next|proximo|proxima|avancar|forward|nextbtn|nextslide)\b/.test(hay)) {
      return 'nextslide';
    }
    if (/\b(last|ultimo|ultima|fim|lastslide)\b/.test(hay)) {
      return 'lastslide';
    }
    return null;
  }

  function isPhotoSlotMeta(meta) {
    if (!meta) return false;
    const tag = String(meta.tagName || '').toLowerCase();
    if (tag === 'img') return true;
    if (meta.hasFileImageInput || meta.hasDataPhotoSlot) return true;
    const cls = stripAccents(meta.className || '');
    if (/\b(photo-slot|avatar-upload|panel-avatar|image-slot|img-slot|upload-photo)\b/.test(cls)) {
      return true;
    }
    if (/\b(avatar|photo|foto)\b/.test(cls) && meta.hasVisibleImg) {
      return true;
    }
    return false;
  }

  function normalizeModalSignature(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function deduplicateModalCaptures(captures) {
    const uniqueModals = [];
    const sigToIndex = new Map();
    const triggerToModalIndex = new Map();

    for (const cap of captures || []) {
      const sig = cap.signature || normalizeModalSignature(cap.rawText || '');
      let modalIdx;
      if (sigToIndex.has(sig)) {
        modalIdx = sigToIndex.get(sig);
      } else {
        modalIdx = uniqueModals.length;
        sigToIndex.set(sig, modalIdx);
        uniqueModals.push({
          signature: sig,
          modalElements: cap.modalElements || [],
          closeRect: cap.closeRect || null,
          title: cap.title || '',
        });
      }
      if (cap.triggerId != null) {
        triggerToModalIndex.set(cap.triggerId, modalIdx);
      }
    }

    return { uniqueModals, triggerToModalIndex };
  }

  function sortElementsByPaintOrder(elements) {
    return [...(elements || [])].sort((a, b) => {
      const la = a.layerPriority ?? 1;
      const lb = b.layerPriority ?? 1;
      if (la !== lb) return la - lb;
      const za = a.zIndex ?? 0;
      const zb = b.zIndex ?? 0;
      if (za !== zb) return za - zb;
      return (a.domOrder ?? 0) - (b.domOrder ?? 0);
    });
  }

  function computeSlideFrameBounds(rect, offsetWidth, windowWidth, windowHeight, isDedicatedSlide) {
    if (isDedicatedSlide && rect && rect.width >= 200 && rect.height >= 150) {
      const rawScale = offsetWidth > 0 ? rect.width / offsetWidth : 1;
      const cssScale =
        Number.isFinite(rawScale) && rawScale >= 0.1 && rawScale <= 10 && Math.abs(rawScale - 1) >= 0.005
          ? rawScale
          : 1;
      return {
        originX: rect.left,
        originY: rect.top,
        width: rect.width,
        height: rect.height,
        cssScale,
      };
    }
    return {
      originX: 0,
      originY: 0,
      width: windowWidth,
      height: windowHeight,
      cssScale: 1,
    };
  }

  const SIMPLE_SVG_ALLOWED_TAGS = new Set([
    'g',
    'rect',
    'circle',
    'ellipse',
    'text',
    'tspan',
    'title',
    'desc',
    'defs',
  ]);
  const SIMPLE_SVG_PRIMITIVE_TAGS = new Set(['rect', 'circle', 'ellipse', 'text']);

  function canConvertSvgToNative(meta) {
    if (!meta || meta.hasUrlPaint) return false;
    const tags = Array.isArray(meta.tagNames) ? meta.tagNames : [];
    if (tags.length === 0) return false;
    let hasPrimitive = false;
    for (const raw of tags) {
      const tag = String(raw || '').toLowerCase();
      if (!SIMPLE_SVG_ALLOWED_TAGS.has(tag)) return false;
      if (SIMPLE_SVG_PRIMITIVE_TAGS.has(tag)) hasPrimitive = true;
    }
    return hasPrimitive;
  }

  function parseCssBackgroundUrl(bgImage) {
    if (!bgImage || typeof bgImage !== 'string') return null;
    const trimmed = bgImage.trim();
    if (!trimmed || trimmed === 'none') return null;
    const match = trimmed.match(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/i);
    if (!match) return null;
    const url = (match[1] || match[2] || match[3] || '').trim();
    return url || null;
  }

  function parseObjectPositionAxis(token, fallback = 0.5) {
    if (!token) return fallback;
    const t = String(token).trim().toLowerCase();
    if (t === 'left' || t === 'top') return 0;
    if (t === 'center') return 0.5;
    if (t === 'right' || t === 'bottom') return 1;
    if (t.endsWith('%')) {
      const val = parseFloat(t.slice(0, -1));
      if (Number.isFinite(val)) return clamp(val / 100, 0, 1);
    }
    return fallback;
  }

  function parseObjectPosition(posStr) {
    if (!posStr || typeof posStr !== 'string') return { posX: 0.5, posY: 0.5 };
    const tokens = posStr.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return { posX: 0.5, posY: 0.5 };
    if (tokens.length === 1) {
      if (tokens[0] === 'top' || tokens[0] === 'bottom') {
        return { posX: 0.5, posY: parseObjectPositionAxis(tokens[0], 0.5) };
      }
      return { posX: parseObjectPositionAxis(tokens[0], 0.5), posY: 0.5 };
    }
    // Handle swapped keywords like "top left"
    const t0 = tokens[0];
    const t1 = tokens[1];
    if ((t0 === 'top' || t0 === 'bottom') && (t1 === 'left' || t1 === 'right' || t1 === 'center')) {
      return { posX: parseObjectPositionAxis(t1, 0.5), posY: parseObjectPositionAxis(t0, 0.5) };
    }
    return { posX: parseObjectPositionAxis(t0, 0.5), posY: parseObjectPositionAxis(t1, 0.5) };
  }

  function computeImagePlacement({
    boxX = 0,
    boxY = 0,
    boxWidth = 0,
    boxHeight = 0,
    naturalWidth = 0,
    naturalHeight = 0,
    objectFit = 'fill',
    objectPosition = '50% 50%',
  }) {
    if (!(boxWidth > 0 && boxHeight > 0)) {
      return { x: boxX, y: boxY, width: Math.max(0, boxWidth), height: Math.max(0, boxHeight), crop: null };
    }
    if (!(naturalWidth > 0 && naturalHeight > 0)) {
      return { x: boxX, y: boxY, width: boxWidth, height: boxHeight, crop: null };
    }

    const fit = String(objectFit || 'fill').trim().toLowerCase();
    const { posX, posY } = parseObjectPosition(objectPosition);

    if (fit === 'contain' || fit === 'scale-down') {
      let scale = Math.min(boxWidth / naturalWidth, boxHeight / naturalHeight);
      if (fit === 'scale-down') scale = Math.min(1, scale);
      const w = naturalWidth * scale;
      const h = naturalHeight * scale;
      return {
        x: boxX + (boxWidth - w) * posX,
        y: boxY + (boxHeight - h) * posY,
        width: w,
        height: h,
        crop: null,
      };
    }

    if (fit === 'cover') {
      const scale = Math.max(boxWidth / naturalWidth, boxHeight / naturalHeight);
      const scaledW = naturalWidth * scale;
      const scaledH = naturalHeight * scale;
      const excessW = Math.max(0, scaledW - boxWidth);
      const excessH = Math.max(0, scaledH - boxHeight);
      const l = clamp(Math.round(((excessW * posX) / scaledW) * 100000), 0, 99999);
      const r = clamp(Math.round(((excessW * (1 - posX)) / scaledW) * 100000), 0, 99999);
      const t = clamp(Math.round(((excessH * posY) / scaledH) * 100000), 0, 99999);
      const b = clamp(Math.round(((excessH * (1 - posY)) / scaledH) * 100000), 0, 99999);
      const crop = l > 0 || t > 0 || r > 0 || b > 0 ? { l, t, r, b } : null;
      return { x: boxX, y: boxY, width: boxWidth, height: boxHeight, crop };
    }

    if (fit === 'none') {
      let x = boxX;
      let width = boxWidth;
      let l = 0;
      let r = 0;
      if (naturalWidth <= boxWidth) {
        width = naturalWidth;
        x = boxX + (boxWidth - naturalWidth) * posX;
      } else {
        const excessW = naturalWidth - boxWidth;
        l = clamp(Math.round(((excessW * posX) / naturalWidth) * 100000), 0, 99999);
        r = clamp(Math.round(((excessW * (1 - posX)) / naturalWidth) * 100000), 0, 99999);
      }

      let y = boxY;
      let height = boxHeight;
      let t = 0;
      let b = 0;
      if (naturalHeight <= boxHeight) {
        height = naturalHeight;
        y = boxY + (boxHeight - naturalHeight) * posY;
      } else {
        const excessH = naturalHeight - boxHeight;
        t = clamp(Math.round(((excessH * posY) / naturalHeight) * 100000), 0, 99999);
        b = clamp(Math.round(((excessH * (1 - posY)) / naturalHeight) * 100000), 0, 99999);
      }

      const crop = l > 0 || t > 0 || r > 0 || b > 0 ? { l, t, r, b } : null;
      return { x, y, width, height, crop };
    }

    // Default: fill
    return { x: boxX, y: boxY, width: boxWidth, height: boxHeight, crop: null };
  }

  globalThis.__html2pptHelpers = {
    parseCssLength,
    parseCssColor,
    parseLinearGradient,
    parseRadialGradient,
    parseBoxShadow,
    parseCssBackgroundUrl,
    computeImagePlacement,
    classifyControlAction,
    isPhotoSlotMeta,
    normalizeModalSignature,
    deduplicateModalCaptures,
    sortElementsByPaintOrder,
    computeSlideFrameBounds,
    canConvertSvgToNative,
  };
})();

