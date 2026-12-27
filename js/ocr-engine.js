/**
 * Dual OCR engine:
 * 1) Free browser OCR powered by Tesseract.js (no API key required)
 *    - Uses high-accuracy 4.0.0_best Korean LSTM model
 *    - Always uses PSM 6 (uniform book text block) to avoid PSM 3 dropping lines on uncropped phone photos
 *    - Reconstructs Korean word spacing & paragraphs from actual glyph bounding-box pixel gaps
 * 2) High-accuracy Gemini Vision API OCR + AI proofreading
 */

const TESSERACT_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
  'https://unpkg.com/tesseract.js@5/dist/tesseract.min.js',
];

const TESSDATA_BEST_URL = 'https://tessdata.projectnaptha.com/4.0.0_best';

let tesseractScriptPromise = null;
let cachedWorker = null;
let cachedWorkerKey = null;

function loadTesseractScript() {
  if (window.Tesseract) {
    return Promise.resolve(window.Tesseract);
  }
  if (tesseractScriptPromise) {
    return tesseractScriptPromise;
  }

  tesseractScriptPromise = (async () => {
    for (const url of TESSERACT_CDN_URLS) {
      try {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = url;
          script.async = true;
          script.onload = resolve;
          script.onerror = reject;
          document.head.appendChild(script);
        });
        if (window.Tesseract) {
          return window.Tesseract;
        }
      } catch {
        // Try next CDN mirror
      }
    }
    tesseractScriptPromise = null;
    throw new Error('무료 OCR 엔진(Tesseract.js)을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
  })();

  return tesseractScriptPromise;
}

function translateTesseractStatus(status) {
  const map = {
    'loading tesseract core': 'OCR 코어 불러오는 중',
    'initializing tesseract': 'OCR 엔진 초기화 중',
    'loading language traineddata': '고정밀 언어 모델 다운로드 중 (최초 1회)',
    'initializing api': '인식 준비 중',
    'recognizing text': '글자 인식 중',
  };
  return map[status] || status || '처리 중';
}

const HANGUL_RE = /[가-힣]/;
const OPENING_PUNCT_RE = /[“"‘'(\[「『《〈]$/;
const CLOSING_PUNCT_RE = /^[”"’'),.!?;:\]」』》〉…]/;

function median(values) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Reconstruct clean Korean book lines & paragraphs from Tesseract word bounding boxes.
 * Fixes Tesseract's notorious syllable-splitting ("책 을 읽 다 가" -> "책을 읽다가")
 * using actual pixel distances between adjacent glyph boxes instead of guessing.
 */
export function reconstructTextFromBlocks(blocks, lang = 'kor') {
  if (!Array.isArray(blocks) || blocks.length === 0) return null;

  const isKorean = lang.includes('kor');
  const allLines = [];

  for (const block of blocks) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        const words = (line.words || []).filter((w) => {
          const t = (w.text || '').trim();
          if (!t) return false;
          // Drop isolated very-low-confidence non-word border/dust artifacts
          if (t.length === 1 && !HANGUL_RE.test(t) && !/[a-zA-Z0-9]/.test(t) && (w.confidence || 0) < 35) {
            return false;
          }
          return true;
        });
        if (words.length > 0 && line.bbox) {
          allLines.push({ words, bbox: line.bbox });
        }
      }
    }
  }

  if (allLines.length === 0) return null;

  // Sort lines strictly top-to-bottom (guards against minor vertical jitter)
  allLines.sort((a, b) => a.bbox.y0 - b.bbox.y0);

  // Estimate typical single-character width across Hangul tokens on the page
  const charWidths = [];
  const lineHeights = [];
  for (const line of allLines) {
    lineHeights.push(Math.max(8, line.bbox.y1 - line.bbox.y0));
    for (const w of line.words) {
      const text = w.text.trim();
      const chars = [...text];
      if (chars.length > 0 && w.bbox) {
        const ww = w.bbox.x1 - w.bbox.x0;
        if (ww > 4 && (!isKorean || HANGUL_RE.test(text))) {
          charWidths.push(ww / chars.length);
        }
      }
    }
  }

  const pageLineH = median(lineHeights) || 28;
  const pageCharW = median(charWidths) || pageLineH * 0.9;

  // Estimate typical vertical gap between consecutive body lines for paragraph detection
  const verticalGaps = [];
  for (let i = 1; i < allLines.length; i++) {
    const gapY = allLines[i].bbox.y0 - allLines[i - 1].bbox.y1;
    if (gapY > 0 && gapY < pageLineH * 3) {
      verticalGaps.push(gapY);
    }
  }
  const typicalLineGap = median(verticalGaps) || pageLineH * 0.6;

  const outputLines = [];

  for (let li = 0; li < allLines.length; li++) {
    const line = allLines[li];

    // Insert a blank line when vertical spacing indicates a true paragraph break
    if (li > 0) {
      const gapY = line.bbox.y0 - allLines[li - 1].bbox.y1;
      if (gapY > Math.max(pageLineH * 0.95, typicalLineGap * 1.48)) {
        outputLines.push('');
      }
    }

    const words = [...line.words].sort((a, b) => (a.bbox?.x0 || 0) - (b.bbox?.x0 || 0));

    // Local line char width fallback
    const localCharWidths = [];
    for (const w of words) {
      const t = w.text.trim();
      const chars = [...t];
      if (chars.length > 0 && w.bbox && HANGUL_RE.test(t)) {
        const cw = (w.bbox.x1 - w.bbox.x0) / chars.length;
        if (cw > 4) localCharWidths.push(cw);
      }
    }
    const charW = median(localCharWidths) || pageCharW;

    let lineText = '';
    for (let wi = 0; wi < words.length; wi++) {
      const cur = words[wi];
      const token = cur.text.trim();
      if (!token) continue;

      if (wi === 0 || !lineText) {
        lineText = token;
        continue;
      }

      const prev = words[wi - 1];
      const prevText = prev.text.trim();
      const gapPx =
        cur.bbox && prev.bbox ? cur.bbox.x0 - prev.bbox.x1 : charW * 0.4;
      const gapRatio = gapPx / Math.max(8, charW);

      const prevEndsHangul = HANGUL_RE.test(prevText.slice(-1));
      const curStartsHangul = HANGUL_RE.test(token[0]);

      let joinWithSpace = true;

      if (OPENING_PUNCT_RE.test(prevText) || CLOSING_PUNCT_RE.test(token)) {
        joinWithSpace = false;
      } else if (isKorean && prevEndsHangul && curStartsHangul) {
        // Real Korean word space (spacebar + sidebearings) is >= ~34% of a Hangul glyph width;
        // Intra-word gaps next to narrow-ink glyphs (이, 기, 리, 지, 사) can reach ~28%.
        joinWithSpace = gapRatio >= 0.31;
      } else if (isKorean && (prevEndsHangul || curStartsHangul)) {
        // Hangul + number/punctuation/short Latin (e.g. "제 1 장" -> "제1장")
        joinWithSpace = gapRatio >= 0.30;
      } else {
        joinWithSpace = gapRatio >= 0.16;
      }

      lineText += joinWithSpace ? ` ${token}` : token;
    }

    if (lineText.trim()) {
      outputLines.push(lineText.trim());
    }
  }

  return outputLines.join('\n').trim();
}

/**
 * Run free in-browser OCR using Tesseract.js with high-accuracy Korean LSTM model.
 */
export async function runTesseractOcr(imageDataUrl, options = {}, onProgress) {
  const lang = typeof options === 'string' ? options : options.lang || 'kor';

  if (onProgress) onProgress({ percent: 5, label: '고정밀 무료 OCR 엔진 준비 중...' });

  const Tesseract = await loadTesseractScript();
  const workerKey = `${lang}|best`;

  if (!cachedWorker || cachedWorkerKey !== workerKey) {
    if (cachedWorker) {
      try {
        await cachedWorker.terminate();
      } catch {
        // Ignore termination failure
      }
      cachedWorker = null;
    }

    const logger = (m) => {
      if (!onProgress) return;
      const pct = typeof m.progress === 'number' ? Math.round(m.progress * 100) : 0;
      onProgress({
        percent: Math.max(5, Math.min(98, pct)),
        label: `${translateTesseractStatus(m.status)} (${pct}%)`,
      });
    };

    try {
      cachedWorker = await Tesseract.createWorker(lang, 1, {
        langPath: TESSDATA_BEST_URL,
        logger,
      });
    } catch {
      cachedWorker = await Tesseract.createWorker(lang, 1, { logger });
    }
    cachedWorkerKey = workerKey;
  }

  // Always use PSM 6 (single uniform text block) for book pages:
  // PSM 3 (auto) frequently mis-segments phone photos with desk margins/shadows and drops paragraphs.
  await cachedWorker.setParameters({
    tessedit_pageseg_mode: '6',
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
  });

  // Request `blocks: true` so we receive word-level bounding boxes for geometric Korean spacing repair
  const result = await cachedWorker.recognize(imageDataUrl, {}, { text: true, blocks: true });
  if (onProgress) onProgress({ percent: 100, label: '인식 완료' });

  const reconstructed = reconstructTextFromBlocks(result?.data?.blocks, lang);
  const rawText = (reconstructed || result?.data?.text || '').trim();

  return {
    text: rawText,
    confidence: Math.round(result?.data?.confidence || 0),
    engine: 'tesseract',
  };
}

/**
 * Extract base64 payload and mime type from a data URL.
 */
function parseDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('이미지 데이터 형식이 올바르지 않습니다.');
  }
  return { mimeType: match[1], base64Data: match[2] };
}

/**
 * Parse friendly error message from Gemini REST response.
 */
async function extractGeminiError(response) {
  try {
    const json = await response.json();
    const rawMsg = json?.error?.message || '';
    if (response.status === 400 && rawMsg.toLowerCase().includes('api key')) {
      return 'Gemini API 키가 올바르지 않습니다. 설정에서 키를 다시 확인해 주세요.';
    }
    if (response.status === 403) {
      return 'API 키 권한이 없거나 제한되어 있습니다. Google AI Studio 설정을 확인해 주세요.';
    }
    if (response.status === 429) {
      return '요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.';
    }
    return rawMsg || `Gemini API 오류 (HTTP ${response.status})`;
  } catch {
    return `Gemini API 오류 (HTTP ${response.status})`;
  }
}

/**
 * Run high-accuracy OCR using Gemini Vision API.
 */
export async function runGeminiOcr(imageDataUrl, options, onProgress) {
  const { apiKey, model = 'gemini-2.5-flash', removePageNumbers = true, mergeParagraphs = true } = options;

  if (!apiKey || !apiKey.trim()) {
    throw new Error('Gemini API 키가 입력되지 않았습니다. 상단 설정에서 API 키를 입력하거나 무료 OCR 모드를 사용해 주세요.');
  }

  if (onProgress) onProgress({ percent: 25, label: 'AI 고정밀 인식 요청 중...' });

  const { mimeType, base64Data } = parseDataUrl(imageDataUrl);
  const promptLines = [
    '당신은 책 페이지 전문 OCR 엔진입니다. 제공된 책 사진에서 본문 글자를 빠짐없이 정확하게 추출해 주세요.',
    '규칙:',
    '1. 사진에 적힌 원문 내용을 임의로 요약·생략·각색하지 말고 있는 그대로 옮겨 적으세요.',
    '2. 읽기 순서(가로쓰기/세로쓰기/다단 편집 포함)를 정확히 따르세요.',
    mergeParagraphs
      ? '3. 책의 줄바꿈은 자연스러운 문단으로 이어 붙이고, 문단이 바뀔 때만 빈 줄을 넣어 주세요.'
      : '3. 원문의 줄바꿈을 최대한 유지해 주세요.',
    removePageNumbers
      ? '4. 페이지 상·하단의 머리말(러닝 헤더)과 쪽 번호는 본문에서 제외하세요.'
      : '4. 페이지 번호와 머리말도 포함해 주세요.',
    '5. 명백한 인쇄 번짐이나 그림자로 인한 오타만 문맥에 맞게 최소한으로 보정하세요.',
    '6. 설명, 인사말, 마크다운 코드블록(```) 없이 추출된 본문 텍스트만 바로 출력하세요.',
  ];

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: promptLines.join('\n') },
            {
              inline_data: {
                mime_type: mimeType,
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(await extractGeminiError(response));
  }

  if (onProgress) onProgress({ percent: 85, label: 'AI 응답 정리 중...' });

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  let text = parts
    .map((part) => part.text || '')
    .join('')
    .trim();

  text = text.replace(/^```(?:text|markdown|md)?\s*/i, '').replace(/\s*```$/, '').trim();

  if (onProgress) onProgress({ percent: 100, label: 'AI 인식 완료' });

  return {
    text,
    confidence: 99,
    engine: 'gemini',
  };
}

/**
 * Use Gemini API to proofread OCR typos and restore clean paragraphs from extracted text.
 */
export async function proofreadTextWithGemini(text, { apiKey, model = 'gemini-2.5-flash' }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('AI 오타 교정을 사용하려면 상단 설정에서 Gemini API 키를 입력해 주세요.');
  }
  if (!text || !text.trim()) {
    throw new Error('교정할 텍스트가 비어 있습니다.');
  }

  const prompt = [
    '아래 텍스트는 책 사진을 OCR로 추출한 결과입니다.',
    '원래 저자의 문장과 의미를 절대 바꾸거나 요약하지 말고, 다음 작업만 수행해 주세요:',
    '1. 명백한 OCR 오인식 오타(예: 잘못 인식된 한글 자모, 불필요한 기호, 깨진 띄어쓰기)를 자연스럽게 교정하세요.',
    '2. 문장 중간에 어색하게 끊긴 줄바꿈을 자연스러운 문단으로 이어 붙이세요.',
    '3. 불필요한 쪽 번호나 깨진 잡음 문자를 제거하세요.',
    '4. 설명이나 코드블록 없이 교정된 본문만 출력하세요.',
    '',
    '--- 원문 ---',
    text,
  ].join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(await extractGeminiError(response));
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  let cleaned = parts
    .map((p) => p.text || '')
    .join('')
    .trim();
  cleaned = cleaned.replace(/^```(?:text|markdown|md)?\s*/i, '').replace(/\s*```$/, '').trim();

  return cleaned;
}
