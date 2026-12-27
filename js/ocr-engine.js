/**
 * Dual OCR engine:
 * 1) Free browser OCR powered by Tesseract.js (no API key required)
 * 2) High-accuracy Gemini Vision API OCR + AI proofreading
 */

const TESSERACT_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
  'https://unpkg.com/tesseract.js@5/dist/tesseract.min.js',
];

// High-accuracy LSTM traineddata (significantly better on Korean Hangul than default fast model)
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
    'loading language traineddata': '언어 모델 다운로드 중 (최초 1회)',
    'initializing api': '인식 준비 중',
    'recognizing text': '글자 인식 중',
  };
  return map[status] || status || '처리 중';
}

/**
 * Run free in-browser OCR using Tesseract.js with high-accuracy Korean LSTM model.
 */
export async function runTesseractOcr(imageDataUrl, options = {}, onProgress) {
  // Backwards-compatible signature: options can be string lang or object
  const lang = typeof options === 'string' ? options : options.lang || 'kor';
  const isCropped = typeof options === 'object' ? Boolean(options.isCropped) : false;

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
      // Load high-accuracy 4.0.0_best model first
      cachedWorker = await Tesseract.createWorker(lang, 1, {
        langPath: TESSDATA_BEST_URL,
        logger,
      });
    } catch {
      // Fallback to default CDN model if best mirror is unreachable
      cachedWorker = await Tesseract.createWorker(lang, 1, { logger });
    }
    cachedWorkerKey = workerKey;
  }

  // Configure page segmentation mode:
  // PSM 6 (single uniform block) works best when user cropped a text block;
  // PSM 3 (fully automatic) works best for full book pages with headers/margins.
  await cachedWorker.setParameters({
    tessedit_pageseg_mode: isCropped ? '6' : '3',
    preserve_interword_spaces: '0',
    user_defined_dpi: '300',
  });

  const result = await cachedWorker.recognize(imageDataUrl);
  if (onProgress) onProgress({ percent: 100, label: '인식 완료' });

  return {
    text: (result?.data?.text || '').trim(),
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

  // Strip accidental code fences if returned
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
