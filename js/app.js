import {
  BookImageEditor,
  createDefaultCrop,
  generateSampleBookBlob,
  renderProcessedForOcr,
} from './image-editor.js';
import {
  deleteLibraryEntry,
  formatEntryDate,
  loadLibrary,
  saveLibraryEntry,
} from './library.js';
import {
  proofreadTextWithGemini,
  runFreeOcr,
  runGeminiOcr,
} from './ocr-engine.js';
import { generateQrSvg } from './qrcode.js';
import {
  buildCombinedDocument,
  cleanBookText,
  computeTextStats,
  downloadTextFile,
} from './text-cleaner.js';

const STORAGE_KEYS = {
  apiKey: 'bookscan_gemini_api_key',
  model: 'bookscan_gemini_model',
  engine: 'bookscan_ocr_engine',
  theme: 'bookscan_theme',
  fontSize: 'bookscan_font_size',
  serif: 'bookscan_serif_mode',
};

const state = {
  pages: [],
  activePageId: null,
  viewMode: 'single', // 'single' | 'combined'
  showRawText: false,
  engine: localStorage.getItem(STORAGE_KEYS.engine) === 'gemini' ? 'gemini' : 'paddle',
  ocrLang: 'kor',
  geminiApiKey: localStorage.getItem(STORAGE_KEYS.apiKey) || '',
  geminiModel: localStorage.getItem(STORAGE_KEYS.model) || 'gemini-2.5-flash',
  cleanupOptions: {
    mergeParagraphs: true,
    removePageNumbers: true,
    fixSpacing: true,
  },
  fontSize: Number(localStorage.getItem(STORAGE_KEYS.fontSize)) || 15,
  serifMode: localStorage.getItem(STORAGE_KEYS.serif) === 'true',
  unwarpPage: false,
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
  cropFullBtn: document.getElementById('cropFullBtn'),
  cropLeftBtn: document.getElementById('cropLeftBtn'),
  cropRightBtn: document.getElementById('cropRightBtn'),
  splitSpreadBtn: document.getElementById('splitSpreadBtn'),
  optUnwarpPage: document.getElementById('optUnwarpPage'),
  filterButtons: Array.from(document.querySelectorAll('[data-filter]')),
  brightnessSlider: document.getElementById('brightnessSlider'),
  brightnessValue: document.getElementById('brightnessValue'),
  applySettingsAllBtn: document.getElementById('applySettingsAllBtn'),

  tabSingleBtn: document.getElementById('tabSingleBtn'),
  tabCombinedBtn: document.getElementById('tabCombinedBtn'),
  extractedCountBadge: document.getElementById('extractedCountBadge'),
  ttsBtn: document.getElementById('ttsBtn'),
  toggleFindBtn: document.getElementById('toggleFindBtn'),
  aiProofreadBtn: document.getElementById('aiProofreadBtn'),

  findReplaceBar: document.getElementById('findReplaceBar'),
  findInput: document.getElementById('findInput'),
  replaceInput: document.getElementById('replaceInput'),
  findCountBadge: document.getElementById('findCountBadge'),
  replaceAllBtn: document.getElementById('replaceAllBtn'),
  closeFindBtn: document.getElementById('closeFindBtn'),

  optMergeParagraphs: document.getElementById('optMergeParagraphs'),
  optRemovePageNum: document.getElementById('optRemovePageNum'),
  optFixSpacing: document.getElementById('optFixSpacing'),
  undoTextBtn: document.getElementById('undoTextBtn'),
  recleanBtn: document.getElementById('recleanBtn'),
  toggleRawBtn: document.getElementById('toggleRawBtn'),
  fontFamilyBtn: document.getElementById('fontFamilyBtn'),
  fontDecBtn: document.getElementById('fontDecBtn'),
  fontIncBtn: document.getElementById('fontIncBtn'),

  bookTitleInput: document.getElementById('bookTitleInput'),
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
  copyTextBtn: document.getElementById('copyTextBtn'),
  downloadTxtBtn: document.getElementById('downloadTxtBtn'),
  downloadMdBtn: document.getElementById('downloadMdBtn'),

  libraryModal: document.getElementById('libraryModal'),
  libraryModalCount: document.getElementById('libraryModalCount'),
  closeLibraryBtn: document.getElementById('closeLibraryBtn'),
  doneLibraryBtn: document.getElementById('doneLibraryBtn'),
  librarySearchInput: document.getElementById('librarySearchInput'),
  libraryList: document.getElementById('libraryList'),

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
    els.resultTextarea.value = snap.text;
    updateStats(snap.text);
  }
  els.undoTextBtn.disabled = state.undoStack.length === 0;
  showToast('이전 텍스트로 되돌렸습니다.');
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
          it.text.toLowerCase().includes(q)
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
    card.innerHTML = `
      <div class="library-item-top">
        <span class="library-item-title">${escapeHtml(entry.title)}</span>
        <span class="library-item-date">${escapeHtml(formatEntryDate(entry.updatedAt || entry.createdAt))}</span>
      </div>
      <p class="library-item-preview">${escapeHtml(entry.text)}</p>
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
        if (state.viewMode === 'single' && getActivePage()) {
          pushUndoSnapshot();
          getActivePage().text = entry.text;
          state.showRawText = false;
          renderResult();
        } else {
          els.resultTextarea.value = entry.text;
          updateStats(entry.text);
        }
        closeLibraryModal();
        if (isMobileViewport()) setMobileTab('result');
        showToast(`"${entry.title}" 기록을 불러왔습니다.`, 'success');
      } else if (act === 'copy') {
        await copyToClipboard(entry.text);
        showToast('서재 기록을 클립보드에 복사했습니다.', 'success');
      } else if (act === 'md') {
        const md = `# ${entry.title}\n\n> 저장일: ${formatEntryDate(entry.updatedAt || entry.createdAt)}\n\n${entry.text}\n`;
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

function openLibraryModal() {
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
    const pageCount =
      state.viewMode === 'combined'
        ? Math.max(1, state.pages.filter((p) => p.text.trim()).length)
        : 1;
    const saved = saveLibraryEntry({ title, pageCount, text });
    updateLibraryBadge();
    showToast(`"${saved.title}"을(를) 내 서재에 보관했습니다.`, 'success');
  } catch (err) {
    showToast(err?.message || '서재에 저장하지 못했습니다.', 'error');
  }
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
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (files.length === 0) {
    showToast('이미지 파일(JPG, PNG, WebP 등)만 올릴 수 있습니다.', 'error');
    return;
  }

  let added = 0;
  let firstAddedId = null;
  for (const file of files) {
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
    showToast(`${added}장의 책 사진을 추가했습니다.`, 'success');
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
  const [removed] = state.pages.splice(idx, 1);

  const stillUsed = state.pages.some((p) => p.objectUrl === removed.objectUrl);
  if (!stillUsed && removed.objectUrl) {
    URL.revokeObjectURL(removed.objectUrl);
  }

  if (state.activePageId === pageId) {
    const next = state.pages[Math.min(idx, state.pages.length - 1)] || null;
    state.activePageId = next ? next.id : null;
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
    page.filter = active.filter;
    page.brightness = active.brightness || 0;
    page.crop = { ...active.crop };
  }
  showToast(`현재 화질·밝기·자르기 영역을 전체 ${state.pages.length}페이지에 적용했습니다.`, 'success');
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

async function handleExtractAll() {
  if (state.pages.length === 0 || state.isProcessing) return;

  if (state.engine === 'gemini' && !state.geminiApiKey.trim()) {
    showToast('AI 고정밀 모드를 사용하려면 Gemini API 키를 입력해 주세요.', 'error');
    openSettingsModal();
    return;
  }

  stopSpeaking();
  state.isProcessing = true;
  renderControlsDisabled();

  let successCount = 0;
  const total = state.pages.length;

  for (let i = 0; i < total; i++) {
    const page = state.pages[i];
    state.activePageId = page.id;
    renderEditor();
    const ok = await extractPage(page, { current: i + 1, total });
    if (ok) successCount++;
  }

  state.isProcessing = false;
  setProgress(false);
  if (total > 1 && successCount > 0) {
    state.viewMode = 'combined';
  }
  renderAll();

  if (successCount === total) {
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

  els.clearAllBtn.disabled = !hasPages || busy;
  els.extractAllBtn.disabled = !hasPages || busy;
  els.extractCurrentBtn.disabled = !page || busy;
  els.aiProofreadBtn.disabled = busy;

  els.rotateLeftBtn.disabled = !page || busy;
  els.rotateRightBtn.disabled = !page || busy;
  els.fineAngleSlider.disabled = !page || busy;
  els.resetAngleBtn.disabled = !page || busy;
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

    const engineTag = {
      paddle: 'PP-OCRv5',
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
      format: 'txt',
    });
  }
  const page = getActivePage();
  if (!page) return '';
  return state.showRawText ? page.rawText : page.text;
}

function updateStats(text) {
  const s = computeTextStats(text);
  els.textStats.textContent = `${s.charsWithSpaces.toLocaleString()}자 · 공백 제외 ${s.charsWithoutSpaces.toLocaleString()}자 · ${s.paragraphs}문단`;

  const hasText = text.trim().length > 0;
  els.saveToLibraryBtn.disabled = !hasText;
  els.copyQuoteBtn.disabled = !hasText;
  els.copyTextBtn.disabled = !hasText;
  els.downloadTxtBtn.disabled = !hasText;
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
    editor.invalidateBase();
  });

  els.rotateRightBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.rotation = (page.rotation + 90) % 360;
    editor.invalidateBase();
  });

  els.fineAngleSlider.addEventListener('input', () => {
    const page = getActivePage();
    if (!page) return;
    page.fineAngle = Number(els.fineAngleSlider.value);
    els.fineAngleValue.textContent = `${page.fineAngle}°`;
    editor.invalidateBase();
  });

  els.resetAngleBtn.addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    page.rotation = 0;
    page.fineAngle = 0;
    page.brightness = 0;
    els.fineAngleSlider.value = '0';
    els.fineAngleValue.textContent = '0°';
    els.brightnessSlider.value = '0';
    els.brightnessValue.textContent = '0';
    editor.invalidateBase();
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
  els.extractAllBtn.addEventListener('click', handleExtractAll);
  els.aiProofreadBtn.addEventListener('click', handleAiProofread);

  // Smart Result Tools (TTS, Find & Replace, Typography, Undo)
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
  };

  for (const checkbox of [els.optMergeParagraphs, els.optRemovePageNum, els.optFixSpacing]) {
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

  els.bookTitleInput.addEventListener('input', () => {
    if (state.viewMode === 'combined' && state.combinedOverrideText === null) {
      renderResult();
    }
  });

  els.resultTextarea.addEventListener('input', () => {
    const val = els.resultTextarea.value;
    if (state.viewMode === 'single' && !state.showRawText) {
      const page = getActivePage();
      if (page) page.text = val;
    } else if (state.viewMode === 'combined') {
      state.combinedOverrideText = val;
    }
    updateStats(val);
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
    const text = els.resultTextarea.value.trim();
    if (!text) return;
    const title = els.bookTitleInput.value.trim();
    const formatted = title ? `“${text}”\n— 『${title}』` : `“${text}”`;
    await copyToClipboard(formatted);
    showToast('출처 포함 인용구 형식으로 복사했습니다.', 'success');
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
    downloadTextFile(content, makeExportFilename('txt'), 'text/plain;charset=utf-8');
    showToast('.txt 파일로 저장했습니다.', 'success');
  });

  els.downloadMdBtn.addEventListener('click', () => {
    let content;
    if (state.viewMode === 'combined' && state.combinedOverrideText === null) {
      content = buildCombinedDocument(state.pages, {
        separator: els.separatorSelect.value,
        bookTitle: els.bookTitleInput.value,
        format: 'md',
      });
    } else {
      const page = getActivePage();
      const title = els.bookTitleInput.value.trim() || (state.viewMode === 'combined' ? '책 텍스트 추출 기록' : page?.name || '책 텍스트 추출');
      const rawBody = els.resultTextarea.value.trim();
      content = rawBody.startsWith('# ') ? `${rawBody}\n` : `# ${title}\n\n${rawBody}\n`;
    }
    if (!content.trim()) return;
    downloadTextFile(content, makeExportFilename('md'), 'text/markdown;charset=utf-8');
    showToast('.md (Markdown) 파일로 저장했습니다.', 'success');
  });

  // Keyboard shortcuts & responsive resize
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

  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  bindEvents();
  renderAll();
}

init();
