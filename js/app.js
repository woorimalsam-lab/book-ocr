import {
  BookImageEditor,
  createDefaultCrop,
  detectAutoCrop,
  generateSampleBookBlob,
  renderProcessedForOcr,
} from './image-editor.js';
import {
  clearDraft,
  deleteLibraryEntry,
  exportLibraryJson,
  exportLibraryMarkdown,
  formatEntryDate,
  importLibraryJson,
  loadDraft,
  loadLibrary,
  saveDraft,
  saveLibraryEntry,
} from './library.js';
import {
  proofreadTextWithGemini,
  runFreeOcr,
  runGeminiOcr,
} from './ocr-engine.js';
import { convertPdfFileToImages } from './pdf-loader.js';
import { generateQrSvg } from './qrcode.js';
import { generateQuoteCardBlob } from './quote-card.js';
import {
  buildCombinedDocument,
  buildWordDocHtml,
  cleanBookText,
  computeTextStats,
  downloadTextFile,
} from './text-cleaner.js';

const STORAGE_KEYS = {
  apiKey: 'bookscan_gemini_api_key',
  model: 'bookscan_gemini_model',
  engine: 'bookscan_ocr_engine',
  ocrLang: 'bookscan_ocr_lang',
  theme: 'bookscan_theme',
  fontSize: 'bookscan_font_size',
  serif: 'bookscan_serif_mode',
};

const VALID_OCR_LANGS = new Set(['kor+eng', 'kor+hanja', 'kor', 'eng', 'jpn', 'multi']);
const savedLang = localStorage.getItem(STORAGE_KEYS.ocrLang);

const state = {
  pages: [],
  activePageId: null,
  viewMode: 'single', // 'single' | 'combined'
  showRawText: false,
  engine: localStorage.getItem(STORAGE_KEYS.engine) === 'gemini' ? 'gemini' : 'paddle',
  ocrLang: VALID_OCR_LANGS.has(savedLang) ? savedLang : 'kor+eng',
  geminiApiKey: localStorage.getItem(STORAGE_KEYS.apiKey) || '',
  geminiModel: localStorage.getItem(STORAGE_KEYS.model) || 'gemini-2.5-flash',
  cleanupOptions: {
    mergeParagraphs: true,
    removePageNumbers: true,
    fixSpacing: true,
    splitSentences: false,
  },
  fontSize: Number(localStorage.getItem(STORAGE_KEYS.fontSize)) || 15,
  serifMode: localStorage.getItem(STORAGE_KEYS.serif) === 'true',
  unwarpPage: false,
  showOcrBoxes: false,
  comparePhotoMode: false,
  cancelRequested: false,
  cardTheme: 'paper',
  cardRatio: 'auto',
  cardSourceText: '',
  cardPreviewUrl: '',
  cardPreviewBlob: null,
  combinedOverrideText: null,
  undoStack: [],
  isSpeaking: false,
  isProcessing: false,
  cameraStream: null,
  cameraShots: 0,
  mobileTab: 'queue', // 'queue' | 'editor' | 'result'
};

let pageSeq = 1;

// DOM references
const els = {
  engineTesseractBtn: document.getElementById('engineTesseractBtn'),
  engineGeminiBtn: document.getElementById('engineGeminiBtn'),
  apiStatusDot: document.getElementById('apiStatusDot'),
  langSelectWrap: document.getElementById('langSelectWrap'),
  ocrLangSelect: document.getElementById('ocrLangSelect'),
  openLibraryBtn: document.getElementById('openLibraryBtn'),
  libraryCountBadge: document.getElementById('libraryCountBadge'),
  openConnectBtn: document.getElementById('openConnectBtn'),
  openSettingsBtn: document.getElementById('openSettingsBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeIconSun: document.getElementById('themeIconSun'),
  themeIconMoon: document.getElementById('themeIconMoon'),

  workspace: document.getElementById('workspace'),
  mobileNavButtons: Array.from(document.querySelectorAll('[data-mobile-target]')),
  mobPageCount: document.getElementById('mobPageCount'),
  mobResultCount: document.getElementById('mobResultCount'),

  pageCountBadge: document.getElementById('pageCountBadge'),
  clearAllBtn: document.getElementById('clearAllBtn'),
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  mobileCameraInput: document.getElementById('mobileCameraInput'),
  uploadTriggerBtn: document.getElementById('uploadTriggerBtn'),
  cameraTriggerBtn: document.getElementById('cameraTriggerBtn'),
  loadSampleBtn: document.getElementById('loadSampleBtn'),
  pageList: document.getElementById('pageList'),
  queueEmpty: document.getElementById('queueEmpty'),
  batchProgressWrap: document.getElementById('batchProgressWrap'),
  batchProgressLabel: document.getElementById('batchProgressLabel'),
  batchProgressPct: document.getElementById('batchProgressPct'),
  batchProgressBar: document.getElementById('batchProgressBar'),
  cancelOcrBtn: document.getElementById('cancelOcrBtn'),
  extractPendingBtn: document.getElementById('extractPendingBtn'),
  extractAllBtn: document.getElementById('extractAllBtn'),

  activePageMeta: document.getElementById('activePageMeta'),
  extractCurrentBtn: document.getElementById('extractCurrentBtn'),
  canvasStage: document.getElementById('canvasStage'),
  editorCanvas: document.getElementById('editorCanvas'),
  cropReadoutBadge: document.getElementById('cropReadoutBadge'),
  scanOverlay: document.getElementById('scanOverlay'),
  scanOverlayLabel: document.getElementById('scanOverlayLabel'),
  editorEmpty: document.getElementById('editorEmpty'),
  heroUploadBtn: document.getElementById('heroUploadBtn'),
  heroSampleBtn: document.getElementById('heroSampleBtn'),

  rotateLeftBtn: document.getElementById('rotateLeftBtn'),
  rotateRightBtn: document.getElementById('rotateRightBtn'),
  fineAngleSlider: document.getElementById('fineAngleSlider'),
  fineAngleValue: document.getElementById('fineAngleValue'),
  resetAngleBtn: document.getElementById('resetAngleBtn'),
  autoCropBtn: document.getElementById('autoCropBtn'),
  cropFullBtn: document.getElementById('cropFullBtn'),
  cropLeftBtn: document.getElementById('cropLeftBtn'),
  cropRightBtn: document.getElementById('cropRightBtn'),
  splitSpreadBtn: document.getElementById('splitSpreadBtn'),
  optUnwarpPage: document.getElementById('optUnwarpPage'),
  optShowBoxes: document.getElementById('optShowBoxes'),
  filterButtons: Array.from(document.querySelectorAll('[data-filter]')),
  brightnessSlider: document.getElementById('brightnessSlider'),
  brightnessValue: document.getElementById('brightnessValue'),
  applySettingsAllBtn: document.getElementById('applySettingsAllBtn'),

  resultPanel: document.getElementById('resultPanel'),
  tabSingleBtn: document.getElementById('tabSingleBtn'),
  tabCombinedBtn: document.getElementById('tabCombinedBtn'),
  extractedCountBadge: document.getElementById('extractedCountBadge'),
  comparePhotoBtn: document.getElementById('comparePhotoBtn'),
  ttsBtn: document.getElementById('ttsBtn'),
  toggleFindBtn: document.getElementById('toggleFindBtn'),
  aiProofreadBtn: document.getElementById('aiProofreadBtn'),
  photoComparePane: document.getElementById('photoComparePane'),
  comparePhotoImg: document.getElementById('comparePhotoImg'),

  findReplaceBar: document.getElementById('findReplaceBar'),
  findInput: document.getElementById('findInput'),
  replaceInput: document.getElementById('replaceInput'),
  findCountBadge: document.getElementById('findCountBadge'),
  replaceAllBtn: document.getElementById('replaceAllBtn'),
  closeFindBtn: document.getElementById('closeFindBtn'),

  optMergeParagraphs: document.getElementById('optMergeParagraphs'),
  optRemovePageNum: document.getElementById('optRemovePageNum'),
  optFixSpacing: document.getElementById('optFixSpacing'),
  optSplitSentences: document.getElementById('optSplitSentences'),
  undoTextBtn: document.getElementById('undoTextBtn'),
  recleanBtn: document.getElementById('recleanBtn'),
  toggleRawBtn: document.getElementById('toggleRawBtn'),
  fontFamilyBtn: document.getElementById('fontFamilyBtn'),
  fontDecBtn: document.getElementById('fontDecBtn'),
  fontIncBtn: document.getElementById('fontIncBtn'),

  bookTitleInput: document.getElementById('bookTitleInput'),
  bookPageInput: document.getElementById('bookPageInput'),
  readingNoteInput: document.getElementById('readingNoteInput'),
  separatorSelect: document.getElementById('separatorSelect'),
  accuracyHintBanner: document.getElementById('accuracyHintBanner'),
  accuracyHintText: document.getElementById('accuracyHintText'),
  hintCropBtn: document.getElementById('hintCropBtn'),
  hintRetryContrastBtn: document.getElementById('hintRetryContrastBtn'),
  hintSwitchGeminiBtn: document.getElementById('hintSwitchGeminiBtn'),
  resultTextarea: document.getElementById('resultTextarea'),
  textStats: document.getElementById('textStats'),
  saveToLibraryBtn: document.getElementById('saveToLibraryBtn'),
  shareTextBtn: document.getElementById('shareTextBtn'),
  copyQuoteBtn: document.getElementById('copyQuoteBtn'),
  downloadCardBtn: document.getElementById('downloadCardBtn'),
  copyTextBtn: document.getElementById('copyTextBtn'),
  downloadTxtBtn: document.getElementById('downloadTxtBtn'),
  downloadDocBtn: document.getElementById('downloadDocBtn'),
  printPdfBtn: document.getElementById('printPdfBtn'),
  downloadMdBtn: document.getElementById('downloadMdBtn'),

  quoteCardModal: document.getElementById('quoteCardModal'),
  closeQuoteCardBtn: document.getElementById('closeQuoteCardBtn'),
  cancelQuoteCardBtn: document.getElementById('cancelQuoteCardBtn'),
  quoteCardPreviewImg: document.getElementById('quoteCardPreviewImg'),
  quoteCardScopeHint: document.getElementById('quoteCardScopeHint'),
  shareCardImageBtn: document.getElementById('shareCardImageBtn'),
  saveQuoteCardPngBtn: document.getElementById('saveQuoteCardPngBtn'),
  cardThemeButtons: Array.from(document.querySelectorAll('[data-card-theme]')),
  cardRatioButtons: Array.from(document.querySelectorAll('[data-card-ratio]')),

  libraryModal: document.getElementById('libraryModal'),
  libraryModalCount: document.getElementById('libraryModalCount'),
  closeLibraryBtn: document.getElementById('closeLibraryBtn'),
  doneLibraryBtn: document.getElementById('doneLibraryBtn'),
  librarySearchInput: document.getElementById('librarySearchInput'),
  libraryList: document.getElementById('libraryList'),
  importLibraryInput: document.getElementById('importLibraryInput'),
  exportLibraryJsonBtn: document.getElementById('exportLibraryJsonBtn'),
  importLibraryJsonBtn: document.getElementById('importLibraryJsonBtn'),
  exportLibraryMdBtn: document.getElementById('exportLibraryMdBtn'),

  connectModal: document.getElementById('connectModal'),
  connectQrBox: document.getElementById('connectQrBox'),
  closeConnectBtn: document.getElementById('closeConnectBtn'),
  doneConnectBtn: document.getElementById('doneConnectBtn'),
  lanUrlList: document.getElementById('lanUrlList'),

  settingsModal: document.getElementById('settingsModal'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  cancelSettingsBtn: document.getElementById('cancelSettingsBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  clearApiKeyBtn: document.getElementById('clearApiKeyBtn'),
  geminiApiKeyInput: document.getElementById('geminiApiKeyInput'),
  toggleKeyVisibilityBtn: document.getElementById('toggleKeyVisibilityBtn'),
  geminiModelSelect: document.getElementById('geminiModelSelect'),

  cameraModal: document.getElementById('cameraModal'),
  closeCameraBtn: document.getElementById('closeCameraBtn'),
  doneCameraBtn: document.getElementById('doneCameraBtn'),
  capturePhotoBtn: document.getElementById('capturePhotoBtn'),
  cameraVideo: document.getElementById('cameraVideo'),
  cameraShotCount: document.getElementById('cameraShotCount'),

  toastContainer: document.getElementById('toastContainer'),
};

const editor = new BookImageEditor(els.editorCanvas, els.canvasStage, (crop) => {
  updateCropReadout(crop);
});

/* ---------------- Utilities ---------------- */

function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  els.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 3000);
}

function getActivePage() {
  return state.pages.find((p) => p.id === state.activePageId) || null;
}

function isMobileViewport() {
  return window.matchMedia('(max-width: 760px)').matches;
}

function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 불러올 수 없습니다.'));
    img.src = url;
  });
}

function setProgress(visible, percent = 0, label = '') {
  els.batchProgressWrap.classList.toggle('hidden', !visible);
  els.scanOverlay.classList.toggle('hidden', !visible || !getActivePage());
  if (visible) {
    const safePct = Math.max(0, Math.min(100, Math.round(percent)));
    els.batchProgressBar.style.width = `${safePct}%`;
    els.batchProgressPct.textContent = `${safePct}%`;
    els.batchProgressLabel.textContent = label;
    els.scanOverlayLabel.textContent = label || '글자 인식 중...';
  }
}

function updateCropReadout(crop) {
  const page = getActivePage();
  if (!page || !crop) {
    els.cropReadoutBadge.classList.add('hidden');
    return;
  }
  els.cropReadoutBadge.classList.remove('hidden');
  const wPct = Math.round(crop.w * 100);
  const hPct = Math.round(crop.h * 100);
  if (wPct >= 99 && hPct >= 99) {
    els.cropReadoutBadge.textContent = '전체 영역';
  } else {
    els.cropReadoutBadge.textContent = `선택 영역 ${wPct}% × ${hPct}%`;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pushUndoSnapshot() {
  const current = els.resultTextarea.value;
  if (!current.trim()) return;
  const page = getActivePage();
  state.undoStack.push({
    viewMode: state.viewMode,
    pageId: page?.id || null,
    text: current,
  });
  if (state.undoStack.length > 20) {
    state.undoStack.shift();
  }
  els.undoTextBtn.disabled = false;
}

function performUndo() {
  const snap = state.undoStack.pop();
  if (!snap) return;
  if (snap.viewMode === 'single' && snap.pageId) {
    const target = state.pages.find((p) => p.id === snap.pageId);
    if (target) {
      target.text = snap.text;
      state.activePageId = target.id;
      state.viewMode = 'single';
      state.showRawText = false;
      renderResult();
    }
  } else {
    state.combinedOverrideText = snap.text;
    els.resultTextarea.value = snap.text;
    updateStats(snap.text);
    persistCurrentDraft();
  }
  els.undoTextBtn.disabled = state.undoStack.length === 0;
  showToast('이전 텍스트로 되돌렸습니다.');
}

function updateComparePhotoPreview() {
  const page = getActivePage();
  const visible = state.comparePhotoMode && state.viewMode === 'single' && Boolean(page);
  els.photoComparePane.classList.toggle('hidden', !visible);
  els.resultPanel.classList.toggle('comparing-photo', visible);
  els.comparePhotoBtn.classList.toggle('active-toggle', visible);
  if (!visible) return;
  try {
    const preview = renderProcessedForOcr(page, {
      maxDimension: 1200,
      format: 'image/jpeg',
      addQuietPadding: false,
    });
    els.comparePhotoImg.src = preview.dataUrl;
  } catch {
    els.comparePhotoImg.src = page.objectUrl;
  }
}

/* ---------------- Typography, Theme & Settings ---------------- */

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(STORAGE_KEYS.theme, theme);
  const isDark = theme === 'dark';
  els.themeIconSun.classList.toggle('hidden', isDark);
  els.themeIconMoon.classList.toggle('hidden', !isDark);
}

function applyTypography() {
  els.resultTextarea.classList.toggle('serif-mode', state.serifMode);
  els.fontFamilyBtn.textContent = state.serifMode ? '고딕' : '명조';
  if (!isMobileViewport()) {
    els.resultTextarea.style.fontSize = `${state.fontSize}px`;
  } else {
    els.resultTextarea.style.fontSize = `${Math.max(16, state.fontSize)}px`;
  }
  localStorage.setItem(STORAGE_KEYS.fontSize, String(state.fontSize));
  localStorage.setItem(STORAGE_KEYS.serif, String(state.serifMode));
}

function syncEngineUI() {
  const isGemini = state.engine === 'gemini';
  els.engineTesseractBtn.classList.toggle('active', !isGemini);
  els.engineGeminiBtn.classList.toggle('active', isGemini);
  els.langSelectWrap.classList.toggle('hidden', isGemini);

  const hasKey = Boolean(state.geminiApiKey.trim());
  els.apiStatusDot.classList.toggle('ready', hasKey);
  els.apiStatusDot.title = hasKey ? 'Gemini API 키 설정됨' : 'Gemini API 키 미설정';
}

function openSettingsModal() {
  els.geminiApiKeyInput.value = state.geminiApiKey;
  els.geminiApiKeyInput.type = 'password';
  els.toggleKeyVisibilityBtn.textContent = '보기';
  els.geminiModelSelect.value = state.geminiModel;
  els.settingsModal.classList.remove('hidden');
  setTimeout(() => els.geminiApiKeyInput.focus(), 40);
}

function closeSettingsModal() {
  els.settingsModal.classList.add('hidden');
}

function setMobileTab(tab) {
  state.mobileTab = tab;
  els.workspace.setAttribute('data-mobile-tab', tab);
  for (const btn of els.mobileNavButtons) {
    btn.classList.toggle('active', btn.dataset.mobileTarget === tab);
  }
  if (tab === 'editor') {
    requestAnimationFrame(() => editor.render());
  }
}

/* ---------------- Multi-Device Connect & QR Modal ---------------- */

async function openConnectModal() {
  els.connectModal.classList.remove('hidden');
  els.lanUrlList.innerHTML = '<div class="url-row"><code>접속 주소 확인 중...</code></div>';
  els.connectQrBox.innerHTML = '<span class="meta-text">QR 생성 중...</span>';

  let urls = [];
  const isLocalHost =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);

  if (isLocalHost) {
    try {
      const res = await fetch('./api/host-info', { cache: 'no-store' });
      if (res.ok) {
        const info = await res.json();
        if (Array.isArray(info.lanUrls) && info.lanUrls.length > 0) {
          urls = info.lanUrls.map((u) => ({ label: 'Wi-Fi 주소 (아이패드·핸드폰용)', url: u }));
        }
        if (info.localUrl) {
          urls.push({ label: '이 컴퓨터 주소', url: info.localUrl });
        }
      }
    } catch {
      // Fallback to current URL
    }
  }

  if (urls.length === 0) {
    urls = [{ label: '어디서나 접속 가능한 웹 주소', url: window.location.origin + window.location.pathname }];
  }

  // Generate QR for the primary mobile-reachable URL
  const primaryUrl = urls[0].url;
  els.connectQrBox.innerHTML = generateQrSvg(primaryUrl, 144) || '<span class="meta-text">QR 불가</span>';

  els.lanUrlList.innerHTML = '';
  for (const item of urls) {
    const row = document.createElement('div');
    row.className = 'url-row';
    row.innerHTML = `
      <div class="url-info">
        <span class="url-label">${escapeHtml(item.label)}</span>
        <code>${escapeHtml(item.url)}</code>
      </div>
      <button type="button" class="btn btn-secondary btn-xs">복사</button>
    `;
    row.querySelector('button').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.url);
        showToast('접속 주소를 복사했습니다.', 'success');
      } catch {
        showToast(item.url, 'info');
      }
    });
    els.lanUrlList.appendChild(row);
  }
}

function closeConnectModal() {
  els.connectModal.classList.add('hidden');
}

/* ---------------- Reading Library ---------------- */

function updateLibraryBadge() {
  const count = loadLibrary().length;
  els.libraryCountBadge.textContent = String(count);
  els.libraryModalCount.textContent = `${count}건`;
}

function renderLibraryList(query = '') {
  const all = loadLibrary();
  updateLibraryBadge();
  const q = query.trim().toLowerCase();
  const items = q
    ? all.filter(
        (it) =>
          it.title.toLowerCase().includes(q) ||
          it.text.toLowerCase().includes(q) ||
          (it.note || '').toLowerCase().includes(q) ||
          (it.pageRef || '').toLowerCase().includes(q)
      )
    : all;

  if (items.length === 0) {
    els.libraryList.innerHTML = `<div class="library-empty">${
      q ? '검색 결과가 없습니다.' : '저장된 발췌 기록이 없습니다.<br/>추출 결과 하단의 <strong>서재 저장</strong> 버튼으로 마음에 드는 문장을 보관해 보세요.'
    }</div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const entry of items) {
    const card = document.createElement('article');
    card.className = 'library-item';
    const titleWithRef = entry.pageRef
      ? `${escapeHtml(entry.title)} <span class="badge">${escapeHtml(entry.pageRef)}</span>`
      : escapeHtml(entry.title);
    const noteHtml = entry.note
      ? `<p class="library-item-note">메모: ${escapeHtml(entry.note)}</p>`
      : '';
    card.innerHTML = `
      <div class="library-item-top">
        <span class="library-item-title">${titleWithRef}</span>
        <span class="library-item-date">${escapeHtml(formatEntryDate(entry.updatedAt || entry.createdAt))}</span>
      </div>
      <p class="library-item-preview">${escapeHtml(entry.text)}</p>
      ${noteHtml}
      <div class="library-item-actions">
        <span class="meta-text">${entry.pageCount || 1}페이지 · ${entry.text.length.toLocaleString()}자</span>
        <div class="library-btn-row">
          <button type="button" class="btn btn-soft btn-xs" data-lib-act="load">불러오기</button>
          <button type="button" class="btn btn-secondary btn-xs" data-lib-act="copy">복사</button>
          <button type="button" class="btn btn-secondary btn-xs" data-lib-act="md">.md</button>
          <button type="button" class="btn btn-ghost btn-xs" data-lib-act="delete">삭제</button>
        </div>
      </div>
    `;

    card.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-lib-act]');
      if (!btn) return;
      const act = btn.dataset.libAct;

      if (act === 'load') {
        els.bookTitleInput.value = entry.title;
        els.bookPageInput.value = entry.pageRef || '';
        els.readingNoteInput.value = entry.note || '';
        if (state.viewMode === 'single' && getActivePage()) {
          pushUndoSnapshot();
          getActivePage().text = entry.text;
          state.showRawText = false;
          renderResult();
        } else {
          els.resultTextarea.value = entry.text;
          updateStats(entry.text);
        }
        persistCurrentDraft();
        closeLibraryModal();
        if (isMobileViewport()) setMobileTab('result');
        showToast(`"${entry.title}" 기록을 불러왔습니다.`, 'success');
      } else if (act === 'copy') {
        const out = entry.note ? `${entry.text}\n\n[메모] ${entry.note}` : entry.text;
        await copyToClipboard(out);
        showToast('서재 기록을 클립보드에 복사했습니다.', 'success');
      } else if (act === 'md') {
        const heading = entry.pageRef ? `# ${entry.title} (${entry.pageRef})` : `# ${entry.title}`;
        const noteBlock = entry.note ? `\n\n### 독서 메모\n\n${entry.note}` : '';
        const md = `${heading}\n\n> 저장일: ${formatEntryDate(entry.updatedAt || entry.createdAt)}\n\n${entry.text}${noteBlock}\n`;
        const safeName = entry.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || '책발췌';
        downloadTextFile(md, `${safeName}.md`, 'text/markdown;charset=utf-8');
        showToast('.md 파일로 저장했습니다.', 'success');
      } else if (act === 'delete') {
        deleteLibraryEntry(entry.id);
        renderLibraryList(els.librarySearchInput.value);
        showToast('서재에서 삭제했습니다.');
      }
    });

    frag.appendChild(card);
  }

  els.libraryList.innerHTML = '';
  els.libraryList.appendChild(frag);
}

function getSelectedOrAllText() {
  const ta = els.resultTextarea;
  if (ta && typeof ta.selectionStart === 'number' && ta.selectionEnd > ta.selectionStart) {
    const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
    if (selected.length >= 2) {
      return { text: selected, isSelection: true };
    }
  }
  return { text: (ta?.value || '').trim(), isSelection: false };
}

async function renderQuoteCardPreview() {
  if (!state.cardSourceText) return;
  try {
    const blob = await generateQuoteCardBlob({
      text: state.cardSourceText,
      title: els.bookTitleInput.value.trim(),
      pageRef: els.bookPageInput.value.trim(),
      note: els.readingNoteInput.value.trim(),
      theme: state.cardTheme,
      ratio: state.cardRatio,
    });
    if (state.cardPreviewUrl) URL.revokeObjectURL(state.cardPreviewUrl);
    state.cardPreviewBlob = blob;
    state.cardPreviewUrl = URL.createObjectURL(blob);
    els.quoteCardPreviewImg.src = state.cardPreviewUrl;

    const canShareFile =
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [new File([blob], 'card.png', { type: 'image/png' })] });
    els.shareCardImageBtn.classList.toggle('hidden', !canShareFile);
  } catch (err) {
    showToast(err?.message || '인용 카드를 생성하지 못했습니다.', 'error');
  }
}

async function openQuoteCardModal() {
  const { text, isSelection } = getSelectedOrAllText();
  if (!text) return;

  state.cardSourceText = text;
  const currentAppTheme = document.documentElement.getAttribute('data-theme') || 'light';
  if (currentAppTheme === 'dark' && state.cardTheme === 'paper') {
    state.cardTheme = 'dark';
  }
  for (const btn of els.cardThemeButtons) {
    btn.classList.toggle('active', btn.dataset.cardTheme === state.cardTheme);
  }
  for (const btn of els.cardRatioButtons) {
    btn.classList.toggle('active', btn.dataset.cardRatio === state.cardRatio);
  }
  els.quoteCardScopeHint.textContent = isSelection
    ? '드래그로 선택한 문장만 인용 카드로 만들었습니다.'
    : '팁: 본문에서 원하는 문장만 드래그한 뒤 ‘카드’를 누르면 그 문장만 카드로 만들어집니다.';

  els.quoteCardModal.classList.remove('hidden');
  await renderQuoteCardPreview();
}

function closeQuoteCardModal() {
  els.quoteCardModal.classList.add('hidden');
  if (state.cardPreviewUrl) {
    URL.revokeObjectURL(state.cardPreviewUrl);
    state.cardPreviewUrl = '';
  }
  state.cardPreviewBlob = null;
}

function openLibraryModal() {
  stopSpeaking();
  els.librarySearchInput.value = '';
  renderLibraryList('');
  els.libraryModal.classList.remove('hidden');
}

function closeLibraryModal() {
  els.libraryModal.classList.add('hidden');
}

function handleSaveToLibrary() {
  const text = els.resultTextarea.value.trim();
  if (!text) return;
  try {
    const title = els.bookTitleInput.value.trim();
    const pageRef = els.bookPageInput.value.trim();
    const note = els.readingNoteInput.value.trim();
    const pageCount =
      state.viewMode === 'combined'
        ? Math.max(1, state.pages.filter((p) => p.text.trim()).length)
        : 1;
    const { entry: saved, updatedExisting } = saveLibraryEntry({
      title,
      pageRef,
      note,
      pageCount,
      text,
    });
    updateLibraryBadge();
    showToast(
      updatedExisting
        ? `"${saved.title}" 서재 기록을 최신 내용으로 업데이트했습니다.`
        : `"${saved.title}"을(를) 내 서재에 보관했습니다.`,
      'success'
    );
  } catch (err) {
    showToast(err?.message || '서재에 저장하지 못했습니다.', 'error');
  }
}

function persistCurrentDraft() {
  const text = els.resultTextarea.value;
  if (!text.trim()) {
    clearDraft();
    return;
  }
  saveDraft({
    title: els.bookTitleInput.value,
    pageRef: els.bookPageInput.value,
    note: els.readingNoteInput.value,
    text,
  });
}

function openPrintablePdfNote() {
  const bodyText = els.resultTextarea.value.trim();
  if (!bodyText) return;
  const title = els.bookTitleInput.value.trim() || '책갈피 OCR 독서 발췌';
  const pageRef = els.bookPageInput.value.trim();
  const note = els.readingNoteInput.value.trim();
  const dateStr = new Date().toISOString().slice(0, 10);

  const paragraphsHtml = bodyText
    .split(/\n\s*\n/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`)
    .join('');

  const noteHtml = note
    ? `<section class="note"><h2>독서 메모</h2><p>${escapeHtml(note).replace(/\n/g, '<br/>')}</p></section>`
    : '';

  const printWin = window.open('', '_blank', 'width=820,height=920');
  if (!printWin) {
    showToast('팝업이 차단되어 인쇄 창을 열 수 없습니다. 팝업 허용 후 다시 시도해 주세요.', 'error');
    return;
  }

  printWin.document.write(`<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@400;700&family=Noto+Sans+KR:wght@400;600&display=swap" rel="stylesheet" />
  <style>
    @page { margin: 22mm 18mm; }
    body { font-family: 'Noto Serif KR', Georgia, serif; color: #1f1c19; max-width: 680px; margin: 32px auto; padding: 0 20px; line-height: 1.95; font-size: 15px; }
    header { border-bottom: 2px solid #c25934; padding-bottom: 12px; margin-bottom: 24px; }
    h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: -0.02em; }
    .meta { font-family: 'Noto Sans KR', sans-serif; font-size: 12.5px; color: #696258; }
    article p { margin: 0 0 16px; text-align: justify; }
    .note { margin-top: 28px; padding: 14px 18px; background: #faf7f1; border-left: 4px solid #c25934; border-radius: 0 8px 8px 0; }
    .note h2 { margin: 0 0 6px; font-family: 'Noto Sans KR', sans-serif; font-size: 13px; color: #8f391b; }
    .note p { margin: 0; font-size: 14px; }
    @media print { body { margin: 0; padding: 0; } }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta">${dateStr}${pageRef ? ` · ${escapeHtml(pageRef)}` : ''} · 책갈피 OCR</div>
  </header>
  <article>${paragraphsHtml}</article>
  ${noteHtml}
  <script>window.onload = () => { setTimeout(() => window.print(), 250); };</script>
</body>
</html>`);
  printWin.document.close();
}

/* ---------------- Find & Replace & TTS ---------------- */

function updateFindCount() {
  const needle = els.findInput.value;
  if (!needle) {
    els.findCountBadge.textContent = '0건';
    return 0;
  }
  const haystack = els.resultTextarea.value;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = haystack.match(new RegExp(escaped, 'g'));
  const count = matches ? matches.length : 0;
  els.findCountBadge.textContent = `${count}건`;
  return count;
}

function handleReplaceAll() {
  const needle = els.findInput.value;
  if (!needle) {
    showToast('찾을 글자를 입력해 주세요.', 'info');
    return;
  }
  const count = updateFindCount();
  if (count === 0) {
    showToast('일치하는 글자가 없습니다.', 'info');
    return;
  }

  pushUndoSnapshot();
  const replacement = els.replaceInput.value;
  const updated = els.resultTextarea.value.split(needle).join(replacement);

  if (state.viewMode === 'single' && !state.showRawText) {
    const page = getActivePage();
    if (page) page.text = updated;
  } else if (state.viewMode === 'combined') {
    for (const p of state.pages) {
      if (p.text) p.text = p.text.split(needle).join(replacement);
    }
    if (state.combinedOverrideText !== null) {
      state.combinedOverrideText = updated;
    }
  }
  els.resultTextarea.value = updated;
  updateStats(updated);
  updateFindCount();
  showToast(`${count}건을 바꿨습니다.`, 'success');
}

function stopSpeaking() {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  state.isSpeaking = false;
  els.ttsBtn.classList.remove('active-toggle');
  els.ttsBtn.title = '음성으로 읽어주기 (오타 검수용)';
}

function toggleSpeakText() {
  if (!('speechSynthesis' in window)) {
    showToast('이 브라우저는 음성 읽기(TTS)를 지원하지 않습니다.', 'error');
    return;
  }
  if (state.isSpeaking) {
    stopSpeaking();
    return;
  }

  const text = els.resultTextarea.value.trim();
  if (!text) return;

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'ko-KR';
  utter.rate = 1.04;
  utter.onend = () => stopSpeaking();
  utter.onerror = () => stopSpeaking();

  state.isSpeaking = true;
  els.ttsBtn.classList.add('active-toggle');
  els.ttsBtn.title = '읽기 멈추기';
  window.speechSynthesis.speak(utter);
}

/* ---------------- Page Management ---------------- */

async function addImageFiles(fileList, { fromSingleCamera = false } = {}) {
  const rawFiles = Array.from(fileList || []);
  const pdfFiles = rawFiles.filter(
    (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '')
  );
  const imageFiles = rawFiles.filter((f) => f.type.startsWith('image/'));

  if (pdfFiles.length === 0 && imageFiles.length === 0) {
    const hasHeic = rawFiles.some((f) => /\.(heic|heif)$/i.test(f.name || ''));
    showToast(
      hasHeic
        ? 'HEIC 사진은 브라우저에서 직접 읽을 수 없습니다. JPG/PNG로 변환하거나 카메라로 촬영해 주세요.'
        : '이미지 파일(JPG, PNG, WebP) 또는 PDF 파일만 올릴 수 있습니다.',
      'error'
    );
    return;
  }

  const expandedImages = [...imageFiles];

  if (pdfFiles.length > 0) {
    setProgress(true, 5, 'PDF 파일 변환 준비 중...');
    try {
      for (const pdfFile of pdfFiles) {
        const converted = await convertPdfFileToImages(pdfFile, ({ percent, label }) => {
          setProgress(true, percent, label);
        });
        expandedImages.push(...converted.files);
        if (converted.truncated) {
          showToast(
            `"${pdfFile.name}"는 총 ${converted.totalInPdf}페이지 중 앞 ${converted.files.length}페이지만 불러왔습니다.`,
            'info'
          );
        }
      }
    } catch (err) {
      showToast(err?.message || 'PDF 파일을 변환하지 못했습니다.', 'error');
    } finally {
      if (!state.isProcessing) setProgress(false);
    }
  }

  let added = 0;
  let firstAddedId = null;
  for (const file of expandedImages) {
    try {
      const objectUrl = URL.createObjectURL(file);
      const imgElement = await loadImageFromUrl(objectUrl);
      const page = {
        id: `page-${pageSeq++}`,
        name: file.name || `책 페이지 ${state.pages.length + 1}`,
        objectUrl,
        imgElement,
        rotation: 0,
        fineAngle: 0,
        brightness: 0,
        filter: 'original',
        crop: createDefaultCrop(),
        status: 'idle', // 'idle' | 'processing' | 'done' | 'error'
        confidence: null,
        rawText: '',
        text: '',
        errorMessage: '',
      };
      state.pages.push(page);
      if (!firstAddedId) firstAddedId = page.id;
      if (!state.activePageId) {
        state.activePageId = page.id;
      }
      added++;
    } catch {
      showToast(`"${file.name}" 파일을 읽지 못했습니다.`, 'error');
    }
  }

  if (added > 0) {
    if (fromSingleCamera && firstAddedId) {
      state.activePageId = firstAddedId;
      state.viewMode = 'single';
    } else if (!state.activePageId && state.pages.length > 0) {
      state.activePageId = state.pages[0].id;
    }
    state.combinedOverrideText = null;
    renderAll();
    showToast(`${added}장의 책 페이지를 추가했습니다.`, 'success');
    if (fromSingleCamera && isMobileViewport()) {
      setMobileTab('editor');
    }
  }
}

async function loadSamplePages() {
  try {
    const blobs = await Promise.all([generateSampleBookBlob(0), generateSampleBookBlob(1)]);
    const files = blobs.map(
      (blob, idx) => new File([blob], `샘플_책페이지_${idx + 1}.jpg`, { type: 'image/jpeg' })
    );
    await addImageFiles(files);
    if (state.pages.length > 0) {
      state.activePageId = state.pages[state.pages.length - files.length].id;
      renderAll();
    }
  } catch (err) {
    showToast(err.message || '샘플 사진을 만들지 못했습니다.', 'error');
  }
}

function selectPage(pageId) {
  state.activePageId = pageId;
  state.viewMode = 'single';
  state.showRawText = false;
  stopSpeaking();
  renderAll();
  if (isMobileViewport()) {
    setMobileTab('editor');
  }
}

function movePage(index, direction) {
  const target = index + direction;
  if (target < 0 || target >= state.pages.length) return;
  const [moved] = state.pages.splice(index, 1);
  state.pages.splice(target, 0, moved);
  renderAll();
}

function deletePage(pageId) {
  const idx = state.pages.findIndex((p) => p.id === pageId);
  if (idx === -1) return;
  stopSpeaking();
  const [removed] = state.pages.splice(idx, 1);

  const stillUsed = state.pages.some((p) => p.objectUrl === removed.objectUrl);
  if (!stillUsed && removed.objectUrl) {
    URL.revokeObjectURL(removed.objectUrl);
  }

  if (state.activePageId === pageId) {
    const next = state.pages[Math.min(idx, state.pages.length - 1)] || null;
    state.activePageId = next ? next.id : null;
  }
  state.combinedOverrideText = null;
  if (state.pages.length === 0) {
    clearDraft();
  }
  renderAll();
}

function clearAllPages() {
  if (state.isProcessing || state.pages.length === 0) return;
  stopSpeaking();
  const uniqueUrls = new Set(state.pages.map((p) => p.objectUrl));
  for (const url of uniqueUrls) {
    if (url) URL.revokeObjectURL(url);
  }
  state.pages = [];
  state.activePageId = null;
  state.showRawText = false;
  state.combinedOverrideText = null;
  state.undoStack = [];
  els.undoTextBtn.disabled = true;
  clearDraft();
  renderAll();
  showToast('페이지 목록을 비웠습니다.');
}

function splitCurrentSpread() {
  const page = getActivePage();
  if (!page) return;
  const idx = state.pages.findIndex((p) => p.id === page.id);

  page.crop = { x: 0, y: 0, w: 0.51, h: 1 };
  if (!page.name.includes('(좌)')) {
    page.name = `${page.name.replace(/\.[^.]+$/, '')} (좌)`;
  }

  const rightPage = {
    ...page,
    id: `page-${pageSeq++}`,
    name: page.name.replace('(좌)', '(우)'),
    crop: { x: 0.49, y: 0, w: 0.51, h: 1 },
    status: 'idle',
    confidence: null,
    rawText: '',
    text: '',
    errorMessage: '',
  };

  state.pages.splice(idx + 1, 0, rightPage);
  editor.render();
  updateCropReadout(page.crop);
  renderAll();
  showToast('펼친 책 사진을 왼쪽·오른쪽 두 페이지로 나눴습니다.', 'success');
}

function applyCurrentSettingsToAll() {
  const active = getActivePage();
  if (!active || state.pages.length <= 1) return;

  for (const page of state.pages) {
    if (page.id === active.id) continue;
    page.rotation = active.rotation || 0;
    page.fineAngle = active.fineAngle || 0;
    page.filter = active.filter;
    page.brightness = active.brightness || 0;
    page.crop = { ...active.crop };
    page.ocrBoxes = [];
  }
  showToast(`현재 회전·화질·밝기·자르기 영역을 전체 ${state.pages.length}페이지에 적용했습니다.`, 'success');
}

/* ---------------- OCR Execution ---------------- */

async function extractPage(page, batchContext = null) {
  if (!page) return false;

  if (state.engine === 'gemini' && !state.geminiApiKey.trim()) {
    showToast('AI 고정밀 모드를 사용하려면 Gemini API 키를 입력해 주세요.', 'error');
    openSettingsModal();
    return false;
  }

  page.status = 'processing';
  page.errorMessage = '';
  renderQueue();

  try {
    const isGemini = state.engine === 'gemini';
    const processed = renderProcessedForOcr(page, {
      maxDimension: isGemini ? 2000 : 2400,
      format: isGemini ? 'image/jpeg' : 'none',
      addQuietPadding: !isGemini,
    });
    const pageNum = state.pages.indexOf(page) + 1;
    const prefix = batchContext ? `[${batchContext.current}/${batchContext.total}] ` : `페이지 ${pageNum}: `;

    const onProgress = ({ percent, label }) => {
      if (batchContext) {
        const overall = ((batchContext.current - 1 + percent / 100) / batchContext.total) * 100;
        setProgress(true, overall, `${prefix}${label}`);
      } else {
        setProgress(true, percent, `${prefix}${label}`);
      }
    };

    let result;
    if (isGemini) {
      result = await runGeminiOcr(
        processed.dataUrl,
        {
          apiKey: state.geminiApiKey,
          model: state.geminiModel,
          removePageNumbers: state.cleanupOptions.removePageNumbers,
          mergeParagraphs: state.cleanupOptions.mergeParagraphs,
        },
        onProgress
      );
      page.rawText = result.text;
      page.text = result.text;
    } else {
      result = await runFreeOcr(
        processed,
        { lang: state.ocrLang, unwarp: state.unwarpPage },
        onProgress
      );
      page.rawText = result.text;
      page.text = cleanBookText(result.text, state.cleanupOptions);
    }

    page.confidence = result.confidence;
    page.ocrEngine = result.engine;
    page.ocrBoxes = Array.isArray(result.boxes) ? result.boxes : [];
    page.ocrCrop = { ...page.crop };
    page.status = 'done';
    state.combinedOverrideText = null;
    return true;
  } catch (err) {
    page.status = 'error';
    page.errorMessage = err?.message || '텍스트 추출 중 오류가 발생했습니다.';
    showToast(page.errorMessage, 'error');
    return false;
  } finally {
    renderAll();
  }
}

async function handleExtractCurrent() {
  const page = getActivePage();
  if (!page || state.isProcessing) return;

  stopSpeaking();
  state.isProcessing = true;
  renderControlsDisabled();
  const ok = await extractPage(page);
  state.isProcessing = false;
  setProgress(false);
  renderAll();
  if (ok) {
    showToast('글자 추출이 완료되었습니다.', 'success');
    if (isMobileViewport()) {
      setMobileTab('result');
    }
  }
}

async function handleExtractAll({ onlyPending = false } = {}) {
  const targetPages = onlyPending
    ? state.pages.filter((p) => p.status !== 'done' || !p.text.trim())
    : state.pages;

  if (targetPages.length === 0 || state.isProcessing) return;

  if (state.engine === 'gemini' && !state.geminiApiKey.trim()) {
    showToast('AI 고정밀 모드를 사용하려면 Gemini API 키를 입력해 주세요.', 'error');
    openSettingsModal();
    return;
  }

  stopSpeaking();
  state.isProcessing = true;
  state.cancelRequested = false;
  els.cancelOcrBtn.classList.remove('hidden');
  renderControlsDisabled();

  let successCount = 0;
  let canceled = false;
  const total = targetPages.length;

  for (let i = 0; i < total; i++) {
    if (state.cancelRequested) {
      canceled = true;
      break;
    }
    const page = targetPages[i];
    state.activePageId = page.id;
    renderEditor();
    const ok = await extractPage(page, { current: i + 1, total });
    if (ok) successCount++;
  }

  state.isProcessing = false;
  state.cancelRequested = false;
  els.cancelOcrBtn.classList.add('hidden');
  setProgress(false);
  if (state.pages.length > 1 && successCount > 0) {
    state.viewMode = 'combined';
  }
  renderAll();

  if (canceled) {
    showToast(`일괄 추출을 중지했습니다. (${successCount}/${total}페이지 완료)`, 'info');
  } else if (successCount === total) {
    showToast(`총 ${total}페이지 글자 추출을 모두 마쳤습니다.`, 'success');
  } else if (successCount > 0) {
    showToast(`${total}페이지 중 ${successCount}페이지를 추출했습니다.`, 'info');
  }
  if (successCount > 0 && isMobileViewport()) {
    setMobileTab('result');
  }
}

async function handleAiProofread() {
  if (state.isProcessing) return;
  if (!state.geminiApiKey.trim()) {
    showToast('AI 오타 교정을 사용하려면 Gemini API 키를 설정해 주세요.', 'info');
    openSettingsModal();
    return;
  }

  const currentText = els.resultTextarea.value.trim();
  if (!currentText) {
    showToast('교정할 텍스트가 없습니다. 먼저 글자를 추출해 주세요.', 'error');
    return;
  }

  pushUndoSnapshot();
  state.isProcessing = true;
  renderControlsDisabled();
  setProgress(true, 45, 'AI로 오타 교정 및 문단 정리 중...');

  try {
    const polished = await proofreadTextWithGemini(currentText, {
      apiKey: state.geminiApiKey,
      model: state.geminiModel,
    });

    if (state.viewMode === 'single') {
      const page = getActivePage();
      if (page) {
        page.text = polished;
        state.showRawText = false;
      }
    } else {
      state.combinedOverrideText = polished;
    }
    renderResult();
    showToast('AI 오타 교정과 문단 정리가 완료되었습니다.', 'success');
  } catch (err) {
    showToast(err?.message || 'AI 교정에 실패했습니다.', 'error');
  } finally {
    state.isProcessing = false;
    setProgress(false);
    renderControlsDisabled();
  }
}

/* ---------------- Rendering ---------------- */

function renderControlsDisabled() {
  const hasPages = state.pages.length > 0;
  const page = getActivePage();
  const busy = state.isProcessing;

  const doneCount = state.pages.filter((p) => p.status === 'done' && p.text.trim()).length;
  const pendingCount = state.pages.length - doneCount;
  const showPendingBtn = doneCount > 0 && pendingCount > 0;
  els.extractPendingBtn.classList.toggle('hidden', !showPendingBtn);
  els.extractPendingBtn.disabled = !showPendingBtn || busy;
  if (showPendingBtn) {
    els.extractPendingBtn.textContent = `미완료만 추출 (${pendingCount}장)`;
  }

  els.clearAllBtn.disabled = !hasPages || busy;
  els.extractAllBtn.disabled = !hasPages || busy;
  els.extractCurrentBtn.disabled = !page || busy;
  els.comparePhotoBtn.disabled = !page || state.viewMode === 'combined';
  els.aiProofreadBtn.disabled = busy;

  els.rotateLeftBtn.disabled = !page || busy;
  els.rotateRightBtn.disabled = !page || busy;
  els.fineAngleSlider.disabled = !page || busy;
  els.resetAngleBtn.disabled = !page || busy;
  els.autoCropBtn.disabled = !page || busy;
  els.cropFullBtn.disabled = !page || busy;
  els.cropLeftBtn.disabled = !page || busy;
  els.cropRightBtn.disabled = !page || busy;
  els.splitSpreadBtn.disabled = !page || busy;
  els.brightnessSlider.disabled = !page || busy;
  els.applySettingsAllBtn.disabled = !page || state.pages.length < 2 || busy;

  for (const btn of els.filterButtons) {
    btn.disabled = !page || busy;
  }
}

function renderQueue() {
  els.pageCountBadge.textContent = `${state.pages.length}장`;
  const extractedCount = state.pages.filter((p) => p.text.trim().length > 0).length;
  els.extractedCountBadge.textContent = String(extractedCount);
  els.mobPageCount.textContent = String(state.pages.length);
  els.mobResultCount.textContent = String(extractedCount);

  if (state.pages.length === 0) {
    els.pageList.innerHTML = '';
    els.pageList.appendChild(els.queueEmpty);
    els.queueEmpty.classList.remove('hidden');
    return;
  }

  els.queueEmpty.classList.add('hidden');
  const frag = document.createDocumentFragment();

  state.pages.forEach((page, index) => {
    const card = document.createElement('div');
    card.className = `page-card${page.id === state.activePageId ? ' active' : ''}`;
    card.dataset.id = page.id;
    card.draggable = state.pages.length > 1 && !state.isProcessing;

    const engineTag = {
      paddle: 'PP-OCRv5',
      'paddle-hanja': 'PP-OCRv5 + 한자 듀얼',
      tesseract: 'Tesseract 백업',
      gemini: 'Gemini',
    }[page.ocrEngine] || '';

    const statusLabel = {
      idle: '대기',
      processing: '추출 중...',
      done: page.confidence ? `완료 · ${page.confidence}%` : '완료',
      error: '오류',
    }[page.status];

    card.innerHTML = `
      <div class="page-thumb-wrap">
        <img class="page-thumb" src="${page.objectUrl}" alt="페이지 ${index + 1}" />
        <span class="page-num-pill">P${index + 1}</span>
      </div>
      <div class="page-info">
        <div class="page-name" title="${escapeHtml(page.name)}">${escapeHtml(page.name)}</div>
        <div class="page-meta-row">
          <span class="status-pill ${page.status}" title="${escapeHtml(engineTag)}">${statusLabel}</span>
          <div class="page-card-actions">
            <button type="button" class="mini-icon-btn" data-action="up" title="위로 이동" ${index === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="mini-icon-btn" data-action="down" title="아래로 이동" ${index === state.pages.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="mini-icon-btn danger" data-action="delete" title="삭제">✕</button>
          </div>
        </div>
      </div>
    `;

    card.addEventListener('dragstart', (e) => {
      card.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', page.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      els.pageList.querySelectorAll('.drag-target').forEach((el) => el.classList.remove('drag-target'));
    });
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (!card.classList.contains('dragging')) {
        card.classList.add('drag-target');
      }
    });
    card.addEventListener('dragleave', () => {
      card.classList.remove('drag-target');
    });
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-target');
      const draggedId = e.dataTransfer?.getData('text/plain');
      if (!draggedId || draggedId === page.id) return;
      const fromIdx = state.pages.findIndex((p) => p.id === draggedId);
      const toIdx = state.pages.findIndex((p) => p.id === page.id);
      if (fromIdx === -1 || toIdx === -1) return;
      const [moved] = state.pages.splice(fromIdx, 1);
      state.pages.splice(toIdx, 0, moved);
      state.combinedOverrideText = null;
      renderAll();
    });

    card.addEventListener('click', (e) => {
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        e.stopPropagation();
        const act = actionBtn.dataset.action;
        if (act === 'up') movePage(index, -1);
        else if (act === 'down') movePage(index, 1);
        else if (act === 'delete') deletePage(page.id);
        return;
      }
      selectPage(page.id);
    });

    frag.appendChild(card);
  });

  els.pageList.innerHTML = '';
  els.pageList.appendChild(frag);
}

function renderEditor() {
  const page = getActivePage();
  els.editorEmpty.classList.toggle('hidden', Boolean(page));

  if (!page) {
    els.activePageMeta.textContent = '페이지를 선택하세요';
    els.fineAngleSlider.value = '0';
    els.fineAngleValue.textContent = '0°';
    els.brightnessSlider.value = '0';
    els.brightnessValue.textContent = '0';
    updateCropReadout(null);
    editor.setPage(null);
    return;
  }

  const idx = state.pages.indexOf(page) + 1;
  els.activePageMeta.textContent = `P${idx} · ${page.name}`;
  els.fineAngleSlider.value = String(page.fineAngle || 0);
  els.fineAngleValue.textContent = `${page.fineAngle || 0}°`;
  els.brightnessSlider.value = String(page.brightness || 0);
  els.brightnessValue.textContent = page.brightness > 0 ? `+${page.brightness}` : String(page.brightness || 0);

  for (const btn of els.filterButtons) {
    btn.classList.toggle('active', btn.dataset.filter === page.filter);
  }

  editor.setPage(page);
  updateCropReadout(page.crop);
}

function getDisplayedText() {
  if (state.viewMode === 'combined') {
    if (state.combinedOverrideText !== null) {
      return state.combinedOverrideText;
    }
    return buildCombinedDocument(state.pages, {
      separator: els.separatorSelect.value,
      bookTitle: els.bookTitleInput.value,
      pageRef: els.bookPageInput.value,
      readingNote: els.readingNoteInput.value,
      format: 'txt',
    });
  }
  const page = getActivePage();
  if (!page) return '';
  return state.showRawText ? page.rawText : page.text;
}

function updateStats(text) {
  const s = computeTextStats(text);
  const readMins = s.charsWithoutSpaces > 0 ? Math.max(1, Math.round(s.charsWithoutSpaces / 450)) : 0;
  const readLabel = readMins > 0 ? ` · 약 ${readMins}분 읽기` : '';
  els.textStats.textContent = `${s.charsWithSpaces.toLocaleString()}자 · 공백 제외 ${s.charsWithoutSpaces.toLocaleString()}자 · ${s.paragraphs}문단${readLabel}`;

  const hasText = text.trim().length > 0;
  els.saveToLibraryBtn.disabled = !hasText;
  els.copyQuoteBtn.disabled = !hasText;
  els.downloadCardBtn.disabled = !hasText;
  els.copyTextBtn.disabled = !hasText;
  els.downloadTxtBtn.disabled = !hasText;
  els.downloadDocBtn.disabled = !hasText;
  els.printPdfBtn.disabled = !hasText;
  els.downloadMdBtn.disabled = !hasText;
  els.ttsBtn.disabled = !hasText;
  if (navigator.share) {
    els.shareTextBtn.classList.remove('hidden');
    els.shareTextBtn.disabled = !hasText;
  }
  if (!els.findReplaceBar.classList.contains('hidden')) {
    updateFindCount();
  }
}

function renderResult() {
  const isCombined = state.viewMode === 'combined';
  els.tabSingleBtn.classList.toggle('active', !isCombined);
  els.tabCombinedBtn.classList.toggle('active', isCombined);
  els.tabSingleBtn.setAttribute('aria-selected', String(!isCombined));
  els.tabCombinedBtn.setAttribute('aria-selected', String(isCombined));
  els.separatorSelect.classList.toggle('hidden', !isCombined);

  const page = getActivePage();
  const hasRaw = Boolean(page && page.rawText.trim());
  els.recleanBtn.disabled = isCombined ? state.pages.every((p) => !p.rawText.trim()) : !hasRaw;
  els.toggleRawBtn.disabled = isCombined || !hasRaw;
  els.toggleRawBtn.textContent = state.showRawText ? '정리본 보기' : '원본 보기';

  const text = getDisplayedText();
  els.resultTextarea.value = text;
  els.resultTextarea.readOnly = !isCombined && state.showRawText;
  updateStats(text);
  if (text.trim()) {
    persistCurrentDraft();
  }

  // Show accuracy guidance banner when free OCR confidence is low
  const showHint =
    !isCombined &&
    page &&
    page.status === 'done' &&
    page.ocrEngine !== 'gemini' &&
    typeof page.confidence === 'number' &&
    page.confidence < 82;

  els.accuracyHintBanner.classList.toggle('hidden', !showHint);
  if (showHint) {
    const isOriginal = page.filter === 'original';
    els.hintRetryContrastBtn.textContent = isOriginal ? '선명화 재추출' : '원본 재추출';
    els.accuracyHintText.textContent =
      `인식 신뢰도 ${page.confidence}% — 책 여백을 잘라내거나 ‘${isOriginal ? '선명화' : '원본'}’ 필터로 다시 추출하면 정확도가 올라갑니다.`;
  }
  els.comparePhotoBtn.disabled = !page || isCombined;
  updateComparePhotoPreview();
}

function renderAll() {
  syncEngineUI();
  updateLibraryBadge();
  renderQueue();
  renderEditor();
  renderResult();
  renderControlsDisabled();
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand('copy');
    document.body.removeChild(tmp);
  }
}

/* ---------------- Camera Capture ---------------- */

async function openCameraModal() {
  const isTouchDevice = window.matchMedia?.('(pointer: coarse)').matches;
  const isSecure = window.isSecureContext;

  if (isTouchDevice || !isSecure || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    els.mobileCameraInput.click();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    state.cameraStream = stream;
    state.cameraShots = 0;
    els.cameraShotCount.textContent = '촬영된 페이지: 0장';
    els.cameraVideo.srcObject = stream;
    els.cameraModal.classList.remove('hidden');
  } catch {
    showToast('카메라 접근이 불가능해 사진 선택 창을 엽니다.', 'info');
    els.mobileCameraInput.click();
  }
}

function closeCameraModal() {
  if (state.cameraStream) {
    for (const track of state.cameraStream.getTracks()) {
      track.stop();
    }
    state.cameraStream = null;
  }
  els.cameraVideo.srcObject = null;
  els.cameraModal.classList.add('hidden');
}

async function captureFromCamera() {
  const video = els.cameraVideo;
  if (!video.videoWidth || !video.videoHeight) return;

  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) return;

  state.cameraShots++;
  els.cameraShotCount.textContent = `촬영된 페이지: ${state.cameraShots}장`;
  const file = new File([blob], `촬영_페이지_${Date.now()}.jpg`, { type: 'image/jpeg' });
  await addImageFiles([file]);
}

/* ---------------- Event Listeners ---------------- */

function bindEvents() {
  // Engine switching
  els.engineTesseractBtn.addEventListener('click', () => {
    state.engine = 'paddle';
    localStorage.setItem(STORAGE_KEYS.engine, state.engine);
    syncEngineUI();
  });

  els.engineGeminiBtn.addEventListener('click', () => {
    state.engine = 'gemini';
    localStorage.setItem(STORAGE_KEYS.engine, state.engine);
    syncEngineUI();
    if (!state.geminiApiKey.trim()) {
      openSettingsModal();
    }
  });

  els.ocrLangSelect.addEventListener('change', () => {
    state.ocrLang = els.ocrLangSelect.value;
    localStorage.setItem(STORAGE_KEYS.ocrLang, state.ocrLang);
  });

  // Theme toggle
  els.themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  // Reading Library Modal
  els.openLibraryBtn.addEventListener('click', openLibraryModal);
  els.closeLibraryBtn.addEventListener('click', closeLibraryModal);
  els.doneLibraryBtn.addEventListener('click', closeLibraryModal);
  els.libraryModal.addEventListener('click', (e) => {
    if (e.target === els.libraryModal) closeLibraryModal();
  });
  els.librarySearchInput.addEventListener('input', () => {
    renderLibraryList(els.librarySearchInput.value);
  });
  els.saveToLibraryBtn.addEventListener('click', handleSaveToLibrary);
  els.exportLibraryJsonBtn.addEventListener('click', () => {
    const entries = loadLibrary();
    if (entries.length === 0) {
      showToast('백업할 서재 기록이 없습니다.', 'info');
      return;
    }
    const json = exportLibraryJson();
    downloadTextFile(json, `책갈피OCR_서재백업_${new Date().toISOString().slice(0, 10)}.json`, 'application/json;charset=utf-8');
    showToast(`서재 ${entries.length}건을 JSON으로 백업했습니다.`, 'success');
  });
  els.importLibraryJsonBtn.addEventListener('click', () => {
    els.importLibraryInput.click();
  });
  els.importLibraryInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const { added, skipped, total } = importLibraryJson(content);
      renderLibraryList(els.librarySearchInput.value);
      const msg =
        skipped > 0
          ? `${added}건을 복원했습니다. (중복·빈 항목 ${skipped}건 제외 · 전체 ${total}건)`
          : `${added}건을 복원했습니다. (전체 ${total}건)`;
      showToast(msg, 'success');
    } catch (err) {
      showToast(err?.message || '백업 파일을 복원하지 못했습니다.', 'error');
    } finally {
      e.target.value = '';
    }
  });
  els.exportLibraryMdBtn.addEventListener('click', () => {
    const md = exportLibraryMarkdown();
    if (!md) {
      showToast('내보낼 서재 기록이 없습니다.', 'info');
      return;
    }
    downloadTextFile(md, `책갈피OCR_전체서재_${new Date().toISOString().slice(0, 10)}.md`, 'text/markdown;charset=utf-8');
    showToast('전체 서재를 Markdown 파일로 저장했습니다.', 'success');
  });

  // Connect Modal & Mobile Tab Bar
  els.openConnectBtn.addEventListener('click', openConnectModal);
  els.closeConnectBtn.addEventListener('click', closeConnectModal);
  els.doneConnectBtn.addEventListener('click', closeConnectModal);
  els.connectModal.addEventListener('click', (e) => {
    if (e.target === els.connectModal) closeConnectModal();
  });

  for (const btn of els.mobileNavButtons) {
    btn.addEventListener('click', () => {
      setMobileTab(btn.dataset.mobileTarget);
    });
  }

  // Settings Modal
  els.openSettingsBtn.addEventListener('click', openSettingsModal);
  els.closeSettingsBtn.addEventListener('click', closeSettingsModal);
  els.cancelSettingsBtn.addEventListener('click', closeSettingsModal);
  els.settingsModal.addEventListener('click', (e) => {
    if (e.target === els.settingsModal) closeSettingsModal();
  });

  els.toggleKeyVisibilityBtn.addEventListener('click', () => {
    const isHidden = els.geminiApiKeyInput.type === 'password';
    els.geminiApiKeyInput.type = isHidden ? 'text' : 'password';
    els.toggleKeyVisibilityBtn.textContent = isHidden ? '숨기기' : '보기';
  });

  els.saveSettingsBtn.addEventListener('click', () => {
    state.geminiApiKey = els.geminiApiKeyInput.value.trim();
    state.geminiModel = els.geminiModelSelect.value;
    localStorage.setItem(STORAGE_KEYS.apiKey, state.geminiApiKey);
    localStorage.setItem(STORAGE_KEYS.model, state.geminiModel);
    syncEngineUI();
    closeSettingsModal();
    showToast(
      state.geminiApiKey ? 'Gemini API 설정이 저장되었습니다.' : 'API 키가 비워졌습니다.',
      'success'
    );
  });

  els.clearApiKeyBtn.addEventListener('click', () => {
    state.geminiApiKey = '';
    els.geminiApiKeyInput.value = '';
    localStorage.removeItem(STORAGE_KEYS.apiKey);
    syncEngineUI();
    showToast('저장된 Gemini API 키를 삭제했습니다.');
  });

  // Uploads, Dropzone, Paste, Camera, Sample
  const triggerFilePicker = (e) => {
    if (e) e.stopPropagation();
    els.fileInput.click();
  };
  els.uploadTriggerBtn.addEventListener('click', triggerFilePicker);
  els.heroUploadBtn.addEventListener('click', triggerFilePicker);
  els.dropzone.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    els.fileInput.click();
  });
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });

  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      addImageFiles(e.target.files);
      e.target.value = '';
    }
  });

  els.mobileCameraInput.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      addImageFiles(e.target.files, { fromSingleCamera: e.target.files.length === 1 });
      e.target.value = '';
    }
  });

  els.cameraTriggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openCameraModal();
  });

  els.loadSampleBtn.addEventListener('click', loadSamplePages);
  els.heroSampleBtn.addEventListener('click', loadSamplePages);
  els.clearAllBtn.addEventListener('click', clearAllPages);

  for (const zone of [els.dropzone, els.canvasStage]) {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.dropzone.classList.add('drag-over');
    });
    zone.addEventListener('dragleave', () => {
      els.dropzone.classList.remove('drag-over');
    });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.dropzone.classList.remove('drag-over');
      if (e.dataTransfer?.files?.length) {
        addImageFiles(e.dataTransfer.files);
      }
    });
  }

  window.addEventListener('paste', (e) => {
    if (document.activeElement === els.resultTextarea || document.activeElement?.tagName === 'INPUT') {
      return;
    }
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (imageFiles.length > 0) {
      e.preventDefault();
      addImageFiles(imageFiles);
    }
  });

  // Camera modal actions
  els.closeCameraBtn.addEventListener('click', closeCameraModal);
  els.doneCameraBtn.addEventListener('click', closeCameraModal);
  els.capturePhotoBtn.addEventListener('click', captureFromCamera);

  // Image Editor controls
  els.rotateLeftBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.rotation = ((page.rotation - 90) % 360 + 360) % 360;
    page.ocrBoxes = [];
    editor.invalidateBase();
    updateComparePhotoPreview();
  });

  els.rotateRightBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.rotation = (page.rotation + 90) % 360;
    page.ocrBoxes = [];
    editor.invalidateBase();
    updateComparePhotoPreview();
  });

  els.fineAngleSlider.addEventListener('input', () => {
    const page = getActivePage();
    if (!page) return;
    page.fineAngle = Number(els.fineAngleSlider.value);
    page.ocrBoxes = [];
    els.fineAngleValue.textContent = `${page.fineAngle}°`;
    editor.invalidateBase();
  });

  els.resetAngleBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.rotation = 0;
    page.fineAngle = 0;
    page.brightness = 0;
    page.ocrBoxes = [];
    els.fineAngleSlider.value = '0';
    els.fineAngleValue.textContent = '0°';
    els.brightnessSlider.value = '0';
    els.brightnessValue.textContent = '0';
    editor.invalidateBase();
    updateComparePhotoPreview();
  });

  els.autoCropBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.crop = detectAutoCrop(page);
    editor.render();
    updateCropReadout(page.crop);
    showToast('책 여백을 자동으로 잘라냈습니다. 필요하면 모서리를 미세 조정하세요.', 'success');
  });

  els.cropFullBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.crop = createDefaultCrop();
    editor.render();
    updateCropReadout(page.crop);
  });

  els.cropLeftBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.crop = { x: 0, y: 0, w: 0.51, h: 1 };
    editor.render();
    updateCropReadout(page.crop);
  });

  els.cropRightBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.crop = { x: 0.49, y: 0, w: 0.51, h: 1 };
    editor.render();
    updateCropReadout(page.crop);
  });

  els.splitSpreadBtn.addEventListener('click', splitCurrentSpread);

  els.optUnwarpPage.addEventListener('change', () => {
    state.unwarpPage = els.optUnwarpPage.checked;
    if (state.unwarpPage) {
      showToast('굴곡 펴기(UVDoc)가 켜졌습니다. 휘어진 책 페이지를 편 뒤 인식합니다.');
    }
  });

  els.optShowBoxes.addEventListener('change', () => {
    state.showOcrBoxes = els.optShowBoxes.checked;
    editor.setShowOcrBoxes(state.showOcrBoxes);
    if (state.showOcrBoxes) {
      const page = getActivePage();
      if (!page || !page.ocrBoxes || page.ocrBoxes.length === 0) {
        showToast('추출 완료된 페이지에서 초록·주황·빨강 인식 박스가 표시됩니다.');
      }
    }
  });

  for (const btn of els.filterButtons) {
    btn.addEventListener('click', () => {
      const page = getActivePage();
      if (!page) return;
      page.filter = btn.dataset.filter;
      for (const b of els.filterButtons) {
        b.classList.toggle('active', b === btn);
      }
      editor.invalidateBase();
    });
  }

  els.brightnessSlider.addEventListener('input', () => {
    const page = getActivePage();
    if (!page) return;
    page.brightness = Number(els.brightnessSlider.value);
    els.brightnessValue.textContent = page.brightness > 0 ? `+${page.brightness}` : String(page.brightness);
    editor.invalidateBase();
  });

  els.applySettingsAllBtn.addEventListener('click', applyCurrentSettingsToAll);

  // Low-confidence guidance banner actions
  els.hintCropBtn.addEventListener('click', () => {
    if (isMobileViewport()) {
      setMobileTab('editor');
    } else {
      els.canvasStage.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    showToast('모서리를 드래그해 글자 영역만 남겨 보세요.');
  });

  els.hintRetryContrastBtn.addEventListener('click', async () => {
    const page = getActivePage();
    if (!page || state.isProcessing) return;
    page.filter = page.filter === 'original' ? 'enhance' : 'original';
    editor.invalidateBase();
    renderEditor();
    await handleExtractCurrent();
  });

  els.hintSwitchGeminiBtn.addEventListener('click', () => {
    state.engine = 'gemini';
    localStorage.setItem(STORAGE_KEYS.engine, state.engine);
    syncEngineUI();
    if (!state.geminiApiKey.trim()) {
      openSettingsModal();
    } else {
      handleExtractCurrent();
    }
  });

  // OCR Actions
  els.extractCurrentBtn.addEventListener('click', handleExtractCurrent);
  els.extractPendingBtn.addEventListener('click', () => handleExtractAll({ onlyPending: true }));
  els.extractAllBtn.addEventListener('click', () => handleExtractAll({ onlyPending: false }));
  els.cancelOcrBtn.addEventListener('click', () => {
    if (!state.isProcessing) return;
    state.cancelRequested = true;
    showToast('현재 페이지 완료 후 일괄 추출을 중지합니다...');
  });
  els.aiProofreadBtn.addEventListener('click', handleAiProofread);

  // Smart Result Tools (Photo Compare, TTS, Find & Replace, Typography, Undo)
  els.comparePhotoBtn.addEventListener('click', () => {
    if (!getActivePage() || state.viewMode === 'combined') return;
    state.comparePhotoMode = !state.comparePhotoMode;
    updateComparePhotoPreview();
  });

  els.ttsBtn.addEventListener('click', toggleSpeakText);

  els.toggleFindBtn.addEventListener('click', () => {
    const isHidden = els.findReplaceBar.classList.toggle('hidden');
    els.toggleFindBtn.classList.toggle('active-toggle', !isHidden);
    if (!isHidden) {
      updateFindCount();
      els.findInput.focus();
    }
  });
  els.closeFindBtn.addEventListener('click', () => {
    els.findReplaceBar.classList.add('hidden');
    els.toggleFindBtn.classList.remove('active-toggle');
  });
  els.findInput.addEventListener('input', updateFindCount);
  els.replaceAllBtn.addEventListener('click', handleReplaceAll);

  els.undoTextBtn.addEventListener('click', performUndo);

  els.fontFamilyBtn.addEventListener('click', () => {
    state.serifMode = !state.serifMode;
    applyTypography();
  });
  els.fontDecBtn.addEventListener('click', () => {
    state.fontSize = Math.max(13, state.fontSize - 1);
    applyTypography();
  });
  els.fontIncBtn.addEventListener('click', () => {
    state.fontSize = Math.min(22, state.fontSize + 1);
    applyTypography();
  });

  // Result tabs & cleanup controls
  els.tabSingleBtn.addEventListener('click', () => {
    state.viewMode = 'single';
    stopSpeaking();
    renderResult();
  });

  els.tabCombinedBtn.addEventListener('click', () => {
    state.viewMode = 'combined';
    state.showRawText = false;
    stopSpeaking();
    renderResult();
  });

  const syncCleanupOptions = () => {
    state.cleanupOptions.mergeParagraphs = els.optMergeParagraphs.checked;
    state.cleanupOptions.removePageNumbers = els.optRemovePageNum.checked;
    state.cleanupOptions.fixSpacing = els.optFixSpacing.checked;
    state.cleanupOptions.splitSentences = els.optSplitSentences.checked;
  };

  for (const checkbox of [
    els.optMergeParagraphs,
    els.optRemovePageNum,
    els.optFixSpacing,
    els.optSplitSentences,
  ]) {
    checkbox.addEventListener('change', () => {
      syncCleanupOptions();
      applyCleanupToRaw();
    });
  }

  els.recleanBtn.addEventListener('click', () => {
    syncCleanupOptions();
    applyCleanupToRaw();
    showToast('문단 정리와 띄어쓰기 보정을 다시 적용했습니다.', 'success');
  });

  els.toggleRawBtn.addEventListener('click', () => {
    state.showRawText = !state.showRawText;
    renderResult();
  });

  els.separatorSelect.addEventListener('change', () => {
    if (state.viewMode === 'combined') {
      state.combinedOverrideText = null;
      renderResult();
    }
  });

  for (const metaInput of [els.bookTitleInput, els.bookPageInput, els.readingNoteInput]) {
    metaInput.addEventListener('input', () => {
      if (state.viewMode === 'combined' && state.combinedOverrideText === null) {
        renderResult();
      } else {
        persistCurrentDraft();
      }
    });
  }

  els.resultTextarea.addEventListener('input', () => {
    const val = els.resultTextarea.value;
    if (state.viewMode === 'single' && !state.showRawText) {
      const page = getActivePage();
      if (page) page.text = val;
    } else if (state.viewMode === 'combined') {
      state.combinedOverrideText = val;
    }
    updateStats(val);
    persistCurrentDraft();
  });

  // Share, Citation Copy, Plain Copy & Download
  els.shareTextBtn.addEventListener('click', async () => {
    const text = els.resultTextarea.value;
    if (!text.trim() || !navigator.share) return;
    try {
      await navigator.share({
        title: els.bookTitleInput.value.trim() || '책갈피 OCR 추출 텍스트',
        text,
      });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast('공유를 완료하지 못했습니다.', 'error');
      }
    }
  });

  els.copyQuoteBtn.addEventListener('click', async () => {
    const { text, isSelection } = getSelectedOrAllText();
    if (!text) return;
    const title = els.bookTitleInput.value.trim();
    const pageRef = els.bookPageInput.value.trim();
    const note = els.readingNoteInput.value.trim();
    let cite = '';
    if (title && pageRef) cite = `\n— 『${title}』, ${pageRef}`;
    else if (title) cite = `\n— 『${title}』`;
    else if (pageRef) cite = `\n— ${pageRef}`;
    const noteLine = note && !isSelection ? `\n\n[메모] ${note}` : '';
    const formatted = `“${text}”${cite}${noteLine}`;
    await copyToClipboard(formatted);
    showToast(
      isSelection ? '선택한 문장을 출처 포함 인용구로 복사했습니다.' : '출처 포함 인용구 형식으로 복사했습니다.',
      'success'
    );
  });

  els.downloadCardBtn.addEventListener('click', openQuoteCardModal);
  els.closeQuoteCardBtn.addEventListener('click', closeQuoteCardModal);
  els.cancelQuoteCardBtn.addEventListener('click', closeQuoteCardModal);
  els.quoteCardModal.addEventListener('click', (e) => {
    if (e.target === els.quoteCardModal) closeQuoteCardModal();
  });

  for (const btn of els.cardThemeButtons) {
    btn.addEventListener('click', () => {
      state.cardTheme = btn.dataset.cardTheme;
      for (const b of els.cardThemeButtons) b.classList.toggle('active', b === btn);
      renderQuoteCardPreview();
    });
  }

  for (const btn of els.cardRatioButtons) {
    btn.addEventListener('click', () => {
      state.cardRatio = btn.dataset.cardRatio;
      for (const b of els.cardRatioButtons) b.classList.toggle('active', b === btn);
      renderQuoteCardPreview();
    });
  }

  els.saveQuoteCardPngBtn.addEventListener('click', () => {
    if (!state.cardPreviewBlob) return;
    const url = URL.createObjectURL(state.cardPreviewBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = makeExportFilename('png');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('독서 인용 카드 이미지(.png)로 저장했습니다.', 'success');
  });

  els.shareCardImageBtn.addEventListener('click', async () => {
    if (!state.cardPreviewBlob || !navigator.share) return;
    try {
      const file = new File([state.cardPreviewBlob], makeExportFilename('png'), { type: 'image/png' });
      await navigator.share({
        title: els.bookTitleInput.value.trim() || '책갈피 OCR 인용 카드',
        files: [file],
      });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast('이미지 공유를 완료하지 못했습니다.', 'error');
      }
    }
  });

  els.copyTextBtn.addEventListener('click', async () => {
    const text = els.resultTextarea.value;
    if (!text.trim()) return;
    await copyToClipboard(text);
    showToast('클립보드에 복사했습니다.', 'success');
  });

  const makeExportFilename = (ext) => {
    const rawTitle = els.bookTitleInput.value.trim();
    const base = rawTitle
      ? rawTitle.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)
      : `책텍스트_${new Date().toISOString().slice(0, 10)}`;
    return `${base}.${ext}`;
  };

  els.downloadTxtBtn.addEventListener('click', () => {
    const content = els.resultTextarea.value;
    if (!content.trim()) return;
    const note = els.readingNoteInput.value.trim();
    const full =
      note && state.viewMode === 'single' ? `${content.trim()}\n\n[독서 메모]\n${note}\n` : content;
    downloadTextFile(full, makeExportFilename('txt'), 'text/plain;charset=utf-8');
    showToast('.txt 파일로 저장했습니다.', 'success');
  });

  els.downloadDocBtn.addEventListener('click', () => {
    const bodyText = els.resultTextarea.value.trim();
    if (!bodyText) return;
    const html = buildWordDocHtml({
      title: els.bookTitleInput.value.trim(),
      pageRef: els.bookPageInput.value.trim(),
      readingNote: els.readingNoteInput.value.trim(),
      bodyText,
    });
    downloadTextFile(html, makeExportFilename('doc'), 'application/msword;charset=utf-8');
    showToast('Word · 한글 호환 문서(.doc)로 저장했습니다.', 'success');
  });

  els.printPdfBtn.addEventListener('click', openPrintablePdfNote);

  els.downloadMdBtn.addEventListener('click', () => {
    let content;
    const pageRef = els.bookPageInput.value.trim();
    const note = els.readingNoteInput.value.trim();
    if (state.viewMode === 'combined' && state.combinedOverrideText === null) {
      content = buildCombinedDocument(state.pages, {
        separator: els.separatorSelect.value,
        bookTitle: els.bookTitleInput.value,
        pageRef,
        readingNote: note,
        format: 'md',
      });
    } else {
      const page = getActivePage();
      const title = els.bookTitleInput.value.trim() || (state.viewMode === 'combined' ? '책 텍스트 추출 기록' : page?.name || '책 텍스트 추출');
      const heading = pageRef ? `# ${title} (${pageRef})` : `# ${title}`;
      const rawBody = els.resultTextarea.value.trim();
      const noteBlock = note ? `\n\n### 독서 메모\n\n${note}` : '';
      content = rawBody.startsWith('# ') ? `${rawBody}${noteBlock}\n` : `${heading}\n\n${rawBody}${noteBlock}\n`;
    }
    if (!content.trim()) return;
    downloadTextFile(content, makeExportFilename('md'), 'text/markdown;charset=utf-8');
    showToast('.md (Markdown) 파일로 저장했습니다.', 'success');
  });

  // Keyboard shortcuts, TTS cleanup & responsive resize
  window.addEventListener('beforeunload', stopSpeaking);

  window.addEventListener('resize', () => {
    applyTypography();
    editor.render();
  });

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && getActivePage() && !state.isProcessing) {
      e.preventDefault();
      handleExtractCurrent();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && document.activeElement === els.resultTextarea) {
      e.preventDefault();
      els.findReplaceBar.classList.remove('hidden');
      els.toggleFindBtn.classList.add('active-toggle');
      updateFindCount();
      els.findInput.focus();
      return;
    }
    if (e.key === 'Escape') {
      if (!els.settingsModal.classList.contains('hidden')) closeSettingsModal();
      if (!els.cameraModal.classList.contains('hidden')) closeCameraModal();
      if (!els.connectModal.classList.contains('hidden')) closeConnectModal();
      if (!els.libraryModal.classList.contains('hidden')) closeLibraryModal();
      if (!els.quoteCardModal.classList.contains('hidden')) closeQuoteCardModal();
    }
  });
}

function applyCleanupToRaw() {
  pushUndoSnapshot();
  if (state.viewMode === 'single') {
    const page = getActivePage();
    if (page && page.rawText.trim()) {
      page.text = cleanBookText(page.rawText, state.cleanupOptions);
      state.showRawText = false;
      renderResult();
    }
  } else {
    state.combinedOverrideText = null;
    for (const page of state.pages) {
      if (page.rawText.trim()) {
        page.text = cleanBookText(page.rawText, state.cleanupOptions);
      }
    }
    renderResult();
  }
}

/* ---------------- Bootstrap ---------------- */

function init() {
  const savedTheme = localStorage.getItem(STORAGE_KEYS.theme);
  if (savedTheme) {
    applyTheme(savedTheme);
  } else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    applyTheme('dark');
  } else {
    applyTheme('light');
  }

  applyTypography();
  els.ocrLangSelect.value = state.ocrLang;

  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  bindEvents();
  renderAll();

  // Restore last auto-saved text draft if user reloaded mid-work
  const draft = loadDraft();
  if (draft && state.pages.length === 0) {
    els.bookTitleInput.value = draft.title || '';
    els.bookPageInput.value = draft.pageRef || '';
    els.readingNoteInput.value = draft.note || '';
    els.resultTextarea.value = draft.text;
    updateStats(draft.text);
    showToast('이전 작업 텍스트를 자동 복구했습니다.');
  }
}

init();
