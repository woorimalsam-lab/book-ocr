/**
 * Rule-based Korean book text post-processor, paragraph merger, and exporter.
 */

const PAGE_NUMBER_PATTERNS = [
  /^\s*[-—–·•~]\s*\d{1,4}\s*[-—–·•~]\s*$/,
  /^\s*[\[\(]?\s*(?:p\.?|page|쪽)?\s*\d{1,4}\s*(?:\/\s*\d{1,4})?\s*[\]\)]?\s*$/i,
  /^\s*\d{1,4}\s*쪽\s*$/,
];

const HEADING_PATTERN =
  /^(?:제\s*\d+\s*(?:장|부|절|편)|chapter\s+\d+|part\s+\d+|\d+\.\s+\S|■|◆|●|▶)/i;

const DIALOGUE_START_PATTERN = /^[“"'‘「『《〈\-—–]/;

const SENTENCE_END_PATTERN = /[.!?…。”"’'」』》〉]\s*$/;

/**
 * Clean raw OCR text into readable Korean book paragraphs.
 */
export function cleanBookText(rawText, options = {}) {
  const {
    mergeParagraphs = true,
    removePageNumbers = true,
    fixSpacing = true,
    splitSentences = false,
  } = options;

  if (!rawText) return '';

  let lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\f/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''));

  // Remove isolated OCR noise lines & page numbers
  if (removePageNumbers) {
    lines = lines.filter((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      if (PAGE_NUMBER_PATTERNS.some((re) => re.test(trimmed))) {
        return false;
      }
      // Single stray punctuation/pipe artifacts at edges
      if ((idx === 0 || idx === lines.length - 1) && /^[|_~`·•\-=]{1,3}$/.test(trimmed)) {
        return false;
      }
      return true;
    });
  }

  if (fixSpacing) {
    lines = lines.map((line) => normalizeLineSpacing(line));
  }

  if (!mergeParagraphs) {
    return lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // Estimate typical body line length for paragraph break detection
  const nonEmptyLengths = lines
    .map((l) => l.trim().length)
    .filter((len) => len >= 10)
    .sort((a, b) => a - b);

  const typicalLineLength =
    nonEmptyLengths.length > 0
      ? nonEmptyLengths[Math.floor(nonEmptyLengths.length * 0.7)]
      : 28;

  const paragraphs = [];
  let buffer = '';

  const flushBuffer = () => {
    if (buffer.trim()) {
      paragraphs.push(buffer.trim());
    }
    buffer = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();

    // Explicit blank line = paragraph break
    if (!trimmed) {
      flushBuffer();
      continue;
    }

    // Standalone heading starts and ends its own block
    if (HEADING_PATTERN.test(trimmed) && trimmed.length <= 36) {
      flushBuffer();
      paragraphs.push(trimmed);
      continue;
    }

    // Dialogue line starts a new paragraph
    if (DIALOGUE_START_PATTERN.test(trimmed) && buffer.trim()) {
      flushBuffer();
    }

    if (!buffer) {
      buffer = trimmed;
    } else if (buffer.endsWith('-') && /^[a-zA-Z]/.test(trimmed)) {
      // Join hyphenated English words across line wrap
      buffer = buffer.slice(0, -1) + trimmed;
    } else {
      buffer = `${buffer} ${trimmed}`;
    }

    // If this line ends with sentence punctuation and is noticeably shorter than normal line width,
    // treat it as the end of a paragraph.
    const isShortLine = trimmed.length < Math.max(12, typicalLineLength * 0.78);
    const endsSentence = SENTENCE_END_PATTERN.test(trimmed);

    if (endsSentence && isShortLine) {
      flushBuffer();
    }
  }

  flushBuffer();

  let result = paragraphs
    .map((p) => (fixSpacing ? normalizeLineSpacing(p) : p))
    .join('\n\n')
    .trim();

  if (splitSentences && result) {
    result = result
      .split('\n\n')
      .map((para) =>
        para
          .replace(/([.!?…][”’"']?)\s+(?=[가-힣\u4E00-\u9FFFa-zA-Z0-9“‘"'])/g, '$1\n')
          .trim()
      )
      .join('\n\n');
  }

  return result;
}

/**
 * Fix common OCR spacing and punctuation artifacts inside a single line or paragraph.
 */
function normalizeLineSpacing(text) {
  let out = text.trim();
  if (!out) return '';

  // Collapse multiple spaces
  out = out.replace(/[ \t]{2,}/g, ' ');
  // Remove stray OCR noise characters isolated between Hangul words (e.g. |, ¦, ¬, ¢, ~)
  out = out.replace(/(?<=[가-힣])\s*[|¦¬¢¤§¨¯´¸]+\s*(?=[가-힣])/g, ' ');
  out = out.replace(/^[|¦¬¢¤§¨¯´¸]+\s+/g, '');
  // Remove stray single-character Latin/symbol hallucination jammed directly inside Hangul syllables
  // (e.g. "있l다" -> "있다", "하|고" -> "하고")
  out = out.replace(/(?<=[가-힣])[|¦](?=[가-힣])/g, '');
  // Normalize space before punctuation
  out = out.replace(/\s+([,.!?;:])/g, '$1');
  // Normalize inside quotes & brackets
  out = out.replace(/([(“‘\[「『])\s+/g, '$1');
  out = out.replace(/\s+([)”’\]」』])/g, '$1');
  // Ensure a space after comma/period/question/exclamation when followed by Hangul, Hanja, or Latin letter
  out = out.replace(/([,!?;:])([가-힣\u4E00-\u9FFFa-zA-Z“‘"'])/g, '$1 $2');
  out = out.replace(/(\.)([가-힣\u4E00-\u9FFFa-zA-Z“‘"'])/g, '$1 $2');
  // Restore ellipses without spaces
  out = out.replace(/\.\s+\.\s+\./g, '...');
  // Pair balanced straight double quotes into Korean typographic quotes (“...”)
  out = out.replace(/"([^"\n]{2,})"/g, '“$1”');

  return out;
}

/**
 * Merge extracted text across multiple pages using the selected separator format.
 */
export function buildCombinedDocument(
  pages,
  { separator = 'heading', bookTitle = '', pageRef = '', readingNote = '', format = 'txt' } = {}
) {
  const readyPages = pages.filter((p) => (p.text || '').trim().length > 0);
  if (readyPages.length === 0) return '';

  const chunks = readyPages.map((page, idx) => {
    const pageNum = pages.indexOf(page) + 1;
    const body = page.text.trim();
    if (separator === 'heading') {
      if (format === 'md') {
        return `## 페이지 ${pageNum}\n\n${body}`;
      }
      return `[페이지 ${pageNum}]\n${body}`;
    }
    if (separator === 'divider') {
      return idx === 0 ? body : `---\n\n${body}`;
    }
    return body;
  });

  const joined = chunks.join('\n\n');
  const cleanPageRef = (pageRef || '').trim();
  const cleanNote = (readingNote || '').trim();

  if (format === 'md') {
    const title = bookTitle.trim() || '책 텍스트 추출 기록';
    const dateStr = new Date().toISOString().slice(0, 10);
    const metaParts = [`추출 날짜: ${dateStr}`, `총 ${readyPages.length}페이지`];
    if (cleanPageRef) metaParts.push(`쪽: ${cleanPageRef}`);
    const noteSection = cleanNote ? `\n\n### 독서 메모\n\n${cleanNote}` : '';
    return `# ${title}\n\n> ${metaParts.join(' · ')}\n\n${joined}${noteSection}\n`;
  }

  const headerParts = [];
  if (bookTitle.trim()) {
    const titleLine = cleanPageRef ? `${bookTitle.trim()} (${cleanPageRef})` : bookTitle.trim();
    headerParts.push(`${titleLine}\n${'='.repeat(Math.min(40, titleLine.length * 2))}`);
  } else if (cleanPageRef) {
    headerParts.push(`[${cleanPageRef}]`);
  }
  const noteBlock = cleanNote ? `\n\n[독서 메모]\n${cleanNote}` : '';
  return headerParts.length > 0
    ? `${headerParts.join('\n')}\n\n${joined}${noteBlock}\n`
    : `${joined}${noteBlock}\n`;
}

/**
 * Compute character, non-space character, word, and paragraph statistics.
 */
export function computeTextStats(text) {
  const safe = text || '';
  const trimmed = safe.trim();
  const charsWithSpaces = safe.length;
  const charsWithoutSpaces = safe.replace(/\s/g, '').length;
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const paragraphs = trimmed ? trimmed.split(/\n\s*\n/).filter((p) => p.trim()).length : 0;
  return { charsWithSpaces, charsWithoutSpaces, words, paragraphs };
}

/**
 * Trigger browser file download for .txt, .md, or .json exports.
 * Prepends UTF-8 BOM only for text/markdown (Windows Notepad compatibility), never for JSON.
 */
export function downloadTextFile(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const isJson = mimeType.includes('json') || /\.json$/i.test(filename || '');
  const payload = isJson ? content : '\uFEFF' + content;
  const blob = new Blob([payload], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
