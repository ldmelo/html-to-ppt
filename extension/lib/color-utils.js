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

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function byteToHex(n) {
  return clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();
}

function rgbToHex(r, g, b) {
  return `${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
}

function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const lig = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) {
    r = c; g = x; b = 0;
  } else if (hue < 120) {
    r = x; g = c; b = 0;
  } else if (hue < 180) {
    r = 0; g = c; b = x;
  } else if (hue < 240) {
    r = 0; g = x; b = c;
  } else if (hue < 300) {
    r = x; g = 0; b = c;
  } else {
    r = c; g = 0; b = x;
  }
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

function parseAlpha(str) {
  if (str == null || str === '') return 1;
  const trimmed = String(str).trim();
  if (trimmed.endsWith('%')) {
    const val = parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(val) ? clamp(val / 100, 0, 1) : 1;
  }
  const val = parseFloat(trimmed);
  return Number.isFinite(val) ? clamp(val, 0, 1) : 1;
}

function parseChannel(str, max = 255) {
  const trimmed = String(str).trim();
  if (trimmed.endsWith('%')) {
    const val = parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(val) ? (val / 100) * max : NaN;
  }
  const val = parseFloat(trimmed);
  return Number.isFinite(val) ? val : NaN;
}

export function parseCssLength(str) {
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

export function parseCssColor(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim().toLowerCase();
  if (!s || s === 'none' || s === 'inherit' || s === 'initial' || s === 'currentcolor') {
    return null;
  }
  if (NAMED_COLORS[s]) {
    return { ...NAMED_COLORS[s] };
  }

  // Hex formats: #rgb, #rgba, #rrggbb, #rrggbbaa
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

  // rgb(...) / rgba(...) — supports legacy comma syntax and CSS Color 4 space + slash syntax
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

  // hsl(...) / hsla(...)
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
    const h = parseAngleToken(tokens[0]);
    const sat = parseFloat(tokens[1].replace('%', '')) / 100;
    const lig = parseFloat(tokens[2].replace('%', '')) / 100;
    if ([h, sat, lig].some(Number.isNaN)) return null;
    const [r, g, b] = hslToRgb(h, sat, lig);
    const alpha = alphaPart != null
      ? parseAlpha(alphaPart)
      : (tokens.length >= 4 ? parseAlpha(tokens[3]) : 1);
    return { hex: rgbToHex(r, g, b), alpha };
  }

  return null;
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

export function splitTopLevelComma(input) {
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
      if (depth === 0) {
        return input.slice(start, i).trim();
      }
    }
  }
  return null;
}

function parseColorStop(rawStop) {
  const stop = rawStop.trim();
  if (!stop) return null;
  // Color may be a function rgb(...)/hsl(...) or a token (#hex / name)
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
    if (pctMatch) {
      pos = clamp(parseFloat(pctMatch[1]) / 100, 0, 1);
    }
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
        const startPos = out[prevFixed].pos;
        const endPos = out[i].pos;
        for (let j = 1; j < gap; j++) {
          out[prevFixed + j].pos = startPos + ((endPos - startPos) * j) / gap;
        }
      }
      prevFixed = i;
    }
  }
  return out;
}

export function parseLinearGradient(bgImage) {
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
  } else if (first.startsWith('to ')) {
    // Handle multi-word directions defensively
    const tokens = first.split(/\s+/).slice(1).sort().join(' ');
    if (tokens === 'right top') angleDeg = 45;
    else if (tokens === 'bottom right') angleDeg = 135;
    else if (tokens === 'bottom left') angleDeg = 225;
    else if (tokens === 'left top') angleDeg = 315;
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

export function parseRadialGradient(bgImage) {
  const args = extractFunctionArgs(bgImage, 'radial-gradient');
  if (!args) return null;
  const parts = splitTopLevelComma(args);
  if (parts.length < 2) return null;

  let startIdx = 0;
  const first = parts[0].trim().toLowerCase();
  if (
    first.startsWith('circle') ||
    first.startsWith('ellipse') ||
    first.startsWith('closest-') ||
    first.startsWith('farthest-') ||
    first.startsWith('at ') ||
    /\bat\b/.test(first)
  ) {
    // Only skip if first token does not parse as a color stop
    if (!parseColorStop(parts[0])) {
      startIdx = 1;
    }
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

export function parseBoxShadow(str) {
  if (!str || typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed || trimmed === 'none') return null;

  const shadows = splitTopLevelComma(trimmed);
  for (const raw of shadows) {
    if (/\binset\b/i.test(raw)) continue;

    // Extract color if present anywhere in the shadow declaration
    let color = null;
    let remaining = raw;

    const fnColorMatch = remaining.match(/(?:rgba?|hsla?)\([^)]+\)/i);
    if (fnColorMatch) {
      color = parseCssColor(fnColorMatch[0]);
      remaining = remaining.replace(fnColorMatch[0], ' ').trim();
    } else {
      const hexMatch = remaining.match(/#[0-9a-f]{3,8}\b/i);
      if (hexMatch) {
        color = parseCssColor(hexMatch[0]);
        remaining = remaining.replace(hexMatch[0], ' ').trim();
      } else {
        const tokens = remaining.split(/\s+/);
        for (const tok of tokens) {
          if (NAMED_COLORS[tok.toLowerCase()]) {
            color = parseCssColor(tok);
            remaining = remaining.replace(tok, ' ').trim();
            break;
          }
        }
      }
    }

    if (!color) color = { hex: '000000', alpha: 0.25 };
    if (color.alpha <= 0.001) continue;

    const nums = remaining
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => parseCssLength(t));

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

