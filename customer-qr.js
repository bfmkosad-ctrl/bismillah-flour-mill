/* ==========================================================================
   બિસ્મિલ્લાહ ફ્લોર મિલ — Digital Customer QR Card Helper
   - Pure-JS ISO 18004 QR Code Generator (Byte mode, EC L, Versions 1..10)
   - Compact payload format: BFM1|C|<code>|<phone>  OR  BFM1|P|<phone>|[name]
   - 100% local in browser — zero extra Firestore rules or database reads
   ========================================================================== */

(function () {
  'use strict';

  const QR = (function () {
    const VERSIONS = [
      null,
      { size: 21, total: 26, ecPerBlock: 7, blocks: [19], align: [] },
      { size: 25, total: 44, ecPerBlock: 10, blocks: [34], align: [6, 18] },
      { size: 29, total: 70, ecPerBlock: 15, blocks: [55], align: [6, 22] },
      { size: 33, total: 100, ecPerBlock: 20, blocks: [80], align: [6, 26] },
      { size: 37, total: 134, ecPerBlock: 26, blocks: [108], align: [6, 30] },
      { size: 41, total: 172, ecPerBlock: 18, blocks: [68, 68], align: [6, 34] },
      { size: 45, total: 196, ecPerBlock: 20, blocks: [78, 78], align: [6, 22, 38] },
      { size: 49, total: 242, ecPerBlock: 24, blocks: [97, 97], align: [6, 24, 42] },
      { size: 53, total: 292, ecPerBlock: 30, blocks: [116, 116], align: [6, 26, 46] },
      { size: 57, total: 346, ecPerBlock: 18, blocks: [68, 68, 69, 69], align: [6, 28, 50] }
    ];

    const EXP = new Array(512);
    const LOG = new Array(256).fill(0);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 256) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

    function gfMul(a, b) {
      return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
    }

    function rsGenPoly(deg) {
      let poly = [1];
      for (let i = 0; i < deg; i++) {
        const next = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j++) {
          next[j] ^= poly[j];
          next[j + 1] ^= gfMul(poly[j], EXP[i]);
        }
        poly = next;
      }
      return poly;
    }

    function rsEncode(data, ecLen) {
      const gen = rsGenPoly(ecLen);
      const msg = data.concat(new Array(ecLen).fill(0));
      for (let i = 0; i < data.length; i++) {
        const coef = msg[i];
        if (coef === 0) continue;
        for (let j = 0; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
      return msg.slice(data.length);
    }

    function bchFormat(formatBits) {
      let d = formatBits << 10;
      const g = 0x537;
      for (let i = 14; i >= 10; i--) {
        if ((d >> i) & 1) d ^= (g << (i - 10));
      }
      return ((formatBits << 10) | d) ^ 0x5412;
    }

    function bchVersion(ver) {
      let d = ver << 12;
      const g = 0x1f25;
      for (let i = 17; i >= 12; i--) {
        if ((d >> i) & 1) d ^= (g << (i - 12));
      }
      return (ver << 12) | d;
    }

    function makeMatrix(text) {
      const bytes = Array.from(new TextEncoder().encode(String(text || '')));
      let ver = 1;
      while (ver < VERSIONS.length) {
        const ccLen = ver <= 9 ? 8 : 16;
        const totalData = VERSIONS[ver].blocks.reduce((s, b) => s + b, 0);
        if (4 + ccLen + bytes.length * 8 <= totalData * 8) break;
        ver++;
      }
      if (ver >= VERSIONS.length) return null;

      const info = VERSIONS[ver];
      const size = info.size;
      const totalData = info.blocks.reduce((s, b) => s + b, 0);
      const bits = [];
      const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
      };

      pushBits(4, 4);
      pushBits(bytes.length, ver <= 9 ? 8 : 16);
      bytes.forEach((b) => pushBits(b, 8));
      pushBits(0, Math.min(4, totalData * 8 - bits.length));
      while (bits.length % 8 !== 0) bits.push(0);

      const codewords = [];
      for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
        codewords.push(byte);
      }
      let padToggle = true;
      while (codewords.length < totalData) {
        codewords.push(padToggle ? 0xec : 0x11);
        padToggle = !padToggle;
      }

      const dataBlocks = [];
      const ecBlocks = [];
      let offset = 0;
      for (const blen of info.blocks) {
        const blk = codewords.slice(offset, offset + blen);
        offset += blen;
        dataBlocks.push(blk);
        ecBlocks.push(rsEncode(blk, info.ecPerBlock));
      }
      const finalBytes = [];
      const maxDataLen = Math.max(...info.blocks);
      for (let i = 0; i < maxDataLen; i++) {
        for (const blk of dataBlocks) if (i < blk.length) finalBytes.push(blk[i]);
      }
      for (let i = 0; i < info.ecPerBlock; i++) {
        for (const ec of ecBlocks) finalBytes.push(ec[i]);
      }
      const finalBits = [];
      finalBytes.forEach((b) => {
        for (let i = 7; i >= 0; i--) finalBits.push((b >> i) & 1);
      });

      const mat = Array.from({ length: size }, () => new Array(size).fill(0));
      const res = Array.from({ length: size }, () => new Array(size).fill(false));
      const setMod = (r, c, v, isRes = true) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        mat[r][c] = v ? 1 : 0;
        if (isRes) res[r][c] = true;
      };

      const drawFinder = (r0, c0) => {
        for (let r = -1; r <= 7; r++) {
          for (let c = -1; c <= 7; c++) {
            const rr = r0 + r, cc = c0 + c;
            if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
            const onBorder = (r === -1 || r === 7 || c === -1 || c === 7);
            const onOuter = (r === 0 || r === 6 || c === 0 || c === 6);
            const inInner = (r >= 2 && r <= 4 && c >= 2 && c <= 4);
            setMod(rr, cc, !onBorder && (onOuter || inInner), true);
          }
        }
      };
      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);

      for (let i = 8; i < size - 8; i++) {
        setMod(6, i, i % 2 === 0, true);
        setMod(i, 6, i % 2 === 0, true);
      }

      if (info.align.length) {
        for (const ar of info.align) {
          for (const ac of info.align) {
            if (res[ar][ac]) continue;
            for (let dr = -2; dr <= 2; dr++) {
              for (let dc = -2; dc <= 2; dc++) {
                setMod(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1, true);
              }
            }
          }
        }
      }

      setMod(size - 8, 8, 1, true);

      for (let i = 0; i < 9; i++) {
        if (!res[8][i]) setMod(8, i, 0, true);
        if (!res[i][8]) setMod(i, 8, 0, true);
      }
      for (let i = size - 8; i < size; i++) {
        if (!res[8][i]) setMod(8, i, 0, true);
      }
      for (let i = size - 7; i < size; i++) {
        if (!res[i][8]) setMod(i, 8, 0, true);
      }

      if (ver >= 7) {
        const vb = bchVersion(ver);
        for (let i = 0; i < 18; i++) {
          const bit = (vb >> i) & 1;
          const r = Math.floor(i / 3);
          const c = size - 11 + (i % 3);
          setMod(r, c, bit, true);
          setMod(c, r, bit, true);
        }
      }

      let bitIdx = 0;
      let up = true;
      for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < size; step++) {
          const r = up ? (size - 1 - step) : step;
          for (let dc = 0; dc < 2; dc++) {
            const c = col - dc;
            if (res[r][c]) continue;
            const b = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
            mat[r][c] = b ^ (((r + c) % 2 === 0) ? 1 : 0);
          }
        }
        up = !up;
      }

      const fmt = bchFormat((1 << 3) | 0);
      const tlCoords = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
      ];
      const splitCoords = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
        [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
      ];
      for (let i = 0; i < 15; i++) {
        const bit = (fmt >> (14 - i)) & 1;
        mat[tlCoords[i][0]][tlCoords[i][1]] = bit;
        mat[splitCoords[i][0]][splitCoords[i][1]] = bit;
      }
      return mat;
    }

    function toSvg(text, px) {
      const sizePx = Number(px) || 200;
      const mat = makeMatrix(text);
      if (!mat) return '';
      const n = mat.length;
      const q = 4; // ISO standard 4-module quiet zone for instant camera scan
      const total = n + q * 2;
      let paths = '';
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (mat[r][c]) paths += 'M' + (c + q) + ',' + (r + q) + 'h1v1h-1z';
        }
      }
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" width="' + sizePx + '" height="' + sizePx + '" shape-rendering="crispEdges" role="img" aria-label="Customer QR Code"><rect width="' + total + '" height="' + total + '" fill="#ffffff"/><path d="' + paths + '" fill="#000000"/></svg>';
    }

    return { toSvg, makeMatrix };
  })();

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

  function normalizePhone10(raw) {
    const digits = normalizeIndicDigits(raw).replace(/\D+/g, '');
    if (digits.length === 10) return digits;
    if (digits.length > 10) return digits.slice(-10);
    return '';
  }

  function normalizeCode(raw) {
    return normalizeIndicDigits(raw).replace(/\D+/g, '').slice(0, 6);
  }

  function cleanName(raw) {
    return String(raw || '')
      .replace(/[|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 36);
  }

  function formatPhonePretty(raw) {
    const p = normalizePhone10(raw);
    return p ? (p.slice(0, 5) + ' ' + p.slice(5)) : String(raw || '').trim();
  }

  function buildPayload(opts) {
    const o = opts || {};
    const code = normalizeCode(o.code);
    const phone = normalizePhone10(o.phone);
    const name = cleanName(o.name);

    if (code) {
      return 'BFM1|C|' + code + '|' + phone;
    }
    if (phone) {
      return name ? ('BFM1|P|' + phone + '|' + name) : ('BFM1|P|' + phone);
    }
    return '';
  }

  function parsePayload(rawText) {
    const s = String(rawText || '').trim();
    if (!s) return null;

    if (s.startsWith('BFM1|')) {
      const parts = s.split('|');
      const kind = parts[1];
      if (kind === 'C') {
        const code = normalizeCode(parts[2] || '');
        const phone = normalizePhone10(parts[3] || '');
        if (!code && !phone) return null;
        return { kind: 'customer', code, phone, name: '' };
      }
      if (kind === 'P') {
        const phone = normalizePhone10(parts[2] || '');
        const name = cleanName(parts.slice(3).join(' '));
        if (!phone) return null;
        return { kind: 'phone', code: '', phone, name };
      }
      return null;
    }

    // Also support direct card URL pasted or encoded in a QR
    try {
      if (/^https?:\/\//i.test(s) && s.includes('card=')) {
        const u = new URL(s);
        const phone = normalizePhone10(u.searchParams.get('card') || '');
        const code = normalizeCode(u.searchParams.get('code') || '');
        if (phone || code) {
          return { kind: code ? 'customer' : 'phone', code, phone, name: '' };
        }
      }
    } catch (_) {}

    // Fallback: plain 10-digit Indian phone number QR
    const onlyDigits = normalizeIndicDigits(s).replace(/[\s\-+()]/g, '');
    if (/^(?:91)?[6-9]\d{9}$/.test(onlyDigits)) {
      return { kind: 'phone', code: '', phone: onlyDigits.slice(-10), name: '' };
    }

    return null;
  }

  function buildCardShareUrl(opts) {
    const o = opts || {};
    const phone = normalizePhone10(o.phone);
    const code = normalizeCode(o.code);
    let base = 'https://bfmkosad-ctrl.github.io/bismillah-flour-mill/track.html';
    try {
      if (typeof window !== 'undefined' && window.location && /^https?:/i.test(window.location.origin)) {
        base = window.location.origin + window.location.pathname.replace(/[^/]*$/, '') + 'track.html';
      }
    } catch (_) {}
    const params = new URLSearchParams();
    if (phone) params.set('card', phone);
    if (code) params.set('code', code);
    const qs = params.toString();
    return base + (qs ? ('?' + qs) : '') + '#my-qr-card';
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderCardCanvas(opts) {
    const o = opts || {};
    const payload = o.payload || buildPayload(o);
    const mat = QR.makeMatrix(payload);
    if (!mat) return null;

    const W = 640;
    const H = 860;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Outer background
    ctx.fillStyle = '#f3f6f2';
    ctx.fillRect(0, 0, W, H);

    // Card surface
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 28, 28, W - 56, H - 56, 36);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#cfe0d4';
    ctx.stroke();

    // Header band
    ctx.save();
    roundRect(ctx, 28, 28, W - 56, 152, 36);
    ctx.clip();
    ctx.fillStyle = '#1f5e3b';
    ctx.fillRect(28, 28, W - 56, 152);
    ctx.restore();
    // Square bottom edge of header band
    ctx.fillStyle = '#1f5e3b';
    ctx.fillRect(28, 130, W - 56, 50);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText(o.shopName || 'બિસ્મિલ્લાહ ફ્લોર મિલ', W / 2, 100);
    ctx.fillStyle = '#d7f3e3';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('ગ્રાહક QR કાર્ડ • બિલ માટે બતાવો', W / 2, 146);

    // Crisp pixel-aligned QR in center
    const n = mat.length;
    const qrArea = 410;
    const q = 4;
    const modSize = Math.floor(qrArea / (n + q * 2));
    const drawTotal = (n + q * 2) * modSize;
    const qrX = Math.floor((W - drawTotal) / 2);
    const qrY = 216;

    ctx.fillStyle = '#ffffff';
    roundRect(ctx, qrX - 18, qrY - 18, drawTotal + 36, drawTotal + 36, 22);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#d8e4dc';
    ctx.stroke();

    ctx.fillStyle = '#000000';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mat[r][c]) {
          ctx.fillRect(qrX + (c + q) * modSize, qrY + (r + q) * modSize, modSize, modSize);
        }
      }
    }

    // Customer details
    let y = qrY + drawTotal + 62;
    const displayName = cleanName(o.name);
    const prettyPhone = formatPhonePretty(o.phone);
    const code = normalizeCode(o.code);

    if (displayName) {
      ctx.fillStyle = '#15281c';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(displayName, W / 2, y);
      y += 46;
    }

    if (prettyPhone) {
      ctx.fillStyle = '#1f5e3b';
      ctx.font = 'bold 32px sans-serif';
      ctx.fillText('📞 ' + prettyPhone, W / 2, y);
      y += 44;
    }

    if (code) {
      ctx.fillStyle = '#e7f5ec';
      roundRect(ctx, W / 2 - 110, y - 28, 220, 42, 21);
      ctx.fill();
      ctx.fillStyle = '#1f5e3b';
      ctx.font = 'bold 23px sans-serif';
      ctx.fillText('ગ્રાહક કોડ: ' + code, W / 2, y + 1);
      y += 48;
    }

    ctx.fillStyle = '#5a6b60';
    ctx.font = '600 19px sans-serif';
    ctx.fillText('ચક્કી પર આવો ત્યારે આ કાર્ડ સ્કેન કરાવો — સીધું વજન થશે!', W / 2, H - 68);

    return canvas;
  }

  function downloadCardPng(opts, filename) {
    const canvas = renderCardCanvas(opts);
    if (!canvas) return false;
    const name = filename || ('bismillah-qr-' + (normalizePhone10(opts && opts.phone) || normalizeCode(opts && opts.code) || 'card') + '.png');
    try {
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    } catch (_) {
      return false;
    }
  }

  function shareCardPng(opts, filename) {
    return new Promise((resolve) => {
      const canvas = renderCardCanvas(opts);
      if (!canvas || !canvas.toBlob || !navigator.share) {
        resolve(downloadCardPng(opts, filename) ? 'downloaded' : 'failed');
        return;
      }
      const name = filename || ('bismillah-qr-' + (normalizePhone10(opts && opts.phone) || 'card') + '.png');
      canvas.toBlob(async (blob) => {
        if (!blob) {
          resolve(downloadCardPng(opts, filename) ? 'downloaded' : 'failed');
          return;
        }
        try {
          const file = new File([blob], name, { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
              title: 'બિસ્મિલ્લાહ ફ્લોર મિલ — ગ્રાહક QR કાર્ડ',
              text: 'ચક્કી પર આવો ત્યારે આ QR કાર્ડ બતાવો — સીધું વજન થશે!',
              files: [file]
            });
            resolve('shared');
            return;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            resolve('cancelled');
            return;
          }
        }
        resolve(downloadCardPng(opts, filename) ? 'downloaded' : 'failed');
      }, 'image/png');
    });
  }

  window.CustomerQR = {
    QR,
    normalizeIndicDigits,
    normalizePhone10,
    normalizeCode,
    cleanName,
    formatPhonePretty,
    buildPayload,
    parsePayload,
    buildCardShareUrl,
    renderCardCanvas,
    downloadCardPng,
    shareCardPng
  };
})();
