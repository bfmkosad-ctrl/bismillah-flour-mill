/* ==========================================================================
   બિસ્મિલ્લાહ ફ્લોર મિલ — Voice Weight Assistant
   - Voice weight parser for Gujarati, Hindi, Hinglish, and English phrases
   - Uses browser Web Speech API (₹0, works best on Android Chrome)
   ========================================================================== */

(function () {
  'use strict';

  const VOICE_LANG_KEY = 'bfm_voice_lang_v1';

  let activeRowBtn = null;
  let recognition = null;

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
    startVoice,
    stopVoice,
    getVoiceLang,
    setVoiceLang,
    parseSpokenWeight
  };
})();
