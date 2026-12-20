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

