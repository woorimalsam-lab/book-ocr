/**
 * Multi-tier OCR engine:
 * 1) Primary Free Engine: PaddleOCR (ONNX Runtime Web)
 *    - 'kor+eng' (default): PP-OCRv5 Korean model (11,172 Hangul + A-Z/a-z + 0-9) with spaceRecovery
 *    - 'kor+hanja': Dual-model fusion (PP-OCRv5 Korean + PP-OCRv6 Small full 15,565 Traditional Hanja)
 *      with automatic horizontal token/parenthesis/stem+particle segmentation
 *    - 'kor': Pure Korean mode
 *    - 'eng' / 'jpn' / 'multi': Dedicated language presets
 * 2) Automatic Fallback Free Engine: Tesseract.js (4.0.0_best LSTM + bbox spacing repair)
 * 3) Optional Cloud Engine: Gemini Vision API + AI proofreading
 */

const PADDLE_CDN_URL = 'https://cdn.jsdelivr.net/npm/ppu-paddle-ocr@6.12.0/web/index.js';

const TESSERACT_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
  'https://unpkg.com/tesseract.js@5/dist/tesseract.min.js',
];
const TESSDATA_BEST_URL = 'https://tessdata.projectnaptha.com/4.0.0_best';

const HANGUL_RE = /[가-힣]/;
const HANJA_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/;
const OPENING_PUNCT_RE = /[“"‘'(\[「『《〈]$/;
const CLOSING_PUNCT_RE = /^[”"’'),.!?;:\]」』》〉…]/;

let paddleModulePromise = null;
let cachedPaddleService = null;
let cachedPaddleKey = null;
let cachedHanjaService = null;

let tesseractScriptPromise = null;
let cachedWorker = null;
let cachedWorkerKey = null;

/* ---------------- PaddleOCR (PP-OCRv5 / PP-OCRv6 Browser Deep-Learning OCR) ---------------- */

function loadPaddleModule() {
  if (!paddleModulePromise) {
    paddleModulePromise = import(PADDLE_CDN_URL).catch((err) => {
      paddleModulePromise = null;
      throw err;
    });
  }
  return paddleModulePromise;
}

function getPaddleModelForLang(mod, lang) {
  if (lang === 'eng') return mod.V5_EN_MOBILE_MODEL;
  if (lang === 'jpn') return mod.V3_JAPANESE_MOBILE_MODEL;
  if (lang === 'multi') return mod.V6_SMALL_MODEL;
  // 'kor', 'kor+eng', 'kor+hanja' primary detector + recognizer
  return mod.V5_KOREAN_MOBILE_MODEL;
}

function median(values) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Reconstruct book lines and paragraph breaks from PaddleOCR line-grouped results.
 */
export function reconstructTextFromPaddleLines(lines, fallbackText = '') {
  if (!Array.isArray(lines) || lines.length === 0) {
    return (fallbackText || '').trim();
  }

  const parsedLines = [];
  for (const lineItems of lines) {
    if (!Array.isArray(lineItems) || lineItems.length === 0) continue;
    const sorted = [...lineItems].sort((a, b) => (a.box?.x ?? 0) - (b.box?.x ?? 0));
    const text = sorted
      .map((item) => (item.text || '').trim())
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!text) continue;

    let minY = Infinity;
    let maxY = -Infinity;
    for (const item of sorted) {
      if (item.box) {
        const y0 = item.box.y ?? 0;
        const y1 = y0 + (item.box.height ?? 0);
        if (y0 < minY) minY = y0;
        if (y1 > maxY) maxY = y1;
      }
    }
    parsedLines.push({
      text,
      y0: Number.isFinite(minY) ? minY : 0,
      y1: Number.isFinite(maxY) ? maxY : 0,
      height: Number.isFinite(minY) && Number.isFinite(maxY) ? Math.max(8, maxY - minY) : 24,
    });
  }

  if (parsedLines.length === 0) {
    return (fallbackText || '').trim();
  }

  parsedLines.sort((a, b) => a.y0 - b.y0);

  const lineHeights = parsedLines.map((l) => l.height);
  const typicalH = median(lineHeights) || 24;

  const gaps = [];
  for (let i = 1; i < parsedLines.length; i++) {
    const gap = parsedLines[i].y0 - parsedLines[i - 1].y1;
    if (gap > 0 && gap < typicalH * 3) gaps.push(gap);
  }
  const typicalGap = median(gaps) || typicalH * 0.55;

  const out = [];
  for (let i = 0; i < parsedLines.length; i++) {
    if (i > 0) {
      const gap = parsedLines[i].y0 - parsedLines[i - 1].y1;
      if (gap > Math.max(typicalH * 0.9, typicalGap * 1.5)) {
        out.push('');
      }
    }
    out.push(parsedLines[i].text);
  }

  return out.join('\n').trim();
}

/**
 * Segment a line bounding box horizontally into visual character cells & word/parenthesis chunks
 * using vertical ink projection on the source canvas.
 * Enables mixing Korean (PP-OCRv5) and Hanja (PP-OCRv6) inside the same book line.
 */
export function segmentLineBoxIntoChunks(canvas, box) {
  if (!canvas || !box || box.width < 12 || box.height < 8) return [];

  const bx = Math.max(0, Math.floor(box.x));
  const by = Math.max(0, Math.floor(box.y));
  const bw = Math.min(canvas.width - bx, Math.ceil(box.width));
  const bh = Math.min(canvas.height - by, Math.ceil(box.height));
  if (bw < 12 || bh < 8) return [];

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgData = ctx.getImageData(bx, by, bw, bh).data;

  // Estimate background luminance from top/bottom border rows of the box
  const lum = new Uint8Array(bw * bh);
  let sumLum = 0;
  let maxLum = 0;
  for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
    const l = Math.round(0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2]);
    lum[p] = l;
    sumLum += l;
    if (l > maxLum) maxLum = l;
  }
  const avgLum = sumLum / (bw * bh);
  const paperLum = Math.max(avgLum, maxLum * 0.92);
  const inkThresh = Math.min(paperLum - 22, paperLum * 0.82);

  // Column ink counts & vertical span per column
  const colCount = new Uint16Array(bw);
  const colMinY = new Uint16Array(bw);
  const colMaxY = new Uint16Array(bw);
  colMinY.fill(bh);

  for (let x = 0; x < bw; x++) {
    let cnt = 0;
    for (let y = 0; y < bh; y++) {
      if (lum[y * bw + x] < inkThresh) {
        cnt++;
        if (y < colMinY[x]) colMinY[x] = y;
        if (y > colMaxY[x]) colMaxY[x] = y;
      }
    }
    colCount[x] = cnt;
  }

  // Extract raw horizontal ink runs
  const rawRuns = [];
  let inRun = false;
  let startX = 0;
  for (let x = 0; x < bw; x++) {
    if (colCount[x] > 0 && !inRun) {
      inRun = true;
      startX = x;
    } else if (colCount[x] === 0 && inRun) {
      rawRuns.push({ x0: startX, x1: x - 1 });
      inRun = false;
    }
  }
  if (inRun) rawRuns.push({ x0: startX, x1: bw - 1 });
  if (rawRuns.length === 0) return [];

  // Measure vertical span of each run (used to spot thin tall parentheses '(' and ')')
  const enrichRun = (r) => {
    let minY = bh;
    let maxY = 0;
    for (let x = r.x0; x <= r.x1; x++) {
      if (colCount[x] > 0) {
        if (colMinY[x] < minY) minY = colMinY[x];
        if (colMaxY[x] > maxY) maxY = colMaxY[x];
      }
    }
    const w = r.x1 - r.x0 + 1;
    const h = Math.max(1, maxY - minY + 1);
    // Parentheses / brackets are narrow and tall
    const isBracketLike = w <= bh * 0.36 && h >= bh * 0.52;
    return { x0: r.x0, x1: r.x1, w, h, isBracketLike };
  };

  // Merge split left/right radicals belonging to the same square Hanja/Hangul glyph
  const cells = [];
  for (const raw of rawRuns) {
    const run = enrichRun(raw);
    if (cells.length === 0) {
      cells.push(run);
      continue;
    }
    const prev = cells[cells.length - 1];
    const gap = run.x0 - prev.x1 - 1;
    const combinedW = run.x1 - prev.x0 + 1;
    // Merge only if neither is a bracket, gap is very small, and merged glyph still fits ~1 character width
    if (
      !prev.isBracketLike &&
      !run.isBracketLike &&
      gap <= Math.max(2, bh * 0.14) &&
      combinedW <= bh * 1.04
    ) {
      prev.x1 = run.x1;
      prev.w = combinedW;
      prev.h = Math.max(prev.h, run.h);
    } else {
      cells.push(run);
    }
  }

  // Group character cells into word/parenthesis chunks
  const chunks = [];
  let curCells = [];
  let curSpaceBefore = false;

  const padY = Math.max(3, Math.round(bh * 0.18));
  const paddedY0 = Math.max(0, by - padY);
  const paddedY1 = Math.min(canvas.height, by + bh + padY);
  const paddedH = Math.max(bh, paddedY1 - paddedY0);

  const makeBox = (cellList, prevCellRight = null, nextCellLeft = null) => {
    const first = cellList[0];
    const last = cellList[cellList.length - 1];
    const maxPadX = Math.max(3, Math.round(bh * 0.22));
    // Pad horizontally into available whitespace without bleeding into adjacent characters
    const availLeft = prevCellRight === null ? maxPadX : Math.max(1, Math.floor((first.x0 - prevCellRight) / 2));
    const availRight = nextCellLeft === null ? maxPadX : Math.max(1, Math.floor((nextCellLeft - last.x1) / 2));
    const leftPad = Math.min(maxPadX, availLeft);
    const rightPad = Math.min(maxPadX, availRight);

    const x0 = Math.max(0, bx + first.x0 - leftPad);
    const x1 = Math.min(canvas.width, bx + last.x1 + 1 + rightPad);
    return {
      x: x0,
      y: paddedY0,
      width: Math.max(4, x1 - x0),
      height: paddedH,
    };
  };

  const flushChunk = (prevCellRight, nextCellLeft) => {
    if (curCells.length === 0) return;
    const chunkCells = curCells;
    chunks.push({
      cells: chunkCells,
      box: makeBox(chunkCells, prevCellRight, nextCellLeft),
      spaceBefore: curSpaceBefore,
      isBracket: chunkCells.length === 1 && chunkCells[0].isBracketLike,
      makeSubBox: (startIdx, endIdx) => {
        const sub = chunkCells.slice(startIdx, endIdx);
        const pRight = startIdx > 0 ? chunkCells[startIdx - 1].x1 : prevCellRight;
        const nLeft = endIdx < chunkCells.length ? chunkCells[endIdx].x0 : nextCellLeft;
        return makeBox(sub, pRight, nLeft);
      },
    });
    curCells = [];
  };

  let chunkPrevRight = null;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const nextLeft = i + 1 < cells.length ? cells[i + 1].x0 : null;
    if (c.isBracketLike) {
      flushChunk(chunkPrevRight, c.x0);
      const gap = i > 0 ? c.x0 - cells[i - 1].x1 - 1 : 0;
      curSpaceBefore = i > 0 && gap >= bh * 0.24;
      chunkPrevRight = i > 0 ? cells[i - 1].x1 : null;
      curCells = [c];
      flushChunk(chunkPrevRight, nextLeft);
      chunkPrevRight = c.x1;
      continue;
    }

    if (curCells.length === 0) {
      const gap = i > 0 ? c.x0 - cells[i - 1].x1 - 1 : 0;
      const prevWasBracket = i > 0 && cells[i - 1].isBracketLike;
      curSpaceBefore = i > 0 && !prevWasBracket && gap >= bh * 0.24;
      chunkPrevRight = i > 0 ? cells[i - 1].x1 : null;
      curCells.push(c);
    } else {
      const prev = curCells[curCells.length - 1];
      const gap = c.x0 - prev.x1 - 1;
      if (gap >= bh * 0.24) {
        flushChunk(chunkPrevRight, c.x0);
        curSpaceBefore = true;
        chunkPrevRight = prev.x1;
        curCells = [c];
      } else {
        curCells.push(c);
      }
    }
  }
  flushChunk(chunkPrevRight, null);

  return chunks;
}

async function getOrCreateHanjaService(mod, onProgress) {
  if (cachedHanjaService) return cachedHanjaService;
  if (onProgress) {
    onProgress({ percent: 42, label: '한자 전용 AI 인식 모델(15,565자) 다운로드 중 (최초 1회)...' });
  }
  const service = new mod.PaddleOcrService({
    model: mod.V6_SMALL_MODEL,
    recognition: {
      maxCropSourceSideLength: 2400,
      mainThreadYieldMs: 12,
    },
  });
  await service.initialize();
  cachedHanjaService = service;
  return service;
}

/**
 * Dual-model Korean + Hanja fusion pass:
 * Keeps high-confidence Hangul/English boxes untouched, and resolves low-confidence
 * mixed Hanja+Hangul lines by dual-scoring word/parenthesis/stem+particle segments
 * with both PP-OCRv5 Korean and PP-OCRv6 Small (15,565 Traditional Hanja).
 */
async function fuseKoreanAndHanjaLines(canvas, lines, korService, mod, onProgress) {
  const flatItems = [];
  for (const lineItems of lines || []) {
    for (const item of lineItems || []) {
      if (item && item.box && item.box.width >= 12 && item.box.height >= 8) {
        flatItems.push(item);
      }
    }
  }

  if (flatItems.length === 0) return lines;

  // NOTE: V5_KOREAN_MOBILE_MODEL skips unknown Hanja silently (emitting CTC blanks with
  // high confidence on surrounding Hangul, e.g. "군자()는" at 0.95 confidence).
  // Therefore in kor+hanja mode we inspect every line's visual chunks to catch skipped Hanja too.
  const hanjaService = await getOrCreateHanjaService(mod, onProgress);

  if (onProgress) {
    onProgress({ percent: 72, label: '한글·한자 혼용 구간 정밀 분석 중...' });
  }

  const segmentedMap = new Map();
  const allChunkBoxes = [];
  const chunkMeta = [];

  for (const item of flatItems) {
    const chunks = segmentLineBoxIntoChunks(canvas, item.box);
    if (chunks.length === 0) continue;
    segmentedMap.set(item, chunks);
    for (const ch of chunks) {
      chunkMeta.push({ item, chunk: ch, index: allChunkBoxes.length });
      allChunkBoxes.push(ch.box);
    }
  }

  if (allChunkBoxes.length === 0) return lines;

  const [korChunkRes, hanjaChunkRes] = await Promise.all([
    korService.recognizeBoxes(canvas, allChunkBoxes),
    hanjaService.recognizeBoxes(canvas, allChunkBoxes),
  ]);

  const mixedSplitJobs = [];
  for (const meta of chunkMeta) {
    const kRes = korChunkRes[meta.index] || { text: '', confidence: 0 };
    const hRes = hanjaChunkRes[meta.index] || { text: '', confidence: 0 };
    const kText = (kRes.text || '').trim();
    const hText = (hRes.text || '').trim();
    const kConf = kRes.confidence || 0;
    const hConf = hRes.confidence || 0;
    const nCells = meta.chunk.cells.length;

    let chosenText = kText;
    let chosenConf = kConf;

    const kStripped = kText.replace(/[\s()\[\]「」『』,.!?;:·\-]/g, '');
    const hHasHanja = HANJA_RE.test(hText);
    const kHasLatinWord = /[a-zA-Z]{2,}/.test(kText);

    if (meta.chunk.isBracket) {
      const bracketCand = /^[()\[\]「」『』《》〈〉]$/.test(hText)
        ? hText
        : /^[()\[\]「」『』《》〈〉]$/.test(kText)
          ? kText
          : kConf >= hConf
            ? kText
            : hText;
      chosenText = bracketCand;
      chosenConf = Math.max(kConf, hConf);
    } else if (!kStripped && hHasHanja && hConf >= 0.62) {
      // Korean model emitted blank because the chunk is pure Hanja (e.g. "君子", "和而不同", "大韓民國")
      chosenText = hText;
      chosenConf = hConf;
    } else if (
      hHasHanja &&
      !kHasLatinWord &&
      hConf >= 0.84 &&
      (kConf < 0.86 || kStripped.length < nCells) &&
      hConf > kConf + 0.05
    ) {
      // Hanja model is strongly confident while Korean model dropped glyphs or struggled
      chosenText = hText;
      chosenConf = hConf;
    }

    meta.chunk.resolvedText = chosenText;
    meta.chunk.resolvedConf = chosenConf;

    // Detect touching Hanja+Hangul inside one word (e.g. "溫故知新의", "溫故知新과", "大韓民國은"):
    // Korean model skips the Hanja prefix, so kStripped.length < nCells even if kConf is high!
    const skippedGlyphs = !kHasLatinWord && kStripped.length > 0 && kStripped.length < nCells;
    const uncertainMixed = !kHasLatinWord && Math.max(kConf, hConf) < 0.90;

    if (!meta.chunk.isBracket && nCells >= 2 && (skippedGlyphs || uncertainMixed)) {
      const splitSet = new Set();
      if (skippedGlyphs && nCells - kStripped.length >= 1 && nCells - kStripped.length < nCells) {
        splitSet.add(nCells - kStripped.length);
      }
      splitSet.add(nCells - 1);
      if (nCells >= 3) splitSet.add(nCells - 2);
      if (nCells >= 4) splitSet.add(1);
      mixedSplitJobs.push({
        chunk: meta.chunk,
        splitPoints: Array.from(splitSet),
        baseConf: chosenConf,
        skippedGlyphs,
      });
    }
  }

  // Second pass: resolve touching Hanja+Hangul words (e.g. 溫故知新 + 의 / 溫故知新 + 과)
  if (mixedSplitJobs.length > 0) {
    const splitBoxes = [];
    const jobEntries = [];
    for (const job of mixedSplitJobs) {
      const n = job.chunk.cells.length;
      const candidates = [];
      for (const sp of job.splitPoints) {
        if (sp <= 0 || sp >= n) continue;
        const leftIdx = splitBoxes.length;
        splitBoxes.push(job.chunk.makeSubBox(0, sp));
        const rightIdx = splitBoxes.length;
        splitBoxes.push(job.chunk.makeSubBox(sp, n));
        candidates.push({ leftIdx, rightIdx });
      }
      if (candidates.length > 0) jobEntries.push({ job, candidates });
    }

    if (splitBoxes.length > 0) {
      const [korSplitRes, hanjaSplitRes] = await Promise.all([
        korService.recognizeBoxes(canvas, splitBoxes),
        hanjaService.recognizeBoxes(canvas, splitBoxes),
      ]);

      for (const { job, candidates } of jobEntries) {
        let bestText = job.chunk.resolvedText;
        let bestScore = job.skippedGlyphs ? 0.55 : job.baseConf;

        for (const { leftIdx, rightIdx } of candidates) {
          const lk = korSplitRes[leftIdx] || { text: '', confidence: 0 };
          const lh = hanjaSplitRes[leftIdx] || { text: '', confidence: 0 };
          const rk = korSplitRes[rightIdx] || { text: '', confidence: 0 };
          const rh = hanjaSplitRes[rightIdx] || { text: '', confidence: 0 };

          // Candidate 1: Hanja stem + Korean particle (溫故知新의, 溫故知新과, 韓國은)
          if (HANJA_RE.test(lh.text || '') && HANGUL_RE.test(rk.text || '')) {
            const score = lh.confidence * 0.55 + rk.confidence * 0.45;
            if (score > bestScore + 0.03 && lh.confidence >= 0.72 && rk.confidence >= 0.72) {
              bestScore = score;
              bestText = `${lh.text.trim()}${rk.text.trim()}`;
            }
          }

          // Candidate 2: Korean prefix + Hanja suffix
          if (HANGUL_RE.test(lk.text || '') && HANJA_RE.test(rh.text || '')) {
            const score = lk.confidence * 0.45 + rh.confidence * 0.55;
            if (score > bestScore + 0.03 && lk.confidence >= 0.72 && rh.confidence >= 0.72) {
              bestScore = score;
              bestText = `${lk.text.trim()}${rh.text.trim()}`;
            }
          }
        }

        job.chunk.resolvedText = bestText;
        job.chunk.resolvedConf = bestScore;
      }
    }
  }

  // Reassemble each line ONLY if Hanja was actually detected inside it;
  // pure Korean/English lines keep the untouched high-accuracy full-line PP-OCRv5 result!
  for (const [item, chunks] of segmentedMap.entries()) {
    let merged = '';
    let confSum = 0;
    let confCount = 0;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      const t = (ch.resolvedText || '').trim();
      if (!t) continue;
      if (!merged) {
        merged = t;
      } else {
        const needsSpace =
          ch.spaceBefore &&
          !OPENING_PUNCT_RE.test(merged) &&
          !CLOSING_PUNCT_RE.test(t);
        merged += needsSpace ? ` ${t}` : t;
      }
      confSum += ch.resolvedConf || 0;
      confCount++;
    }
    if (merged && confCount > 0 && HANJA_RE.test(merged)) {
      const newAvg = confSum / confCount;
      item.text = merged;
      item.confidence = Math.max(item.confidence || 0, newAvg);
    }
  }

  return lines;
}

/**
 * Run high-accuracy free in-browser deep-learning OCR using PaddleOCR.
 * Automatically falls back to Tesseract.js if the device cannot initialize ONNX Runtime Web.
 */
export async function runFreeOcr(processed, options = {}, onProgress) {
  const lang = options.lang || 'kor+eng';
  const unwarp = Boolean(options.unwarp);

  try {
    return await runPaddleOcr(processed.canvas, { lang, unwarp }, onProgress);
  } catch (paddleErr) {
    console.warn('[BookScan] PaddleOCR 초기화 실패, Tesseract 백업 엔진으로 전환합니다:', paddleErr);
    if (onProgress) {
      onProgress({ percent: 15, label: '백업 무료 OCR 엔진으로 전환 중...' });
    }
    const fallbackUrl =
      processed.dataUrl || processed.canvas.toDataURL('image/png');
    const tessLang =
      lang === 'kor+hanja'
        ? 'kor+chi_tra+eng'
        : lang === 'multi'
          ? 'kor+eng'
          : lang;
    return await runTesseractOcr(fallbackUrl, { lang: tessLang }, onProgress);
  }
}

export async function runPaddleOcr(canvas, options = {}, onProgress) {
  const lang = typeof options === 'string' ? options : options.lang || 'kor+eng';
  const unwarp = typeof options === 'object' ? Boolean(options.unwarp) : false;

  if (onProgress) onProgress({ percent: 8, label: '딥러닝 OCR 엔진(PP-OCRv5) 불러오는 중...' });

  const mod = await loadPaddleModule();
  // 'kor', 'kor+eng', 'kor+hanja' all share the same primary V5_KOREAN_MOBILE_MODEL service
  const baseLangKey = lang.startsWith('kor') ? 'kor_base' : lang;
  const serviceKey = `${baseLangKey}|${unwarp ? 'unwarp' : 'flat'}`;

  if (!cachedPaddleService || cachedPaddleKey !== serviceKey) {
    if (cachedPaddleService) {
      try {
        await cachedPaddleService.destroy();
      } catch {
        // Ignore cleanup failure
      }
      cachedPaddleService = null;
    }

    if (onProgress) {
      onProgress({
        percent: 24,
        label: unwarp
          ? '한국어 AI + 굴곡 보정 모델 다운로드 중 (최초 1회)...'
          : '한국어 AI 인식 모델 다운로드 중 (최초 1회)...',
      });
    }

    const model = getPaddleModelForLang(mod, lang);
    const service = new mod.PaddleOcrService({
      model,
      detection: {
        maxSideLength: 'auto',
      },
      recognition: {
        maxCropSourceSideLength: 2400,
        mainThreadYieldMs: 12,
      },
      ...(unwarp ? { unwarping: { enabled: true } } : {}),
    });
    await service.initialize();
    cachedPaddleService = service;
    cachedPaddleKey = serviceKey;
  }

  if (onProgress) {
    onProgress({
      percent: 56,
      label: unwarp
        ? '책 페이지 굴곡 펴기 및 글자 인식 중...'
        : lang === 'kor+hanja'
          ? '책 사진에서 한글·한자 영역 분석 중...'
          : '책 사진에서 글자 영역 분석·인식 중...',
    });
  }

  const recognizeOpts = {
    ...(unwarp ? { unwarp: true } : {}),
    // Keep spaceRecovery off for Korean models (enabling it splits Latin/Hangul letters like "Dig ita l")
    ...(lang === 'eng' ? { spaceRecovery: true } : {}),
    ...(lang === 'kor+hanja' ? { strategy: 'per-box' } : {}),
  };

  const result = await cachedPaddleService.recognize(canvas, recognizeOpts);

  let lines = result?.lines || [];
  if (lang === 'kor+hanja' && lines.length > 0) {
    lines = await fuseKoreanAndHanjaLines(canvas, lines, cachedPaddleService, mod, onProgress);
  }

  if (onProgress) onProgress({ percent: 96, label: '문단 정리 중...' });

  const text = reconstructTextFromPaddleLines(lines, result?.text || '');

  // Compute average confidence across finalized line items
  let confSum = 0;
  let confCnt = 0;
  for (const lineItems of lines) {
    for (const item of lineItems || []) {
      if (typeof item?.confidence === 'number') {
        confSum += item.confidence;
        confCnt++;
      }
    }
  }
  const rawConf = confCnt > 0 ? confSum / confCnt : (typeof result?.confidence === 'number' ? result.confidence : 0);
  const confidence = rawConf <= 1 ? Math.round(rawConf * 100) : Math.round(rawConf);

  // Extract normalized bounding boxes for visual canvas overlay
  const pad = 28;
  const innerW = Math.max(1, (canvas?.width || 1) - pad * 2);
  const innerH = Math.max(1, (canvas?.height || 1) - pad * 2);
  const boxes = [];
  for (const lineItems of lines) {
    for (const item of lineItems || []) {
      if (!item?.box) continue;
      const itemConf = typeof item.confidence === 'number'
        ? (item.confidence <= 1 ? Math.round(item.confidence * 100) : Math.round(item.confidence))
        : confidence;
      boxes.push({
        x: Math.max(0, Math.min(1, ((item.box.x ?? 0) - pad) / innerW)),
        y: Math.max(0, Math.min(1, ((item.box.y ?? 0) - pad) / innerH)),
        w: Math.max(0, Math.min(1, (item.box.width ?? 0) / innerW)),
        h: Math.max(0, Math.min(1, (item.box.height ?? 0) / innerH)),
        text: item.text || '',
        confidence: itemConf,
      });
    }
  }

  if (onProgress) onProgress({ percent: 100, label: '인식 완료' });

  return {
    text,
    confidence: Math.max(0, Math.min(100, confidence)),
    engine: lang === 'kor+hanja' ? 'paddle-hanja' : 'paddle',
    boxes,
  };
}

/* ---------------- Tesseract.js Fallback Engine ---------------- */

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
    throw new Error('무료 OCR 엔진을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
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
          if (t.length === 1 && !HANGUL_RE.test(t) && !HANJA_RE.test(t) && !/[a-zA-Z0-9]/.test(t) && (w.confidence || 0) < 35) {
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
  allLines.sort((a, b) => a.bbox.y0 - b.bbox.y0);

  const charWidths = [];
  const lineHeights = [];
  for (const line of allLines) {
    lineHeights.push(Math.max(8, line.bbox.y1 - line.bbox.y0));
    for (const w of line.words) {
      const text = w.text.trim();
      const chars = [...text];
      if (chars.length > 0 && w.bbox) {
        const ww = w.bbox.x1 - w.bbox.x0;
        if (ww > 4 && (!isKorean || HANGUL_RE.test(text) || HANJA_RE.test(text))) {
          charWidths.push(ww / chars.length);
        }
      }
    }
  }

  const pageLineH = median(lineHeights) || 28;
  const pageCharW = median(charWidths) || pageLineH * 0.9;

  const verticalGaps = [];
  for (let i = 1; i < allLines.length; i++) {
    const gapY = allLines[i].bbox.y0 - allLines[i - 1].bbox.y1;
    if (gapY > 0 && gapY < pageLineH * 3) verticalGaps.push(gapY);
  }
  const typicalLineGap = median(verticalGaps) || pageLineH * 0.6;

  const outputLines = [];
  for (let li = 0; li < allLines.length; li++) {
    const line = allLines[li];
    if (li > 0) {
      const gapY = line.bbox.y0 - allLines[li - 1].bbox.y1;
      if (gapY > Math.max(pageLineH * 0.95, typicalLineGap * 1.48)) {
        outputLines.push('');
      }
    }

    const words = [...line.words].sort((a, b) => (a.bbox?.x0 || 0) - (b.bbox?.x0 || 0));
    const localCharWidths = [];
    for (const w of words) {
      const t = w.text.trim();
      const chars = [...t];
      if (chars.length > 0 && w.bbox && (HANGUL_RE.test(t) || HANJA_RE.test(t))) {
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
      const gapPx = cur.bbox && prev.bbox ? cur.bbox.x0 - prev.bbox.x1 : charW * 0.4;
      const gapRatio = gapPx / Math.max(8, charW);
      const prevEndsCjk = HANGUL_RE.test(prevText.slice(-1)) || HANJA_RE.test(prevText.slice(-1));
      const curStartsCjk = HANGUL_RE.test(token[0]) || HANJA_RE.test(token[0]);

      let joinWithSpace = true;
      if (OPENING_PUNCT_RE.test(prevText) || CLOSING_PUNCT_RE.test(token)) {
        joinWithSpace = false;
      } else if (isKorean && prevEndsCjk && curStartsCjk) {
        joinWithSpace = gapRatio >= 0.31;
      } else if (isKorean && (prevEndsCjk || curStartsCjk)) {
        joinWithSpace = gapRatio >= 0.30;
      } else {
        joinWithSpace = gapRatio >= 0.16;
      }
      lineText += joinWithSpace ? ` ${token}` : token;
    }

    if (lineText.trim()) outputLines.push(lineText.trim());
  }

  return outputLines.join('\n').trim();
}

export async function runTesseractOcr(imageDataUrl, options = {}, onProgress) {
  const lang = typeof options === 'string' ? options : options.lang || 'kor+eng';

  if (onProgress) onProgress({ percent: 5, label: '백업 무료 OCR 엔진 준비 중...' });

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

  await cachedWorker.setParameters({
    tessedit_pageseg_mode: '6',
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
  });

  const result = await cachedWorker.recognize(imageDataUrl, {}, { text: true, blocks: true });
  if (onProgress) onProgress({ percent: 100, label: '인식 완료' });

  const reconstructed = reconstructTextFromBlocks(result?.data?.blocks, lang);
  const rawText = (reconstructed || result?.data?.text || '').trim();

  return {
    text: rawText,
    confidence: Math.round(result?.data?.confidence || 0),
    engine: 'tesseract',
    boxes: [],
  };
}

/* ---------------- Gemini Vision API & Proofreading ---------------- */

function parseDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('이미지 데이터 형식이 올바르지 않습니다.');
  }
  return { mimeType: match[1], base64Data: match[2] };
}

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

export async function runGeminiOcr(imageDataUrl, options, onProgress) {
  const { apiKey, model = 'gemini-2.5-flash', removePageNumbers = true, mergeParagraphs = true } = options;

  if (!apiKey || !apiKey.trim()) {
    throw new Error('Gemini API 키가 입력되지 않았습니다. 상단 설정에서 API 키를 입력하거나 무료 AI OCR 모드를 사용해 주세요.');
  }

  if (onProgress) onProgress({ percent: 25, label: 'Gemini 고정밀 인식 요청 중...' });

  const { mimeType, base64Data } = parseDataUrl(imageDataUrl);
  const promptLines = [
    '당신은 책 페이지 전문 OCR 엔진입니다. 제공된 책 사진에서 본문 글자(한글, 영어, 한자, 숫자, 기호 모두 포함)를 빠짐없이 정확하게 추출해 주세요.',
    '규칙:',
    '1. 사진에 적힌 원문 내용을 임의로 요약·생략·번역하지 말고 한글·영어·한자 원형 그대로 옮겨 적으세요.',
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

export async function proofreadTextWithGemini(text, { apiKey, model = 'gemini-2.5-flash' }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('AI 오타 교정을 사용하려면 상단 설정에서 Gemini API 키를 입력해 주세요.');
  }
  if (!text || !text.trim()) {
    throw new Error('교정할 텍스트가 비어 있습니다.');
  }

  const prompt = [
    '아래 텍스트는 책 사진을 OCR로 추출한 결과입니다.',
    '원래 저자의 문장과 의미(한글·영어·한자 표기 포함)를 절대 바꾸거나 요약·번역하지 말고, 다음 작업만 수행해 주세요:',
    '1. 명백한 OCR 오인식 오타(예: 잘못 인식된 한글 자모, 한자 오인식, 깨진 띄어쓰기)를 자연스럽게 교정하세요.',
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
