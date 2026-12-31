/* ==========================================================================
   બિસ્મિલ્લાહ ફ્લોર મિલ — Smart Weight Assistant v2
   - Built-in pure-JS 7-Segment LED/LCD reader (SSOCR-style, 0ms download)
   - Glare-resistant Red LED / Green LED / LCD color-channel extraction
   - Exact object-fit: cover green-box crop mapping + 1×–3× zoom + torch toggle
   - Live cropped B&W debug preview with green digit boxes + threshold fine-tune
   - Lazy-loaded Tesseract.js v5 fallback when 7-segment confidence is low
   - Voice weight parser for Gujarati, Hindi, Hinglish, and English phrases
   - Always lets the shopkeeper verify the number before applying
   ========================================================================== */

(function () {
  'use strict';

  const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  const VOICE_LANG_KEY = 'bfm_voice_lang_v1';
  const SCALE_MODE_KEY = 'bfm_scale_mode_v1';

  let tesseractPromise = null;
  let ocrWorkerPromise = null;
  let activeApplyFn = null;
  let activeStream = null;
  let activeVideoTrack = null;
  let torchSupported = false;
  let torchOn = false;
  let currentZoom = 1;
  let hardwareZoomSupported = false;
  let lastRawCropCanvas = null;
  let activeRowBtn = null;
  let recognition = null;
  let modalEl = null;

  // Canonical 7-segment templates [a, b, c, d, e, f, g]
  //   aaa
  //  f   b
  //   ggg
  //  e   c
  //   ddd
  const SEG_TEMPLATES = [
    { ch: '0', p: [1, 1, 1, 1, 1, 1, 0] },
    { ch: '1', p: [0, 1, 1, 0, 0, 0, 0] },
    { ch: '2', p: [1, 1, 0, 1, 1, 0, 1] },
    { ch: '3', p: [1, 1, 1, 1, 0, 0, 1] },
    { ch: '4', p: [0, 1, 1, 0, 0, 1, 1] },
    { ch: '5', p: [1, 0, 1, 1, 0, 1, 1] },
    { ch: '6', p: [1, 0, 1, 1, 1, 1, 1] },
    { ch: '6', p: [0, 0, 1, 1, 1, 1, 1] }, // alternate 6 without top bar
    { ch: '7', p: [1, 1, 1, 0, 0, 0, 0] },
    { ch: '7', p: [1, 1, 1, 0, 0, 1, 0] }, // alternate 7 with top-left hook
    { ch: '8', p: [1, 1, 1, 1, 1, 1, 1] },
    { ch: '9', p: [1, 1, 1, 1, 0, 1, 1] },
    { ch: '9', p: [1, 1, 1, 0, 0, 1, 1] }  // alternate 9 without bottom bar
  ];

  function getScaleMode() {
    try {
      const m = localStorage.getItem(SCALE_MODE_KEY);
      if (m === 'red' || m === 'green' || m === 'lcd') return m;
    } catch (e) {}
    return 'red';
  }

  function setScaleMode(mode) {
    if (mode !== 'red' && mode !== 'green' && mode !== 'lcd') mode = 'red';
    try { localStorage.setItem(SCALE_MODE_KEY, mode); } catch (e) {}
    return mode;
  }

  function loadScriptOnce(url) {
    if (tesseractPromise) return tesseractPromise;
    if (window.Tesseract) {
      tesseractPromise = Promise.resolve(window.Tesseract);
      return tesseractPromise;
    }
    tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = () => window.Tesseract ? resolve(window.Tesseract) : reject(new Error('Tesseract not available'));
      s.onerror = () => {
        tesseractPromise = null;
        reject(new Error('OCR લાઇબ્રેરી લોડ થઈ શકી નથી. ઇન્ટરનેટ તપાસો.'));
      };
      document.head.appendChild(s);
    });
    return tesseractPromise;
  }

  async function getOcrWorker(onStatus) {
    if (ocrWorkerPromise) return ocrWorkerPromise;
    ocrWorkerPromise = (async () => {
      if (onStatus) onStatus('બેકઅપ OCR તૈયાર થઈ રહ્યું છે (પ્રથમ વાર થોડી સેકંડ)...');
      const Tesseract = await loadScriptOnce(TESSERACT_CDN);
      const worker = await Tesseract.createWorker('eng', 1, {
        logger: (m) => {
          if (onStatus && m && m.status === 'recognizing text') {
            onStatus('નંબર ફરી વંચાઈ રહ્યો છે... ' + Math.round((m.progress || 0) * 100) + '%');
          }
        }
      });
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789.,',
        tessedit_pageseg_mode: '7'
      });
      return worker;
    })();
    try {
      return await ocrWorkerPromise;
    } catch (e) {
      ocrWorkerPromise = null;
      throw e;
    }
  }

  function normalizeIndicDigits(str) {
    const gu = '૦૧૨૩૪૫૬૭૮૯';
    const hi = '०१२३४५६७८९';
    let out = String(str || '');
    for (let i = 0; i < 10; i++) {
      out = out.replace(new RegExp(gu[i], 'g'), String(i));
      out = out.replace(new RegExp(hi[i], 'g'), String(i));
    }
    return out;
  }

  function round3(n) {
    const v = Number(n);
    return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
  }

  function extractWeightCandidates(ocrText) {
    const cleaned = normalizeIndicDigits(ocrText)
      .replace(/,/g, '.')
      .replace(/[^\d.\s]/g, ' ')
      .replace(/\.{2,}/g, '.');
    const rawMatches = cleaned.match(/\d+(?:\.\d{1,3})?|\.\d{1,3}/g) || [];
    const vals = [];
    const seen = new Set();
    rawMatches.forEach((m) => {
      const normalized = m.startsWith('.') ? ('0' + m) : m;
      const num = round3(parseFloat(normalized));
      if (!Number.isFinite(num) || num <= 0 || num > 999) return;
      const key = String(num);
      if (!seen.has(key)) {
        seen.add(key);
        vals.push(num);
      }
    });
    vals.sort((a, b) => {
      const ad = String(a).includes('.') ? 1 : 0;
      const bd = String(b).includes('.') ? 1 : 0;
      return bd - ad;
    });
    return vals;
  }

  // ==================== EXACT CROP MAPPING (object-fit: cover + zoom) ====================
  function computeCoverCropRect(videoW, videoH, viewportW, viewportH, boxRectRel, cssZoom) {
    const vw = Math.max(1, Number(videoW) || 1);
    const vh = Math.max(1, Number(videoH) || 1);
    const dispW = Math.max(1, Number(viewportW) || 1);
    const dispH = Math.max(1, Number(viewportH) || 1);
    const z = Math.max(1, Number(cssZoom) || 1);

    // Base cover scale from video coords -> viewport CSS coords
    const baseScale = Math.max(dispW / vw, dispH / vh);
    const effScale = baseScale * z;
    const drawW = vw * effScale;
    const drawH = vh * effScale;
    // Video is centered inside viewport when scaled by cover + CSS transform-origin: center
    const offsetX = (dispW - drawW) / 2;
    const offsetY = (dispH - drawH) / 2;

    const sx = Math.max(0, Math.round((boxRectRel.x - offsetX) / effScale));
    const sy = Math.max(0, Math.round((boxRectRel.y - offsetY) / effScale));
    const ex = Math.min(vw, Math.round((boxRectRel.x + boxRectRel.w - offsetX) / effScale));
    const ey = Math.min(vh, Math.round((boxRectRel.y + boxRectRel.h - offsetY) / effScale));

    return {
      sx,
      sy,
      sw: Math.max(1, ex - sx),
      sh: Math.max(1, ey - sy)
    };
  }

  // ==================== GLARE-RESISTANT SIGNAL & THRESHOLDING ====================
  function extractSignal(rgbaData, w, h, mode) {
    const n = w * h;
    const sig = new Float32Array(n);
    const hist = new Uint32Array(256);
    let minV = 255;
    let maxV = 0;

    for (let i = 0, p = 0; p < n; i += 4, p++) {
      const r = rgbaData[i];
      const g = rgbaData[i + 1];
      const b = rgbaData[i + 2];
      let v;
      if (mode === 'red') {
        // Pure red channel minus green/blue strongly cancels white tube-light glare
        v = r * 1.45 - g * 0.72 - b * 0.72;
      } else if (mode === 'green') {
        // Pure green channel minus red/blue strongly cancels white glare
        v = g * 1.45 - r * 0.72 - b * 0.72;
      } else if (mode === 'luma') {
        // Fallback for amber/white/blue LED displays
        v = 0.299 * r + 0.587 * g + 0.114 * b;
      } else {
        // LCD: dark digits on light screen -> invert so digits are always bright foreground
        v = 255 - (0.299 * r + 0.587 * g + 0.114 * b);
      }
      if (v < 0) v = 0;
      if (v > 255) v = 255;
      sig[p] = v;
      const iv = Math.round(v);
      hist[iv]++;
      if (iv < minV) minV = iv;
      if (iv > maxV) maxV = iv;
    }

    // Contrast stretch (2nd to 99th percentile) so faint LEDs still pop cleanly
    const loTarget = Math.floor(n * 0.02);
    const hiTarget = Math.floor(n * 0.99);
    let acc = 0;
    let lo = minV;
    let hi = maxV;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= loTarget) { lo = i; break; }
    }
    acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= hiTarget) { hi = i; break; }
    }
    const span = Math.max(12, hi - lo);
    const stretched = new Uint8Array(n);
    const sHist = new Uint32Array(256);
    for (let p = 0; p < n; p++) {
      let val = Math.round(((sig[p] - lo) * 255) / span);
      if (val < 0) val = 0;
      if (val > 255) val = 255;
      stretched[p] = val;
      sHist[val]++;
    }
    return { gray: stretched, hist: sHist, rawRange: maxV - minV };
  }

  function computeOtsuThreshold(hist, totalPixels) {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0;
    let wB = 0;
    let maxVar = -1;
    let thresh = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = totalPixels - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        thresh = t;
      }
    }
    return Math.max(35, Math.min(225, thresh));
  }

  function binarizeSignal(gray, w, h, thresh, doClose) {
    const n = w * h;
    const bin = new Uint8Array(n);
    for (let p = 0; p < n; p++) bin[p] = gray[p] >= thresh ? 1 : 0;

    if (!doClose) return bin;
    // Light 1px vertical+horizontal dilation to heal tiny LED segment gaps
    const dil = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (bin[i] || bin[i - 1] || bin[i + 1] || bin[i - w] || bin[i + w]) {
          dil[i] = 1;
        }
      }
    }
    // 1px erosion keeps digit separation crisp (morphological closing)
    const out = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (dil[i] && dil[i - 1] && dil[i + 1] && dil[i - w] && dil[i + w]) {
          out[i] = 1;
        }
      }
    }
    return out;
  }

  // ==================== PURE-JS 7-SEGMENT READER (SSOCR-STYLE) ====================
  function shearBinary(bin, w, h, shear) {
    if (Math.abs(shear) < 0.005) return bin;
    const out = new Uint8Array(w * h);
    const midY = h / 2;
    for (let y = 0; y < h; y++) {
      // Shift bottom left or right to straighten italic LED digits
      const dx = Math.round((y - midY) * shear);
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const srcX = x - dx;
        if (srcX >= 0 && srcX < w && bin[row + srcX]) {
          out[row + x] = 1;
        }
      }
    }
    return out;
  }

  function horizBarScore(bin, w, x0, y0, bw, bh, rx0, ry0, rx1, ry1) {
    const sx = x0 + Math.floor(bw * rx0);
    const ex = Math.min(x0 + bw, Math.max(sx + 1, x0 + Math.ceil(bw * rx1)));
    const sy = y0 + Math.floor(bh * ry0);
    const ey = Math.min(y0 + bh, Math.max(sy + 1, y0 + Math.ceil(bh * ry1)));
    const span = Math.max(1, ex - sx);
    let best = 0;
    for (let y = sy; y < ey; y++) {
      const row = y * w;
      let lit = 0;
      for (let x = sx; x < ex; x++) if (bin[row + x]) lit++;
      const frac = lit / span;
      if (frac > best) best = frac;
    }
    return best;
  }

  function vertBarScore(bin, w, x0, y0, bw, bh, rx0, ry0, rx1, ry1) {
    const sx = x0 + Math.floor(bw * rx0);
    const ex = Math.min(x0 + bw, Math.max(sx + 1, x0 + Math.ceil(bw * rx1)));
    const sy = y0 + Math.floor(bh * ry0);
    const ey = Math.min(y0 + bh, Math.max(sy + 1, y0 + Math.ceil(bh * ry1)));
    const span = Math.max(1, ey - sy);
    let best = 0;
    for (let x = sx; x < ex; x++) {
      let lit = 0;
      for (let y = sy; y < ey; y++) if (bin[y * w + x]) lit++;
      const frac = lit / span;
      if (frac > best) best = frac;
    }
    return best;
  }

  function matchDigitSegments(bin, w, x0, y0, bw, bh) {
    // Peak-scanline probes work accurately for both thin LCD and thick LED bars!
    const segs = [
      horizBarScore(bin, w, x0, y0, bw, bh, 0.30, 0.00, 0.70, 0.19), // a (top)
      vertBarScore( bin, w, x0, y0, bw, bh, 0.70, 0.18, 1.00, 0.42), // b (top-right)
      vertBarScore( bin, w, x0, y0, bw, bh, 0.70, 0.58, 1.00, 0.82), // c (bottom-right)
      horizBarScore(bin, w, x0, y0, bw, bh, 0.30, 0.81, 0.70, 1.00), // d (bottom)
      vertBarScore( bin, w, x0, y0, bw, bh, 0.00, 0.58, 0.30, 0.82), // e (bottom-left)
      vertBarScore( bin, w, x0, y0, bw, bh, 0.00, 0.18, 0.30, 0.42), // f (top-left)
      horizBarScore(bin, w, x0, y0, bw, bh, 0.30, 0.40, 0.70, 0.60)  // g (middle)
    ];

    let bestCh = '?';
    let bestScore = -1;
    let secondScore = -1;
    for (let i = 0; i < SEG_TEMPLATES.length; i++) {
      const tpl = SEG_TEMPLATES[i];
      let s = 0;
      for (let k = 0; k < 7; k++) {
        s += tpl.p[k] ? segs[k] : (1 - segs[k]);
      }
      s /= 7;
      if (s > bestScore) {
        if (tpl.ch !== bestCh) secondScore = bestScore;
        bestScore = s;
        bestCh = tpl.ch;
      } else if (tpl.ch !== bestCh && s > secondScore) {
        secondScore = s;
      }
    }
    return { ch: bestCh, score: bestScore, margin: Math.max(0, bestScore - Math.max(0, secondScore)), segs };
  }

  function decodeBinaryAtShear(bin, w, h) {
    // 1. Find dominant horizontal row band of digits (ignoring thin stray border lines)
    const rowSums = new Uint32Array(h);
    let maxRow = 0;
    const padX = Math.max(2, Math.floor(w * 0.015));
    const padY = Math.max(2, Math.floor(h * 0.04));
    for (let y = padY; y < h - padY; y++) {
      let c = 0;
      const row = y * w;
      for (let x = padX; x < w - padX; x++) if (bin[row + x]) c++;
      rowSums[y] = c;
      if (c > maxRow) maxRow = c;
    }
    if (maxRow < 4) return null;

    // Bridge small vertical gaps (2–5px) between top/bottom bars (a, d) and vertical bars!
    const rowThresh = Math.max(2, Math.floor(maxRow * 0.08));
    const rowActive = new Uint8Array(h);
    for (let y = padY; y < h - padY; y++) {
      if (rowSums[y] >= rowThresh) rowActive[y] = 1;
    }
    const maxVertGap = Math.max(4, Math.round(h * 0.075));
    const rowHealed = new Uint8Array(rowActive);
    let lastActiveY = -1;
    for (let y = padY; y < h - padY; y++) {
      if (rowActive[y]) {
        if (lastActiveY !== -1 && (y - lastActiveY - 1) <= maxVertGap) {
          for (let gy = lastActiveY + 1; gy < y; gy++) rowHealed[gy] = 1;
        }
        lastActiveY = y;
      }
    }

    // Locate longest contiguous vertical band of digits
    let bestBand = null;
    let start = -1;
    for (let y = padY; y <= h - padY; y++) {
      const active = (y < h - padY) && (rowHealed[y] === 1);
      if (active && start === -1) start = y;
      if (!active && start !== -1) {
        const len = y - start;
        if (!bestBand || len > bestBand.h) bestBand = { y0: start, y1: y, h: len };
        start = -1;
      }
    }
    if (!bestBand || bestBand.h < Math.max(10, Math.floor(h * 0.14))) return null;

    // Expand band slightly so top/bottom decimal or thin bars are never clipped
    const bandY0 = Math.max(padY, bestBand.y0 - 2);
    const bandY1 = Math.min(h - padY, bestBand.y1 + 3);
    const bandH = bandY1 - bandY0;

    // 2. Column projection inside the dominant band with segment-gap healing
    //    Physical 7-segment displays have small blank gaps (2–5px) between vertical
    //    and horizontal bars of the SAME digit. Closing horizontally ONLY on the
    //    upper 78% of the band joins bars of one digit while keeping separate digits
    //    AND the lower-right decimal point cleanly isolated!
    const upperEnd = bandY0 + Math.max(8, Math.round(bandH * 0.78));
    const upperActive = new Uint8Array(w);
    for (let x = padX; x < w - padX; x++) {
      let c = 0;
      for (let y = bandY0; y < upperEnd; y++) {
        if (bin[y * w + x]) c++;
      }
      if (c >= Math.max(1, Math.floor(bandH * 0.03))) upperActive[x] = 1;
    }

    // Bridge horizontal gaps up to ~11% of digit height (joins bars inside one digit)
    const maxBarGap = Math.max(3, Math.round(bandH * 0.095));
    const healed = new Uint8Array(upperActive);
    let lastOne = -1;
    for (let x = padX; x < w - padX; x++) {
      if (upperActive[x]) {
        if (lastOne !== -1 && (x - lastOne - 1) <= maxBarGap) {
          for (let gx = lastOne + 1; gx < x; gx++) healed[gx] = 1;
        }
        lastOne = x;
      }
    }

    // Segment digit column spans from healed upper-band mask
    const rawBlobs = [];
    let bx0 = -1;
    for (let x = padX; x <= w - padX; x++) {
      const active = (x < w - padX) && (healed[x] === 1);
      if (active && bx0 === -1) bx0 = x;
      if (!active && bx0 !== -1) {
        const bx1 = x;
        const bw = bx1 - bx0;
        let ty0 = bandY1;
        let ty1 = bandY0;
        let area = 0;
        for (let yy = bandY0; yy < bandY1; yy++) {
          const row = yy * w;
          for (let xx = bx0; xx < bx1; xx++) {
            if (bin[row + xx]) {
              area++;
              if (yy < ty0) ty0 = yy;
              if (yy + 1 > ty1) ty1 = yy + 1;
            }
          }
        }
        const bh = Math.max(0, ty1 - ty0);
        if (bw >= 2 && bh >= 2 && area >= 4) {
          rawBlobs.push({ x0: bx0, y0: ty0, x1: bx1, y1: ty1, bw, bh, area, kind: 'digit' });
        }
        bx0 = -1;
      }
    }

    // Also scan the bottom 36% in the gaps BETWEEN digit spans to locate decimal points ('.')
    const dotScanY0 = bandY0 + Math.round(bandH * 0.64);
    const inDigitSpan = new Uint8Array(w);
    rawBlobs.forEach((b) => {
      for (let x = Math.max(0, b.x0 - 1); x < Math.min(w, b.x1 + 1); x++) inDigitSpan[x] = 1;
    });
    let dx0 = -1;
    for (let x = padX; x <= w - padX; x++) {
      let hasDotPx = false;
      if (x < w - padX && !inDigitSpan[x]) {
        for (let y = dotScanY0; y < bandY1; y++) {
          if (bin[y * w + x]) { hasDotPx = true; break; }
        }
      }
      if (hasDotPx && dx0 === -1) dx0 = x;
      if (!hasDotPx && dx0 !== -1) {
        const dx1 = x;
        const dbw = dx1 - dx0;
        let ty0 = bandY1;
        let ty1 = dotScanY0;
        let area = 0;
        for (let yy = dotScanY0; yy < bandY1; yy++) {
          const row = yy * w;
          for (let xx = dx0; xx < dx1; xx++) {
            if (bin[row + xx]) {
              area++;
              if (yy < ty0) ty0 = yy;
              if (yy + 1 > ty1) ty1 = yy + 1;
            }
          }
        }
        const dbh = Math.max(0, ty1 - ty0);
        if (dbw >= 2 && dbh >= 2 && area >= 4 && dbh <= bandH * 0.36) {
          rawBlobs.push({ x0: dx0, y0: ty0, x1: dx1, y1: ty1, bw: dbw, bh: dbh, area, kind: 'dot' });
        }
        dx0 = -1;
      }
    }

    if (rawBlobs.length === 0) return null;
    rawBlobs.sort((a, b) => a.x0 - b.x0);

    // Reference height from tall digit-like blobs
    const tallBlobs = rawBlobs.filter((b) => b.kind === 'digit' && b.bh >= bandH * 0.55);
    if (tallBlobs.length === 0) return null;
    const refH = tallBlobs.reduce((s, b) => s + b.bh, 0) / tallBlobs.length;
    const wideBlobs = tallBlobs.filter((b) => b.bw > refH * 0.30);
    const refW = wideBlobs.length > 0
      ? wideBlobs.reduce((s, b) => s + b.bw, 0) / wideBlobs.length
      : Math.max(refH * 0.52, 8);

    // 3. Classify each blob (digit / 1 / decimal point / noise)
    const chars = [];
    const boxes = [];
    let scoreSum = 0;
    let digitCount = 0;
    let skippedBad = 0;

    for (let i = 0; i < rawBlobs.length; i++) {
      const b = rawBlobs[i];
      // Decimal point: small compact blob resting near bottom baseline
      const isSmallDot =
        (b.kind === 'dot' || (b.bh <= refH * 0.36 && b.y1 >= bandY0 + refH * 0.58)) &&
        b.bw <= refW * 0.60 &&
        b.area >= 4;

      if (isSmallDot) {
        if (chars.length > 0 && chars[chars.length - 1] !== '.') {
          chars.push('.');
          boxes.push({ x0: b.x0, y0: b.y0, bw: b.bw, bh: b.bh, ch: '.' });
        }
        continue;
      }

      // Minus sign (ignore)
      if (b.bh <= refH * 0.25 && b.bw >= refW * 0.35 && b.y0 >= bandY0 + refH * 0.30 && b.y1 <= bandY1 - refH * 0.25) {
        continue;
      }

      // Ignore tiny speckles
      if (b.bh < refH * 0.52) continue;

      // Ignore overly wide merged blobs (avoid misreading glare slabs as a digit)
      if (b.bw > refW * 1.45 && b.bw > refH * 0.95) {
        skippedBad++;
        continue;
      }

      // Narrow tall blob -> digit '1'
      if (b.bw <= b.bh * 0.34) {
        const fill = b.area / Math.max(1, b.bw * b.bh);
        if (fill >= 0.24) {
          chars.push('1');
          boxes.push({ x0: b.x0, y0: b.y0, bw: b.bw, bh: b.bh, ch: '1' });
          scoreSum += 0.93;
          digitCount++;
        }
        continue;
      }

      const match = matchDigitSegments(bin, w, b.x0, b.y0, b.bw, b.bh);
      if (match.score >= 0.66) {
        chars.push(match.ch);
        boxes.push({ x0: b.x0, y0: b.y0, bw: b.bw, bh: b.bh, ch: match.ch });
        scoreSum += match.score;
        digitCount++;
      } else {
        skippedBad++;
      }
    }

    if (digitCount === 0) return null;

    // Clean leading/trailing dots & multiple dots (keep rightmost if spurious)
    let text = chars.join('').replace(/^\.+/, '').replace(/\.+$/, '');
    const dotParts = text.split('.');
    if (dotParts.length > 2) {
      const dec = dotParts.pop();
      text = dotParts.join('') + '.' + dec;
    }
    const val = round3(parseFloat(text));
    if (!Number.isFinite(val) || val <= 0 || val > 999) return null;

    // Penalize slightly if there were unrecognized tall blobs
    const avgScore = scoreSum / digitCount;
    const confidence = Math.max(0, Math.min(1, avgScore - skippedBad * 0.14));

    return {
      text,
      value: val,
      confidence,
      digitCount,
      boxes
    };
  }

  function readSevenSegment(bin, w, h) {
    // Try gentle italic shear angles because physical LED scales are often slanted 5–12°
    const shears = [0, 0.10, 0.18, -0.08, 0.24, -0.16];
    let best = null;
    for (let i = 0; i < shears.length; i++) {
      const sh = shears[i];
      const testBin = shearBinary(bin, w, h, sh);
      const res = decodeBinaryAtShear(testBin, w, h);
      if (!res) continue;
      // Prefer more clean digits, decimal points (real scales usually have .00/.25), and higher confidence
      const rank = res.confidence + (res.text.includes('.') ? 0.08 : 0) + Math.min(0.08, res.digitCount * 0.015);
      if (!best || rank > best.rank) {
        best = Object.assign({ shear: sh, rank, binary: testBin }, res);
      }
    }
    return best;
  }

  function runSevenSegOnCanvas(rawCanvas, mode, threshOffset, doClose) {
    // Downscale wide crops to ~480px wide for fast, clean 7-seg segmentation
    const work = document.createElement('canvas');
    const targetW = Math.min(520, Math.max(220, rawCanvas.width));
    const scale = targetW / Math.max(1, rawCanvas.width);
    work.width = Math.round(rawCanvas.width * scale);
    work.height = Math.round(rawCanvas.height * scale);
    const wctx = work.getContext('2d');
    wctx.imageSmoothingEnabled = true;
    wctx.drawImage(rawCanvas, 0, 0, work.width, work.height);

    const img = wctx.getImageData(0, 0, work.width, work.height);
    const { gray, hist, rawRange } = extractSignal(img.data, work.width, work.height, mode);
    const autoThresh = computeOtsuThreshold(hist, work.width * work.height);
    const usedThresh = Math.max(25, Math.min(235, autoThresh + (Number(threshOffset) || 0)));
    const bin = binarizeSignal(gray, work.width, work.height, usedThresh, doClose !== false);
    const res = readSevenSegment(bin, work.width, work.height);

    return {
      result: res,
      width: work.width,
      height: work.height,
      binary: res ? res.binary : bin,
      autoThresh,
      usedThresh,
      rawRange
    };
  }

  function renderDebugPreview(pack) {
    if (!modalEl) return;
    const prev = modalEl.querySelector('#scale-debug-preview');
    if (!prev || !pack) return;
    prev.width = pack.width;
    prev.height = pack.height;
    const ctx = prev.getContext('2d');
    const imgData = ctx.createImageData(pack.width, pack.height);
    const d = imgData.data;
    const bin = pack.binary;
    for (let p = 0, i = 0; p < bin.length; p++, i += 4) {
      // Crisp high-contrast black digits on white canvas for easy visual inspection
      const v = bin[p] ? 15 : 250;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);

    // Draw green boxes + decoded labels on top so user immediately verifies alignment
    if (pack.result && Array.isArray(pack.result.boxes)) {
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = Math.max(1.5, pack.height * 0.015);
      ctx.font = 'bold ' + Math.max(11, Math.round(pack.height * 0.14)) + 'px sans-serif';
      ctx.fillStyle = '#15803d';
      pack.result.boxes.forEach((b) => {
        ctx.strokeRect(b.x0, b.y0, b.bw, b.bh);
        ctx.fillText(b.ch, b.x0, Math.max(12, b.y0 - 3));
      });
    }
  }

  // Build crisp inverted canvas for Tesseract backup OCR from binary mask
  function binaryToTesseractCanvas(pack) {
    const out = document.createElement('canvas');
    const scale = Math.max(1, Math.min(2.2, 820 / Math.max(1, pack.width)));
    out.width = Math.round(pack.width * scale);
    out.height = Math.round(pack.height * scale);
    const tmp = document.createElement('canvas');
    tmp.width = pack.width;
    tmp.height = pack.height;
    const tctx = tmp.getContext('2d');
    const imgData = tctx.createImageData(pack.width, pack.height);
    const d = imgData.data;
    const bin = pack.binary;
    for (let p = 0, i = 0; p < bin.length; p++, i += 4) {
      const v = bin[p] ? 0 : 255; // black digits on white background
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    tctx.putImageData(imgData, 0, 0);
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, out.width, out.height);
    return out;
  }

  // ==================== VOICE PARSER (GU / HI / HINGLISH / EN) ====================
  const WORD_NUMS = {
    'શૂન્ય': 0, 'ઝીરો': 0, 'शून्य': 0, 'जीरो': 0, 'zero': 0,
    'એક': 1, 'एक': 1, 'one': 1, 'ek': 1,
    'બે': 2, 'दो': 2, 'two': 2, 'do': 2, 'be': 2,
    'ત્રણ': 3, 'तीन': 3, 'three': 3, 'teen': 3, 'tran': 3,
    'ચાર': 4, 'चार': 4, 'four': 4, 'char': 4,
    'પાંચ': 5, 'पांच': 5, 'पाँच': 5, 'five': 5, 'panch': 5, 'paanch': 5,
    'છ': 6, 'छह': 6, 'छः': 6, 'छ': 6, 'six': 6, 'chha': 6, 'che': 6,
    'સાત': 7, 'सात': 7, 'seven': 7, 'saat': 7, 'sat': 7,
    'આઠ': 8, 'आठ': 8, 'eight': 8, 'aath': 8, 'ath': 8,
    'નવ': 9, 'नौ': 9, 'nine': 9, 'nav': 9, 'nau': 9,
    'દસ': 10, 'दस': 10, 'ten': 10, 'das': 10,
    'અગિયાર': 11, 'ग्यारह': 11, 'eleven': 11, 'gyarah': 11, 'agiyar': 11,
    'બાર': 12, 'बारह': 12, 'twelve': 12, 'barah': 12,
    'તેર': 13, 'तेरह': 13, 'thirteen': 13, 'terah': 13,
    'ચૌદ': 14, 'चौदह': 14, 'fourteen': 14, 'chaudah': 14,
    'પંદર': 15, 'पंद्रह': 15, 'fifteen': 15, 'pandrah': 15, 'pandar': 15,
    'સોળ': 16, 'सोलह': 16, 'sixteen': 16, 'solah': 16,
    'સત્તર': 17, 'सत्रह': 17, 'seventeen': 17, 'satrah': 17,
    'અઢાર': 18, 'अठारह': 18, 'eighteen': 18, 'atharah': 18,
    'ઓગણીસ': 19, 'उन्नीस': 19, 'nineteen': 19,
    'વીસ': 20, 'बीस': 20, 'twenty': 20, 'bees': 20, 'vis': 20,
    'પચ્ચીસ': 25, 'पच्चीस': 25, 'pachchis': 25,
    'ત્રીસ': 30, 'तीस': 30, 'thirty': 30, 'tees': 30,
    'ચાલીસ': 40, 'चालीस': 40, 'forty': 40, 'chalis': 40,
    'પચાસ': 50, 'पचास': 50, 'fifty': 50, 'pachas': 50
  };

  function replaceNumberWords(text) {
    let out = ' ' + text + ' ';
    const keys = Object.keys(WORD_NUMS).sort((a, b) => b.length - a.length);
    keys.forEach((k) => {
      const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp('(^|[\\s,.;:!?])' + escaped + '(?=$|[\\s,.;:!?])', 'gi');
      out = out.replace(re, (_, p1) => p1 + String(WORD_NUMS[k]));
    });
    return out.trim();
  }

  function parseSpokenWeight(rawTranscript) {
    if (!rawTranscript) return null;
    let t = normalizeIndicDigits(String(rawTranscript).toLowerCase().trim());
    t = t.replace(/[,]/g, '.');

    if (/અઢી|अढ़ाई|अढाई|ढाई|dhai|adhi/.test(t)) return 2.5;
    if (/દોઢ|डेढ़|डेढ|dedh|dodh/.test(t)) return 1.5;

    t = t.replace(/\s*(પોઇન્ટ|પોઈન્ટ|પૉઇન્ટ|दशमलव|पॉइंट|पॉइन्ट|point|dot)\s*/gi, '.');
    t = replaceNumberWords(t);

    let m = t.match(/(?:સવા|सवा|sava|sawa)\s*(\d+)/i);
    if (m) return round3(Number(m[1]) + 0.25);

    m = t.match(/(?:સાડા|સાઢા|સાડે|साढ़े|साढे|साडे|sade|saade|sadha)\s*(\d+)/i);
    if (m) return round3(Number(m[1]) + 0.5);

    m = t.match(/(?:પોણા|પોણો|पौने|पौना|paune|pona)\s*(\d+)/i);
    if (m) return Math.max(0.25, round3(Number(m[1]) - 0.25));

    m = t.match(/(\d+(?:\.\d+)?)\s*(?:કિલોગ્રામ|કિલો|किलोग्राम|किलो|kilo|kg)\s*(?:અને|और|and)?\s*(\d{1,3})\s*(?:ગ્રામ|ग्राम|gram|gm|g)/i);
    if (m) return round3(Number(m[1]) + Number(m[2]) / 1000);

    m = t.match(/(\d+)\s*(?:કિલો|किलो|kilo|kg)?\s*(?:અડધો|અડધું|आधा|aadha|half)/i);
    if (m) return round3(Number(m[1]) + 0.5);

    if (/અડધો|અડધું|आधा|aadha|half/.test(t)) return 0.5;

    m = t.match(/(\d{1,4})\s*(?:ગ્રામ|ग्राम|gram|gm|g)(?=$|[\s,.!?])/i);
    if (m) return round3(Number(m[1]) / 1000);

    const compact = t
      .replace(/\.\s+/g, '.')
      .replace(/\s+\./g, '.')
      .replace(/(\d+\.\d)\s+(\d)(?=$|[\s,.!?])/g, '$1$2');
    m = compact.match(/(\d+(?:\.\d{1,3})?)/);
    if (m) {
      const val = round3(parseFloat(m[1]));
      if (Number.isFinite(val) && val > 0 && val <= 999) return val;
    }
    return null;
  }

  function getVoiceLang() {
    try {
      const saved = localStorage.getItem(VOICE_LANG_KEY);
      if (saved === 'hi-IN' || saved === 'en-IN' || saved === 'gu-IN') return saved;
    } catch (e) {}
    return 'gu-IN';
  }

  function setVoiceLang(lang) {
    try { localStorage.setItem(VOICE_LANG_KEY, lang); } catch (e) {}
  }

  // ==================== CAMERA MODAL UI ====================
  function stopCamera() {
    if (activeStream) {
      try { activeStream.getTracks().forEach((tr) => tr.stop()); } catch (e) {}
      activeStream = null;
    }
    activeVideoTrack = null;
    torchSupported = false;
    torchOn = false;
    hardwareZoomSupported = false;
    const vid = modalEl && modalEl.querySelector('#scale-video');
    if (vid) {
      vid.srcObject = null;
      vid.style.transform = '';
    }
    const torchBtn = modalEl && modalEl.querySelector('#scale-torch-btn');
    if (torchBtn) {
      torchBtn.classList.add('hidden');
      torchBtn.classList.remove('active');
    }
  }

  function applyZoom(val) {
    currentZoom = Math.max(1, Math.min(3, Number(val) || 1));
    if (!modalEl) return;
    const lbl = modalEl.querySelector('#scale-zoom-label');
    if (lbl) lbl.textContent = currentZoom.toFixed(1) + '×';
    const vid = modalEl.querySelector('#scale-video');
    if (activeVideoTrack && hardwareZoomSupported) {
      activeVideoTrack.applyConstraints({ advanced: [{ zoom: currentZoom }] }).catch(() => {});
      if (vid) vid.style.transform = '';
    } else if (vid) {
      vid.style.transform = 'scale(' + currentZoom + ')';
    }
  }

  function syncModeChips() {
    if (!modalEl) return;
    const m = getScaleMode();
    modalEl.querySelectorAll('[data-scale-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-scale-mode') === m);
    });
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.id = 'scale-scan-modal';
    modalEl.className = 'modal-backdrop hidden';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-label', 'વજન કાંટો સ્કેન કરો');
    modalEl.innerHTML =
      '<div class="bg-[var(--card)] border border-[var(--border)] rounded-2xl w-full max-w-md p-4 sm:p-5 shadow-xl space-y-3" style="max-height:94vh;overflow-y:auto;">' +
      '  <div class="flex items-center justify-between gap-2">' +
      '    <div>' +
      '      <h3 class="text-base font-bold text-[var(--foreground)]">📷 વજન કાંટો સ્કેન (7-Segment)</h3>' +
      '      <p class="text-xs text-[var(--muted-foreground)]">કાંટાનો નંબર લીલા બોક્સની બરાબર વચ્ચે રાખો</p>' +
      '    </div>' +
      '    <button type="button" id="scale-modal-close" class="app-btn-ghost" aria-label="બંધ કરો">✕</button>' +
      '  </div>' +
      '  <div class="scale-mode-bar" role="group" aria-label="ડિસ્પ્લે રંગ">' +
      '    <button type="button" class="scale-mode-chip" data-scale-mode="red">🔴 લાલ LED</button>' +
      '    <button type="button" class="scale-mode-chip" data-scale-mode="green">🟢 લીલો LED</button>' +
      '    <button type="button" class="scale-mode-chip" data-scale-mode="lcd">⬛ LCD</button>' +
      '    <button type="button" id="scale-torch-btn" class="scale-mode-chip hidden" aria-label="લાઇટ">🔦 લાઇટ</button>' +
      '  </div>' +
      '  <div id="scale-viewport" class="scan-viewport">' +
      '    <video id="scale-video" autoplay playsinline muted></video>' +
      '    <img id="scale-preview-img" class="hidden" alt="સ્કેન ફોટો" />' +
      '    <div class="scan-guide-box" id="scale-guide-box"><span>અહીં નંબર રાખો</span></div>' +
      '  </div>' +
      '  <div class="scale-zoom-row" id="scale-zoom-row">' +
      '    <span class="text-xs font-bold text-[var(--muted-foreground)] whitespace-nowrap">🔍 ઝૂમ: <strong id="scale-zoom-label" class="text-[var(--foreground)] tabular-nums">1.0×</strong></span>' +
      '    <input id="scale-zoom-range" type="range" min="1" max="3" step="0.1" value="1" class="flex-1 accent-[var(--primary)]" />' +
      '  </div>' +
      '  <canvas id="scale-canvas" class="hidden"></canvas>' +
      '  <div id="scale-status" class="text-xs font-semibold text-center text-[var(--muted-foreground)]">કેમેરો શરૂ થઈ રહ્યો છે...</div>' +
      '  <div class="grid grid-cols-2 gap-2">' +
      '    <button type="button" id="scale-capture-btn" class="app-btn-primary text-sm" style="min-height:44px;">📸 ફોટો લો &amp; વાંચો</button>' +
      '    <label class="app-btn-secondary text-sm cursor-pointer" style="min-height:44px;">' +
      '      🖼️ ગેલેરી / ફોટો' +
      '      <input id="scale-file-input" type="file" accept="image/*" class="hidden" />' +
      '    </label>' +
      '  </div>' +
      '  <div id="scale-result-box" class="hidden rounded-xl surface-muted border border-[var(--border)] p-3 space-y-2.5">' +
      '    <div class="flex items-center justify-between gap-2">' +
      '      <span class="text-xs font-bold text-[var(--foreground)]">કેમેરાએ વાંચેલો ભાગ (B&amp;W):</span>' +
      '      <button type="button" id="scale-run-ocr-btn" class="qty-chip" style="min-height:28px;font-size:0.7rem;">🔄 OCR થી તપાસો</button>' +
      '    </div>' +
      '    <canvas id="scale-debug-preview" class="scale-debug-canvas"></canvas>' +
      '    <div class="flex items-center gap-2">' +
      '      <span class="text-[11px] font-bold text-[var(--muted-foreground)] whitespace-nowrap">સાફ કરો:</span>' +
      '      <input id="scale-thresh-range" type="range" min="-55" max="55" step="5" value="0" class="flex-1 accent-[var(--primary)]" />' +
      '      <button type="button" id="scale-thresh-reset" class="qty-chip" style="min-height:26px;font-size:0.68rem;">ઓટો</button>' +
      '    </div>' +
      '    <div id="scale-candidates" class="flex flex-wrap gap-1.5"></div>' +
      '    <div class="flex items-center gap-2">' +
      '      <input id="scale-detected-input" type="number" inputmode="decimal" min="0" step="0.01" class="app-input app-input-lg tabular-nums flex-1" placeholder="દા.ત. 11.25" />' +
      '      <button type="button" id="scale-apply-btn" class="app-btn-primary shrink-0" style="min-height:54px;padding:0.5rem 1rem;">✓ વજન મૂકો</button>' +
      '    </div>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(modalEl);

    const closeModal = () => {
      stopCamera();
      modalEl.classList.add('hidden');
      activeApplyFn = null;
      lastRawCropCanvas = null;
    };

    modalEl.querySelector('#scale-modal-close').addEventListener('click', closeModal);
    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) closeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modalEl.classList.contains('hidden')) closeModal(); });

    modalEl.querySelectorAll('[data-scale-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setScaleMode(btn.getAttribute('data-scale-mode'));
        syncModeChips();
        if (lastRawCropCanvas) {
          analyzeRawCrop(lastRawCropCanvas, { allowOcrFallback: false });
        }
      });
    });

    modalEl.querySelector('#scale-torch-btn').addEventListener('click', async () => {
      if (!activeVideoTrack || !torchSupported) return;
      torchOn = !torchOn;
      try {
        await activeVideoTrack.applyConstraints({ advanced: [{ torch: torchOn }] });
        modalEl.querySelector('#scale-torch-btn').classList.toggle('active', torchOn);
      } catch (e) {
        torchOn = false;
      }
    });

    modalEl.querySelector('#scale-zoom-range').addEventListener('input', (e) => {
      applyZoom(e.target.value);
    });

    modalEl.querySelector('#scale-thresh-range').addEventListener('input', () => {
      if (lastRawCropCanvas) analyzeRawCrop(lastRawCropCanvas, { allowOcrFallback: false });
    });
    modalEl.querySelector('#scale-thresh-reset').addEventListener('click', () => {
      modalEl.querySelector('#scale-thresh-range').value = '0';
      if (lastRawCropCanvas) analyzeRawCrop(lastRawCropCanvas, { allowOcrFallback: false });
    });

    modalEl.querySelector('#scale-run-ocr-btn').addEventListener('click', () => {
      if (lastRawCropCanvas) runBackupTesseract(lastRawCropCanvas);
    });

    modalEl.querySelector('#scale-capture-btn').addEventListener('click', () => captureFromVideo());
    modalEl.querySelector('#scale-file-input').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) processImageFile(file);
      e.target.value = '';
    });
    modalEl.querySelector('#scale-apply-btn').addEventListener('click', () => {
      const valStr = modalEl.querySelector('#scale-detected-input').value.trim();
      const num = round3(parseFloat(valStr));
      if (!Number.isFinite(num) || num <= 0) {
        setStatus('કૃપા કરીને સાચું વજન લખો (0 થી વધારે).', true);
        return;
      }
      if (typeof activeApplyFn === 'function') activeApplyFn(String(num), 'scan');
      closeModal();
    });
    modalEl.querySelector('#scale-candidates').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-scan-cand]');
      if (!chip) return;
      modalEl.querySelector('#scale-detected-input').value = chip.getAttribute('data-scan-cand');
    });

    syncModeChips();
    return modalEl;
  }

  function setStatus(msg, isError) {
    if (!modalEl) return;
    const el = modalEl.querySelector('#scale-status');
    el.textContent = msg;
    el.style.color = isError ? 'var(--error)' : 'var(--muted-foreground)';
  }

  function addCandidateChip(vals, num, label) {
    if (!Number.isFinite(num) || num <= 0 || num > 999) return;
    const key = String(round3(num));
    if (!vals.some((x) => x.key === key)) {
      vals.push({ key, val: round3(num), label: label || (key + ' કિલો') });
    }
  }

  function renderCandidateChips(vals) {
    const wrap = modalEl.querySelector('#scale-candidates');
    wrap.innerHTML = vals.slice(0, 6).map((c) =>
      '<button type="button" class="qty-chip tabular-nums" data-scan-cand="' + c.val + '">' + c.label + '</button>'
    ).join('');
  }

  async function runBackupTesseract(rawCanvas) {
    const mode = getScaleMode();
    const threshOffset = Number(modalEl.querySelector('#scale-thresh-range').value) || 0;
    const pack = runSevenSegOnCanvas(rawCanvas, mode, threshOffset, true);
    const ocrBtn = modalEl.querySelector('#scale-run-ocr-btn');
    const detInput = modalEl.querySelector('#scale-detected-input');
    ocrBtn.disabled = true;
    try {
      const worker = await getOcrWorker((msg) => setStatus(msg, false));
      const cands = [];
      if (pack.result) addCandidateChip(cands, pack.result.value, '7-Seg: ' + pack.result.value);

      const tCanvas = binaryToTesseractCanvas(pack);
      const r1 = await worker.recognize(tCanvas);
      extractWeightCandidates(r1 && r1.data && r1.data.text).forEach((v) => addCandidateChip(cands, v, 'OCR: ' + v));

      if (cands.length === 0) {
        // One more luminance pass for amber/white LEDs
        const packL = runSevenSegOnCanvas(rawCanvas, 'luma', 0, true);
        const r2 = await worker.recognize(binaryToTesseractCanvas(packL));
        extractWeightCandidates(r2 && r2.data && r2.data.text).forEach((v) => addCandidateChip(cands, v, 'OCR: ' + v));
      }

      if (cands.length > 0) {
        if (!detInput.value) detInput.value = String(cands[0].val);
        renderCandidateChips(cands);
        setStatus('✓ ચકાસીને નીચેથી સાચો નંબર પસંદ કરો અને "✓ વજન મૂકો" દબાવો.', false);
      } else {
        setStatus('નંબર સાફ ન મળ્યો — ઉપરનું "સાફ કરો" સ્લાઇડર ખસેડો અથવા જાતે લખો.', true);
      }
    } catch (err) {
      setStatus((err && err.message) ? err.message : 'OCR માં ભૂલ આવી — નીચે જાતે લખો.', true);
    } finally {
      ocrBtn.disabled = false;
    }
  }

  async function analyzeRawCrop(rawCanvas, opts) {
    const allowOcrFallback = !opts || opts.allowOcrFallback !== false;
    const resBox = modalEl.querySelector('#scale-result-box');
    const detInput = modalEl.querySelector('#scale-detected-input');
    const threshOffset = Number(modalEl.querySelector('#scale-thresh-range').value) || 0;
    const mode = getScaleMode();

    resBox.classList.remove('hidden');

    // Run 7-Segment engine on chosen display color mode (+ fallback luminance if color is weak)
    let pack = runSevenSegOnCanvas(rawCanvas, mode, threshOffset, true);
    const cands = [];
    if (pack.result) {
      addCandidateChip(cands, pack.result.value, '7-Seg: ' + pack.result.value);
    }

    // If primary mode got low contrast or no result, try luminance pass automatically
    if ((!pack.result || pack.result.confidence < 0.72) && mode !== 'lcd') {
      const alt = runSevenSegOnCanvas(rawCanvas, 'luma', threshOffset, true);
      if (alt.result && (!pack.result || alt.result.confidence > pack.result.confidence + 0.05)) {
        pack = alt;
        addCandidateChip(cands, alt.result.value, '7-Seg: ' + alt.result.value);
      }
    }

    renderDebugPreview(pack);
    renderCandidateChips(cands);

    if (pack.result && pack.result.confidence >= 0.78) {
      detInput.value = String(pack.result.value);
      setStatus('✓ 7-Segment મળ્યું: ' + pack.result.value + ' — B&W ફોટો જોઈને "✓ વજન મૂકો" દબાવો.', false);
      detInput.focus();
      return;
    }

    if (pack.result) {
      detInput.value = String(pack.result.value);
      setStatus('⚠ અંદાજિત મળ્યું: ' + pack.result.value + ' — સાફ ન હોય તો "સાફ કરો" સ્લાઇડર ખસેડો.', false);
    } else {
      detInput.value = '';
      setStatus('7-Segment સાફ દેખાયું નહીં — ઉપર રંગ મોડ બદલો / "સાફ કરો" સ્લાઇડર ખસેડો.', true);
    }

    if (allowOcrFallback) {
      await runBackupTesseract(rawCanvas);
    }
  }

  async function captureFromVideo() {
    const vid = modalEl.querySelector('#scale-video');
    const vp = modalEl.querySelector('#scale-viewport');
    const box = modalEl.querySelector('#scale-guide-box');
    if (!vid || !vid.videoWidth || !vid.videoHeight) {
      setStatus('કેમેરો હજુ શરૂ થયો નથી. "🖼️ ગેલેરી / ફોટો" વાપરી શકો છો.', true);
      return;
    }

    const vpRect = vp.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const rel = {
      x: boxRect.left - vpRect.left,
      y: boxRect.top - vpRect.top,
      w: boxRect.width,
      h: boxRect.height
    };
    const cssZoom = (activeVideoTrack && hardwareZoomSupported) ? 1 : currentZoom;
    const cropRect = computeCoverCropRect(vid.videoWidth, vid.videoHeight, vpRect.width, vpRect.height, rel, cssZoom);

    const crop = modalEl.querySelector('#scale-canvas');
    crop.width = cropRect.sw;
    crop.height = cropRect.sh;
    crop.getContext('2d').drawImage(vid, cropRect.sx, cropRect.sy, cropRect.sw, cropRect.sh, 0, 0, cropRect.sw, cropRect.sh);

    lastRawCropCanvas = crop;
    modalEl.querySelector('#scale-thresh-range').value = '0';
    await analyzeRawCrop(crop, { allowOcrFallback: true });
  }

  function processImageFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        stopCamera();
        const vid = modalEl.querySelector('#scale-video');
        const prev = modalEl.querySelector('#scale-preview-img');
        const zRow = modalEl.querySelector('#scale-zoom-row');
        vid.classList.add('hidden');
        if (zRow) zRow.classList.add('hidden');
        prev.src = img.src;
        prev.classList.remove('hidden');

        // Crop center horizontal strip matching guide box proportions
        const cw = Math.round(img.width * 0.86);
        const ch = Math.round(img.height * 0.42);
        const sx = Math.round((img.width - cw) / 2);
        const sy = Math.round((img.height - ch) / 2);
        const crop = modalEl.querySelector('#scale-canvas');
        crop.width = Math.max(1, cw);
        crop.height = Math.max(1, ch);
        crop.getContext('2d').drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);

        lastRawCropCanvas = crop;
        modalEl.querySelector('#scale-thresh-range').value = '0';
        await analyzeRawCrop(crop, { allowOcrFallback: true });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function openScanner(onApply) {
    activeApplyFn = onApply;
    lastRawCropCanvas = null;
    currentZoom = 1;
    const m = ensureModal();
    syncModeChips();
    m.classList.remove('hidden');
    m.querySelector('#scale-result-box').classList.add('hidden');
    m.querySelector('#scale-preview-img').classList.add('hidden');
    m.querySelector('#scale-video').classList.remove('hidden');
    m.querySelector('#scale-zoom-row').classList.remove('hidden');
    m.querySelector('#scale-zoom-range').value = '1';
    m.querySelector('#scale-zoom-label').textContent = '1.0×';
    m.querySelector('#scale-thresh-range').value = '0';
    m.querySelector('#scale-detected-input').value = '';
    m.querySelector('#scale-candidates').innerHTML = '';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('સીધો કેમેરો ઉપલબ્ધ નથી. "🖼️ ગેલેરી / ફોટો" બટન દબાવીને ફોટો લો.', true);
      return;
    }
    setStatus('કેમેરો શરૂ થઈ રહ્યો છે...', false);
    try {
      activeStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      const vid = m.querySelector('#scale-video');
      vid.srcObject = activeStream;
      await vid.play().catch(() => {});

      activeVideoTrack = activeStream.getVideoTracks()[0] || null;
      const caps = (activeVideoTrack && activeVideoTrack.getCapabilities) ? activeVideoTrack.getCapabilities() : {};
      torchSupported = Boolean(caps && caps.torch);
      hardwareZoomSupported = Boolean(caps && caps.zoom && caps.zoom.max > 1);
      const torchBtn = m.querySelector('#scale-torch-btn');
      if (torchBtn) torchBtn.classList.toggle('hidden', !torchSupported);

      setStatus('નંબર લીલા બોક્સમાં રાખો — જરૂર પડે તો ઝૂમ કરો અને "📸 ફોટો લો & વાંચો" દબાવો.', false);
    } catch (err) {
      setStatus('કેમેરાની પરવાનગી નથી મળી — "🖼️ ગેલેરી / ફોટો" બટનથી સીધો ફોટો લો.', true);
    }
  }

  // ==================== VOICE INPUT ====================
  function stopVoice() {
    if (recognition) {
      try { recognition.abort(); } catch (e) {}
      recognition = null;
    }
    if (activeRowBtn) {
      activeRowBtn.classList.remove('listening');
      activeRowBtn.innerHTML = '🎤 બોલો';
      activeRowBtn = null;
    }
  }

  function startVoice(btnEl, onApply, onToast) {
    const notify = typeof onToast === 'function' ? onToast : () => {};
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      notify('આ બ્રાઉઝરમાં બોલીને વજન સપોર્ટ નથી — Android Chrome વાપરો અથવા કીબોર્ડનો 🎤 વાપરો.');
      return;
    }
    if (activeRowBtn === btnEl && recognition) {
      stopVoice();
      return;
    }
    stopVoice();

    const rec = new SpeechRec();
    recognition = rec;
    activeRowBtn = btnEl;
    rec.lang = getVoiceLang();
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    rec.continuous = false;

    btnEl.classList.add('listening');
    btnEl.innerHTML = '🔴 સાંભળી રહ્યું...';
    notify('🎤 બોલો... (દા.ત. "11 પોઇન્ટ 2", "5 કિલો 250 ગ્રામ", "અઢી કિલો")');

    rec.onresult = (event) => {
      const results = event.results && event.results[0];
      if (!results) return;
      let parsed = null;
      let bestText = '';
      for (let i = 0; i < results.length; i++) {
        const txt = (results[i] && results[i].transcript) ? results[i].transcript.trim() : '';
        if (!bestText) bestText = txt;
        const p = parseSpokenWeight(txt);
        if (p !== null && p > 0) {
          parsed = p;
          bestText = txt;
          break;
        }
      }
      if (parsed !== null && parsed > 0) {
        onApply(String(parsed), 'voice', bestText);
        notify('🎤 સાંભળ્યું: "' + bestText + '" → ' + parsed + ' કિલો');
      } else {
        notify('વજન સમજાયું નહીં ("' + bestText + '"). ફરી બોલો — દા.ત. "11 પોઇન્ટ 2"');
      }
    };
    rec.onerror = (ev) => {
      if (ev && ev.error === 'not-allowed') {
        notify('માઇક્રોફોનની પરવાનગી આપો (Allow Mic) અને ફરી પ્રયાસ કરો.');
      } else if (ev && ev.error === 'no-speech') {
        notify('કોઈ અવાજ સંભળાયો નહીં — ફરી "🎤 બોલો" દબાવો.');
      } else if (ev && ev.error !== 'aborted') {
        notify('અવાજ ઓળખવામાં ભૂલ — ફરી પ્રયાસ કરો.');
      }
    };
    rec.onend = () => {
      if (recognition === rec) stopVoice();
    };

    try {
      rec.start();
    } catch (e) {
      stopVoice();
      notify('માઇક્રોફોન શરૂ થઈ શક્યું નહીં — ફરી પ્રયાસ કરો.');
    }
  }

  window.MillWeightAssist = {
    openScanner,
    startVoice,
    stopVoice,
    getVoiceLang,
    setVoiceLang,
    getScaleMode,
    setScaleMode,
    parseSpokenWeight,
    extractWeightCandidates,
    computeCoverCropRect,
    extractSignal,
    computeOtsuThreshold,
    binarizeSignal,
    readSevenSegment
  };
})();
