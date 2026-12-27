/**
 * Lazy client-side PDF to high-resolution page image converter powered by PDF.js.
 * Only downloads pdfjs-dist when the user actually uploads a .pdf file.
 */

const PDFJS_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
const MAX_PDF_PAGES = 30;

let pdfjsPromise = null;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDFJS_URL)
      .then((mod) => {
        if (mod.GlobalWorkerOptions) {
          mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        }
        return mod;
      })
      .catch((err) => {
        pdfjsPromise = null;
        throw new Error('PDF 변환 엔진을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
      });
  }
  return pdfjsPromise;
}

/**
 * Render each page of a PDF File into a crisp JPEG File ready for book OCR.
 */
export async function convertPdfFileToImages(pdfFile, onProgress) {
  if (onProgress) onProgress({ percent: 5, label: 'PDF 엔진 불러오는 중...' });
  const pdfjs = await loadPdfJs();

  const arrayBuffer = await pdfFile.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const totalPages = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const truncated = pdf.numPages > MAX_PDF_PAGES;
  const baseName = (pdfFile.name || '문서').replace(/\.pdf$/i, '');
  const imageFiles = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    if (onProgress) {
      const pct = Math.round(((pageNum - 1) / totalPages) * 95) + 5;
      onProgress({
        percent: pct,
        label: `PDF 페이지 변환 중 (${pageNum}/${totalPages})...`,
      });
    }

    const page = await pdf.getPage(pageNum);
    const unscaled = page.getViewport({ scale: 1 });
    // Target ~1800px on longest side for crisp Korean OCR without blowing mobile memory
    const targetScale = Math.min(2.4, Math.max(1.2, 1800 / Math.max(unscaled.width, unscaled.height)));
    const viewport = page.getViewport({ scale: targetScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.93));
    if (blob) {
      imageFiles.push(
        new File([blob], `${baseName}_p${pageNum}.jpg`, { type: 'image/jpeg' })
      );
    }
    page.cleanup();
  }

  await pdf.destroy();
  if (onProgress) onProgress({ percent: 100, label: 'PDF 변환 완료' });

  return { files: imageFiles, totalInPdf: pdf.numPages, truncated };
}
