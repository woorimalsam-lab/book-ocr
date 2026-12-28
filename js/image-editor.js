/**
 * Interactive book page image editor, preprocessor, and sample page generator.
 */

const HANDLE_SIZE_MOUSE = 10;
const HANDLE_SIZE_TOUCH = 15;
const MIN_CROP_SIZE = 0.05;

function isCoarsePointer() {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
}

export function createDefaultCrop() {
  return { x: 0, y: 0, w: 1, h: 1 };
}

/**
 * Compute rotated canvas dimensions for an image rotated by totalDegrees.
 */
function getRotatedDimensions(width, height, totalDegrees) {
  const rad = (totalDegrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    width: Math.max(1, Math.round(width * cos + height * sin)),
    height: Math.max(1, Math.round(width * sin + height * cos)),
  };
}

/**
 * Draw image onto a canvas with rotation and fine deskew angle.
 */
function drawRotatedImage(ctx, img, targetW, targetH, totalDegrees) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.translate(targetW / 2, targetH / 2);
  ctx.rotate((totalDegrees * Math.PI) / 180);

  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  const rotDims = getRotatedDimensions(naturalW, naturalH, totalDegrees);
  const scale = Math.min(targetW / rotDims.width, targetH / rotDims.height);

  ctx.drawImage(
    img,
    (-naturalW * scale) / 2,
    (-naturalH * scale) / 2,
    naturalW * scale,
    naturalH * scale
  );
  ctx.restore();
}

/**
 * Compute a local mean background illumination map using an integral image (summed-area table)
 * in O(W*H) time. Eliminates book spine shadows, uneven indoor lighting, and paper yellowing.
 */
function computeLocalBackground(gray, width, height, radius) {
  const stride = width + 1;
  const sat = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const gRow = y * width;
    const prevSatRow = y * stride;
    const curSatRow = (y + 1) * stride;
    for (let x = 0; x < width; x++) {
      rowSum += gray[gRow + x];
      sat[curSatRow + x + 1] = sat[prevSatRow + x + 1] + rowSum;
    }
  }

  const bg = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    const rowOut = y * width;

    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = sat[r1 + x1 + 1] - sat[r0 + x1 + 1] - sat[r1 + x0] + sat[r0 + x0];
      bg[rowOut + x] = sum / area;
    }
  }
  return bg;
}

/**
 * Gentle 3x3 unsharp mask on a single-channel luminance buffer to crisp up handheld phone shots.
 */
function sharpenGray(src, width, height, amount = 0.42) {
  const out = new Uint8Array(src.length);
  out.set(src);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const center = src[idx];
      const blur =
        (src[idx - width - 1] +
          src[idx - width] * 2 +
          src[idx - width + 1] +
          src[idx - 1] * 2 +
          center * 4 +
          src[idx + 1] * 2 +
          src[idx + width - 1] +
          src[idx + width] * 2 +
          src[idx + width + 1]) /
        16;
      const v = Math.round(center + (center - blur) * amount);
      out[idx] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

/**
 * Apply book-page image enhancement filter to ImageData in-place.
 * - 'original': optional brightness offset only
 * - 'enhance': local shadow-removal illumination normalization + gentle Hangul-safe sharpening
 * - 'high-contrast': adaptive Sauvola-style soft binarization (immune to spine shadows)
 */
export function applyBookFilter(imageData, filterMode, brightnessOffset = 0) {
  const hasBrightness = Boolean(brightnessOffset && brightnessOffset !== 0);
  if ((!filterMode || filterMode === 'original') && !hasBrightness) return imageData;

  const { data, width, height } = imageData;
  const shift = (brightnessOffset || 0) * 2.2;

  if (!filterMode || filterMode === 'original') {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.max(0, Math.min(255, Math.round(data[i] + shift)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(data[i + 1] + shift)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(data[i + 2] + shift)));
    }
    return imageData;
  }

  const pixelCount = width * height;
  const gray = new Uint8Array(pixelCount);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] + shift);
    gray[p] = lum < 0 ? 0 : lum > 255 ? 255 : lum;
  }

  // Local illumination window (~3.2% of shorter edge, clamped 16..48px)
  const radius = Math.max(16, Math.min(48, Math.round(Math.min(width, height) * 0.032)));
  const bg = computeLocalBackground(gray, width, height, radius);

  const normalized = new Uint8Array(pixelCount);

  if (filterMode === 'enhance') {
    // Divide by local paper brightness to flatten shadows while preserving smooth Hangul edges
    const lowRatio = 0.42;
    const highRatio = 0.94;
    const span = highRatio - lowRatio;

    for (let p = 0; p < pixelCount; p++) {
      const ratio = gray[p] / Math.max(24, bg[p]);
      let norm = (ratio - lowRatio) / span;
      if (norm < 0) norm = 0;
      else if (norm > 1) norm = 1;
      normalized[p] = Math.round(norm * 255);
    }

    const crisp = width >= 64 && height >= 64 ? sharpenGray(normalized, width, height, 0.42) : normalized;
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const out = crisp[p];
      data[i] = out;
      data[i + 1] = out;
      data[i + 2] = out;
    }
    return imageData;
  }

  if (filterMode === 'high-contrast') {
    // Adaptive soft binarization relative to local paper illumination
    const lowRatio = 0.68;
    const highRatio = 0.89;
    const span = highRatio - lowRatio;

    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const ratio = gray[p] / Math.max(24, bg[p]);
      let out;
      if (ratio <= lowRatio) {
        out = 0;
      } else if (ratio >= highRatio) {
        out = 255;
      } else {
        out = Math.round(((ratio - lowRatio) / span) * 255);
      }
      data[i] = out;
      data[i + 1] = out;
      data[i + 2] = out;
    }
  }

  return imageData;
}

/**
 * Render the cropped, rotated, and filtered image for OCR submission.
 * Uses lossless PNG + white quiet margin for Tesseract to maximize Korean glyph accuracy.
 */
export function renderProcessedForOcr(page, { maxDimension = 2200, format = 'image/png', addQuietPadding = true } = {}) {
  const img = page.imgElement;
  if (!img) {
    throw new Error('이미지가 로드되지 않았습니다.');
  }

  const totalDegrees = (page.rotation || 0) + (page.fineAngle || 0);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  const rotDims = getRotatedDimensions(naturalW, naturalH, totalDegrees);

  const scale = Math.min(1, maxDimension / Math.max(rotDims.width, rotDims.height));
  const fullW = Math.max(1, Math.round(rotDims.width * scale));
  const fullH = Math.max(1, Math.round(rotDims.height * scale));

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = fullW;
  rotCanvas.height = fullH;
  const rotCtx = rotCanvas.getContext('2d', { willReadFrequently: true });
  drawRotatedImage(rotCtx, img, fullW, fullH, totalDegrees);

  const crop = page.crop || createDefaultCrop();
  const isCropped =
    crop.x > 0.015 || crop.y > 0.015 || crop.w < 0.97 || crop.h < 0.97;
  const sx = Math.max(0, Math.round(crop.x * fullW));
  const sy = Math.max(0, Math.round(crop.y * fullH));
  const sw = Math.max(16, Math.min(fullW - sx, Math.round(crop.w * fullW)));
  const sh = Math.max(16, Math.min(fullH - sy, Math.round(crop.h * fullH)));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
  cropCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  if ((page.filter && page.filter !== 'original') || (page.brightness && page.brightness !== 0)) {
    const imgData = cropCtx.getImageData(0, 0, sw, sh);
    applyBookFilter(imgData, page.filter, page.brightness || 0);
    cropCtx.putImageData(imgData, 0, 0);
  }

  // Add a clean white border around the image so Tesseract accurately reads edge characters
  const pad = addQuietPadding ? 28 : 0;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = sw + pad * 2;
  outCanvas.height = sh + pad * 2;
  const outCtx = outCanvas.getContext('2d');
  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.drawImage(cropCanvas, pad, pad);

  const dataUrl =
    format === 'none'
      ? ''
      : format === 'image/png'
        ? outCanvas.toDataURL('image/png')
        : outCanvas.toDataURL('image/jpeg', 0.92);

  return {
    canvas: outCanvas,
    dataUrl,
    width: outCanvas.width,
    height: outCanvas.height,
    isCropped,
  };
}

/**
 * Interactive canvas controller for rotating, previewing filters, and cropping book photos.
 */
export class BookImageEditor {
  constructor(canvas, container, onCropChange) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.container = container;
    this.onCropChange = onCropChange;

    this.page = null;
    this.baseCanvas = document.createElement('canvas');
    this.baseKey = '';
    this.imageRect = { x: 0, y: 0, w: 0, h: 0 };

    this.dragMode = null;
    this.dragStart = null;
    this.initialCrop = null;
    this.showOcrBoxes = false;

    this._bindEvents();
  }

  setShowOcrBoxes(enabled) {
    this.showOcrBoxes = Boolean(enabled);
    this.render();
  }

  _bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    window.addEventListener('pointermove', (e) => this._onPointerMove(e));
    window.addEventListener('pointerup', () => this._onPointerUp());
    window.addEventListener('pointercancel', () => this._onPointerUp());

    this.resizeObserver = new ResizeObserver(() => {
      this.render();
    });
    this.resizeObserver.observe(this.container);
  }

  setPage(page) {
    this.page = page;
    this.baseKey = '';
    this.render();
  }

  invalidateBase() {
    this.baseKey = '';
    this.render();
  }

  _prepareBaseCanvas(targetW, targetH) {
    const page = this.page;
    const totalDegrees = (page.rotation || 0) + (page.fineAngle || 0);
    const brightness = page.brightness || 0;
    const key = `${page.id}|${totalDegrees}|${page.filter}|${brightness}|${targetW}x${targetH}`;
    if (this.baseKey === key) return;

    this.baseCanvas.width = targetW;
    this.baseCanvas.height = targetH;
    const bCtx = this.baseCanvas.getContext('2d', { willReadFrequently: true });
    drawRotatedImage(bCtx, page.imgElement, targetW, targetH, totalDegrees);

    if ((page.filter && page.filter !== 'original') || brightness !== 0) {
      const imgData = bCtx.getImageData(0, 0, targetW, targetH);
      applyBookFilter(imgData, page.filter, brightness);
      bCtx.putImageData(imgData, 0, 0);
    }

    this.baseKey = key;
  }

  render() {
    const rect = this.container.getBoundingClientRect();
    const cssW = Math.max(200, Math.floor(rect.width));
    const cssH = Math.max(240, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (this.canvas.width !== Math.floor(cssW * dpr) || this.canvas.height !== Math.floor(cssH * dpr)) {
      this.canvas.width = Math.floor(cssW * dpr);
      this.canvas.height = Math.floor(cssH * dpr);
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    if (!this.page || !this.page.imgElement) {
      this.imageRect = { x: 0, y: 0, w: 0, h: 0 };
      return;
    }

    const padding = 20;
    const availW = Math.max(100, cssW - padding * 2);
    const availH = Math.max(100, cssH - padding * 2);

    const img = this.page.imgElement;
    const totalDegrees = (this.page.rotation || 0) + (this.page.fineAngle || 0);
    const rotDims = getRotatedDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height, totalDegrees);
    const scale = Math.min(availW / rotDims.width, availH / rotDims.height);

    const drawW = Math.max(20, Math.round(rotDims.width * scale));
    const drawH = Math.max(20, Math.round(rotDims.height * scale));
    const drawX = Math.round((cssW - drawW) / 2);
    const drawY = Math.round((cssH - drawH) / 2);

    this.imageRect = { x: drawX, y: drawY, w: drawW, h: drawH };

    this._prepareBaseCanvas(drawW, drawH);

    // Subtle paper drop shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.18)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.drawImage(this.baseCanvas, drawX, drawY, drawW, drawH);
    ctx.restore();

    if (this.showOcrBoxes && Array.isArray(this.page.ocrBoxes) && this.page.ocrBoxes.length > 0) {
      this._drawOcrBoxes(ctx);
    }

    this._drawCropOverlay(ctx);
  }

  _drawOcrBoxes(ctx) {
    const crop = this.page.ocrCrop || this.page.crop || createDefaultCrop();
    const { x: ix, y: iy, w: iw, h: ih } = this.imageRect;
    const baseX = ix + crop.x * iw;
    const baseY = iy + crop.y * ih;
    const baseW = crop.w * iw;
    const baseH = crop.h * ih;

    ctx.save();
    for (const b of this.page.ocrBoxes) {
      const rx = baseX + b.x * baseW;
      const ry = baseY + b.y * baseH;
      const rw = b.w * baseW;
      const rh = b.h * baseH;
      const conf = typeof b.confidence === 'number' ? b.confidence : 90;

      if (conf >= 85) {
        ctx.fillStyle = 'rgba(37, 115, 80, 0.14)';
        ctx.strokeStyle = 'rgba(37, 115, 80, 0.78)';
      } else if (conf >= 65) {
        ctx.fillStyle = 'rgba(217, 130, 43, 0.18)';
        ctx.strokeStyle = 'rgba(217, 130, 43, 0.85)';
      } else {
        ctx.fillStyle = 'rgba(198, 61, 61, 0.20)';
        ctx.strokeStyle = 'rgba(198, 61, 61, 0.90)';
      }
      ctx.lineWidth = 1.5;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    }
    ctx.restore();
  }

  _getCropBoxPixels() {
    const crop = this.page.crop || createDefaultCrop();
    const { x, y, w, h } = this.imageRect;
    return {
      x: x + crop.x * w,
      y: y + crop.y * h,
      w: crop.w * w,
      h: crop.h * h,
    };
  }

  _drawCropOverlay(ctx) {
    const { x: ix, y: iy, w: iw, h: ih } = this.imageRect;
    const box = this._getCropBoxPixels();
    const isFull =
      this.page.crop.x <= 0.002 &&
      this.page.crop.y <= 0.002 &&
      this.page.crop.w >= 0.996 &&
      this.page.crop.h >= 0.996;

    // Darken excluded regions when cropped
    if (!isFull) {
      ctx.save();
      ctx.fillStyle = 'rgba(20, 18, 16, 0.52)';
      ctx.beginPath();
      ctx.rect(ix, iy, iw, ih);
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.fill('evenodd');
      ctx.restore();
    }

    // Rule-of-thirds guides
    ctx.save();
    ctx.strokeStyle = this.dragMode ? 'rgba(255, 255, 255, 0.7)' : 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(box.x + box.w / 3, box.y);
    ctx.lineTo(box.x + box.w / 3, box.y + box.h);
    ctx.moveTo(box.x + (box.w * 2) / 3, box.y);
    ctx.lineTo(box.x + (box.w * 2) / 3, box.y + box.h);
    ctx.moveTo(box.x, box.y + box.h / 3);
    ctx.lineTo(box.x + box.w, box.y + box.h / 3);
    ctx.moveTo(box.x, box.y + (box.h * 2) / 3);
    ctx.lineTo(box.x + box.w, box.y + (box.h * 2) / 3);
    ctx.stroke();

    // Crop border + crisp L-corner brackets
    ctx.strokeStyle = 'rgba(194, 89, 52, 0.9)';
    ctx.lineWidth = 1.75;
    ctx.strokeRect(box.x, box.y, box.w, box.h);

    const arm = Math.min(18, box.w * 0.2, box.h * 0.2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    // NW
    ctx.moveTo(box.x, box.y + arm);
    ctx.lineTo(box.x, box.y);
    ctx.lineTo(box.x + arm, box.y);
    // NE
    ctx.moveTo(box.x + box.w - arm, box.y);
    ctx.lineTo(box.x + box.w, box.y);
    ctx.lineTo(box.x + box.w, box.y + arm);
    // SE
    ctx.moveTo(box.x + box.w, box.y + box.h - arm);
    ctx.lineTo(box.x + box.w, box.y + box.h);
    ctx.lineTo(box.x + box.w - arm, box.y + box.h);
    // SW
    ctx.moveTo(box.x + arm, box.y + box.h);
    ctx.lineTo(box.x, box.y + box.h);
    ctx.lineTo(box.x, box.y + box.h - arm);
    ctx.stroke();

    // Circular corner & edge handles (larger on touch devices like iPad & phone)
    const handleSize = isCoarsePointer() ? HANDLE_SIZE_TOUCH : HANDLE_SIZE_MOUSE;
    const radius = handleSize / 2;
    const handles = this._getHandleCoords(box);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#c25934';
    ctx.lineWidth = 2.2;
    for (const h of Object.values(handles)) {
      ctx.beginPath();
      ctx.arc(h.x, h.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  _getHandleCoords(box) {
    return {
      nw: { x: box.x, y: box.y },
      n: { x: box.x + box.w / 2, y: box.y },
      ne: { x: box.x + box.w, y: box.y },
      e: { x: box.x + box.w, y: box.y + box.h / 2 },
      se: { x: box.x + box.w, y: box.y + box.h },
      s: { x: box.x + box.w / 2, y: box.y + box.h },
      sw: { x: box.x, y: box.y + box.h },
      w: { x: box.x, y: box.y + box.h / 2 },
    };
  }

  _getCanvasPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  _hitTest(pt, pointerType = 'mouse') {
    if (!this.page || this.imageRect.w === 0) return null;
    const box = this._getCropBoxPixels();
    const handles = this._getHandleCoords(box);
    const hitRadius = pointerType === 'touch' || isCoarsePointer() ? 26 : 14;

    for (const [name, coord] of Object.entries(handles)) {
      if (Math.abs(pt.x - coord.x) <= hitRadius && Math.abs(pt.y - coord.y) <= hitRadius) {
        return name;
      }
    }

    if (pt.x >= box.x && pt.x <= box.x + box.w && pt.y >= box.y && pt.y <= box.y + box.h) {
      return 'move';
    }
    return null;
  }

  _cursorForMode(mode) {
    const map = {
      nw: 'nwse-resize',
      se: 'nwse-resize',
      ne: 'nesw-resize',
      sw: 'nesw-resize',
      n: 'ns-resize',
      s: 'ns-resize',
      e: 'ew-resize',
      w: 'ew-resize',
      move: 'move',
    };
    return map[mode] || 'default';
  }

  _onPointerDown(e) {
    if (!this.page) return;
    const pt = this._getCanvasPoint(e);
    const hit = this._hitTest(pt, e.pointerType);
    if (!hit) return;

    e.preventDefault();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Some mobile browsers ignore synthetic pointer capture
    }
    this.dragMode = hit;
    this.dragStart = pt;
    this.initialCrop = { ...this.page.crop };
    this.render();
  }

  _onPointerMove(e) {
    if (!this.page) return;
    const pt = this._getCanvasPoint(e);

    if (!this.dragMode) {
      const hit = this._hitTest(pt, e.pointerType);
      this.canvas.style.cursor = this._cursorForMode(hit);
      return;
    }

    const dx = (pt.x - this.dragStart.x) / Math.max(1, this.imageRect.w);
    const dy = (pt.y - this.dragStart.y) / Math.max(1, this.imageRect.h);
    const init = this.initialCrop;
    let { x, y, w, h } = init;

    if (this.dragMode === 'move') {
      x = Math.max(0, Math.min(1 - w, init.x + dx));
      y = Math.max(0, Math.min(1 - h, init.y + dy));
    } else {
      let left = init.x;
      let right = init.x + init.w;
      let top = init.y;
      let bottom = init.y + init.h;

      if (this.dragMode.includes('w')) {
        left = Math.max(0, Math.min(right - MIN_CROP_SIZE, init.x + dx));
      }
      if (this.dragMode.includes('e')) {
        right = Math.min(1, Math.max(left + MIN_CROP_SIZE, init.x + init.w + dx));
      }
      if (this.dragMode.includes('n')) {
        top = Math.max(0, Math.min(bottom - MIN_CROP_SIZE, init.y + dy));
      }
      if (this.dragMode.includes('s')) {
        bottom = Math.min(1, Math.max(top + MIN_CROP_SIZE, init.y + init.h + dy));
      }

      x = left;
      y = top;
      w = right - left;
      h = bottom - top;
    }

    this.page.crop = { x, y, w, h };
    this.render();
    if (this.onCropChange) {
      this.onCropChange(this.page.crop);
    }
  }

  _onPointerUp() {
    if (!this.dragMode) return;
    this.dragMode = null;
    this.dragStart = null;
    this.initialCrop = null;
    this.render();
  }
}

/**
 * Automatically detect the text-bearing book page region to trim desk/table margins.
 * Uses local contrast/edge density projection on a downscaled canvas (fast on mobile).
 */
export function detectAutoCrop(page) {
  const img = page?.imgElement;
  if (!img) return createDefaultCrop();

  const totalDegrees = (page.rotation || 0) + (page.fineAngle || 0);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  const rotDims = getRotatedDimensions(naturalW, naturalH, totalDegrees);

  const maxSide = 360;
  const scale = Math.min(1, maxSide / Math.max(rotDims.width, rotDims.height));
  const w = Math.max(40, Math.round(rotDims.width * scale));
  const h = Math.max(40, Math.round(rotDims.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  drawRotatedImage(ctx, img, w, h, totalDegrees);

  const data = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  }

  // Compute local background so dark text ink stands out even under shadows
  const bg = computeLocalBackground(gray, w, h, Math.max(8, Math.round(Math.min(w, h) * 0.04)));

  // Project horizontal edge-rich ink pixels onto rows and columns (ignoring 3% outer frame)
  const marginX = Math.max(2, Math.floor(w * 0.03));
  const marginY = Math.max(2, Math.floor(h * 0.03));
  const rowScore = new Float32Array(h);
  const colScore = new Float32Array(w);

  for (let y = marginY; y < h - marginY; y++) {
    const rowIdx = y * w;
    for (let x = marginX; x < w - marginX; x++) {
      const p = rowIdx + x;
      const ratio = gray[p] / Math.max(24, bg[p]);
      const gradX = Math.abs(gray[p] - gray[p - 1]);
      // Text pixels are distinctly darker than their local paper neighborhood AND have sharp local contrast
      if (ratio < 0.84 && gradX > 14) {
        rowScore[y] += 1;
        colScore[x] += 1;
      }
    }
  }

  const rowThresh = Math.max(2, w * 0.012);
  const colThresh = Math.max(2, h * 0.012);

  let top = marginY;
  let bottom = h - marginY - 1;
  let left = marginX;
  let right = w - marginX - 1;

  while (top < bottom && rowScore[top] < rowThresh) top++;
  while (bottom > top && rowScore[bottom] < rowThresh) bottom--;
  while (left < right && colScore[left] < colThresh) left++;
  while (right > left && colScore[right] < colThresh) right--;

  // Add comfortable breathing padding around detected text block
  const padX = Math.round(w * 0.045);
  const padY = Math.round(h * 0.04);
  left = Math.max(0, left - padX);
  right = Math.min(w - 1, right + padX);
  top = Math.max(0, top - padY);
  bottom = Math.min(h - 1, bottom + padY);

  const cropW = (right - left) / w;
  const cropH = (bottom - top) / h;

  // Guard against false tiny crops on blank/unusual images
  if (cropW < 0.22 || cropH < 0.16) {
    return createDefaultCrop();
  }

  return {
    x: Math.max(0, left / w),
    y: Math.max(0, top / h),
    w: Math.min(1, cropW),
    h: Math.min(1, cropH),
  };
}

/**
 * Generate a realistic Korean book page photo as a Blob for instant demo & testing.
 */
export async function generateSampleBookBlob(sampleIndex = 0) {
  const canvas = document.createElement('canvas');
  canvas.width = 1120;
  canvas.height = 1520;
  const ctx = canvas.getContext('2d');

  // Subtle desk backdrop around the book
  ctx.fillStyle = '#d6cfc4';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Book page with slight warm paper gradient (simulating natural indoor light)
  const pageX = 76;
  const pageY = 64;
  const pageW = canvas.width - 152;
  const pageH = canvas.height - 128;

  const grad = ctx.createLinearGradient(pageX, pageY, pageX + pageW, pageY + pageH);
  grad.addColorStop(0, '#f3efe6');
  grad.addColorStop(0.5, '#faf7f0');
  grad.addColorStop(1, '#ede6d8');

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = grad;
  ctx.fillRect(pageX, pageY, pageW, pageH);
  ctx.restore();

  // Subtle spine shadow on the left edge
  const spineGrad = ctx.createLinearGradient(pageX, 0, pageX + 70, 0);
  spineGrad.addColorStop(0, 'rgba(60, 48, 36, 0.18)');
  spineGrad.addColorStop(1, 'rgba(60, 48, 36, 0)');
  ctx.fillStyle = spineGrad;
  ctx.fillRect(pageX, pageY, 70, pageH);

  const samples = [
    {
      header: '제1장  기록하는 습관의 힘',
      pageNum: '42',
      lines: [
        '책을 읽다가 마음에 남는 문장을 만나면 우리는 흔히',
        '밑줄을 긋거나 페이지의 모서리를 접어 둔다. 하지만',
        '시간이 흐른 뒤 다시 그 문장을 찾아내는 일은 생각보다',
        '쉽지 않다.',
        '',
        '좋은 문장을 디지털 텍스트로 옮겨 두면 언제든 검색하고',
        '자신의 생각과 연결할 수 있다. 손으로 일일이 받아 적는',
        '대신 사진으로 찍어 글자를 추출하면 독서의 흐름을',
        '끊지 않으면서도 소중한 문장을 빠르게 보관할 수 있다.',
        '',
        '“기록은 기억을 이기고, 정리된 기록은 새로운 통찰을',
        '만들어 낸다.”',
      ],
    },
    {
      header: '제2장  溫故知新과 Deep Learning 시대의 독서',
      pageNum: '43',
      lines: [
        '공자는 군자(君子)는 화이부동(和而不同)이라 하였다.',
        '옛 지혜를 익혀 새 것을 아는 溫故知新의 태도는 오늘날',
        'Digital Note와 AI(Artificial Intelligence) 시대에도',
        '여전히 유효하다.',
        '',
        '대한민국(大韓民國) 독자들은 종이책의 깊은 사유와',
        'Smart Device의 검색 능력을 결합해 자신만의 서재를',
        '만들어 갈 수 있다.',
      ],
    },
  ];

  const sample = samples[sampleIndex % samples.length];

  // Running header
  ctx.fillStyle = '#6f675e';
  ctx.font = '500 24px "Malgun Gothic", "Noto Sans KR", sans-serif';
  ctx.fillText(sample.header, pageX + 90, pageY + 86);

  ctx.strokeStyle = '#d4cabd';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pageX + 90, pageY + 106);
  ctx.lineTo(pageX + pageW - 90, pageY + 106);
  ctx.stroke();

  // Main book body text
  ctx.fillStyle = '#23201d';
  ctx.font = '400 34px "Malgun Gothic", "Noto Sans KR", sans-serif';
  let cursorY = pageY + 210;
  const lineHeight = 68;

  for (const line of sample.lines) {
    if (line === '') {
      cursorY += 34;
    } else {
      ctx.fillText(line, pageX + 94, cursorY);
      cursorY += lineHeight;
    }
  }

  // Page number at bottom center
  ctx.fillStyle = '#6f675e';
  ctx.font = '400 26px "Malgun Gothic", "Noto Sans KR", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(sample.pageNum, pageX + pageW / 2, pageY + pageH - 62);
  ctx.textAlign = 'start';

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('샘플 이미지를 생성하지 못했습니다.'));
      },
      'image/jpeg',
      0.93
    );
  });
}
