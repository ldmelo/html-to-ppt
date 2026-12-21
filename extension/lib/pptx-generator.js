import {
  buildOuterShadowXml,
  buildSrgbClrXml,
  computeRoundRectAdj,
  computeSlideMetrics,
  cssLinearAngleToOoxml,
  escapeXml,
  pxToEmuSize,
  pxToEmuX,
  pxToEmuY,
  pxToFontSizeHundredthsPt,
  sanitizeFontFamily,
} from './ooxml-utils.js';
import { createZip } from './zip-writer.js';

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const IMAGE_PLACEHOLDER_TEXT = 'inclua sua imagem aqui';

const REL_TYPES = {
  officeDocument: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  coreProperties: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  extendedProperties: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
  slideMaster: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster',
  slideLayout: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
  slide: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide',
  theme: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme',
  image: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
};

function parseImageDataUrlInfo(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') {
    return { ext: 'png', contentType: 'image/png' };
  }
  const match = dataUrl.match(/^data:([^;,]+)/i);
  const mime = match ? match[1].trim().toLowerCase() : 'image/png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (mime === 'image/gif') {
    return { ext: 'gif', contentType: 'image/gif' };
  }
  return { ext: 'png', contentType: 'image/png' };
}

function base64ToUint8Array(dataUrlOrBase64) {
  const commaIdx = dataUrlOrBase64.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrlOrBase64.slice(commaIdx + 1) : dataUrlOrBase64;
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function buildFillXml(el, opacity = 1) {
  if (el.linearGradient && Array.isArray(el.linearGradient.stops) && el.linearGradient.stops.length >= 2) {
    const stopsXml = el.linearGradient.stops
      .map((s) => `<a:gs pos="${Math.round(Math.max(0, Math.min(1, s.pos)) * 100000)}">${buildSrgbClrXml(s.color, opacity)}</a:gs>`)
      .join('');
    const ang = cssLinearAngleToOoxml(el.linearGradient.angleDeg);
    return `<a:gradFill rotWithShape="1"><a:gsLst>${stopsXml}</a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`;
  }

  if (el.radialGradient && Array.isArray(el.radialGradient.stops) && el.radialGradient.stops.length >= 2) {
    const stopsXml = el.radialGradient.stops
      .map((s) => `<a:gs pos="${Math.round(Math.max(0, Math.min(1, s.pos)) * 100000)}">${buildSrgbClrXml(s.color, opacity)}</a:gs>`)
      .join('');
    return `<a:gradFill rotWithShape="1"><a:gsLst>${stopsXml}</a:gsLst><a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>`;
  }

  if (el.fillColor && (el.fillColor.alpha == null || el.fillColor.alpha > 0.001)) {
    return `<a:solidFill>${buildSrgbClrXml(el.fillColor, opacity)}</a:solidFill>`;
  }

  return '<a:noFill/>';
}

function buildLineXml(border, metrics, opacity = 1) {
  if (!border || !(border.width > 0) || !border.color || (border.color.alpha != null && border.color.alpha <= 0.001)) {
    return '<a:ln><a:noFill/></a:ln>';
  }
  const wEmu = Math.max(1270, pxToEmuSize(border.width, metrics));
  let dashXml = '';
  const style = (border.style || 'solid').toLowerCase();
  if (style === 'dashed') dashXml = '<a:prstDash val="dash"/>';
  else if (style === 'dotted') dashXml = '<a:prstDash val="sysDot"/>';
  return `<a:ln w="${wEmu}"><a:solidFill>${buildSrgbClrXml(border.color, opacity)}</a:solidFill>${dashXml}</a:ln>`;
}

function bordersAreUniform(borders) {
  if (!borders) return false;
  const sides = [borders.top, borders.right, borders.bottom, borders.left];
  if (sides.some((s) => !s)) return false;
  const first = sides[0];
  return sides.every(
    (s) =>
      Math.abs((s.width || 0) - (first.width || 0)) < 0.25 &&
      (s.style || 'solid') === (first.style || 'solid') &&
      (s.color?.hex || '') === (first.color?.hex || '') &&
      Math.abs((s.color?.alpha ?? 1) - (first.color?.alpha ?? 1)) < 0.02
  );
}

function borderSignature(b) {
  if (!b || !(b.width > 0) || !b.color || b.color.alpha <= 0.001) return 'none';
  return `${Math.round(b.width * 2)}:${b.style || 'solid'}:${b.color.hex}:${Math.round((b.color.alpha ?? 1) * 20)}`;
}

function pickBaseBorder(borders) {
  if (!borders) return null;
  const sides = [borders.top, borders.right, borders.bottom, borders.left].filter(
    (s) => s && s.width > 0 && s.color && (s.color.alpha ?? 1) > 0.001
  );
  if (sides.length < 3) return null;
  const counts = new Map();
  for (const s of sides) {
    const sig = borderSignature(s);
    counts.set(sig, (counts.get(sig) || 0) + 1);
  }
  let bestSig = null;
  let bestCount = 0;
  for (const [sig, count] of counts.entries()) {
    if (count > bestCount) {
      bestSig = sig;
      bestCount = count;
    }
  }
  if (bestCount < 3) return null;
  return sides.find((s) => borderSignature(s) === bestSig) || null;
}

function buildGeomXml(isCircle, borderRadius, widthPx, heightPx) {
  if (isCircle) {
    return '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>';
  }
  const rad = Math.max(0, Number(borderRadius) || 0);
  if (rad > 0.5) {
    const adj = computeRoundRectAdj(rad, widthPx, heightPx);
    return `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>`;
  }
  return '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
}

function buildBackgroundXml(background) {
  if (!background) {
    return '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>';
  }
  const fillXml = buildFillXml({
    fillColor: background.color || { hex: 'FFFFFF', alpha: 1 },
    linearGradient: background.linearGradient,
    radialGradient: background.radialGradient,
  });
  return `<p:bg><p:bgPr>${fillXml}<a:effectLst/></p:bgPr></p:bg>`;
}

function buildHlinkXml(targetSlideIndex, controlAction, addSlideJumpRel) {
  if (targetSlideIndex != null && targetSlideIndex >= 1) {
    const rId = addSlideJumpRel(targetSlideIndex);
    return `<a:hlinkClick r:id="${rId}" action="ppaction://hlinksldjump"/>`;
  }
  if (controlAction) {
    return `<a:hlinkClick action="ppaction://hlinkshowjump?jump=${escapeXml(controlAction)}"/>`;
  }
  return '';
}

function buildRoundedAccentBorderXml(side, el, id, metrics, opacity) {
  const rPx = Math.min(el.borderRadius || 0, (el.width || 0) / 2, (el.height || 0) / 2);
  const wPx = side.b.width;
  const isVertical = side.key === 'left' || side.key === 'right';
  const stripPx = Math.max(wPx, rPx);

  let sx, sy, scx, scy;
  if (side.key === 'left') {
    sx = pxToEmuX(el.x, metrics);
    sy = pxToEmuY(el.y, metrics);
    scx = Math.max(1, pxToEmuSize(stripPx, metrics));
    scy = Math.max(1, pxToEmuSize(el.height, metrics));
  } else if (side.key === 'right') {
    sx = pxToEmuX(el.x + el.width - stripPx, metrics);
    sy = pxToEmuY(el.y, metrics);
    scx = Math.max(1, pxToEmuSize(stripPx, metrics));
    scy = Math.max(1, pxToEmuSize(el.height, metrics));
  } else if (side.key === 'top') {
    sx = pxToEmuX(el.x, metrics);
    sy = pxToEmuY(el.y, metrics);
    scx = Math.max(1, pxToEmuSize(el.width, metrics));
    scy = Math.max(1, pxToEmuSize(stripPx, metrics));
  } else {
    sx = pxToEmuX(el.x, metrics);
    sy = pxToEmuY(el.y + el.height - stripPx, metrics);
    scx = Math.max(1, pxToEmuSize(el.width, metrics));
    scy = Math.max(1, pxToEmuSize(stripPx, metrics));
  }

  // Canonical coordinates are defined for a 'left' strip of width=thickDim, height=longDim,
  // then mapped to right/top/bottom via exact reflection/transposition.
  const thickDim = isVertical ? scx : scy;
  const longDim = isVertical ? scy : scx;
  const adjStartPx = isVertical ? (el.borders?.top?.width || 0) : (el.borders?.left?.width || 0);
  const adjEndPx = isVertical ? (el.borders?.bottom?.width || 0) : (el.borders?.right?.width || 0);

  const R = Math.min(Math.round(rPx * metrics.scale), thickDim, Math.floor(longDim / 2));
  const W = Math.min(Math.round(wPx * metrics.scale), thickDim);
  const bStart = Math.min(Math.round(adjStartPx * metrics.scale), R);
  const bEnd = Math.min(Math.round(adjEndPx * metrics.scale), R);

  const K = 0.55228475;
  const rx = Math.max(0, R - W);
  const ryStart = Math.max(0, R - bStart);
  const ryEnd = Math.max(0, R - bEnd);

  const mapPt = (u, v) => {
    let px, py;
    if (side.key === 'left') {
      px = u;
      py = v;
    } else if (side.key === 'right') {
      px = scx - u;
      py = v;
    } else if (side.key === 'top') {
      px = v;
      py = u;
    } else {
      px = v;
      py = scy - u;
    }
    return `<a:pt x="${Math.round(px)}" y="${Math.round(py)}"/>`;
  };

  const cmds = [];
  cmds.push(`<a:moveTo>${mapPt(R, 0)}</a:moveTo>`);
  cmds.push(`<a:cubicBezTo>${mapPt(R - K * R, 0)}${mapPt(0, R - K * R)}${mapPt(0, R)}</a:cubicBezTo>`);
  cmds.push(`<a:lnTo>${mapPt(0, longDim - R)}</a:lnTo>`);
  cmds.push(`<a:cubicBezTo>${mapPt(0, longDim - R + K * R)}${mapPt(R - K * R, longDim)}${mapPt(R, longDim)}</a:cubicBezTo>`);

  if (W > R) {
    cmds.push(`<a:lnTo>${mapPt(W, longDim)}</a:lnTo>`);
    cmds.push(`<a:lnTo>${mapPt(W, longDim - bEnd)}</a:lnTo>`);
  } else {
    cmds.push(`<a:lnTo>${mapPt(R, longDim - bEnd)}</a:lnTo>`);
  }

  if (rx > 0 && ryEnd > 0) {
    cmds.push(`<a:cubicBezTo>${mapPt(R - K * rx, longDim - bEnd)}${mapPt(W, longDim - R + K * ryEnd)}${mapPt(W, longDim - R)}</a:cubicBezTo>`);
  } else {
    cmds.push(`<a:lnTo>${mapPt(W, longDim - R)}</a:lnTo>`);
  }

  cmds.push(`<a:lnTo>${mapPt(W, R)}</a:lnTo>`);

  if (rx > 0 && ryStart > 0) {
    cmds.push(`<a:cubicBezTo>${mapPt(W, R - K * ryStart)}${mapPt(R - K * rx, bStart)}${mapPt(R, bStart)}</a:cubicBezTo>`);
  } else {
    cmds.push(`<a:lnTo>${mapPt(W, bStart)}</a:lnTo>`);
  }

  cmds.push(`<a:close/>`);

  return (
    `<p:sp>` +
      `<p:nvSpPr>` +
        `<p:cNvPr id="${id}" name="${escapeXml(`Borda ${side.key}`)}"/>` +
        `<p:cNvSpPr/>` +
        `<p:nvPr/>` +
      `</p:nvSpPr>` +
      `<p:spPr>` +
        `<a:xfrm><a:off x="${sx}" y="${sy}"/><a:ext cx="${scx}" cy="${scy}"/></a:xfrm>` +
        `<a:custGeom>` +
          `<a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/>` +
          `<a:rect l="0" t="0" r="r" b="b"/>` +
          `<a:pathLst><a:path w="${scx}" h="${scy}">${cmds.join('')}</a:path></a:pathLst>` +
        `</a:custGeom>` +
        `<a:solidFill>${buildSrgbClrXml(side.b.color, opacity)}</a:solidFill>` +
        `<a:ln><a:noFill/></a:ln>` +
      `</p:spPr>` +
    `</p:sp>`
  );
}

function buildShapeXml(el, id, metrics, addSlideJumpRel) {
  const x = pxToEmuX(el.x, metrics);
  const y = pxToEmuY(el.y, metrics);
  const cx = Math.max(1, pxToEmuSize(el.width, metrics));
  const cy = Math.max(1, pxToEmuSize(el.height, metrics));
  const opacity = el.opacity == null ? 1 : el.opacity;
  const hlink = buildHlinkXml(el.linkToSlide, el.controlAction, addSlideJumpRel);

  const pieces = [];
  let nextId = id;

  const uniform = bordersAreUniform(el.borders);
  const baseBorder = uniform ? el.borders.top : pickBaseBorder(el.borders);
  const geomXml = buildGeomXml(el.isCircle, el.borderRadius, el.width, el.height);
  const fillXml = buildFillXml(el, opacity);
  const lnXml = buildLineXml(baseBorder, metrics, opacity);
  const shadowXml = buildOuterShadowXml(el.shadow, metrics, opacity);

  pieces.push(
    `<p:sp>` +
      `<p:nvSpPr>` +
        `<p:cNvPr id="${nextId++}" name="${escapeXml(el.name || 'Forma')}">${hlink}</p:cNvPr>` +
        `<p:cNvSpPr/>` +
        `<p:nvPr/>` +
      `</p:nvSpPr>` +
      `<p:spPr>` +
        `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
        geomXml +
        fillXml +
        lnXml +
        shadowXml +
      `</p:spPr>` +
    `</p:sp>`
  );

  // Asymmetric accent borders emitted as thin native rectangles
  if (el.borders && !uniform) {
    const baseSig = baseBorder ? borderSignature(baseBorder) : null;
    const sides = [
      { key: 'top', x: el.x, y: el.y, w: el.width, h: el.borders.top?.width || 0, b: el.borders.top },
      { key: 'bottom', x: el.x, y: el.y + el.height - (el.borders.bottom?.width || 0), w: el.width, h: el.borders.bottom?.width || 0, b: el.borders.bottom },
      { key: 'left', x: el.x, y: el.y, w: el.borders.left?.width || 0, h: el.height, b: el.borders.left },
      { key: 'right', x: el.x + el.width - (el.borders.right?.width || 0), w: el.borders.right?.width || 0, h: el.height, y: el.y, b: el.borders.right },
    ];
    for (const side of sides) {
      if (!side.b || !(side.b.width > 0) || !side.b.color || (side.b.color.alpha ?? 1) <= 0.001) continue;
      if (baseSig && borderSignature(side.b) === baseSig) continue;
      if (el.borderRadius > 0.5 && !el.isCircle) {
        pieces.push(buildRoundedAccentBorderXml(side, el, nextId++, metrics, opacity));
        continue;
      }
      const sx = pxToEmuX(side.x, metrics);
      const sy = pxToEmuY(side.y, metrics);
      const scx = Math.max(1, pxToEmuSize(side.w, metrics));
      const scy = Math.max(1, pxToEmuSize(side.h, metrics));
      pieces.push(
        `<p:sp>` +
          `<p:nvSpPr>` +
            `<p:cNvPr id="${nextId++}" name="${escapeXml(`Borda ${side.key}`)}"/>` +
            `<p:cNvSpPr/>` +
            `<p:nvPr/>` +
          `</p:nvSpPr>` +
          `<p:spPr>` +
            `<a:xfrm><a:off x="${sx}" y="${sy}"/><a:ext cx="${scx}" cy="${scy}"/></a:xfrm>` +
            `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
            `<a:solidFill>${buildSrgbClrXml(side.b.color, opacity)}</a:solidFill>` +
            `<a:ln><a:noFill/></a:ln>` +
          `</p:spPr>` +
        `</p:sp>`
      );
    }
  }

  return { xml: pieces.join(''), nextId };
}

function buildTextXml(el, id, metrics, addSlideJumpRel) {
  const align = (el.textAlign || 'left').toLowerCase();
  const algnAttr = align === 'center' ? 'ctr' : align === 'right' ? 'r' : align === 'justify' ? 'just' : 'l';

  // Add slight horizontal breathing room to avoid unexpected wraps from font metric differences
  const extraW = el.noPad ? 0 : Math.max(6, (Number(el.width) || 0) * 0.04);
  let adjX = Number(el.x) || 0;
  const adjW = (Number(el.width) || 1) + extraW;
  if (align === 'center') adjX -= extraW / 2;
  else if (align === 'right') adjX -= extraW;

  const x = pxToEmuX(adjX, metrics);
  const y = pxToEmuY(el.y, metrics);
  const cx = Math.max(1, pxToEmuSize(adjW, metrics));
  const cy = Math.max(1, pxToEmuSize(Math.max(el.height || 1, 1), metrics));
  const opacity = el.opacity == null ? 1 : el.opacity;
  const hlink = buildHlinkXml(el.linkToSlide, el.controlAction, addSlideJumpRel);

  const anchor = el.valign === 'middle' ? 'ctr' : el.valign === 'bottom' ? 'b' : 't';
  const paragraphs = Array.isArray(el.paragraphs) && el.paragraphs.length > 0
    ? el.paragraphs
    : [{ runs: el.runs || [{ text: el.text || '' }], align }];

  const pXml = paragraphs
    .map((p) => {
      const pAlign = (p.align || align).toLowerCase();
      const pAlgn = pAlign === 'center' ? 'ctr' : pAlign === 'right' ? 'r' : pAlign === 'justify' ? 'just' : algnAttr;
      let pPrExtra = '';
      if (p.lineHeightRatio && p.lineHeightRatio > 0.5 && p.lineHeightRatio < 4) {
        pPrExtra += `<a:lnSpc><a:spcPct val="${Math.round(p.lineHeightRatio * 100000)}"/></a:lnSpc>`;
      }
      const runs = Array.isArray(p.runs) ? p.runs : [];
      const runsXml = runs
        .map((run) => {
          const text = run.text == null ? '' : String(run.text);
          if (text === '\n') return '<a:br/>';
          const sz = pxToFontSizeHundredthsPt(run.fontSize || el.fontSize || 14, metrics);
          const font = escapeXml(sanitizeFontFamily(run.fontFamily || el.fontFamily));
          const b = run.bold ? ' b="1"' : ' b="0"';
          const it = run.italic ? ' i="1"' : ' i="0"';
          const u = run.underline ? ' u="sng"' : '';
          let spc = '';
          if (run.letterSpacing && Math.abs(run.letterSpacing) > 0.05) {
            spc = ` spc="${Math.round(((run.letterSpacing * metrics.scale) / 12700) * 100)}"`;
          }
          const color = run.color || el.color || { hex: '14241C', alpha: 1 };
          return (
            `<a:r>` +
              `<a:rPr lang="pt-BR" sz="${sz}"${b}${it}${u}${spc} dirty="0">` +
                `<a:solidFill>${buildSrgbClrXml(color, opacity)}</a:solidFill>` +
                `<a:latin typeface="${font}"/>` +
                `<a:ea typeface="${font}"/>` +
                `<a:cs typeface="${font}"/>` +
              `</a:rPr>` +
              `<a:t>${escapeXml(text)}</a:t>` +
            `</a:r>`
          );
        })
        .join('');
      return `<a:p><a:pPr algn="${pAlgn}">${pPrExtra}</a:pPr>${runsXml}<a:endParaRPr lang="pt-BR" dirty="0"/></a:p>`;
    })
    .join('');

  return {
    nextId: id + 1,
    xml:
      `<p:sp>` +
        `<p:nvSpPr>` +
          `<p:cNvPr id="${id}" name="${escapeXml(el.name || 'Texto')}">${hlink}</p:cNvPr>` +
          `<p:cNvSpPr txBox="1"/>` +
          `<p:nvPr/>` +
        `</p:nvSpPr>` +
        `<p:spPr>` +
          `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
          `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
          `<a:noFill/>` +
          `<a:ln><a:noFill/></a:ln>` +
        `</p:spPr>` +
        `<p:txBody>` +
          `<a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"/>` +
          `<a:lstStyle/>` +
          pXml +
        `</p:txBody>` +
      `</p:sp>`,
  };
}

function buildImagePlaceholderXml(el, id, metrics, addSlideJumpRel) {
  const x = pxToEmuX(el.x, metrics);
  const y = pxToEmuY(el.y, metrics);
  const cx = Math.max(1, pxToEmuSize(el.width, metrics));
  const cy = Math.max(1, pxToEmuSize(el.height, metrics));
  const opacity = el.opacity == null ? 1 : el.opacity;
  const hlink = buildHlinkXml(el.linkToSlide, el.controlAction, addSlideJumpRel);

  const geomXml = buildGeomXml(el.isCircle, el.borderRadius ?? 12, el.width, el.height);
  const fillColor = el.fillColor && (el.fillColor.alpha ?? 1) > 0.05
    ? el.fillColor
    : { hex: 'F1F5F3', alpha: 1 };
  const fillXml = `<a:solidFill>${buildSrgbClrXml(fillColor, opacity)}</a:solidFill>`;

  const border = el.borders && bordersAreUniform(el.borders) && el.borders.top?.width > 0 && (el.borders.top.color?.alpha ?? 1) > 0.05
    ? el.borders.top
    : { width: 1.5, style: 'dashed', color: { hex: '9CB0A5', alpha: 1 } };
  const lnXml = buildLineXml(border, metrics, opacity);
  const shadowXml = buildOuterShadowXml(el.shadow, metrics, opacity);

  const minDim = Math.min(Number(el.width) || 40, Number(el.height) || 40);
  const labelFontPx = Math.max(5.5, Math.min(13, minDim * 0.14));
  const sz = pxToFontSizeHundredthsPt(labelFontPx, metrics);
  const padEmu = Math.round(Math.min(cx, cy) * 0.08);
  const text = el.placeholderText || IMAGE_PLACEHOLDER_TEXT;

  return {
    nextId: id + 1,
    xml:
      `<p:sp>` +
        `<p:nvSpPr>` +
          `<p:cNvPr id="${id}" name="${escapeXml(el.name || 'Imagem')}">${hlink}</p:cNvPr>` +
          `<p:cNvSpPr/>` +
          `<p:nvPr/>` +
        `</p:nvSpPr>` +
        `<p:spPr>` +
          `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
          geomXml +
          fillXml +
          lnXml +
          shadowXml +
        `</p:spPr>` +
        `<p:txBody>` +
          `<a:bodyPr wrap="square" lIns="${padEmu}" tIns="${padEmu}" rIns="${padEmu}" bIns="${padEmu}" anchor="ctr"/>` +
          `<a:lstStyle/>` +
          `<a:p>` +
            `<a:pPr algn="ctr"/>` +
            `<a:r>` +
              `<a:rPr lang="pt-BR" sz="${sz}" b="1" dirty="0">` +
                `<a:solidFill><a:srgbClr val="566B60"/></a:solidFill>` +
                `<a:latin typeface="Segoe UI"/>` +
                `<a:ea typeface="Segoe UI"/>` +
                `<a:cs typeface="Segoe UI"/>` +
              `</a:rPr>` +
              `<a:t>${escapeXml(text)}</a:t>` +
            `</a:r>` +
            `<a:endParaRPr lang="pt-BR" dirty="0"/>` +
          `</a:p>` +
        `</p:txBody>` +
      `</p:sp>`,
  };
}

function buildImageXml(el, id, metrics, embedRelId, addSlideJumpRel) {
  const x = pxToEmuX(el.x, metrics);
  const y = pxToEmuY(el.y, metrics);
  const cx = Math.max(1, pxToEmuSize(el.width, metrics));
  const cy = Math.max(1, pxToEmuSize(el.height, metrics));
  const opacity = el.opacity == null ? 1 : Math.max(0, Math.min(1, Number(el.opacity)));
  const hlink = buildHlinkXml(el.linkToSlide, el.controlAction, addSlideJumpRel);

  const blipXml =
    opacity < 0.999
      ? `<a:blip r:embed="${embedRelId}"><a:alphaModFix amt="${Math.round(opacity * 100000)}"/></a:blip>`
      : `<a:blip r:embed="${embedRelId}"/>`;

  let srcRectXml = '';
  if (el.crop && (el.crop.l > 0 || el.crop.t > 0 || el.crop.r > 0 || el.crop.b > 0)) {
    const l = Math.max(0, Math.min(99999, Math.round(el.crop.l || 0)));
    const t = Math.max(0, Math.min(99999, Math.round(el.crop.t || 0)));
    const r = Math.max(0, Math.min(99999, Math.round(el.crop.r || 0)));
    const b = Math.max(0, Math.min(99999, Math.round(el.crop.b || 0)));
    srcRectXml = `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
  }

  const geomXml = buildGeomXml(el.isCircle, el.borderRadius || 0, el.width, el.height);

  let lnXml = '';
  if (el.borders) {
    const uniformBorder = bordersAreUniform(el.borders) ? el.borders.top : pickBaseBorder(el.borders);
    if (uniformBorder && uniformBorder.width > 0 && uniformBorder.color && (uniformBorder.color.alpha ?? 1) > 0.001) {
      lnXml = buildLineXml(uniformBorder, metrics, opacity);
    }
  }

  const shadowXml = buildOuterShadowXml(el.shadow, metrics, opacity);

  return {
    nextId: id + 1,
    xml:
      `<p:pic>` +
        `<p:nvPicPr>` +
          `<p:cNvPr id="${id}" name="${escapeXml(el.name || 'Imagem')}">${hlink}</p:cNvPr>` +
          `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>` +
          `<p:nvPr/>` +
        `</p:nvPicPr>` +
        `<p:blipFill>` +
          blipXml +
          srcRectXml +
          `<a:stretch><a:fillRect/></a:stretch>` +
        `</p:blipFill>` +
        `<p:spPr>` +
          `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
          geomXml +
          lnXml +
          shadowXml +
        `</p:spPr>` +
      `</p:pic>`,
  };
}

function buildSvgIconXml(el, id, metrics, embedRelId) {
  const x = pxToEmuX(el.x, metrics);
  const y = pxToEmuY(el.y, metrics);
  const cx = Math.max(1, pxToEmuSize(el.width, metrics));
  const cy = Math.max(1, pxToEmuSize(el.height, metrics));

  return {
    nextId: id + 1,
    xml:
      `<p:pic>` +
        `<p:nvPicPr>` +
          `<p:cNvPr id="${id}" name="${escapeXml(el.name || 'Icone')}"/>` +
          `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>` +
          `<p:nvPr/>` +
        `</p:nvPicPr>` +
        `<p:blipFill>` +
          `<a:blip r:embed="${embedRelId}"/>` +
          `<a:stretch><a:fillRect/></a:stretch>` +
        `</p:blipFill>` +
        `<p:spPr>` +
          `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
          `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
        `</p:spPr>` +
      `</p:pic>`,
  };
}

function buildHitAreaXml(el, id, metrics, addSlideJumpRel) {
  const x = pxToEmuX(el.x, metrics);
  const y = pxToEmuY(el.y, metrics);
  const cx = Math.max(1, pxToEmuSize(el.width, metrics));
  const cy = Math.max(1, pxToEmuSize(el.height, metrics));
  const hlink = buildHlinkXml(el.linkToSlide, el.controlAction, addSlideJumpRel);
  if (!hlink) return { xml: '', nextId: id };

  return {
    nextId: id + 1,
    xml:
      `<p:sp>` +
        `<p:nvSpPr>` +
          `<p:cNvPr id="${id}" name="${escapeXml(el.name || 'Acao')}">${hlink}</p:cNvPr>` +
          `<p:cNvSpPr/>` +
          `<p:nvPr/>` +
        `</p:nvSpPr>` +
        `<p:spPr>` +
          `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
          `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
          `<a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:solidFill>` +
          `<a:ln><a:noFill/></a:ln>` +
        `</p:spPr>` +
      `</p:sp>`,
  };
}

function buildThemeXml() {
  return (
    `${XML_HEADER}` +
    `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="HTML2PPT Theme">` +
      `<a:themeElements>` +
        `<a:clrScheme name="Office">` +
          `<a:dk1><a:srgbClr val="14241C"/></a:dk1>` +
          `<a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>` +
          `<a:dk2><a:srgbClr val="4B6054"/></a:dk2>` +
          `<a:lt2><a:srgbClr val="F8FAF9"/></a:lt2>` +
          `<a:accent1><a:srgbClr val="006B3F"/></a:accent1>` +
          `<a:accent2><a:srgbClr val="F37021"/></a:accent2>` +
          `<a:accent3><a:srgbClr val="00874E"/></a:accent3>` +
          `<a:accent4><a:srgbClr val="708578"/></a:accent4>` +
          `<a:accent5><a:srgbClr val="C5D4CB"/></a:accent5>` +
          `<a:accent6><a:srgbClr val="DC5D11"/></a:accent6>` +
          `<a:hlink><a:srgbClr val="006B3F"/></a:hlink>` +
          `<a:folHlink><a:srgbClr val="005733"/></a:folHlink>` +
        `</a:clrScheme>` +
        `<a:fontScheme name="Office">` +
          `<a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Segoe UI"/><a:cs typeface="Segoe UI"/></a:majorFont>` +
          `<a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Segoe UI"/><a:cs typeface="Segoe UI"/></a:minorFont>` +
        `</a:fontScheme>` +
        `<a:fmtScheme name="Office">` +
          `<a:fillStyleLst>` +
            `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
            `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"/></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"/></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>` +
            `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"/></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"/></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>` +
          `</a:fillStyleLst>` +
          `<a:lnStyleLst>` +
            `<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
            `<a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
            `<a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
          `</a:lnStyleLst>` +
          `<a:effectStyleLst>` +
            `<a:effectStyle><a:effectLst/></a:effectStyle>` +
            `<a:effectStyle><a:effectLst/></a:effectStyle>` +
            `<a:effectStyle><a:effectLst/></a:effectStyle>` +
          `</a:effectStyleLst>` +
          `<a:bgFillStyleLst>` +
            `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
            `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
            `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
          `</a:bgFillStyleLst>` +
        `</a:fmtScheme>` +
      `</a:themeElements>` +
    `</a:theme>`
  );
}

export async function generatePptx(deckData) {
  const title = deckData?.title || 'Apresentação';
  const aspectMode = deckData?.aspectMode || '16:9';
  const viewport = deckData?.viewport || { width: 1280, height: 720 };
  const slides = Array.isArray(deckData?.slides) ? deckData.slides : [];
  const metrics = computeSlideMetrics(viewport.width, viewport.height, aspectMode);

  // Deduplicate image media across all slides (PNG, JPEG, GIF)
  const mediaByKey = new Map();
  const mediaEntries = [];
  const usedMediaTypes = new Map();
  const registerMedia = (dataUrl) => {
    if (!dataUrl) return null;
    if (mediaByKey.has(dataUrl)) return mediaByKey.get(dataUrl);
    const { ext, contentType } = parseImageDataUrlInfo(dataUrl);
    const index = mediaEntries.length + 1;
    const fileName = `image${index}.${ext}`;
    const bytes = base64ToUint8Array(dataUrl);
    mediaEntries.push({ name: `ppt/media/${fileName}`, data: bytes, store: true });
    usedMediaTypes.set(ext, contentType);
    mediaByKey.set(dataUrl, fileName);
    return fileName;
  };

  const entries = [];
  const slideContentTypes = [];
  const presRels = [
    `<Relationship Id="rId1" Type="${REL_TYPES.slideMaster}" Target="slideMasters/slideMaster1.xml"/>`,
    `<Relationship Id="rId2" Type="${REL_TYPES.theme}" Target="theme/theme1.xml"/>`,
  ];
  const slideIdLst = [];

  for (let i = 0; i < slides.length; i++) {
    const slideNum = i + 1;
    const slide = slides[i];
    const slideRels = [
      `<Relationship Id="rId1" Type="${REL_TYPES.slideLayout}" Target="../slideLayouts/slideLayout1.xml"/>`,
    ];
    let nextRelNum = 2;
    const imageRelByFile = new Map();
    const jumpRelByTarget = new Map();

    const addImageRel = (fileName) => {
      if (imageRelByFile.has(fileName)) return imageRelByFile.get(fileName);
      const rId = `rId${nextRelNum++}`;
      slideRels.push(`<Relationship Id="${rId}" Type="${REL_TYPES.image}" Target="../media/${fileName}"/>`);
      imageRelByFile.set(fileName, rId);
      return rId;
    };

    const addSlideJumpRel = (targetSlideIndex) => {
      const clamped = Math.max(1, Math.min(slides.length, targetSlideIndex));
      if (jumpRelByTarget.has(clamped)) return jumpRelByTarget.get(clamped);
      const rId = `rId${nextRelNum++}`;
      slideRels.push(`<Relationship Id="${rId}" Type="${REL_TYPES.slide}" Target="slide${clamped}.xml"/>`);
      jumpRelByTarget.set(clamped, rId);
      return rId;
    };

    const shapeXmlParts = [];
    let nextShapeId = 2;

    const elements = Array.isArray(slide.elements) ? slide.elements : [];
    for (const el of elements) {
      if (!el || !(el.width > 0) || !(el.height > 0)) continue;
      if (el.type === 'shape') {
        const res = buildShapeXml(el, nextShapeId, metrics, addSlideJumpRel);
        shapeXmlParts.push(res.xml);
        nextShapeId = res.nextId;
      } else if (el.type === 'text') {
        const res = buildTextXml(el, nextShapeId, metrics, addSlideJumpRel);
        shapeXmlParts.push(res.xml);
        nextShapeId = res.nextId;
      } else if (el.type === 'image') {
        const fileName = registerMedia(el.dataUrl);
        if (fileName) {
          const rId = addImageRel(fileName);
          const res = buildImageXml(el, nextShapeId, metrics, rId, addSlideJumpRel);
          shapeXmlParts.push(res.xml);
          nextShapeId = res.nextId;
        } else {
          const res = buildImagePlaceholderXml(el, nextShapeId, metrics, addSlideJumpRel);
          shapeXmlParts.push(res.xml);
          nextShapeId = res.nextId;
        }
      } else if (el.type === 'image-placeholder') {
        const res = buildImagePlaceholderXml(el, nextShapeId, metrics, addSlideJumpRel);
        shapeXmlParts.push(res.xml);
        nextShapeId = res.nextId;
      } else if (el.type === 'svg-icon') {
        const fileName = registerMedia(el.dataUrl);
        if (fileName) {
          const rId = addImageRel(fileName);
          const res = buildSvgIconXml(el, nextShapeId, metrics, rId);
          shapeXmlParts.push(res.xml);
          nextShapeId = res.nextId;
        }
      } else if (el.type === 'hit-area') {
        const res = buildHitAreaXml(el, nextShapeId, metrics, addSlideJumpRel);
        if (res.xml) {
          shapeXmlParts.push(res.xml);
          nextShapeId = res.nextId;
        }
      }
    }

    const slideXml =
      `${XML_HEADER}` +
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
      `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:cSld>` +
          buildBackgroundXml(slide.background) +
          `<p:spTree>` +
            `<p:nvGrpSpPr>` +
              `<p:cNvPr id="1" name=""/>` +
              `<p:cNvGrpSpPr/>` +
              `<p:nvPr/>` +
            `</p:nvGrpSpPr>` +
            `<p:grpSpPr>` +
              `<a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm>` +
            `</p:grpSpPr>` +
            shapeXmlParts.join('') +
          `</p:spTree>` +
        `</p:cSld>` +
        `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>` +
      `</p:sld>`;

    const slideRelsXml =
      `${XML_HEADER}` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        slideRels.join('') +
      `</Relationships>`;

    entries.push({ name: `ppt/slides/slide${slideNum}.xml`, data: slideXml });
    entries.push({ name: `ppt/slides/_rels/slide${slideNum}.xml.rels`, data: slideRelsXml });

    slideContentTypes.push(
      `<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    );
    const presRelId = `rId${i + 3}`;
    presRels.push(`<Relationship Id="${presRelId}" Type="${REL_TYPES.slide}" Target="slides/slide${slideNum}.xml"/>`);
    slideIdLst.push(`<p:sldId id="${256 + i}" r:id="${presRelId}"/>`);
  }

  const mediaDefaultTypesXml = Array.from(usedMediaTypes.entries())
    .map(([ext, contentType]) => `<Default Extension="${ext}" ContentType="${contentType}"/>`)
    .join('');

  const contentTypesXml =
    `${XML_HEADER}` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      mediaDefaultTypesXml +
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>` +
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
      `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
      slideContentTypes.join('') +
    `</Types>`;

  const rootRelsXml =
    `${XML_HEADER}` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_TYPES.officeDocument}" Target="ppt/presentation.xml"/>` +
      `<Relationship Id="rId2" Type="${REL_TYPES.coreProperties}" Target="docProps/core.xml"/>` +
      `<Relationship Id="rId3" Type="${REL_TYPES.extendedProperties}" Target="docProps/app.xml"/>` +
    `</Relationships>`;

  const nowIso = new Date().toISOString();
  const coreXml =
    `${XML_HEADER}` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
    `xmlns:dcterms="http://purl.org/dc/terms/" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      `<dc:title>${escapeXml(title)}</dc:title>` +
      `<dc:creator>HTML para PowerPoint</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>` +
      `<dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>` +
    `</cp:coreProperties>`;

  const appXml =
    `${XML_HEADER}` +
    `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
      `<Application>HTML para PowerPoint</Application>` +
      `<Slides>${slides.length}</Slides>` +
      `<PresentationFormat>Widescreen</PresentationFormat>` +
    `</Properties>`;

  const sldSzType = aspectMode === 'viewport' ? 'custom' : 'screen16x9';
  const presentationXml =
    `${XML_HEADER}` +
    `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
      `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${slideIdLst.join('')}</p:sldIdLst>` +
      `<p:sldSz cx="${metrics.slideWidthEmu}" cy="${metrics.slideHeightEmu}" type="${sldSzType}"/>` +
      `<p:notesSz cx="${metrics.slideHeightEmu}" cy="${metrics.slideWidthEmu}"/>` +
    `</p:presentation>`;

  const presRelsXml =
    `${XML_HEADER}` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      presRels.join('') +
    `</Relationships>`;

  const slideMasterXml =
    `${XML_HEADER}` +
    `<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
      `<p:cSld>` +
        `<p:spTree>` +
          `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
          `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
        `</p:spTree>` +
      `</p:cSld>` +
      `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
      `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>` +
    `</p:sldMaster>`;

  const slideMasterRelsXml =
    `${XML_HEADER}` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_TYPES.slideLayout}" Target="../slideLayouts/slideLayout1.xml"/>` +
      `<Relationship Id="rId2" Type="${REL_TYPES.theme}" Target="../theme/theme1.xml"/>` +
    `</Relationships>`;

  const slideLayoutXml =
    `${XML_HEADER}` +
    `<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">` +
      `<p:cSld name="Em branco">` +
        `<p:spTree>` +
          `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
          `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
        `</p:spTree>` +
      `</p:cSld>` +
      `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>` +
    `</p:sldLayout>`;

  const slideLayoutRelsXml =
    `${XML_HEADER}` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_TYPES.slideMaster}" Target="../slideMasters/slideMaster1.xml"/>` +
    `</Relationships>`;

  const allEntries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'docProps/core.xml', data: coreXml },
    { name: 'docProps/app.xml', data: appXml },
    { name: 'ppt/presentation.xml', data: presentationXml },
    { name: 'ppt/_rels/presentation.xml.rels', data: presRelsXml },
    { name: 'ppt/theme/theme1.xml', data: buildThemeXml() },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: slideMasterXml },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: slideMasterRelsXml },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: slideLayoutXml },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: slideLayoutRelsXml },
    ...mediaEntries,
    ...entries,
  ];

  return createZip(allEntries);
}

