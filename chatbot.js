/* ==========================================================================
   બિસ્મિલ્લાહ ફ્લોર મિલ — Smart Customer Support & Complaint Assistant
   - Polite, professional automatic replies in Gujarati / Hindi / Hinglish
   - Pulls live shop timings, address, phone, public rates, and token status
   - Saves complaints securely to Firestore publicComplaints (admin-only read)
   - Graceful WhatsApp escalation when phone is set or cloud rules pending
   ========================================================================== */

(function () {
  'use strict';

  let getShopFn = () => ({ name: 'બિસ્મિલ્લાહ ફ્લોર મિલ' });
  let isOpen = false;
  let formVisible = false;
  let awaitingTicket = false;
  let messagesEl = null;
  let drawerEl = null;
  let inputEl = null;
  let formWrapEl = null;
  const RECENT_TICKETS_KEY = 'bfm_recent_tickets_v1';

  function loadRecentTickets() {
    try {
      const raw = localStorage.getItem(RECENT_TICKETS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((t) => typeof t === 'string' && /^CMP-\d+$/i.test(t)).slice(0, 5) : [];
    } catch (e) {
      return [];
    }
  }

  function saveRecentTicket(ticket) {
    const clean = String(ticket || '').trim().toUpperCase();
    if (!/^CMP-\d+$/.test(clean)) return;
    try {
      const next = [clean].concat(loadRecentTickets().filter((t) => t !== clean)).slice(0, 5);
      localStorage.setItem(RECENT_TICKETS_KEY, JSON.stringify(next));
    } catch (e) {}
  }

  function formatDateTimeGU(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) + ', ' +
        d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    } catch (e) {
      return '';
    }
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function formatNum(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '0';
    const r = Math.round(v * 100) / 100;
    return r.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function detectLang(text) {
    if (/[\u0900-\u097F]/.test(text)) return 'hi';
    if (/[\u0A80-\u0AFF]/.test(text)) return 'gu';
    return 'gu';
  }

  function getPhoneDigits(raw) {
    const d = String(raw || '').replace(/\D/g, '');
    if (d.length === 10) return '91' + d;
    if (d.length >= 11) return d;
    return '';
  }

  function buildWhatsAppUrl(text) {
    const shop = getShopFn() || {};
    const phone = getPhoneDigits(shop.phone);
    if (!phone) return '';
    return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text);
  }

  function addBotMessage(htmlText, actionsHtml) {
    if (!messagesEl) return;
    const row = document.createElement('div');
    row.className = 'chat-msg bot';
    row.innerHTML = '<div class="chat-bubble">' + htmlText + (actionsHtml ? '<div class="chat-msg-actions">' + actionsHtml + '</div>' : '') + '</div>';
    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function addUserMessage(text) {
    if (!messagesEl) return;
    const row = document.createElement('div');
    row.className = 'chat-msg user';
    row.innerHTML = '<div class="chat-bubble">' + escapeHtml(text) + '</div>';
    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function getContactActionsHtml(prefillText) {
    const shop = getShopFn() || {};
    const btns = [];
    if (shop.phone) {
      btns.push('<a class="chat-action-btn" href="tel:' + escapeHtml(shop.phone.replace(/[^\d+]/g, '')) + '">📞 કોલ</a>');
      const wa = buildWhatsAppUrl(prefillText || ('નમસ્તે ' + (shop.name || 'બિસ્મિલ્લાહ ફ્લોર મિલ') + ', મારે મદદ જોઈએ છે.'));
      if (wa) btns.push('<a class="chat-action-btn" href="' + escapeHtml(wa) + '" target="_blank" rel="noopener">💬 WhatsApp</a>');
    }
    btns.push('<button type="button" class="chat-action-btn primary" data-chat-open-complaint="1">📝 ફરિયાદ નોંધાવો</button>');
    return btns.join('');
  }

  function replyHours(lang) {
    const shop = getShopFn() || {};
    const st = (window.MillCloud && window.MillCloud.getShopDetailedStatus)
      ? window.MillCloud.getShopDetailedStatus(shop)
      : null;

    if (!st) {
      return addBotMessage(
        lang === 'hi'
          ? 'दुकान के समय की जानकारी अभी लोड हो रही है। कृपया थोड़ी देर बाद फिर देखें।'
          : 'દુકાનના સમયની માહિતી હમણાં લોડ થઈ રહી છે. કૃપા કરીને થોડી વાર પછી ફરી જુઓ.'
      );
    }

    const weekLines = st.weekRows.map((r) =>
      '<div><strong>' + escapeHtml(r.dayName) + (r.isToday ? ' (આજે)' : '') + ':</strong> ' + escapeHtml(r.text) + '</div>'
    ).join('');

    const reasonLine = (st.manualStatus === 'closed' && st.manualReason)
      ? '<div style="margin-top:4px;font-weight:700;color:var(--error);">કારણ: ' + escapeHtml(st.manualReason) + '</div>'
      : (st.manualStatus === 'open' && st.manualReason)
        ? '<div style="margin-top:4px;font-weight:700;color:var(--success);">' + escapeHtml(st.manualReason) + '</div>'
        : '';

    const head = lang === 'hi'
      ? '<strong>' + escapeHtml(shop.name || 'બિસ્મિલ્લાહ ફ્લોર મિલ') + '</strong> का अभी स्टेटस: <strong>' + escapeHtml(st.label) + '</strong><br/>आज (' + escapeHtml(st.todayName) + '): ' + escapeHtml(st.todayText)
      : '<strong>' + escapeHtml(shop.name || 'બિસ્મિલ્લાહ ફ્લોર મિલ') + '</strong> હાલનું સ્ટેટસ: <strong>' + escapeHtml(st.label) + '</strong><br/>આજે (' + escapeHtml(st.todayName) + '): ' + escapeHtml(st.todayText);

    addBotMessage(
      head + reasonLine +
      '<div class="chat-sublist">' + weekLines + '</div>' +
      (shop.hoursNote ? '<div style="margin-top:4px;opacity:0.85;">' + escapeHtml(shop.hoursNote) + '</div>' : '')
    );
  }

  function replyRates(lang) {
    const shop = getShopFn() || {};
    const rates = Array.isArray(shop.publicRates) ? shop.publicRates : [];
    if (rates.length === 0) {
      addBotMessage(
        lang === 'hi'
          ? 'ताज़ा रेट लिस्ट के लिए कृपया दुकान पर संपर्क करें — हम आपको सही और साफ़ रेट बताएंगे।'
          : 'તાજા ભાવ / રેટ લિસ્ટ માટે કૃપા કરીને દુકાન પર સંપર્ક કરો. અમે તમને સાચો ભાવ જણાવીશું.',
        getContactActionsHtml(lang === 'hi' ? 'नमस्ते, मुझे रेट लिस्ट की जानकारी चाहिए।' : 'નમસ્તે, મારે ભાવ / રેટ લિસ્ટની માહિતી જોઈએ છે.')
      );
      return;
    }

    const lines = rates.slice(0, 15).map((r) =>
      '<div class="chat-rate-row"><span>' + escapeHtml(r.name) + '</span><strong>₹' + formatNum(r.rate) + '/' + escapeHtml(r.unit || 'કિલો') + '</strong></div>'
    ).join('');

    addBotMessage(
      (lang === 'hi' ? '<strong>हमारी ताज़ा रेट लिस्ट:</strong>' : '<strong>અમારી તાજી રેટ લિસ્ટ:</strong>') +
      '<div class="chat-sublist">' + lines + '</div>' +
      '<div style="margin-top:6px;font-size:12px;opacity:0.85;">' +
      (lang === 'hi' ? 'अगर बिल या रेट से जुड़ा कोई सवाल हो, तो नीचे शिकायत दर्ज कर सकते हैं।' : 'જો બિલ કે ભાવ અંગે કોઈ પ્રશ્ન હોય તો નીચે ફરિયાદ નોંધાવી શકો છો.') +
      '</div>',
      getContactActionsHtml()
    );
  }

  function replyContact(lang) {
    const shop = getShopFn() || {};
    const lines = ['<strong>' + escapeHtml(shop.name || 'બિસ્મિલ્લાહ ફ્લોર મિલ') + '</strong>'];
    if (shop.address) lines.push('📍 ' + escapeHtml(shop.address));
    if (shop.phone) lines.push('📞 ' + escapeHtml(shop.phone));
    if (!shop.address && !shop.phone) {
      lines.push(lang === 'hi' ? 'आप नीचे फ़ॉर्म से सीधे शिकायत या संदेश भेज सकते हैं।' : 'તમે નીચેના ફોર્મથી સીધી ફરિયાદ અથવા સંદેશ મોકલી શકો છો.');
    }
    addBotMessage(lines.join('<br/>'), getContactActionsHtml());
  }

  async function replyTokenLookup(tokenOrPhone, lang) {
    if (!window.MillCloud || !window.MillCloud.lookupPublicOrder) {
      addBotMessage(lang === 'hi' ? 'लाइव ट्रैकिंग अभी उपलब्ध नहीं है।' : 'લાઈવ ટ્રેકિંગ હમણાં ઉપલબ્ધ નથી.');
      return;
    }
    addBotMessage(lang === 'hi' ? 'आपका ऑर्डर खोज रहा हूँ...' : 'તમારો ઓર્ડર શોધાઈ રહ્યો છે...');
    try {
      const rows = await window.MillCloud.lookupPublicOrder(tokenOrPhone);
      if (!rows || rows.length === 0) {
        addBotMessage(
          lang === 'hi'
            ? '<strong>"' + escapeHtml(tokenOrPhone) + '"</strong> से कोई ऑर्डर नहीं मिला। कृपया सही टोकन नंबर या पूरा 10 अंकों का मोबाइल नंबर लिखें।'
            : '<strong>"' + escapeHtml(tokenOrPhone) + '"</strong> થી કોઈ ઓર્ડર મળ્યો નથી. કૃપા કરીને સાચો ટોકન નંબર અથવા 10 અંકનો મોબાઇલ નંબર લખો.',
          getContactActionsHtml()
        );
        return;
      }
      const o = rows[0];
      const stMap = {
        waiting: lang === 'hi' ? 'वेटिंग में (कतार में है)' : 'વેઇટિંગમાં (કતારમાં છે)',
        processing: lang === 'hi' ? 'प्रोसेसिंग में (पिसाई चालू है)' : 'પ્રોસેસિંગમાં (દળણાઈ ચાલુ છે)',
        completed: lang === 'hi' ? 'तैयार / कंप्लीट — दुकान से ले जा सकते हैं' : 'તૈયાર / કમ્પ્લીટ — દુકાન પરથી લઈ જઈ શકો છો',
        delivered: lang === 'hi' ? 'डिलीवर हो गया' : 'ડિલિવર થઈ ગયું'
      };
      addBotMessage(
        '<strong>ટોકન #' + escapeHtml(o.billNumber) + '</strong> (' + escapeHtml(o.shortName || 'ગ્રાહક') + ')<br/>' +
        (lang === 'hi' ? 'स्टेटस: ' : 'સ્ટેટસ: ') + '<strong>' + escapeHtml(stMap[o.status] || o.status) + '</strong><br/>' +
        escapeHtml(o.itemsSummary || '') +
        (o.status === 'waiting' || o.status === 'processing'
          ? '<br/><span style="font-size:12px;opacity:0.85;">' + (lang === 'hi' ? 'अनुमानित समय: ~' : 'અંદાજિત સમય: ~') + (Number(o.etaMins) || 15) + (lang === 'hi' ? ' मिनट' : ' મિનિટ') + '</span>'
          : ''),
        '<button type="button" class="chat-action-btn" data-chat-jump-token="' + escapeHtml(o.billNumber) + '">🔍 લાઈવ કાર્ડ જુઓ</button>' +
        (o.status === 'waiting' || o.status === 'processing' ? '<button type="button" class="chat-action-btn primary" data-chat-open-complaint="મોડું / સમય">📝 ફરિયાદ</button>' : '')
      );
    } catch (e) {
      addBotMessage(
        lang === 'hi' ? 'अभी ऑर्डर स्टेटस लोड नहीं हो पाया। कृपया थोड़ी देर बाद कोशिश करें।' : 'હમણાં ઓર્ડર સ્ટેટસ લોડ થઈ શક્યું નથી. કૃપા કરીને થોડી વાર પછી પ્રયાસ કરો.'
      );
    }
  }

  function promptTicketStatus(lang) {
    awaitingTicket = true;
    const recent = loadRecentTickets();
    const recentBtns = recent.map((t) =>
      '<button type="button" class="chat-action-btn primary" data-chat-check-ticket="' + escapeHtml(t) + '">🎫 ' + escapeHtml(t) + '</button>'
    ).join('');
    addBotMessage(
      (lang === 'hi'
        ? 'अपनी शिकायत का स्टेटस और दुकानदार का जवाब देखने के लिए कृपया अपना <strong>टिकट नंबर</strong> लिखें (जैसे <code>CMP-4821</code>):'
        : 'તમારી ફરિયાદનું સ્ટેટસ અને દુકાનદારનો જવાબ જોવા માટે તમારો <strong>ટિકિટ નંબર</strong> લખો (દા.ત. <code>CMP-4821</code>):'),
      recentBtns || ''
    );
    if (inputEl) inputEl.focus();
  }

  async function replyTicketLookup(rawTicket, lang) {
    awaitingTicket = false;
    const norm = (window.MillCloud && window.MillCloud.normalizeComplaintTicket)
      ? window.MillCloud.normalizeComplaintTicket(rawTicket)
      : '';
    if (!norm) {
      addBotMessage(
        lang === 'hi'
          ? 'कृपया सही टिकट नंबर लिखें (जैसे <code>CMP-4821</code>)।'
          : 'કૃપા કરીને સાચો ટિકિટ નંબર લખો (દા.ત. <code>CMP-4821</code>).'
      );
      return;
    }
    if (!window.MillCloud || !window.MillCloud.lookupComplaintStatus) {
      addBotMessage(lang === 'hi' ? 'टिकट ट्रैकिंग अभी उपलब्ध नहीं है।' : 'ટિકિટ ટ્રેકિંગ હમણાં ઉપલબ્ધ નથી.');
      return;
    }
    addBotMessage(lang === 'hi' ? '<strong>' + escapeHtml(norm) + '</strong> का स्टेटस खोज रहा हूँ...' : '<strong>' + escapeHtml(norm) + '</strong> નું સ્ટેટસ શોધાઈ રહ્યું છે...');
    try {
      const doc = await window.MillCloud.lookupComplaintStatus(norm);
      if (!doc) {
        addBotMessage(
          lang === 'hi'
            ? '<strong>' + escapeHtml(norm) + '</strong> टिकट अभी नहीं मिला। कृपया टिकट नंबर जाँचें (या यदि दुकानदार ने अभी जवाब नहीं दिया है तो थोड़ी देर बाद देखें)।'
            : '<strong>' + escapeHtml(norm) + '</strong> ટિકિટ હજુ મળ્યો નથી. કૃપા કરીને ટિકિટ નંબર તપાસો (અથવા દુકાનદાર અપડેટ કરે પછી ફરી જુઓ).',
          getContactActionsHtml((lang === 'hi' ? 'मेरी शिकायत टिकट ' : 'મારો ફરિયાદ ટિકિટ ') + norm + ' के बारे में जानकारी चाहिए।')
        );
        return;
      }

      saveRecentTicket(doc.ticket || norm);
      const status = (doc.status === 'resolved' || doc.status === 'in_progress') ? doc.status : 'open';
      const badgeMap = {
        open: lang === 'hi' ? 'नई / प्राप्त हुई' : 'નવી / મળી છે',
        in_progress: lang === 'hi' ? 'जाँच चालू है' : 'તપાસ ચાલુ છે',
        resolved: lang === 'hi' ? 'हल हो गई' : 'ઉકેલાઈ ગઈ'
      };
      const s1Cls = 'done';
      const s2Cls = status === 'resolved' ? 'done' : (status === 'in_progress' ? 'active' : '');
      const s3Cls = status === 'resolved' ? 'done' : '';
      const replyText = String(doc.adminNote || '').trim();
      const updatedStr = formatDateTimeGU(doc.updatedAt || doc.createdAt);

      const cardHtml =
        '<div class="chat-ticket-card">' +
        '  <div class="chat-ticket-head">' +
        '    <strong class="tabular-nums">🎫 ' + escapeHtml(doc.ticket || norm) + '</strong>' +
        '    <span class="chat-ticket-badge ' + status + '">' + escapeHtml(badgeMap[status]) + '</span>' +
        '  </div>' +
        '  <div style="font-size:0.74rem;opacity:0.85;">' +
             escapeHtml(doc.category || 'અન્ય ફરિયાદ') +
             (doc.token ? ' • ટોકન #' + escapeHtml(doc.token) : '') +
             (updatedStr ? ' • ' + escapeHtml(updatedStr) : '') +
        '  </div>' +
        '  <div class="chat-ticket-steps">' +
        '    <div class="chat-ticket-step ' + s1Cls + '">1. ' + (lang === 'hi' ? 'मिली' : 'મળી') + '</div>' +
        '    <div class="chat-ticket-step ' + s2Cls + '">2. ' + (lang === 'hi' ? 'जाँच' : 'તપાસ') + '</div>' +
        '    <div class="chat-ticket-step ' + s3Cls + '">3. ' + (lang === 'hi' ? 'हल' : 'ઉકેલ') + '</div>' +
        '  </div>' +
             (replyText
               ? '<div class="chat-reply-box"><strong>💬 ' + (lang === 'hi' ? 'दुकानदार का जवाब:' : 'દુકાનદારનો જવાબ:') + '</strong><br/>' + escapeHtml(replyText) + '</div>'
               : '<div class="chat-reply-box empty">' + (lang === 'hi' ? 'अभी दुकानदार का जवाब आना बाकी है — हम जल्द ही इसे देखकर जवाब देंगे।' : 'હજુ દુકાનદારનો જવાબ આવવાનો બાકી છે — અમે જલ્દી તપાસીને જવાબ આપીશું.') + '</div>') +
        '</div>';

      const waUrl = buildWhatsAppUrl('[' + (doc.ticket || norm) + '] મારી ફરિયાદ અંગે અપડેટ જોઈએ છે.');
      addBotMessage(
        cardHtml,
        '<button type="button" class="chat-action-btn primary" data-chat-check-ticket="' + escapeHtml(doc.ticket || norm) + '">↻ રિફ્રેશ કરો</button>' +
        (waUrl ? '<a class="chat-action-btn" href="' + escapeHtml(waUrl) + '" target="_blank" rel="noopener">💬 WhatsApp</a>' : '')
      );
    } catch (err) {
      addBotMessage(
        lang === 'hi'
          ? 'अभी टिकट स्टेटस लोड नहीं हो पाया (दुकानदार को नए Firestore Rules Publish करने होंगे)। आप नीचे WhatsApp से संपर्क कर सकते हैं।'
          : 'હમણાં ટિકિટ સ્ટેટસ લોડ થઈ શક્યું નથી (દુકાનદાર નવા Firestore Rules Publish કરે પછી ચાલુ થશે). તમે WhatsApp પર સંપર્ક કરી શકો છો.',
        getContactActionsHtml('[' + norm + '] મારી ફરિયાદનું સ્ટેટસ જાણવું છે.')
      );
    }
  }

  function showComplaintForm(preCategory, preMessage) {
    if (!formWrapEl) return;
    formVisible = true;
    formWrapEl.classList.remove('hidden');
    if (preCategory) {
      const catEl = formWrapEl.querySelector('#chat-cmp-category');
      if (catEl) {
        const has = Array.from(catEl.options).some((opt) => opt.value === preCategory);
        if (has) catEl.value = preCategory;
      }
    }
    if (preMessage) {
      const msgEl = formWrapEl.querySelector('#chat-cmp-message');
      if (msgEl && !msgEl.value) msgEl.value = preMessage;
    }
    if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight;
    const nameEl = formWrapEl.querySelector('#chat-cmp-name');
    if (nameEl) setTimeout(() => nameEl.focus(), 60);
  }

  function hideComplaintForm() {
    if (!formWrapEl) return;
    formVisible = false;
    formWrapEl.classList.add('hidden');
  }

  function handleUserText(raw) {
    const text = String(raw || '').trim();
    if (!text) return;
    addUserMessage(text);

    const lang = detectLang(text);
    const low = text.toLowerCase();

    // 0. Check for complaint ticket number (CMP-XXXX) or active ticket status prompt
    const cmpMatch = text.match(/cmp[\s\-]*(\d{3,6})/i);
    if (cmpMatch && cmpMatch[1]) {
      replyTicketLookup('CMP-' + cmpMatch[1], lang);
      return;
    }
    if (awaitingTicket && /^#?\d{4,6}$/.test(text.replace(/\s+/g, ''))) {
      replyTicketLookup(text, lang);
      return;
    }
    awaitingTicket = false;

    // 1. Check for token / 10-digit mobile lookup
    const hashTok = text.match(/#\s*(\d{1,6})/);
    const bareDigits = text.replace(/\s+/g, '').match(/^#?(\d{3,10})$/);
    if (hashTok && hashTok[1]) {
      replyTokenLookup(hashTok[1], lang);
      return;
    }
    if (bareDigits && bareDigits[1]) {
      replyTokenLookup(bareDigits[1], lang);
      return;
    }

    // 1b. Complaint ticket status / shopkeeper reply keywords
    if (/ticket|reply|jawab|status.*(complaint|fariyad|shikayat)|ટિકિટ|જવાબ|રિપ્લાય|टिकट|जवाब|रिप्लाई/.test(low)) {
      promptTicketStatus(lang);
      return;
    }

    // 2. Greetings
    if (/^(hi|hello|hey|namaste|salam|assalam|salaam|helo|નમસ્તે|સલામ|હેલો|नमस्ते|हेलो|सलाम)(?=$|[\s,!?.।])/i.test(low)) {
      addBotMessage(
        lang === 'hi'
          ? 'नमस्ते! <strong>' + escapeHtml((getShopFn() || {}).name || 'બિસ્મિલ્લાહ ફ્લોર મિલ') + '</strong> में आपका स्वागत है। मैं आपकी कैसे मदद कर सकता हूँ? समय, रेट लिस्ट, लाइव ऑर्डर स्टेटस या किसी भी शिकायत के लिए नीचे लिखें।'
          : 'નમસ્તે! <strong>' + escapeHtml((getShopFn() || {}).name || 'બિસ્મિલ્લાહ ફ્લોર મિલ') + '</strong> માં આપનું સ્વાગત છે. હું આપની શું મદદ કરી શકું? સમય, રેટ લિસ્ટ, ઓર્ડર સ્ટેટસ કે કોઈપણ ફરિયાદ માટે નીચે લખો.'
      );
      return;
    }

    // 3. Delay / late complaint
    if (/late|delay|slow|wait|kab|modu|vaar|var|મોડું|વાર|ક્યારે|देर|देरी|लेट|कब|समय लग/.test(low)) {
      addBotMessage(
        lang === 'hi'
          ? 'देरी के लिए हम <strong>दिल से माफ़ी चाहते हैं</strong>। हम हर ग्राहक को शुद्ध और ताज़ा पिसाई देने की कोशिश करते हैं, कभी-कभी भीड़ या बिजली की वजह से थोड़ा समय लग जाता है। कृपया अपना <strong>टोकन नंबर</strong> लिखें (जैसे <code>#1002</code>) ताकि मैं तुरंत लाइव स्टेटस बता सकूँ, या शिकायत दर्ज करें।'
          : 'મોડું થવા બદલ અમે <strong>દિલગીર છીએ</strong>. ક્યારેક ભીડ કે લાઈટને કારણે થોડો વધુ સમય લાગી શકે છે. કૃપા કરીને તમારો <strong>ટોકન નંબર</strong> લખો (દા.ત. <code>#1002</code>) જેથી હું તરત લાઈવ સ્ટેટસ બતાવું, અથવા નીચે ફરિયાદ નોંધાવો.',
        getContactActionsHtml(text)
      );
      return;
    }

    // 4. Weight / dabba / tare complaint
    if (/weight|tare|dabba|daba|tin|kam|ochhu|vajan|વજન|ડબ્બો|ડબ્બા|ઓછું|वजन|डिब्बा|डब्बा|कम/.test(low)) {
      addBotMessage(
        lang === 'hi'
          ? 'आपकी चिंता के लिए <strong>धन्यवाद और असुविधा के लिए खेद है</strong>। हमारी मिल में डिजिटल तराजू से <strong>कुल वजन − डिब्बे का वजन = चौखो वजन</strong> पूरी पारदर्शिता से रसीद पर दर्ज होता है। हम आपकी रसीद और वजन तुरंत दोबारा जाँच देंगे — कृपया शिकायत दर्ज करें।'
          : 'અસુવિધા બદલ અમે <strong>દિલગીર છીએ</strong>. અમારી મિલમાં <strong>કુલ વજન − ડબ્બાનું વજન = ચોખ્ખું વજન</strong> પૂરી પારદર્શિતા સાથે બિલમાં લખવામાં આવે છે. અમે તમારું વજન અને બિલ તરત ફરી તપાસી આપીશું — કૃપા કરીને નીચે ફરિયાદ નોંધાવો.',
        '<button type="button" class="chat-action-btn primary" data-chat-open-complaint="વજન / ડબ્બો">📝 વજન ફરિયાદ નોંધાવો</button>'
      );
      showComplaintForm('વજન / ડબ્બો', text);
      return;
    }

    // 5. Grinding quality complaint
    if (/quality|coarse|fine|barik|mota|khrab|kharab|bad|dalna|aata|lot|ક્વોલિટી|ખરાબ|જાડું|ઝીણું|લોટ|क्वालिटी|खराब|मोटा|बारीक|आटा|पिसाई/.test(low)) {
      addBotMessage(
        lang === 'hi'
          ? 'यह सुनकर हमें <strong>बहुत खेद है</strong> — शुद्धता और सही पिसाई हमारी सबसे बड़ी प्राथमिकता है। कृपया अपना <strong>टोकन नंबर</strong> और शिकायत नीचे दर्ज कर दें (या अपना आटा दुकान पर लाएं); हम इसे तुरंत जाँचकर ठीक करेंगे।'
          : 'આ સાંભળીને અમને <strong>ખૂબ ખેદ છે</strong> — શુદ્ધ અને સારી દળણાઈ અમારી પ્રથમ પ્રાથમિકતા છે. કૃપા કરીને તમારો ટોકન નંબર અને વિગત નીચે નોંધાવો; અમે તરત તપાસીને યોગ્ય ઉકેલ લાવીશું.',
        '<button type="button" class="chat-action-btn primary" data-chat-open-complaint="દળણાની ક્વોલિટી">📝 ક્વોલિટી ફરિયાદ નોંધાવો</button>'
      );
      showComplaintForm('દળણાની ક્વોલિટી', text);
      return;
    }

    // 6. Rate / billing / price
    if (/rate|price|bill|charge|paisa|cost|bhav|money|extra|ભાવ|રેટ|બિલ|પૈસા|વધારે|भाव|रेट|बिल|पैसा|चार्ज|ज्यादा/.test(low)) {
      if (/wrong|extra|mistake|galat|bhul|jyada|vadhare|ખોટું|ભૂલ|વધારે|गलत|भूल|ज्यादा/.test(low)) {
        addBotMessage(
          lang === 'hi'
            ? 'बिल या पैसे से जुड़ी असुविधा के लिए <strong>माफ़ी चाहते हैं</strong>। कृपया नीचे शिकायत दर्ज करें ताकि दुकानदार तुरंत आपका बिल जाँच सकें। साथ ही हमारी ताज़ा रेट लिस्ट नीचे है:'
            : 'બિલ અથવા ભાવ અંગેની અસુવિધા બદલ <strong>દિલગીર છીએ</strong>. કૃપા કરીને નીચે ફરિયાદ નોંધાવો જેથી અમે તરત તમારું બિલ તપાસી શકીએ.',
          '<button type="button" class="chat-action-btn primary" data-chat-open-complaint="બિલ / ભાવ">📝 બિલ ફરિયાદ નોંધાવો</button>'
        );
        showComplaintForm('બિલ / ભાવ', text);
      }
      replyRates(lang);
      return;
    }

    // 7. Shop hours / open / close / holiday
    if (/open|close|time|timing|hour|khula|khullu|band|holiday|sunday|friday|સમય|ખુલ્લું|ખુલ|બંધ|રજા|રવિવાર|શુક્રવાર|समय|खुला|बंद|छुट्टी|रविवार|शुक्रवार/.test(low)) {
      replyHours(lang);
      return;
    }

    // 8. Address / phone / contact
    if (/address|location|where|map|phone|mobile|number|call|contact|whatsapp|સરનામું|નંબર|ફોન|સંપર્ક|ક્યાં|पता|नंबर|फोन|कहाँ|संपर्क/.test(low)) {
      replyContact(lang);
      return;
    }

    // 9. Explicit complaint words
    if (/complaint|shikayat|fariyad|problem|issue|error|mistake|galat|not happy|unhappy|ફરિયાદ|સમસ્યા|ભૂલ|तकरार|शिकायत|परेशानी|गलती|समस्या/.test(low)) {
      addBotMessage(
        lang === 'hi'
          ? 'हमें असुविधा के लिए <strong>दिल से खेद है</strong>। कृपया नीचे छोटा फ़ॉर्म भरकर अपनी शिकायत दर्ज कर दें — आपको तुरंत <strong>टिकट नंबर</strong> मिलेगा और हमारी टीम जल्द ही आपसे संपर्क करेगी।'
          : 'અસુવિધા બદલ અમે <strong>દિલગીર છીએ</strong>. કૃપા કરીને નીચેનું નાનું ફોર્મ ભરીને તમારી ફરિયાદ નોંધાવો — તમને તરત <strong>ટિકિટ નંબર</strong> મળશે અને અમે જલ્દી ઉકેલ લાવીશું.'
      );
      showComplaintForm('અન્ય ફરિયાદ', text);
      return;
    }

    // 10. Polite fallback
    addBotMessage(
      lang === 'hi'
        ? 'धन्यवाद! मैं आपकी मदद के लिए हमेशा तैयार हूँ। आप इनमें से कोई भी जानकारी पूछ सकते हैं — <strong>दुकान का समय, रेट लिस्ट, पता/संपर्क, टोकन नंबर (जैसे #1002)</strong> — या कोई शिकायत हो तो नीचे दर्ज कर दें।'
        : 'આભાર! હું આપની મદદ માટે હંમેશા તૈયાર છું. તમે <strong>દુકાનનો સમય, રેટ લિસ્ટ, સરનામું/સંપર્ક, ટોકન નંબર (દા.ત. #1002)</strong> પૂછી શકો છો અથવા સીધી ફરિયાદ નોંધાવી શકો છો.',
      getContactActionsHtml(text)
    );
  }

  function renderWidget() {
    if (document.getElementById('chat-fab')) return;

    const fab = document.createElement('button');
    fab.id = 'chat-fab';
    fab.type = 'button';
    fab.className = 'chat-fab';
    fab.setAttribute('aria-label', 'મદદ અથવા ફરિયાદ ચેટબોટ ખોલો');
    fab.innerHTML = '💬 <span>મદદ / ફરિયાદ</span>';
    document.body.appendChild(fab);

    drawerEl = document.createElement('section');
    drawerEl.id = 'chat-drawer';
    drawerEl.className = 'chat-drawer hidden';
    drawerEl.setAttribute('role', 'dialog');
    drawerEl.setAttribute('aria-label', 'બિસ્મિલ્લાહ સહાયક');
    drawerEl.innerHTML =
      '<div class="chat-header">' +
      '  <div class="flex items-center gap-2.5 min-w-0">' +
      '    <div class="w-9 h-9 rounded-full overflow-hidden border border-[var(--border)] shrink-0"><img src="./icon-192.png" alt="Logo" class="brand-icon" /></div>' +
      '    <div class="min-w-0">' +
      '      <div class="font-bold text-sm truncate" style="color:#ffffff;">બિસ્મિલ્લાહ સહાયક</div>' +
      '      <div class="text-xs truncate" style="color:#fde68a;">લાઈવ મદદ • ફરિયાદ સપોર્ટ</div>' +
      '    </div>' +
      '  </div>' +
      '  <button id="chat-close-btn" type="button" class="chat-close-btn" aria-label="બંધ કરો">✕</button>' +
      '</div>' +
      '<div class="chat-quick-bar no-scrollbar">' +
      '  <button type="button" class="chat-chip" data-chat-quick="ticket">🎫 ટિકિટ સ્ટેટસ</button>' +
      '  <button type="button" class="chat-chip" data-chat-quick="complaint">📝 ફરિયાદ નોંધાવો</button>' +
      '  <button type="button" class="chat-chip" data-chat-quick="status">🔍 ઓર્ડર સ્ટેટસ</button>' +
      '  <button type="button" class="chat-chip" data-chat-quick="hours">🕒 દુકાન સમય</button>' +
      '  <button type="button" class="chat-chip" data-chat-quick="rates">💰 ભાવ / રેટ</button>' +
      '  <button type="button" class="chat-chip" data-chat-quick="contact">📍 સંપર્ક</button>' +
      '</div>' +
      '<div id="chat-messages" class="chat-messages"></div>' +
      '<div id="chat-complaint-wrap" class="chat-complaint-wrap hidden">' +
      '  <div class="flex items-center justify-between mb-1">' +
      '    <span class="text-xs font-bold text-[var(--foreground)]">📝 ફરિયાદ ફોર્મ (ફક્ત દુકાનદાર જોશે)</span>' +
      '    <button type="button" id="chat-cmp-cancel" class="app-btn-ghost text-xs" style="min-height:24px;padding:0 0.45rem;">બંધ</button>' +
      '  </div>' +
      '  <form id="chat-complaint-form" class="space-y-2">' +
      '    <div class="grid grid-cols-2 gap-2">' +
      '      <input id="chat-cmp-name" type="text" class="app-input text-xs" style="min-height:36px;padding:0.35rem 0.55rem;" placeholder="તમારું નામ *" required maxlength="80" />' +
      '      <input id="chat-cmp-phone" type="tel" inputmode="tel" class="app-input text-xs tabular-nums" style="min-height:36px;padding:0.35rem 0.55rem;" placeholder="મોબાઇલ નંબર" maxlength="15" />' +
      '    </div>' +
      '    <div class="grid grid-cols-2 gap-2">' +
      '      <input id="chat-cmp-token" type="text" class="app-input text-xs tabular-nums" style="min-height:36px;padding:0.35rem 0.55rem;" placeholder="ટોકન # (દા.ત. 1002)" maxlength="12" />' +
      '      <select id="chat-cmp-category" class="app-input text-xs" style="min-height:36px;padding:0.35rem 0.45rem;">' +
      '        <option value="મોડું / સમય">મોડું / સમય</option>' +
      '        <option value="વજન / ડબ્બો">વજન / ડબ્બો</option>' +
      '        <option value="દળણાની ક્વોલિટી">દળણાની ક્વોલિટી</option>' +
      '        <option value="બિલ / ભાવ">બિલ / ભાવ</option>' +
      '        <option value="અન્ય ફરિયાદ">અન્ય ફરિયાદ</option>' +
      '      </select>' +
      '    </div>' +
      '    <textarea id="chat-cmp-message" rows="2" class="app-input text-xs" style="min-height:54px;padding:0.4rem 0.55rem;" placeholder="તમારી ફરિયાદ વિગતે લખો... *" required minlength="3" maxlength="1000"></textarea>' +
      '    <button id="chat-cmp-submit" type="submit" class="app-btn-primary w-full text-xs" style="min-height:36px;padding:0.35rem 0.75rem;">ફરિયાદ મોકલો</button>' +
      '  </form>' +
      '</div>' +
      '<form id="chat-input-form" class="chat-input-bar">' +
      '  <input id="chat-text-input" type="text" class="app-input text-sm" style="min-height:38px;padding:0.38rem 0.65rem;" placeholder="સવાલ અથવા ફરિયાદ લખો..." maxlength="300" />' +
      '  <button type="submit" class="app-btn-primary text-sm shrink-0" style="min-height:38px;padding:0.38rem 0.8rem;">મોકલો</button>' +
      '</form>';
    document.body.appendChild(drawerEl);

    messagesEl = drawerEl.querySelector('#chat-messages');
    inputEl = drawerEl.querySelector('#chat-text-input');
    formWrapEl = drawerEl.querySelector('#chat-complaint-wrap');

    addBotMessage(
      'નમસ્તે! હું <strong>' + escapeHtml((getShopFn() || {}).name || 'બિસ્મિલ્લાહ ફ્લોર મિલ') + '</strong> નો મદદ સહાયક છું. 🙏<br/>' +
      'તમે <strong>ગુજરાતી અથવા हिंदी</strong> માં દુકાનનો સમય, ભાવ, ઓર્ડર સ્ટેટસ કે કોઈપણ ફરિયાદ પૂછી શકો છો.'
    );

    const toggle = (force) => {
      isOpen = (typeof force === 'boolean') ? force : !isOpen;
      drawerEl.classList.toggle('hidden', !isOpen);
      fab.classList.toggle('hidden', isOpen);
      if (isOpen && inputEl) setTimeout(() => inputEl.focus(), 80);
    };

    fab.addEventListener('click', () => toggle(true));
    drawerEl.querySelector('#chat-close-btn').addEventListener('click', () => toggle(false));
    drawerEl.querySelector('#chat-cmp-cancel').addEventListener('click', hideComplaintForm);

    drawerEl.querySelector('#chat-input-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = inputEl.value.trim();
      if (!val) return;
      inputEl.value = '';
      hideComplaintForm();
      handleUserText(val);
    });

    drawerEl.addEventListener('click', (e) => {
      const q = e.target.closest('[data-chat-quick]');
      if (q) {
        const key = q.getAttribute('data-chat-quick');
        hideComplaintForm();
        if (key === 'ticket') { addUserMessage('ફરિયાદ ટિકિટ સ્ટેટસ / જવાબ'); promptTicketStatus('gu'); }
        else if (key === 'hours') { awaitingTicket = false; addUserMessage('દુકાનનો સમય'); replyHours('gu'); }
        else if (key === 'rates') { awaitingTicket = false; addUserMessage('ભાવ / રેટ લિસ્ટ'); replyRates('gu'); }
        else if (key === 'contact') { awaitingTicket = false; addUserMessage('સરનામું / સંપર્ક'); replyContact('gu'); }
        else if (key === 'status') {
          awaitingTicket = false;
          addUserMessage('મારો ઓર્ડર સ્ટેટસ');
          addBotMessage('કૃપા કરીને તમારો <strong>ટોકન નંબર</strong> (દા.ત. <code>#1002</code>) અથવા <strong>10 અંકનો મોબાઇલ નંબર</strong> લખીને મોકલો.');
          if (inputEl) inputEl.focus();
        } else if (key === 'complaint') {
          awaitingTicket = false;
          addUserMessage('મારે ફરિયાદ નોંધાવવી છે');
          addBotMessage('અસુવિધા બદલ અમે <strong>દિલગીર છીએ</strong>. કૃપા કરીને નીચેનું ફોર્મ ભરો — તમારી ફરિયાદ ફક્ત દુકાનદાર સુધી જ પહોંચશે.');
          showComplaintForm('અન્ય ફરિયાદ', '');
        }
        return;
      }

      const checkTicket = e.target.closest('[data-chat-check-ticket]');
      if (checkTicket) {
        const tk = checkTicket.getAttribute('data-chat-check-ticket');
        if (tk) {
          addUserMessage('ટિકિટ ' + tk);
          replyTicketLookup(tk, 'gu');
        }
        return;
      }

      const openCmp = e.target.closest('[data-chat-open-complaint]');
      if (openCmp) {
        const val = openCmp.getAttribute('data-chat-open-complaint');
        showComplaintForm(val && val !== '1' ? val : 'અન્ય ફરિયાદ', '');
        return;
      }

      const jumpTok = e.target.closest('[data-chat-jump-token]');
      if (jumpTok) {
        const tok = jumpTok.getAttribute('data-chat-jump-token');
        toggle(false);
        const inp = document.getElementById('track-query-input');
        const frm = document.getElementById('track-search-form');
        if (inp && frm) {
          inp.value = tok;
          frm.dispatchEvent(new Event('submit', { cancelable: true }));
          const res = document.getElementById('tracked-order-result');
          if (res && res.scrollIntoView) res.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    });

    drawerEl.querySelector('#chat-complaint-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = formWrapEl.querySelector('#chat-cmp-name').value.trim();
      const phone = formWrapEl.querySelector('#chat-cmp-phone').value.trim();
      const token = formWrapEl.querySelector('#chat-cmp-token').value.trim();
      const category = formWrapEl.querySelector('#chat-cmp-category').value;
      const message = formWrapEl.querySelector('#chat-cmp-message').value.trim();
      const submitBtn = formWrapEl.querySelector('#chat-cmp-submit');
      if (!name || message.length < 3) return;

      const lang = detectLang(message + ' ' + name);
      submitBtn.disabled = true;
      submitBtn.textContent = 'મોકલાઈ રહ્યું છે...';

      const waBody = 'ફરિયાદ (' + category + ')\nનામ: ' + name +
        (phone ? '\nમો: ' + phone : '') +
        (token ? '\nટોકન #: ' + token : '') +
        '\nવિગત: ' + message;

      try {
        if (!window.MillCloud || !window.MillCloud.submitComplaint) {
          throw new Error('cloud_unavailable');
        }
        const saved = await window.MillCloud.submitComplaint({ name, phone, token, category, message, lang });
        saveRecentTicket(saved.ticket);
        formWrapEl.querySelector('#chat-complaint-form').reset();
        hideComplaintForm();
        const waUrl = buildWhatsAppUrl('[' + saved.ticket + '] ' + waBody);
        addBotMessage(
          (lang === 'hi'
            ? 'आपकी शिकायत सम्मानपूर्वक दर्ज हो गई है। 🙏<br/><strong>टिकट नंबर: ' + escapeHtml(saved.ticket) + '</strong><br/>यह टिकट नंबर सुरक्षित रखें — कभी भी <strong>🎫 ટિકિટ સ્ટેટસ</strong> पर क्लिक करके या <code>' + escapeHtml(saved.ticket) + '</code> लिखकर स्टेटस और दुकानदार का जवाब देख सकते हैं।'
            : 'તમારી ફરિયાદ સફળતાપૂર્વક નોંધાઈ ગઈ છે. 🙏<br/><strong>ટિકિટ નંબર: ' + escapeHtml(saved.ticket) + '</strong><br/>આ ટિકિટ નંબર સાચવી રાખો — ગમે ત્યારે <strong>🎫 ટિકિટ સ્ટેટસ</strong> પર ક્લિક કરીને અથવા <code>' + escapeHtml(saved.ticket) + '</code> લખીને સ્ટેટસ અને દુકાનદારનો જવાબ જોઈ શકો છો.'),
          '<button type="button" class="chat-action-btn primary" data-chat-check-ticket="' + escapeHtml(saved.ticket) + '">🔍 સ્ટેટસ / જવાબ જુઓ</button>' +
          (waUrl ? '<a class="chat-action-btn" href="' + escapeHtml(waUrl) + '" target="_blank" rel="noopener">💬 WhatsApp</a>' : '')
        );
      } catch (err) {
        const waUrl = buildWhatsAppUrl(waBody);
        addBotMessage(
          (lang === 'hi'
            ? 'अभी ऑनलाइन शिकायत बॉक्स तैयार नहीं है (कृपया दुकानदार को Firestore Rules अपडेट करने दें)। आप नीचे से सीधे <strong>WhatsApp</strong> पर भेज सकते हैं:'
            : 'હમણાં ઓનલાઇન ફરિયાદ બોક્સમાં સેવ થઈ શક્યું નથી. કૃપા કરીને નીચેથી સીધું <strong>WhatsApp</strong> પર મોકલો:'),
          waUrl
            ? '<a class="chat-action-btn primary" href="' + escapeHtml(waUrl) + '" target="_blank" rel="noopener">💬 WhatsApp પર મોકલો</a>'
            : ''
        );
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'ફરિયાદ મોકલો';
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) toggle(false);
    });
  }

  window.MillChatbot = {
    mount(options) {
      if (options && typeof options.getShop === 'function') getShopFn = options.getShop;
      renderWidget();
    }
  };
})();
