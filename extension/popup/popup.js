import { generatePptx } from '../lib/pptx-generator.js';

const $ = (id) => document.getElementById(id);

const bannerRestricted = $('bannerRestricted');
const bannerFileAccess = $('bannerFileAccess');
const bannerNarrow = $('bannerNarrow');
const statusCard = $('statusCard');
const deckTitleEl = $('deckTitle');
const slideCountBadge = $('slideCountBadge');
const controlsBadge = $('controlsBadge');
const exportForm = $('exportForm');
const exportBtn = $('exportBtn');
const openExtSettingsBtn = $('openExtSettingsBtn');
const keepControlsInput = $('keepControls');
const includeModalsInput = $('includeModals');
const aspectModeSelect = $('aspectMode');
const customSelectorInput = $('customSelector');
const fileNameInput = $('fileName');
const progressBox = $('progressBox');
const progressText = $('progressText');
const progressBar = $('progressBar');
const resultBox = $('resultBox');
const errorBox = $('errorBox');

let activeTab = null;

function sanitizeFileName(name) {
  const cleaned = String(name || 'apresentacao')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return `${cleaned || 'apresentacao'}.pptx`;
}

function isRestrictedUrl(url) {
  if (!url) return true;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com') ||
    url.startsWith('https://microsoftedge.microsoft.com/addons')
  );
}

function isAllowedFileAccess() {
  return new Promise((resolve) => {
    if (!chrome.extension || !chrome.extension.isAllowedFileSchemeAccess) {
      resolve(true);
      return;
    }
    chrome.extension.isAllowedFileSchemeAccess((allowed) => resolve(Boolean(allowed)));
  });
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.remove('hidden');
}

function hideMessages() {
  errorBox.classList.add('hidden');
  resultBox.classList.add('hidden');
}

async function injectExtractor(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content/extractor-helpers.js', 'content/extractor.js'],
  });
}

async function runInspect(tabId, customSelector = '') {
  await injectExtractor(tabId);
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (selector) => globalThis.__html2pptExtractor.inspect({ customSelector: selector }),
    args: [customSelector],
  });
  return results?.[0]?.result || null;
}

function triggerDownload(bytes, filename) {
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.pptx') ? filename : `${filename}.pptx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const NATIVE_PPTX_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif']);
const MAX_HD_DIM = 4096;

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

async function fetchExternalImageHd(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const mime = (blob.type || '').split(';')[0].trim().toLowerCase();

    if (NATIVE_PPTX_MIME.has(mime)) {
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
      return dataUrl ? { dataUrl, naturalWidth, naturalHeight } : null;
    }

    // Non-native format (WebP, AVIF, SVG, etc.) -> lossless HD PNG
    let drawable = null;
    let naturalWidth = 0;
    let naturalHeight = 0;
    let cleanup = null;

    if (typeof createImageBitmap === 'function' && mime !== 'image/svg+xml') {
      try {
        const bmp = await createImageBitmap(blob);
        drawable = bmp;
        naturalWidth = bmp.width;
        naturalHeight = bmp.height;
        cleanup = () => { if (typeof bmp.close === 'function') bmp.close(); };
      } catch (_) {}
    }

    if (!drawable) {
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = objUrl;
        });
        drawable = img;
        naturalWidth = img.naturalWidth || img.width || 0;
        naturalHeight = img.naturalHeight || img.height || 0;
        cleanup = () => URL.revokeObjectURL(objUrl);
      } catch (_) {
        URL.revokeObjectURL(objUrl);
        return null;
      }
    }

    try {
      if (!(naturalWidth > 0 && naturalHeight > 0)) return null;
      const scale = Math.min(1, MAX_HD_DIM / Math.max(naturalWidth, naturalHeight));
      const cw = Math.max(1, Math.round(naturalWidth * scale));
      const ch = Math.max(1, Math.round(naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(drawable, 0, 0, cw, ch);
      return { dataUrl: canvas.toDataURL('image/png'), naturalWidth, naturalHeight };
    } finally {
      if (cleanup) cleanup();
    }
  } catch (_) {
    return null;
  }
}

function recomputePlacementForPopup(el, naturalWidth, naturalHeight) {
  const boxX = el.boxX ?? el.x;
  const boxY = el.boxY ?? el.y;
  const boxWidth = el.boxWidth ?? el.width;
  const boxHeight = el.boxHeight ?? el.height;
  if (!(boxWidth > 0 && boxHeight > 0 && naturalWidth > 0 && naturalHeight > 0)) return;
  const fit = String(el.objectFit || 'fill').trim().toLowerCase();
  if (fit === 'contain' || fit === 'scale-down') {
    let scale = Math.min(boxWidth / naturalWidth, boxHeight / naturalHeight);
    if (fit === 'scale-down') scale = Math.min(1, scale);
    const w = naturalWidth * scale;
    const h = naturalHeight * scale;
    el.x = boxX + (boxWidth - w) / 2;
    el.y = boxY + (boxHeight - h) / 2;
    el.width = w;
    el.height = h;
    el.crop = null;
  } else if (fit === 'cover') {
    const scale = Math.max(boxWidth / naturalWidth, boxHeight / naturalHeight);
    const scaledW = naturalWidth * scale;
    const scaledH = naturalHeight * scale;
    const excessW = Math.max(0, scaledW - boxWidth);
    const excessH = Math.max(0, scaledH - boxHeight);
    const l = Math.min(99999, Math.max(0, Math.round(((excessW * 0.5) / scaledW) * 100000)));
    const r = Math.min(99999, Math.max(0, Math.round(((excessW * 0.5) / scaledW) * 100000)));
    const t = Math.min(99999, Math.max(0, Math.round(((excessH * 0.5) / scaledH) * 100000)));
    const b = Math.min(99999, Math.max(0, Math.round(((excessH * 0.5) / scaledH) * 100000)));
    el.x = boxX;
    el.y = boxY;
    el.width = boxWidth;
    el.height = boxHeight;
    el.crop = l > 0 || t > 0 || r > 0 || b > 0 ? { l, t, r, b } : null;
  }
}

async function resolveExternalImages(deckData) {
  const pending = [];
  for (const slide of deckData.slides || []) {
    for (const el of slide.elements || []) {
      if (el && el.type === 'image' && !el.dataUrl && el.sourceUrl) {
        pending.push(el);
      }
    }
  }
  if (pending.length === 0) return;

  progressBar.style.width = '90%';
  progressText.textContent = `Baixando ${pending.length} ${pending.length === 1 ? 'imagem externa' : 'imagens externas'} em HD...`;

  const urlCache = new Map();
  const uniqueUrls = [...new Set(pending.map((el) => el.sourceUrl))];
  await Promise.all(
    uniqueUrls.map(async (url) => {
      urlCache.set(url, await fetchExternalImageHd(url));
    })
  );

  for (const el of pending) {
    const resolved = urlCache.get(el.sourceUrl);
    if (resolved && resolved.dataUrl) {
      el.dataUrl = resolved.dataUrl;
      if ((!(el.naturalWidth > 0) || !(el.naturalHeight > 0)) && resolved.naturalWidth > 0 && resolved.naturalHeight > 0) {
        el.naturalWidth = resolved.naturalWidth;
        el.naturalHeight = resolved.naturalHeight;
        recomputePlacementForPopup(el, resolved.naturalWidth, resolved.naturalHeight);
      }
    } else {
      el.type = 'image-placeholder';
      el.placeholderText = 'inclua sua imagem aqui';
    }
  }
}

openExtSettingsBtn.addEventListener('click', () => {
  const isEdge = navigator.userAgent.includes('Edg/');
  const base = isEdge ? 'edge://extensions/' : 'chrome://extensions/';
  chrome.tabs.create({ url: `${base}?id=${chrome.runtime.id}` });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'HTML2PPT_PROGRESS') {
    const pct = msg.total > 0 ? Math.min(95, Math.max(8, Math.round((msg.current / msg.total) * 90))) : 15;
    progressBar.style.width = `${pct}%`;
    progressText.textContent = msg.message || 'Processando...';
  }
});

customSelectorInput.addEventListener('change', async () => {
  if (!activeTab) return;
  try {
    const info = await runInspect(activeTab.id, customSelectorInput.value.trim());
    if (info) {
      slideCountBadge.textContent = `${info.slideCount} ${info.slideCount === 1 ? 'slide' : 'slides'}`;
    }
  } catch (_) {}
});

exportForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeTab) return;

  hideMessages();
  exportBtn.disabled = true;
  progressBox.classList.remove('hidden');
  progressBar.style.width = '8%';
  progressText.textContent = 'Preparando extração...';

  const startedAt = performance.now();
  const options = {
    keepControls: keepControlsInput.checked,
    includeModals: includeModalsInput.checked,
    aspectMode: aspectModeSelect.value,
    customSelector: customSelectorInput.value.trim(),
  };

  try {
    await injectExtractor(activeTab.id);
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: async (opts) => await globalThis.__html2pptExtractor.extract(opts),
      args: [options],
    });

    const deckData = results?.[0]?.result;
    if (!deckData || !Array.isArray(deckData.slides) || deckData.slides.length === 0) {
      throw new Error('Nenhum slide pôde ser extraído desta página.');
    }

    await resolveExternalImages(deckData);

    progressBar.style.width = '94%';
    progressText.textContent = 'Empacotando arquivo .pptx...';
    const pptxBytes = await generatePptx(deckData);

    const filename = (fileNameInput.value.trim() || sanitizeFileName(deckData.title));
    triggerDownload(pptxBytes, filename.endsWith('.pptx') ? filename : `${filename}.pptx`);

    progressBar.style.width = '100%';
    progressBox.classList.add('hidden');

    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
    const modalInfo = deckData.modalSlideCount > 0
      ? ` (${deckData.baseSlideCount} base + ${deckData.modalSlideCount} ${deckData.modalSlideCount === 1 ? 'modal' : 'modais'})`
      : '';
    resultBox.innerHTML =
      `<strong>Exportação concluída!</strong>` +
      `<span>${deckData.slides.length} slides exportados${modalInfo} em ${elapsed}s.</span>`;
    resultBox.classList.remove('hidden');
  } catch (err) {
    progressBox.classList.add('hidden');
    showError(`Falha na exportação: ${err?.message || String(err)}`);
  } finally {
    exportBtn.disabled = false;
  }
});

async function init() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || isRestrictedUrl(tab.url)) {
      bannerRestricted.classList.remove('hidden');
      return;
    }

    if (tab.url.startsWith('file://')) {
      const allowed = await isAllowedFileAccess();
      if (!allowed) {
        bannerFileAccess.classList.remove('hidden');
        return;
      }
    }

    activeTab = tab;
    const info = await runInspect(tab.id);
    if (!info) {
      showError('Não foi possível inspecionar a apresentação na aba ativa.');
      return;
    }

    deckTitleEl.textContent = info.title;
    slideCountBadge.textContent = `${info.slideCount} ${info.slideCount === 1 ? 'slide' : 'slides'}`;
    if (info.hasControlsBar) {
      controlsBadge.classList.remove('hidden');
    }
    fileNameInput.value = sanitizeFileName(info.title);

    if (info.isNarrowViewport) {
      bannerNarrow.classList.remove('hidden');
    }

    statusCard.classList.remove('hidden');
    exportForm.classList.remove('hidden');
  } catch (err) {
    showError(`Erro ao acessar a aba ativa: ${err?.message || String(err)}`);
  }
}

init();

