(() => {
  if (globalThis.__html2pptExtractor) return;

  const H = globalThis.__html2pptHelpers;
  const FREEZE_STYLE_ID = '__html2ppt_freeze__';
  const INLINE_TAGS = new Set([
    'SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'SMALL', 'MARK', 'CODE', 'SUB', 'SUP', 'A', 'ABBR', 'TIME', 'BR',
  ]);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'META', 'LINK', 'TITLE', 'HEAD', 'INPUT', 'TEMPLATE', 'OPTION']);
  const SLIDE_SELECTOR_CANDIDATES = [
    { selector: '.reveal .slides > section', mode: 'reveal' },
    { selector: 'section.bespoke-slide', mode: 'bespoke' },
    { selector: '.remark-slide-container', mode: 'remark' },
    { selector: 'section.slide', mode: 'section-slide' },
    { selector: '[data-slide]', mode: 'data-slide' },
    { selector: '.deck > section', mode: 'deck-section' },
    { selector: '.slides > section', mode: 'slides-section' },
    { selector: '.slide', mode: 'class-slide' },
    { selector: 'main > section', mode: 'main-section' },
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  function sendProgress(current, total, message) {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'HTML2PPT_PROGRESS', current, total, message }).catch(() => {});
      }
    } catch (_) {}
  }

  function injectFreezeStyle() {
    let style = document.getElementById(FREEZE_STYLE_ID);
    if (style) return style;
    style = document.createElement('style');
    style.id = FREEZE_STYLE_ID;
    style.textContent = `
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
        scroll-behavior: auto !important;
      }
    `;
    document.head.appendChild(style);
    return style;
  }

  function removeFreezeStyle() {
    const style = document.getElementById(FREEZE_STYLE_ID);
    if (style) style.remove();
  }

  function isElementDisplayed(el) {
    if (!el || el.nodeType !== 1) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (parseFloat(cs.opacity) <= 0.01) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  }

  function getEffectiveOpacity(el) {
    let op = 1;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      const val = parseFloat(cs.opacity);
      if (Number.isFinite(val)) op *= val;
      cur = cur.parentElement;
    }
    return op;
  }

  function parseZIndex(cs) {
    if (!cs) return 0;
    const z = parseInt(cs.zIndex, 10);
    return Number.isFinite(z) ? z : 0;
  }

  function scaleShadow(shadow, cssScale = 1) {
    if (!shadow || cssScale === 1) return shadow;
    return {
      ...shadow,
      offsetX: shadow.offsetX * cssScale,
      offsetY: shadow.offsetY * cssScale,
      blur: shadow.blur * cssScale,
      spread: shadow.spread * cssScale,
    };
  }

  function parseBorders(cs, cssScale = 1) {
    const make = (side) => {
      const width = H.parseCssLength(cs[`border${side}Width`]) * cssScale;
      const style = (cs[`border${side}Style`] || 'none').toLowerCase();
      const color = H.parseCssColor(cs[`border${side}Color`]);
      if (!(width > 0) || style === 'none' || style === 'hidden' || !color || color.alpha <= 0.001) {
        return { width: 0, style: 'none', color: null };
      }
      return { width, style, color };
    };
    return {
      top: make('Top'),
      right: make('Right'),
      bottom: make('Bottom'),
      left: make('Left'),
    };
  }

  function hasVisibleBorder(borders) {
    return (
      borders.top.width > 0 ||
      borders.right.width > 0 ||
      borders.bottom.width > 0 ||
      borders.left.width > 0
    );
  }

  function parseBorderRadius(cs, width, height, cssScale = 1) {
    const raw = [
      H.parseCssLength(cs.borderTopLeftRadius) * cssScale,
      H.parseCssLength(cs.borderTopRightRadius) * cssScale,
      H.parseCssLength(cs.borderBottomRightRadius) * cssScale,
      H.parseCssLength(cs.borderBottomLeftRadius) * cssScale,
    ];
    // Handle percentage-based border-radius like 50%
    const rawStr = cs.borderTopLeftRadius || '';
    let radius = Math.max(...raw);
    if (rawStr.includes('%')) {
      const pct = parseFloat(rawStr);
      if (Number.isFinite(pct)) {
        radius = (pct / 100) * Math.min(width, height);
      }
    }
    const minDim = Math.min(width, height);
    const isCircle =
      minDim > 0 &&
      Math.abs(width - height) <= Math.max(2, minDim * 0.12) &&
      radius >= minDim * 0.45;
    return { borderRadius: Math.min(radius, minDim / 2), isCircle };
  }

  function parseBackground(cs) {
    const fillColor = H.parseCssColor(cs.backgroundColor);
    const bgImg = cs.backgroundImage && cs.backgroundImage !== 'none' ? cs.backgroundImage : '';
    const linearGradient = bgImg ? H.parseLinearGradient(bgImg) : null;
    const radialGradient = !linearGradient && bgImg ? H.parseRadialGradient(bgImg) : null;
    const imageUrl = bgImg ? H.parseCssBackgroundUrl(bgImg) : null;
    return { fillColor, linearGradient, radialGradient, imageUrl };
  }

  function hasVisualBox(cs, bg, borders, shadow) {
    if (bg.linearGradient || bg.radialGradient) return true;
    if (bg.fillColor && bg.fillColor.alpha > 0.001) return true;
    if (hasVisibleBorder(borders)) return true;
    if (shadow) return true;
    return false;
  }

  function applyTextTransform(text, transform) {
    if (!text) return '';
    const t = (transform || 'none').toLowerCase();
    if (t === 'uppercase') return text.toUpperCase();
    if (t === 'lowercase') return text.toLowerCase();
    if (t === 'capitalize') {
      return text.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    }
    return text;
  }

  function getButtonMeta(el) {
    return {
      id: el.id || '',
      className: typeof el.className === 'string' ? el.className : '',
      title: el.getAttribute('title') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      text: (el.innerText || el.textContent || '').trim(),
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
    };
  }

  function detectControlsBar() {
    const navs = Array.from(document.querySelectorAll('nav, [role="navigation"], .bottom-dock, [aria-label*="controle" i], [aria-label*="control" i]'));
    for (const nav of navs) {
      const btns = Array.from(nav.querySelectorAll('button, [role="button"]'));
      const matched = btns.filter((b) => H.classifyControlAction(getButtonMeta(b), { ignoreDisabled: true }));
      if (matched.length >= 2) return nav;
    }

    // Fallback: fixed/sticky container holding >= 2 recognizable nav buttons
    const all = Array.from(document.querySelectorAll('div, footer, aside'));
    for (const el of all) {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      const btns = Array.from(el.querySelectorAll('button, [role="button"]'));
      const matched = btns.filter((b) => H.classifyControlAction(getButtonMeta(b), { ignoreDisabled: true }));
      if (matched.length >= 2 && el.getBoundingClientRect().height < 140) return el;
    }
    return null;
  }

  function detectSlides(customSelector) {
    if (customSelector && customSelector.trim()) {
      try {
        const list = Array.from(document.querySelectorAll(customSelector.trim()));
        if (list.length > 0) {
          return { elements: list, mode: 'custom' };
        }
      } catch (_) {}
    }

    for (const cand of SLIDE_SELECTOR_CANDIDATES) {
      const list = Array.from(document.querySelectorAll(cand.selector)).filter(
        (el) => !el.closest('[role="dialog"], .modal-backdrop')
      );
      if (list.length >= 2) {
        return { elements: list, mode: cand.mode };
      }
      if (list.length === 1 && cand.mode !== 'main-section') {
        return { elements: list, mode: cand.mode };
      }
    }

    return { elements: [], mode: 'single' };
  }

  function detectDeckStyle(slideElements) {
    if (slideElements.length <= 1) return 'single';
    const visible = slideElements.filter((el) => isElementDisplayed(el));
    if (visible.length <= 1) return 'interactive';
    return 'scroll';
  }

  function isElementPhotoSlot(el) {
    const tag = el.tagName;
    if (tag === 'IMG') return true;
    const hasFileImageInput = Boolean(el.querySelector(':scope > input[type="file"][accept*="image" i], :scope > input[type="file"]'));
    const hasDataPhotoSlot = el.hasAttribute('data-photo-slot');
    const directImg = el.querySelector(':scope > img');
    const hasVisibleImg = Boolean(directImg);
    return H.isPhotoSlotMeta({
      tagName: tag,
      hasFileImageInput,
      hasDataPhotoSlot,
      className: typeof el.className === 'string' ? el.className : '',
      hasVisibleImg,
    });
  }

  function isInlineOnlyElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (!INLINE_TAGS.has(el.tagName)) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'inline-flex' || cs.display === 'inline-grid' || cs.display === 'block' || cs.display === 'flex' || cs.display === 'grid') {
      return false;
    }
    const bg = parseBackground(cs);
    const borders = parseBorders(cs);
    const shadow = H.parseBoxShadow(cs.boxShadow);
    return !hasVisualBox(cs, bg, borders, shadow);
  }

  function hasDirectTextContent(el) {
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function canFlattenTextRuns(el) {
    let hasText = false;
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        if (node.nodeValue && node.nodeValue.trim()) hasText = true;
      } else if (node.nodeType === 1) {
        if (SKIP_TAGS.has(node.tagName)) continue;
        if (node.tagName === 'BR') continue;
        if (!isInlineOnlyElement(node)) return false;
        if (node.textContent && node.textContent.trim()) hasText = true;
        if (!canFlattenTextRuns(node)) return false;
      }
    }
    return hasText;
  }

  function collectRuns(node, runs, inheritedOpacity, cssScale = 1) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const raw = child.nodeValue;
        if (!raw) continue;
        const parent = child.parentElement;
        const cs = getComputedStyle(parent);
        const collapsed = raw.replace(/\s+/g, ' ');
        if (!collapsed) continue;
        const fontWeight = parseInt(cs.fontWeight, 10);
        const bold = Number.isFinite(fontWeight) ? fontWeight >= 600 : cs.fontWeight === 'bold';
        const color = H.parseCssColor(cs.color) || { hex: '14241C', alpha: 1 };
        const letterSpacing = H.parseCssLength(cs.letterSpacing) * cssScale;
        runs.push({
          text: applyTextTransform(collapsed, cs.textTransform),
          fontSize: (H.parseCssLength(cs.fontSize) || 14) * cssScale,
          fontFamily: cs.fontFamily || 'Segoe UI',
          bold,
          italic: cs.fontStyle === 'italic' || cs.fontStyle === 'oblique',
          underline: (cs.textDecorationLine || cs.textDecoration || '').includes('underline'),
          color: { hex: color.hex, alpha: color.alpha * inheritedOpacity },
          letterSpacing,
        });
      } else if (child.nodeType === 1) {
        if (SKIP_TAGS.has(child.tagName)) continue;
        if (child.tagName === 'BR') {
          runs.push({ text: '\n' });
          continue;
        }
        collectRuns(child, runs, inheritedOpacity, cssScale);
      }
    }
  }

  function trimRunEdges(runs) {
    if (runs.length === 0) return runs;
    // Trim leading whitespace of first text run
    for (let i = 0; i < runs.length; i++) {
      if (runs[i].text === '\n') break;
      runs[i].text = runs[i].text.replace(/^\s+/, '');
      if (runs[i].text.length > 0) break;
    }
    // Trim trailing whitespace of last text run
    for (let i = runs.length - 1; i >= 0; i--) {
      if (runs[i].text === '\n') break;
      runs[i].text = runs[i].text.replace(/\s+$/, '');
      if (runs[i].text.length > 0) break;
    }
    return runs.filter((r) => r.text.length > 0);
  }

  function getTextBounds(el, originX, originY, cssScale = 1) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      if (r && r.width > 0.5 && r.height > 0.5) {
        return {
          x: r.left - originX,
          y: r.top - originY,
          width: r.width,
          height: r.height,
        };
      }
    } catch (_) {}

    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const pl = H.parseCssLength(cs.paddingLeft) * cssScale;
    const pr = H.parseCssLength(cs.paddingRight) * cssScale;
    const pt = H.parseCssLength(cs.paddingTop) * cssScale;
    const pb = H.parseCssLength(cs.paddingBottom) * cssScale;
    const bl = H.parseCssLength(cs.borderLeftWidth) * cssScale;
    const br = H.parseCssLength(cs.borderRightWidth) * cssScale;
    const bt = H.parseCssLength(cs.borderTopWidth) * cssScale;
    const bb = H.parseCssLength(cs.borderBottomWidth) * cssScale;
    return {
      x: rect.left - originX + bl + pl,
      y: rect.top - originY + bt + pt,
      width: Math.max(4, rect.width - bl - br - pl - pr),
      height: Math.max(4, rect.height - bt - bb - pt - pb),
    };
  }

  const MAX_RASTER_DIM = 4096;
  const NATIVE_PPTX_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif']);
  const imageCaptureCache = new Map();

  function getDataUrlMime(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return '';
    const match = dataUrl.match(/^data:([^;,]+)/i);
    return match ? match[1].trim().toLowerCase() : '';
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.readAsDataURL(blob);
    });
  }

  function rasterizeDrawableToPng(drawable, naturalW, naturalH) {
    const w = Math.max(1, Math.round(naturalW || 0));
    const h = Math.max(1, Math.round(naturalH || 0));
    if (!(w > 0 && h > 0)) return null;
    const scale = Math.min(1, MAX_RASTER_DIM / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(drawable, 0, 0, cw, ch);
    return canvas.toDataURL('image/png');
  }

  function loadImageFromSrc(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  async function blobToHdCapture(blob) {
    const mime = (blob.type || '').split(';')[0].trim().toLowerCase();
    if (NATIVE_PPTX_IMAGE_MIME.has(mime)) {
      const dataUrl = await blobToDataUrl(blob);
      let naturalWidth = 0;
      let naturalHeight = 0;
      if (typeof createImageBitmap === 'function') {
        try {
          const bmp = await createImageBitmap(blob);
          naturalWidth = bmp.width;
          naturalHeight = bmp.height;
          if (typeof bmp.close === 'function') bmp.close();
        } catch (_) {}
      }
      return { dataUrl, sourceUrl: null, naturalWidth, naturalHeight };
    }

    // Non-native format (WebP, AVIF, SVG, BMP, etc.) -> lossless HD PNG at native dimensions
    if (typeof createImageBitmap === 'function' && mime !== 'image/svg+xml') {
      try {
        const bmp = await createImageBitmap(blob);
        const dataUrl = rasterizeDrawableToPng(bmp, bmp.width, bmp.height);
        const nw = bmp.width;
        const nh = bmp.height;
        if (typeof bmp.close === 'function') bmp.close();
        if (dataUrl) return { dataUrl, sourceUrl: null, naturalWidth: nw, naturalHeight: nh };
      } catch (_) {}
    }

    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await loadImageFromSrc(objUrl);
      const nw = img.naturalWidth || img.width || 0;
      const nh = img.naturalHeight || img.height || 0;
      const dataUrl = rasterizeDrawableToPng(img, nw, nh);
      if (dataUrl) return { dataUrl, sourceUrl: null, naturalWidth: nw, naturalHeight: nh };
    } finally {
      URL.revokeObjectURL(objUrl);
    }
    return null;
  }

  async function fetchUrlAsHdCapture(resolvedUrl) {
    try {
      const res = await fetch(resolvedUrl, { credentials: 'include' });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size === 0) return null;
      return await blobToHdCapture(blob);
    } catch (_) {
      return null;
    }
  }

  function resolveAbsoluteUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      return new URL(rawUrl, document.baseURI).href;
    } catch (_) {
      return rawUrl;
    }
  }

  async function captureImageAsDataUrl(imgEl) {
    if (!imgEl || !imgEl.complete || !(imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0)) {
      return null;
    }
    const naturalWidth = imgEl.naturalWidth;
    const naturalHeight = imgEl.naturalHeight;
    const rawSrc = imgEl.currentSrc || imgEl.getAttribute('src') || '';
    if (!rawSrc) return null;

    const cacheKey = `img:${rawSrc}`;
    if (imageCaptureCache.has(cacheKey)) {
      const cached = imageCaptureCache.get(cacheKey);
      return cached ? { ...cached, naturalWidth: cached.naturalWidth || naturalWidth, naturalHeight: cached.naturalHeight || naturalHeight } : null;
    }

    let result = null;
    if (rawSrc.startsWith('data:')) {
      const mime = getDataUrlMime(rawSrc);
      if (NATIVE_PPTX_IMAGE_MIME.has(mime)) {
        result = { dataUrl: rawSrc, sourceUrl: null, naturalWidth, naturalHeight };
      } else {
        try {
          const dataUrl = rasterizeDrawableToPng(imgEl, naturalWidth, naturalHeight);
          if (dataUrl) result = { dataUrl, sourceUrl: null, naturalWidth, naturalHeight };
        } catch (_) {}
      }
    } else {
      const resolvedUrl = resolveAbsoluteUrl(rawSrc);
      // 1. Prefer fetching original bytes (preserves full HD PNG/JPEG/GIF without recompression)
      const fetched = await fetchUrlAsHdCapture(resolvedUrl);
      if (fetched && fetched.dataUrl) {
        result = {
          dataUrl: fetched.dataUrl,
          sourceUrl: null,
          naturalWidth: fetched.naturalWidth || naturalWidth,
          naturalHeight: fetched.naturalHeight || naturalHeight,
        };
      }

      // 2. Fallback: draw loaded <img> to offscreen canvas at full native resolution
      if (!result) {
        try {
          const dataUrl = rasterizeDrawableToPng(imgEl, naturalWidth, naturalHeight);
          if (dataUrl) {
            result = { dataUrl, sourceUrl: null, naturalWidth, naturalHeight };
          }
        } catch (_) {
          // Canvas tainted by cross-origin image -> defer to extension popup with host_permissions
          if (/^https?:\/\//i.test(resolvedUrl)) {
            result = { dataUrl: null, sourceUrl: resolvedUrl, naturalWidth, naturalHeight };
          }
        }
      }
    }

    imageCaptureCache.set(cacheKey, result);
    return result;
  }

  async function captureUrlAsDataUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const cacheKey = `url:${rawUrl}`;
    if (imageCaptureCache.has(cacheKey)) {
      return imageCaptureCache.get(cacheKey);
    }

    let result = null;
    if (rawUrl.startsWith('data:')) {
      const mime = getDataUrlMime(rawUrl);
      try {
        const img = await loadImageFromSrc(rawUrl);
        const nw = img.naturalWidth || img.width || 0;
        const nh = img.naturalHeight || img.height || 0;
        if (NATIVE_PPTX_IMAGE_MIME.has(mime)) {
          result = { dataUrl: rawUrl, sourceUrl: null, naturalWidth: nw, naturalHeight: nh };
        } else {
          const dataUrl = rasterizeDrawableToPng(img, nw, nh);
          if (dataUrl) result = { dataUrl, sourceUrl: null, naturalWidth: nw, naturalHeight: nh };
        }
      } catch (_) {
        if (NATIVE_PPTX_IMAGE_MIME.has(mime)) {
          result = { dataUrl: rawUrl, sourceUrl: null, naturalWidth: 0, naturalHeight: 0 };
        }
      }
    } else {
      const resolvedUrl = resolveAbsoluteUrl(rawUrl);
      const fetched = await fetchUrlAsHdCapture(resolvedUrl);
      if (fetched && fetched.dataUrl) {
        result = fetched;
      } else if (/^https?:\/\//i.test(resolvedUrl)) {
        // Cross-origin CSS background-image -> defer to extension popup
        result = { dataUrl: null, sourceUrl: resolvedUrl, naturalWidth: 0, naturalHeight: 0 };
      }
    }

    imageCaptureCache.set(cacheKey, result);
    return result;
  }

  async function emitImageElementFromImg(imgEl, opts) {
    const { originX, originY, cssScale, elements, domOrderRef, layerPriority, elZ } = opts;
    if (!imgEl || !isElementDisplayed(imgEl)) return false;
    const captured = await captureImageAsDataUrl(imgEl);
    if (!captured || (!captured.dataUrl && !captured.sourceUrl)) return false;

    const r = imgEl.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5) return false;
    const ics = getComputedStyle(imgEl);
    const boxX = r.left - originX;
    const boxY = r.top - originY;
    const boxWidth = r.width;
    const boxHeight = r.height;
    const objectFit = ics.objectFit || 'fill';
    const objectPosition = ics.objectPosition || '50% 50%';
    const placement = H.computeImagePlacement({
      boxX,
      boxY,
      boxWidth,
      boxHeight,
      naturalWidth: captured.naturalWidth,
      naturalHeight: captured.naturalHeight,
      objectFit,
      objectPosition,
    });
    const borders = parseBorders(ics, cssScale);
    const shadow = scaleShadow(H.parseBoxShadow(ics.boxShadow), cssScale);
    const { borderRadius, isCircle } = parseBorderRadius(ics, placement.width, placement.height, cssScale);

    elements.push({
      type: 'image',
      name: imgEl.getAttribute('alt') || imgEl.getAttribute('aria-label') || 'Imagem',
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      crop: placement.crop,
      dataUrl: captured.dataUrl,
      sourceUrl: captured.sourceUrl,
      naturalWidth: captured.naturalWidth,
      naturalHeight: captured.naturalHeight,
      objectFit,
      objectPosition,
      boxX,
      boxY,
      boxWidth,
      boxHeight,
      borders,
      borderRadius,
      isCircle,
      shadow,
      opacity: getEffectiveOpacity(imgEl),
      layerPriority,
      zIndex: elZ,
      domOrder: domOrderRef.value++,
    });
    return true;
  }

  async function rasterizeSvgToPng(svgEl, width, height) {
    try {
      const clone = svgEl.cloneNode(true);
      const cs = getComputedStyle(svgEl);
      const resolvedColor = cs.color || '#14241C';
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const w = Math.max(12, Math.round(width));
      const h = Math.max(12, Math.round(height));
      const maxDim = Math.max(w, h, 1);
      const scale = Math.min(6, Math.max(2, 3840 / maxDim));
      const cw = Math.max(12, Math.round(w * scale));
      const ch = Math.max(12, Math.round(h * scale));
      clone.setAttribute('width', String(cw));
      clone.setAttribute('height', String(ch));

      let markup = new XMLSerializer().serializeToString(clone);
      markup = markup.replace(/currentColor/gi, resolvedColor);

      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = dataUrl;
      });

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } catch (_) {
      return null;
    }
  }

  function extractSimpleSvgAsNative(svgEl, opts) {
    const { originX, originY, elements, domOrderRef, layerPriority, elZ, effOpacity, cssScale } = opts;
    const svgRect = svgEl.getBoundingClientRect();
    let svgScale = cssScale || 1;
    const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
    if (vb && vb.width > 0 && vb.height > 0 && svgRect.width > 0 && svgRect.height > 0) {
      svgScale = Math.min(svgRect.width / vb.width, svgRect.height / vb.height);
    }

    const primitives = svgEl.querySelectorAll('rect, circle, ellipse, text');
    let emitted = 0;

    for (const node of primitives) {
      const ncs = getComputedStyle(node);
      if (ncs.display === 'none' || ncs.visibility === 'hidden') continue;
      const nodeOpacity = parseFloat(ncs.opacity);
      const localAlpha = Number.isFinite(nodeOpacity) ? nodeOpacity : 1;
      if (localAlpha <= 0.01) continue;

      const pr = node.getBoundingClientRect();
      if (pr.width < 0.5 || pr.height < 0.5) continue;

      const tag = node.tagName.toLowerCase();
      const px = pr.left - originX;
      const py = pr.top - originY;
      const pw = pr.width;
      const ph = pr.height;
      const totalOpacity = effOpacity * localAlpha;

      if (tag === 'rect' || tag === 'circle' || tag === 'ellipse') {
        const fillAttr = node.getAttribute('fill');
        const fill = fillAttr === 'none' ? null : H.parseCssColor(ncs.fill);
        const strokeAttr = node.getAttribute('stroke');
        const stroke = strokeAttr === 'none' ? null : H.parseCssColor(ncs.stroke);
        const rawStrokeW = parseFloat(node.getAttribute('stroke-width')) || H.parseCssLength(ncs.strokeWidth) || 0;
        const strokeWidth = stroke && stroke.alpha > 0.001 && rawStrokeW > 0 ? rawStrokeW * svgScale : 0;

        if ((!fill || fill.alpha <= 0.001) && strokeWidth <= 0) continue;

        const isCircle = tag === 'circle' || tag === 'ellipse';
        let borderRadius = isCircle ? Math.min(pw, ph) / 2 : 0;
        if (tag === 'rect') {
          const rxAttr = parseFloat(node.getAttribute('rx') || node.getAttribute('ry') || '0');
          if (Number.isFinite(rxAttr) && rxAttr > 0) {
            borderRadius = Math.min(rxAttr * svgScale, Math.min(pw, ph) / 2);
          }
        }

        const sideBorder =
          strokeWidth > 0 && stroke
            ? { width: strokeWidth, style: 'solid', color: stroke }
            : { width: 0, style: 'none', color: null };

        elements.push({
          type: 'shape',
          name: `SVG ${tag}`,
          x: px,
          y: py,
          width: pw,
          height: ph,
          fillColor: fill && fill.alpha > 0.001 ? fill : null,
          linearGradient: null,
          radialGradient: null,
          borders: { top: sideBorder, right: sideBorder, bottom: sideBorder, left: sideBorder },
          borderRadius,
          isCircle,
          shadow: null,
          opacity: totalOpacity,
          layerPriority,
          zIndex: elZ,
          domOrder: domOrderRef.value++,
        });
        emitted++;
      } else if (tag === 'text') {
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;

        const fill = H.parseCssColor(ncs.fill) || H.parseCssColor(ncs.color) || { hex: '14241C', alpha: 1 };
        const rawFontSize = parseFloat(node.getAttribute('font-size')) || H.parseCssLength(ncs.fontSize) || 13;
        const fontSize = rawFontSize * svgScale;
        const rawLetterSpacing = parseFloat(node.getAttribute('letter-spacing')) || H.parseCssLength(ncs.letterSpacing) || 0;
        const letterSpacing = rawLetterSpacing * svgScale;
        const fontWeight = parseInt(ncs.fontWeight, 10);
        const bold = Number.isFinite(fontWeight) ? fontWeight >= 600 : ncs.fontWeight === 'bold';
        const anchor = (node.getAttribute('text-anchor') || ncs.textAnchor || 'start').toLowerCase();
        const textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';

        const padX = Math.max(4, pw * 0.08);
        const boxW = pw + padX * 2;
        const boxX = textAlign === 'center' ? px - padX : textAlign === 'right' ? px - padX * 2 : px;
        const boxH = Math.max(ph, fontSize * 1.35);
        const boxY = py - (boxH - ph) / 2;

        elements.push({
          type: 'text',
          name: 'SVG text',
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          noPad: true,
          textAlign,
          valign: 'middle',
          fontSize,
          fontFamily: node.getAttribute('font-family') || ncs.fontFamily || 'Segoe UI',
          paragraphs: [
            {
              align: textAlign,
              runs: [
                {
                  text: applyTextTransform(text, ncs.textTransform),
                  fontSize,
                  fontFamily: node.getAttribute('font-family') || ncs.fontFamily || 'Segoe UI',
                  bold,
                  italic: ncs.fontStyle === 'italic' || ncs.fontStyle === 'oblique',
                  color: { hex: fill.hex, alpha: fill.alpha * totalOpacity },
                  letterSpacing,
                },
              ],
            },
          ],
          opacity: 1,
          layerPriority,
          zIndex: elZ + 0.1,
          domOrder: domOrderRef.value++,
        });
        emitted++;
      }
    }

    return emitted > 0;
  }

  function extractPseudoElement(el, pseudo, originX, originY, layerPriority, zBase, domOrderRef, elements, cssScale = 1) {
    const ps = getComputedStyle(el, pseudo);
    if (!ps || ps.content === 'none' || ps.content === 'normal' || ps.display === 'none' || parseFloat(ps.opacity) <= 0.01) {
      return;
    }
    const bg = parseBackground(ps);
    const borders = parseBorders(ps, cssScale);
    const shadow = scaleShadow(H.parseBoxShadow(ps.boxShadow), cssScale);
    if (!hasVisualBox(ps, bg, borders, shadow)) return;

    const parentRect = el.getBoundingClientRect();
    let w = H.parseCssLength(ps.width) * cssScale;
    let h = H.parseCssLength(ps.height) * cssScale;
    if (w <= 0) {
      if (ps.left !== 'auto' && ps.right !== 'auto') {
        w = parentRect.width - (H.parseCssLength(ps.left) + H.parseCssLength(ps.right)) * cssScale;
      }
    }
    if (h <= 0) {
      if (ps.top !== 'auto' && ps.bottom !== 'auto') {
        h = parentRect.height - (H.parseCssLength(ps.top) + H.parseCssLength(ps.bottom)) * cssScale;
      }
    }
    if (!(w > 0.5 && h > 0.5)) return;

    let x = parentRect.left - originX;
    let y = parentRect.top - originY;
    if (ps.position === 'absolute') {
      if (ps.left !== 'auto') x = parentRect.left - originX + H.parseCssLength(ps.left) * cssScale;
      else if (ps.right !== 'auto') x = parentRect.right - originX - H.parseCssLength(ps.right) * cssScale - w;
      if (ps.top !== 'auto') y = parentRect.top - originY + H.parseCssLength(ps.top) * cssScale;
      else if (ps.bottom !== 'auto') y = parentRect.bottom - originY - H.parseCssLength(ps.bottom) * cssScale - h;
    } else {
      y = parentRect.top - originY + (parentRect.height - h) / 2;
    }

    const { borderRadius, isCircle } = parseBorderRadius(ps, w, h, cssScale);
    const zIndex = zBase + parseZIndex(ps);
    elements.push({
      type: 'shape',
      name: `${el.tagName} ${pseudo}`,
      x,
      y,
      width: w,
      height: h,
      fillColor: bg.fillColor,
      linearGradient: bg.linearGradient,
      radialGradient: bg.radialGradient,
      borders,
      borderRadius,
      isCircle,
      shadow,
      opacity: parseFloat(ps.opacity) * getEffectiveOpacity(el),
      layerPriority,
      zIndex,
      domOrder: domOrderRef.value++,
    });
  }

  async function extractTree(rootEl, context) {
    const {
      originX,
      originY,
      cssScale = 1,
      elements,
      domOrderRef,
      layerPriority,
      zOffset,
      skipSet,
      controlsBar,
      keepControls,
      controlActionsOut,
    } = context;

    const walk = async (el, stackZ) => {
      if (!el || el.nodeType !== 1) return;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (skipSet && skipSet.has(el)) return;
      if (!keepControls && controlsBar && el === controlsBar) return;

      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const localOpacity = parseFloat(cs.opacity);
      if (Number.isFinite(localOpacity) && localOpacity <= 0.01) return;

      // Elements with display: contents generate no box of their own (0x0 rect),
      // so skip box emission and traverse their child elements directly.
      if (cs.display === 'contents') {
        for (const child of el.childNodes) {
          if (child.nodeType === 1) {
            await walk(child, stackZ);
          }
        }
        return;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width < 0.5 || rect.height < 0.5) return;

      const elZ = Math.max(stackZ, zOffset + parseZIndex(cs));
      const x = rect.left - originX;
      const y = rect.top - originY;
      const width = rect.width;
      const height = rect.height;
      const effOpacity = getEffectiveOpacity(el);

      // Register control action hit-areas when inside controlsBar
      if (keepControls && controlsBar && controlsBar.contains(el) && (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button')) {
        const action = H.classifyControlAction(getButtonMeta(el));
        if (action && controlActionsOut) {
          controlActionsOut.push({
            type: 'hit-area',
            name: `Controle ${action}`,
            x,
            y,
            width,
            height,
            controlAction: action,
            layerPriority: 5,
            zIndex: elZ + 1000,
            domOrder: domOrderRef.value++,
          });
        }
      }

      // 1. Photo slots & <img>
      if (el.tagName === 'IMG') {
        const emitted = await emitImageElementFromImg(el, {
          originX,
          originY,
          cssScale,
          elements,
          domOrderRef,
          layerPriority,
          elZ,
        });
        if (emitted) return;

        const bg = parseBackground(cs);
        const borders = parseBorders(cs, cssScale);
        const shadow = scaleShadow(H.parseBoxShadow(cs.boxShadow), cssScale);
        const { borderRadius, isCircle } = parseBorderRadius(cs, width, height, cssScale);
        elements.push({
          type: 'image-placeholder',
          name: el.getAttribute('aria-label') || el.getAttribute('alt') || 'Imagem',
          x,
          y,
          width,
          height,
          fillColor: bg.fillColor,
          borders,
          borderRadius,
          isCircle,
          shadow,
          opacity: effOpacity,
          placeholderText: 'inclua sua imagem aqui',
          layerPriority,
          zIndex: elZ,
          domOrder: domOrderRef.value++,
        });
        return;
      }

      if (isElementPhotoSlot(el)) {
        const bg = parseBackground(cs);
        const borders = parseBorders(cs, cssScale);
        const shadow = scaleShadow(H.parseBoxShadow(cs.boxShadow), cssScale);
        const { borderRadius, isCircle } = parseBorderRadius(cs, width, height, cssScale);

        const loadedImg = Array.from(el.querySelectorAll('img')).find(
          (img) => isElementDisplayed(img) && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
        );
        if (loadedImg) {
          if (hasVisualBox(cs, bg, borders, shadow)) {
            elements.push({
              type: 'shape',
              name: el.className && typeof el.className === 'string' ? el.className.split(' ')[0] : el.tagName,
              x,
              y,
              width,
              height,
              fillColor: bg.fillColor,
              linearGradient: bg.linearGradient,
              radialGradient: bg.radialGradient,
              borders,
              borderRadius,
              isCircle,
              shadow,
              opacity: effOpacity,
              layerPriority,
              zIndex: elZ,
              domOrder: domOrderRef.value++,
            });
          }
          const emitted = await emitImageElementFromImg(loadedImg, {
            originX,
            originY,
            cssScale,
            elements,
            domOrderRef,
            layerPriority,
            elZ: elZ + 0.05,
          });
          if (emitted) return; // Do not descend into upload prompts/action buttons
        }

        elements.push({
          type: 'image-placeholder',
          name: el.getAttribute('aria-label') || el.getAttribute('alt') || 'Imagem',
          x,
          y,
          width,
          height,
          fillColor: bg.fillColor,
          borders,
          borderRadius,
          isCircle,
          shadow,
          opacity: effOpacity,
          placeholderText: 'inclua sua imagem aqui',
          layerPriority,
          zIndex: elZ,
          domOrder: domOrderRef.value++,
        });
        return; // Do not descend into photo slot inner hints/overlays
      }

      // 1b. <canvas> elements
      if (el.tagName === 'CANVAS' && el.width > 0 && el.height > 0) {
        try {
          const dataUrl = el.toDataURL('image/png');
          if (dataUrl && dataUrl.length > 32) {
            const borders = parseBorders(cs, cssScale);
            const shadow = scaleShadow(H.parseBoxShadow(cs.boxShadow), cssScale);
            const { borderRadius, isCircle } = parseBorderRadius(cs, width, height, cssScale);
            elements.push({
              type: 'image',
              name: el.getAttribute('aria-label') || 'Canvas',
              x,
              y,
              width,
              height,
              crop: null,
              dataUrl,
              sourceUrl: null,
              naturalWidth: el.width,
              naturalHeight: el.height,
              objectFit: 'fill',
              objectPosition: '50% 50%',
              boxX: x,
              boxY: y,
              boxWidth: width,
              boxHeight: height,
              borders,
              borderRadius,
              isCircle,
              shadow,
              opacity: effOpacity,
              layerPriority,
              zIndex: elZ,
              domOrder: domOrderRef.value++,
            });
            return;
          }
        } catch (_) {}
      }

      // 2. <svg>: simple SVGs with shapes/text convert to native editable PowerPoint shapes;
      // complex SVGs (paths, gradients, icons) rasterize to crisp PNG.
      if (el.tagName.toUpperCase() === 'SVG') {
        const maxDim = Math.max(width, height);
        const descendants = Array.from(el.querySelectorAll('*'));
        const tagNames = descendants.map((n) => n.tagName.toLowerCase());
        const hasText = tagNames.includes('text');
        const hasUrlPaint = descendants.some((n) => {
          const f = n.getAttribute('fill') || '';
          const s = n.getAttribute('stroke') || '';
          return f.includes('url(') || s.includes('url(');
        });

        if ((maxDim > 48 || hasText) && H.canConvertSvgToNative({ tagNames, hasUrlPaint })) {
          const converted = extractSimpleSvgAsNative(el, {
            originX,
            originY,
            elements,
            domOrderRef,
            layerPriority,
            elZ,
            effOpacity,
            cssScale,
          });
          if (converted) return;
        }

        const dataUrl = await rasterizeSvgToPng(el, width, height);
        if (dataUrl) {
          elements.push({
            type: 'svg-icon',
            name: maxDim <= 48 ? 'Icone SVG' : 'Ilustracao SVG',
            x,
            y,
            width,
            height,
            dataUrl,
            opacity: effOpacity,
            layerPriority,
            zIndex: elZ,
            domOrder: domOrderRef.value++,
          });
          return;
        }

        elements.push({
          type: 'image-placeholder',
          name: 'SVG',
          x,
          y,
          width,
          height,
          borderRadius: 8,
          isCircle: false,
          placeholderText: 'inclua sua imagem aqui',
          opacity: effOpacity,
          layerPriority,
          zIndex: elZ,
          domOrder: domOrderRef.value++,
        });
        return;
      }

      // 3. Emit shape for visual container
      const bg = parseBackground(cs);
      const borders = parseBorders(cs, cssScale);
      const shadow = scaleShadow(H.parseBoxShadow(cs.boxShadow), cssScale);
      const { borderRadius, isCircle } = parseBorderRadius(cs, width, height, cssScale);
      if (hasVisualBox(cs, bg, borders, shadow)) {
        elements.push({
          type: 'shape',
          name: el.className && typeof el.className === 'string' ? el.className.split(' ')[0] : el.tagName,
          x,
          y,
          width,
          height,
          fillColor: bg.fillColor,
          linearGradient: bg.linearGradient,
          radialGradient: bg.radialGradient,
          borders,
          borderRadius,
          isCircle,
          shadow,
          opacity: effOpacity,
          layerPriority,
          zIndex: elZ,
          domOrder: domOrderRef.value++,
        });
      }

      // 3b. CSS background-image: url(...)
      if (bg.imageUrl) {
        const bgCap = await captureUrlAsDataUrl(bg.imageUrl);
        if (bgCap && (bgCap.dataUrl || bgCap.sourceUrl)) {
          const rawSize = (cs.backgroundSize || 'auto').trim().toLowerCase();
          const bgFit = rawSize.includes('cover') ? 'cover' : rawSize.includes('contain') ? 'contain' : 'fill';
          const bgPos = cs.backgroundPosition || '50% 50%';
          const placement = H.computeImagePlacement({
            boxX: x,
            boxY: y,
            boxWidth: width,
            boxHeight: height,
            naturalWidth: bgCap.naturalWidth,
            naturalHeight: bgCap.naturalHeight,
            objectFit: bgFit,
            objectPosition: bgPos,
          });
          elements.push({
            type: 'image',
            name: el.getAttribute('aria-label') || 'Imagem de fundo',
            x: placement.x,
            y: placement.y,
            width: placement.width,
            height: placement.height,
            crop: placement.crop,
            dataUrl: bgCap.dataUrl,
            sourceUrl: bgCap.sourceUrl,
            naturalWidth: bgCap.naturalWidth,
            naturalHeight: bgCap.naturalHeight,
            objectFit: bgFit,
            objectPosition: bgPos,
            boxX: x,
            boxY: y,
            boxWidth: width,
            boxHeight: height,
            borders: null,
            borderRadius,
            isCircle,
            shadow: null,
            opacity: effOpacity,
            layerPriority,
            zIndex: elZ + 0.02,
            domOrder: domOrderRef.value++,
          });
        }
      }

      // 4. Pseudo-element ::before
      extractPseudoElement(el, '::before', originX, originY, layerPriority, elZ, domOrderRef, elements, cssScale);

      // 5. Text block extraction (flatten inline runs into one native text box)
      if (canFlattenTextRuns(el)) {
        const runs = [];
        collectRuns(el, runs, effOpacity, cssScale);
        const trimmed = trimRunEdges(runs);
        if (trimmed.length > 0) {
          const tb = getTextBounds(el, originX, originY, cssScale);
          const rawFontSize = H.parseCssLength(cs.fontSize) || 14;
          const fontSize = rawFontSize * cssScale;
          const lineHeightPx = H.parseCssLength(cs.lineHeight);
          const lineHeightRatio = lineHeightPx > 0 ? lineHeightPx / rawFontSize : null;
          let textAlign = (cs.textAlign || 'left').toLowerCase();
          if (textAlign === 'start') textAlign = 'left';
          if (textAlign === 'end') textAlign = 'right';
          elements.push({
            type: 'text',
            name: el.tagName,
            x: tb.x,
            y: tb.y,
            width: Math.max(8, tb.width),
            height: Math.max(8, tb.height),
            textAlign,
            valign: 'top',
            fontSize,
            fontFamily: cs.fontFamily || 'Segoe UI',
            paragraphs: [{ align: textAlign, lineHeightRatio, runs: trimmed }],
            opacity: 1, // Already baked into run colors
            layerPriority,
            zIndex: elZ + 0.1,
            domOrder: domOrderRef.value++,
          });
        }
        extractPseudoElement(el, '::after', originX, originY, layerPriority, elZ, domOrderRef, elements, cssScale);
        return;
      }

      // 6. Mixed element: capture direct text nodes if any, then recurse into child elements
      for (const child of el.childNodes) {
        if (child.nodeType === 3) {
          const raw = child.nodeValue;
          if (raw && raw.trim()) {
            try {
              const range = document.createRange();
              range.selectNodeContents(child);
              const r = range.getBoundingClientRect();
              if (r && r.width > 0.5 && r.height > 0.5) {
                const fontWeight = parseInt(cs.fontWeight, 10);
                const color = H.parseCssColor(cs.color) || { hex: '14241C', alpha: 1 };
                const fontSize = (H.parseCssLength(cs.fontSize) || 14) * cssScale;
                elements.push({
                  type: 'text',
                  name: 'Texto',
                  x: r.left - originX,
                  y: r.top - originY,
                  width: Math.max(8, r.width),
                  height: Math.max(8, r.height),
                  textAlign: (cs.textAlign || 'left').replace('start', 'left').replace('end', 'right'),
                  valign: 'top',
                  fontSize,
                  fontFamily: cs.fontFamily || 'Segoe UI',
                  paragraphs: [
                    {
                      align: 'left',
                      runs: [
                        {
                          text: applyTextTransform(raw.replace(/\s+/g, ' ').trim(), cs.textTransform),
                          fontSize,
                          fontFamily: cs.fontFamily || 'Segoe UI',
                          bold: Number.isFinite(fontWeight) ? fontWeight >= 600 : cs.fontWeight === 'bold',
                          italic: cs.fontStyle === 'italic',
                          color: { hex: color.hex, alpha: color.alpha * effOpacity },
                          letterSpacing: H.parseCssLength(cs.letterSpacing) * cssScale,
                        },
                      ],
                    },
                  ],
                  opacity: 1,
                  layerPriority,
                  zIndex: elZ + 0.1,
                  domOrder: domOrderRef.value++,
                });
              }
            } catch (_) {}
          }
        } else if (child.nodeType === 1) {
          await walk(child, elZ);
        }
      }

      // 7. Pseudo-element ::after
      extractPseudoElement(el, '::after', originX, originY, layerPriority, elZ, domOrderRef, elements, cssScale);
    };

    await walk(rootEl, zOffset);
  }

  function findOpenModalOverlays() {
    const selectors = '[role="dialog"], [aria-modal="true"], dialog[open], .modal-backdrop.open, .modal.open, .modal.show';
    const candidates = Array.from(document.querySelectorAll(selectors)).filter((el) => isElementDisplayed(el));
    if (candidates.length > 0) return candidates;

    // Fallback: fixed overlays covering a significant portion of viewport
    const fixed = [];
    for (const el of document.querySelectorAll('body > *')) {
      if (SKIP_TAGS.has(el.tagName)) continue;
      if (!isElementDisplayed(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed') continue;
      const z = parseZIndex(cs);
      const r = el.getBoundingClientRect();
      if (z >= 50 && r.width >= window.innerWidth * 0.4 && r.height >= window.innerHeight * 0.35) {
        fixed.push(el);
      }
    }
    return fixed;
  }

  function findModalCloseButton(modalEl) {
    const explicit = modalEl.querySelector(
      '[aria-label*="fechar" i], [aria-label*="close" i], .modal-close, .btn-close, [data-dismiss="modal"], [data-close]'
    );
    if (explicit && isElementDisplayed(explicit)) return explicit;

    const btns = Array.from(modalEl.querySelectorAll('button, [role="button"]')).filter((b) => isElementDisplayed(b));
    for (const btn of btns) {
      const txt = (btn.innerText || btn.textContent || '').trim();
      if (txt === '×' || txt === '✕' || txt === 'X' || txt === 'x') return btn;
    }
    return btns[0] || null;
  }

  function collectModalTriggers(slideEl, controlsBar) {
    const rawCandidates = Array.from(slideEl.querySelectorAll('button, [role="button"], [aria-haspopup="dialog"], [data-modal], div, a, li'));
    const chosen = [];

    for (const el of rawCandidates) {
      if (!isElementDisplayed(el)) continue;
      if (controlsBar && controlsBar.contains(el)) continue;
      if (el.closest('[role="dialog"], [aria-modal="true"], .modal-backdrop')) continue;
      if (el.isContentEditable && el.getAttribute('contenteditable') === 'true') continue;
      if (isElementPhotoSlot(el) || el.closest('[data-photo-slot], .avatar-upload, .panel-avatar')) continue;
      if (el.tagName === 'A' && el.getAttribute('href') && !el.getAttribute('href').startsWith('#')) continue;

      const cs = getComputedStyle(el);
      if (cs.pointerEvents === 'none') continue;

      const isExplicit =
        el.tagName === 'BUTTON' ||
        el.getAttribute('role') === 'button' ||
        el.getAttribute('aria-haspopup') === 'dialog' ||
        el.hasAttribute('data-modal');
      const isCursorPointer = cs.cursor === 'pointer';

      if (!isExplicit && !isCursorPointer) continue;

      // Check hover-only hidden ancestors
      let hiddenAncestor = false;
      let cur = el.parentElement;
      while (cur && cur !== slideEl.parentElement) {
        const pcs = getComputedStyle(cur);
        if (parseFloat(pcs.opacity) <= 0.01 || pcs.pointerEvents === 'none') {
          hiddenAncestor = true;
          break;
        }
        cur = cur.parentElement;
      }
      if (hiddenAncestor) continue;

      // Skip descendants of an already selected candidate
      if (chosen.some((parent) => parent.contains(el))) continue;
      chosen.push(el);
    }

    return chosen;
  }

  async function captureSlideFrame(slideEl, slideDeckStyle, controlsBar, options, originX, originY, cssScale = 1) {
    const elements = [];
    const controlActionsOut = [];
    const domOrderRef = { value: 0 };

    // Determine background from body/html/slide
    const bodyCs = getComputedStyle(document.body);
    const htmlCs = getComputedStyle(document.documentElement);
    const slideCs = getComputedStyle(slideEl);
    const bgSlide = parseBackground(slideCs);
    const bgBody = parseBackground(bodyCs);
    const bgHtml = parseBackground(htmlCs);
    const background = {
      color:
        (bgSlide.fillColor && bgSlide.fillColor.alpha > 0.05 ? bgSlide.fillColor : null) ||
        (bgBody.fillColor && bgBody.fillColor.alpha > 0.05 ? bgBody.fillColor : null) ||
        (bgHtml.fillColor && bgHtml.fillColor.alpha > 0.05 ? bgHtml.fillColor : null) ||
        { hex: 'FFFFFF', alpha: 1 },
      linearGradient: bgSlide.linearGradient || bgBody.linearGradient || null,
      radialGradient: bgSlide.radialGradient || bgBody.radialGradient || null,
    };

    const skipSet = new Set();
    if (controlsBar) skipSet.add(controlsBar);

    // 0. Fixed decorative background accents (outside slide container, z-index <= 0)
    if (slideDeckStyle !== 'scroll') {
      for (const child of document.body.children) {
        if (SKIP_TAGS.has(child.tagName)) continue;
        if (child === controlsBar || child.contains(slideEl)) continue;
        if (child.matches('[role="dialog"], [aria-modal="true"], .modal-backdrop')) continue;
        const cs = getComputedStyle(child);
        if (cs.position === 'fixed' && parseZIndex(cs) <= 0 && isElementDisplayed(child)) {
          await extractTree(child, {
            originX,
            originY,
            cssScale: 1,
            elements,
            domOrderRef,
            layerPriority: 0,
            zOffset: 0,
            skipSet,
            controlsBar,
            keepControls: options.keepControls,
            controlActionsOut,
          });
        }
      }
    }

    // 1. Slide content
    await extractTree(slideEl, {
      originX,
      originY,
      cssScale,
      elements,
      domOrderRef,
      layerPriority: 1,
      zOffset: 0,
      skipSet,
      controlsBar,
      keepControls: options.keepControls,
      controlActionsOut,
    });

    // 2. Persistent chrome (headers / sidebars visible outside slide container, z-index > 0)
    if (slideDeckStyle !== 'scroll') {
      for (const child of document.body.children) {
        if (SKIP_TAGS.has(child.tagName)) continue;
        if (child === controlsBar || child.contains(slideEl)) continue;
        if (child.matches('[role="dialog"], [aria-modal="true"], .modal-backdrop')) continue;
        const cs = getComputedStyle(child);
        if ((cs.position === 'fixed' || cs.position === 'sticky') && parseZIndex(cs) > 0 && isElementDisplayed(child)) {
          await extractTree(child, {
            originX,
            originY,
            cssScale: 1,
            elements,
            domOrderRef,
            layerPriority: 2,
            zOffset: parseZIndex(cs),
            skipSet,
            controlsBar,
            keepControls: options.keepControls,
            controlActionsOut,
          });
        }
      }
    }

    // 3. Controls bar (only when keepControls is enabled)
    if (options.keepControls && controlsBar && isElementDisplayed(controlsBar)) {
      await extractTree(controlsBar, {
        originX,
        originY,
        cssScale: 1,
        elements,
        domOrderRef,
        layerPriority: 3,
        zOffset: 50,
        skipSet: null,
        controlsBar,
        keepControls: true,
        controlActionsOut,
      });
    }

    // Add control hit-areas on top
    for (const ha of controlActionsOut) {
      elements.push(ha);
    }

    return { background, elements };
  }

  async function captureModalsForSlide(slideEl, controlsBar, originX, originY) {
    const triggers = collectModalTriggers(slideEl, controlsBar);
    const captures = [];
    const baseline = new Set(findOpenModalOverlays());

    for (let i = 0; i < triggers.length; i++) {
      const trigger = triggers[i];
      const trigRect = trigger.getBoundingClientRect();
      if (trigRect.width < 1 || trigRect.height < 1) continue;

      try {
        trigger.click();
      } catch (_) {
        continue;
      }
      await nextFrame();
      await sleep(20);

      const nowOpen = findOpenModalOverlays();
      const modalEl = nowOpen.find((el) => !baseline.has(el));
      if (!modalEl) continue;

      const modalElements = [];
      const domOrderRef = { value: 0 };
      await extractTree(modalEl, {
        originX,
        originY,
        elements: modalElements,
        domOrderRef,
        layerPriority: 4,
        zOffset: 100,
        skipSet: null,
        controlsBar,
        keepControls: false,
        controlActionsOut: null,
      });

      const closeBtn = findModalCloseButton(modalEl);
      let closeRect = null;
      if (closeBtn) {
        const cr = closeBtn.getBoundingClientRect();
        closeRect = {
          x: cr.left - originX,
          y: cr.top - originY,
          width: cr.width,
          height: cr.height,
        };
      }

      const rawText = modalEl.innerText || modalEl.textContent || '';
      const heading = modalEl.querySelector('h1, h2, h3, h4');
      captures.push({
        triggerId: i,
        triggerRect: {
          x: trigRect.left - originX,
          y: trigRect.top - originY,
          width: trigRect.width,
          height: trigRect.height,
        },
        signature: H.normalizeModalSignature(rawText),
        title: heading ? heading.innerText.trim() : '',
        modalElements,
        closeRect,
      });

      // Close modal cleanly
      if (closeBtn) {
        try { closeBtn.click(); } catch (_) {}
      } else {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      await nextFrame();
      await sleep(15);
      if (findOpenModalOverlays().some((el) => el === modalEl)) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await nextFrame();
      }
    }

    return captures;
  }

  function findNavButton(controlsBar, actionName) {
    if (!controlsBar) return null;
    const btns = Array.from(controlsBar.querySelectorAll('button, [role="button"]'));
    return btns.find((b) => H.classifyControlAction(getButtonMeta(b), { ignoreDisabled: true }) === actionName) || null;
  }

  function getActiveSlideIndex(slideElements) {
    const idx = slideElements.findIndex((el) => isElementDisplayed(el));
    return idx >= 0 ? idx : 0;
  }

  async function navigateToSlide(targetIdx, slideElements, controlsBar) {
    let cur = getActiveSlideIndex(slideElements);
    if (cur === targetIdx) return;

    const homeBtn = findNavButton(controlsBar, 'firstslide');
    const prevBtn = findNavButton(controlsBar, 'previousslide');
    const nextBtn = findNavButton(controlsBar, 'nextslide');

    if (targetIdx === 0 && homeBtn && !homeBtn.disabled) {
      homeBtn.click();
      await nextFrame();
      cur = getActiveSlideIndex(slideElements);
      if (cur === 0) return;
    }

    // Try clicking prev/next buttons
    let guard = slideElements.length + 5;
    while (cur !== targetIdx && guard-- > 0) {
      if (cur < targetIdx && nextBtn && !nextBtn.disabled) {
        nextBtn.click();
      } else if (cur > targetIdx && prevBtn && !prevBtn.disabled) {
        prevBtn.click();
      } else {
        break;
      }
      await nextFrame();
      const nextCur = getActiveSlideIndex(slideElements);
      if (nextCur === cur) break;
      cur = nextCur;
    }

    // Fallback: keyboard ArrowRight / ArrowLeft
    guard = slideElements.length + 5;
    while (cur !== targetIdx && guard-- > 0) {
      const key = cur < targetIdx ? 'ArrowRight' : 'ArrowLeft';
      document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await nextFrame();
      const nextCur = getActiveSlideIndex(slideElements);
      if (nextCur === cur) break;
      cur = nextCur;
    }

    // Final fallback: direct active class toggling
    if (cur !== targetIdx) {
      slideElements.forEach((el, idx) => {
        el.classList.toggle('active', idx === targetIdx);
        el.classList.toggle('present', idx === targetIdx);
      });
      await nextFrame();
    }
  }

  function inspect(options = {}) {
    const { elements, mode } = detectSlides(options.customSelector);
    const controlsBar = detectControlsBar();
    const deckStyle = detectDeckStyle(elements);
    return {
      title: document.title || 'Apresentação',
      slideCount: elements.length > 0 ? elements.length : 1,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      isNarrowViewport: window.innerWidth < 1024,
      hasControlsBar: Boolean(controlsBar),
      detectedMode: mode,
      deckStyle,
    };
  }

  async function extract(options = {}) {
    imageCaptureCache.clear();
    const opts = {
      keepControls: options.keepControls !== false,
      includeModals: options.includeModals !== false,
      aspectMode: options.aspectMode || '16:9',
      customSelector: options.customSelector || '',
    };

    const { elements: slideElements } = detectSlides(opts.customSelector);
    const controlsBar = detectControlsBar();
    const deckStyle = detectDeckStyle(slideElements);
    const initialSlideIdx = deckStyle === 'interactive' ? getActiveSlideIndex(slideElements) : 0;
    const initialScrollY = window.scrollY;
    const initialClassList = slideElements.map((el) => el.className);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let frameWidth = vw;
    let frameHeight = vh;

    injectFreezeStyle();
    await nextFrame();

    const baseSlides = [];

    try {
      if (deckStyle === 'interactive') {
        const total = slideElements.length;
        for (let i = 0; i < total; i++) {
          sendProgress(i + 1, total, `Extraindo slide ${i + 1} de ${total}...`);
          await navigateToSlide(i, slideElements, controlsBar);
          await nextFrame();
          const slideEl = slideElements[i];
          const isDedicated = Boolean(slideEl && slideEl !== document.body && slideEl !== document.documentElement);
          const hasExternalControls = Boolean(opts.keepControls && controlsBar && !slideEl.contains(controlsBar));
          const bounds = H.computeSlideFrameBounds(
            slideEl.getBoundingClientRect(),
            slideEl.offsetWidth,
            vw,
            vh,
            isDedicated && !hasExternalControls
          );
          if (i === 0) {
            frameWidth = bounds.width;
            frameHeight = bounds.height;
          }
          const frame = await captureSlideFrame(
            slideEl,
            deckStyle,
            controlsBar,
            opts,
            bounds.originX,
            bounds.originY,
            bounds.cssScale
          );
          const modalCaptures = opts.includeModals
            ? await captureModalsForSlide(slideEl, controlsBar, bounds.originX, bounds.originY)
            : [];
          baseSlides.push({
            background: frame.background,
            elements: frame.elements,
            modalCaptures,
          });
        }
      } else if (deckStyle === 'scroll') {
        const total = slideElements.length;
        for (let i = 0; i < total; i++) {
          sendProgress(i + 1, total, `Extraindo slide ${i + 1} de ${total}...`);
          const slideEl = slideElements[i];
          slideEl.scrollIntoView({ behavior: 'instant', block: 'start' });
          await nextFrame();
          const isDedicated = Boolean(slideEl && slideEl !== document.body && slideEl !== document.documentElement);
          const bounds = H.computeSlideFrameBounds(
            slideEl.getBoundingClientRect(),
            slideEl.offsetWidth,
            vw,
            vh,
            isDedicated
          );
          if (i === 0) {
            frameWidth = bounds.width;
            frameHeight = bounds.height;
          }
          const frame = await captureSlideFrame(
            slideEl,
            deckStyle,
            controlsBar,
            opts,
            bounds.originX,
            bounds.originY,
            bounds.cssScale
          );
          baseSlides.push({
            background: frame.background,
            elements: frame.elements,
            modalCaptures: [],
          });
        }
      } else {
        sendProgress(1, 1, 'Extraindo apresentação...');
        const root = slideElements[0] || document.body;
        const isDedicated = Boolean(slideElements[0] && root !== document.body && root !== document.documentElement);
        const bounds = H.computeSlideFrameBounds(
          root.getBoundingClientRect(),
          root.offsetWidth,
          vw,
          vh,
          isDedicated
        );
        frameWidth = bounds.width;
        frameHeight = bounds.height;
        const frame = await captureSlideFrame(
          root,
          'single',
          controlsBar,
          opts,
          bounds.originX,
          bounds.originY,
          bounds.cssScale
        );
        const modalCaptures = opts.includeModals
          ? await captureModalsForSlide(root, controlsBar, bounds.originX, bounds.originY)
          : [];
        baseSlides.push({
          background: frame.background,
          elements: frame.elements,
          modalCaptures,
        });
      }
    } finally {
      if (deckStyle === 'interactive') {
        await navigateToSlide(initialSlideIdx, slideElements, controlsBar).catch(() => {});
        slideElements.forEach((el, idx) => {
          if (initialClassList[idx] != null && getActiveSlideIndex(slideElements) !== initialSlideIdx) {
            el.className = initialClassList[idx];
          }
        });
      } else if (deckStyle === 'scroll') {
        window.scrollTo({ top: initialScrollY, behavior: 'instant' });
      }
      removeFreezeStyle();
    }

    // Expand deduplicated modals into slides immediately following their base slide and link them
    const finalSlides = [];
    for (const base of baseSlides) {
      const baseFinalIndex = finalSlides.length + 1;
      const baseElements = [...base.elements];

      if (base.modalCaptures && base.modalCaptures.length > 0) {
        const { uniqueModals, triggerToModalIndex } = H.deduplicateModalCaptures(base.modalCaptures);

        // Link every trigger rect on the base slide to its deduplicated modal slide
        for (const cap of base.modalCaptures) {
          const uniqueIdx = triggerToModalIndex.get(cap.triggerId);
          if (uniqueIdx == null) continue;
          const modalSlideIndex = baseFinalIndex + 1 + uniqueIdx;
          baseElements.push({
            type: 'hit-area',
            name: `Abrir modal ${uniqueIdx + 1}`,
            x: cap.triggerRect.x,
            y: cap.triggerRect.y,
            width: cap.triggerRect.width,
            height: cap.triggerRect.height,
            linkToSlide: modalSlideIndex,
            layerPriority: 5,
            zIndex: 900,
            domOrder: 900000 + cap.triggerId,
          });
        }

        finalSlides.push({
          index: baseFinalIndex,
          background: base.background,
          elements: H.sortElementsByPaintOrder(baseElements),
          isModal: false,
        });

        for (let m = 0; m < uniqueModals.length; m++) {
          const modal = uniqueModals[m];
          const modalElements = [...base.elements, ...modal.modalElements];
          if (modal.closeRect) {
            modalElements.push({
              type: 'hit-area',
              name: 'Fechar modal',
              x: modal.closeRect.x,
              y: modal.closeRect.y,
              width: modal.closeRect.width,
              height: modal.closeRect.height,
              linkToSlide: baseFinalIndex,
              layerPriority: 5,
              zIndex: 2000,
              domOrder: 999999,
            });
          }
          finalSlides.push({
            index: baseFinalIndex + 1 + m,
            background: base.background,
            elements: H.sortElementsByPaintOrder(modalElements),
            isModal: true,
          });
        }
      } else {
        finalSlides.push({
          index: baseFinalIndex,
          background: base.background,
          elements: H.sortElementsByPaintOrder(baseElements),
          isModal: false,
        });
      }
    }

    sendProgress(finalSlides.length, finalSlides.length, 'Gerando arquivo PowerPoint...');

    return {
      title: document.title || 'Apresentação',
      aspectMode: opts.aspectMode,
      viewport: { width: frameWidth, height: frameHeight },
      baseSlideCount: baseSlides.length,
      modalSlideCount: finalSlides.length - baseSlides.length,
      slides: finalSlides,
    };
  }

  globalThis.__html2pptExtractor = { inspect, extract };
})();

