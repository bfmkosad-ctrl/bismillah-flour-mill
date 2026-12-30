/* ==========================================================================
   બિસ્મિલ્લાહ ફ્લોર મિલ — Firebase Cloud Sync Layer (Auth + Firestore)
   - Zero-crash fallback when window.FIREBASE_CONFIG is null (Local Mode)
   - Public live tracking docs contain NO plaintext phone, address, or udhaar
   - Mobile lookup uses SHA-256 phone hash
   - Private shopkeeper collections require Firebase Auth Admin Login
   ========================================================================== */

(function () {
  'use strict';

  const FIREBASE_SDK_VERSION = '13.5.1';
  const SDK_BASE = 'https://www.gstatic.com/firebasejs/' + FIREBASE_SDK_VERSION + '/';
  const PUBLIC_STATUSES = ['waiting', 'processing', 'completed'];

  let initialized = false;
  let initPromise = null;
  let app = null;
  let auth = null;
  let db = null;
  let currentUser = null;
  let adminUnsubs = [];
  let publicUnsubs = [];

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
        app = window.firebase.initializeApp(window.FIREBASE_CONFIG);
      } else {
        app = window.firebase.app();
      }
      auth = window.firebase.auth();
      db = window.firebase.firestore();

      try {
        await db.enablePersistence({ synchronizeTabs: true });
      } catch (e) {
        // Safe fallback (private browsing / multi-tab unsupported)
      }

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

  function normalizePhoneDigits(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length < 10) return '';
    return digits.slice(-10);
  }

  async function hashPhone(raw) {
    const last10 = normalizePhoneDigits(raw);
    if (!last10) return '';
    try {
      if (window.crypto && window.crypto.subtle) {
        const enc = new TextEncoder().encode('bfm-v1:' + last10);
        const buf = await window.crypto.subtle.digest('SHA-256', enc);
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {}
    return '';
  }

  function shortPublicName(name) {
    if (!name) return 'ગ્રાહક';
    const p = String(name).trim().split(/\s+/);
    return p.length === 1 ? p[0] : p[0] + ' ' + p[1].charAt(0) + '.';
  }

  async function toPublicOrder(bill) {
    const items = Array.isArray(bill.items) ? bill.items : [];
    const totalQty = Math.round(items.reduce((s, i) => s + (Number(i.qty) || 0), 0) * 100) / 100;
    const itemNames = items.map((i) => String(i.name || '').trim()).filter(Boolean);
    const itemsSummary = items
      .map((i) => String(i.name || '').trim() + ' (' + (Number(i.qty) || 0) + ' ' + String(i.unit || 'કિલો').trim() + ')')
      .join(', ');
    const phoneHash = await hashPhone(bill.customerPhone);

    return {
      billNumber: Number(bill.billNumber),
      date: bill.date || '',
      shortName: shortPublicName(bill.customerName),
      itemNames: itemNames,
      itemsSummary: itemsSummary,
      totalQty: totalQty,
      status: bill.status || 'waiting',
      etaMins: Number(bill.etaMins) || 15,
      waitingAt: bill.waitingAt || bill.createdAt || null,
      processingAt: bill.processingAt || null,
      completedAt: bill.completedAt || null,
      deliveredAt: bill.deliveredAt || null,
      updatedAt: bill.updatedAt || new Date().toISOString(),
      phoneHash: phoneHash
    };
  }

  const WEEK_DAY_ORDER = ['1', '2', '3', '4', '5', '6', '0'];
  const DAY_NAMES_GU = {
    '0': 'રવિવાર',
    '1': 'સોમવાર',
    '2': 'મંગળવાર',
    '3': 'બુધવાર',
    '4': 'ગુરુવાર',
    '5': 'શુક્રવાર',
    '6': 'શનિવાર'
  };

  function shiftToPMIfLegacy(hhmm, minH, maxH) {
    const p = parseHHMM(hhmm);
    if (!p) return hhmm || '';
    if (p.h >= minH && p.h <= maxH) {
      return String(p.h + 12).padStart(2, '0') + ':' + String(p.min).padStart(2, '0');
    }
    return String(p.h).padStart(2, '0') + ':' + String(p.min).padStart(2, '0');
  }

  function getDefaultWeeklySchedule() {
    const base = { closed: false, s1Start: '09:00', s1End: '12:30', s2Start: '15:30', s2End: '21:00', v: 2 };
    const ws = {};
    WEEK_DAY_ORDER.forEach((k) => { ws[k] = Object.assign({}, base); });
    return ws;
  }

  function normalizeWeeklySchedule(ws, fallbackOpen, fallbackClose) {
    const def = getDefaultWeeklySchedule();
    const hasCustom = ws && typeof ws === 'object' && Object.keys(ws).length > 0;
    const out = {};
    WEEK_DAY_ORDER.forEach((k) => {
      const row = hasCustom && ws[k] && typeof ws[k] === 'object' ? ws[k] : null;
      if (row) {
        const isV2 = Number(row.v) >= 2;
        let s1Start = typeof row.s1Start === 'string' ? row.s1Start : '';
        let s1End = typeof row.s1End === 'string' ? row.s1End : '';
        let s2Start = typeof row.s2Start === 'string' ? row.s2Start : '';
        let s2End = typeof row.s2End === 'string' ? row.s2End : '';

        if (!isV2) {
          // Legacy fix: native <input type="time"> often got saved as AM instead of PM
          // e.g. Sunday s1End "01:00" -> "13:00", Shift 2 "03:30"-"09:00" -> "15:30"-"21:00"
          const p1s = parseHHMM(s1Start);
          const p1e = parseHHMM(s1End);
          if (p1s && p1e && p1s.h >= 4 && p1s.h <= 11 && p1e.h >= 0 && p1e.h <= 3) {
            s1End = String(p1e.h + 12).padStart(2, '0') + ':' + String(p1e.min).padStart(2, '0');
          }
          if (s2Start) s2Start = shiftToPMIfLegacy(s2Start, 1, 11);
          if (s2End) s2End = shiftToPMIfLegacy(s2End, 1, 11);
        }

        out[k] = {
          closed: Boolean(row.closed),
          s1Start,
          s1End,
          s2Start,
          s2End,
          v: 2
        };
      } else if (!hasCustom && fallbackOpen && fallbackClose) {
        out[k] = { closed: false, s1Start: fallbackOpen, s1End: fallbackClose, s2Start: '', s2End: '', v: 2 };
      } else {
        out[k] = Object.assign({}, def[k]);
      }
    });
    return out;
  }

  function toPublicShop(shop) {
    const openT = (shop && shop.openTime) || '08:00';
    const closeT = (shop && shop.closeTime) || '21:00';
    const manualStatus = (shop && (shop.manualStatus === 'closed' || shop.manualStatus === 'open')) ? shop.manualStatus : 'auto';
    return {
      name: (shop && shop.name) || 'બિસ્મિલ્લાહ ફ્લોર મિલ',
      tagline: (shop && shop.tagline) || 'બિલિંગ, ઉધાર ખાતું અને લાઈવ ઓર્ડર ટ્રેકિંગ',
      phone: (shop && shop.phone) || '',
      address: (shop && shop.address) || '',
      openTime: openT,
      closeTime: closeT,
      hoursNote: (shop && shop.hoursNote) || '',
      weeklySchedule: normalizeWeeklySchedule(shop && shop.weeklySchedule, shop && shop.openTime, shop && shop.closeTime),
      manualStatus: manualStatus,
      manualReason: (shop && shop.manualReason) || ''
    };
  }

  function round3(n) {
    const v = Number(n);
    return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
  }

  function computeTopCustomers(bills, customers) {
    const custMap = new Map();
    (customers || []).forEach((c) => {
      if (c && c.id) custMap.set(c.id, c);
    });

    const totals = new Map();
    (bills || []).forEach((b) => {
      if (!b) return;
      const linked = b.customerId ? custMap.get(b.customerId) : null;
      const rawName = String((linked && linked.name) || b.customerName || '').trim();
      if (!rawName || rawName === 'રોકડ ગ્રાહક') return;

      let kg = 0;
      (b.items || []).forEach((item) => {
        const qty = Math.max(0, Number(item && item.qty) || 0);
        const unit = String((item && item.unit) || 'કિલો').trim();
        if (unit === 'ક્વિન્ટલ') kg += qty * 100;
        else if (unit === 'કિલો' || !unit) kg += qty;
      });
      if (kg <= 0) return;

      const key = b.customerId ? ('id:' + b.customerId) : ('nm:' + rawName.toLowerCase());
      const prev = totals.get(key) || { name: shortPublicName(rawName), totalKg: 0, orderCount: 0 };
      prev.name = shortPublicName(rawName);
      prev.totalKg = round3(prev.totalKg + kg);
      prev.orderCount += 1;
      totals.set(key, prev);
    });

    return Array.from(totals.values())
      .filter((x) => x.totalKg > 0)
      .sort((a, b) => (b.totalKg - a.totalKg) || (b.orderCount - a.orderCount) || a.name.localeCompare(b.name, 'gu'))
      .slice(0, 10)
      .map((entry, idx) => ({
        rank: idx + 1,
        name: entry.name,
        totalKg: round3(entry.totalKg),
        orderCount: entry.orderCount
      }));
  }

  function parseHHMM(hhmm) {
    const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return { h, min, total: h * 60 + min };
  }

  function formatTimeGU12(hhmm) {
    const p = parseHHMM(hhmm);
    if (!p) return '';
    const period = (p.h >= 4 && p.h < 12) ? 'સવારે'
      : (p.h >= 12 && p.h < 16) ? 'બપોરે'
      : (p.h >= 16 && p.h < 20) ? 'સાંજે'
      : 'રાત્રે';
    const h12 = (p.h % 12) || 12;
    return period + ' ' + h12 + ':' + String(p.min).padStart(2, '0');
  }

  function getShopOpenStatus(openTime, closeTime, nowDate) {
    const o = parseHHMM(openTime || '08:00');
    const c = parseHHMM(closeTime || '21:00');
    if (!o || !c) return null;
    const now = nowDate instanceof Date ? nowDate : new Date();
    const cur = now.getHours() * 60 + now.getMinutes();
    let isOpen = false;
    if (o.total === c.total) isOpen = true;
    else if (o.total < c.total) isOpen = cur >= o.total && cur < c.total;
    else isOpen = cur >= o.total || cur < c.total;
    return {
      isOpen,
      label: isOpen ? 'અત્યારે ખુલ્લું છે' : 'અત્યારે બંધ છે',
      openText: formatTimeGU12(openTime || '08:00'),
      closeText: formatTimeGU12(closeTime || '21:00'),
      rangeText: formatTimeGU12(openTime || '08:00') + ' થી ' + formatTimeGU12(closeTime || '21:00')
    };
  }

  function isWithinShift(curMins, startStr, endStr) {
    const o = parseHHMM(startStr);
    const c = parseHHMM(endStr);
    if (!o || !c) return false;
    if (o.total === c.total) return true;
    if (o.total < c.total) return curMins >= o.total && curMins < c.total;
    return curMins >= o.total || curMins < c.total;
  }

  function formatShiftText(startStr, endStr) {
    const o = formatTimeGU12(startStr);
    const c = formatTimeGU12(endStr);
    if (!o || !c) return '';
    return o + ' થી ' + c;
  }

  function getShopDetailedStatus(shop, nowDate) {
    const now = nowDate instanceof Date ? nowDate : new Date();
    const curMins = now.getHours() * 60 + now.getMinutes();
    const todayKey = String(now.getDay());
    const ws = normalizeWeeklySchedule(shop && shop.weeklySchedule, shop && shop.openTime, shop && shop.closeTime);
    const manualStatus = (shop && (shop.manualStatus === 'closed' || shop.manualStatus === 'open')) ? shop.manualStatus : 'auto';
    const manualReason = String((shop && shop.manualReason) || '').trim();

    const weekRows = WEEK_DAY_ORDER.map((k) => {
      const d = ws[k];
      const s1Text = d.closed ? '' : formatShiftText(d.s1Start, d.s1End);
      const s2Text = d.closed ? '' : formatShiftText(d.s2Start, d.s2End);
      const shifts = [s1Text, s2Text].filter(Boolean);
      const text = (d.closed || shifts.length === 0) ? 'બંધ (રજા)' : shifts.join(' • ');
      return {
        key: k,
        dayName: DAY_NAMES_GU[k],
        isToday: k === todayKey,
        closed: Boolean(d.closed || shifts.length === 0),
        s1Text,
        s2Text,
        text
      };
    });

    const todayRow = weekRows.find((r) => r.key === todayKey) || weekRows[0];
    const td = ws[todayKey];
    let autoOpen = false;
    let activeShiftLabel = '';
    if (td && !td.closed) {
      if (isWithinShift(curMins, td.s1Start, td.s1End)) {
        autoOpen = true;
        activeShiftLabel = td.s2Start && td.s2End ? 'સવારની પાળી' : '';
      } else if (isWithinShift(curMins, td.s2Start, td.s2End)) {
        autoOpen = true;
        activeShiftLabel = 'બપોર/સાંજની પાળી';
      }
    }

    let isOpen = autoOpen;
    let isManual = false;
    if (manualStatus === 'closed') { isOpen = false; isManual = true; }
    else if (manualStatus === 'open') { isOpen = true; isManual = true; }

    let label = isOpen ? 'અત્યારે ખુલ્લું છે' : 'અત્યારે બંધ છે';
    if (isManual) label += ' (મેન્યુઅલ)';

    return {
      isOpen,
      autoOpen,
      isManual,
      manualStatus,
      manualReason,
      label,
      todayKey,
      todayName: todayRow.dayName,
      todayClosed: todayRow.closed,
      todayText: todayRow.text,
      rangeText: todayRow.text,
      activeShiftLabel,
      weekRows
    };
  }

  function clearUnsubs(list) {
    while (list.length) {
      const fn = list.pop();
      try { if (typeof fn === 'function') fn(); } catch (e) {}
    }
  }

  function startPublicListeners(callbacks) {
    if (!db) return;
    clearUnsubs(publicUnsubs);

    const unsubShop = db.collection('publicShop').doc('info').onSnapshot(
      (snap) => {
        if (snap.exists && callbacks.onPublicShop) {
          callbacks.onPublicShop(snap.data());
        }
      },
      (err) => { if (callbacks.onError) callbacks.onError(err); }
    );
    publicUnsubs.push(unsubShop);

    const unsubOrders = db.collection('publicOrders')
      .where('status', 'in', PUBLIC_STATUSES)
      .onSnapshot(
        (snap) => {
          const orders = [];
          snap.forEach((doc) => orders.push(doc.data()));
          if (callbacks.onPublicOrders) callbacks.onPublicOrders(orders);
        },
        (err) => { if (callbacks.onError) callbacks.onError(err); }
      );
    publicUnsubs.push(unsubOrders);
  }

  function stopPublicListeners() {
    clearUnsubs(publicUnsubs);
  }

  function startAdminListeners(callbacks) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    clearUnsubs(adminUnsubs);

    adminUnsubs.push(
      db.collection('privateSettings').doc('main').onSnapshot(
        (snap) => {
          if (callbacks.onSettings) callbacks.onSettings(snap.exists ? snap.data() : null);
        },
        (err) => { if (callbacks.onError) callbacks.onError(err); }
      )
    );

    adminUnsubs.push(
      db.collection('privateCustomers').onSnapshot(
        (snap) => {
          const list = [];
          snap.forEach((d) => list.push(d.data()));
          if (callbacks.onCustomers) callbacks.onCustomers(list);
        },
        (err) => { if (callbacks.onError) callbacks.onError(err); }
      )
    );

    adminUnsubs.push(
      db.collection('privateBills').onSnapshot(
        (snap) => {
          const list = [];
          snap.forEach((d) => list.push(d.data()));
          list.sort((a, b) => (Number(b.billNumber) || 0) - (Number(a.billNumber) || 0));
          if (callbacks.onBills) callbacks.onBills(list);
        },
        (err) => { if (callbacks.onError) callbacks.onError(err); }
      )
    );

    adminUnsubs.push(
      db.collection('privatePayments').onSnapshot(
        (snap) => {
          const list = [];
          snap.forEach((d) => list.push(d.data()));
          list.sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));
          if (callbacks.onPayments) callbacks.onPayments(list);
        },
        (err) => { if (callbacks.onError) callbacks.onError(err); }
      )
    );

    if (callbacks.onComplaints) {
      adminUnsubs.push(
        db.collection('publicComplaints').onSnapshot(
          (snap) => {
            const list = [];
            snap.forEach((d) => list.push(d.data()));
            list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
            callbacks.onComplaints(list);
          },
          (err) => {
            if (callbacks.onComplaintsError) callbacks.onComplaintsError(err);
          }
        )
      );
    }
  }

  function stopAdminListeners() {
    clearUnsubs(adminUnsubs);
  }

  async function lookupPublicOrder(rawQuery) {
    if (!db) return null;
    const cleaned = String(rawQuery || '').trim().replace(/^#/, '');
    if (!cleaned) return null;

    if (/^\d{1,6}$/.test(cleaned)) {
      const snap = await db.collection('publicOrders').doc(cleaned).get();
      if (snap.exists) return [snap.data()];
      return [];
    }

    const phoneHash = await hashPhone(cleaned);
    if (phoneHash) {
      const qSnap = await db.collection('publicOrders').where('phoneHash', '==', phoneHash).get();
      const rows = [];
      qSnap.forEach((d) => rows.push(d.data()));
      rows.sort((a, b) => (Number(b.billNumber) || 0) - (Number(a.billNumber) || 0));
      return rows;
    }

    return [];
  }

  async function saveSettings(stateObj) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const batch = db.batch();
    batch.set(db.collection('privateSettings').doc('main'), {
      shop: stateObj.shop,
      rates: stateObj.rates,
      nextBillNumber: Number(stateObj.nextBillNumber) || 1001,
      soundEnabled: Boolean(stateObj.soundEnabled),
      updatedAt: new Date().toISOString()
    }, { merge: true });
    const pubShopData = toPublicShop(stateObj.shop);
    if (Array.isArray(stateObj.rates)) {
      pubShopData.publicRates = stateObj.rates.map((r) => ({
        name: String(r.name || '').trim(),
        unit: String(r.unit || 'કિલો').trim(),
        rate: Number(r.rate) || 0
      })).filter((r) => r.name);
    }
    if (Array.isArray(stateObj.bills)) {
      pubShopData.topCustomers = computeTopCustomers(stateObj.bills, stateObj.customers || []);
      pubShopData.topUpdatedAt = new Date().toISOString();
    }
    batch.set(db.collection('publicShop').doc('info'), pubShopData, { merge: true });
    await batch.commit();
  }

  async function saveShopManualStatus(shopObj) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const manualStatus = (shopObj && (shopObj.manualStatus === 'closed' || shopObj.manualStatus === 'open')) ? shopObj.manualStatus : 'auto';
    const manualReason = String((shopObj && shopObj.manualReason) || '').trim();
    const batch = db.batch();
    batch.set(db.collection('privateSettings').doc('main'), {
      shop: { manualStatus, manualReason },
      updatedAt: new Date().toISOString()
    }, { merge: true });
    batch.set(db.collection('publicShop').doc('info'), {
      manualStatus,
      manualReason
    }, { merge: true });
    await batch.commit();
  }

  async function saveCustomer(customer, topCustomers) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const batch = db.batch();
    batch.set(db.collection('privateCustomers').doc(customer.id), customer);
    if (Array.isArray(topCustomers)) {
      batch.set(db.collection('publicShop').doc('info'), {
        topCustomers: topCustomers,
        topUpdatedAt: new Date().toISOString()
      }, { merge: true });
    }
    await batch.commit();
  }

  async function deleteCustomer(customerId) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    await db.collection('privateCustomers').doc(customerId).delete();
  }

  async function saveBill(bill, extraCustomer, extraPayment, nextBillNumber, topCustomers) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const batch = db.batch();
    if (extraCustomer) {
      batch.set(db.collection('privateCustomers').doc(extraCustomer.id), extraCustomer);
    }
    batch.set(db.collection('privateBills').doc(bill.id), bill);
    const pubDoc = await toPublicOrder(bill);
    batch.set(db.collection('publicOrders').doc(String(bill.billNumber)), pubDoc);
    if (extraPayment) {
      batch.set(db.collection('privatePayments').doc(extraPayment.id), extraPayment);
    }
    if (nextBillNumber) {
      batch.set(db.collection('privateSettings').doc('main'), { nextBillNumber: Number(nextBillNumber) }, { merge: true });
    }
    if (Array.isArray(topCustomers)) {
      batch.set(db.collection('publicShop').doc('info'), {
        topCustomers: topCustomers,
        topUpdatedAt: new Date().toISOString()
      }, { merge: true });
    }
    await batch.commit();
  }

  async function updateBillStatus(bill) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const batch = db.batch();
    batch.update(db.collection('privateBills').doc(bill.id), {
      status: bill.status,
      waitingAt: bill.waitingAt || null,
      processingAt: bill.processingAt || null,
      completedAt: bill.completedAt || null,
      deliveredAt: bill.deliveredAt || null,
      updatedAt: bill.updatedAt
    });
    const pubDoc = await toPublicOrder(bill);
    batch.set(db.collection('publicOrders').doc(String(bill.billNumber)), pubDoc);
    await batch.commit();
  }

  async function updateBillPayment(bill) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    await db.collection('privateBills').doc(bill.id).update({
      paidOnBill: bill.paidOnBill,
      paymentMode: bill.paymentMode,
      updatedAt: bill.updatedAt
    });
  }

  async function deleteBill(bill, paymentIds, topCustomers) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const batch = db.batch();
    batch.delete(db.collection('privateBills').doc(bill.id));
    batch.delete(db.collection('publicOrders').doc(String(bill.billNumber)));
    (paymentIds || []).forEach((pid) => {
      batch.delete(db.collection('privatePayments').doc(pid));
    });
    if (Array.isArray(topCustomers)) {
      batch.set(db.collection('publicShop').doc('info'), {
        topCustomers: topCustomers,
        topUpdatedAt: new Date().toISOString()
      }, { merge: true });
    }
    await batch.commit();
  }

  async function savePayment(payment) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    await db.collection('privatePayments').doc(payment.id).set(payment);
  }

  function normalizeComplaintTicket(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!s) return '';
    let m = s.match(/^CMP-?(\d{3,6})$/);
    if (m) return 'CMP-' + m[1];
    m = s.match(/^#?(\d{4,6})$/);
    if (m) return 'CMP-' + m[1];
    return '';
  }

  async function submitComplaint(payload) {
    if (!db) throw new Error('Firebase તૈયાર નથી');
    const id = 'cmp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const ticketNum = String(Math.floor(1000 + Math.random() * 9000));
    const ticket = 'CMP-' + ticketNum;
    const nowIso = new Date().toISOString();
    const category = String(payload.category || 'અન્ય ફરિયાદ').trim().slice(0, 60);
    const token = String(payload.token || '').trim().replace(/^#/, '').slice(0, 12);
    const doc = {
      id: id,
      ticket: ticket,
      name: String(payload.name || '').trim().slice(0, 80),
      phone: String(payload.phone || '').trim().slice(0, 20),
      token: token,
      category: category,
      message: String(payload.message || '').trim().slice(0, 1000),
      status: 'open',
      createdAt: nowIso,
      lang: String(payload.lang || 'gu').slice(0, 8)
    };
    await db.collection('publicComplaints').doc(id).set(doc);
    // Privacy-safe public status stub so customer can track immediately (NO name/phone/message)
    try {
      await db.collection('publicComplaintStatus').doc(ticket).set({
        ticket: ticket,
        category: category,
        status: 'open',
        adminNote: '',
        token: token,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    } catch (e) {
      // Do not fail submission if publicComplaintStatus rules are not published yet
      console.warn('publicComplaintStatus stub skipped:', e);
    }
    return doc;
  }

  async function lookupComplaintStatus(rawTicket) {
    if (!db) throw new Error('Firebase તૈયાર નથી');
    const ticket = normalizeComplaintTicket(rawTicket);
    if (!ticket) return null;
    const snap = await db.collection('publicComplaintStatus').doc(ticket).get();
    return snap.exists ? snap.data() : null;
  }

  async function updateComplaint(complaintId, status, adminNote, meta) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const cleanStatus = (status === 'resolved' || status === 'in_progress') ? status : 'open';
    const cleanNote = String(adminNote || '').trim().slice(0, 500);
    const nowIso = new Date().toISOString();
    await db.collection('publicComplaints').doc(complaintId).update({
      status: cleanStatus,
      adminNote: cleanNote,
      updatedAt: nowIso
    });
    const info = meta || {};
    const ticket = normalizeComplaintTicket(info.ticket);
    if (ticket) {
      await db.collection('publicComplaintStatus').doc(ticket).set({
        ticket: ticket,
        category: String(info.category || 'અન્ય ફરિયાદ').trim().slice(0, 60),
        status: cleanStatus,
        adminNote: cleanNote,
        token: String(info.token || '').trim().replace(/^#/, '').slice(0, 12),
        createdAt: String(info.createdAt || nowIso),
        updatedAt: nowIso
      }, { merge: true });
    }
  }

  async function deleteComplaint(complaintId, ticketRaw) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    await db.collection('publicComplaints').doc(complaintId).delete();
    const ticket = normalizeComplaintTicket(ticketRaw);
    if (ticket) {
      try {
        await db.collection('publicComplaintStatus').doc(ticket).delete();
      } catch (e) {
        console.warn('publicComplaintStatus delete skipped:', e);
      }
    }
  }

  async function commitOpsInChunks(ops) {
    const CHUNK = 350;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = db.batch();
      ops.slice(i, i + CHUNK).forEach((fn) => fn(batch));
      await batch.commit();
    }
  }

  async function uploadFullState(stateObj) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const ops = [];
    ops.push((b) => b.set(db.collection('privateSettings').doc('main'), {
      shop: stateObj.shop,
      rates: stateObj.rates,
      nextBillNumber: Number(stateObj.nextBillNumber) || 1001,
      soundEnabled: Boolean(stateObj.soundEnabled),
      updatedAt: new Date().toISOString()
    }));
    const fullPubShop = toPublicShop(stateObj.shop);
    if (Array.isArray(stateObj.rates)) {
      fullPubShop.publicRates = stateObj.rates.map((r) => ({
        name: String(r.name || '').trim(),
        unit: String(r.unit || 'કિલો').trim(),
        rate: Number(r.rate) || 0
      })).filter((r) => r.name);
    }
    fullPubShop.topCustomers = computeTopCustomers(stateObj.bills || [], stateObj.customers || []);
    fullPubShop.topUpdatedAt = new Date().toISOString();
    ops.push((b) => b.set(db.collection('publicShop').doc('info'), fullPubShop, { merge: true }));

    (stateObj.customers || []).forEach((c) => {
      ops.push((b) => b.set(db.collection('privateCustomers').doc(c.id), c));
    });
    for (const bill of (stateObj.bills || [])) {
      const pubDoc = await toPublicOrder(bill);
      ops.push((b) => b.set(db.collection('privateBills').doc(bill.id), bill));
      ops.push((b) => b.set(db.collection('publicOrders').doc(String(bill.billNumber)), pubDoc));
    }
    (stateObj.payments || []).forEach((p) => {
      ops.push((b) => b.set(db.collection('privatePayments').doc(p.id), p));
    });
    await commitOpsInChunks(ops);
  }

  async function clearOrdersAndCustomers(bills, customers, payments, settingsState) {
    if (!db || !currentUser || !isAllowedAdmin(currentUser)) return;
    const ops = [];
    (bills || []).forEach((bill) => {
      ops.push((b) => b.delete(db.collection('privateBills').doc(bill.id)));
      ops.push((b) => b.delete(db.collection('publicOrders').doc(String(bill.billNumber))));
    });
    (customers || []).forEach((c) => {
      ops.push((b) => b.delete(db.collection('privateCustomers').doc(c.id)));
    });
    (payments || []).forEach((p) => {
      ops.push((b) => b.delete(db.collection('privatePayments').doc(p.id)));
    });
    ops.push((b) => b.set(db.collection('privateSettings').doc('main'), {
      nextBillNumber: 1001,
      shop: settingsState.shop,
      rates: settingsState.rates,
      soundEnabled: Boolean(settingsState.soundEnabled),
      updatedAt: new Date().toISOString()
    }, { merge: true }));
    ops.push((b) => b.set(db.collection('publicShop').doc('info'), {
      topCustomers: [],
      topUpdatedAt: new Date().toISOString()
    }, { merge: true }));
    await commitOpsInChunks(ops);
  }

  window.MillCloud = {
    isConfigured,
    isReady: () => initialized,
    getCurrentUser: () => currentUser,
    isAllowedAdmin,
    init,
    onAuthChanged(cb) {
      if (!auth) return () => {};
      return auth.onAuthStateChanged((user) => {
        currentUser = user || null;
        cb(currentUser, isAllowedAdmin(currentUser));
      });
    },
    async signIn(email, password) {
      if (!auth) throw new Error('Firebase તૈયાર નથી');
      const cred = await auth.signInWithEmailAndPassword(email, password);
      if (!isAllowedAdmin(cred.user)) {
        await auth.signOut();
        throw new Error('આ ઈમેલને દુકાનદાર પેનલની પરવાનગી નથી');
      }
      return cred.user;
    },
    async signOut() {
      stopAdminListeners();
      if (auth) await auth.signOut();
      currentUser = null;
    },
    startPublicListeners,
    stopPublicListeners,
    startAdminListeners,
    stopAdminListeners,
    lookupPublicOrder,
    saveSettings,
    saveShopManualStatus,
    saveCustomer,
    deleteCustomer,
    saveBill,
    updateBillStatus,
    updateBillPayment,
    deleteBill,
    savePayment,
    submitComplaint,
    lookupComplaintStatus,
    normalizeComplaintTicket,
    updateComplaint,
    deleteComplaint,
    uploadFullState,
    clearOrdersAndCustomers,
    shortPublicName,
    formatTimeGU12,
    getShopOpenStatus,
    getShopDetailedStatus,
    getDefaultWeeklySchedule,
    normalizeWeeklySchedule,
    WEEK_DAY_ORDER,
    DAY_NAMES_GU,
    computeTopCustomers
  };
})();
