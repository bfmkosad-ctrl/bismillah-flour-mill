/* ==========================================================================
   किराना हिसाब — Cloud Sync Module (Firebase Spark Free Tier)
   - Reuses window.FIREBASE_CONFIG (bismillah-flour-mill)
   - Stores ONLY public shop item catalog & rates in publicShop/kirana
       * allow read: if true     -> automatic real-time sync on every shop phone
       * allow write: if isAdmin -> locked to bfmkosad@gmail.com
   - Completely isolated from Flour Mill and Mobile Recharge collections
   ========================================================================== */

(function () {
  'use strict';

  const FIREBASE_SDK_VERSION = '13.5.1';
  const SDK_BASE = 'https://www.gstatic.com/firebasejs/' + FIREBASE_SDK_VERSION + '/';
  const DOC_COLLECTION = 'publicShop';
  const DOC_ID = 'kirana';

  let initialized = false;
  let initPromise = null;
  let auth = null;
  let db = null;
  let currentUser = null;

  const CATEGORIES = [
    { id: 'all', hi: 'सभी', gu: 'બધા' },
    { id: 'sugar', hi: 'चीनी-चाय', gu: 'ખાંડ-ચા' },
    { id: 'dal', hi: 'दाल', gu: 'દાળ' },
    { id: 'grain', hi: 'अनाज-चावल', gu: 'અનાજ-ચોખા' },
    { id: 'oil', hi: 'तेल', gu: 'તેલ' },
    { id: 'spice', hi: 'मसाला', gu: 'મસાલા' },
    { id: 'dry', hi: 'सूखा मेवा', gu: 'સુકો મેવો' },
    { id: 'pack', hi: 'पैक / पीस', gu: 'પેક / નંગ' }
  ];

  const DEFAULT_SHOP_NAME = 'किराना हिसाब';

  const DEFAULT_ITEMS = [
    { id: 'i1', type: 'weight', fav: true, emoji: '🧂', nameHi: 'चीनी', nameGu: 'ખાંડ', cat: 'sugar', rate: 48, rate500: 25, rate250: 13, barcode: '' },
    { id: 'i2', type: 'weight', fav: true, emoji: '🟡', nameHi: 'तूर दाल', nameGu: 'તુવેર દાળ', cat: 'dal', rate: 160, rate500: 82, rate250: 42, barcode: '' },
    { id: 'i3', type: 'weight', fav: true, emoji: '🍵', nameHi: 'चाय पत्ती', nameGu: 'ચા પત્તી', cat: 'sugar', rate: 360, rate500: 185, rate250: 95, barcode: '' },
    { id: 'i4', type: 'weight', fav: true, emoji: '🛢️', nameHi: 'मूंगफली तेल', nameGu: 'સીંગતેલ', cat: 'oil', rate: 175, rate500: 90, rate250: 46, barcode: '' },
    { id: 'i5', type: 'weight', fav: true, emoji: '🍚', nameHi: 'बासमती चावल', nameGu: 'બાસમતી ચોખા', cat: 'grain', rate: 95, rate500: 49, rate250: 25, barcode: '' },
    { id: 'i6', type: 'weight', fav: true, emoji: '🥣', nameHi: 'पोहा', nameGu: 'પૌંઆ', cat: 'grain', rate: 64, rate500: 33, rate250: 17, barcode: '' },
    { id: 'i7', type: 'weight', fav: false, emoji: '🍯', nameHi: 'गुड़', nameGu: 'ગોળ', cat: 'sugar', rate: 62, rate500: 32, rate250: 17, barcode: '' },
    { id: 'i8', type: 'weight', fav: false, emoji: '🟢', nameHi: 'मूंग दाल', nameGu: 'મગ દાળ', cat: 'dal', rate: 130, rate500: 66, rate250: 34, barcode: '' },
    { id: 'i9', type: 'weight', fav: false, emoji: '🟠', nameHi: 'चना दाल', nameGu: 'ચણા દાળ', cat: 'dal', rate: 96, rate500: 49, rate250: 25, barcode: '' },
    { id: 'i10', type: 'weight', fav: false, emoji: '🔴', nameHi: 'मसूर दाल', nameGu: 'મસૂર દાળ', cat: 'dal', rate: 104, rate500: 54, rate250: 28, barcode: '' },
    { id: 'i11', type: 'weight', fav: false, emoji: '🍚', nameHi: 'सादा चावल', nameGu: 'સાદા ચોખા', cat: 'grain', rate: 46, rate500: 24, rate250: 13, barcode: '' },
    { id: 'i12', type: 'weight', fav: false, emoji: '🌾', nameHi: 'बेसन', nameGu: 'ચણાનો લોટ', cat: 'grain', rate: 98, rate500: 50, rate250: 26, barcode: '' },
    { id: 'i13', type: 'weight', fav: false, emoji: '🌾', nameHi: 'सूजी / रवा', nameGu: 'રવો / સોજી', cat: 'grain', rate: 52, rate500: 27, rate250: 14, barcode: '' },
    { id: 'i14', type: 'weight', fav: false, emoji: '🛢️', nameHi: 'सरसों तेल', nameGu: 'સરસવ તેલ', cat: 'oil', rate: 165, rate500: 85, rate250: 44, barcode: '' },
    { id: 'i15', type: 'weight', fav: false, emoji: '🌿', nameHi: 'जीरा', nameGu: 'જીરું', cat: 'spice', rate: 320, rate500: 165, rate250: 85, barcode: '' },
    { id: 'i16', type: 'weight', fav: false, emoji: '🟨', nameHi: 'हल्दी पाउडर', nameGu: 'હળદર પાવડર', cat: 'spice', rate: 240, rate500: 124, rate250: 64, barcode: '' },
    { id: 'i17', type: 'weight', fav: false, emoji: '🌶️', nameHi: 'लाल मिर्च पाउडर', nameGu: 'લાલ મરચું', cat: 'spice', rate: 260, rate500: 134, rate250: 69, barcode: '' },
    { id: 'i18', type: 'weight', fav: false, emoji: '🥜', nameHi: 'मूंगफली दाना', nameGu: 'સીંગદાણા', cat: 'dry', rate: 135, rate500: 70, rate250: 36, barcode: '' },
    { id: 'i19', type: 'weight', fav: false, emoji: '🌰', nameHi: 'काजू', nameGu: 'કાજુ', cat: 'dry', rate: 860, rate500: 440, rate250: 225, barcode: '' },
    { id: 'i20', type: 'weight', fav: false, emoji: '🌰', nameHi: 'बादाम', nameGu: 'બદામ', cat: 'dry', rate: 780, rate500: 400, rate250: 205, barcode: '' },
    { id: 'p1', type: 'pack', fav: false, emoji: '🧂', nameHi: 'नमक पैकेट (1kg)', nameGu: 'મીઠું પેકેટ (1kg)', cat: 'pack', rate: 28, rate500: 0, rate250: 0, barcode: '' },
    { id: 'p2', type: 'pack', fav: false, emoji: '🍪', nameHi: 'बिस्कुट पैकेट', nameGu: 'બિસ્કિટ પેકેટ', cat: 'pack', rate: 10, rate500: 0, rate250: 0, barcode: '' },
    { id: 'p3', type: 'pack', fav: false, emoji: '🧼', nameHi: 'साबुन (1 पीस)', nameGu: 'સાબુ (1 નંગ)', cat: 'pack', rate: 10, rate500: 0, rate250: 0, barcode: '' }
  ];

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

  function cleanBarcode(raw) {
    return String(raw || '').trim().replace(/\s+/g, '').slice(0, 64);
  }

  function normalizeItem(it, idx) {
    if (!it || typeof it !== 'object') return null;
    const type = it.type === 'pack' ? 'pack' : 'weight';
    const rate = Math.round((Number(it.rate) || 0) * 100) / 100;
    if (!(rate > 0)) return null;
    const nameHi = String(it.nameHi || it.nameGu || '').trim().slice(0, 60);
    const nameGu = String(it.nameGu || it.nameHi || '').trim().slice(0, 60);
    if (!nameHi && !nameGu) return null;
    const r500Raw = Number(it.rate500) || 0;
    const r250Raw = Number(it.rate250) || 0;
    const rate500 = type === 'pack' ? 0 : (r500Raw > 0 ? Math.round(r500Raw * 100) / 100 : Math.round((rate / 2) * 100) / 100);
    const rate250 = type === 'pack' ? 0 : (r250Raw > 0 ? Math.round(r250Raw * 100) / 100 : Math.round((rate500 / 2) * 100) / 100);
    const validCats = CATEGORIES.map((c) => c.id).filter((id) => id !== 'all');
    const cat = validCats.includes(it.cat) ? it.cat : (type === 'pack' ? 'pack' : 'grain');
    return {
      id: String(it.id || ('k_' + idx + '_' + Date.now())).slice(0, 40),
      type,
      fav: Boolean(it.fav),
      emoji: String(it.emoji || (type === 'pack' ? '📦' : '🛍️')).slice(0, 8),
      nameHi,
      nameGu,
      cat,
      rate,
      rate500,
      rate250,
      barcode: cleanBarcode(it.barcode)
    };
  }

  function normalizeItems(raw) {
    if (!Array.isArray(raw)) return JSON.parse(JSON.stringify(DEFAULT_ITEMS));
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const cleaned = normalizeItem(raw[i], i);
      if (cleaned) out.push(cleaned);
    }
    return out;
  }

  function normalizeShopData(data) {
    const d = data && typeof data === 'object' ? data : {};
    const hasItems = Array.isArray(d.items) && d.items.length > 0;
    return {
      shopName: String(d.shopName || DEFAULT_SHOP_NAME).trim().slice(0, 60) || DEFAULT_SHOP_NAME,
      items: hasItems ? normalizeItems(d.items) : JSON.parse(JSON.stringify(DEFAULT_ITEMS)),
      updatedAt: String(d.updatedAt || ''),
      fromCloud: Boolean(data && typeof data === 'object')
    };
  }

  function findByBarcode(items, rawCode) {
    const code = cleanBarcode(rawCode).toLowerCase();
    if (!code || !Array.isArray(items)) return null;
    return items.find((it) => it && cleanBarcode(it.barcode).toLowerCase() === code) || null;
  }

  function watchShop(onData, onError) {
    if (!db) return () => {};
    return db.collection(DOC_COLLECTION).doc(DOC_ID).onSnapshot(
      (snap) => {
        if (snap.exists) {
          onData(normalizeShopData(snap.data()));
        } else {
          onData({ shopName: DEFAULT_SHOP_NAME, items: JSON.parse(JSON.stringify(DEFAULT_ITEMS)), updatedAt: '', fromCloud: false });
        }
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }

  async function saveShop(payload) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) {
      throw new Error('ADMIN_REQUIRED');
    }
    const cleanShopName = String((payload && payload.shopName) || DEFAULT_SHOP_NAME).trim().slice(0, 60) || DEFAULT_SHOP_NAME;
    const cleanItems = normalizeItems(payload && payload.items);
    const nowIso = new Date().toISOString();
    await db.collection(DOC_COLLECTION).doc(DOC_ID).set({
      shopName: cleanShopName,
      items: cleanItems,
      updatedAt: nowIso
    });
    return { shopName: cleanShopName, items: cleanItems, updatedAt: nowIso };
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

  window.KiranaCore = {
    CATEGORIES,
    DEFAULT_SHOP_NAME,
    DEFAULT_ITEMS,
    init,
    isConfigured,
    isAllowedAdmin,
    cleanBarcode,
    normalizeItem,
    normalizeItems,
    normalizeShopData,
    findByBarcode,
    watchShop,
    saveShop,
    onAuthChanged,
    signIn,
    signOut
  };
})();
