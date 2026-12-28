/**
 * Editorial Book Quote Card PNG generator with 4 themes and aspect ratio presets.
 * Renders extracted book quotes onto a share-ready 1080px-wide high-DPI card.
 */

const CARD_PALETTES = {
  paper: {
    bgTop: '#fbf8f2',
    bgBottom: '#f0e7d8',
    border: 'rgba(194, 89, 52, 0.34)',
    innerBorder: 'rgba(31, 28, 25, 0.1)',
    accent: '#c25934',
    ink: '#211e1b',
    muted: '#6c645a',
    noteBg: 'rgba(194, 89, 52, 0.08)',
  },
  dark: {
    bgTop: '#211e1b',
    bgBottom: '#151311',
    border: 'rgba(224, 118, 80, 0.38)',
    innerBorder: 'rgba(243, 239, 233, 0.12)',
    accent: '#e07650',
    ink: '#f3efe9',
    muted: '#b3aba0',
    noteBg: 'rgba(255, 255, 255, 0.06)',
  },
  forest: {
    bgTop: '#f1f5f1',
    bgBottom: '#e1ebe2',
    border: 'rgba(45, 92, 68, 0.36)',
    innerBorder: 'rgba(27, 46, 36, 0.1)',
    accent: '#2d5c44',
    ink: '#1b2b22',
    muted: '#52685b',
    noteBg: 'rgba(45, 92, 68, 0.08)',
  },
  minimal: {
    bgTop: '#ffffff',
    bgBottom: '#f7f7f6',
    border: 'rgba(30, 30, 30, 0.16)',
    innerBorder: 'rgba(30, 30, 30, 0.06)',
    accent: '#1f1c19',
    ink: '#181818',
    muted: '#6d6d6d',
    noteBg: 'rgba(0, 0, 0, 0.04)',
  },
};

function wrapParagraph(ctx, text, maxWidth) {
  const lines = [];
  let current = '';
  for (const ch of [...text]) {
    const test = current + ch;
    if (ctx.measureText(test).width > maxWidth && current.length > 0) {
      if (/^[,.!?;:”’)\]」』]/.test(ch)) {
        lines.push(test.trimEnd());
        current = '';
      } else {
        lines.push(current.trimEnd());
        current = ch === ' ' ? '' : ch;
      }
    } else {
      current = test;
    }
  }
  if (current.trim()) {
    lines.push(current.trimEnd());
  }
  return lines;
}

/**
 * Render a Book Quote Card PNG Blob with configurable theme and aspect ratio.
 * @param {object} opts
 * @param {'paper'|'dark'|'forest'|'minimal'} [opts.theme='paper']
 * @param {'auto'|'square'|'portrait'} [opts.ratio='auto']
 */
export async function generateQuoteCardBlob({
  text,
  title = '',
  pageRef = '',
  note = '',
  theme = 'paper',
  ratio = 'auto',
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('카드로 만들 텍스트가 비어 있습니다.');
  }

  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Fallback fonts
    }
  }

  const width = 1080;
  const padX = 112;
  const maxTextW = width - padX * 2;
  const palette = CARD_PALETTES[theme] || CARD_PALETTES.paper;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');

  const maxChars = ratio === 'square' ? 320 : ratio === 'portrait' ? 480 : 640;
  const cardText =
    cleanText.length > maxChars ? `${cleanText.slice(0, maxChars - 4).trimEnd()}…` : cleanText;

  const fontSize =
    cardText.length > 360 ? 31 : cardText.length > 200 ? 35 : cardText.length > 100 ? 40 : 45;
  const lineHeight = Math.round(fontSize * 1.78);
  const paraGap = Math.round(fontSize * 0.7);

  mCtx.font = `500 ${fontSize}px "Noto Serif KR", Georgia, "Malgun Gothic", serif`;

  const rawParagraphs = cardText.split(/\n\s*\n/).filter((p) => p.trim());
  const wrappedBlocks = rawParagraphs.map((p) => {
    const subLines = [];
    for (const rawLine of p.split('\n')) {
      subLines.push(...wrapParagraph(mCtx, rawLine.trim(), maxTextW));
    }
    return subLines;
  });

  let bodyHeight = 0;
  wrappedBlocks.forEach((lines, idx) => {
    bodyHeight += lines.length * lineHeight;
    if (idx < wrappedBlocks.length - 1) bodyHeight += paraGap;
  });

  const cleanNote = String(note || '').trim();
  let noteLines = [];
  let noteBoxH = 0;
  if (cleanNote) {
    mCtx.font = '400 25px "Noto Sans KR", "Malgun Gothic", sans-serif';
    noteLines = wrapParagraph(mCtx, cleanNote.slice(0, 160), maxTextW - 56);
    noteBoxH = 42 + noteLines.length * 38 + 22;
  }

  const topChromeH = 196;
  const footerH = 186 + (noteBoxH > 0 ? noteBoxH + 36 : 0);
  const naturalHeight = Math.max(1080, Math.min(2200, topChromeH + bodyHeight + footerH));

  let height = naturalHeight;
  if (ratio === 'square') height = Math.max(1080, naturalHeight > 1180 ? naturalHeight : 1080);
  else if (ratio === 'portrait') height = Math.max(1350, naturalHeight);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, palette.bgTop);
  bgGrad.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Double hairline border
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(42, 42, width - 84, height - 84);

  ctx.strokeStyle = palette.innerBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(56, 56, width - 112, height - 112);

  // Opening quotation mark
  ctx.fillStyle = palette.accent;
  ctx.font = '700 112px Georgia, "Noto Serif KR", serif';
  ctx.fillText('“', padX - 10, 174);

  const contentTotalH = bodyHeight + (noteBoxH > 0 ? noteBoxH + 36 : 0);
  const availH = height - 204 - 148;
  let cursorY = 204 + Math.max(0, Math.round((availH - contentTotalH) / 2)) + fontSize;

  ctx.fillStyle = palette.ink;
  ctx.font = `500 ${fontSize}px "Noto Serif KR", Georgia, "Malgun Gothic", serif`;
  wrappedBlocks.forEach((lines, bIdx) => {
    for (const line of lines) {
      ctx.fillText(line, padX, cursorY);
      cursorY += lineHeight;
    }
    if (bIdx < wrappedBlocks.length - 1) {
      cursorY += paraGap;
    }
  });

  if (noteLines.length > 0) {
    const boxY = cursorY + 14;
    ctx.fillStyle = palette.noteBg;
    ctx.fillRect(padX, boxY, maxTextW, noteBoxH);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(padX, boxY, 6, noteBoxH);

    ctx.fillStyle = palette.muted;
    ctx.font = '600 21px "Noto Sans KR", "Malgun Gothic", sans-serif';
    ctx.fillText('독서 메모', padX + 26, boxY + 36);

    ctx.fillStyle = palette.ink;
    ctx.font = '400 25px "Noto Sans KR", "Malgun Gothic", sans-serif';
    let ny = boxY + 74;
    for (const nl of noteLines) {
      ctx.fillText(nl, padX + 26, ny);
      ny += 38;
    }
  }

  const footerY = height - 112;
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 36);
  ctx.lineTo(padX + 76, footerY - 36);
  ctx.stroke();

  const cleanTitle = String(title || '').trim();
  const cleanPage = String(pageRef || '').trim();
  let citeText = cleanTitle ? `『${cleanTitle}』` : '책갈피 독서 발췌';
  if (cleanPage) citeText += ` · ${cleanPage}`;

  ctx.fillStyle = palette.ink;
  ctx.font = '700 27px "Noto Serif KR", Georgia, serif';
  ctx.fillText(citeText, padX, footerY + 4);

  const dateStr = new Date().toISOString().slice(0, 10);
  ctx.fillStyle = palette.muted;
  ctx.font = '500 21px "Noto Sans KR", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`책갈피 OCR · ${dateStr}`, width - padX, footerY + 4);
  ctx.textAlign = 'start';

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('인용 카드 이미지를 생성하지 못했습니다.'));
      },
      'image/png'
    );
  });
}
