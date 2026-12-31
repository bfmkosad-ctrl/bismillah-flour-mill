/* ==========================================================================
   બિસ્મિલ્લાહ ફ્લોર મિલ — Smart Weight Assistant (Camera Scale Scan + Voice Input)
   - Lazy-loads Tesseract.js v5 ONLY when the shopkeeper taps "📷 સ્કેન"
   - Dual-pass contrast/invert canvas preprocessing for digital LED/LCD scales
   - Native camera photo upload fallback when getUserMedia is unavailable
   - Voice weight parser for Gujarati, Hindi, Hinglish, and English phrases
   - Always lets the shopkeeper verify the scanned number before applying
   ========================================================================== */

(function () {
  'use strict';

  const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  const VOICE_LANG_KEY = 'bfm_voice_lang_v1';

  let tesseractPromise = null;
  let ocrWorkerPromise = null;
  let activeApplyFn = null;
  let activeStream = null;
  let activeRowBtn = null;
  let recognition = null;
  let modalEl = null;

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
      if (onStatus) onStatus('સ્કેનર તૈયાર થઈ રહ્યું છે (પ્રથમ વાર થોડી સેકંડ)...');
      const Tesseract = await loadScriptOnce(TESSERACT_CDN);
      const worker = await Tesseract.createWorker('eng', 1, {
        logger: (m) => {
          if (onStatus && m && m.status === 'recognizing text') {
            onStatus('નંબર વંચાઈ રહ્યો છે... ' + Math.round((m.progress || 0) * 100) + '%');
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
    // Prefer numbers containing a decimal point first (most common on digital scales like 11.25)
    vals.sort((a, b) => {
      const ad = String(a).includes('.') ? 1 : 0;
      const bd = String(b).includes('.') ? 1 : 0;
      return bd - ad;
    });
    return vals;
  }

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

    // Special half/quarter phrases in Gujarati, Hindi & Hinglish BEFORE generic word replace
    if (/અઢી|अढ़ाई|अढाई|ढाई|dhai|adhi/.test(t)) return 2.5;
    if (/દોઢ|डेढ़|डेढ|dedh|dodh/.test(t)) return 1.5;

    // Replace known decimal separator words with "."
    t = t.replace(/\s*(પોઇન્ટ|પોઈન્ટ|પૉઇન્ટ|दशमलव|पॉइंट|पॉइन्ट|point|dot)\s*/gi, '.');

    // Convert number words to digits
    t = replaceNumberWords(t);

    // Handle "સવા X" / "सवा X" (+0.25)
    let m = t.match(/(?:સવા|सवा|sava|sawa)\s*(\d+)/i);
    if (m) return round3(Number(m[1]) + 0.25);

    // Handle "સાડા X" / "साढ़े X" (+0.5)
    m = t.match(/(?:સાડા|સાઢા|સાડે|साढ़े|साढे|साडे|sade|saade|sadha)\s*(\d+)/i);
    if (m) return round3(Number(m[1]) + 0.5);

    // Handle "પોણા X" / "पौने X" (-0.25)
    m = t.match(/(?:પોણા|પોણો|पौने|पौना|paune|pona)\s*(\d+)/i);
    if (m) return Math.max(0.25, round3(Number(m[1]) - 0.25));

    // Handle "X કિલો Y ગ્રામ" / "X kilo Y gram"
    m = t.match(/(\d+(?:\.\d+)?)\s*(?:કિલોગ્રામ|કિલો|किलोग्राम|किलो|kilo|kg)\s*(?:અને|और|and)?\s*(\d{1,3})\s*(?:ગ્રામ|ग्राम|gram|gm|g)/i);
    if (m) return round3(Number(m[1]) + Number(m[2]) / 1000);

    // Handle "X કિલો અડધો" / "X kilo aadha"
    m = t.match(/(\d+)\s*(?:કિલો|किलो|kilo|kg)?\s*(?:અડધો|અડધું|आधा|aadha|half)/i);
    if (m) return round3(Number(m[1]) + 0.5);

    // Handle standalone "અડધો કિલો" / "आधा किलो"
    if (/અડધો|અડધું|आधा|aadha|half/.test(t)) return 0.5;

    // Handle standalone grams: "500 ગ્રામ" / "250 gram"
    m = t.match(/(\d{1,4})\s*(?:ગ્રામ|ग्राम|gram|gm|g)(?=$|[\s,.!?])/i);
    if (m) return round3(Number(m[1]) / 1000);

    // Standard decimal or integer number: e.g. "11.25", "11.2", "5"
    // Also join "11. 2" or "11.0 5" cautiously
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

  function stopCamera() {
    if (activeStream) {
      try { activeStream.getTracks().forEach((tr) => tr.stop()); } catch (e) {}
      activeStream = null;
    }
    const vid = modalEl && modalEl.querySelector('#scale-video');
    if (vid) vid.srcObject = null;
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
      '<div class="bg-[var(--card)] border border-[var(--border)] rounded-2xl w-full max-w-md p-4 sm:p-5 shadow-xl space-y-3.5">' +
      '  <div class="flex items-center justify-between gap-2">' +
      '    <div>' +
      '      <h3 class="text-base font-bold text-[var(--foreground)]">📷 વજન કાંટો સ્કેન કરો</h3>' +
      '      <p class="text-xs text-[var(--muted-foreground)]">કાંટાનો નંબર લીલા બોક્સની વચ્ચે રાખો</p>' +
      '    </div>' +
      '    <button type="button" id="scale-modal-close" class="app-btn-ghost" aria-label="બંધ કરો">✕</button>' +
      '  </div>' +
      '  <div id="scale-viewport" class="scan-viewport">' +
      '    <video id="scale-video" autoplay playsinline muted></video>' +
      '    <img id="scale-preview-img" class="hidden" alt="સ્કેન ફોટો" />' +
      '    <div class="scan-guide-box" id="scale-guide-box"><span>અહીં નંબર રાખો</span></div>' +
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
      '    <div class="text-xs font-bold text-[var(--foreground)]">વંચાયેલું વજન (સેવ કરતા પહેલા ચકાસી લો):</div>' +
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
    };

    modalEl.querySelector('#scale-modal-close').addEventListener('click', closeModal);
    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) closeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modalEl.classList.contains('hidden')) closeModal(); });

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

    return modalEl;
  }

  function setStatus(msg, isError) {
    if (!modalEl) return;
    const el = modalEl.querySelector('#scale-status');
    el.textContent = msg;
    el.style.color = isError ? 'var(--error)' : 'var(--muted-foreground)';
  }

  function preprocessCanvas(sourceCanvas, invert) {
    const out = document.createElement('canvas');
    // Scale up slightly for sharper Tesseract digit recognition
    const scale = Math.max(1, Math.min(2.5, 900 / Math.max(1, sourceCanvas.width)));
    out.width = Math.round(sourceCanvas.width * scale);
    out.height = Math.round(sourceCanvas.height * scale);
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(sourceCanvas, 0, 0, out.width, out.height);

    const img = ctx.getImageData(0, 0, out.width, out.height);
    const d = img.data;
    let sum = 0;
    const gray = new Uint8Array(out.width * out.height);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      // Weight red & green higher since digital scales usually use red or green LEDs
      const g = Math.min(255, Math.round(0.42 * d[i] + 0.46 * d[i + 1] + 0.12 * d[i + 2]));
      gray[p] = g;
      sum += g;
    }
    const mean = sum / Math.max(1, gray.length);
    const thresh = invert ? Math.min(220, mean + 28) : Math.max(40, mean - 16);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const dark = invert ? (gray[p] >= thresh) : (gray[p] <= thresh);
      const v = dark ? 0 : 255;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return out;
  }

  async function runOcrOnCrop(cropCanvas) {
    const capBtn = modalEl.querySelector('#scale-capture-btn');
    const resBox = modalEl.querySelector('#scale-result-box');
    const candWrap = modalEl.querySelector('#scale-candidates');
    const detInput = modalEl.querySelector('#scale-detected-input');

    capBtn.disabled = true;
    resBox.classList.remove('hidden');
    candWrap.innerHTML = '';

    try {
      const worker = await getOcrWorker((msg) => setStatus(msg, false));
      const all = [];
      const seen = new Set();
      const collect = (text) => {
        extractWeightCandidates(text).forEach((v) => {
          const k = String(v);
          if (!seen.has(k)) { seen.add(k); all.push(v); }
        });
      };

      // Pass 1: standard dark-on-light (LCD scales)
      setStatus('નંબર વંચાઈ રહ્યો છે...', false);
      const pass1 = preprocessCanvas(cropCanvas, false);
      const r1 = await worker.recognize(pass1);
      collect(r1 && r1.data && r1.data.text);

      // Pass 2: inverted light-on-dark (red/green LED scales)
      if (all.length === 0 || !all.some((v) => String(v).includes('.'))) {
        setStatus('LED ડિસ્પ્લે ફરી તપાસાઈ રહ્યું છે...', false);
        const pass2 = preprocessCanvas(cropCanvas, true);
        const r2 = await worker.recognize(pass2);
        collect(r2 && r2.data && r2.data.text);
      }

      if (all.length === 0) {
        detInput.value = '';
        setStatus('નંબર સાફ દેખાયો નહીં — નજીકથી ફરી ફોટો લો અથવા નીચે જાતે લખો.', true);
      } else {
        detInput.value = String(all[0]);
        candWrap.innerHTML = all.slice(0, 5).map((v) =>
          '<button type="button" class="qty-chip tabular-nums" data-scan-cand="' + v + '">' + v + ' કિલો</button>'
        ).join('');
        setStatus('✓ નંબર મળ્યો! ચકાસીને "✓ વજન મૂકો" દબાવો.', false);
      }
      detInput.focus();
    } catch (err) {
      setStatus((err && err.message) ? err.message : 'સ્કેનમાં ભૂલ આવી — કૃપા કરીને નીચે જાતે લખો.', true);
    } finally {
      capBtn.disabled = false;
    }
  }

  async function captureFromVideo() {
    const vid = modalEl.querySelector('#scale-video');
    if (!vid || !vid.videoWidth || !vid.videoHeight) {
      setStatus('કેમેરો હજુ શરૂ થયો નથી. "🖼️ ગેલેરી / ફોટો" વાપરી શકો છો.', true);
      return;
    }
    // Crop center guide box (~82% width × ~34% height)
    const vw = vid.videoWidth;
    const vh = vid.videoHeight;
    const cw = Math.round(vw * 0.82);
    const ch = Math.round(vh * 0.34);
    const sx = Math.round((vw - cw) / 2);
    const sy = Math.round((vh - ch) / 2);
    const crop = modalEl.querySelector('#scale-canvas');
    crop.width = cw;
    crop.height = ch;
    crop.getContext('2d').drawImage(vid, sx, sy, cw, ch, 0, 0, cw, ch);
    await runOcrOnCrop(crop);
  }

  function processImageFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        stopCamera();
        const vid = modalEl.querySelector('#scale-video');
        const prev = modalEl.querySelector('#scale-preview-img');
        vid.classList.add('hidden');
        prev.src = img.src;
        prev.classList.remove('hidden');
        // Crop center region of uploaded photo
        const cw = Math.round(img.width * 0.86);
        const ch = Math.round(img.height * 0.55);
        const sx = Math.round((img.width - cw) / 2);
        const sy = Math.round((img.height - ch) / 2);
        const crop = modalEl.querySelector('#scale-canvas');
        crop.width = cw;
        crop.height = ch;
        crop.getContext('2d').drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
        await runOcrOnCrop(crop);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function openScanner(onApply) {
    activeApplyFn = onApply;
    const m = ensureModal();
    m.classList.remove('hidden');
    m.querySelector('#scale-result-box').classList.add('hidden');
    m.querySelector('#scale-preview-img').classList.add('hidden');
    m.querySelector('#scale-video').classList.remove('hidden');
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
      setStatus('નંબર બોક્સની વચ્ચે રાખો અને "📸 ફોટો લો & વાંચો" દબાવો.', false);
    } catch (err) {
      setStatus('કેમેરાની પરવાનગી નથી મળી — "🖼️ ગેલેરી / ફોટો" બટનથી સીધો ફોટો લો.', true);
    }
  }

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

    let handled = false;
    rec.onresult = (event) => {
      handled = true;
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
      handled = true;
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
      if (!handled) {
        // stopped silently
      }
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
    parseSpokenWeight,
    extractWeightCandidates
  };
})();
