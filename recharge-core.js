/* ==========================================================================
   બિસ્મિલ્લાહ મોબાઇલ રિચાર્જ — Core Firebase + Cash Counter PIN + QR Module
   - Reuses existing window.FIREBASE_CONFIG (bismillah-flour-mill, ₹0 free tier)
   - Privacy-first:
       * publicRecharges/{token}       -> create-only (Admin read/update/delete)
       * publicRechargeStatus/{token}  -> exact GET only (NO phone/name)
       * publicShop/recharge           -> public read (name, plans, shopOpen), Admin write
   - Completely separate from Bismillah Flour Mill billing & tracking data
   ========================================================================== */

(function () {
  'use strict';

  const FIREBASE_SDK_VERSION = '13.5.1';
  const SDK_BASE = 'https://www.gstatic.com/firebasejs/' + FIREBASE_SDK_VERSION + '/';
  const VALID_OPERATORS = ['Jio', 'Airtel', 'Vi', 'Redeem'];
  const VALID_PAY_METHODS = ['cash'];

  let initialized = false;
  let initPromise = null;
  let auth = null;
  let db = null;
  let currentUser = null;

  const DEFAULT_CONFIG = {
    shopName: 'બિસ્મિલ્લાહ મોબાઇલ રિચાર્જ',
    shopOpen: true,
    soundOn: true,
    voiceOn: true,
    planPackVer: 2,
    plans: {
      Jio: [
        { id: 'j1', amount: 199, validity: '18 દિવસ', desc: '1.5GB/દિવસ + અનલિમિટેડ', cat: 'popular' },
        { id: 'j2', amount: 299, validity: '28 દિવસ', desc: '1.5GB/દિવસ + અનલિમિટેડ', cat: 'popular' },
        { id: 'j3', amount: 349, validity: '28 દિવસ', desc: '2GB/દિવસ + 5G અનલિમિટેડ', cat: 'popular' },
        { id: 'j399', amount: 399, validity: '28 દિવસ', desc: 'અનલિમિટેડ 4G+5G + કૉલ + 100 SMS/દિવસ', cat: 'popular' },
        { id: 'j4', amount: 666, validity: '70 દિવસ', desc: '1.5GB/દિવસ + અનલિમિટેડ', cat: 'popular' },
        { id: 'j5', amount: 19, validity: '1 દિવસ', desc: '1GB ડેટા એડ-ઓન', cat: 'data' },
        { id: 'j6', amount: 29, validity: '2 દિવસ', desc: '2GB ડેટા એડ-ઓન', cat: 'data' }
      ],
      Airtel: [
        { id: 'a1', amount: 199, validity: '28 દિવસ', desc: '2GB કુલ + અનલિમિટેડ', cat: 'popular' },
        { id: 'a2', amount: 299, validity: '28 દિવસ', desc: '1GB/દિવસ + અનલિમિટેડ', cat: 'popular' },
        { id: 'a3', amount: 349, validity: '28 દિવસ', desc: '1.5GB/દિવસ + અનલિમિટેડ', cat: 'popular' },
        { id: 'a399', amount: 399, validity: '28 દિવસ', desc: 'અનલિમિટેડ 4G+5G + કૉલ + 100 SMS/દિવસ', cat: 'popular' },
        { id: 'a4', amount: 579, validity: '56 દિવસ', desc: '1.5GB/દિવસ + અનલિમિટેડ', cat: 'popular' },
        { id: 'a5', amount: 22, validity: '1 દિવસ', desc: '1GB ડેટા પેક', cat: 'data' },
        { id: 'a6', amount: 33, validity: '1 દિવસ', desc: '2GB ડેટા પેક', cat: 'data' }
      ],
      Vi: [
        { id: 'v1', amount: 199, validity: '28 દિવસ', desc: '2GB કુલ + અનલિમિટેડ', cat: 'popular' },
        { id: 'v2', amount: 299, validity: '28 દિવસ', desc: '1GB/દિવસ + અનલિમિટેડ', cat: 'popular' },
        { id: 'v3', amount: 349, validity: '28 દિવસ', desc: '1.5GB/દિવસ + નાઇટ ફ્રી', cat: 'popular' },
        { id: 'v399', amount: 399, validity: '28 દિવસ', desc: 'અનલિમિટેડ ડેટા + 100 SMS/દિવસ + JioHotstar', cat: 'popular' },
        { id: 'v4', amount: 23, validity: '1 દિવસ', desc: '1GB ડેટા પેક', cat: 'data' }
      ],
      Redeem: [
        { id: 'g10', amount: 10, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' },
        { id: 'g20', amount: 20, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' },
        { id: 'g30', amount: 30, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' },
        { id: 'g50', amount: 50, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' },
        { id: 'g100', amount: 100, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' },
        { id: 'g160', amount: 160, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' },
        { id: 'g200', amount: 200, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' },
        { id: 'g500', amount: 500, validity: 'Play Store', desc: 'Google Play રિડીમ કોડ', cat: 'popular' }
      ]
    }
  };

  const PLAN_PACK_399 = {
    Jio: { id: 'j399', amount: 399, validity: '28 દિવસ', desc: 'અનલિમિટેડ 4G+5G + કૉલ + 100 SMS/દિવસ', cat: 'popular' },
    Airtel: { id: 'a399', amount: 399, validity: '28 દિવસ', desc: 'અનલિમિટેડ 4G+5G + કૉલ + 100 SMS/દિવસ', cat: 'popular' },
    Vi: { id: 'v399', amount: 399, validity: '28 દિવસ', desc: 'અનલિમિટેડ ડેટા + 100 SMS/દિવસ + JioHotstar', cat: 'popular' }
  };

  /* ---------------- Pure-JS ISO 18004 QR Code Generator (Byte mode, EC L, Versions 1..10) ---------------- */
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
        [8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],
        [7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]
      ];
      const splitCoords = [
        [size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],
        [8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]
      ];
      for (let i = 0; i < 15; i++) {
        const bit = (fmt >> (14 - i)) & 1;
        mat[tlCoords[i][0]][tlCoords[i][1]] = bit;
        mat[splitCoords[i][0]][splitCoords[i][1]] = bit;
      }
      return mat;
    }

    function toSvg(text, px) {
      const sizePx = Number(px) || 180;
      const mat = makeMatrix(text);
      if (!mat) return '';
      const n = mat.length;
      const q = 3;
      const total = n + q * 2;
      let paths = '';
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (mat[r][c]) paths += 'M' + (c + q) + ',' + (r + q) + 'h1v1h-1z';
        }
      }
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" width="' + sizePx + '" height="' + sizePx + '" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="' + total + '" height="' + total + '" fill="#ffffff"/><path d="' + paths + '" fill="#000000"/></svg>';
    }

    return { toSvg, makeMatrix };
  })();

  function isConfigured() {
    const cfg = window.FIREBASE_CONFIG;
    return Boolean(cfg && typeof cfg === 'object' && cfg.apiKey && cfg.projectId && cfg.appId);
  }

  function isAllowedAdmin(user) {
    if (!user) return false;
    const allow = Array.isArray(window.ADMIN_EMAILS)
      ? window.ADMIN_EMAILS.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
      : [];
    if (allow.length === 0) return true;
    return allow.includes(String(user.email || '').trim().toLowerCase());
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === '1') { resolve(); return; }
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('SDK load failed: ' + src)), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = () => { s.dataset.loaded = '1'; resolve(); };
      s.onerror = () => reject(new Error('SDK load failed: ' + src));
      document.head.appendChild(s);
    });
  }

  async function init() {
    if (!isConfigured()) return false;
    if (initialized) return true;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      await loadScript(SDK_BASE + 'firebase-app-compat.js');
      await loadScript(SDK_BASE + 'firebase-auth-compat.js');
      await loadScript(SDK_BASE + 'firebase-firestore-compat.js');

      if (!window.firebase.apps || window.firebase.apps.length === 0) {
        window.firebase.initializeApp(window.FIREBASE_CONFIG);
      }
      auth = window.firebase.auth();
      db = window.firebase.firestore();
      initialized = true;
      return true;
    })();

    try {
      return await initPromise;
    } catch (err) {
      initPromise = null;
      throw err;
    }
  }

  function normalizeConfig(data) {
    const d = data && typeof data === 'object' ? data : {};
    const savedPackVer = Math.max(0, Math.round(Number(d.planPackVer) || 0));
    const plans = {};
    VALID_OPERATORS.forEach((op) => {
      const list = d.plans && Array.isArray(d.plans[op]) ? d.plans[op] : DEFAULT_CONFIG.plans[op];
      plans[op] = list.map((p) => ({
        id: String(p.id || (op.toLowerCase() + '-' + p.amount)),
        amount: Math.max(1, Math.round(Number(p.amount) || 0)),
        validity: String(p.validity || '').slice(0, 40),
        desc: String(p.desc || '').slice(0, 80),
        cat: p.cat === 'data' ? 'data' : 'popular'
      })).filter((p) => p.amount >= 1);
      // One-time auto-add of ₹399 plans for existing saved configs that predate planPackVer 1
      if (savedPackVer < 1 && PLAN_PACK_399[op] && !plans[op].some((p) => p.amount === 399)) {
        plans[op].push(Object.assign({}, PLAN_PACK_399[op]));
        plans[op].sort((a, b) => a.amount - b.amount);
      }
    });
    return {
      shopName: String(d.shopName || DEFAULT_CONFIG.shopName).trim() || DEFAULT_CONFIG.shopName,
      shopOpen: d.shopOpen !== false,
      soundOn: d.soundOn !== false,
      voiceOn: d.voiceOn !== false,
      planPackVer: Math.max(2, savedPackVer),
      plans
    };
  }

  function generateToken() {
    const nowPart = String(Date.now()).slice(-3);
    const randPart = String(Math.floor(10 + Math.random() * 89));
    return 'R-' + nowPart + randPart;
  }

  /* ---------------- 1-Minute Auto-Rotating Cash Counter PIN (Secret in privateSettings) ---------------- */
  async function sha256Hex(str) {
    const enc = new TextEncoder().encode(String(str));
    const buf = await window.crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function randomHex(byteLen) {
    const arr = new Uint8Array(byteLen || 24);
    window.crypto.getRandomValues(arr);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function currentMinuteBucket(nowMs) {
    return Math.floor((Number(nowMs) || Date.now()) / 60000);
  }

  async function deriveCashPin(secret, bucket) {
    const h = await sha256Hex('bfm-cash-totp-v1:' + String(secret) + ':' + String(bucket));
    const num = parseInt(h.slice(0, 8), 16) % 10000;
    return String(num).padStart(4, '0');
  }

  async function hashCashPin(bucket, pin) {
    return sha256Hex('bfm-cash-pub-v1:' + String(bucket) + ':' + String(pin));
  }

  async function getOrCreatePinSecret(forceNew) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const ref = db.collection('privateSettings').doc('rechargeSecret');
    if (!forceNew) {
      const snap = await ref.get();
      if (snap.exists && snap.data() && snap.data().pinSecret) {
        return String(snap.data().pinSecret);
      }
    }
    const pinSecret = randomHex(24);
    await ref.set({ pinSecret, updatedAt: new Date().toISOString() });
    return pinSecret;
  }

  async function publishCurrentCashPin(secret, bucket) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const b = Number(bucket);
    const pin = await deriveCashPin(secret, b);
    const prevPin = await deriveCashPin(secret, b - 1);
    const hash = await hashCashPin(b, pin);
    const prevHash = await hashCashPin(b - 1, prevPin);
    await db.collection('publicShop').doc('rechargePin').set({
      bucket: b,
      hash,
      prevHash,
      updatedAt: new Date().toISOString()
    });
    return { bucket: b, pin };
  }

  async function verifyCashPin(rawPin) {
    const pin = String(rawPin || '').replace(/\D/g, '');
    if (!/^\d{4}$/.test(pin)) return { ok: false, reason: 'format' };
    if (!db) return { ok: false, reason: 'missing' };

    const snap = await db.collection('publicShop').doc('rechargePin').get({ source: 'server' }).catch(() =>
      db.collection('publicShop').doc('rechargePin').get()
    );
    if (!snap.exists) return { ok: false, reason: 'missing' };
    const data = snap.data() || {};
    const docBucket = Number(data.bucket);
    if (!docBucket || !data.hash) return { ok: false, reason: 'missing' };

    const now = Date.now();
    const nowBucket = currentMinuteBucket(now);
    const msIntoMinute = now % 60000;

    // Exact current minute bucket
    if (nowBucket === docBucket) {
      const h = await hashCashPin(docBucket, pin);
      if (h === data.hash) return { ok: true };
      // 15-second grace for previous minute code
      if (msIntoMinute <= 15000 && data.prevHash) {
        const ph = await hashCashPin(docBucket - 1, pin);
        if (ph === data.prevHash) return { ok: true };
      }
      return { ok: false, reason: 'wrong' };
    }

    // 15-second grace right after minute rolls over before admin writes new bucket
    if (nowBucket === docBucket + 1 && msIntoMinute <= 15000) {
      const h = await hashCashPin(docBucket, pin);
      if (h === data.hash) return { ok: true };
      return { ok: false, reason: 'expired' };
    }

    return { ok: false, reason: 'expired' };
  }

  function watchConfig(onData, onError) {
    if (!db) { onData(normalizeConfig(null)); return () => {}; }
    return db.collection('publicShop').doc('recharge').onSnapshot(
      (snap) => { onData(normalizeConfig(snap.exists ? snap.data() : null)); },
      (err) => { if (onError) onError(err); onData(normalizeConfig(null)); }
    );
  }

  async function saveConfig(cfg) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const clean = normalizeConfig(cfg);
    await db.collection('publicShop').doc('recharge').set({
      shopName: clean.shopName,
      shopOpen: clean.shopOpen,
      soundOn: clean.soundOn,
      voiceOn: clean.voiceOn,
      planPackVer: clean.planPackVer,
      plans: clean.plans,
      updatedAt: new Date().toISOString()
    });
    return clean;
  }

  async function setShopOpen(isOpen) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const openFlag = Boolean(isOpen);
    await db.collection('publicShop').doc('recharge').set(
      { shopOpen: openFlag, updatedAt: new Date().toISOString() },
      { merge: true }
    );
    return openFlag;
  }

  async function submitRequest(payload) {
    if (!db) throw new Error('Firebase not ready');
    const phone = String(payload.phone || '').replace(/\D/g, '');
    if (!/^\d{10}$/.test(phone)) throw new Error('Invalid phone');
    const operator = VALID_OPERATORS.includes(payload.operator) ? payload.operator : 'Jio';
    const amount = Math.round(Number(payload.amount) || 0);
    if (amount < 10 || amount > 5000) throw new Error('Invalid amount');
    const payMethod = 'cash';
    const customerName = '';
    const planDesc = String(payload.planDesc || '').trim().slice(0, 120);

    // Always re-read live shop config from server to block requests when closed
    try {
      const snap = await db.collection('publicShop').doc('recharge').get({ source: 'server' }).catch(() =>
        db.collection('publicShop').doc('recharge').get()
      );
      const liveCfg = normalizeConfig(snap && snap.exists ? snap.data() : null);
      if (liveCfg.shopOpen === false) {
        const closedErr = new Error('SHOP_CLOSED');
        closedErr.code = 'SHOP_CLOSED';
        throw closedErr;
      }
    } catch (e) {
      if (e && e.code === 'SHOP_CLOSED') throw e;
    }

    const token = generateToken();
    const nowIso = new Date().toISOString();
    const batch = db.batch();

    batch.set(db.collection('publicRecharges').doc(token), {
      id: token,
      token,
      phone,
      operator,
      amount,
      planDesc,
      payMethod,
      customerName,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso
    });

    // Public status doc contains NO phone, NO name
    batch.set(db.collection('publicRechargeStatus').doc(token), {
      token,
      operator,
      amount,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso
    });

    await batch.commit();
    return {
      token,
      operator,
      amount,
      payMethod,
      planDesc,
      status: 'pending',
      createdAt: nowIso
    };
  }

  function watchOrderStatus(token, onData, onError) {
    if (!db || !token) return () => {};
    return db.collection('publicRechargeStatus').doc(String(token)).onSnapshot(
      (snap) => { onData(snap.exists ? snap.data() : null); },
      (err) => { if (onError) onError(err); }
    );
  }

  async function fetchOrderStatus(token) {
    if (!db || !token) throw new Error('Firebase not ready');
    const cleanToken = String(token).trim();
    const snap = await db.collection('publicRechargeStatus').doc(cleanToken).get();
    return snap.exists ? snap.data() : null;
  }

  function watchAdminData(callbacks) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return () => {};
    return db.collection('publicRecharges').orderBy('createdAt', 'desc').limit(150).onSnapshot(
      (snap) => {
        const rows = [];
        snap.forEach((doc) => rows.push(doc.data()));
        if (callbacks.onRequests) callbacks.onRequests(rows);
      },
      (err) => { if (callbacks.onError) callbacks.onError(err); }
    );
  }

  async function updateStatus(token, status) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const cleanToken = String(token || '').trim();
    const nowIso = new Date().toISOString();
    const batch = db.batch();
    batch.update(db.collection('publicRecharges').doc(cleanToken), { status, updatedAt: nowIso });
    batch.update(db.collection('publicRechargeStatus').doc(cleanToken), { status, updatedAt: nowIso });
    await batch.commit();
  }

  const REDEEM_VISIBLE_MS = 30 * 60 * 1000;
  const REDEEM_UNLOCK_WINDOW_MS = 10 * 60 * 1000;

  function generateRedeemUnlockPin() {
    try {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      return String(1000 + (buf[0] % 9000));
    } catch (_) {
      return String(1000 + Math.floor(Math.random() * 9000));
    }
  }

  function formatMmSs(ms) {
    const totalSec = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  async function hashRedeemUnlockPin(token, rawPin) {
    const cleanTok = String(token || '').trim();
    const cleanPin = String(rawPin || '').replace(/\D+/g, '').slice(0, 8);
    if (!cleanTok || cleanPin.length !== 4) return '';
    const input = 'bfm-redeem-unlock-v1|' + cleanTok + '|' + cleanPin;
    try {
      if (window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined') {
        const bytes = new TextEncoder().encode(input);
        const digest = await window.crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (_) {}
    // Fallback deterministic hash for rare older HTTP WebViews without subtle crypto
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'fb_' + (h >>> 0).toString(16);
  }

  async function verifyRedeemUnlockPin(token, enteredPin, expectedHash) {
    const want = String(expectedHash || '').trim();
    if (!want) return false;
    const got = await hashRedeemUnlockPin(token, enteredPin);
    return Boolean(got && got === want);
  }

  async function sendRedeemCode(token, rawCode) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const cleanToken = String(token || '').trim();
    const cleanCode = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9\- ]/g, '').replace(/\s+/g, ' ').slice(0, 40);
    if (!cleanCode || cleanCode.length < 4) {
      throw new Error('INVALID_REDEEM_CODE');
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + REDEEM_VISIBLE_MS).toISOString();
    const unlockPin = generateRedeemUnlockPin();
    const unlockHash = await hashRedeemUnlockPin(cleanToken, unlockPin);

    const batch = db.batch();
    batch.update(db.collection('publicRecharges').doc(cleanToken), {
      redeemCode: cleanCode,
      redeemSentAt: nowIso,
      redeemExpiresAt: expiresIso,
      redeemUnlockPin: unlockPin,
      redeemUnlockHash: unlockHash,
      status: 'done',
      updatedAt: nowIso
    });
    batch.update(db.collection('publicRechargeStatus').doc(cleanToken), {
      redeemCode: cleanCode,
      redeemSentAt: nowIso,
      redeemExpiresAt: expiresIso,
      redeemUnlockHash: unlockHash,
      status: 'done',
      updatedAt: nowIso
    });
    await batch.commit();
    return { code: cleanCode, unlockPin, redeemSentAt: nowIso, redeemExpiresAt: expiresIso };
  }

  async function rotateRedeemUnlockPin(token) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const cleanToken = String(token || '').trim();
    const nowIso = new Date().toISOString();
    const unlockPin = generateRedeemUnlockPin();
    const unlockHash = await hashRedeemUnlockPin(cleanToken, unlockPin);
    const batch = db.batch();
    batch.update(db.collection('publicRecharges').doc(cleanToken), {
      redeemUnlockPin: unlockPin,
      redeemUnlockHash: unlockHash,
      updatedAt: nowIso
    });
    batch.update(db.collection('publicRechargeStatus').doc(cleanToken), {
      redeemUnlockHash: unlockHash,
      updatedAt: nowIso
    });
    await batch.commit();
    return { unlockPin, unlockHash };
  }

  async function extendRedeemTimer(token) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const cleanToken = String(token || '').trim();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + REDEEM_VISIBLE_MS).toISOString();
    const unlockPin = generateRedeemUnlockPin();
    const unlockHash = await hashRedeemUnlockPin(cleanToken, unlockPin);
    const batch = db.batch();
    batch.update(db.collection('publicRecharges').doc(cleanToken), {
      redeemSentAt: nowIso,
      redeemExpiresAt: expiresIso,
      redeemUnlockPin: unlockPin,
      redeemUnlockHash: unlockHash,
      updatedAt: nowIso
    });
    batch.update(db.collection('publicRechargeStatus').doc(cleanToken), {
      redeemSentAt: nowIso,
      redeemExpiresAt: expiresIso,
      redeemUnlockHash: unlockHash,
      updatedAt: nowIso
    });
    await batch.commit();
    return { unlockPin, redeemExpiresAt: expiresIso };
  }

  async function deleteRequest(token) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const cleanToken = String(token || '').trim();
    const batch = db.batch();
    batch.delete(db.collection('publicRecharges').doc(cleanToken));
    batch.delete(db.collection('publicRechargeStatus').doc(cleanToken));
    await batch.commit();
  }

  function onAuthChanged(cb) {
    if (!auth) { cb(null, false); return () => {}; }
    return auth.onAuthStateChanged((user) => {
      if (user && isAllowedAdmin(user)) {
        currentUser = user;
        cb(user, true);
      } else {
        currentUser = null;
        cb(user || null, false);
      }
    });
  }

  async function signIn(email, password) {
    if (!auth) throw new Error('Firebase not ready');
    const cred = await auth.signInWithEmailAndPassword(String(email || '').trim(), String(password || ''));
    if (!isAllowedAdmin(cred.user)) {
      await auth.signOut();
      throw new Error('UNAUTHORIZED_EMAIL');
    }
    currentUser = cred.user;
    return cred.user;
  }

  async function signOut() {
    currentUser = null;
    if (auth) await auth.signOut();
  }

  function buildOfflineQrPayload(opts) {
    const o = opts || {};
    const op = VALID_OPERATORS.includes(o.operator) ? o.operator : 'Jio';
    const phone = String(o.phone || '').replace(/\D+/g, '').slice(-10);
    const amount = Math.round(Number(o.amount) || 0);
    if (!/^\d{10}$/.test(phone) || amount < 10 || amount > 5000) return '';
    return 'BFMR1|' + op + '|' + phone + '|' + amount;
  }

  function parseOfflineQrPayload(rawText) {
    const s = String(rawText || '').trim();
    if (!s.startsWith('BFMR1|')) return null;
    const parts = s.split('|');
    if (parts.length < 4) return null;
    const opRaw = String(parts[1] || '').trim();
    const op = VALID_OPERATORS.find((x) => x.toLowerCase() === opRaw.toLowerCase());
    const phone = String(parts[2] || '').replace(/\D+/g, '');
    const amount = Math.round(Number(parts[3]) || 0);
    if (!op || !/^\d{10}$/.test(phone) || amount < 10 || amount > 5000) return null;
    return { operator: op, phone, amount };
  }

  async function addAdminOfflineRequest(payload) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('Admin login required');
    }
    const phone = String(payload.phone || '').replace(/\D+/g, '').slice(-10);
    if (!/^\d{10}$/.test(phone)) throw new Error('Invalid phone');
    const operator = VALID_OPERATORS.includes(payload.operator) ? payload.operator : 'Jio';
    const amount = Math.round(Number(payload.amount) || 0);
    if (amount < 10 || amount > 5000) throw new Error('Invalid amount');
    const planDesc = String(payload.planDesc || 'QR Scan').trim().slice(0, 120);

    const token = generateToken();
    const nowIso = new Date().toISOString();
    const batch = db.batch();
    batch.set(db.collection('publicRecharges').doc(token), {
      id: token,
      token,
      phone,
      operator,
      amount,
      planDesc,
      payMethod: 'cash',
      customerName: '',
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso
    });
    batch.set(db.collection('publicRechargeStatus').doc(token), {
      token,
      operator,
      amount,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso
    });
    await batch.commit();
    return { token, phone, operator, amount, planDesc, createdAt: nowIso, status: 'pending' };
  }

  window.RechargeCore = {
    DEFAULT_CONFIG,
    VALID_OPERATORS,
    QR,
    init,
    isConfigured,
    normalizeConfig,
    currentMinuteBucket,
    deriveCashPin,
    getOrCreatePinSecret,
    publishCurrentCashPin,
    verifyCashPin,
    watchConfig,
    saveConfig,
    setShopOpen,
    submitRequest,
    addAdminOfflineRequest,
    buildOfflineQrPayload,
    parseOfflineQrPayload,
    watchOrderStatus,
    fetchOrderStatus,
    watchAdminData,
    updateStatus,
    sendRedeemCode,
    rotateRedeemUnlockPin,
    extendRedeemTimer,
    verifyRedeemUnlockPin,
    hashRedeemUnlockPin,
    formatMmSs,
    REDEEM_VISIBLE_MS,
    REDEEM_UNLOCK_WINDOW_MS,
    deleteRequest,
    onAuthChanged,
    signIn,
    signOut
  };
})();
