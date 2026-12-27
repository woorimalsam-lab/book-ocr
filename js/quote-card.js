/**
 * Editorial Book Quote Card PNG generator.
 * Renders extracted book quotes onto a share-ready 1080px-wide high-DPI archival paper card.
 */

function wrapParagraph(ctx, text, maxWidth) {
  const lines = [];
  let current = '';
  for (const ch of [...text]) {
    const test = current + ch;
    if (ctx.measureText(test).width > maxWidth && current.length > 0) {
      // Avoid leaving a leading punctuation mark at the start of the next line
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
 * Render a warm archival-paper (or dark-ink) Book Quote Card PNG Blob.
 */
export async function generateQuoteCardBlob({
  text,
  title = '',
  pageRef = '',
  note = '',
  theme = 'light',
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('카드로 만들 텍스트가 비어 있습니다.');
  }

  // Ensure web fonts have loaded if available
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed with fallback fonts
    }
  }

  const width = 1080;
  const padX = 112;
  const maxTextW = width - padX * 2;
  const isDark = theme === 'dark';

  const palette = isDark
    ? {
        bgTop: '#1f1d1a',
        bgBottom: '#161412',
        border: 'rgba(224, 118, 80, 0.35)',
        innerBorder: 'rgba(243, 239, 233, 0.12)',
        accent: '#e07650',
        ink: '#f3efe9',
        muted: '#b3aba0',
        noteBg: 'rgba(255, 255, 255, 0.05)',
      }
    : {
        bgTop: '#fbf8f2',
        bgBottom: '#f2eadc',
        border: 'rgba(194, 89, 52, 0.34)',
        innerBorder: 'rgba(31, 28, 25, 0.1)',
        accent: '#c25934',
        ink: '#211e1b',
        muted: '#6c645a',
        noteBg: 'rgba(194, 89, 52, 0.08)',
      };

  // Measure wrapped lines using an offscreen measurement context
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');

  // Trim overly long multi-page documents gracefully for a visual card
  const cardText =
    cleanText.length > 620 ? `${cleanText.slice(0, 616).trimEnd()}…` : cleanText;

  const fontSize = cardText.length > 340 ? 32 : cardText.length > 180 ? 36 : 42;
  const lineHeight = Math.round(fontSize * 1.78);
  const paraGap = Math.round(fontSize * 0.72);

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
    mCtx.font = '400 26px "Noto Sans KR", "Malgun Gothic", sans-serif';
    noteLines = wrapParagraph(mCtx, cleanNote.slice(0, 180), maxTextW - 56);
    noteBoxH = 44 + noteLines.length * 40 + 24;
  }

  const topChromeH = 200;
  const footerH = 190 + (noteBoxH > 0 ? noteBoxH + 36 : 0);
  const height = Math.max(1080, Math.min(2200, topChromeH + bodyHeight + footerH));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Archival paper gradient background
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, palette.bgTop);
  bgGrad.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Editorial double-frame border
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(42, 42, width - 84, height - 84);

  ctx.strokeStyle = palette.innerBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(56, 56, width - 112, height - 112);

  // Decorative opening quotation mark
  ctx.fillStyle = palette.accent;
  ctx.font = '700 112px Georgia, "Noto Serif KR", serif';
  ctx.fillText('“', padX - 10, 178);

  // Center the text block vertically in the available canvas space
  const contentTotalH = bodyHeight + (noteBoxH > 0 ? noteBoxH + 40 : 0);
  const availH = height - 210 - 150;
  let cursorY = 210 + Math.max(0, Math.round((availH - contentTotalH) / 2)) + fontSize;

  // Body paragraphs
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

  // Optional personal reading note box
  if (noteLines.length > 0) {
    const boxY = cursorY + 18;
    ctx.fillStyle = palette.noteBg;
    ctx.fillRect(padX, boxY, maxTextW, noteBoxH);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(padX, boxY, 6, noteBoxH);

    ctx.fillStyle = palette.muted;
    ctx.font = '600 22px "Noto Sans KR", "Malgun Gothic", sans-serif';
    ctx.fillText('독서 메모', padX + 28, boxY + 38);

    ctx.fillStyle = palette.ink;
    ctx.font = '400 26px "Noto Sans KR", "Malgun Gothic", sans-serif';
    let ny = boxY + 78;
    for (const nl of noteLines) {
      ctx.fillText(nl, padX + 28, ny);
      ny += 40;
    }
  }

  // Footer citation rule & metadata
  const footerY = height - 116;
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 38);
  ctx.lineTo(padX + 76, footerY - 38);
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
