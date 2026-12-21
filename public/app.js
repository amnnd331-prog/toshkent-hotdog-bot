const tg = window.Telegram && window.Telegram.WebApp;
  const appEl = document.getElementById('app');

  function applyResponsiveViewport() {
    const h = (tg && tg.viewportHeight) || window.innerHeight;
    document.documentElement.style.setProperty('--app-vh', (h * 0.01) + 'px');
  }
  applyResponsiveViewport();
  window.addEventListener('resize', applyResponsiveViewport);
  window.addEventListener('orientationchange', applyResponsiveViewport);
  if (tg && typeof tg.onEvent === 'function') {
    tg.onEvent('viewportChanged', applyResponsiveViewport);
  }

  const THEME_STORAGE_KEY = 'kitchenOsTheme';
  function getStoredTheme() {
    try { return localStorage.getItem(THEME_STORAGE_KEY); } catch (e) { return null; }
  }
  function currentActiveTheme() {
    return getStoredTheme() || (tg && tg.colorScheme) || 'light';
  }
  function applyStoredTheme() {
    const stored = getStoredTheme();
    if (stored === 'dark' || stored === 'light') {
      document.documentElement.setAttribute('data-theme', stored);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    // CSS'dagi 3D yorug'lik/soyalar joriy sxemaga moslashishi uchun
    document.documentElement.setAttribute('data-scheme', currentActiveTheme());
  }
  applyStoredTheme();
  if (tg && typeof tg.onEvent === 'function') tg.onEvent('themeChanged', applyStoredTheme);
  function toggleTheme() {
    const next = currentActiveTheme() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch (e) {}
    applyStoredTheme();
    const btn = document.getElementById('appHeaderThemeBtn');
    if (btn) btn.innerHTML = icon(next === 'dark' ? 'sun' : 'moon', 'icon-xs');
  }

  const OWNER_SESSION_STORAGE_KEY = 'kitchenOsOwnerSession';
  let initData = (tg && tg.initData) || localStorage.getItem(OWNER_SESSION_STORAGE_KEY) || null;
  let usingOwnerSession = !tg && !!initData;
  let ownerHasTelegramLogin = false;

  function ekran(html) {
    appEl.innerHTML = html;
  }

  function promptCall(phone, tgUserId) {
    if (!phone) return;
    const callByPhone = () => { window.location.href = `tel:${phone}`; };
    const callByTelegram = () => { openExternalLink(`tg://user?id=${tgUserId}`); };

    if (tg && typeof tg.showPopup === 'function') {
      const buttons = [{ id: 'phone', type: 'default', text: '📞 Telefondan' }];
      if (tgUserId) buttons.push({ id: 'telegram', type: 'default', text: '✈️ Telegramdan' });
      buttons.push({ id: 'cancel', type: 'cancel', text: 'Bekor qilish' });
      tg.showPopup({ title: 'Qo\'ng\'iroq qilish', message: phone, buttons }, (buttonId) => {
        if (buttonId === 'phone') callByPhone();
        else if (buttonId === 'telegram') callByTelegram();
      });
      return;
    }

    if (tgUserId && confirm(`${phone}\n\nTelegramdan qo'ng'iroq qilinsinmi? (Bekor qilinsa — telefondan qo'ng'iroq qilinadi)`)) {
      callByTelegram();
    } else {
      callByPhone();
    }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-call-phone]');
    if (!btn) return;
    e.preventDefault();
    promptCall(btn.getAttribute('data-call-phone'), btn.getAttribute('data-call-tgid') || null);
  });

  // ===== CHEK CHOP ETISH =====
  // Server faqat chop etishga tayyor sahifa beradi; uni printerga qurilmaning
  // o'zi yuboradi. Shu sababli printer USB, WiFi yoki Bluetooth orqali
  // ulanganidan qat'i nazar, jarayon bir xil: chek sahifasi ochiladi va
  // qurilmaning chop etish oynasi chiqadi.
  let printerSettings = null;

  async function loadPrinterSettings() {
    const res = await apiPost('/api/printer-settings-get');
    if (res.ok) printerSettings = res.printer;
    return printerSettings;
  }

  function showPrintToast(text) {
    const el = document.createElement('div');
    el.className = 'print-toast';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('hide'), 1800);
    setTimeout(() => el.remove(), 2300);
  }

  async function openReceipt(orderId, mode) {
    const res = await apiPost('/api/order-receipt-link', { orderId, mode: mode || 'oshxona' });
    if (!res.ok) {
      alert(res.reason || "Chekni ochib bo'lmadi.");
      return false;
    }
    if (res.printer) printerSettings = res.printer;
    if (res.queued) {
      // Agent rejimi: kompyuterdagi print-agent chekni bir-ikki soniyada o'zi chiqaradi
      // Printer ulanmagan bo'lsa ham ogohlantirish chiqarmaymiz — chek navbatda kutadi
      if (tg && tg.HapticFeedback) { try { tg.HapticFeedback.notificationOccurred('success'); } catch (e) {} }
      showPrintToast('🖨 Chek printerga yuborildi');
      return true;
    }
    const url = location.origin + res.path;
    if (tg && typeof tg.openLink === 'function') {
      tg.openLink(url);
      return true;
    }
    const win = window.open(url, '_blank');
    if (!win) {
      // Brauzer yangi oynani bloklagan bo'lsa (avtomatik chaqiruvda bo'ladi)
      alert("Brauzer chek oynasini bloklab qo'ydi. Ruxsat bering yoki “Chek” tugmasini qo'lda bosing.");
      return false;
    }
    return true;
  }

  // ===== MIJOZ CHEKINING BREND SARLAVHASI =====
  // Chek printeri JPEG/PNG ni tushunmaydi — unga 1-bitli nuqtalar xaritasi kerak.
  // Shuning uchun logotip va brend nomi shu yerda (canvas'da) chiziladi, Floyd–Steinberg
  // usulida oq-qoraga aylantiriladi va serverga saqlanadi. Server uni har bir mijoz
  // chekining tepasiga qo'shadi. Logotip yoki nom o'zgarsa — avtomatik qayta yasaladi.
  function receiptHeaderSig(profile, width) {
    const str = `v1|${width}|${(profile && profile.name) || ''}|${(profile && profile.logoUrl) || ''}`;
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }

  function loadImageForCanvas(src) {
    return new Promise(resolve => {
      if (!src) return resolve(null);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function buildReceiptHeader(profile, widthMm) {
    const W = widthMm === 58 ? 384 : 576;                  // printer nuqtalari (203 dpi)
    const name = String((profile && profile.name) || 'PULSAR').toUpperCase();
    const img = await loadImageForCanvas(profile && profile.logoUrl);
    const logo = img ? Math.round(W * 0.36) : 0;

    // Nom shrifti: sig'guncha kichraytiriladi
    const measure = document.createElement('canvas').getContext('2d');
    let fs = Math.round(W * 0.105);
    const font = size => `900 ${size}px "Arial Black", "Segoe UI", Arial, sans-serif`;
    measure.font = font(fs);
    while (fs > 18 && measure.measureText(name).width > W - 24) { fs -= 2; measure.font = font(fs); }

    const pad = 10;
    const H = Math.ceil((pad + (logo ? logo + 14 : 0) + fs * 1.15 + 16 + pad) / 8) * 8;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);

    let y = pad;
    if (img) {
      // Logotip: dumaloq ramka ichida, "cover" bo'lib joylashadi
      const cx = W / 2, cy = y + logo / 2, r = logo / 2;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r - 4, 0, Math.PI * 2); ctx.clip();
      const scale = Math.max(logo / img.width, logo / img.height);
      const dw = img.width * scale, dh = img.height * scale;
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
      ctx.restore();
      ctx.lineWidth = 5; ctx.strokeStyle = '#000';
      ctx.beginPath(); ctx.arc(cx, cy, r - 3, 0, Math.PI * 2); ctx.stroke();
      y += logo + 14;
    }
    ctx.fillStyle = '#000';
    ctx.font = font(fs);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(name, W / 2, y);
    y += Math.round(fs * 1.15) + 6;
    // Nom ostida bezakli qo'sh chiziq
    ctx.fillRect(W * 0.18, y, W * 0.64, 3);
    ctx.fillRect(W * 0.28, y + 6, W * 0.44, 2);

    // Floyd–Steinberg: kulrang tuslar nuqtalar zichligi bilan beriladi (logotip chiroyli chiqadi)
    let data;
    try { data = ctx.getImageData(0, 0, W, H).data; } catch (e) { return null; }
    const gray = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    const bytes = new Uint8Array((W / 8) * H);
    for (let yy = 0; yy < H; yy++) {
      for (let xx = 0; xx < W; xx++) {
        const i = yy * W + xx;
        const old = gray[i];
        const black = old < 128;
        if (black) bytes[yy * (W / 8) + (xx >> 3)] |= (0x80 >> (xx & 7));
        const err = old - (black ? 0 : 255);
        if (xx + 1 < W) gray[i + 1] += err * 7 / 16;
        if (yy + 1 < H) {
          if (xx > 0) gray[i + W - 1] += err * 3 / 16;
          gray[i + W] += err * 5 / 16;
          if (xx + 1 < W) gray[i + W + 1] += err * 1 / 16;
        }
      }
    }
    // Ko'rinish (preview) uchun oq-qora rasm
    const out = ctx.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const on = bytes[(Math.floor(i / W)) * (W / 8) + ((i % W) >> 3)] & (0x80 >> ((i % W) & 7));
      const v = on ? 0 : 255;
      out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v; out.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return { w: W, h: H, data: btoa(bin), preview: canvas.toDataURL('image/png') };
  }

  // Sarlavha eskirgan bo'lsa (logotip/nom/qog'oz eni o'zgargan) — jimgina qayta yasab saqlaydi.
  let receiptHeaderPreview = null;
  async function ensureReceiptHeader(profile, force) {
    try {
      const printer = printerSettings || await loadPrinterSettings();
      if (!printer || !profile) return null;
      const sig = receiptHeaderSig(profile, printer.width);
      if (!force && printer.headerSig === sig && printer.headerWidth === printer.width && receiptHeaderPreview) return receiptHeaderPreview;
      const header = await buildReceiptHeader(profile, printer.width);
      if (!header) return null;
      receiptHeaderPreview = header.preview;
      if (force || printer.headerSig !== sig || printer.headerWidth !== printer.width) {
        const res = await apiPost('/api/printer-header-save', { width: printer.width, w: header.w, h: header.h, data: header.data, sig });
        if (res.ok && res.printer) printerSettings = res.printer;
      }
      return receiptHeaderPreview;
    } catch (e) {
      return null;
    }
  }

  let adminTargetOwnerId = null;
  const ADMIN_TARGET_OWNER_ENDPOINTS = [
    '/api/menu-list', '/api/menu-add', '/api/menu-update', '/api/menu-remove', '/api/menu-set-recipe',
    '/api/category-list', '/api/category-add', '/api/category-remove', '/api/category-reorder',
    '/api/stock-list', '/api/stock-add', '/api/stock-remove', '/api/stock-movements', '/api/stock-writeoff',
    '/api/branch-list'
  ];
  // Har bir so'rovga joriy initData (yoki owner sessiya tokeni) avtomatik qo'shiladi.
  async function apiPost(url, body) {
    body = Object.assign({ initData }, body);
    if (adminTargetOwnerId && ADMIN_TARGET_OWNER_ENDPOINTS.includes(url) && body && typeof body === 'object' && body.targetOwnerId === undefined) {
      body = Object.assign({}, body, { targetOwnerId: adminTargetOwnerId });
    }
    let r;
    try {
      r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    } catch (e) {
      return {
        ok: false,
        networkError: true,
        reason: (typeof navigator !== 'undefined' && navigator.onLine === false)
          ? "Internet aloqasi yo'q. Tarmoqni tekshirib, qayta urinib ko'ring."
          : "Serverga ulanib bo'lmadi. Birozdan so'ng qayta urinib ko'ring."
      };
    }
    try {
      return await r.json();
    } catch (e) {
      return {
        ok: false,
        networkError: true,
        reason: "Server javob bermadi. Qayta urinib ko'ring."
      };
    }
  }

  function networkErrorMarkup(message) {
    return `
      <div class="network-error-state">
        ${icon('wifi-off', 'network-error-icon')}
        <div class="network-error-title">Aloqa yo'q</div>
        <div class="network-error-desc">${escapeHtml(message || "Serverga ulanib bo'lmadi.")}</div>
        <button type="button" class="btn network-error-retry-btn">${icon('refresh')}<span>Qayta urinish</span></button>
      </div>
    `;
  }

  function renderNetworkErrorScreen(message, retryFn) {
    ekran(networkErrorMarkup(message));
    const btn = appEl.querySelector('.network-error-retry-btn');
    if (btn) btn.addEventListener('click', () => { btn.disabled = true; retryFn(); });
  }

  function renderNetworkErrorInline(container, message, retryFn) {
    if (!container) return;
    container.innerHTML = networkErrorMarkup(message);
    const btn = container.querySelector('.network-error-retry-btn');
    if (btn) btn.addEventListener('click', () => { btn.disabled = true; retryFn(); });
  }

  function featureBlockedMarkup(message) {
    return `
      <div class="feature-blocked-state">
        ${icon('lock', 'feature-blocked-icon')}
        <div class="feature-blocked-title">Bu funksiya yopilgan</div>
        <div class="feature-blocked-desc">${escapeHtml(message || "Bu funksiya joriy tarifingizga kiritilmagan.")}</div>
      </div>
    `;
  }

  function renderFeatureBlockedInline(container, message) {
    if (!container) return;
    container.innerHTML = featureBlockedMarkup(message);
  }

  function showFeatureBlockedModal(message) {
    const overlay = openOverlay(`
      <div class="modal feature-blocked-modal" style="max-width:340px;">
        <div class="feature-blocked-icon-wrap">${icon('lock')}</div>
        <div class="feature-blocked-title">Bu funksiya yopilgan</div>
        <div class="feature-blocked-desc">${escapeHtml(message || "Bu funksiya joriy tarifingizga kiritilmagan.")}</div>
        <div class="btn-row"><button class="btn" id="featureBlockedOkBtn">Tushunarli</button></div>
      </div>
    `);
    document.getElementById('featureBlockedOkBtn').onclick = () => overlay.remove();
  }

  function handleFeatureBlocked(res) {
    if (res && res.blockedFeature) { showFeatureBlockedModal(res.reason); return true; }
    return false;
  }

  function icon(name, extraClass) {
    return `<svg class="icon${extraClass ? ' ' + extraClass : ''}" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
  }

  const appHeaderEl = document.getElementById('appHeader');

  function setAppHeader(logoUrl, name, roleLabel, onRoleSwitch) {
    if (!name) { clearAppHeader(); return; }
    appHeaderEl.innerHTML = `
      ${logoUrl
        ? `<img class="app-header-logo" src="${escapeHtml(logoUrl)}" onerror="this.outerHTML='<div class=&quot;app-header-logo-fallback&quot;>${icon('restaurant', 'icon-xs').replace(/"/g, '&quot;')}</div>'">`
        : `<div class="app-header-logo-fallback">${icon('restaurant', 'icon-xs')}</div>`}
      <div class="app-header-name">${escapeHtml(name)}</div>
      ${roleLabel ? `<span class="app-header-role-badge">${escapeHtml(roleLabel)}</span>` : ''}
      ${onRoleSwitch ? `<button type="button" class="app-header-role-switch-btn" id="appHeaderRoleSwitchBtn" title="Rol almashtirish">${icon('refresh', 'icon-xs')}</button>` : ''}
      <button type="button" class="app-header-theme-btn" id="appHeaderThemeBtn" title="Tungi/kunduzgi rejim">${icon(currentActiveTheme() === 'dark' ? 'sun' : 'moon', 'icon-xs')}</button>
    `;
    appHeaderEl.classList.remove('hidden');
    if (onRoleSwitch) {
      const btn = document.getElementById('appHeaderRoleSwitchBtn');
      if (btn) btn.addEventListener('click', onRoleSwitch);
    }
    document.getElementById('appHeaderThemeBtn').addEventListener('click', toggleTheme);
  }
  function clearAppHeader() {
    appHeaderEl.classList.add('hidden');
    appHeaderEl.innerHTML = '';
  }

  // Modal oynani (overlay) yaratib, sahifaga qo'shadi va elementni qaytaradi.
  function openOverlay(html) {
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = html;
    document.body.appendChild(overlay);
    return overlay;
  }

  // Forma ostidagi holat xabari. kind: '' (jarayon) | 'ok' | 'err'.
  // Natija bo'lsa Telegram tebranishi (haptic) ham beriladi.
  function setMsg(el, text, kind) {
    if (!el) return;
    el.textContent = text;
    el.className = kind ? 'xabar ' + kind : 'xabar';
    if (kind && tg && tg.HapticFeedback) {
      try { tg.HapticFeedback.notificationOccurred(kind === 'ok' ? 'success' : 'error'); } catch (e) {}
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('ru-RU').replace(/,/g, ' ');
  }

  // Bitta taomning bir nechta narxi (masalan: Kichik/Katta) bo'lsa, savat
  // kaliti "itemId__priceId" ko'rinishida bo'ladi; oddiy taomlarda esa
  // kalit shunchaki itemId (eski xatti-harakat o'zgarmagan).
  function cartKeyFor(itemId, priceId) {
    return priceId ? `${itemId}__${priceId}` : itemId;
  }
  function cartKeyParts(key) {
    const idx = key.indexOf('__');
    if (idx === -1) return { itemId: key, priceId: null };
    return { itemId: key.slice(0, idx), priceId: key.slice(idx + 2) };
  }
  function menuItemPriceForCartKey(menuList, key) {
    const { itemId, priceId } = cartKeyParts(key);
    const m = (menuList || []).find(x => x.id === itemId);
    if (!m) return 0;
    if (priceId && Array.isArray(m.prices)) {
      const opt = m.prices.find(p => p.id === priceId);
      return opt ? opt.price : 0;
    }
    return m.price;
  }
  function menuItemNameForCartKey(menuList, key) {
    const { itemId, priceId } = cartKeyParts(key);
    const m = (menuList || []).find(x => x.id === itemId);
    if (!m) return '';
    if (priceId && Array.isArray(m.prices)) {
      const idx = m.prices.findIndex(p => p.id === priceId);
      const opt = m.prices[idx];
      return opt ? `${m.name} (${variantLabel(opt, idx)})` : m.name;
    }
    return m.name;
  }
  function menuPriceFromLabel(m) {
    if (Array.isArray(m.prices) && m.prices.length) {
      const min = Math.min(...m.prices.map(p => p.price));
      return `${fmtNum(min)} so'm dan`;
    }
    return `${fmtNum(m.price)} so'm`;
  }

  function isUzPhone(str) {
    const cleaned = String(str || '').trim().replace(/[\s\-()]/g, '');
    // Faqat O'zbekiston raqamlarini qabul qilamiz: +998 (yoki 998) va undan keyin 9 ta raqam
    return /^\+?998\d{9}$/.test(cleaned);
  }

  // Standart brend rangi — "Pulsar" o'zining rasmiy ko'k rangi (logotipdagi
  // to'q ko'k/qora fonga mos). Owner hali o'zining brend rangini
  // tanlamagan bo'lsa, mijozlar/xodimlar ilovasida shu rang ishlatiladi.
  // Owner keyinchalik xohlagan rangni tanlasa (pastdagi BRAND_COLOR_PRESETS
  // yoki o'ziniki), o'sha rang uning XODIMLARI VA MIJOZLARI uchun ham
  // qo'llaniladi (qarang: applyBrandColor — bu owner profilidan kelgan
  // brandColor asosida chaqiriladi, xodim/mijoz ekranlarida ham xuddi shu
  // owner.profile.brandColor ishlatiladi).
  const BRAND_COLOR_PRESETS = ['#1E4FD8', '#E4232A', '#E67E22', '#1E8A55', '#12897E', '#7B3FE4', '#D63384', '#2B2E33'];
  const DEFAULT_BRAND_COLOR = '#1E4FD8';

  function isValidHexColor(hex) {
    return typeof hex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(hex);
  }
  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const num = parseInt(h, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }
  function rgbToHex({ r, g, b }) {
    const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
    return '#' + [r, g, b].map(v => clamp(v).toString(16).padStart(2, '0')).join('');
  }
  function relativeLuminance({ r, g, b }) {
    const chan = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
  }
  function contrastRatio(hexA, hexB) {
    const lA = relativeLuminance(hexToRgb(hexA));
    const lB = relativeLuminance(hexToRgb(hexB));
    const [lighter, darker] = lA > lB ? [lA, lB] : [lB, lA];
    return (lighter + 0.05) / (darker + 0.05);
  }

  function pickOnColor(hex) {
    return contrastRatio(hex, '#FFFFFF') >= contrastRatio(hex, '#000000') ? '#FFFFFF' : '#000000';
  }
  function mixColor(hex, towardHex, amount) {
    const a = hexToRgb(hex), b = hexToRgb(towardHex);
    return rgbToHex({ r: a.r + (b.r - a.r) * amount, g: a.g + (b.g - a.g) * amount, b: a.b + (b.b - a.b) * amount });
  }

  function deriveBrandShades(base) {
    let darkAmt = 0.18, lightAmt = 0.90;
    let dark = mixColor(base, '#000000', darkAmt);
    let light = mixColor(base, '#FFFFFF', lightAmt);
    let guard = 0;
    while (contrastRatio(light, dark) < 4.5 && guard < 60) {
      if (darkAmt < 0.85) darkAmt += 0.025;
      if (lightAmt < 0.97) lightAmt += 0.01;
      dark = mixColor(base, '#000000', darkAmt);
      light = mixColor(base, '#FFFFFF', lightAmt);
      guard++;
    }
    return { dark, light };
  }

  function brandContrastInfoHtml(hex) {
    const base = isValidHexColor(hex) ? hex : DEFAULT_BRAND_COLOR;
    const onColor = pickOnColor(base);
    const ratio = contrastRatio(base, onColor);
    const ok = ratio >= 4.5;
    return `
      <div class="brand-preview-contrast ${ok ? 'ok' : 'warn'}">
        ${icon(ok ? 'check' : 'warning', 'icon-xs')}
        Kontrast nisbati: ${ratio.toFixed(1)}:1 — ${ok ? "matn yaxshi o'qiladi (WCAG AA)" : "past, matn qiyin o'qilishi mumkin"}
      </div>
    `;
  }

  function applyBrandColor(hex) {
    const base = isValidHexColor(hex) ? hex : DEFAULT_BRAND_COLOR;
    const { dark, light } = deriveBrandShades(base);
    const root = document.documentElement.style;
    root.setProperty('--brand-primary', base);
    root.setProperty('--brand-primary-dark', dark);
    root.setProperty('--brand-primary-light', light);
    root.setProperty('--brand-on-primary', pickOnColor(base));
  }

  function resetBrandColor() {
    const root = document.documentElement.style;
    root.removeProperty('--brand-primary');
    root.removeProperty('--brand-primary-dark');
    root.removeProperty('--brand-primary-light');
    root.removeProperty('--brand-on-primary');
  }

  function brandSwatchesHtml(current, shopName) {
    const cur = isValidHexColor(current) ? current.toUpperCase() : DEFAULT_BRAND_COLOR;
    const isPreset = BRAND_COLOR_PRESETS.map(c => c.toUpperCase()).includes(cur);
    const name = shopName ? escapeHtml(shopName) : "Sizning oshxonangiz";
    return `
      <div class="brand-color-swatches" id="brandSwatches">
        ${BRAND_COLOR_PRESETS.map(c => `
          <button type="button" class="brand-swatch ${cur === c.toUpperCase() ? 'selected' : ''}" data-brand-color="${c}" style="background:${c};" aria-label="${c}">
            ${cur === c.toUpperCase() ? icon('check', 'icon-xs') : ''}
          </button>
        `).join('')}
        <label class="brand-swatch brand-swatch-custom ${!isPreset ? 'selected' : ''}" style="${!isPreset ? `background:${cur};` : ''}" title="Boshqa rang">
          <input type="color" id="brandColorCustom" value="${cur}">
          ${!isPreset ? icon('check', 'icon-xs') : ''}
        </label>
      </div>
      <div class="brand-color-preview" id="brandColorPreview">
        <span class="brand-preview-label">Namuna ko'rinish — o'zgarishlar darhol, saqlashdan oldin ham ko'rinadi:</span>
        <div class="brand-preview-header">
          <span class="brand-preview-logo">${icon('restaurant', 'icon-xs')}</span>
          <span class="brand-preview-shop-name">${name}</span>
          <span class="role-badge">Egasi</span>
        </div>
        <div class="brand-preview-row">
          <button type="button" class="btn">Buyurtma berish</button>
          <button type="button" class="btn ikkinchi">Bekor qilish</button>
        </div>
        <div class="brand-preview-row">
          <span class="badge paid">Bonus: 120 ball</span>
          <span class="badge warning">Kutilmoqda</span>
        </div>
        <div id="brandPreviewContrast">${brandContrastInfoHtml(cur)}</div>
      </div>
    `;
  }

  function attachBrandSwatchHandlers(onChange) {
    const wrap = document.getElementById('brandSwatches');
    if (!wrap) return;
    const updateContrast = (hex) => {
      const el = document.getElementById('brandPreviewContrast');
      if (el) el.innerHTML = brandContrastInfoHtml(hex);
    };
    wrap.querySelectorAll('[data-brand-color]').forEach(btn => btn.addEventListener('click', () => {
      wrap.querySelectorAll('.brand-swatch').forEach(el => { el.classList.remove('selected'); el.innerHTML = ''; });
      btn.classList.add('selected');
      btn.innerHTML = icon('check', 'icon-xs');
      const hex = btn.getAttribute('data-brand-color');
      onChange(hex);
      updateContrast(hex);
    }));
    const customInput = document.getElementById('brandColorCustom');
    if (customInput) customInput.addEventListener('input', (e) => {
      const hex = e.target.value;
      wrap.querySelectorAll('.brand-swatch').forEach(el => { el.classList.remove('selected'); el.innerHTML = ''; });
      const label = customInput.closest('.brand-swatch-custom');
      label.classList.add('selected');
      label.style.background = hex;
      onChange(hex);
      updateContrast(hex);
    });
  }

  function readImageFileAsCompressedDataUrl(file, maxSize = 800, quality = 0.72) {
    return new Promise((resolve, reject) => {
      if (!file) return resolve(null);
      if (!file.type || !file.type.startsWith('image/')) {
        return reject(new Error('Fayl rasm emas.'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Faylni o\'qib bo\'lmadi.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Rasmni ochib bo\'lmadi.'));
        img.onload = () => {
          let { width, height } = img;
          if (width > height && width > maxSize) {
            height = Math.round(height * (maxSize / width));
            width = maxSize;
          } else if (height > maxSize) {
            width = Math.round(width * (maxSize / height));
            height = maxSize;
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function expiryText(o) {
    if (!o.expiresAt) return 'Doimiy ruxsat';
    const ms = new Date(o.expiresAt).getTime() - Date.now();
    if (ms <= 0) return 'Muddati tugagan';
    const days = Math.ceil(ms / 86400000);
    return `${days} kun qoldi`;
  }

  function subscriptionProgressHtml(o) {
    if (!o.expiresAt) return '';
    const expiresMs = new Date(o.expiresAt).getTime();
    const startedMs = o.addedAt ? new Date(o.addedAt).getTime() : NaN;
    const nowMs = Date.now();
    const totalMs = Number.isFinite(startedMs) ? expiresMs - startedMs : NaN;

    const remainingMs = expiresMs - nowMs;
    const remainingPercent = Number.isFinite(totalMs) && totalMs > 0
      ? Math.max(0, Math.min(100, Math.round((remainingMs / totalMs) * 100)))
      : Math.max(0, Math.min(100, Math.round((remainingMs / (30 * 86400000)) * 100)));
    let statusClass = 'ok';
    if (remainingMs <= 0) statusClass = 'danger';
    else if (remainingPercent <= 20) statusClass = 'danger';
    else if (remainingPercent <= 50) statusClass = 'warn';
    return `
      <div class="subscription-progress ${statusClass}" role="progressbar" aria-valuenow="${remainingPercent}" aria-valuemin="0" aria-valuemax="100" aria-label="Obuna muddati">
        <div class="subscription-progress-track">
          <div class="subscription-progress-fill" style="width:${remainingPercent}%;"></div>
        </div>
      </div>
    `;
  }

  function ownerSearchKey(o) {
    return [(o.profile && o.profile.name) || '', o.username || '', o.id]
      .join(' ')
      .toLowerCase();
  }

  let tariffCacheForOwners = [];
  function ownerTariffLabel(tariffId) {
    if (!tariffId) return 'Tarif belgilanmagan';
    const t = tariffCacheForOwners.find(x => x.id === tariffId);
    return t ? t.name : 'Tarif belgilanmagan';
  }

  function ownerItemHtml(o) {

    const ratingBadgeHtml = o.avgRating !== null && o.avgRating !== undefined
      ? `<span class="badge" title="${o.ratingCount} ta baho asosida">⭐ ${o.avgRating}</span>`
      : '';
    return `
      <div class="owner-item owner-item-detailed" data-search-key="${escapeHtml(ownerSearchKey(o))}">
        <div class="owner-item-head">
          <div class="owner-avatar">${escapeHtml((((o.profile && o.profile.name) || o.username || String(o.id) || '#').trim().charAt(0) || '#').toUpperCase())}</div>
          <div class="owner-item-heading">
            <div class="owner-item-top">
              <span class="owner-id">${escapeHtml(o.id)}</span>
              <span class="badge ${o.paid ? 'paid' : 'unpaid'}" data-toggle-paid="${escapeHtml(o.id)}" data-paid="${o.paid ? '1' : '0'}">
                ${o.paid ? icon('check', 'icon-xs') + " To'langan" : icon('x', 'icon-xs') + ' Qarzdor'}
              </span>
              ${ratingBadgeHtml}
            </div>
            ${o.username ? `<div class="owner-username">@${escapeHtml(o.username)}</div>` : ''}
            ${o.profile && o.profile.name ? `<div class="owner-username">${icon('restaurant', 'icon-xs icon-muted')} ${escapeHtml(o.profile.name)}</div>` : `<div class="owner-username owner-username-empty">${icon('warning', 'icon-xs')} Profil to'ldirilmagan</div>`}
            ${o.profile && o.profile.phone ? `<div class="owner-username">${icon('send', 'icon-xs icon-muted')} ${escapeHtml(o.profile.phone)}</div>` : ''}
            ${o.profile && o.profile.address ? `<div class="owner-username">${icon('pin', 'icon-xs icon-muted')} ${escapeHtml(o.profile.address)}</div>` : ''}
          </div>
          <button class="owner-remove-btn" data-remove-id="${escapeHtml(o.id)}" aria-label="O'chirish" title="O'chirish">${icon('x', 'icon-xs')}</button>
        </div>

        <div class="owner-field-list">
          <div class="owner-field" data-edit-expiry="${escapeHtml(o.id)}" data-expiry-current="${o.expiresAt ? escapeHtml(o.expiresAt) : ''}">
            <span class="owner-field-icon">${icon('clock', 'icon-xs')}</span>
            <span class="owner-field-value">${escapeHtml(expiryText(o))}</span>
            <span class="owner-field-edit">${icon('edit', 'icon-xs')}</span>
          </div>
          ${subscriptionProgressHtml(o)}
          <div class="owner-field" data-edit-price="${escapeHtml(o.id)}">
            <span class="owner-field-icon">${icon('card', 'icon-xs')}</span>
            <span class="owner-field-value">${o.price ? fmtNum(o.price) + " so'm/oy" : 'Narx kiritilmagan'}</span>
            <span class="owner-field-edit">${icon('edit', 'icon-xs')}</span>
          </div>
          <div class="owner-field" data-edit-credentials="${escapeHtml(o.id)}">
            <span class="owner-field-icon">${icon('user', 'icon-xs')}</span>
            <span class="owner-field-value">${o.hasLogin ? `Login: ${escapeHtml(o.login)}` : 'Login/parol o\'rnatilmagan'}</span>
            <span class="owner-field-edit">${icon('edit', 'icon-xs')}</span>
          </div>
          <div class="owner-field" data-edit-tariff="${escapeHtml(o.id)}">
            <span class="owner-field-icon">${icon('star', 'icon-xs')}</span>
            <span class="owner-field-value">${escapeHtml(ownerTariffLabel(o.tariffId))}</span>
            <span class="owner-field-edit">${icon('edit', 'icon-xs')}</span>
          </div>
        </div>

        <div class="owner-action-row" style="display:flex; gap:8px; margin-top:8px;">
          <button class="row-action-btn brand" style="flex:1;" data-view-reviews="${escapeHtml(o.id)}">⭐ Sharhlar</button>
          <button class="row-action-btn brand" style="flex:1;" data-manage-menu="${escapeHtml(o.id)}" data-manage-menu-name="${escapeHtml((o.profile && o.profile.name) || o.id)}">🍽 Menyu/Sklad</button>
          <button class="row-action-btn brand" style="flex:1;" data-write-owner="${escapeHtml(o.id)}">✉️ Yozish</button>
        </div>
      </div>
    `;
  }

  let adminChatsUnreadPollTimer = null;

  async function refreshAdminChatsBadge() {
    const btn = document.querySelector('.admin-menu-grid [data-admin-menu-key="yordam"]');
    if (!btn) { if (adminChatsUnreadPollTimer) { clearInterval(adminChatsUnreadPollTimer); adminChatsUnreadPollTimer = null; } return; }
    const res = await apiPost('/api/admin-support-inbox');
    const stillThere = document.querySelector('.admin-menu-grid [data-admin-menu-key="yordam"]');
    if (!stillThere) { if (adminChatsUnreadPollTimer) { clearInterval(adminChatsUnreadPollTimer); adminChatsUnreadPollTimer = null; } return; }
    if (!res.ok) return;
    const total = (res.threads || []).reduce((sum, t) => sum + (t.unreadCount || 0), 0);
    const existing = stillThere.querySelector('.ko-menu-item-badge');
    if (total > 0) {
      const text = total > 99 ? '99+' : String(total);
      if (existing) existing.textContent = text;
      else stillThere.insertAdjacentHTML('beforeend', `<span class="ko-menu-item-badge">${text}</span>`);
    } else if (existing) {
      existing.remove();
    }
  }

  async function renderAdminPanel(owners, revenue) {
    if (adminChatsUnreadPollTimer) { clearInterval(adminChatsUnreadPollTimer); adminChatsUnreadPollTimer = null; }
    setAppHeader(null, 'Pulsar', 'Admin');
    const nowMs = Date.now();
    const totalCount = owners.length;
    const activeCount = owners.filter(o => !o.expiresAt || new Date(o.expiresAt).getTime() > nowMs).length;
    const expiringSoonCount = owners.filter(o => {
      if (!o.expiresAt) return false;
      const ms = new Date(o.expiresAt).getTime() - nowMs;
      return ms > 0 && ms <= 3 * 86400000;
    }).length;
    const unpaidCount = owners.filter(o => !o.paid).length;

    const thisMonthRevenue = revenue ? revenue.thisMonth : 0;
    const lifetimeRevenue = revenue ? revenue.totalLifetime : 0;
    const pendingRevenue = owners.filter(o => !o.paid).reduce((sum, o) => sum + (Number(o.price) || 0), 0);

    const statsHtml = `
      <div class="ko-kpi-grid admin-stats-grid">
        ${koKpiCardHtml('users', 'Jami egalar', String(totalCount), null)}
        ${koKpiCardHtml('check-circle', 'Faol', String(activeCount), null)}
        ${koKpiCardHtml('clock', 'Muddati yaqin', String(expiringSoonCount), null)}
        ${koKpiCardHtml('wallet', "Qarzdor", String(unpaidCount), null)}
        ${koKpiCardHtml('card', "Bu oy daromad", cfFormatSum(thisMonthRevenue), null)}
        ${koKpiCardHtml('trending-up', "Jami daromad", cfFormatSum(lifetimeRevenue), null)}
        ${koKpiCardHtml('warning', "Kutilmoqda (qarzdor)", cfFormatSum(pendingRevenue), null)}
      </div>
    `;

    ekran(`
      <div class="panel has-ko-bottom-nav">
        <div class="salom">Salom, admin</div>
        <div class="bosh admin-subtitle">Quyidagi bo'limlardan birini tanlang.</div>

        ${statsHtml}

        <div class="ko-menu-grid admin-menu-grid">
          ${adminMenuItemHtml({ key: 'egalar', icon: 'users', label: "Do'kon egalari" })}
          ${adminMenuItemHtml({ key: 'yangiEga', icon: 'plus', label: "Yangi ega qo'shish" })}
          ${adminMenuItemHtml({ key: 'tolovlar', icon: 'card', label: "Kutilayotgan to'lovlar" })}
          ${adminMenuItemHtml({ key: 'yordam', icon: 'message-circle', label: "Chatlar" })}
          ${adminMenuItemHtml({ key: 'tariflar', icon: 'star', label: 'Tariflar' })}
          ${adminMenuItemHtml({ key: 'obunaRejalari', icon: 'card', label: 'Obuna rejalari' })}
          ${adminMenuItemHtml({ key: 'tolovSozlamalari', icon: 'settings', label: "To'lov sozlamalari" })}
          ${adminMenuItemHtml({ key: 'elon', icon: 'send', label: "E'lon yuborish" })}
          ${adminMenuItemHtml({ key: 'savatcha', icon: 'trash', label: 'Savatcha' })}
          ${adminMenuItemHtml({ key: 'zaxira', icon: 'download', label: 'Zaxira (Backup)' })}
          ${adminMenuItemHtml({ key: 'tizim', icon: 'settings', label: 'Tizim holati' })}
        </div>
      </div>
      ${adminBottomNavHtml('bosh')}
    `);

    const goBack = () => loadOwnersAndRender();
    document.querySelectorAll('.admin-menu-grid [data-admin-menu-key]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (adminChatsUnreadPollTimer) { clearInterval(adminChatsUnreadPollTimer); adminChatsUnreadPollTimer = null; }
        const key = btn.getAttribute('data-admin-menu-key');
        if (key === 'egalar') { renderAdminOwnersScreen(owners, goBack); return; }
        if (key === 'yangiEga') { renderAdminAddOwnerScreen(goBack); return; }
        if (key === 'tolovlar') { renderAdminPendingPaymentsScreen(goBack); return; }
        if (key === 'yordam') { renderAdminSupportInboxScreen(goBack); return; }
        if (key === 'tariflar') { renderTariffsScreen(goBack); return; }
        if (key === 'obunaRejalari') { renderSubscriptionPlansScreen(goBack); return; }
        if (key === 'tolovSozlamalari') { renderPaymentSettingsScreen(goBack); return; }
        if (key === 'elon') { renderBroadcastScreen(goBack); return; }
        if (key === 'savatcha') { renderTrashScreen(goBack); return; }
        if (key === 'zaxira') { renderBackupScreen(goBack); return; }
        if (key === 'tizim') { loadAndShowSystemStatus(); return; }
      });
    });
    wireAdminBottomNav(owners, goBack);

    refreshAdminChatsBadge();
    adminChatsUnreadPollTimer = setInterval(refreshAdminChatsBadge, 7000);
  }

  function adminBottomNavHtml(activeKey) {
    return `
      <div class="ko-bottom-nav" id="adminBottomNav">
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'bosh' ? 'active' : ''}" data-admin-nav="bosh">
          ${icon('home')}
          <span>Bosh sahifa</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'egalar' ? 'active' : ''}" data-admin-nav="egalar">
          ${icon('users')}
          <span>Egalar</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ko-bottom-nav-fab-item" data-admin-nav="yangiEga">
          <span class="ko-bottom-nav-fab">${icon('plus')}</span>
          <span>Yangi ega</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'tariflar' ? 'active' : ''}" data-admin-nav="tariflar">
          ${icon('star')}
          <span>Tariflar</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'tizim' ? 'active' : ''}" data-admin-nav="tizim">
          ${icon('settings')}
          <span>Tizim</span>
        </button>
      </div>
    `;
  }

  function wireAdminBottomNav(owners, goBack) {
    const nav = document.getElementById('adminBottomNav');
    if (!nav) return;
    nav.querySelectorAll('[data-admin-nav]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-admin-nav');
        if (key === 'bosh') return;
        if (adminChatsUnreadPollTimer) { clearInterval(adminChatsUnreadPollTimer); adminChatsUnreadPollTimer = null; }
        if (key === 'egalar') { renderAdminOwnersScreen(owners, goBack); return; }
        if (key === 'yangiEga') { renderAdminAddOwnerScreen(goBack); return; }
        if (key === 'tariflar') { renderTariffsScreen(goBack); return; }
        if (key === 'tizim') { loadAndShowSystemStatus(); return; }
      });
    });
  }

  function adminMenuItemHtml(item) {
    return `
      <button type="button" class="ko-menu-item" data-admin-menu-key="${item.key}">
        <span class="ko-menu-item-icon">${icon(item.icon)}</span>
        <span class="ko-menu-item-label">${escapeHtml(item.label)}</span>
      </button>
    `;
  }

  async function reloadAdminOwnersScreen(goBack) {
    const res = await apiPost('/api/owners');
    if (res.networkError) { renderNetworkErrorScreen(res.reason, () => reloadAdminOwnersScreen(goBack)); return; }
    renderAdminOwnersScreen(res.ok ? res.owners : [], goBack);
  }

  async function renderAdminOwnersScreen(owners, goBack) {
    setAppHeader(null, 'Pulsar', 'Admin');

    const tariffRes = await apiPost('/api/tariff-list');
    if (tariffRes.ok) tariffCacheForOwners = tariffRes.tariffs;
    const totalCount = owners.length;

    const ownersHtml = owners.length
      ? owners.map(ownerItemHtml).join('')
      : `
        <div class="admin-empty-state">
          ${icon('users', 'icon-lg icon-muted')}
          <div class="bosh">Hozircha do'kon egalari yo'q.</div>
        </div>
      `;

    ekran(`
      <div class="panel">
        <button class="btn ikkinchi" id="adminOwnersBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <div class="admin-list-header">
            <h2>${icon('users', 'icon-xs')} Ruxsat berilgan do'kon egalari</h2>
            <span class="admin-list-count">${totalCount}</span>
          </div>
          ${owners.length > 3 ? `
            <div class="admin-search-wrap">
              ${icon('search', 'icon-xs icon-muted admin-search-icon')}
              <input type="text" id="ownerSearchInput" placeholder="ID, username yoki nom bo'yicha qidirish" autocomplete="off">
            </div>
          ` : ''}
          <div class="owner-list" id="ownerList">${ownersHtml}</div>
          <div class="bosh admin-no-results hidden" id="ownerNoResults">Hech narsa topilmadi.</div>
        </div>
      </div>
    `);

    document.getElementById('adminOwnersBackBtn').addEventListener('click', goBack);

    const searchInput = document.getElementById('ownerSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        const q = searchInput.value.trim().toLowerCase();
        const items = document.querySelectorAll('#ownerList .owner-item');
        let visibleCount = 0;
        items.forEach(item => {
          const match = !q || (item.getAttribute('data-search-key') || '').includes(q);
          item.classList.toggle('hidden', !match);
          if (match) visibleCount++;
        });
        const noResults = document.getElementById('ownerNoResults');
        if (noResults) noResults.classList.toggle('hidden', !(q && visibleCount === 0));
      });
    }

    document.getElementById('ownerList').addEventListener('click', async (e) => {
      const removeBtn = e.target.closest('[data-remove-id]');
      if (removeBtn) {
        removeBtn.disabled = true;
        await apiPost('/api/remove-owner', { id: removeBtn.getAttribute('data-remove-id') });
        reloadAdminOwnersScreen(goBack);
        return;
      }

      const reviewsBtn = e.target.closest('[data-view-reviews]');
      if (reviewsBtn) {
        const ownerId = reviewsBtn.getAttribute('data-view-reviews');
        const ownerObj = owners.find(o => String(o.id) === String(ownerId));
        renderAdminOwnerReviewsScreen(ownerId, (ownerObj && ownerObj.profile && ownerObj.profile.name) || ownerId, () => renderAdminOwnersScreen(owners, goBack));
        return;
      }

      const writeBtn = e.target.closest('[data-write-owner]');
      if (writeBtn) {
        const ownerId = writeBtn.getAttribute('data-write-owner');
        // Bu yerda thread hali umuman yo'q bo'lishi ham mumkin (egasi hali
        // yozmagan) — /api/admin-support-thread/-reply har qanday ownerId
        // bilan ishlaydi, shu sababli to'g'ridan-to'g'ri suhbat oynasini
        // ochamiz, "Egalardan xabarlar" ro'yxatida paydo bo'lishini kutmasdan.
        renderAdminSupportThreadScreen(ownerId, () => renderAdminOwnersScreen(owners, goBack));
        return;
      }

      const menuBtn = e.target.closest('[data-manage-menu]');
      if (menuBtn) {
        const ownerId = menuBtn.getAttribute('data-manage-menu');
        const ownerName = menuBtn.getAttribute('data-manage-menu-name');

        adminTargetOwnerId = ownerId;
        renderStockScreen(ownerName, 'egasi', () => {
          adminTargetOwnerId = null;
          renderAdminOwnersScreen(owners, goBack);
        });
        return;
      }

      const toggleEl = e.target.closest('[data-toggle-paid]');
      if (toggleEl) {
        const current = toggleEl.getAttribute('data-paid') === '1';
        await apiPost('/api/update-owner-billing', { id: toggleEl.getAttribute('data-toggle-paid'), paid: !current });
        reloadAdminOwnersScreen(goBack);
        return;
      }

      const editEl = e.target.closest('[data-edit-price]');
      if (editEl && !editEl.querySelector('input')) {
        const editId = editEl.getAttribute('data-edit-price');
        editEl.innerHTML = `
          <input type="text" inputmode="numeric" placeholder="Yangi narx" style="margin:0; padding:6px 8px; font-size:13px;" data-price-field="${escapeHtml(editId)}">
          <button data-save-price="${escapeHtml(editId)}" class="row-action-btn-solid">Saqlash</button>
        `;
      }

      const credEl = e.target.closest('[data-edit-credentials]');
      if (credEl && !credEl.querySelector('input')) {
        const editId = credEl.getAttribute('data-edit-credentials');
        const hasLoginNow = credEl.textContent.includes('Login:');
        credEl.innerHTML = `
          <input type="text" placeholder="Login" style="margin:0; padding:6px 8px; font-size:13px;" data-login-field="${escapeHtml(editId)}" autocomplete="off">
          <input type="text" placeholder="Yangi parol" style="margin:0; padding:6px 8px; font-size:13px;" data-password-field="${escapeHtml(editId)}" autocomplete="off">
          <button data-save-credentials="${escapeHtml(editId)}" class="row-action-btn-solid">Saqlash</button>
          ${hasLoginNow ? `<button data-remove-credentials="${escapeHtml(editId)}" class="row-action-btn-solid">O'chirish</button>` : ''}
        `;
      }

      const tariffEl = e.target.closest('[data-edit-tariff]');
      if (tariffEl && !tariffEl.querySelector('select')) {
        const editId = tariffEl.getAttribute('data-edit-tariff');
        const owner = owners.find(o => String(o.id) === String(editId));
        const currentTariffId = owner ? owner.tariffId : null;
        const optionsHtml = [`<option value="">Tarif belgilanmagan</option>`]
          .concat(tariffCacheForOwners.map(t => `<option value="${escapeHtml(t.id)}" ${t.id === currentTariffId ? 'selected' : ''}>${escapeHtml(t.name)}</option>`))
          .join('');
        tariffEl.innerHTML = `
          <select data-tariff-field="${escapeHtml(editId)}" style="margin:0; padding:6px 8px; font-size:13px;">${optionsHtml}</select>
          <button data-save-tariff="${escapeHtml(editId)}" class="row-action-btn-solid">Saqlash</button>
        `;
      }

      const expiryEl = e.target.closest('[data-edit-expiry]');
      if (expiryEl && !expiryEl.querySelector('select')) {
        const editId = expiryEl.getAttribute('data-edit-expiry');
        expiryEl.innerHTML = `
          <select data-expiry-action="${escapeHtml(editId)}" style="margin:0; padding:6px 8px; font-size:13px;">
            <option value="extend">+ kun qo'shish</option>
            <option value="setDate">Aniq sanani belgilash</option>
            <option value="unlimited">Doimiy qilish</option>
            <option value="cancelNow">Hoziroq bekor qilish</option>
          </select>
          <input type="text" inputmode="numeric" placeholder="Necha kun" style="margin:0; padding:6px 8px; font-size:13px; width:80px;" data-expiry-days="${escapeHtml(editId)}">
          <input type="date" style="margin:0; padding:6px 8px; font-size:13px; display:none;" data-expiry-date="${escapeHtml(editId)}">
          <button data-save-expiry="${escapeHtml(editId)}" class="row-action-btn-solid">Saqlash</button>
        `;
      }
    });

    document.getElementById('ownerList').addEventListener('change', (e) => {
      const sel = e.target.closest('[data-expiry-action]');
      if (!sel) return;
      const editId = sel.getAttribute('data-expiry-action');
      const daysInput = document.querySelector(`input[data-expiry-days="${editId}"]`);
      const dateInput = document.querySelector(`input[data-expiry-date="${editId}"]`);
      if (daysInput) daysInput.style.display = sel.value === 'extend' ? '' : 'none';
      if (dateInput) dateInput.style.display = sel.value === 'setDate' ? '' : 'none';
    });

    document.getElementById('ownerList').addEventListener('click', async (e) => {
      const saveId = e.target.getAttribute('data-save-price');
      if (saveId) {
        const input = document.querySelector(`input[data-price-field="${saveId}"]`);
        const val = input ? input.value.trim() : '';
        if (val && (!/^\d+$/.test(val) || parseInt(val, 10) < 0)) {
          alert('Narx musbat son bo\'lishi kerak.');
          return;
        }
        await apiPost('/api/update-owner-billing', { id: saveId, price: val || 0 });
        reloadAdminOwnersScreen(goBack);
        return;
      }

      const saveCredId = e.target.getAttribute('data-save-credentials');
      if (saveCredId) {
        const loginInput = document.querySelector(`input[data-login-field="${saveCredId}"]`);
        const passwordInput = document.querySelector(`input[data-password-field="${saveCredId}"]`);
        const loginVal = loginInput ? loginInput.value.trim() : '';
        const passwordVal = passwordInput ? passwordInput.value : '';
        const res = await apiPost('/api/set-owner-credentials', { id: saveCredId, login: loginVal, password: passwordVal });
        if (!res.ok) {
          alert(res.reason || 'Xatolik yuz berdi.');
          return;
        }
        reloadAdminOwnersScreen(goBack);
        return;
      }

      const removeCredId = e.target.getAttribute('data-remove-credentials');
      if (removeCredId) {
        await apiPost('/api/remove-owner-credentials', { id: removeCredId });
        reloadAdminOwnersScreen(goBack);
        return;
      }

      const saveTariffId = e.target.getAttribute('data-save-tariff');
      if (saveTariffId) {
        const select = document.querySelector(`select[data-tariff-field="${saveTariffId}"]`);
        const val = select ? select.value : '';
        const res = await apiPost('/api/owner-set-tariff', { id: saveTariffId, tariffId: val || null });
        if (!res.ok) {
          alert(res.reason || 'Xatolik yuz berdi.');
          return;
        }
        reloadAdminOwnersScreen(goBack);
        return;
      }

      const saveExpiryId = e.target.getAttribute('data-save-expiry');
      if (saveExpiryId) {
        const actionSelect = document.querySelector(`select[data-expiry-action="${saveExpiryId}"]`);
        const action = actionSelect ? actionSelect.value : '';
        const body = { id: saveExpiryId, action };
        if (action === 'extend') {
          const daysInput = document.querySelector(`input[data-expiry-days="${saveExpiryId}"]`);
          const days = daysInput ? daysInput.value.trim() : '';
          if (!days || !/^\d+$/.test(days) || parseInt(days, 10) <= 0) {
            alert('Kun sonini musbat butun son sifatida kiriting.');
            return;
          }
          body.days = days;
        } else if (action === 'setDate') {
          const dateInput = document.querySelector(`input[data-expiry-date="${saveExpiryId}"]`);
          const date = dateInput ? dateInput.value : '';
          if (!date) {
            alert('Sanani tanlang.');
            return;
          }
          body.date = date;
        } else if (action === 'cancelNow') {
          if (!confirm("Obunani hoziroq bekor qilasizmi? Do'kon egasining Mini App'ga kirishi darhol yopiladi.")) return;
        }
        const res = await apiPost('/api/owner-set-expiry', body);
        if (!res.ok) {
          alert(res.reason || 'Xatolik yuz berdi.');
          return;
        }
        reloadAdminOwnersScreen(goBack);
        return;
      }
    });
  }

  async function renderAdminPendingPaymentsScreen(goBack) {
    setAppHeader(null, 'Pulsar', 'Admin');
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Kutilayotgan to'lovlar</div>
        <button class="btn ikkinchi" id="pendingPayBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <div id="pendingPayList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);
    document.getElementById('pendingPayBackBtn').addEventListener('click', () => goBack && goBack());
    await loadPendingPaymentsList(goBack);
  }

  async function loadPendingPaymentsList(goBack) {
    const listEl = document.getElementById('pendingPayList');
    if (!listEl) return;
    const res = await apiPost('/api/admin-pending-subscription-payments');
    if (!res.ok) {
      listEl.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    if (!res.pending.length) {
      listEl.innerHTML = `<div class="bosh">${icon('check-circle', 'icon-xs')} Hozircha kutilayotgan to'lov yo'q.</div>`;
      return;
    }
    listEl.innerHTML = res.pending.map(p => `
      <div class="owner-item owner-item-detailed" data-owner-id="${escapeHtml(String(p.ownerId))}">
        <div class="owner-item-head">
          <div class="owner-item-heading">
            <div class="owner-id">${escapeHtml(p.restaurantName || p.ownerLabel)}</div>
            <div class="owner-username">${escapeHtml(p.ownerLabel)} · ID: ${escapeHtml(String(p.ownerId))}</div>
          </div>
        </div>
        <div class="profile-row"><b>Reja:</b> ${escapeHtml(p.request.planLabel)}</div>
        <div class="profile-row"><b>Summa:</b> ${fmtNum(p.request.amount)} so'm</div>
        ${p.request.tariffLabel ? `<div class="profile-row"><b>Tarif (biriktiriladi):</b> ${escapeHtml(p.request.tariffLabel)}</div>` : ''}
        <div class="profile-row"><b>Skrinshot yuborildi:</b> ${escapeHtml(timeAgo(p.request.screenshotSentAt))}</div>
        <div class="bosh" style="margin:6px 0 10px;">Skrinshotni tekshirish uchun Telegram'dagi bot xabarini ko'ring (shu yerga avtomatik yuborilgan).</div>
        <div class="btn-row" style="margin-top:0;">
          <button class="btn" data-decide-approve="${escapeHtml(String(p.ownerId))}" style="width:auto; min-height:36px; padding:6px 14px;">✅ Tasdiqlash</button>
          <button class="btn xavfli" data-decide-reject="${escapeHtml(String(p.ownerId))}" style="width:auto; min-height:36px; padding:6px 14px;">❌ Rad etish</button>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-decide-approve]').forEach(btn => {
      btn.addEventListener('click', () => decideAdminPendingPayment(btn.getAttribute('data-decide-approve'), 'approve', goBack));
    });
    listEl.querySelectorAll('[data-decide-reject]').forEach(btn => {
      btn.addEventListener('click', () => decideAdminPendingPayment(btn.getAttribute('data-decide-reject'), 'reject', goBack));
    });
  }

  async function decideAdminPendingPayment(ownerId, action, goBack) {
    if (action === 'reject' && !confirm("Bu to'lov so'rovini rad etasizmi?")) return;
    const res = await apiPost('/api/admin-subscription-decide', { ownerId, action });
    if (!res.ok) {
      alert(res.reason || 'Xatolik yuz berdi.');
      return;
    }
    await loadPendingPaymentsList(goBack);
  }

  function renderAdminAddOwnerScreen(goBack) {
    setAppHeader(null, 'Pulsar', 'Admin');
    ekran(`
      <div class="panel">
        <button class="btn ikkinchi" id="adminAddBackBtn" style="margin-bottom:12px;">← Orqaga</button>

        <div class="kartochka">
          <h2>${icon('link', 'icon-xs')} Bir martalik taklif havolasi</h2>
          <div class="bosh">Havolani do'kon egasiga yuboring. U botni ochganda so'rovi sizga keladi — Telegramda tugma bosib, necha kunga ruxsat berishni tanlaysiz.</div>
          <button class="btn" id="createInviteBtn" style="margin-top:10px;">${icon('plus', 'icon-xs')}<span>Havola yaratish</span></button>
          <div id="inviteBoxWrap"></div>
          <div class="xabar" id="inviteMsg"></div>
        </div>

        <div class="kartochka">
          <h2>${icon('user', 'icon-xs')} Do'kon egasini ID orqali qo'shish</h2>
          <label class="field-label">Telegram ID, @username yoki havola</label>
          <input type="text" id="ownerInput" placeholder="Masalan: 123456789 yoki @username">
          <label class="field-label">Muddat (kun)</label>
          <input type="text" id="ownerDaysInput" placeholder="Bo'sh qoldirsangiz — doimiy" inputmode="numeric">
          <label class="field-label">Obuna narxi</label>
          <input type="text" id="ownerPriceInput" placeholder="So'm/oy (ixtiyoriy)" inputmode="numeric">
          <label class="check-label" for="ownerPaidInput">
            <input type="checkbox" id="ownerPaidInput"> To'lov qabul qilindi
          </label>
          <button class="btn" id="addOwnerBtn">${icon('plus', 'icon-xs')}<span>Do'kon egasi qo'shish</span></button>
          <div class="xabar" id="addMsg"></div>
        </div>
      </div>
      <div class="overlay hidden" id="confirmOverlay">
        <div class="modal">
          <h3>Tasdiqlaysizmi?</h3>
          <p id="confirmText"></p>
          <div class="btn-row">
            <button class="btn ikkinchi" id="confirmCancel">Yo'q</button>
            <button class="btn" id="confirmOk">Ha, qo'shish</button>
          </div>
        </div>
      </div>
    `);

    document.getElementById('adminAddBackBtn').addEventListener('click', goBack);

    document.getElementById('createInviteBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('inviteMsg');
      const wrap = document.getElementById('inviteBoxWrap');
      setMsg(msgEl, 'Yaratilmoqda...');
      const res = await apiPost('/api/create-invite');
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        wrap.innerHTML = '';
        return;
      }
      msgEl.textContent = '';
      wrap.innerHTML = `
        <div class="link-box">
          <span id="inviteLinkText">${escapeHtml(res.link)}</span>
          <button id="copyInviteBtn">${icon('link', 'icon-xs')}<span>Nusxalash</span></button>
        </div>
      `;
      document.getElementById('copyInviteBtn').addEventListener('click', () => {
        navigator.clipboard.writeText(res.link).then(() => {
          setMsg(msgEl, 'Havola nusxalandi.', 'ok');
        }).catch(() => {
          setMsg(msgEl, 'Nusxalab bo\'lmadi, havolani qo\'lda ko\'chiring.', 'err');
        });
      });
    });

    document.getElementById('addOwnerBtn').addEventListener('click', () => {
      const val = document.getElementById('ownerInput').value.trim();
      const daysVal = document.getElementById('ownerDaysInput').value.trim();
      const priceVal = document.getElementById('ownerPriceInput').value.trim();
      const paidVal = document.getElementById('ownerPaidInput').checked;
      const msgEl = document.getElementById('addMsg');
      setMsg(msgEl, '');
      if (!val) {
        setMsg(msgEl, 'Iltimos, ID yoki username kiriting.', 'err');
        return;
      }
      if (daysVal && (!/^\d+$/.test(daysVal) || parseInt(daysVal, 10) <= 0)) {
        setMsg(msgEl, 'Kun soni musbat butun son bo\'lishi kerak, yoki bo\'sh qoldiring.', 'err');
        return;
      }
      if (priceVal && (!/^\d+$/.test(priceVal) || parseInt(priceVal, 10) < 0)) {
        setMsg(msgEl, 'Narx musbat son bo\'lishi kerak, yoki bo\'sh qoldiring.', 'err');
        return;
      }
      const muddat = daysVal ? `${daysVal} kunga` : 'doimiy';
      const narxMatn = priceVal ? `, obuna narxi ${fmtNum(priceVal)} so'm/oy` : '';
      document.getElementById('confirmText').textContent =
        `"${val}" ni do'kon egasi sifatida qo'shib, ${muddat} mini appga kirish huquqini berasizmi${narxMatn}?`;
      document.getElementById('confirmOverlay').classList.remove('hidden');

      document.getElementById('confirmCancel').onclick = () => {
        document.getElementById('confirmOverlay').classList.add('hidden');
      };
      document.getElementById('confirmOk').onclick = async () => {
        document.getElementById('confirmOverlay').classList.add('hidden');
        setMsg(msgEl, 'Qo\'shilmoqda...');
        const res = await apiPost('/api/add-owner', {
          input: val, days: daysVal || null,
          price: priceVal || null, paid: paidVal
        });
        if (res.ok) {
          setMsg(msgEl, 'Muvaffaqiyatli qo\'shildi.', 'ok');
          document.getElementById('ownerInput').value = '';
          document.getElementById('ownerDaysInput').value = '';
          document.getElementById('ownerPriceInput').value = '';
          document.getElementById('ownerPaidInput').checked = false;
        } else {
          setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        }
      };
    });
  }

  function logoPickerHtml(idPrefix, currentValue) {
    return `
      <label class="field-label">Logotip</label>
      <div class="logo-picker">
        <div class="logo-picker-preview-wrap">
          ${currentValue
            ? `<img id="${idPrefix}Preview" class="logo-picker-preview" src="${escapeHtml(currentValue)}" onerror="this.style.display='none'">`
            : `<div id="${idPrefix}Preview" class="logo-picker-preview logo-picker-preview-empty">${icon('restaurant', 'icon-md')}</div>`}
        </div>
        <div class="logo-picker-actions">
          <label class="logo-picker-btn" for="${idPrefix}FileInput">${icon('link', 'icon-xs')} Galereyadan tanlash</label>
          <input type="file" id="${idPrefix}FileInput" accept="image/*" class="logo-picker-file-input">
          ${currentValue ? `<button type="button" class="logo-picker-remove" id="${idPrefix}RemoveBtn">O'chirish</button>` : ''}
        </div>
      </div>
      <div class="xabar" id="${idPrefix}Err"></div>
    `;
  }

  function attachLogoPickerHandlers(idPrefix, setValue) {
    const fileInput = document.getElementById(`${idPrefix}FileInput`);
    const errEl = document.getElementById(`${idPrefix}Err`);
    if (fileInput) {
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        setMsg(errEl, '');
        try {
          const dataUrl = await readImageFileAsCompressedDataUrl(file, 400, 0.75);
          setValue(dataUrl || '');
          const preview = document.getElementById(`${idPrefix}Preview`);
          if (preview && preview.tagName === 'IMG') {
            preview.src = dataUrl;
          } else if (preview) {
            preview.outerHTML = `<img id="${idPrefix}Preview" class="logo-picker-preview" src="${dataUrl}">`;
          }
        } catch (e) {
          setMsg(errEl, e.message || "Rasmni yuklab bo'lmadi.", 'err');
        }
        fileInput.value = '';
      });
    }
    const removeBtn = document.getElementById(`${idPrefix}RemoveBtn`);
    if (removeBtn) {
      removeBtn.addEventListener('click', () => {
        setValue('');
        const preview = document.getElementById(`${idPrefix}Preview`);
        if (preview) preview.outerHTML = `<div id="${idPrefix}Preview" class="logo-picker-preview logo-picker-preview-empty">${icon('restaurant', 'icon-md')}</div>`;
        removeBtn.remove();
      });
    }
  }

  function formatUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const parts = [];
    if (d) parts.push(`${d} kun`);
    if (h) parts.push(`${h} soat`);
    parts.push(`${m} daqiqa`);
    return parts.join(' ');
  }

  function systemStatusModalHtml(s) {
    const row = (label, value) => `
      <div class="profile-row"><b>${escapeHtml(label)}:</b> ${value}</div>
    `;
    return `
      <div class="modal" style="max-width:380px; text-align:left;">
        <h3>${icon('settings', 'icon-xs')} System status</h3>
        ${row('Server ishlayapti', formatUptime(s.uptimeSeconds))}
        ${row('Node versiyasi', escapeHtml(s.nodeVersion))}
        ${row('Xotira (RSS)', `${s.memoryRssMb} MB`)}
        ${row('Bot tokeni', s.botConfigured ? '✅ sozlangan' : '⚠️ sozlanmagan')}
        ${row('PUBLIC_URL', s.publicUrlConfigured ? '✅ sozlangan' : '⚠️ sozlanmagan')}
        <div class="kartochka" style="margin-top:10px;">
          <h2 style="font-size:14px;">Do'kon egalari</h2>
          ${row('Jami', String(s.owners.total))}
          ${row('Faol', String(s.owners.active))}
          ${row('Muddati o\'tgan', String(s.owners.expired))}
        </div>
        <div class="kartochka">
          <h2 style="font-size:14px;">Faoliyat</h2>
          ${row('Jami xodimlar', String(s.totalStaff))}
          ${row('Jami buyurtmalar', String(s.totalOrders))}
          ${row('Bugungi buyurtmalar', String(s.todayOrders))}
          ${row('Bildirishnoma xatolari', String(s.notificationErrors))}
        </div>
        <div class="kartochka">
          <h2 style="font-size:14px;">Webhook</h2>
          ${row('Qabul qilingan', String(s.webhook.received))}
          ${row('Xatoliklar', String(s.webhook.errors))}
          ${row('Oxirgisi', s.webhook.lastAt ? timeAgo(s.webhook.lastAt) : '—')}
        </div>
        <div class="kartochka">
          <h2 style="font-size:14px;">Ma'lumot fayllari</h2>
          ${row('owners.json', `${s.dataFiles.owners.sizeKb} KB`)}
          ${row('invites.json', `${s.dataFiles.invites.sizeKb} KB`)}
          ${row('requests.json', `${s.dataFiles.requests.sizeKb} KB`)}
          ${row('profiles.json', `${s.dataFiles.profiles.sizeKb} KB`)}
        </div>
        <div class="btn-row">
          <button class="btn" id="systemStatusOkBtn">Yopish</button>
        </div>
      </div>
    `;
  }

  async function loadAndShowSystemStatus() {
    const overlay = openOverlay(`<div class="modal" style="max-width:380px;"><div class="bosh">Yuklanmoqda...</div></div>`);
    const res = await apiPost('/api/system-status');
    if (!res.ok) {
      overlay.innerHTML = `
        <div class="modal" style="max-width:380px;">
          <div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>
          <div class="btn-row"><button class="btn" id="systemStatusOkBtn">Yopish</button></div>
        </div>
      `;
      document.getElementById('systemStatusOkBtn').onclick = () => overlay.remove();
      return;
    }
    overlay.innerHTML = systemStatusModalHtml(res.status);
    document.getElementById('systemStatusOkBtn').onclick = () => overlay.remove();
  }

  function tariffItemHtml(t) {
    const enabledCount = t.features ? Object.values(t.features).filter(Boolean).length : 0;
    return `
      <div class="owner-item" data-tariff-id="${escapeHtml(t.id)}">
        <div>
          <div class="owner-id">${escapeHtml(t.name)}</div>
          <div class="owner-username">${t.price ? cfFormatSum(t.price) + ' / oy' : 'Narx belgilanmagan'} · ${enabledCount} ta funksiya yoqilgan · Eslatma: ${t.reminderDays || 1} kun oldin</div>
          <div class="owner-username">${icon('store', 'icon-xs icon-muted')} Filiallar: ${t.maxBranches ? t.maxBranches + ' tagacha' : 'Cheklanmagan'}</div>
          <div class="owner-username">${icon('users', 'icon-xs icon-muted')} ${t.ownerCount || 0} ta do'kon</div>
        </div>
        <div class="btn-row" style="margin-top:0;">
          <button class="btn ikkinchi" data-tariff-features="${escapeHtml(t.id)}" style="width:auto; min-height:36px; padding:6px 12px;">${icon('check-circle', 'icon-xs')}</button>
          <button class="btn ikkinchi" data-tariff-edit="${escapeHtml(t.id)}" style="width:auto; min-height:36px; padding:6px 12px;">${icon('edit', 'icon-xs')}</button>
          <button class="btn xavfli" data-tariff-remove="${escapeHtml(t.id)}" style="width:auto; min-height:36px; padding:6px 12px;">${icon('x', 'icon-xs')}</button>
        </div>
      </div>
    `;
  }

  async function renderPaymentSettingsScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">To'lov sozlamalari</div>
        <button class="btn ikkinchi" id="paySettingsBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <h2>${icon('card', 'icon-xs')} To'lov rekvizitlari</h2>
          <div class="bosh">Do'kon egalari "💳 Obuna" bo'limida tarif tanlaganda shu ma'lumotlarni ko'radi.</div>
          <label class="field-label" style="margin-top:10px;">Karta raqami</label>
          <input type="text" id="payCardNumberInput" placeholder="8600 **** **** ****">
          <label class="field-label">Karta egasining F.I.Sh</label>
          <input type="text" id="payCardHolderInput" placeholder="Masalan: ISMOILOV FAYZULLA">
          <label class="field-label">Click raqami</label>
          <input type="text" id="payClickNumberInput" placeholder="+998 90 000 00 00">
          <label class="field-label">Payme raqami</label>
          <input type="text" id="payPaymeNumberInput" placeholder="+998 90 000 00 00">
          <button class="btn" id="paySettingsSaveBtn" style="margin-top:10px;">Saqlash</button>
          <div class="xabar" id="paySettingsMsg"></div>
        </div>
      </div>
    `);
    document.getElementById('paySettingsBackBtn').addEventListener('click', () => onBack());

    const msgEl = document.getElementById('paySettingsMsg');
    const res = await apiPost('/api/admin-payment-requisites-get');
    if (res.ok) {
      document.getElementById('payCardNumberInput').value = res.requisites.cardNumber || '';
      document.getElementById('payCardHolderInput').value = res.requisites.cardHolder || '';
      document.getElementById('payClickNumberInput').value = res.requisites.clickNumber || '';
      document.getElementById('payPaymeNumberInput').value = res.requisites.paymeNumber || '';
    } else {
      setMsg(msgEl, res.reason || 'Yuklab bo\'lmadi.', 'err');
    }

    document.getElementById('paySettingsSaveBtn').addEventListener('click', async () => {
      const cardNumber = document.getElementById('payCardNumberInput').value.trim();
      const cardHolder = document.getElementById('payCardHolderInput').value.trim();
      const clickNumber = document.getElementById('payClickNumberInput').value.trim();
      const paymeNumber = document.getElementById('payPaymeNumberInput').value.trim();
      setMsg(msgEl, 'Saqlanmoqda...');
      const saveRes = await apiPost('/api/admin-payment-requisites-set', {
        cardNumber, cardHolder, clickNumber, paymeNumber
      });
      if (saveRes.ok) {
        setMsg(msgEl, 'Saqlandi.', 'ok');
      } else {
        setMsg(msgEl, saveRes.reason || 'Xatolik yuz berdi.', 'err');
      }
    });
  }

  const BROADCAST_TARGET_LABELS = { all: 'Hammaga', customer: 'Mijozlar', owner: "Oshxona egalari", staff: 'Xizmatchilar (xodimlar)' };

  function broadcastHistoryRowHtml(b) {
    const dateLabel = new Date(b.sentAt).toLocaleString('uz-UZ');
    return `
      <div class="owner-item" style="align-items:flex-start;">
        <div style="flex:1; min-width:0;">
          <div class="owner-id">${escapeHtml(BROADCAST_TARGET_LABELS[b.targetType] || b.targetType)}${b.hadImage ? ' · 🖼' : ''}</div>
          <div class="owner-username" style="white-space:pre-wrap;">${escapeHtml(b.text.length > 140 ? b.text.slice(0, 140) + '…' : b.text)}</div>
          <div class="owner-username">${dateLabel} · ✅ ${b.deliveredCount} ${b.failedCount ? `· ❌ ${b.failedCount}` : ''} / ${b.totalTargets}</div>
        </div>
      </div>
    `;
  }

  async function loadBroadcastHistoryAndRender() {
    const listEl = document.getElementById('broadcastHistoryList');
    if (!listEl) return;
    const res = await apiPost('/api/broadcast-history');
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, loadBroadcastHistoryAndRender); return; }
    if (!res.ok || !res.broadcasts.length) {
      listEl.innerHTML = `<div class="bosh">Hali e'lon yuborilmagan.</div>`;
      return;
    }
    listEl.innerHTML = res.broadcasts.map(broadcastHistoryRowHtml).join('');
  }

  async function renderBroadcastScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">E'lon yuborish</div>
        <button class="btn ikkinchi" id="broadcastBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <h2>${icon('send', 'icon-xs')} Yangi e'lon</h2>
          <div class="bosh">Xabar tanlangan toifadagi BARCHA foydalanuvchilarga (barcha oshxonalar bo'yicha) yuboriladi.</div>
          <label class="field-label" style="margin-top:10px;">Qabul qiluvchi</label>
          <select id="broadcastTargetInput">
            <option value="all">Hammaga</option>
            <option value="customer">Mijozlar</option>
            <option value="owner">Oshxona egalari</option>
            <option value="staff">Xizmatchilar (xodimlar)</option>
          </select>
          <label class="field-label">Xabar matni *</label>
          <textarea id="broadcastTextInput" placeholder="E'lon matnini kiriting..." rows="4"></textarea>
          <label class="field-label">Rasm (ixtiyoriy)</label>
          <input type="file" id="broadcastImageFileInput" accept="image/*">
          <div class="staff-hint" style="margin-top:4px;">Rasmni telefon galereyasidan tanlang, YOKI pastga havola qo'yishingiz mumkin</div>
          <img id="broadcastImagePreview" class="logo-preview" style="display:none; width:120px; height:120px; margin-top:8px;">
          <input type="text" id="broadcastImageInput" placeholder="https://..." style="margin-top:8px;">
          <label class="field-label">Tugma matni (ixtiyoriy)</label>
          <input type="text" id="broadcastBtnTextInput" placeholder="Masalan: Batafsil">
          <label class="field-label">Tugma havolasi (ixtiyoriy, https://...)</label>
          <input type="text" id="broadcastBtnUrlInput" placeholder="https://...">
          <button class="btn" id="broadcastSendBtn" style="margin-top:10px;">Yuborish</button>
          <div class="xabar" id="broadcastMsg"></div>
        </div>
        <div class="kartochka">
          <h2>Yuborilganlar tarixi</h2>
          <div class="owner-list" id="broadcastHistoryList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);
    document.getElementById('broadcastBackBtn').addEventListener('click', () => onBack());

    document.getElementById('broadcastImageFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const msgEl = document.getElementById('broadcastMsg');
      const preview = document.getElementById('broadcastImagePreview');
      if (!file) return;
      try {
        const dataUrl = await readImageFileAsCompressedDataUrl(file);
        document.getElementById('broadcastImageInput').value = dataUrl || '';
        preview.src = dataUrl;
        preview.style.display = 'block';
      } catch (err) {
        setMsg(msgEl, err.message || 'Rasmni yuklab bo\'lmadi.', 'err');
        e.target.value = '';
      }
    });

    document.getElementById('broadcastImageInput').addEventListener('input', (e) => {
      if (!e.target.value.startsWith('data:image/')) {
        document.getElementById('broadcastImageFileInput').value = '';
        document.getElementById('broadcastImagePreview').style.display = 'none';
      }
    });

    document.getElementById('broadcastSendBtn').addEventListener('click', async () => {
      const targetType = document.getElementById('broadcastTargetInput').value;
      const text = document.getElementById('broadcastTextInput').value.trim();
      const imageUrl = document.getElementById('broadcastImageInput').value.trim();
      const buttonText = document.getElementById('broadcastBtnTextInput').value.trim();
      const buttonUrl = document.getElementById('broadcastBtnUrlInput').value.trim();
      const msgEl = document.getElementById('broadcastMsg');
      if (!text) {
        setMsg(msgEl, 'Xabar matnini kiriting.', 'err');
        return;
      }
      const confirmWho = targetType === 'all' ? 'platformadagi BARCHA foydalanuvchilarga (mijoz, oshxona egasi va xizmatchilar)' : `${BROADCAST_TARGET_LABELS[targetType]} toifasidagi BARCHA foydalanuvchilarga`;
      if (!confirm(`${confirmWho} shu xabarni yuborishni tasdiqlaysizmi?`)) return;

      const btn = document.getElementById('broadcastSendBtn');
      btn.disabled = true;
      setMsg(msgEl, 'Yuborilmoqda... (bu bir necha soniya vaqt olishi mumkin)');
      const res = await apiPost('/api/broadcast-send', { targetType, text, imageUrl, buttonText, buttonUrl });
      btn.disabled = false;
      if (res.ok) {
        const r = res.result;
        setMsg(msgEl, `Yuborildi: ✅ ${r.deliveredCount} ta yetdi${r.failedCount ? `, ❌ ${r.failedCount} ta yetmadi` : ''} (jami ${r.totalTargets}).`, 'ok');
        document.getElementById('broadcastTextInput').value = '';
        document.getElementById('broadcastImageInput').value = '';
        document.getElementById('broadcastImageFileInput').value = '';
        document.getElementById('broadcastImagePreview').style.display = 'none';
        document.getElementById('broadcastBtnTextInput').value = '';
        document.getElementById('broadcastBtnUrlInput').value = '';
        loadBroadcastHistoryAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    loadBroadcastHistoryAndRender();
  }

  function trashRowHtml(t) {
    return `
      <div class="owner-item">
        <div>
          <div class="owner-id">${escapeHtml(t.restaurantName || t.ownerLabel)}</div>
          <div class="owner-username">${escapeHtml(t.ownerLabel)} · ${t.daysLeft} kun qoldi
            ${t.restoreStatus === 'pending' ? ' · 🕓 tiklash so\'ralgan' : ''}
            ${t.restoreStatus === 'rejected' ? ' · ❌ so\'rov rad etilgan' : ''}
          </div>
        </div>
        <div style="display:flex; flex-direction:column; gap:6px; align-items:flex-end;">
          <button class="row-action-btn brand" data-trash-restore="${escapeHtml(t.id)}">Tiklash</button>
          <button class="row-action-btn danger" data-trash-purge="${escapeHtml(t.id)}">Butunlay o'chirish</button>
        </div>
      </div>
    `;
  }

  async function renderTrashScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">${icon('trash', 'icon-sm')} Savatcha</div>
        <button class="btn ikkinchi" id="trashBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="bosh" style="margin-bottom:10px;">O'chirilgan do'kon egalari shu yerda 3 kun saqlanadi (menyu, xodimlar, sozlamalari bilan birga). 3 kundan keyin avtomatik, butunlay o'chiriladi.</div>
        <div class="kartochka">
          <h2>${icon('users', 'icon-xs')} Savatchadagilar</h2>
          <div class="owner-list" id="trashList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="kartochka">
          <h2>${icon('clipboard', 'icon-xs')} Loglar</h2>
          <div id="trashLogList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);
    document.getElementById('trashBackBtn').addEventListener('click', () => onBack());
    await loadTrashListAndRender(onBack);
    await loadTrashLogAndRender();
  }

  async function loadTrashListAndRender(onBack) {
    const listEl = document.getElementById('trashList');
    if (!listEl) return;
    const res = await apiPost('/api/trash-list');
    if (!res.ok) { listEl.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`; return; }
    if (!res.trash.length) { listEl.innerHTML = `<div class="bosh">Savatcha bo'sh.</div>`; return; }
    listEl.innerHTML = res.trash.map(trashRowHtml).join('');

    listEl.querySelectorAll('[data-trash-restore]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm("Bu do'kon egasini tiklaysizmi? Barcha ma'lumotlari qaytariladi.")) return;
        btn.disabled = true;
        const r = await apiPost('/api/trash-restore', { trashId: btn.getAttribute('data-trash-restore') });
        if (!r.ok) { alert(r.reason || 'Xatolik yuz berdi.'); btn.disabled = false; return; }
        await loadTrashListAndRender(onBack);
        await loadTrashLogAndRender();
      });
    });
    listEl.querySelectorAll('[data-trash-purge]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm("DIQQAT: bu do'kon egasi BUTUNLAY, qaytarib bo'lmaydigan tarzda o'chiriladi. Davom etasizmi?")) return;
        btn.disabled = true;
        const r = await apiPost('/api/trash-purge-now', { trashId: btn.getAttribute('data-trash-purge') });
        if (!r.ok) { alert(r.reason || 'Xatolik yuz berdi.'); btn.disabled = false; return; }
        await loadTrashListAndRender(onBack);
        await loadTrashLogAndRender();
      });
    });
  }

  async function loadTrashLogAndRender() {
    const listEl = document.getElementById('trashLogList');
    if (!listEl) return;
    const res = await apiPost('/api/trash-log');
    if (!res.ok) { listEl.innerHTML = `<div class="bosh">Yuklab bo'lmadi.</div>`; return; }
    if (!res.log.length) { listEl.innerHTML = `<div class="bosh">Hali loglar yo'q.</div>`; return; }
    const actionLabels = {
      trashed: '🗑 Savatchaga ko\'chirildi',
      restore_requested: '🔄 Tiklash so\'ralgan',
      restored: '✅ Tiklandi',
      restore_rejected: '❌ Tiklash rad etildi',
      purged: '⛔ Butunlay o\'chirildi'
    };
    listEl.innerHTML = res.log.map(l => `
      <div class="owner-item">
        <div>
          <div class="owner-id">${escapeHtml(actionLabels[l.action] || l.action)}</div>
          <div class="owner-username">${escapeHtml(l.ownerLabel || l.ownerId || '—')} · ${new Date(l.at).toLocaleString('uz-UZ')}</div>
        </div>
      </div>
    `).join('');
  }

  const BACKUP_SECTION_LABELS = {
    owners: "Do'kon egalari", admins: 'Adminlar', invites: 'Taklif havolalari',
    requests: "So'rovlar", profiles: 'Profillar', tariffs: 'Tariflar',
    payments: "To'lovlar", archived_orders: 'Arxivlangan buyurtmalar',
    subscription_plans: 'Obuna rejalari', settings: 'Sozlamalar',
    broadcasts: "E'lonlar tarixi", trash: 'Savatcha', trash_log: 'Savatcha loglari',
    awaiting: 'Kutilayotgan amallar'
  };

  function backupCountsHtml(counts) {
    if (!counts) return '';
    return `
      <div class="owner-list" style="margin-top:8px;">
        ${Object.keys(counts).map(k => `
          <div class="owner-item" style="padding:8px 10px;">
            <div class="owner-id" style="font-size:14px;">${escapeHtml(BACKUP_SECTION_LABELS[k] || k)}</div>
            <div class="owner-username">${counts[k]} ta</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  async function renderBackupScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">${icon('download', 'icon-sm')} Zaxira (Backup)</div>
        <button class="btn ikkinchi" id="backupBackBtn" style="margin-bottom:12px;">← Orqaga</button>

        <div class="kartochka">
          <h2>${icon('download', 'icon-xs')} Zaxira nusxa yuklab olish</h2>
          <div class="bosh" style="margin-bottom:10px;">Butun baza (barcha oshxona egalari, to'lovlar, sozlamalar va h.k.) bitta JSON faylga jamlanib, telefoningizga yuklab olinadi. Bu fayl kelajakda bazani tiklash uchun ishlatiladi.</div>
          <button class="btn" id="backupExportBtn">${icon('download', 'icon-xs')} Yuklab olish</button>
          <div class="xabar" id="backupExportMsg"></div>
        </div>

        <div class="kartochka">
          <h2>${icon('upload', 'icon-xs')} Bazani zaxiradan tiklash</h2>
          <div class="bosh" style="margin-bottom:10px; color: var(--danger, #e53e3e);">⚠️ DIQQAT: bu amal joriy bazadagi ma'lumotlarni tanlangan zaxiradagi ma'lumotlar bilan ALMASHTIRADI. Tiklashdan oldin joriy holat avtomatik saqlab qo'yiladi, lekin baribir ehtiyot bo'ling.</div>
          <input type="file" id="backupFileInput" accept="application/json,.json" style="margin-bottom:10px;">
          <div id="backupPreviewArea"></div>
          <div class="xabar" id="backupImportMsg"></div>
        </div>
      </div>
    `);
    document.getElementById('backupBackBtn').addEventListener('click', () => onBack());

    document.getElementById('backupExportBtn').addEventListener('click', async () => {
      const btn = document.getElementById('backupExportBtn');
      const msgEl = document.getElementById('backupExportMsg');
      btn.disabled = true;
      setMsg(msgEl, '');
      const res = await apiPost('/api/backup-export');
      btn.disabled = false;
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Zaxira tayyorlanmadi. Qayta urinib ko\'ring.', 'err');
        return;
      }
      downloadFile(res.filename, res.mime, res.content, false);
      setMsg(msgEl, `✅ Zaxira yuklab olindi (${Object.values(res.counts || {}).reduce((a, b) => a + b, 0)} ta yozuv).`, 'ok');
    });

    let selectedBackupContent = null;
    let selectedConfirmToken = null;
    document.getElementById('backupFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const previewArea = document.getElementById('backupPreviewArea');
      const msgEl = document.getElementById('backupImportMsg');
      setMsg(msgEl, '');
      previewArea.innerHTML = '';
      selectedBackupContent = null;
      selectedConfirmToken = null;
      if (!file) return;

      previewArea.innerHTML = `<div class="bosh">Fayl tekshirilmoqda...</div>`;
      const content = await file.text();
      const res = await apiPost('/api/backup-import-preview', { content });
      if (!res.ok) {
        previewArea.innerHTML = '';
        setMsg(msgEl, res.reason || 'Fayl tekshirib bo\'lmadi.', 'err');
        return;
      }

      selectedBackupContent = content;
      selectedConfirmToken = res.confirmToken;
      const exportedAtLabel = res.exportedAt ? new Date(res.exportedAt).toLocaleString('uz-UZ') : 'noma\'lum';

      previewArea.innerHTML = `
        <div class="kartochka" style="background: var(--bg-secondary, #f5f5f5); margin-top:4px;">
          <div class="owner-username">📅 Zaxira sanasi: ${escapeHtml(exportedAtLabel)}</div>
          ${backupCountsHtml(res.counts)}
        </div>
        <label class="field-label" style="margin-top:10px;">Tasdiqlash uchun "TASDIQLAYMAN" so'zini kiriting</label>
        <input type="text" id="backupConfirmTextInput" placeholder="TASDIQLAYMAN">
        <button class="btn xavfli" id="backupRestoreBtn" style="margin-top:10px;">${icon('upload', 'icon-xs')} Bazani tiklash</button>
      `;

      document.getElementById('backupRestoreBtn').addEventListener('click', async () => {
        const confirmText = document.getElementById('backupConfirmTextInput').value.trim();
        if (confirmText.toUpperCase() !== 'TASDIQLAYMAN') {
          setMsg(msgEl, 'Iltimos, "TASDIQLAYMAN" so\'zini aniq kiriting.', 'err');
          return;
        }
        if (!confirm('SO\'NGGI OGOHLANTIRISH: joriy baza tanlangan zaxira bilan almashtiriladi. Davom etasizmi?')) return;

        const btn = document.getElementById('backupRestoreBtn');
        btn.disabled = true;
        setMsg(msgEl, 'Tiklanmoqda...');
        const r = await apiPost('/api/backup-import-confirm', {
          confirmToken: selectedConfirmToken,
          confirmText,
          content: selectedBackupContent
        });
        btn.disabled = false;
        if (!r.ok) {
          setMsg(msgEl, r.reason || 'Tiklashda xatolik yuz berdi.', 'err');
          return;
        }
        previewArea.innerHTML = '';
        document.getElementById('backupFileInput').value = '';
        setMsg(msgEl, `✅ Baza tiklandi (${(r.applied || []).length} ta bo'lim almashtirildi). Sahifani qayta oching.`, 'ok');
      });
    });
  }

  async function renderTariffsScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Obuna tariflari</div>
        <button class="btn ikkinchi" id="tariffsBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <h2>${icon('plus', 'icon-xs')} Yangi tarif qo'shish</h2>
          <label class="field-label">Tarif nomi</label>
          <input type="text" id="tariffNameInput" placeholder="Masalan: Standart">
          <label class="field-label">Narx (so'm/oy)</label>
          <input type="text" id="tariffPriceInput" placeholder="Masalan: 150000" inputmode="numeric">
          <label class="field-label">Filiallar soni (ixtiyoriy)</label>
          <input type="text" id="tariffMaxBranchesInput" placeholder="Bo'sh = cheklanmagan" inputmode="numeric">
          <button class="btn" id="tariffAddBtn" style="margin-top:10px;">Qo'shish</button>
          <div class="xabar" id="tariffAddMsg"></div>
        </div>
        <div class="kartochka">
          <h2>${icon('star', 'icon-xs')} Mavjud tariflar</h2>
          <div id="tariffList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="kartochka">
          <h2>${icon('clipboard', 'icon-xs')} Tizim funksiyalari</h2>
          <div class="owner-username" style="margin-bottom:8px;">Har bir tarifga qaysi funksiyalar kirishini belgilash keyingi bosqichda shu ro'yxat asosida qo'shiladi.</div>
          <div id="featureCatalogList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);
    document.getElementById('tariffsBackBtn').addEventListener('click', () => onBack());
    document.getElementById('tariffAddBtn').addEventListener('click', async () => {
      const input = document.getElementById('tariffNameInput');
      const priceInput = document.getElementById('tariffPriceInput');
      const maxBranchesInput = document.getElementById('tariffMaxBranchesInput');
      const msgEl = document.getElementById('tariffAddMsg');
      const name = input.value.trim();
      const priceStr = priceInput.value.trim();
      const maxBranchesStr = maxBranchesInput.value.trim();
      if (!name) {
        setMsg(msgEl, 'Iltimos, tarif nomini kiriting.', 'err');
        return;
      }
      if (priceStr && (!/^\d+$/.test(priceStr))) {
        setMsg(msgEl, 'Narx musbat butun son bo\'lishi kerak, yoki bo\'sh qoldiring.', 'err');
        return;
      }
      if (maxBranchesStr && (!/^\d+$/.test(maxBranchesStr) || parseInt(maxBranchesStr, 10) <= 0)) {
        setMsg(msgEl, 'Filiallar soni musbat butun son bo\'lishi kerak, yoki bo\'sh qoldiring (cheklanmagan).', 'err');
        return;
      }
      msgEl.textContent = '';
      const res = await apiPost('/api/tariff-add', { name, price: priceStr || 0, maxBranches: maxBranchesStr || null });
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        return;
      }
      input.value = '';
      priceInput.value = '';
      maxBranchesInput.value = '';
      loadTariffList();
    });
    await loadTariffList();
    await loadFeatureCatalog();
  }

  let featureCatalogCache = null;
  async function loadFeatureCatalog() {
    const el = document.getElementById('featureCatalogList');
    if (!el) return;
    const res = await apiPost('/api/feature-list');
    if (!res.ok) {
      el.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    featureCatalogCache = res.groups;
    el.innerHTML = res.groups.map(g => `
      <div style="margin-bottom:10px;">
        <div class="field-label" style="margin-bottom:4px;">${escapeHtml(g.name)}</div>
        <div>${g.features.map(f => `<span class="badge neutral" style="margin:2px 4px 2px 0;">${escapeHtml(f.name)}</span>`).join('')}</div>
      </div>
    `).join('');
  }

  async function loadTariffList() {
    const el = document.getElementById('tariffList');
    if (!el) return;
    const res = await apiPost('/api/tariff-list');
    if (!res.ok) {
      el.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    if (!res.tariffs.length) {
      el.innerHTML = `<div class="bosh">Hozircha tarif qo'shilmagan.</div>`;
      return;
    }
    el.innerHTML = res.tariffs.map(tariffItemHtml).join('');
    el.querySelectorAll('[data-tariff-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-tariff-edit');
        const current = res.tariffs.find(t => t.id === id);
        if (current) showTariffEditModal(current);
      });
    });
    el.querySelectorAll('[data-tariff-features]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-tariff-features');
        const current = res.tariffs.find(t => t.id === id);
        if (current) await showTariffFeaturesModal(current);
      });
    });
    el.querySelectorAll('[data-tariff-remove]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-tariff-remove');
        const current = res.tariffs.find(t => t.id === id);
        if (!confirm(`"${current ? current.name : ''}" tarifini o'chirasizmi?`)) return;
        const r = await apiPost('/api/tariff-remove', { id });
        if (!r.ok) {

          if (r.blockedCount) {
            const forceConfirm = confirm(`${r.reason}\n\nBaribir o'chirilsinmi? (${r.blockedCount} ta do'kon egasi tarifsiz qoladi)`);
            if (!forceConfirm) return;
            const r2 = await apiPost('/api/tariff-remove', { id, force: true });
            if (!r2.ok) { alert(r2.reason || 'Xatolik yuz berdi.'); return; }
            loadTariffList();
            return;
          }
          alert(r.reason || 'Xatolik yuz berdi.');
          return;
        }
        loadTariffList();
      });
    });
  }

  function showTariffEditModal(tariff) {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:340px;">
        <h3>Tarifni tahrirlash</h3>
        <label class="field-label">Tarif nomi</label>
        <input type="text" id="tariffEditNameInput" value="${escapeHtml(tariff.name)}">
        <label class="field-label">Narx (so'm/oy)</label>
        <input type="text" id="tariffEditPriceInput" value="${tariff.price || 0}" inputmode="numeric">
        <label class="field-label">Muddat tugashi eslatmasi (necha kun oldin)</label>
        <input type="text" id="tariffEditReminderInput" value="${tariff.reminderDays || 1}" inputmode="numeric">
        <label class="field-label">Filiallar soni (ixtiyoriy)</label>
        <input type="text" id="tariffEditMaxBranchesInput" value="${tariff.maxBranches || ''}" placeholder="Bo'sh = cheklanmagan" inputmode="numeric">
        <div class="xabar" id="tariffEditMsg"></div>
        <button type="button" class="btn ikkinchi" id="tariffEditPermsBtn" style="margin-top:4px;">${icon('check-circle', 'icon-xs')}<span>Ruxsatlar (funksiyalar)</span></button>
        <div class="btn-row">
          <button class="btn ikkinchi" id="tariffEditCancelBtn">Bekor qilish</button>
          <button class="btn" id="tariffEditSaveBtn">Saqlash</button>
        </div>
      </div>
    `);
    document.getElementById('tariffEditCancelBtn').onclick = () => overlay.remove();
    document.getElementById('tariffEditPermsBtn').onclick = async () => {
      overlay.remove();
      await showTariffFeaturesModal(tariff);
    };
    document.getElementById('tariffEditSaveBtn').onclick = async () => {
      const nameVal = document.getElementById('tariffEditNameInput').value.trim();
      const priceVal = document.getElementById('tariffEditPriceInput').value.trim();
      const reminderVal = document.getElementById('tariffEditReminderInput').value.trim();
      const maxBranchesVal = document.getElementById('tariffEditMaxBranchesInput').value.trim();
      const msgEl = document.getElementById('tariffEditMsg');
      if (!nameVal) {
        setMsg(msgEl, 'Iltimos, tarif nomini kiriting.', 'err');
        return;
      }
      if (priceVal && !/^\d+$/.test(priceVal)) {
        setMsg(msgEl, 'Narx musbat butun son bo\'lishi kerak.', 'err');
        return;
      }
      if (reminderVal && (!/^\d+$/.test(reminderVal) || parseInt(reminderVal, 10) <= 0)) {
        setMsg(msgEl, 'Eslatma kunlari musbat butun son bo\'lishi kerak.', 'err');
        return;
      }
      if (maxBranchesVal && (!/^\d+$/.test(maxBranchesVal) || parseInt(maxBranchesVal, 10) <= 0)) {
        setMsg(msgEl, 'Filiallar soni musbat butun son bo\'lishi kerak, yoki bo\'sh qoldiring (cheklanmagan).', 'err');
        return;
      }
      const res = await apiPost('/api/tariff-rename', {
        id: tariff.id, name: nameVal, price: priceVal || 0, reminderDays: reminderVal || 1,
        maxBranches: maxBranchesVal || null
      });
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        return;
      }
      overlay.remove();
      loadTariffList();
    };
  }

  async function showTariffFeaturesModal(tariff) {
    let groups = featureCatalogCache;
    if (!groups) {
      const res = await apiPost('/api/feature-list');
      if (!res.ok) { alert(res.reason || 'Xatolik yuz berdi.'); return; }
      groups = res.groups;
      featureCatalogCache = groups;
    }
    const current = tariff.features || {};
    const overlay = openOverlay(`
      <div class="modal" style="max-width:420px; max-height:80vh; overflow-y:auto;">
        <h3>"${escapeHtml(tariff.name)}" — funksiyalar</h3>
        <div class="owner-username" style="margin-bottom:10px;">Ushbu tarifga qaysi funksiyalar kirishini belgilang.</div>
        ${groups.map(g => `
          <div style="margin-bottom:12px;">
            <div class="field-label" style="margin-bottom:4px;">${escapeHtml(g.name)}</div>
            ${g.features.map(f => `
              <label style="display:flex; align-items:center; gap:8px; padding:6px 0; cursor:pointer;">
                <input type="checkbox" data-feature-id="${escapeHtml(f.id)}" ${current[f.id] ? 'checked' : ''} style="width:18px; height:18px; flex-shrink:0;">
                <span>${escapeHtml(f.name)}</span>
              </label>
            `).join('')}
          </div>
        `).join('')}
        <div class="xabar" id="tariffFeaturesMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="tariffFeaturesCancelBtn">Bekor qilish</button>
          <button class="btn" id="tariffFeaturesSaveBtn">Saqlash</button>
        </div>
      </div>
    `);
    document.getElementById('tariffFeaturesCancelBtn').onclick = () => overlay.remove();
    document.getElementById('tariffFeaturesSaveBtn').onclick = async () => {
      const msgEl = document.getElementById('tariffFeaturesMsg');
      const features = {};
      overlay.querySelectorAll('[data-feature-id]').forEach(cb => {
        features[cb.getAttribute('data-feature-id')] = cb.checked;
      });
      const res = await apiPost('/api/tariff-set-features', { id: tariff.id, features });
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        return;
      }
      overlay.remove();
      loadTariffList();
    };
  }

  function subscriptionPlanItemHtml(p) {
    return `
      <div class="owner-item" data-plan-id="${escapeHtml(p.id)}">
        <div>
          <div class="owner-id">${escapeHtml(p.label)}</div>
          <div class="owner-username">${cfFormatSum(p.price)} so'm · ${p.days} kun${p.discountNote ? ' · ' + escapeHtml(p.discountNote) : ''}</div>
          <div class="owner-username">${icon('star', 'icon-xs icon-muted')} ${p.tariffLabel ? escapeHtml(p.tariffLabel) : 'Tarif o\'zgarmaydi'}</div>
        </div>
        <div class="btn-row" style="margin-top:0;">
          <button class="btn ikkinchi" data-plan-edit="${escapeHtml(p.id)}" style="width:auto; min-height:36px; padding:6px 12px;">${icon('edit', 'icon-xs')}</button>
          <button class="btn xavfli" data-plan-remove="${escapeHtml(p.id)}" style="width:auto; min-height:36px; padding:6px 12px;">${icon('x', 'icon-xs')}</button>
        </div>
      </div>
    `;
  }

  async function renderSubscriptionPlansScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Obuna rejalari</div>
        <button class="btn ikkinchi" id="subPlansBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="bosh" style="margin-bottom:10px;">Do'kon egalari "💳 Obuna" bo'limida shu rejalardan birini tanlab, ko'rsatilgan narxni to'laydi. Har bir rejaga ixtiyoriy ravishda tarif ham biriktirishingiz mumkin — to'lov tasdiqlansa, egasining tarifi ham shu tarifga o'zgaradi.</div>
        <div class="kartochka">
          <h2>${icon('plus', 'icon-xs')} Yangi reja qo'shish</h2>
          <label class="field-label">Reja nomi</label>
          <input type="text" id="subPlanLabelInput" placeholder="Masalan: 1 oy">
          <label class="field-label">Muddat (kun)</label>
          <input type="text" id="subPlanDaysInput" placeholder="Masalan: 30" inputmode="numeric">
          <label class="field-label">Narx (so'm)</label>
          <input type="text" id="subPlanPriceInput" placeholder="Masalan: 100000" inputmode="numeric">
          <label class="field-label">Chegirma izohi (ixtiyoriy)</label>
          <input type="text" id="subPlanNoteInput" placeholder="Masalan: chegirmali">
          <label class="field-label">Tarif (ixtiyoriy)</label>
          <select id="subPlanTariffInput"><option value="">Tarif o'zgarmaydi</option></select>
          <button class="btn" id="subPlanAddBtn" style="margin-top:10px;">Qo'shish</button>
          <div class="xabar" id="subPlanAddMsg"></div>
        </div>
        <div class="kartochka">
          <h2>${icon('card', 'icon-xs')} Mavjud rejalar</h2>
          <div id="subPlanList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);
    document.getElementById('subPlansBackBtn').addEventListener('click', () => onBack());
    document.getElementById('subPlanAddBtn').addEventListener('click', async () => {
      const labelInput = document.getElementById('subPlanLabelInput');
      const daysInput = document.getElementById('subPlanDaysInput');
      const priceInput = document.getElementById('subPlanPriceInput');
      const noteInput = document.getElementById('subPlanNoteInput');
      const tariffInput = document.getElementById('subPlanTariffInput');
      const msgEl = document.getElementById('subPlanAddMsg');
      const label = labelInput.value.trim();
      const days = daysInput.value.trim();
      const price = priceInput.value.trim();
      if (!label) { msgEl.textContent = 'Iltimos, reja nomini kiriting.'; msgEl.className = 'xabar err'; return; }
      if (!/^\d+$/.test(days) || parseInt(days, 10) <= 0) { msgEl.textContent = 'Muddat musbat butun son (kun) bo\'lishi kerak.'; msgEl.className = 'xabar err'; return; }
      if (!/^\d+$/.test(price)) { msgEl.textContent = 'Narx musbat butun son bo\'lishi kerak.'; msgEl.className = 'xabar err'; return; }
      msgEl.textContent = '';
      const res = await apiPost('/api/subscription-plan-add', {
        label, days, price, discountNote: noteInput.value.trim(), tariffId: tariffInput.value || null
      });
      if (!res.ok) { msgEl.textContent = res.reason || 'Xatolik yuz berdi.'; msgEl.className = 'xabar err'; return; }
      labelInput.value = ''; daysInput.value = ''; priceInput.value = ''; noteInput.value = ''; tariffInput.value = '';
      loadSubscriptionPlanList();
    });
    await loadSubscriptionPlanList();
  }

  async function loadSubscriptionPlanList() {
    const el = document.getElementById('subPlanList');
    const tariffSelect = document.getElementById('subPlanTariffInput');
    if (!el) return;
    const res = await apiPost('/api/subscription-plan-list');
    if (!res.ok) { el.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`; return; }

    if (tariffSelect) {
      tariffSelect.innerHTML = `<option value="">Tarif o'zgarmaydi</option>` +
        res.tariffs.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('');
    }

    if (!res.plans.length) { el.innerHTML = `<div class="bosh">Hozircha reja qo'shilmagan.</div>`; return; }
    el.innerHTML = res.plans.map(subscriptionPlanItemHtml).join('');
    el.querySelectorAll('[data-plan-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-plan-edit');
        const current = res.plans.find(p => p.id === id);
        if (current) showSubscriptionPlanEditModal(current, res.tariffs);
      });
    });
    el.querySelectorAll('[data-plan-remove]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-plan-remove');
        const current = res.plans.find(p => p.id === id);
        if (!confirm(`"${current ? current.label : ''}" rejasini o'chirasizmi?`)) return;
        const r = await apiPost('/api/subscription-plan-remove', { id });
        if (!r.ok) { alert(r.reason || 'Xatolik yuz berdi.'); return; }
        loadSubscriptionPlanList();
      });
    });
  }

  function showSubscriptionPlanEditModal(plan, tariffs) {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:340px;">
        <h3>Rejani tahrirlash</h3>
        <label class="field-label">Reja nomi</label>
        <input type="text" id="subPlanEditLabelInput" value="${escapeHtml(plan.label)}">
        <label class="field-label">Muddat (kun)</label>
        <input type="text" id="subPlanEditDaysInput" value="${plan.days}" inputmode="numeric">
        <label class="field-label">Narx (so'm)</label>
        <input type="text" id="subPlanEditPriceInput" value="${plan.price}" inputmode="numeric">
        <label class="field-label">Chegirma izohi (ixtiyoriy)</label>
        <input type="text" id="subPlanEditNoteInput" value="${plan.discountNote ? escapeHtml(plan.discountNote) : ''}">
        <label class="field-label">Tarif (ixtiyoriy)</label>
        <select id="subPlanEditTariffInput">
          <option value="">Tarif o'zgarmaydi</option>
          ${tariffs.map(t => `<option value="${escapeHtml(t.id)}" ${t.id === plan.tariffId ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
        </select>
        <div class="xabar" id="subPlanEditMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="subPlanEditCancelBtn">Bekor qilish</button>
          <button class="btn" id="subPlanEditSaveBtn">Saqlash</button>
        </div>
      </div>
    `);
    document.getElementById('subPlanEditCancelBtn').onclick = () => overlay.remove();
    document.getElementById('subPlanEditSaveBtn').onclick = async () => {
      const msgEl = document.getElementById('subPlanEditMsg');
      const label = document.getElementById('subPlanEditLabelInput').value.trim();
      const days = document.getElementById('subPlanEditDaysInput').value.trim();
      const price = document.getElementById('subPlanEditPriceInput').value.trim();
      const note = document.getElementById('subPlanEditNoteInput').value.trim();
      const tariffId = document.getElementById('subPlanEditTariffInput').value || null;
      if (!label) { msgEl.textContent = 'Iltimos, reja nomini kiriting.'; msgEl.className = 'xabar err'; return; }
      if (!/^\d+$/.test(days) || parseInt(days, 10) <= 0) { msgEl.textContent = 'Muddat musbat butun son (kun) bo\'lishi kerak.'; msgEl.className = 'xabar err'; return; }
      if (!/^\d+$/.test(price)) { msgEl.textContent = 'Narx musbat butun son bo\'lishi kerak.'; msgEl.className = 'xabar err'; return; }
      const res = await apiPost('/api/subscription-plan-update', {
        id: plan.id, label, days, price, discountNote: note, tariffId
      });
      if (!res.ok) { msgEl.textContent = res.reason || 'Xatolik yuz berdi.'; msgEl.className = 'xabar err'; return; }
      overlay.remove();
      loadSubscriptionPlanList();
    };
  }

  function accSectionHtml(section) {
    return `
      <div class="acc-item" data-acc-key="${section.key}">
        <button type="button" class="acc-header" data-acc-toggle="${section.key}">
          <span class="acc-header-icon">${icon(section.icon)}</span>
          <span class="acc-header-text">
            <span class="acc-header-title">${escapeHtml(section.title)}</span>
            ${section.hint ? `<span class="acc-header-hint">${escapeHtml(section.hint)}</span>` : ''}
          </span>
          <span class="acc-chevron">${icon('chevron-down')}</span>
        </button>
        <div class="acc-body">${section.body}</div>
      </div>
    `;
  }

  function wireAccSections() {
    document.querySelectorAll('[data-acc-toggle]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = btn.closest('.acc-item');
        if (item) item.classList.toggle('open');
      });
    });
  }

  function renderProfileForm(existing) {
    if (!existing) { renderProfileOnboarding(); return; }
    const p = existing;
    let pendingBrandColor = isValidHexColor(p.brandColor) ? p.brandColor : DEFAULT_BRAND_COLOR;
    let pendingLogo = p.logoUrl || '';
    let pendingBannerImg = '';
    let pendingFridayBannerImg = '';
    setAppHeader(existing.logoUrl, existing.name, 'Egasi');
    const accSections = [
      {
        key: 'workHours', icon: 'clock', title: 'Ish vaqti',
        hint: p.workHours ? `Hozirgi: ${p.workHours}` : 'Ochilish va yopilish vaqti',
        body: `
          <div class="kartochka">
            <div class="bosh">Oshxonangiz qaysi soatlarda ishlashini kiriting. Mijozlar shu vaqtdan tashqarida buyurtma bera olmaydi.</div>
            <label class="field-label">Ish vaqti</label>
            <input type="text" id="pWorkHours" placeholder="09:00 - 23:00" value="${escapeHtml(p.workHours || '')}">
            <button class="btn" id="saveWorkHoursBtn" style="margin-top:8px;">Saqlash</button>
            <div class="xabar" id="workHoursMsg"></div>
          </div>
        `
      },
      {
        key: 'categories', icon: 'restaurant', title: "Menyu bo'limlari",
        hint: 'Kategoriyalar tartibi',
        body: `
          <div class="kartochka">
            <div class="bosh">Menyuga taom qo'shish va mavjud taomlarni boshqarish endi <b>"Ombor"</b> bo'limiga ko'chirildi (chunki taomni sklad mahsulotiga bog'lash shu yerda qulayroq).</div>
          </div>
          <div class="kartochka">
            <h2>Bo'limlar (kategoriyalar)</h2>
            <div class="bosh">Taomlarni bo'limlarga ajratish uchun ro'yxat. Shu yerdagi tartib mijozlar va kassir menyusida ko'rinadigan tartibni belgilaydi.</div>
            <input type="text" id="categoryNameInput" placeholder="Bo'lim nomi (masalan: Issiq taomlar)" style="margin-top:10px;">
            <button class="btn" id="addCategoryBtn" style="margin-top:8px;">Bo'lim qo'shish</button>
            <div class="xabar" id="categoryMsg"></div>
            <div class="owner-list" id="categoryList" style="margin-top:12px;"><div class="bosh">Yuklanmoqda...</div></div>
          </div>
        `
      },
      {
        key: 'promos', icon: 'star', title: 'Aksiyalar va chegirmalar',
        hint: "Yangi aksiya qo'shish, ro'yxat",
        body: `
          <div class="kartochka">
            <h2>Aksiya/chegirma qo'shish</h2>
            <input type="text" id="promoTitleInput" placeholder="Aksiya nomi (masalan: Hafta oxiri aksiyasi)">
            <textarea id="promoDescInput" placeholder="Tavsif (ixtiyoriy)"></textarea>
            <input type="text" id="promoPercentInput" placeholder="Chegirma foizi (masalan: 10)" inputmode="numeric">
            <input type="text" id="promoMinInput" placeholder="Minimal buyurtma summasi (ixtiyoriy)" inputmode="numeric">
            <button class="btn" id="addPromoBtn">Aksiya qo'shish</button>
            <div class="xabar" id="promoMsg"></div>
          </div>
          <div class="kartochka">
            <h2>Aksiyalar ro'yxati</h2>
            <div class="owner-list" id="promoList"><div class="bosh">Yuklanmoqda...</div></div>
          </div>
        `
      },
      {
        key: 'banners', icon: 'image', title: 'Reklama bannerlari',
        hint: "Mijozlar ekraniga rasmli e'lon",
        body: `
          <div class="kartochka">
            <h2>Yangi banner qo'shish</h2>
            <div class="bosh">Banner mijozlar ilovasining menyu ekrani tepasida ko'rinadi. Ixtiyoriy ravishda havola qo'shsangiz, banner bosilganda o'sha sahifa ochiladi.</div>
            ${logoPickerHtml('bannerImg', '')}
            <input type="text" id="bannerTitleInput" placeholder="Sarlavha (ixtiyoriy)" style="margin-top:10px;">
            <input type="text" id="bannerLinkInput" placeholder="Havola (ixtiyoriy, https://...)">
            <label class="field-label">Boshlanish sanasi (ixtiyoriy)</label>
            <input type="date" id="bannerStartInput">
            <label class="field-label">Tugash sanasi (ixtiyoriy)</label>
            <input type="date" id="bannerEndInput">
            <label class="field-label">Faqat haftaning shu kunida ko'rinsin (ixtiyoriy)</label>
            <select id="bannerWeeklyDayInput">
              <option value="">Har kuni</option>
              <option value="1">Har dushanba</option>
              <option value="2">Har seshanba</option>
              <option value="3">Har chorshanba</option>
              <option value="4">Har payshanba</option>
              <option value="5">Har juma</option>
              <option value="6">Har shanba</option>
              <option value="0">Har yakshanba</option>
            </select>
            <button class="btn" id="addBannerBtn" style="margin-top:8px;">Banner qo'shish</button>
            <div class="xabar" id="bannerMsg"></div>
          </div>
          <div class="kartochka">
            <h2>Bannerlar ro'yxati</h2>
            <div class="owner-list" id="bannerList"><div class="bosh">Yuklanmoqda...</div></div>
          </div>
        `
      },
      {
        key: 'fridayBanner', icon: 'calendar', title: 'Juma banneri',
        hint: "Faqat har juma kuni chiqadigan alohida banner",
        body: `
          <div class="kartochka">
            <h2>Juma banneri</h2>
            <div class="bosh">Bu banner yuqoridagi "Reklama bannerlari" bo'limiga umuman aralashmaydi — mustaqil ishlaydi. Bu yerga qo'ygan rasm mijozlar ekraniga <b>faqat har juma kuni</b> avtomatik chiqadi, boshqa kunlari o'zi yashirinadi.</div>
            ${logoPickerHtml('fridayBannerImg', '')}
            <input type="text" id="fridayBannerTitleInput" placeholder="Sarlavha (ixtiyoriy)" style="margin-top:10px;">
            <input type="text" id="fridayBannerLinkInput" placeholder="Havola (ixtiyoriy, https://...)">
            <button class="btn" id="saveFridayBannerBtn" style="margin-top:8px;">Juma bannerini saqlash</button>
            <div class="xabar" id="fridayBannerMsg"></div>
          </div>
          <div class="kartochka">
            <h2>Joriy holat</h2>
            <div class="owner-list" id="fridayBannerStatus"><div class="bosh">Yuklanmoqda...</div></div>
          </div>
        `
      },
      {
        key: 'bonus', icon: 'trophy', title: 'Bonus tizimi',
        hint: "Mijozlarni rag'batlantirish",
        body: `
          <div class="kartochka">
            <div class="bosh">Qaytgan mijozlarga har bir buyurtmadan avtomatik bonus ball to'planadi (1 ball = 1 so'm, keyingi buyurtmada ishlatiladi).</div>
            <label class="check-label" style="margin-top:10px; font-size:var(--fs-body);">
              <input type="checkbox" id="bonusEnabledInput">
              Bonus tizimini yoqish
            </label>
            <input type="text" id="bonusPercentInput" placeholder="Bonus foizi (masalan: 5)" inputmode="numeric" style="margin-top:8px;">
            <button class="btn" id="saveBonusBtn">Saqlash</button>
            <div class="xabar" id="bonusMsg"></div>
          </div>
        `
      },
      {
        key: 'delivery', icon: 'scooter', title: 'Dostavka guruhi',
        hint: 'Kuryerlar guruhini biriktirish',
        body: `
          <div class="kartochka">
            <h2>Dostavka admin guruhi</h2>
            <div class="bosh">Mijoz istalgan turda (Stolga, Olib ketish yoki Dostavka) buyurtma bersa, "Qabul qilish" va "Tayyor" tugmali xabar shu guruhga boradi. Tugma bosilganda mijozga avtomatik xabar ketadi.</div>
            <div id="deliveryGroupStatus" class="bosh" style="margin-top:10px;">Tekshirilmoqda...</div>
            <div class="customer-link-hint">
              Ulash uchun: 1) Botni dostavka xodimlaringiz bo'lgan guruhga qo'shing (admin huquqi bilan). 2) O'zingiz (oshxona egasi) o'sha guruhda <b>/biriktir</b> buyrug'ini yuboring.<br>
              Bekor qilish uchun guruhda <b>/bekor_biriktir</b> yozing yoki pastdagi tugmani bosing.
            </div>
            <button class="btn ikkinchi xavfli hidden" id="removeDeliveryGroupBtn" style="margin-top:10px;">Guruhni bog'lanishdan chiqarish</button>
            <div class="xabar" id="deliveryGroupMsg"></div>
          </div>
        `
      },
      {
        key: 'kitchen', icon: 'chef-hat', title: 'Oshpazlar guruhi',
        hint: 'Oshxona buyurtma xabarlari',
        body: `
          <div class="kartochka">
            <h2>Oshpazlar guruhi</h2>
            <div class="bosh">Har bir yangi buyurtma haqida "Qabul qilish" va "Tayyor" tugmali xabar shu guruhga ham boradi — oshpazlar shaxsiy chatni ochmagan yoki bloklagan bo'lsa ham, buyurtma guruhda ko'rinadi. Dostavka admin guruhidan mustaqil — ikkalasini bir vaqtda biriktirish mumkin.</div>
            <div id="kitchenGroupStatus" class="bosh" style="margin-top:10px;">Tekshirilmoqda...</div>
            <div class="customer-link-hint">
              Ulash uchun: 1) Botni oshpazlaringiz bo'lgan guruhga qo'shing (admin huquqi bilan). 2) O'zingiz (oshxona egasi) o'sha guruhda <b>/oshpaz_biriktir</b> buyrug'ini yuboring.<br>
              Bekor qilish uchun guruhda <b>/oshpaz_bekor_biriktir</b> yozing yoki pastdagi tugmani bosing.
            </div>
            <button class="btn ikkinchi xavfli hidden" id="removeKitchenGroupBtn" style="margin-top:10px;">Guruhni bog'lanishdan chiqarish</button>
            <div class="xabar" id="kitchenGroupMsg"></div>
          </div>
        `
      },
      (usingOwnerSession || ownerHasTelegramLogin) ? {
        key: 'account', icon: 'lock', title: 'Hisob va xavfsizlik',
        hint: 'Parol, chiqish',
        body: `
          <div class="kartochka">
            <div class="bosh">${usingOwnerSession ? 'Siz login/parol orqali kirgansiz.' : 'Bu qurilmada parol eslab qolingan.'}</div>
            <button class="btn ikkinchi xavfli" id="ownerLogoutBtn" style="margin-top:10px;">Chiqish</button>

            <h2 style="margin-top:18px;">Xavfsizlik</h2>
            <button class="btn ikkinchi" id="togglePwChangeBtn">Parolni almashtirish</button>
            <div id="pwChangeForm" class="hidden" style="margin-top:10px;">
              <label class="field-label">Joriy parol</label>
              <input type="password" id="pwCurrentInput" autocomplete="current-password" placeholder="Joriy parol">
              <label class="field-label">Yangi parol</label>
              <input type="password" id="pwNewInput" autocomplete="new-password" placeholder="Kamida 6 belgi">
              <label class="field-label">Yangi parolni takrorlang</label>
              <input type="password" id="pwNewRepeatInput" autocomplete="new-password" placeholder="Yangi parolni qayta kiriting">
              <div class="btn-row">
                <button class="btn ikkinchi" id="pwChangeCancelBtn">Bekor qilish</button>
                <button class="btn" id="pwChangeSaveBtn">Saqlash</button>
              </div>
              <div class="xabar" id="pwChangeMsg"></div>
            </div>

            ${tg ? `
            <button class="btn ikkinchi xavfli" id="togglePwRemoveBtn" style="margin-top:14px;">Parolni o'chirish</button>
            <div id="pwRemoveForm" class="hidden" style="margin-top:10px;">
              <div class="bosh">Parol o'chirilsa, bundan buyon faqat Telegram orqali kirish imkoni qoladi. Tasdiqlash uchun joriy parolingizni kiriting.</div>
              <label class="field-label">Joriy parol</label>
              <input type="password" id="pwRemoveCurrentInput" autocomplete="current-password" placeholder="Joriy parol">
              <div class="btn-row">
                <button class="btn ikkinchi" id="pwRemoveCancelBtn">Bekor qilish</button>
                <button class="btn xavfli" id="pwRemoveConfirmBtn">Parolni o'chirish</button>
              </div>
              <div class="xabar" id="pwRemoveMsg"></div>
            </div>
            ` : ''}
          </div>
        `
      } : null
    ].filter(Boolean);

    ekran(`
      <div class="panel">
        <div class="salom">Profilni tahrirlash</div>
        <div class="bosh">Ma'lumotlaringizni yangilang.</div>

        <div class="profile-hero">
          <div class="profile-hero-avatar">${p.logoUrl ? `<img src="${escapeHtml(p.logoUrl)}" alt="">` : icon('restaurant')}</div>
          <div>
            <div class="profile-hero-title">${escapeHtml(p.name || "Oshxona nomi ko'rsatilmagan")}</div>
            <div class="profile-hero-subtitle">${escapeHtml(p.address || 'Manzil kiritilmagan')}</div>
          </div>
        </div>

        <div class="kartochka">
          <h2>${icon('star', 'icon-xs')} Joriy tarif</h2>
          <div id="profileTariffInfo" class="owner-username">Yuklanmoqda...</div>
        </div>
        <div class="kartochka">
          <label class="field-label">Oshxona nomi *</label>
          <input type="text" id="pName" placeholder="Masalan: Osh Markazi" value="${escapeHtml(p.name || '')}">
          <label class="field-label">Manzil *</label>
          <input type="text" id="pAddress" placeholder="Shahar, ko'cha, uy" value="${escapeHtml(p.address || '')}">
          <label class="field-label">Telefon *</label>
          <input type="text" id="pPhone" placeholder="+998901234567" value="${escapeHtml(p.phone || '')}">
          ${logoPickerHtml('pLogo', pendingLogo)}
          <label class="field-label">Brend rangi (mijozlar menyusi va ilova shu rangda ko'rinadi)</label>
          ${brandSwatchesHtml(pendingBrandColor, p.name)}
          <div class="btn-row" style="margin-top:14px;">
            <button class="btn ikkinchi" id="cancelProfileBtn">← Bekor qilish</button>
            <button class="btn" id="saveProfileBtn">Saqlash</button>
          </div>
          <div class="xabar" id="profileMsg"></div>
        </div>

        <div class="section-label">${icon('settings', 'icon-xs')} Qo'shimcha sozlamalar</div>
        <div class="acc-list">
          ${accSections.map(s => accSectionHtml(s)).join('')}
        </div>
      </div>
    `);

    wireAccSections();

    if (usingOwnerSession) {
      const logoutBtn = document.getElementById('ownerLogoutBtn');
      if (logoutBtn) logoutBtn.addEventListener('click', ownerLogout);
    } else if (ownerHasTelegramLogin) {
      const logoutBtn = document.getElementById('ownerLogoutBtn');
      if (logoutBtn) logoutBtn.addEventListener('click', ownerTelegramGateLogout);
    }

    if (usingOwnerSession || ownerHasTelegramLogin) {
      attachOwnerPasswordSecurityHandlers();
    }

    attachBrandSwatchHandlers((hex) => {
      pendingBrandColor = hex;
      applyBrandColor(hex);
    });
    attachLogoPickerHandlers('pLogo', (val) => { pendingLogo = val; });
    attachLogoPickerHandlers('bannerImg', (val) => { pendingBannerImg = val; });
    attachLogoPickerHandlers('fridayBannerImg', (val) => { pendingFridayBannerImg = val; });

    document.getElementById('cancelProfileBtn').addEventListener('click', () => {
      applyBrandColor(p.brandColor);
      renderOwnerHomeScreen(p);
    });

    document.getElementById('saveProfileBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('profileMsg');
      const body = {
        name: document.getElementById('pName').value.trim(),
        address: document.getElementById('pAddress').value.trim(),
        phone: document.getElementById('pPhone').value.trim(),
        workHours: p.workHours || '',
        logoUrl: pendingLogo,
        brandColor: pendingBrandColor
      };
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/save-profile', body);
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        applyBrandColor(p.brandColor);
        return;
      }
      renderOwnerHomeScreen(res.profile);
    });

    document.getElementById('saveWorkHoursBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('workHoursMsg');
      const workHours = document.getElementById('pWorkHours').value.trim();
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/save-profile', {
        name: p.name || '',
        address: p.address || '',
        phone: p.phone || '',
        workHours,
        logoUrl: p.logoUrl || '',
        brandColor: p.brandColor || ''
      });
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        return;
      }
      setMsg(msgEl, 'Saqlandi.', 'ok');
      p.workHours = res.profile.workHours || '';
    });

    document.getElementById('addCategoryBtn').addEventListener('click', async () => {
      const name = document.getElementById('categoryNameInput').value.trim();
      const msgEl = document.getElementById('categoryMsg');
      if (!name) {
        setMsg(msgEl, 'Bo\'lim nomini kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/category-add', { name });
      if (res.ok) {
        setMsg(msgEl, 'Qo\'shildi.', 'ok');
        document.getElementById('categoryNameInput').value = '';
        loadCategoriesAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('addPromoBtn').addEventListener('click', async () => {
      const title = document.getElementById('promoTitleInput').value.trim();
      const description = document.getElementById('promoDescInput').value.trim();
      const discountPercent = document.getElementById('promoPercentInput').value.trim();
      const minTotal = document.getElementById('promoMinInput').value.trim();
      const msgEl = document.getElementById('promoMsg');
      if (!title || !discountPercent || !/^\d+$/.test(discountPercent)) {
        setMsg(msgEl, 'Aksiya nomi va chegirma foizini kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/promo-add', { title, description, discountPercent, minTotal });
      if (res.ok) {
        setMsg(msgEl, 'Aksiya qo\'shildi.', 'ok');
        document.getElementById('promoTitleInput').value = '';
        document.getElementById('promoDescInput').value = '';
        document.getElementById('promoPercentInput').value = '';
        document.getElementById('promoMinInput').value = '';
        loadPromoAndRender();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('promoList').addEventListener('click', async (e) => {
      const toggleId = e.target.getAttribute('data-toggle-promo-id');
      const removeId = e.target.getAttribute('data-remove-promo-id');
      if (toggleId) {
        e.target.disabled = true;
        await apiPost('/api/promo-toggle', { id: toggleId });
        loadPromoAndRender();
      } else if (removeId) {
        e.target.disabled = true;
        await apiPost('/api/promo-remove', { id: removeId });
        loadPromoAndRender();
      }
    });

    document.getElementById('addBannerBtn').addEventListener('click', async () => {
      const title = document.getElementById('bannerTitleInput').value.trim();
      const link = document.getElementById('bannerLinkInput').value.trim();
      const startAt = document.getElementById('bannerStartInput').value;
      const endAt = document.getElementById('bannerEndInput').value;
      const weeklyDayRaw = document.getElementById('bannerWeeklyDayInput').value;
      const weeklyDay = weeklyDayRaw === '' ? null : parseInt(weeklyDayRaw, 10);
      const msgEl = document.getElementById('bannerMsg');
      if (!pendingBannerImg) {
        setMsg(msgEl, 'Banner uchun rasm tanlang.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/banner-add', { imageUrl: pendingBannerImg, title, link, startAt, endAt, weeklyDay });
      if (res.ok) {
        setMsg(msgEl, 'Banner qo\'shildi.', 'ok');
        pendingBannerImg = '';
        document.getElementById('bannerTitleInput').value = '';
        document.getElementById('bannerLinkInput').value = '';
        document.getElementById('bannerStartInput').value = '';
        document.getElementById('bannerEndInput').value = '';
        document.getElementById('bannerWeeklyDayInput').value = '';
        const preview = document.getElementById('bannerImgPreview');
        if (preview) preview.outerHTML = `<div id="bannerImgPreview" class="logo-picker-preview logo-picker-preview-empty">${icon('image', 'icon-md')}</div>`;
        const removeBtn = document.getElementById('bannerImgRemoveBtn');
        if (removeBtn) removeBtn.remove();
        loadBannerAndRender();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('bannerList').addEventListener('click', async (e) => {
      const toggleId = e.target.getAttribute('data-toggle-banner-id');
      const removeId = e.target.getAttribute('data-remove-banner-id');
      if (toggleId) {
        e.target.disabled = true;
        await apiPost('/api/banner-toggle', { id: toggleId });
        loadBannerAndRender();
      } else if (removeId) {
        e.target.disabled = true;
        await apiPost('/api/banner-remove', { id: removeId });
        loadBannerAndRender();
      }
    });

    document.getElementById('saveFridayBannerBtn').addEventListener('click', async () => {
      const title = document.getElementById('fridayBannerTitleInput').value.trim();
      const link = document.getElementById('fridayBannerLinkInput').value.trim();
      const msgEl = document.getElementById('fridayBannerMsg');
      if (!pendingFridayBannerImg) {
        setMsg(msgEl, 'Juma banneri uchun rasm tanlang.', 'err');
        return;
      }
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/friday-banner-save', { imageUrl: pendingFridayBannerImg, title, link });
      if (res.ok) {
        setMsg(msgEl, 'Juma banneri saqlandi.', 'ok');
        pendingFridayBannerImg = '';
        document.getElementById('fridayBannerTitleInput').value = '';
        document.getElementById('fridayBannerLinkInput').value = '';
        const preview = document.getElementById('fridayBannerImgPreview');
        if (preview) preview.outerHTML = `<div id="fridayBannerImgPreview" class="logo-picker-preview logo-picker-preview-empty">${icon('image', 'icon-md')}</div>`;
        const removeBtn = document.getElementById('fridayBannerImgRemoveBtn');
        if (removeBtn) removeBtn.remove();
        loadFridayBannerAndRender();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('fridayBannerStatus').addEventListener('click', async (e) => {
      const toggle = e.target.hasAttribute('data-toggle-friday-banner');
      const remove = e.target.hasAttribute('data-remove-friday-banner');
      if (toggle) {
        e.target.disabled = true;
        await apiPost('/api/friday-banner-toggle');
        loadFridayBannerAndRender();
      } else if (remove) {
        e.target.disabled = true;
        await apiPost('/api/friday-banner-remove');
        loadFridayBannerAndRender();
      }
    });

    document.getElementById('saveBonusBtn').addEventListener('click', async () => {
      const enabled = document.getElementById('bonusEnabledInput').checked;
      const earnPercent = document.getElementById('bonusPercentInput').value.trim();
      const msgEl = document.getElementById('bonusMsg');
      if (enabled && (!earnPercent || !/^\d+$/.test(earnPercent))) {
        setMsg(msgEl, 'Bonus foizini kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/bonus-settings-save', { enabled, earnPercent: earnPercent || 0 });
      if (res.ok) {
        setMsg(msgEl, 'Saqlandi.', 'ok');
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('removeDeliveryGroupBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('deliveryGroupMsg');
      setMsg(msgEl, 'Bekor qilinmoqda...');
      const res = await apiPost('/api/delivery-group-remove');
      if (res.ok) {
        setMsg(msgEl, 'Guruh bog\'lanishdan chiqarildi.', 'ok');
        loadDeliveryGroupStatus();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('removeKitchenGroupBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('kitchenGroupMsg');
      setMsg(msgEl, 'Bekor qilinmoqda...');
      const res = await apiPost('/api/kitchen-group-remove');
      if (res.ok) {
        setMsg(msgEl, 'Guruh bog\'lanishdan chiqarildi.', 'ok');
        loadKitchenGroupStatus();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    loadCategoriesAndRender();
    loadPromoAndRender();
    loadBannerAndRender();
    loadFridayBannerAndRender();
    loadBonusSettingsAndRender();
    loadDeliveryGroupStatus();
    loadKitchenGroupStatus();
    loadOwnerTariffInfo();
  }

  async function loadOwnerTariffInfo() {
    const el = document.getElementById('profileTariffInfo');
    if (!el) return;
    const res = await apiPost('/api/my-profile');
    if (!res.ok) {
      el.textContent = 'Yuklab bo\'lmadi.';
      return;
    }
    el.textContent = res.tariff ? res.tariff.name : 'Tarif belgilanmagan';
  }

  const ONBOARDING_STEPS = [
    { title: "Asosiy ma'lumot" },
    { title: "Qo'shimcha ma'lumot" },
    { title: 'Tekshirib chiqish' }
  ];
  let onboardingState = null;

  function onboardingStepBodyHtml(s) {
    const d = s.data;
    if (s.step === 1) {
      return `
        <label class="field-label">Oshxona nomi *</label>
        <input type="text" id="obName" placeholder="Masalan: Osh Markazi" value="${escapeHtml(d.name)}">
        <label class="field-label">Manzil *</label>
        <input type="text" id="obAddress" placeholder="Shahar, ko'cha, uy" value="${escapeHtml(d.address)}">
        <label class="field-label">Telefon *</label>
        <input type="text" id="obPhone" placeholder="+998901234567" value="${escapeHtml(d.phone)}">
      `;
    }
    if (s.step === 2) {
      return `
        <label class="field-label">Ish vaqti</label>
        <input type="text" id="obWorkHours" placeholder="09:00 - 23:00" value="${escapeHtml(d.workHours)}">
        ${logoPickerHtml('obLogo', d.logoUrl)}
      `;
    }
    const reviewRow = (label, value, stepNum) => `
      <div class="onboarding-review-row">
        <div>
          <div class="review-label">${escapeHtml(label)}</div>
          <div class="review-value">${value ? escapeHtml(value) : '— kiritilmagan'}</div>
        </div>
        <span class="review-edit-link" data-onboard-edit-step="${stepNum}">O'zgartirish</span>
      </div>
    `;
    return `
      ${reviewRow('Oshxona nomi', d.name, 1)}
      ${reviewRow('Manzil', d.address, 1)}
      ${reviewRow('Telefon', d.phone, 1)}
      ${reviewRow('Ish vaqti', d.workHours, 2)}
      <div class="onboarding-review-row">
        <div>
          <div class="review-label">Logotip</div>
          ${d.logoUrl
            ? `<img class="logo-picker-preview logo-picker-preview-sm" src="${escapeHtml(d.logoUrl)}" onerror="this.style.display='none'">`
            : `<div class="review-value">— tanlanmagan</div>`}
        </div>
        <span class="review-edit-link" data-onboard-edit-step="2">O'zgartirish</span>
      </div>
    `;
  }

  function collectOnboardingStepInputs(s) {
    if (s.step === 1) {
      s.data.name = document.getElementById('obName').value.trim();
      s.data.address = document.getElementById('obAddress').value.trim();
      s.data.phone = document.getElementById('obPhone').value.trim();
    } else if (s.step === 2) {
      s.data.workHours = document.getElementById('obWorkHours').value.trim();
    }
  }

  function renderProfileOnboarding() {
    if (!onboardingState) {
      onboardingState = { step: 1, data: { name: '', address: '', phone: '', workHours: '', logoUrl: '' } };
    }
    clearAppHeader();
    const s = onboardingState;
    const total = ONBOARDING_STEPS.length;
    ekran(`
      <div class="panel">
        <div class="salom">Profilni to'ldiring</div>
        <div class="bosh">${s.step}-qadam / ${total} — ${escapeHtml(ONBOARDING_STEPS[s.step - 1].title)}</div>
        <div class="onboarding-steps">
          ${ONBOARDING_STEPS.map((_, i) => `<div class="step-seg ${i + 1 < s.step ? 'done' : ''} ${i + 1 === s.step ? 'active' : ''}"></div>`).join('')}
        </div>
        <div class="kartochka">
          ${onboardingStepBodyHtml(s)}
          <div class="xabar" id="onboardMsg"></div>
          <div class="btn-row" style="margin-top:10px;">
            ${s.step > 1 ? `<button class="btn ikkinchi" id="onboardBackBtn">← Orqaga</button>` : ''}
            <button class="btn" id="onboardNextBtn">${s.step < total ? 'Keyingi →' : 'Saqlash'}</button>
          </div>
        </div>
      </div>
    `);

    if (s.step > 1) {
      document.getElementById('onboardBackBtn').addEventListener('click', () => {
        collectOnboardingStepInputs(s);
        s.step -= 1;
        renderProfileOnboarding();
      });
    }

    if (s.step === 2) {
      attachLogoPickerHandlers('obLogo', (val) => { s.data.logoUrl = val; });
    }

    document.querySelectorAll('[data-onboard-edit-step]').forEach(el => {
      el.addEventListener('click', () => {
        s.step = parseInt(el.getAttribute('data-onboard-edit-step'), 10);
        renderProfileOnboarding();
      });
    });

    document.getElementById('onboardNextBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('onboardMsg');
      if (s.step === 1) {
        const name = document.getElementById('obName').value.trim();
        const address = document.getElementById('obAddress').value.trim();
        const phone = document.getElementById('obPhone').value.trim();
        if (!name || !address || !phone) {
          setMsg(msgEl, "Yulduzcha (*) bilan belgilangan maydonlarni to'ldiring.", 'err');
          return;
        }
        s.data.name = name; s.data.address = address; s.data.phone = phone;
        s.step = 2;
        renderProfileOnboarding();
        return;
      }
      if (s.step === 2) {
        s.data.workHours = document.getElementById('obWorkHours').value.trim();
        s.step = 3;
        renderProfileOnboarding();
        return;
      }

      const btn = document.getElementById('onboardNextBtn');
      btn.disabled = true;
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/save-profile', { ...s.data });
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        btn.disabled = false;
        return;
      }
      onboardingState = null;
      renderOwnerHomeScreen(res.profile);
    });
  }

  const ROLE_LABELS = { kassir: 'Kassir' };
  function rolesLabelClient(roles) {
    return (roles || []).map(r => ROLE_LABELS[r] || r).join(', ') || '—';
  }

  const ROLE_ICONS = { kassir: 'wallet' };

  function staffRoles(s) {
    if (Array.isArray(s.roles) && s.roles.length) return s.roles;
    return s.role ? [s.role] : [];
  }

  function staffChosenRoleKey() {
    const tgUserId = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id;
    return tgUserId ? `kitchenOsStaffRole:${tgUserId}` : null;
  }

  function staffListHtml(staff) {
    if (!staff || !staff.length) return `<div class="bosh">Hozircha xodimlar yo'q.</div>`;
    return staff.map(s => {
      const allowedIds = Array.isArray(s.branchIds) && s.branchIds.length ? s.branchIds.map(x => x || '') : [s.branchId || ''];
      const locs = [{ id: '', name: centralLocationLabel() }, ...branchState.branches.map(b => ({ id: b.id, name: b.name }))];
      const locName = id => (locs.find(l => l.id === id) || { name: 'Markaziy' }).name;
      const branchText = allowedIds.length > 1
        ? `${allowedIds.map(locName).map(escapeHtml).join(', ')} <span style="opacity:.7;">(hozir: ${escapeHtml(locName(s.branchId || ''))})</span>`
        : escapeHtml(locName(allowedIds[0]));
      const branchCheckboxes = branchState.branches.length ? `
        <div class="staff-hint" style="margin-top:8px;">Qaysi filiallarda ishlaydi (bir nechtasini belgilash mumkin):</div>
        <div class="staff-role-grid">${locs.map(l => `
          <label class="check-label" style="font-size:var(--fs-xs);">
            <input type="checkbox" data-staff-branch-checkbox="${escapeHtml(s.id)}" value="${escapeHtml(l.id)}" ${allowedIds.includes(l.id) ? 'checked' : ''}>
            ${escapeHtml(l.name)}
          </label>`).join('')}</div>` : '';
      const roles = staffRoles(s);
      const roleBadges = roles.map(r => `<span class="role-badge">${escapeHtml(ROLE_LABELS[r] || r)}</span>`).join(' ');
      const roleCheckboxes = Object.entries(ROLE_LABELS).map(([key, label]) => `
        <label class="check-label" style="font-size:var(--fs-xs);">
          <input type="checkbox" data-staff-role-checkbox="${escapeHtml(s.id)}" value="${key}" ${roles.includes(key) ? 'checked' : ''}>
          ${escapeHtml(label)}
        </label>
      `).join('');
      return `
      <div class="owner-item">
        <div>
          <div class="owner-id">${escapeHtml(s.id)}</div>
          ${s.username ? `<div class="owner-username">@${escapeHtml(s.username)}</div>` : ''}
          <div class="owner-expiry">${roleBadges} · ${branchText}</div>
          ${branchCheckboxes}
          <div class="staff-role-grid">${roleCheckboxes}</div>
        </div>
        <button data-remove-staff-id="${escapeHtml(s.id)}">O'chirish</button>
      </div>
    `;
    }).join('');
  }

  function branchListHtml(branches) {
    if (!branches || !branches.length) return `<div class="bosh">Hozircha filiallar yo'q.</div>`;
    return branches.map(b => {
      const dgBound = !!b.deliveryGroupId;
      const kgBound = !!b.kitchenGroupId;
      return `
      <div class="owner-item" style="flex-direction:column; align-items:stretch; gap:8px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
          <div>
            <div class="owner-id">${escapeHtml(b.name)}</div>
            <div class="owner-username">${escapeHtml(b.address)}</div>
            ${b.phone ? `<div class="owner-expiry">${escapeHtml(b.phone)}</div>` : ''}
          </div>
          <button data-remove-branch-id="${escapeHtml(b.id)}">O'chirish</button>
        </div>
        <div style="font-size:var(--fs-xs); background:rgba(120,120,120,.12); border-radius:8px; padding:8px;">
          <div style="margin-bottom:4px;">${icon('send', 'icon-xs')} Guruh ulash — bu filial kodini nusxalab, kerakli guruhga yuboring:</div>
          <div style="display:flex; align-items:center; gap:6px; margin-bottom:4px;">
            <code style="flex:1; word-break:break-all;">/biriktir ${escapeHtml(b.id)}</code>
            <button type="button" class="btn ikkinchi" data-copy-cmd="/biriktir ${escapeHtml(b.id)}" style="padding:4px 8px;">${icon('link', 'icon-xs')}</button>
            <span style="color:${dgBound ? 'var(--tg-theme-link-color,#2ea6ff)' : 'inherit'};">${dgBound ? '✅' : '—'}</span>
          </div>
          <div style="display:flex; align-items:center; gap:6px;">
            <code style="flex:1; word-break:break-all;">/oshpaz_biriktir ${escapeHtml(b.id)}</code>
            <button type="button" class="btn ikkinchi" data-copy-cmd="/oshpaz_biriktir ${escapeHtml(b.id)}" style="padding:4px 8px;">${icon('link', 'icon-xs')}</button>
            <span style="color:${kgBound ? 'var(--tg-theme-link-color,#2ea6ff)' : 'inherit'};">${kgBound ? '✅' : '—'}</span>
          </div>
        </div>
      </div>
    `;
    }).join('');
  }

  let branchState = { branches: [], centralBranchName: null };

  // Egasi bosh sahifada qaysi filialni ko'rib turganini boshqaradi.
  // 'barchasi' -> barcha filiallar birlashtirilgan (eski xatti-harakat, branchId yubormaydi).
  // 'markaziy' -> faqat markaziy (filialsiz), server tomonga branchId: null yuboriladi.
  // '<branchId>' -> faqat shu filial.
  let activeBranchId = (function () {
    try { return localStorage.getItem('koActiveBranchId') || 'barchasi'; } catch (e) { return 'barchasi'; }
  })();

  function setActiveBranchId(val) {
    activeBranchId = val || 'barchasi';
    try { localStorage.setItem('koActiveBranchId', activeBranchId); } catch (e) {}
  }

  function activeBranchIdForApi() {
    if (activeBranchId === 'barchasi') return undefined;
    if (activeBranchId === 'markaziy') return null;
    return activeBranchId;
  }

  function koBranchSwitcherOptionsHtml() {
    const parts = [];
    parts.push(`<option value="barchasi">Barcha filiallar</option>`);
    parts.push(`<option value="markaziy">${escapeHtml(branchState.centralBranchName || 'Markaziy')}</option>`);
    for (const b of (branchState.branches || [])) {
      parts.push(`<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)}</option>`);
    }
    return parts.join('');
  }

  function centralLocationLabel() {
    return branchState.centralBranchName || 'Markaziy';
  }

  // opts.includeCentral = false -> markaziy variantini chiqarmaydi (masalan,
  // omborga o'tkazish shakli, chunki markazidan markaziyga o'tkazib bo'lmaydi).
  // opts.centralSuffix -> markaziy nomiga qo'shimcha so'z (masalan " sklad").
  function branchOptionsHtml(selectedId, opts) {
    const o = opts || {};
    const includeCentral = o.includeCentral !== false;
    const centralText = centralLocationLabel() + (o.centralSuffix || '');
    const parts = [];
    if (includeCentral) {
      parts.push(`<option value="">— ${escapeHtml(centralText)} (filialsiz) —</option>`);
    }
    for (const b of branchState.branches) {
      parts.push(`<option value="${escapeHtml(b.id)}" ${selectedId === b.id ? 'selected' : ''}>${escapeHtml(b.name)}</option>`);
    }
    return parts.join('');
  }

  async function loadBranchAndRender() {
    const listEl = document.getElementById('branchList');
    const res = await apiPost('/api/branch-list');
    if (res.networkError) { if (listEl) renderNetworkErrorInline(listEl, res.reason, loadBranchAndRender); return; }
    branchState.branches = res.ok ? res.branches : [];
    branchState.centralBranchName = res.ok ? (res.centralBranchName || null) : null;
    if (listEl) listEl.innerHTML = branchListHtml(branchState.branches);
    const limitEl = document.getElementById('branchLimitLabel');
    if (limitEl) {
      limitEl.textContent = res.ok && res.maxBranches
        ? `${branchState.branches.length} / ${res.maxBranches} filial ishlatilmoqda`
        : '';
    }
    const centralNameInput = document.getElementById('centralBranchNameInput');
    if (centralNameInput && document.activeElement !== centralNameInput) centralNameInput.value = branchState.centralBranchName || '';
    const staffBranchSelect = document.getElementById('staffBranchInput');
    if (staffBranchSelect) staffBranchSelect.innerHTML = branchOptionsHtml(null);
    const branchSwitcher = document.getElementById('koBranchSwitcher');
    if (branchSwitcher) {
      branchSwitcher.innerHTML = koBranchSwitcherOptionsHtml();
      branchSwitcher.value = activeBranchId;
    }
  }

  const KO_MONTH_NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
    'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];

  function koTodayLabel() {
    const d = new Date();
    return `${d.getDate()} ${KO_MONTH_NAMES[d.getMonth()]}`;
  }

  function koHomeHeaderHtml(unreadCount, restaurantName) {
    const count = unreadCount || 0;
    return `
      <div class="ko-home-header">
        <div class="ko-home-header-left">
          <button type="button" class="ko-home-header-menu-btn" id="koHeaderMenuBtn" aria-label="Menyu">
            ${icon('menu', 'icon-lg')}
          </button>
          <div class="ko-home-header-logo">${icon('chef-hat', 'icon-md')}</div>
          <div class="ko-home-header-titles">
            <div class="ko-home-header-title">${escapeHtml(restaurantName || '')}</div>
            <select id="koBranchSwitcher" class="ko-branch-switcher">${koBranchSwitcherOptionsHtml()}</select>
          </div>
        </div>
        <div class="ko-home-header-right">
          <div class="ko-home-header-date">${icon('calendar', 'icon-xs')}<span>${koTodayLabel()}</span></div>
          <button type="button" class="ko-home-header-bell-btn" id="koHeaderBellBtn" aria-label="Bildirishnomalar">
            ${icon('bell', 'icon-sm')}
            ${count > 0 ? `<span class="ko-home-header-bell-badge">${count}</span>` : ''}
          </button>
        </div>
      </div>
    `;
  }

  function wireKoHomeHeader(profile) {
    const menuBtn = document.getElementById('koHeaderMenuBtn');
    const bellBtn = document.getElementById('koHeaderBellBtn');
    const branchSwitcher = document.getElementById('koBranchSwitcher');
    if (menuBtn) menuBtn.addEventListener('click', () => openKoSidebar(profile));
    if (bellBtn) bellBtn.addEventListener('click', () => renderNotificationsScreen(profile, () => renderOwnerHomeScreen(profile)));
    if (branchSwitcher) {
      branchSwitcher.value = activeBranchId;
      branchSwitcher.addEventListener('change', () => {
        setActiveBranchId(branchSwitcher.value);
        renderOwnerHomeScreen(profile);
      });
    }
  }

  function koBottomNavHtml(activeKey) {
    return `
      <div class="ko-bottom-nav" id="koBottomNav">
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'bosh' ? 'active' : ''}" data-ko-nav="bosh">
          ${icon('home')}
          <span>Bosh sahifa</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'savdo' ? 'active' : ''}" data-ko-nav="savdo">
          ${icon('bar-chart')}
          <span>Savdo</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ko-bottom-nav-fab-item" data-ko-nav="yangiBuyurtma">
          <span class="ko-bottom-nav-fab">${icon('plus')}</span>
          <span>Yangi buyurtma</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'ombor' ? 'active' : ''}" data-ko-nav="ombor">
          ${icon('box')}
          <span>Ombor</span>
        </button>
        <button type="button" class="ko-bottom-nav-item ${activeKey === 'profil' ? 'active' : ''}" data-ko-nav="profil">
          ${icon('user')}
          <span>Profil</span>
        </button>
      </div>
    `;
  }

  function wireKoBottomNav(profile) {
    const nav = document.getElementById('koBottomNav');
    if (!nav) return;
    const goBack = () => renderOwnerHomeScreen(profile);
    nav.querySelectorAll('[data-ko-nav]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-ko-nav');
        if (key === 'bosh') return;
        if (key === 'savdo') { renderCashflowScreen(profile, goBack); return; }
        if (key === 'yangiBuyurtma') {
          cashierState.tab = 'yaratish';
          renderCashierScreen(profile.name, goBack);
          return;
        }
        if (key === 'ombor') { renderStockScreen(profile.name, 'egasi', goBack); return; }
        if (key === 'profil') { renderOwnerProfileScreen(profile, goBack); return; }
        console.log(`Pulsar: pastki nav "${key}" (hali ulanmagan)`);
      });
    });
  }

  function updateKoNotifBadges(count) {
    const bellBtn = document.getElementById('koHeaderBellBtn');
    if (bellBtn) {
      const existing = bellBtn.querySelector('.ko-home-header-bell-badge');
      if (count > 0) {
        if (existing) existing.textContent = String(count);
        else bellBtn.insertAdjacentHTML('beforeend', `<span class="ko-home-header-bell-badge">${count}</span>`);
      } else if (existing) {
        existing.remove();
      }
    }

  }

  function koFormatCompact(n) {
    const num = Number(n || 0);
    const abs = Math.abs(num);
    if (abs >= 1000000) return (num / 1000000).toFixed(2).replace(/\.?0+$/, '') + 'M';
    if (abs >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(Math.round(num));
  }

  function koFormatDelta(todayVal, yesterdayVal) {
    const y = Number(yesterdayVal || 0);
    const t = Number(todayVal || 0);
    if (y === 0) {
      if (t === 0) return null;
      return { tone: 'up', text: '+100%' };
    }
    const pct = ((t - y) / Math.abs(y)) * 100;
    const tone = pct >= 0 ? 'up' : 'down';
    const rounded = Math.abs(pct) >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10;
    return { tone, text: (pct >= 0 ? '+' : '') + rounded + '%' };
  }

  function koKpiCardHtml(iconName, label, value, delta, cardId) {
    return `
      <div class="ko-kpi-card${cardId ? ' ko-kpi-clickable' : ''}"${cardId ? ` id="${cardId}"` : ''}>
        <div class="ko-kpi-label">${escapeHtml(label)}</div>
        <div class="ko-kpi-icon">${icon(iconName)}</div>
        <div class="ko-kpi-value">${escapeHtml(value)}</div>
        ${delta ? `
          <div class="ko-kpi-delta ${delta.tone}">
            ${delta.tone === 'up' ? icon('trending-up', 'icon-xs') : ''}
            <span>${escapeHtml(delta.text)}</span>
          </div>
        ` : ''}
      </div>
    `;
  }

  function koKpiSkeletonCardHtml(label) {
    return `
      <div class="ko-kpi-card skeleton-tile">
        <div class="ko-kpi-label">${escapeHtml(label)}</div>
        <div class="ko-kpi-icon">${icon('wallet')}</div>
        <div class="ko-kpi-value skeleton"></div>
        <div class="ko-kpi-delta skeleton"></div>
      </div>
    `;
  }

  function koKpiGridSkeletonHtml() {
    const labels = ['Smena savdosi', 'Sof foyda', 'Buyurtmalar', 'Kuryer hisoboti'];
    return `<div class="ko-kpi-grid" id="koKpiGrid">${labels.map(koKpiSkeletonCardHtml).join('')}</div>`;
  }

  function koFormatCountDelta(todayVal, yesterdayVal) {
    const t = Number(todayVal || 0);
    const y = Number(yesterdayVal || 0);
    const diff = t - y;
    if (diff === 0) return null;
    const tone = diff > 0 ? 'up' : 'down';
    return { tone, text: (diff > 0 ? '+' : '') + diff + ' ta' };
  }

  function koKpiGridHtml(summary) {
    const cards = [
      koKpiCardHtml('wallet', 'Smena savdosi',
        koFormatCompact(summary.todaySales),
        koFormatDelta(summary.todaySales, summary.yesterdaySales)),
      koKpiCardHtml('trending-up', 'Sof foyda',
        koFormatCompact(summary.todayNetProfit),
        koFormatDelta(summary.todayNetProfit, summary.yesterdayNetProfit)),
      koKpiCardHtml('clipboard', 'Buyurtmalar',
        koFormatCompact(summary.todayOrderCount),
        koFormatCountDelta(summary.todayOrderCount, summary.yesterdayOrderCount)),
      koKpiCardHtml('scooter', 'Kuryer hisoboti',
        koFormatCompact(summary.todayCourierDeliveries),
        koFormatCountDelta(summary.todayCourierDeliveries, summary.yesterdayCourierDeliveries),
        'koCourierCard')
    ];
    return `<div class="ko-kpi-grid" id="koKpiGrid">${cards.join('')}</div>`;
  }

  async function loadKoKpiGrid(profile) {
    const el = document.getElementById('koKpiGrid');
    if (!el) return;
    const res = await apiPost('/api/dashboard-summary', { branchId: activeBranchIdForApi() });
    const el2 = document.getElementById('koKpiGrid');
    if (!el2) return;
    if (res.networkError) {

      el2.outerHTML = `<div class="kartochka" id="koKpiGrid"></div>`;
      renderNetworkErrorInline(document.getElementById('koKpiGrid'), res.reason, () => loadKoKpiGrid(profile));
      return;
    }
    if (!res.ok) {
      el2.outerHTML = `<div class="ko-kpi-grid" id="koKpiGrid"><div class="bosh">KPI ma'lumotlari yuklanmadi.</div></div>`;
      return;
    }
    el2.outerHTML = koKpiGridHtml(res.summary);
  }

  const KO_STATUS_COLUMNS = [
    { key: 'yangi', icon: 'file-plus', label: 'Yangi' },
    { key: 'tayyorlanmoqda', icon: 'chef-hat', label: 'Tayyorlanmoqda' },
    { key: 'tayyor', icon: 'cloche', label: 'Tayyor' },
    { key: 'kechikayotgan', icon: 'clock', label: 'Kechikayotgan' }
  ];

  function koStatusColumnHtml(col, count) {
    return `
      <div class="ko-status-col" data-status-key="${col.key}">
        <div class="ko-status-col-label">${escapeHtml(col.label)}</div>
        <div class="ko-status-col-icon">${icon(col.icon)}</div>
        <div class="ko-status-col-value${count === null ? ' skeleton' : ''}">${count === null ? '' : escapeHtml(String(count))}</div>
      </div>
    `;
  }

  function koStatusBannerHtml(counts) {
    return `
      <div class="ko-status-banner kartochka" id="koStatusBanner">
        <div class="ko-status-banner-header">
          <span>BUGUNGI HOLAT</span>
          <button type="button" class="ko-status-banner-all" id="koStatusAllBtn">Barchasi <span class="ko-status-banner-all-chevron">›</span></button>
        </div>
        <div class="ko-status-banner-body">
          ${KO_STATUS_COLUMNS.map(col => koStatusColumnHtml(col, counts[col.key])).join('')}
        </div>
      </div>
    `;
  }

  function koStatusBannerSkeletonHtml() {
    return koStatusBannerHtml({ yangi: null, tayyorlanmoqda: null, tayyor: null, kechikayotgan: null })
      .replace('id="koStatusBanner"', 'id="koStatusBanner" data-loading="1"');
  }

  function wireKoStatusBanner(profile) {
    const btn = document.getElementById('koStatusAllBtn');
    if (btn) btn.addEventListener('click', () => renderKitchenScreen(profile.name, () => renderOwnerHomeScreen(profile)));
  }

  async function loadKoStatusBanner(profile) {
    const el = document.getElementById('koStatusBanner');
    if (!el) return;
    const res = await apiPost('/api/order-status-counts', { branchId: activeBranchIdForApi() });
    const el2 = document.getElementById('koStatusBanner');
    if (!el2) return;
    if (res.networkError) { renderNetworkErrorInline(el2, res.reason, () => loadKoStatusBanner(profile)); return; }
    if (!res.ok) {
      el2.outerHTML = `<div class="ko-status-banner kartochka" id="koStatusBanner"><div class="bosh">Bugungi holat yuklanmadi.</div></div>`;
      return;
    }
    el2.outerHTML = koStatusBannerHtml(res.counts);
    wireKoStatusBanner(profile);
  }

  const KO_MENU_ITEMS = [
    { key: 'savdo', icon: 'bar-chart', label: 'Savdo' },
    { key: 'oshxona', icon: 'chef-hat', label: 'Oshxona' },
    { key: 'ombor', icon: 'box', label: 'Ombor' },
    { key: 'xodimlar', icon: 'users', label: 'Xodimlar' },
    { key: 'yetkazibBerish', icon: 'scooter', label: "Yetkazib berish" },
    { key: 'filiallar', icon: 'store', label: 'Filiallar' },
    { key: 'hisobotlar', icon: 'clipboard', label: 'Hisobotlar' },
    { key: 'tolovKartasi', icon: 'card', label: "To'lov kartasi" },
    { key: 'yordam', icon: 'message-circle', label: "Yordam so'rovlari" },
    { key: 'aiTavsiyalar', icon: 'ai', label: 'AI Tavsiyalar' },
    { key: 'adminChat', icon: 'send', label: "Admin bilan bog'lanish" },
    { key: 'sozlamalar', icon: 'settings', label: 'Sozlamalar' }
  ];

  function koMenuItemHtml(item) {
    return `
      <button type="button" class="ko-menu-item" data-menu-key="${item.key}">
        <span class="ko-menu-item-icon">${icon(item.icon)}</span>
        <span class="ko-menu-item-label">${escapeHtml(item.label)}</span>
      </button>
    `;
  }

  function koMenuGridHtml() {
    return `<div class="ko-menu-grid">${KO_MENU_ITEMS.map(koMenuItemHtml).join('')}</div>`;
  }

  function koNavHandlers(profile) {
    const goBack = () => renderOwnerHomeScreen(profile);
    return {
      savdo: () => renderCashflowScreen(profile, goBack),
      yangiBuyurtma: () => {
        cashierState.tab = 'yaratish';
        renderCashierScreen(profile.name, goBack);
      },
      oshxona: () => renderKitchenScreen(profile.name, goBack),
      ombor: () => renderStockScreen(profile.name, 'egasi', goBack),
      xodimlar: () => renderStaffControlScreen(profile, goBack),
      yetkazibBerish: () => renderDeliveryScreen(profile.name, goBack),
      filiallar: () => {
        const target = document.getElementById('koBranchesSectionLabel');
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      hisobotlar: () => renderZReportScreen(profile, goBack),
      yordam: () => renderSupportInboxScreen(profile, goBack),
      aiTavsiyalar: () => renderAiScreen(profile, goBack),
      bildirishnomalar: () => renderNotificationsScreen(profile, goBack),
      jumaBanner: () => {
        renderProfileForm(profile);
        setTimeout(() => {
          const item = document.querySelector('.acc-item[data-acc-key="fridayBanner"]');
          if (item) {
            item.classList.add('open');
            item.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }, 0);
      },
      profil: () => renderOwnerProfileScreen(profile, goBack),
      tolovKartasi: () => renderOwnerPaymentCardScreen(goBack),
      adminChat: () => openOwnerAdminSupportChat(),
      sozlamalar: () => renderProfileForm(profile)
    };
  }

  function wireKoMenuGrid(profile) {
    const grid = document.querySelector('.ko-menu-grid');
    if (!grid) return;
    const handlers = koNavHandlers(profile);
    grid.querySelectorAll('[data-menu-key]').forEach(btn => {
      const fn = handlers[btn.getAttribute('data-menu-key')];
      if (fn) btn.addEventListener('click', fn);
    });
  }

  const KO_SIDEBAR_ITEMS = [
    { key: 'bosh', icon: 'home', label: 'Bosh sahifa' },
    { key: 'yangiBuyurtma', icon: 'plus', label: 'Yangi buyurtma' },
    { key: 'savdo', icon: 'bar-chart', label: 'Savdo' },
    { key: 'oshxona', icon: 'chef-hat', label: 'Oshxona' },
    { key: 'ombor', icon: 'box', label: 'Ombor' },
    { key: 'xodimlar', icon: 'users', label: 'Xodimlar' },
    { key: 'yetkazibBerish', icon: 'scooter', label: "Yetkazib berish" },
    { key: 'filiallar', icon: 'store', label: 'Filiallar' },
    { key: 'hisobotlar', icon: 'clipboard', label: 'Hisobotlar' },
    { key: 'yordam', icon: 'message-circle', label: "Yordam so'rovlari" },
    { key: 'aiTavsiyalar', icon: 'ai', label: 'AI Tavsiyalar' },
    { key: 'bildirishnomalar', icon: 'bell', label: 'Bildirishnomalar' },
    { key: 'jumaBanner', icon: 'calendar', label: 'Juma banneri' },
    { key: 'profil', icon: 'user', label: 'Profil' },
    { key: 'tolovKartasi', icon: 'card', label: "To'lov kartasi" },
    { key: 'adminChat', icon: 'send', label: "Admin bilan bog'lanish" },
    { key: 'sozlamalar', icon: 'settings', label: 'Sozlamalar' }
  ];

  function koSidebarItemHtml(item) {
    return `
      <button type="button" class="ko-sidebar-item" data-sidebar-key="${item.key}">
        <span class="ko-sidebar-item-icon">${icon(item.icon)}</span>
        <span>${escapeHtml(item.label)}</span>
      </button>
    `;
  }

  function koSidebarHtml(profile) {
    return `
      <div class="ko-sidebar-overlay" id="koSidebarOverlay">
        <div class="ko-sidebar" id="koSidebar" role="dialog" aria-label="Menyu">
          <div class="ko-sidebar-header">
            <div class="ko-sidebar-header-logo">${icon('chef-hat', 'icon-md')}</div>
            <div class="ko-sidebar-header-titles">
              <div class="ko-sidebar-header-title">${escapeHtml(profile.name || '')}</div>
              <div class="ko-sidebar-header-subtitle">Oshxona Menejeri</div>
            </div>
            <button type="button" class="ko-sidebar-close-btn" id="koSidebarCloseBtn" aria-label="Yopish">${icon('x')}</button>
          </div>
          <nav class="ko-sidebar-nav">${KO_SIDEBAR_ITEMS.map(koSidebarItemHtml).join('')}</nav>
        </div>
      </div>
    `;
  }

  function closeKoSidebar() {
    const overlay = document.getElementById('koSidebarOverlay');
    if (overlay) overlay.remove();
  }

  function openKoSidebar(profile) {
    if (document.getElementById('koSidebarOverlay')) return;
    document.body.insertAdjacentHTML('beforeend', koSidebarHtml(profile));
    const overlay = document.getElementById('koSidebarOverlay');
    const handlers = koNavHandlers(profile);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeKoSidebar(); });
    document.getElementById('koSidebarCloseBtn').addEventListener('click', closeKoSidebar);
    overlay.querySelectorAll('[data-sidebar-key]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-sidebar-key');
        closeKoSidebar();
        if (key === 'bosh') { renderOwnerHomeScreen(profile); return; }
        const fn = handlers[key];
        if (fn) fn();
      });
    });
  }

  const KO_ALERT_LEVEL_ICON = { error: 'warning', warning: 'warning', info: 'info' };

  function koAlertItemHtml(alert, index) {
    return `
      <div class="ko-alert-item" data-alert-index="${index}">
        <span class="ko-alert-icon ${alert.level}">${icon(KO_ALERT_LEVEL_ICON[alert.level] || 'info')}</span>
        <span class="ko-alert-text">${escapeHtml(alert.text)}</span>
        ${alert.count !== null && alert.count !== undefined ? `<span class="ko-alert-count-badge">${escapeHtml(String(alert.count))}</span>` : ''}
        <span class="ko-alert-chevron">›</span>
      </div>
    `;
  }

  function koAlertsListHtml(alerts) {
    const body = (alerts && alerts.length)
      ? alerts.map((a, i) => koAlertItemHtml(a, i)).join('')
      : `<div class="ko-alert-empty">${icon('check-circle', 'icon-xs')} Hozircha muhim ogohlantirish yo'q.</div>`;
    return `
      <div class="ko-alerts-card kartochka" id="koAlertsList">
        <div class="section-label">Muhim ogohlantirishlar</div>
        ${body}
      </div>
    `;
  }

  function koAlertsListSkeletonHtml() {
    return `
      <div class="ko-alerts-card kartochka" id="koAlertsList" data-loading="1">
        <div class="section-label">Muhim ogohlantirishlar</div>
        <div class="ko-alert-item skeleton-row"><div class="skeleton-line w-60"></div></div>
        <div class="ko-alert-item skeleton-row"><div class="skeleton-line w-40"></div></div>
      </div>
    `;
  }

  function koAlertScreenRoute(profile, screenKey) {
    const goBack = () => renderOwnerHomeScreen(profile);
    if (screenKey === 'ombor') return () => renderStockScreen(profile.name, 'egasi', goBack);
    if (screenKey === 'buyurtmalar_kechikkan') return () => renderKitchenScreen(profile.name, goBack);
    if (screenKey === 'zreport') return () => renderZReportScreen(profile, goBack);
    return null;
  }

  function wireKoAlertsList(profile, alerts) {
    const list = document.getElementById('koAlertsList');
    if (!list) return;
    list.querySelectorAll('[data-alert-index]').forEach(row => {
      const alert = alerts[Number(row.getAttribute('data-alert-index'))];
      const route = alert && koAlertScreenRoute(profile, alert.screen);
      if (route) row.addEventListener('click', route);
    });
  }

  async function loadKoAlertsList(profile) {
    const el = document.getElementById('koAlertsList');
    if (!el) return;
    const res = await apiPost('/api/dashboard-alerts', { branchId: activeBranchIdForApi() });
    const el2 = document.getElementById('koAlertsList');
    if (!el2) return;
    if (res.networkError) { renderNetworkErrorInline(el2, res.reason, () => loadKoAlertsList(profile)); return; }
    if (!res.ok) {
      el2.outerHTML = `<div class="ko-alerts-card kartochka" id="koAlertsList"><div class="section-label">Muhim ogohlantirishlar</div><div class="bosh">Yuklanmadi.</div></div>`;

      return;
    }
    el2.outerHTML = koAlertsListHtml(res.alerts);
    wireKoAlertsList(profile, res.alerts);
    updateKoNotifBadges(res.alerts.length);
  }

  function koNotificationsListHtml(alerts) {
    return (alerts && alerts.length)
      ? alerts.map((a, i) => koAlertItemHtml(a, i)).join('')
      : `<div class="ko-alert-empty">${icon('check-circle', 'icon-xs')} Hozircha bildirishnoma yo'q.</div>`;
  }

  function renderNotificationsScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Bildirishnomalar</div>
        <button class="btn ikkinchi" id="notifBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka" id="notifList"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    document.getElementById('notifBackBtn').addEventListener('click', () => onBack && onBack());
    loadNotificationsList(profile);
  }

  async function loadNotificationsList(profile) {
    const el = document.getElementById('notifList');
    if (!el) return;
    const res = await apiPost('/api/dashboard-alerts', { branchId: activeBranchIdForApi() });
    const el2 = document.getElementById('notifList');
    if (!el2) return;
    if (res.networkError) { renderNetworkErrorInline(el2, res.reason, () => loadNotificationsList(profile)); return; }
    if (!res.ok) {
      el2.innerHTML = `<div class="bosh">Bildirishnomalar yuklanmadi.</div>`;
      return;
    }
    el2.innerHTML = koNotificationsListHtml(res.alerts);
    el2.querySelectorAll('[data-alert-index]').forEach(row => {
      const alert = res.alerts[Number(row.getAttribute('data-alert-index'))];
      const route = alert && koAlertScreenRoute(profile, alert.screen);
      if (route) row.addEventListener('click', route);
    });
  }

  function renderOwnerProfileScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Profil</div>
        <button class="btn ikkinchi" id="profileBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="section-label">${icon('building', 'icon-xs')} Do'kon ma'lumotlari</div>
        <div class="kartochka">
          <div class="profile-view">
            ${profile.logoUrl ? `<img class="logo-preview" src="${escapeHtml(profile.logoUrl)}" onerror="this.style.display='none'">` : ''}
            <div class="info">
              <div class="profile-row"><b>Manzil:</b> ${escapeHtml(profile.address)}</div>
              <div class="profile-row"><b>Telefon:</b> ${escapeHtml(profile.phone)}</div>
              ${profile.workHours ? `<div class="profile-row"><b>Ish vaqti:</b> ${escapeHtml(profile.workHours)}</div>` : ''}
            </div>
          </div>
          <button class="btn ikkinchi" id="editProfileBtn" style="margin-top:14px;">Profilni tahrirlash</button>
        </div>
        <div class="section-label" style="margin-top:18px;">${icon('card', 'icon-xs')} To'lov kartasi (mijozlar uchun)</div>
        <div class="kartochka">
          <div class="bosh">Mijoz "Karta" orqali to'lashni tanlaganda shu karta raqamini ko'radi.</div>
          <button class="btn ikkinchi" id="openPaymentCardBtn" style="margin-top:10px;">Karta ma'lumotlarini tahrirlash</button>
        </div>
        <div class="section-label" style="margin-top:18px;">${icon('box', 'icon-xs')} Printer va chek</div>
        <div class="kartochka" id="printerCard"><div class="bosh">Yuklanmoqda...</div></div>
        <div class="section-label" style="margin-top:18px;">${icon('bell', 'icon-xs')} Push-bildirishnoma sozlamalari</div>
        <div class="kartochka" id="notifPrefsCard"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    document.getElementById('profileBackBtn').addEventListener('click', () => onBack && onBack());
    document.getElementById('editProfileBtn').addEventListener('click', () => renderProfileForm(profile));
    document.getElementById('openPaymentCardBtn').addEventListener('click', () => renderOwnerPaymentCardScreen(() => renderOwnerProfileScreen(profile, onBack)));
    loadNotificationPrefs();
    loadPrinterCard(profile);
  }

  // Printer sozlamalari kartochkasi: qog'oz eni, nusxalar soni, avtomatik chop
  // etish va chek ostidagi matn. Sozlama serverda saqlanadi, shuning uchun
  // kassirning telefoni almashsa ham o'zgarmaydi.
  async function loadPrinterCard(profile) {
    const card = document.getElementById('printerCard');
    if (!card) return;
    const res = await loadPrinterSettings();
    if (!res) {
      card.innerHTML = `<div class="bosh">Sozlamalarni yuklab bo'lmadi.</div>`;
      return;
    }
    card.innerHTML = `
      <div class="bosh">Buyurtma berilishi bilan avval <b>mijoz cheki</b>, 3 soniyadan keyin <b>oshxona cheki</b> printerdan o'zi chiqadi — drayver va tugmasiz.</div>
      <div class="receipt-preview" id="receiptPreview"></div>
      <label class="field-label" for="printerMode">Chop etish usuli</label>
      <select id="printerMode">
        <option value="agent"${res.mode !== 'rawbt' ? ' selected' : ''}>Kompyuter agenti (USB yoki WiFi, drayversiz)</option>
        <option value="rawbt"${res.mode === 'rawbt' ? ' selected' : ''}>Android telefon — RawBT ilovasi orqali</option>
      </select>
      <div class="bosh" id="printerModeHint" style="margin-bottom:6px;"></div>
      <div id="agentBox" class="agent-box"></div>
      <label class="field-label" for="printerWidth">Qog'oz eni</label>
      <select id="printerWidth">
        <option value="80"${res.width === 80 ? ' selected' : ''}>80 mm (keng)</option>
        <option value="58"${res.width === 58 ? ' selected' : ''}>58 mm (tor)</option>
      </select>
      <label class="field-label" for="printerCopies">Nusxalar soni</label>
      <select id="printerCopies">
        ${[1, 2, 3].map(n => `<option value="${n}"${res.copies === n ? ' selected' : ''}>${n} ta</option>`).join('')}
      </select>
      <label class="field-label" for="printerFooter">Chek ostidagi matn</label>
      <input type="text" id="printerFooter" maxlength="120" value="${escapeHtml(res.footer || '')}" placeholder="Rahmat! Yana kutamiz.">
      <label class="check-label"><input type="checkbox" id="printerAutoCustomer"${res.autoCustomer !== false ? ' checked' : ''}><span>Mijoz cheki (brend, narxlar) — buyurtma berilganda</span></label>
      <label class="check-label"><input type="checkbox" id="printerAuto"${res.auto ? ' checked' : ''}><span>Oshxona cheki — 3 soniyadan keyin</span></label>
      <button class="btn" id="printerSaveBtn" style="margin-top:10px;">Saqlash</button>
      <div class="xabar" id="printerMsg"></div>
    `;
    document.getElementById('printerSaveBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('printerMsg');
      setMsg(msgEl, 'Saqlanmoqda...');
      const saveRes = await apiPost('/api/printer-settings-save', {
        mode: document.getElementById('printerMode').value,
        width: document.getElementById('printerWidth').value,
        copies: document.getElementById('printerCopies').value,
        footer: document.getElementById('printerFooter').value,
        auto: document.getElementById('printerAuto').checked,
        autoCustomer: document.getElementById('printerAutoCustomer').checked
      });
      if (!saveRes.ok) {
        setMsg(msgEl, saveRes.reason || 'Xatolik yuz berdi.', 'err');
        return;
      }
      printerSettings = saveRes.printer;
      setMsg(msgEl, 'Saqlandi.', 'ok');
      showReceiptPreview(true);
    });

    // Mijoz chekining sarlavhasi — avtomatik yasaladi va shu yerda ko'rsatiladi
    const showReceiptPreview = async (force) => {
      const el = document.getElementById('receiptPreview');
      if (!el || !profile) return;
      const src = await ensureReceiptHeader(profile, force);
      if (src && document.body.contains(el)) {
        el.innerHTML = `<div class="receipt-preview-label">Mijoz chekining tepasi shunday chiqadi:</div><img src="${src}" alt="Chek sarlavhasi">`;
      }
    };
    showReceiptPreview(false);

    const MODE_HINTS = {
      agent: "Printer ulangan kompyuterda kichik dastur (print-agent) ishlaydi. U chekni drayversiz, chop etish oynasisiz chiqaradi — kassir, oshxona va mijoz buyurtmalari uchun.",
      rawbt: "RawBT — Android ilovasi. Chek printeriga Bluetooth, WiFi yoki USB orqali to'g'ridan-to'g'ri yuboradi."
    };
    const modeEl = document.getElementById('printerMode');
    const syncMode = () => {
      document.getElementById('printerModeHint').textContent = MODE_HINTS[modeEl.value] || '';
      const box = document.getElementById('agentBox');
      if (modeEl.value === 'agent') renderAgentBox(box, res);
      else box.innerHTML = '';
    };
    modeEl.addEventListener('change', syncMode);
    syncMode();
  }

  // Matnni nusxalash. Telegram ichida navigator.clipboard ko'pincha jimgina ishlamaydi,
  // shuning uchun avval eski, lekin hamma joyda ishlaydigan execCommand usuli sinaladi.
  function copyTextToClipboard(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) return Promise.resolve();
    } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return Promise.reject(new Error('copy'));
  }

  // Agent bloki: ulanish holati, kod bilan ulash va (ixtiyoriy) qo'lda sozlash matni.
  async function renderAgentBox(box, printer) {
    const seen = printer.agentLastSeen ? new Date(printer.agentLastSeen) : null;
    const online = printer.agentOnline !== undefined ? printer.agentOnline : !!(seen && (Date.now() - seen.getTime() < 30000));
    const statusHtml = online
      ? `<span class="badge paid">● Kompyuter ulangan — chek printerdan o'zi chiqadi</span>`
      : `<span class="badge unpaid">● Kompyuter ulanmagan${seen ? ` (oxirgi: ${timeAgo(printer.agentLastSeen)})` : ''}</span>`;

    box.innerHTML = `
      ${statusHtml}
      <ol class="agent-steps">
        <li>Printer ulangan kompyuterda <b>start-agent.bat</b> ni ishga tushiring.</li>
        <li>Oynada chiqqan <b>6 xonali kodni</b> shu yerga yozing va "Ulash" ni bosing.</li>
      </ol>
      <div class="pair-row">
        <input type="text" id="agentPairCode" inputmode="numeric" autocomplete="off" maxlength="7" placeholder="123 456">
        <button class="btn" id="agentPairBtn" type="button">Ulash</button>
      </div>
      <div class="xabar" id="agentPairMsg"></div>
      <details class="agent-manual" id="agentManual">
        <summary>Qo'lda sozlash (matn orqali)</summary>
        <div id="agentManualBody"><div class="bosh">Yuklanmoqda...</div></div>
      </details>`;

    const codeEl = document.getElementById('agentPairCode');
    const msgEl = document.getElementById('agentPairMsg');
    const doPair = async () => {
      const code = codeEl.value.replace(/\D/g, '');
      if (code.length !== 6) { setMsg(msgEl, 'Kompyuterdagi oynada chiqqan 6 xonali kodni yozing.', 'err'); return; }
      const btn = document.getElementById('agentPairBtn');
      btn.disabled = true;
      setMsg(msgEl, 'Ulanmoqda...');
      const res = await apiPost('/api/print-agent-pair', { code });
      btn.disabled = false;
      if (!res.ok) { setMsg(msgEl, res.reason || "Ulab bo'lmadi.", 'err'); return; }
      setMsg(msgEl, "Ulandi! Kompyuterdagi oynada “Ulandi” yozuvi chiqadi.", 'ok');
      if (res.printer) printerSettings = res.printer;
      // Agent bir necha soniyada serverga ulanadi — holatni yangilaymiz
      setTimeout(async () => {
        const fresh = await loadPrinterSettings();
        if (fresh && document.body.contains(box)) renderAgentBox(box, fresh);
      }, 4000);
    };
    document.getElementById('agentPairBtn').addEventListener('click', doPair);
    codeEl.addEventListener('keydown', e => { if (e.key === 'Enter') doPair(); });

    document.getElementById('agentManual').addEventListener('toggle', async e => {
      if (!e.target.open) return;
      const body = document.getElementById('agentManualBody');
      const res = await apiPost('/api/print-agent-token', {});
      if (!res.ok) { body.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || "Tokenni olib bo'lmadi.")}</div>`; return; }
      const config = JSON.stringify({ server: location.origin, token: res.token, printer: 'auto', pollMs: 2000 }, null, 2);
      body.innerHTML = `
        <div class="bosh">Agent oynasi matn so'rasa, shuni joylang. Token — maxfiy kalit, uni hech kimga bermang.</div>
        <pre class="agent-config">${escapeHtml(config)}</pre>
        <div class="btn-row">
          <button class="btn ikkinchi" id="agentCopyBtn" type="button">Nusxa olish</button>
          <button class="btn ikkinchi" id="agentRegenBtn" type="button">Yangi token</button>
        </div>`;
      document.getElementById('agentCopyBtn').addEventListener('click', () => {
        copyTextToClipboard(config)
          .then(() => showPrintToast('Nusxa olindi'))
          .catch(() => alert("Nusxa olib bo'lmadi — matnni qo'lda belgilab oling."));
      });
      document.getElementById('agentRegenBtn').addEventListener('click', async () => {
        if (!confirm("Yangi token yaratilsinmi? Kompyuterdagi agent eski token bilan ishlamay qoladi va qayta ulash kerak bo'ladi.")) return;
        await apiPost('/api/print-agent-token', { regenerate: true });
        e.target.open = false;
        showPrintToast('Yangi token yaratildi');
      });
    });
  }

  async function renderOwnerPaymentCardScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">To'lov kartasi</div>
        <button class="btn ikkinchi" id="ownerCardBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <h2>${icon('card', 'icon-xs')} Mijozlar uchun karta raqami</h2>
          <div class="bosh">Mijoz buyurtma berib "Karta" to'lovini tanlaganda, shu ma'lumotlarni ko'radi va shu kartaga o'tkazadi.</div>
          <label class="field-label" style="margin-top:10px;">Karta raqami</label>
          <input type="text" id="ownerCardNumberInput" placeholder="8600 **** **** ****">
          <label class="field-label">Karta egasining F.I.Sh</label>
          <input type="text" id="ownerCardHolderInput" placeholder="Masalan: ISMOILOV FAYZULLA">
          <button class="btn" id="ownerCardSaveBtn" style="margin-top:10px;">Saqlash</button>
          <div class="xabar" id="ownerCardMsg"></div>
        </div>
      </div>
    `);
    document.getElementById('ownerCardBackBtn').addEventListener('click', () => onBack && onBack());

    const msgEl = document.getElementById('ownerCardMsg');
    const res = await apiPost('/api/owner-payment-card-get');
    if (res.ok) {
      document.getElementById('ownerCardNumberInput').value = res.card.cardNumber || '';
      document.getElementById('ownerCardHolderInput').value = res.card.cardHolder || '';
    } else {
      setMsg(msgEl, res.reason || 'Yuklab bo\'lmadi.', 'err');
    }

    document.getElementById('ownerCardSaveBtn').addEventListener('click', async () => {
      const cardNumber = document.getElementById('ownerCardNumberInput').value.trim();
      const cardHolder = document.getElementById('ownerCardHolderInput').value.trim();
      setMsg(msgEl, 'Saqlanmoqda...');
      const saveRes = await apiPost('/api/owner-payment-card-set', { cardNumber, cardHolder });
      if (saveRes.ok) {
        setMsg(msgEl, 'Saqlandi.', 'ok');
      } else {
        setMsg(msgEl, saveRes.reason || 'Xatolik yuz berdi.', 'err');
      }
    });
  }

  async function loadNotificationPrefs() {
    const card = document.getElementById('notifPrefsCard');
    if (!card) return;
    const res = await apiPost('/api/notification-prefs-get');
    const card2 = document.getElementById('notifPrefsCard');
    if (!card2) return;
    if (res.networkError) { renderNetworkErrorInline(card2, res.reason, loadNotificationPrefs); return; }
    if (!res.ok) { card2.innerHTML = `<div class="bosh">Sozlamalar yuklanmadi.</div>`; return; }
    card2.innerHTML = res.categories.map(c => `
      <label class="toggle-row" style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;">
        <span>${escapeHtml(c.label)}</span>
        <input type="checkbox" data-notif-key="${c.key}" ${res.prefs[c.key] ? 'checked' : ''}>
      </label>
    `).join('');
    card2.querySelectorAll('[data-notif-key]').forEach(cb => {
      cb.addEventListener('change', async () => {
        cb.disabled = true;
        const key = cb.getAttribute('data-notif-key');
        const saveRes = await apiPost('/api/notification-prefs-save', { prefs: { [key]: cb.checked } });
        cb.disabled = false;
        if (!saveRes.ok) { cb.checked = !cb.checked; alert(saveRes.reason || 'Saqlanmadi, qayta urinib ko\'ring.'); }
      });
    });
  }

  function subStatusLabel(status, inGrace) {
    if (status === 'active') return inGrace ? "⏳ Muhlat davrida" : '✅ Faol';
    if (status === 'pending_trial') return "🕓 Tasdiqlanishi kutilmoqda";
    if (status === 'blocked') return '⛔ Bloklangan';
    return status || '—';
  }

  async function renderOwnerSubscriptionScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">💳 Obuna</div>
        <button class="btn ikkinchi" id="subBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka" id="subStatusCard"><div class="bosh">Yuklanmoqda...</div></div>
        <div class="kartochka" id="subRequisitesCard" style="display:none;"></div>
        <div class="kartochka" id="subPlansCard" style="display:none;"></div>
        <div class="kartochka" id="subHistoryCard">
          <h2>Obuna tarixi</h2>
          <div id="subHistoryList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);
    document.getElementById('subBackBtn').addEventListener('click', () => onBack && onBack());
    await loadOwnerSubscriptionStatus(onBack);
    await loadOwnerSubscriptionHistory();
  }

  async function loadOwnerSubscriptionHistory() {
    const listEl = document.getElementById('subHistoryList');
    if (!listEl) return;
    const res = await apiPost('/api/subscription-history');
    if (!res.ok) { listEl.innerHTML = `<div class="bosh">Yuklab bo'lmadi.</div>`; return; }
    if (!res.history || !res.history.length) {
      listEl.innerHTML = `<div class="bosh">Hali to'lov tarixi yo'q.</div>`;
      return;
    }
    listEl.innerHTML = res.history.map(h => `
      <div class="owner-item">
        <div>
          <div class="owner-id">${escapeHtml(h.planLabel || 'Obuna')}</div>
          <div class="owner-username">${new Date(h.at).toLocaleDateString('uz-UZ')}${h.days ? ` · ${h.days} kun` : ''}</div>
        </div>
        <div class="owner-id">${fmtNum(h.amount)} so'm</div>
      </div>
    `).join('');
  }

  function renderPaymentRequisitesCard(requisitesCard, requisites) {
    if (!requisitesCard) return;
    requisitesCard.style.display = '';
    requisitesCard.innerHTML = `
      <div class="section-label">To'lov rekvizitlari</div>
      <div class="profile-row"><b>Ism-familya:</b> ${escapeHtml(requisites.cardHolder)}</div>
      <div class="profile-row" style="margin-bottom:0;"><b>Karta raqami:</b></div>
      <div class="link-box" style="margin-top:6px;">
        <span id="subCardNumberText">${escapeHtml(requisites.cardNumber)}</span>
        <button id="subCopyCardBtn" type="button">${icon('clipboard', 'icon-xs')}<span>Nusxalash</span></button>
      </div>
      <div class="xabar" id="subCopyCardMsg"></div>
    `;
    const copyBtn = document.getElementById('subCopyCardBtn');
    if (copyBtn) copyBtn.addEventListener('click', () => {
      const msgEl = document.getElementById('subCopyCardMsg');
      const rawNumber = (requisites.cardNumber || '').replace(/\s+/g, '');
      const showMsg = (text, ok) => { if (msgEl) { msgEl.textContent = text; msgEl.className = 'xabar ' + (ok ? 'ok' : 'err'); } };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(rawNumber).then(() => {
          showMsg('Karta raqami nusxalandi.', true);
        }).catch(() => {
          showMsg('Nusxalab bo\'lmadi, raqamni qo\'lda ko\'chiring.', false);
        });
      } else {
        showMsg('Nusxalab bo\'lmadi, raqamni qo\'lda ko\'chiring.', false);
      }
    });
  }

  async function loadOwnerSubscriptionStatus(onBack) {
    const statusCard = document.getElementById('subStatusCard');
    const requisitesCard = document.getElementById('subRequisitesCard');
    const plansCard = document.getElementById('subPlansCard');
    if (!statusCard) return;
    const res = await apiPost('/api/subscription-status');
    if (!res.ok) {
      statusCard.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }

    const untilText = res.subscriptionUntil ? new Date(res.subscriptionUntil).toLocaleDateString('uz-UZ') : 'Muddatsiz';
    statusCard.innerHTML = `
      <div class="section-label">Joriy holat</div>
      <div class="profile-row"><b>Holat:</b> ${subStatusLabel(res.status, res.inGrace)}</div>
      <div class="profile-row"><b>Muddat:</b> ${escapeHtml(untilText)}</div>
      ${(res.daysLeft !== null && res.daysLeft !== undefined) ? `<div class="profile-row"><b>Qolgan kun:</b> ${escapeHtml(String(res.daysLeft))}</div>` : ''}
    `;

    renderPaymentRequisitesCard(requisitesCard, res.requisites);

    const req = res.pendingRequest;

    if (req && req.status === 'kutilmoqda_skrinshot') {
      plansCard.style.display = '';
      plansCard.innerHTML = `
        <div class="section-label">Tanlangan reja: ${escapeHtml(req.planLabel)} (${fmtNum(req.amount)} so'm)</div>
        ${req.tariffLabel ? `<div class="bosh">Tarif: ${escapeHtml(req.tariffLabel)}</div>` : ''}
        <div class="bosh">To'lov chekining (skrinshotning) RASMINI botning shaxsiy chatiga yuboring — administrator tekshirib tasdiqlagach, obunangiz avtomatik yangilanadi.</div>
        ${res.botUsername ? `<button class="btn ikkinchi" id="subOpenBotBtn" style="margin-top:10px;">Botni ochish</button>` : ''}
      `;
      const openBtn = document.getElementById('subOpenBotBtn');
      if (openBtn) openBtn.addEventListener('click', () => {
        if (window.Telegram && Telegram.WebApp && Telegram.WebApp.openTelegramLink) {
          Telegram.WebApp.openTelegramLink(`https://t.me/${res.botUsername}`);
        }
      });
      return;
    }

    if (req && req.status === 'kutilmoqda_tasdiq') {
      plansCard.style.display = '';
      plansCard.innerHTML = `
        <div class="section-label">🕓 Tasdiqlanishi kutilmoqda</div>
        <div class="bosh">Reja: ${escapeHtml(req.planLabel)} — ${fmtNum(req.amount)} so'm${req.tariffLabel ? ' · Tarif: ' + escapeHtml(req.tariffLabel) : ''}. Skrinshotingiz administratorga yuborildi, tasdiqlanishini kuting.</div>
      `;
      return;
    }

    plansCard.style.display = '';
    const rejectedNote = (req && req.status === 'rad_etildi')
      ? `<div class="xabar err" style="margin-bottom:10px;">Oldingi so'rovingiz (${escapeHtml(req.planLabel)}) rad etilgan. Qaytadan tarif tanlang.</div>`
      : '';
    plansCard.innerHTML = `
      <div class="section-label">Tarif tanlang</div>
      ${rejectedNote}
      <div id="subPlansList">
        ${res.plans.length ? res.plans.map(p => `
          <div class="owner-item" data-plan-row="${escapeHtml(p.id)}">
            <div>
              <div class="owner-id">${escapeHtml(p.label)}</div>
              <div class="owner-username">${fmtNum(p.price)} so'm${p.discountNote ? ' · ' + escapeHtml(p.discountNote) : ''}</div>
              ${p.tariffLabel ? `<div class="owner-username">${icon('star', 'icon-xs icon-muted')} Tarif: ${escapeHtml(p.tariffLabel)}</div>` : ''}
            </div>
            <button class="btn" data-plan-id="${escapeHtml(p.id)}" style="width:auto; min-height:36px; padding:6px 14px;">Tanlash</button>
          </div>
        `).join('') : `<div class="bosh">Hozircha obuna rejalari sozlanmagan. Administrator bilan bog'laning.</div>`}
      </div>
    `;
    const listEl = document.getElementById('subPlansList');
    if (listEl) listEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-plan-id]');
      if (!btn) return;
      const planId = btn.getAttribute('data-plan-id');
      btn.disabled = true;
      const selRes = await apiPost('/api/subscription-select-plan', { planId });
      if (!selRes.ok) {
        alert(selRes.reason || 'Xatolik yuz berdi.');
        btn.disabled = false;
        return;
      }
      await loadOwnerSubscriptionStatus(onBack);
    });
  }

  function renderOwnerHomeScreen(profile) {
    if (profile) setTimeout(() => ensureReceiptHeader(profile), 1500);

    clearAppHeader();

    ekran(`
      <div class="panel has-ko-bottom-nav ko-home-panel">
        ${koHomeHeaderHtml(0, profile.name)}
        ${koKpiGridSkeletonHtml()}
        ${koStatusBannerSkeletonHtml()}
        ${koMenuGridHtml()}
        ${koAlertsListSkeletonHtml()}
        <div class="section-label" id="koBranchesSectionLabel">${icon('users', 'icon-xs')} Filiallar</div>
        <div class="kartochka">
          <h2>Markaziy (joriy) joylashuv nomi</h2>
          <div class="bosh">Yangi filial qo'shgandan keyin, hozirgi (bosh) oshxonangizga ham nom qo'yishingiz mumkin — masalan "1-oshxona".</div>
          <input type="text" id="centralBranchNameInput" placeholder="Masalan: 1-oshxona" value="${escapeHtml(branchState.centralBranchName || '')}" style="margin-top:8px;">
          <button class="btn" id="saveCentralBranchNameBtn">Saqlash</button>
          <div class="xabar" id="centralBranchNameMsg"></div>
        </div>
        <div class="kartochka">
          <h2>Filial qo'shish</h2>
          <input type="text" id="branchNameInput" placeholder="Filial nomi (masalan: Chilonzor filiali)">
          <input type="text" id="branchAddressInput" placeholder="Manzil">
          <input type="text" id="branchPhoneInput" placeholder="Telefon (ixtiyoriy)">
          <button class="btn" id="addBranchBtn">Filial qo'shish</button>
          <div class="xabar" id="branchMsg"></div>
        </div>
        <div class="kartochka">
          <h2>Filiallar</h2>
          <div class="owner-username" id="branchLimitLabel" style="margin-bottom:6px;"></div>
          <div class="owner-list" id="branchList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="section-label">${icon('link', 'icon-xs')} Mijozlar bilan ishlash</div>
        <div class="kartochka">
          <h2>Mijozlar uchun menyu</h2>
          <div class="bosh">Mijozlar shu havola orqali chiroyli katalog-menyuni ochib, o'zlari buyurtma berishlari mumkin.</div>
          <button class="btn ikkinchi" id="getCustomerLinkBtn" style="margin-top:10px;">${icon('link', 'icon-xs')} Mijozlar havolasini olish</button>
          <div id="customerLinkWrap"></div>
          <div class="xabar" id="customerLinkMsg"></div>
        </div>
      </div>
      ${koBottomNavHtml('bosh')}
    `);

    loadKoKpiGrid(profile);
    wireKoStatusBanner(profile);
    loadKoStatusBanner(profile);
    wireKoMenuGrid(profile);
    loadKoAlertsList(profile);
    wireKoHomeHeader(profile);
    wireKoBottomNav(profile);

    document.getElementById('addBranchBtn').addEventListener('click', async () => {
      const name = document.getElementById('branchNameInput').value.trim();
      const address = document.getElementById('branchAddressInput').value.trim();
      const phone = document.getElementById('branchPhoneInput').value.trim();
      const msgEl = document.getElementById('branchMsg');
      if (!name || !address) {
        setMsg(msgEl, 'Filial nomi va manzilini kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/branch-add', { name, address, phone });
      if (res.ok) {
        setMsg(msgEl, 'Filial qo\'shildi.', 'ok');
        document.getElementById('branchNameInput').value = '';
        document.getElementById('branchAddressInput').value = '';
        document.getElementById('branchPhoneInput').value = '';
        loadBranchAndRender();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('branchList').addEventListener('click', async (e) => {
      const id = e.target.getAttribute('data-remove-branch-id');
      if (id) {
        e.target.disabled = true;
        await apiPost('/api/branch-remove', { id });
        loadBranchAndRender();
        return;
      }
      const copyBtn = e.target.closest('[data-copy-cmd]');
      if (copyBtn) {
        const cmd = copyBtn.getAttribute('data-copy-cmd');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(cmd).catch(() => {});
        }
      }
    });

    document.getElementById('saveCentralBranchNameBtn').addEventListener('click', async () => {
      const name = document.getElementById('centralBranchNameInput').value.trim();
      const msgEl = document.getElementById('centralBranchNameMsg');
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/central-branch-rename', { name });
      if (res.ok) {
        setMsg(msgEl, 'Saqlandi.', 'ok');
        branchState.centralBranchName = res.centralBranchName || null;
        loadBranchAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('getCustomerLinkBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('customerLinkMsg');
      const wrap = document.getElementById('customerLinkWrap');
      setMsg(msgEl, 'Yaratilmoqda...');
      const res = await apiPost('/api/customer-link');
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        wrap.innerHTML = '';
        return;
      }
      msgEl.textContent = '';
      wrap.innerHTML = `
        <div class="link-box">
          <span>${escapeHtml(res.link)}</span>
          <button id="copyCustomerLinkBtn">Nusxalash</button>
        </div>
        <div class="customer-link-hint">Bu havolani mijozlaringizga (masalan, ijtimoiy tarmoqlarda yoki stol ustida QR kod qilib) ulashing.</div>
      `;
      document.getElementById('copyCustomerLinkBtn').addEventListener('click', () => {
        navigator.clipboard.writeText(res.link).then(() => {
          setMsg(msgEl, 'Havola nusxalandi.', 'ok');
        }).catch(() => {
          setMsg(msgEl, 'Nusxalab bo\'lmadi, havolani qo\'lda ko\'chiring.', 'err');
        });
      });
    });

    loadBranchAndRender();
  }

  async function loadDeliveryGroupStatus() {
    const statusEl = document.getElementById('deliveryGroupStatus');
    const removeBtn = document.getElementById('removeDeliveryGroupBtn');
    if (!statusEl) return;
    const res = await apiPost('/api/delivery-group-status');
    if (res.ok && res.bound) {
      statusEl.innerHTML = `${icon('check', 'icon-xs icon-success')} Biriktirilgan: <b>${escapeHtml(res.groupTitle || 'guruh')}</b>${res.threadBound ? ' <span style="opacity:0.7;">📌 (mavzuga bog\'langan)</span>' : ''}`;
      if (removeBtn) removeBtn.classList.remove('hidden');
    } else {
      statusEl.textContent = '— Hali admin guruhi biriktirilmagan.';
      if (removeBtn) removeBtn.classList.add('hidden');
    }
  }

  async function loadKitchenGroupStatus() {
    const statusEl = document.getElementById('kitchenGroupStatus');
    const removeBtn = document.getElementById('removeKitchenGroupBtn');
    if (!statusEl) return;
    const res = await apiPost('/api/kitchen-group-status');
    if (res.ok && res.bound) {
      statusEl.innerHTML = `${icon('check', 'icon-xs icon-success')} Biriktirilgan: <b>${escapeHtml(res.groupTitle || 'guruh')}</b>${res.threadBound ? ' <span style="opacity:0.7;">📌 (mavzuga bog\'langan)</span>' : ''}`;
      if (removeBtn) removeBtn.classList.remove('hidden');
    } else {
      statusEl.textContent = '— Hali Oshpazlar guruhi biriktirilmagan.';
      if (removeBtn) removeBtn.classList.add('hidden');
    }
  }

  let ownerCategoriesCache = [];

  function categoryListHtml(categories) {
    if (!categories || !categories.length) return `<div class="bosh">Hali bo'lim qo'shilmagan.</div>`;
    return categories.map((c, i) => `
      <div class="owner-item">
        <div class="owner-id">${escapeHtml(c.name)}</div>
        <div class="owner-actions">
          <button data-cat-up="${escapeHtml(c.id)}" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button data-cat-down="${escapeHtml(c.id)}" ${i === categories.length - 1 ? 'disabled' : ''}>↓</button>
          <button data-remove-cat-id="${escapeHtml(c.id)}">O'chirish</button>
        </div>
      </div>
    `).join('');
  }

  async function moveCategory(id, direction) {
    const ids = ownerCategoriesCache.map(c => c.id);
    const idx = ids.indexOf(id);
    const swapWith = idx + direction;
    if (idx < 0 || swapWith < 0 || swapWith >= ids.length) return;
    const tmp = ids[idx];
    ids[idx] = ids[swapWith];
    ids[swapWith] = tmp;
    await apiPost('/api/category-reorder', { orderedIds: ids });
    loadCategoriesAndRender();
  }

  async function loadCategoriesAndRender(branchId) {
    const listEl = document.getElementById('categoryList');
    const selectEl = document.getElementById('menuCategoryInput');
    if (!listEl && !selectEl) return;
    const res = await apiPost('/api/category-list', { branchId: branchId || null });
    ownerCategoriesCache = (res.ok && Array.isArray(res.categories)) ? res.categories : [];

    if (listEl) {
      listEl.innerHTML = categoryListHtml(ownerCategoriesCache);
      listEl.querySelectorAll('[data-remove-cat-id]').forEach(btn => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          await apiPost('/api/category-remove', { id: btn.getAttribute('data-remove-cat-id') });
          loadCategoriesAndRender();
        });
      });
      listEl.querySelectorAll('[data-cat-up]').forEach(btn => {
        btn.addEventListener('click', () => moveCategory(btn.getAttribute('data-cat-up'), -1));
      });
      listEl.querySelectorAll('[data-cat-down]').forEach(btn => {
        btn.addEventListener('click', () => moveCategory(btn.getAttribute('data-cat-down'), 1));
      });
    }

    if (selectEl) {
      const prevVal = selectEl.value;
      selectEl.innerHTML = '<option value="">— Bo\'lim tanlanmagan —</option>' +
        ownerCategoriesCache.map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
      selectEl.value = prevVal;
    }
  }

  function promoListHtml(promotions) {
    if (!promotions || !promotions.length) return `<div class="bosh">Hali aksiya qo'shilmagan.</div>`;
    return promotions.map(p => `
      <div class="owner-item" style="align-items:flex-start;">
        <div>
          <div class="owner-id">${escapeHtml(p.title)} — ${p.discountPercent}%</div>
          ${p.description ? `<div class="owner-username">${escapeHtml(p.description)}</div>` : ''}
          ${p.minTotal ? `<div class="owner-username">Min: ${fmtNum(p.minTotal)} so'm</div>` : ''}
        </div>
        <div class="owner-actions">
          <span class="badge ${p.active ? 'paid' : 'unpaid'}">${p.active ? 'Faol' : 'Nofaol'}</span>
          <button data-toggle-promo-id="${escapeHtml(p.id)}">${p.active ? 'To\'xtatish' : 'Yoqish'}</button>
          <button data-remove-promo-id="${escapeHtml(p.id)}">O'chirish</button>
        </div>
      </div>
    `).join('');
  }

  async function loadPromoAndRender() {
    const listEl = document.getElementById('promoList');
    if (!listEl) return;
    const res = await apiPost('/api/promo-list');
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, loadPromoAndRender); return; }
    listEl.innerHTML = promoListHtml(res.ok ? res.promotions : []);
  }

  const BANNER_WEEKDAY_LABELS = { 0: 'Har yakshanba', 1: 'Har dushanba', 2: 'Har seshanba', 3: 'Har chorshanba', 4: 'Har payshanba', 5: 'Har juma', 6: 'Har shanba' };

  function bannerListHtml(banners) {
    if (!banners || !banners.length) return `<div class="bosh">Hali banner qo'shilmagan.</div>`;
    return banners.map(b => `
      <div class="owner-item" style="align-items:flex-start;">
        <img src="${escapeHtml(b.imageUrl)}" alt="" style="width:56px; height:56px; border-radius:10px; object-fit:cover; flex-shrink:0; margin-right:10px;" onerror="this.style.visibility='hidden'">
        <div style="flex:1; min-width:0;">
          <div class="owner-id">${escapeHtml(b.title || "(sarlavhasiz)")}</div>
          ${b.link ? `<div class="owner-username">${escapeHtml(b.link)}</div>` : ''}
          ${(b.startAt || b.endAt) ? `<div class="owner-username">${b.startAt ? new Date(b.startAt).toLocaleDateString('uz-UZ') : '...'} — ${b.endAt ? new Date(b.endAt).toLocaleDateString('uz-UZ') : '...'}</div>` : ''}
          ${(b.weeklyDay !== null && b.weeklyDay !== undefined) ? `<div class="owner-username">🔁 ${BANNER_WEEKDAY_LABELS[b.weeklyDay] || ''}</div>` : ''}
        </div>
        <div class="owner-actions">
          <span class="badge ${b.active ? 'paid' : 'unpaid'}">${b.active ? 'Faol' : 'Nofaol'}</span>
          <button data-toggle-banner-id="${escapeHtml(b.id)}">${b.active ? 'To\'xtatish' : 'Yoqish'}</button>
          <button data-remove-banner-id="${escapeHtml(b.id)}">O'chirish</button>
        </div>
      </div>
    `).join('');
  }

  async function loadBannerAndRender() {
    const listEl = document.getElementById('bannerList');
    if (!listEl) return;
    const res = await apiPost('/api/banner-list');
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, loadBannerAndRender); return; }
    listEl.innerHTML = bannerListHtml(res.ok ? res.banners : []);
  }

  function fridayBannerStatusHtml(banner) {
    if (!banner) return `<div class="bosh">Hali juma banneri qo'shilmagan.</div>`;
    return `
      <div class="owner-item" style="align-items:flex-start;">
        <img src="${escapeHtml(banner.imageUrl)}" alt="" style="width:56px; height:56px; border-radius:10px; object-fit:cover; flex-shrink:0; margin-right:10px;" onerror="this.style.visibility='hidden'">
        <div style="flex:1; min-width:0;">
          <div class="owner-id">${escapeHtml(banner.title || "(sarlavhasiz)")}</div>
          ${banner.link ? `<div class="owner-username">${escapeHtml(banner.link)}</div>` : ''}
          <div class="owner-username">🔁 Har juma</div>
        </div>
        <div class="owner-actions">
          <span class="badge ${banner.active !== false ? 'paid' : 'unpaid'}">${banner.active !== false ? 'Faol' : 'Nofaol'}</span>
          <button data-toggle-friday-banner>${banner.active !== false ? "To'xtatish" : 'Yoqish'}</button>
          <button data-remove-friday-banner>O'chirish</button>
        </div>
      </div>
    `;
  }

  async function loadFridayBannerAndRender() {
    const listEl = document.getElementById('fridayBannerStatus');
    if (!listEl) return;
    const res = await apiPost('/api/friday-banner-get');
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, loadFridayBannerAndRender); return; }
    listEl.innerHTML = fridayBannerStatusHtml(res.ok ? res.banner : null);
  }

  async function loadBonusSettingsAndRender() {
    const enabledEl = document.getElementById('bonusEnabledInput');
    if (!enabledEl) return;
    const res = await apiPost('/api/bonus-settings-get');
    const settings = res.ok ? res.settings : { enabled: false, earnPercent: 5 };
    enabledEl.checked = !!settings.enabled;
    document.getElementById('bonusPercentInput').value = settings.earnPercent || '';
  }

  async function loadStaffAndRender() {
    const listEl = document.getElementById('staffList');
    if (!listEl) return;
    const res = await apiPost('/api/staff-list');
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, loadStaffAndRender); return; }
    listEl.innerHTML = staffListHtml(res.ok ? res.staff : []);
  }

  // Taomdagi barcha retseptlar: har narxniki alohida bo'lsa — hammasi
  function dishRecipes(m) {
    const own = (m.prices || []).map(p => p.recipe).filter(r => r && r.length);
    return own.length ? own : (m.recipe && m.recipe.length ? [m.recipe] : []);
  }
  function recipeStateHtml(m) {
    const list = dishRecipes(m);
    if (!list.length) return '';
    const total = (m.prices || []).length;
    if (total && list.length < total && !(m.recipe && m.recipe.length)) return ` · retsept: ${list.length}/${total} narxda`;
    return list.some(r => r.some(x => !(x.qty > 0))) ? ' · retsept: miqdorlari to\'liq emas' : ` · retsept ${icon('check', 'icon-xs icon-success')}`;
  }

  function ownerMenuListHtml(menu) {
    if (!menu || !menu.length) return `<div class="bosh">Menyu hali bo'sh.</div>`;
    return menu.map(m => `
      <div class="menu-item">
        <div>
          <div class="m-name">${escapeHtml(m.name)} ${m.available === false ? '<span class="badge unpaid">Nofaol</span>' : ''}</div>
          ${m.category ? `<div class="m-cat">${escapeHtml(m.category)}</div>` : ''}
          <div class="m-price">${Array.isArray(m.prices) && m.prices.length ? m.prices.map((p, idx) => `${escapeHtml(variantLabel(p, idx))}: ${fmtNum(p.price)} so'm`).join(' · ') : `${fmtNum(m.price)} so'm`}${m.directStockId ? ` · to'g'ridan sklad ${icon('check', 'icon-xs icon-success')}` : recipeStateHtml(m)}</div>
          ${m.directStockId ? '' : (m.prepMinutes || m.prepMinutesAuto
            ? `<div class="m-cat">⏱ ${fmtNum(m.prepMinutes || m.prepMinutesAuto)} daq tayyorlanadi</div>`
            : `<div class="m-cat" style="color:#B26A00;">⏱ Tayyorlanish vaqti belgilanmagan</div>`)}
        </div>
        <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
          <button data-edit-menu-id="${escapeHtml(m.id)}" class="row-action-btn brand">Tahrirlash</button>
          ${m.directStockId ? '' : `<button data-recipe-menu-id="${escapeHtml(m.id)}" class="row-action-btn brand">Retsept</button>`}
          <button data-toggle-avail-id="${escapeHtml(m.id)}" class="row-action-btn brand">${m.available === false ? 'Faollashtirish' : 'Yashirish'}</button>
          <button data-remove-menu-id="${escapeHtml(m.id)}" class="row-action-btn danger">O'chirish</button>
        </div>
      </div>
    `).join('');
  }

  function priceOptionRowHtml(label, price) {
    return `
      <div class="price-option-row" style="display:flex; gap:6px; margin-top:6px;">
        <input type="text" class="price-option-label" placeholder="Nomi (masalan: Katta)" value="${escapeHtml(label || '')}" style="flex:1;">
        <input type="text" class="price-option-price" placeholder="Narx" inputmode="numeric" value="${escapeHtml(price != null ? String(price) : '')}" style="width:110px;">
        <button type="button" class="row-action-btn price-option-remove-btn">✕</button>
      </div>
    `;
  }

  function attachPriceOptionsHandlers(containerId, addBtnId) {
    const container = document.getElementById(containerId);
    document.getElementById(addBtnId).addEventListener('click', () => {
      container.insertAdjacentHTML('beforeend', priceOptionRowHtml('', ''));
    });
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('.price-option-remove-btn');
      if (!btn) return;
      btn.closest('.price-option-row').remove();
    });
  }

  // Konteynerdagi to'ldirilgan narx variant qatorlarini yig'ib qaytaradi.
  // Bo'sh bo'lsa — [], noto'g'ri bo'lsa — null (xatolik bor degani).
  function variantLabel(p, idx) {
    return p.label ? p.label : `${idx + 1}-narx`;
  }

  function collectPriceOptions(containerId) {
    const rows = document.querySelectorAll(`#${containerId} .price-option-row`);
    const list = [];
    for (const row of rows) {
      const label = row.querySelector('.price-option-label').value.trim();
      const price = row.querySelector('.price-option-price').value.trim();
      if (!label && !price) continue;
      if (!price || !/^\d+$/.test(price) || parseInt(price, 10) <= 0) return null;
      list.push({ label, price: parseInt(price, 10) });
    }
    return list;
  }

  function menuAddSectionHtml() {
    return `
      <div class="kartochka">
        <h2>Menyu</h2>
        <div id="menuList"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
      <div class="section-label">${icon('restaurant', 'icon-xs')} Menyu</div>
      <div class="kartochka">
        <h2>Menyuga taom qo'shish</h2>
        <input type="text" id="menuNameInput" placeholder="Taom nomi">
        <input type="text" id="menuPriceInput" placeholder="Narxi (so'm) — bitta narx bo'lsa" inputmode="numeric">
        <label class="field-label" style="margin-top:10px;">Bir nechta narx (masalan: Kichik / Katta) — ixtiyoriy</label>
        <div class="staff-hint">Bo'lsa, yuqoridagi yakka narx o'rniga shu variantlar ishlatiladi va mijoz tanlab buyurtma beradi.</div>
        <div id="menuPriceOptionsAdd"></div>
        <button type="button" class="row-action-btn" id="addPriceOptionAddBtn" style="margin-top:6px;">+ Narx varianti qo'shish</button>
        <label class="field-label">Bo'lim (ixtiyoriy)</label>
        <select id="menuCategoryInput"><option value="">— Bo'lim tanlanmagan —</option></select>
        <label class="field-label">Tayyorlanish vaqti, daqiqa (oshxona taymeri uchun)</label>
        <input type="text" id="menuPrepInput" placeholder="Masalan: 10 — ichimlik bo'lsa bo'sh qoldiring" inputmode="decimal">
        <textarea id="menuDescriptionInput" placeholder="Tavsif (ixtiyoriy, mijozlar menyusida ko'rinadi)"></textarea>
        <input type="file" id="menuImageFileInput" accept="image/*" style="margin-top:8px;">
        <div class="staff-hint" style="margin-top:4px;">Rasmni telefon galereyasidan tanlang (ixtiyoriy)</div>
        <img id="menuImagePreview" class="logo-preview" style="display:none; width:120px; height:120px; margin-top:8px;">
        <input type="hidden" id="menuImageInput">

        <label class="field-label" style="margin-top:10px;">Turi</label>
        <select id="menuTypeInput">
          <option value="recipe">Tayyorlanadigan (retsept keyinroq belgilanadi)</option>
          <option value="direct">To'g'ridan skladdan (masalan: shishada suv)</option>
        </select>
        <div id="menuDirectStockWrap" class="hidden" style="margin-top:8px;">
          <label class="field-label">Sklad mahsuloti</label>
          <select id="menuDirectStockInput"><option value="">Yuklanmoqda...</option></select>
        </div>

        <button class="btn" id="addMenuBtn" style="margin-top:10px;">Qo'shish</button>
        <div class="xabar" id="menuMsg"></div>
      </div>
    `;
  }

  function attachMenuAddSectionHandlers() {
    document.getElementById('menuImageFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const msgEl = document.getElementById('menuMsg');
      const preview = document.getElementById('menuImagePreview');
      if (!file) return;
      try {
        const dataUrl = await readImageFileAsCompressedDataUrl(file);
        document.getElementById('menuImageInput').value = dataUrl || '';
        preview.src = dataUrl;
        preview.style.display = 'block';
      } catch (err) {
        setMsg(msgEl, err.message || 'Rasmni yuklab bo\'lmadi.', 'err');
        e.target.value = '';
      }
    });

    document.getElementById('menuTypeInput').addEventListener('change', (e) => {
      const wrap = document.getElementById('menuDirectStockWrap');
      const isDirect = e.target.value === 'direct';
      wrap.classList.toggle('hidden', !isDirect);
      if (isDirect) loadMenuDirectStockOptions();
    });

    attachPriceOptionsHandlers('menuPriceOptionsAdd', 'addPriceOptionAddBtn');

    document.getElementById('addMenuBtn').addEventListener('click', async () => {
      const name = document.getElementById('menuNameInput').value.trim();
      const price = document.getElementById('menuPriceInput').value.trim();
      const category = document.getElementById('menuCategoryInput').value.trim();
      const description = document.getElementById('menuDescriptionInput').value.trim();
      const prepMinutes = document.getElementById('menuPrepInput').value.trim();
      const imageUrl = document.getElementById('menuImageInput').value.trim();
      const menuType = document.getElementById('menuTypeInput').value;
      const directStockId = menuType === 'direct' ? document.getElementById('menuDirectStockInput').value : '';
      const msgEl = document.getElementById('menuMsg');
      const priceOptions = collectPriceOptions('menuPriceOptionsAdd');
      if (priceOptions === null) {
        setMsg(msgEl, 'Narx variantlarini to\'g\'ri kiriting (nomi va narxi).', 'err');
        return;
      }
      if (priceOptions.length === 1) {
        setMsg(msgEl, 'Kamida 2 ta narx variantini kiriting yoki bittasini o\'chirib, yakka narxdan foydalaning.', 'err');
        return;
      }
      if (!priceOptions.length && (!name || !price || !/^\d+$/.test(price) || parseInt(price, 10) <= 0)) {
        setMsg(msgEl, 'Taom nomi va to\'g\'ri narx kiriting.', 'err');
        return;
      }
      if (!name) {
        setMsg(msgEl, 'Taom nomini kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/menu-add', { name, price, prices: priceOptions, category, description, prepMinutes, imageUrl, directStockId, branchId: currentStockBranchId });
      if (res.ok) {
        setMsg(msgEl, 'Qo\'shildi.', 'ok');
        document.getElementById('menuNameInput').value = '';
        document.getElementById('menuPriceInput').value = '';
        document.getElementById('menuPriceOptionsAdd').innerHTML = '';
        document.getElementById('menuCategoryInput').value = '';
        document.getElementById('menuDescriptionInput').value = '';
        document.getElementById('menuPrepInput').value = '';
        document.getElementById('menuImageInput').value = '';
        document.getElementById('menuImageFileInput').value = '';
        document.getElementById('menuImagePreview').style.display = 'none';
        document.getElementById('menuTypeInput').value = 'recipe';
        document.getElementById('menuDirectStockWrap').classList.add('hidden');
        loadMenuAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    loadCategoriesAndRender(currentStockBranchId);
    loadMenuAndRender();
  }

  async function loadMenuAndRender() {
    const listEl = document.getElementById('menuList');
    if (!listEl) return;
    const res = await apiPost('/api/menu-list', { branchId: currentStockBranchId });
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, loadMenuAndRender); return; }
    const menu = res.ok ? res.menu : [];
    listEl.innerHTML = ownerMenuListHtml(menu);
    listEl.querySelectorAll('[data-remove-menu-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await apiPost('/api/menu-remove', { id: btn.getAttribute('data-remove-menu-id'), branchId: currentStockBranchId });
        loadMenuAndRender();
      });
    });
    listEl.querySelectorAll('[data-edit-menu-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-menu-id');
        const menuItem = menu.find(m => m.id === id);
        if (menuItem) renderMenuItemEditOverlay(menuItem);
      });
    });
    listEl.querySelectorAll('[data-recipe-menu-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-recipe-menu-id');
        const menuItem = menu.find(m => m.id === id);
        if (menuItem) openRecipeEditor(menuItem);
      });
    });
    listEl.querySelectorAll('[data-toggle-avail-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-toggle-avail-id');
        const menuItem = menu.find(m => m.id === id);
        btn.disabled = true;
        await apiPost('/api/menu-update', { id, available: menuItem ? menuItem.available === false : true, branchId: currentStockBranchId });
        loadMenuAndRender();
      });
    });
  }

  function renderStaffRolePicker(data) {
    clearAppHeader();
    applyBrandColor(data.ownerBrandColor);
    const restaurantName = data.ownerRestaurantName || 'Oshxona';
    const logoHtml = data.ownerLogoUrl
      ? `<img src="${escapeHtml(data.ownerLogoUrl)}" alt="" style="width:72px; height:72px; border-radius:50%; object-fit:cover; margin:0 auto 14px; display:block;">`
      : `<div style="width:72px; height:72px; margin:0 auto 14px; border-radius:50%; background:var(--brand-primary-light); display:flex; align-items:center; justify-content:center;">${icon('restaurant', 'icon-lg')}</div>`;
    ekran(`
      <div class="panel" style="text-align:center;">
        ${logoHtml}
        <div class="salom">Xush kelibsiz!</div>
        <div class="bosh" style="text-align:center;">
          <b>${escapeHtml(restaurantName)}</b> jamoasidasiz. Sizga bir nechta vakolat berilgan — qaysi bo'limda ishlaysiz?
        </div>
        <div class="kartochka" style="text-align:left; margin-top:14px;">
          ${data.roles.map(r => `
            <button type="button" class="btn ikkinchi role-pick-btn" data-role="${escapeHtml(r)}" style="width:100%; margin-bottom:8px; justify-content:flex-start; gap:10px;">
              ${icon(ROLE_ICONS[r] || 'user', 'icon-xs')}<span>${escapeHtml(ROLE_LABELS[r] || r)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `);
    document.querySelectorAll('.role-pick-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const chosenRole = btn.getAttribute('data-role');
        const key = staffChosenRoleKey();
        if (key) localStorage.setItem(key, chosenRole);
        renderStaffScreen(chosenRole, ROLE_LABELS[chosenRole] || chosenRole, data.ownerRestaurantName, data.ownerLogoUrl, data.ownerBrandColor, data.roles);
      });
    });
  }

  function renderStaffScreen(role, roleLabel, restaurantName, logoUrl, brandColor, roles) {
    applyBrandColor(brandColor);

    const multiRole = Array.isArray(roles) && roles.length > 1;
    setAppHeader(logoUrl, restaurantName, roleLabel, multiRole ? staffRoleSwitchHandler : null);
    if (role === 'kassir') {
      renderCashierScreen(restaurantName);
      return;
    }
    ekran(`
      <div class="panel" style="text-align:center;">
        <div class="salom">Salom!</div>
        <div class="kartochka">
          <div class="bosh" style="text-align:center; font-size:15px;">
            Siz <b>${escapeHtml(restaurantName || 'oshxona')}</b> jamoasida
          </div>
          <div style="text-align:center; margin-top:10px;">
            <span class="role-badge" style="font-size:14px; padding:8px 16px;">${escapeHtml(roleLabel)}</span>
          </div>
          <div class="bosh" style="text-align:center; margin-top:14px;">
            Sizning ish bo'limingiz tez orada shu yerga qo'shiladi.
          </div>
        </div>
      </div>
    `);
  }

  function staffRoleSwitchHandler() {
    const key = staffChosenRoleKey();
    if (key) localStorage.removeItem(key);
    bootstrapApp();
  }

  let myStatsState = { period: 'today' };

  function myStatsPeriodLabel(period) {
    return { today: 'Smena', week: 'Bu hafta', month: 'Bu oy', all: 'Hammasi' }[period] || period;
  }

  function myStatsBodyHtml(stats) {
    const blocks = [];
    if (stats.kassir) {
      blocks.push(`
        <div class="kartochka">
          <h2>Yaratgan buyurtmalarim</h2>
          <div class="profile-row"><b>Soni:</b> ${stats.kassir.orderCount} ta</div>
          <div class="profile-row"><b>Jami summa:</b> ${cfFormatSum(stats.kassir.totalAmount)}</div>
        </div>
      `);
    }
    if (stats.oshpaz) {
      blocks.push(`
        <div class="kartochka">
          <h2>Tayyorlagan buyurtmalarim</h2>
          <div class="profile-row"><b>Soni:</b> ${stats.oshpaz.orderCount} ta</div>
        </div>
      `);
    }
    if (stats.dostavka) {
      blocks.push(`
        <div class="kartochka">
          <h2>Yetkazgan buyurtmalarim</h2>
          <div class="profile-row"><b>Soni:</b> ${stats.dostavka.orderCount} ta</div>
          <div class="profile-row"><b>Jami pul:</b> ${cfFormatSum(stats.dostavka.totalAmount)}</div>
          <div class="profile-row"><b>Komissiyam:</b> ${cfFormatSum(stats.dostavka.commission)}</div>
        </div>
      `);
    }
    if (stats.sklad) {
      blocks.push(`
        <div class="kartochka">
          <h2>Sklad harakatlarim</h2>
          <div class="profile-row"><b>Jami:</b> ${stats.sklad.movementCount} ta</div>
          <div class="profile-row"><b>Kirim:</b> ${stats.sklad.kirimCount} ta</div>
          <div class="profile-row"><b>Chiqim:</b> ${stats.sklad.chiqimCount} ta</div>
        </div>
      `);
    }
    if (!blocks.length) return `<div class="bosh">Hozircha statistika yo'q.</div>`;
    return blocks.join('');
  }

  function renderMyStatsScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Statistikam</div>
        <button class="btn ikkinchi" id="msBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="tab-row">
          <div class="tab-opt ${myStatsState.period === 'today' ? 'selected' : ''}" data-ms-period="today">Smena</div>
          <div class="tab-opt ${myStatsState.period === 'week' ? 'selected' : ''}" data-ms-period="week">Hafta</div>
          <div class="tab-opt ${myStatsState.period === 'month' ? 'selected' : ''}" data-ms-period="month">Oy</div>
        </div>
        <div id="msBody"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);

    document.getElementById('msBackBtn').addEventListener('click', () => { stopOrdersPolling(); onBack && onBack(); });
    document.querySelector('.tab-row').addEventListener('click', (e) => {
      const p = e.target.getAttribute('data-ms-period');
      if (!p || p === myStatsState.period) return;
      myStatsState.period = p;
      renderMyStatsScreen(onBack);
    });

    loadMyStats();
  }

  async function loadMyStats() {
    const bodyEl = document.getElementById('msBody');
    if (!bodyEl) return;
    const res = await apiPost('/api/my-stats', { period: myStatsState.period });
    if (res.networkError) { renderNetworkErrorInline(bodyEl, res.reason, () => loadMyStats()); return; }
    if (!res.ok) {
      bodyEl.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    bodyEl.innerHTML = myStatsBodyHtml(res.stats);
  }

  const ORDER_TYPE_LABELS = { olib_ketish: 'Olib ketish', dostavka: 'Dostavka', zal: 'Zal', tashqari: 'Tashqari' };
  // Mijozning bot ichidagi buyurtma oynasida "Zal" turi ko'rsatilmaydi —
  // bu tur faqat kassir/ega tomonidan zalda o'tirgan mijoz uchun yaratiladi.
  const CUSTOMER_ORDER_TYPE_LABELS = { olib_ketish: 'Olib ketish', dostavka: 'Dostavka' };
  const PAYMENT_TYPE_LABELS = { naqd: 'Naqd', karta: 'Karta', click: 'Click', dostavka_orqali: "Naqd" };

  function visiblePaymentTypeEntries(orderType) {
    return Object.entries(PAYMENT_TYPE_LABELS).filter(([k]) => {
      if (k === 'dostavka_orqali' && customerState.cardOnlyRestricted) return false;
      if (orderType === 'dostavka') return k !== 'naqd';
      return k !== 'dostavka_orqali';
    });
  }

  function ensureValidPaymentType(state) {
    const visibleKeys = visiblePaymentTypeEntries(state.orderType).map(([k]) => k);
    if (!visibleKeys.includes(state.paymentType)) {
      state.paymentType = 'karta';
    }
  }

  let cashierState = {
    menu: [], cart: {}, orderType: 'olib_ketish', paymentType: 'naqd', tab: 'yaratish', lastOrderRequestId: null, comment: '',
    // Mavjud buyurtmani tahrirlash rejimi uchun: null bo'lsa - yangi buyurtma yaratish rejimi.
    editingOrderId: null, editingOrderNumber: null, editingComboItems: null, editingReturn: null,
    // Egasi "Kassir paneli"ni o'zi sinab ko'rganda qaysi filial nomidan
    // buyurtma yaratayotganini tanlashi uchun (oddiy kassir uchun bu har doim
    // null qoladi va e'tiborga olinmaydi — server ctx.branchId'dan foydalanadi).
    role: null, branches: [], branchId: null
  };

  function cashierCartTotal() {
    return Object.entries(cashierState.cart).reduce((sum, [key, qty]) => sum + (qty || 0) * menuItemPriceForCartKey(cashierState.menu, key), 0);
  }

  // Savatga "+" bosib qo'shilgan mahsulotlar ro'yxati — pastdagi bekitilmas
  // savat panelida darhol ko'rinadi, har birini "✕" bilan bekor qilsa bo'ladi.
  function cashierCartItemsHtml() {
    const entries = Object.entries(cashierState.cart).filter(([, qty]) => qty > 0);
    if (!entries.length) return '';
    return `
      <div class="cart-items-list">
        ${entries.map(([key, qty]) => `
          <div class="cart-item-row">
            <span class="cart-item-name">${escapeHtml(menuItemNameForCartKey(cashierState.menu, key))} × ${qty}</span>
            <span class="cart-item-price">${fmtNum((menuItemPriceForCartKey(cashierState.menu, key) || 0) * qty)} so'm</span>
            <button type="button" class="cart-item-remove" data-cart-remove="${escapeHtml(key)}" aria-label="Bekor qilish">✕</button>
          </div>
        `).join('')}
      </div>
    `;
  }

  function cashierTabRowHtml() {
    return `
      <div class="tab-row">
        <div class="tab-opt ${cashierState.tab === 'yaratish' ? 'selected' : ''}" data-cashier-tab="yaratish">Yangi buyurtma</div>
        <div class="tab-opt ${cashierState.tab === 'holat' ? 'selected' : ''}" data-cashier-tab="holat">Buyurtmalar holati</div>
        <div class="tab-opt ${cashierState.tab === 'statistika' ? 'selected' : ''}" data-cashier-tab="statistika">Statistikam</div>
      </div>
    `;
  }

  // Zakazni otkaz qilish: sabab so'raladi, oshxona guruhiga xabar boradi.
  function openRejectOrderModal(restaurantName, onBack) {
    const label = cashierState.editingOrderNumber ? ' #' + cashierState.editingOrderNumber : '';
    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px;">
        <h3>Zakaz${escapeHtml(label)} otkaz qilinsinmi?</h3>
        <div class="bosh">Oshxona guruhiga xabar boradi. Hali tayyor bo'lmagan zakaz mahsulotlari skladga qaytariladi.</div>
        <textarea id="rejectReasonInput" placeholder="Sabab (majburiy), masalan: mijoz fikridan qaytdi" style="margin-top:10px;"></textarea>
        <div class="xabar" id="rejectMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="rejectCancelBtn">Yo'q</button>
          <button class="btn xavfli" id="rejectConfirmBtn">Otkaz qilish</button>
        </div>
      </div>
    `);
    document.getElementById('rejectCancelBtn').onclick = () => overlay.remove();
    document.getElementById('rejectConfirmBtn').onclick = async () => {
      const reason = document.getElementById('rejectReasonInput').value.trim();
      const msgEl = document.getElementById('rejectMsg');
      if (!reason) { setMsg(msgEl, 'Otkaz sababini yozing.', 'err'); return; }
      const btn = document.getElementById('rejectConfirmBtn');
      btn.disabled = true;
      setMsg(msgEl, 'Yuborilmoqda...');
      const res = await apiPost('/api/cancel-order', { orderId: cashierState.editingOrderId, reason });
      if (!res.ok) { btn.disabled = false; setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err'); return; }
      overlay.remove();
      lastOrdersSnapshot = null;
      cancelEditOrder(restaurantName, onBack);
    };
  }

  function cancelEditOrder(restaurantName, onBack) {
    const returnFn = cashierState.editingReturn;
    cashierState.editingOrderId = null;
    cashierState.editingOrderNumber = null;
    cashierState.editingComboItems = null;
    cashierState.editingReturn = null;
    cashierState.cart = {};
    cashierState.comment = '';
    if (returnFn) returnFn();
    else renderCashierScreen(restaurantName, onBack);
  }

  function renderCashierScreen(restaurantName, onBack) {
    preloadPrinterSettings();
    stopOrdersPolling();
    disconnectSectionedMenuObserver('cashierCatRow');
    const isEditing = !!cashierState.editingOrderId;
    if (cashierState.tab === 'holat' && !isEditing) {
      renderCashierOrdersTab(restaurantName, onBack);
      return;
    }
    if (cashierState.tab === 'statistika' && !isEditing) {
      renderMyStatsScreen(() => { cashierState.tab = 'yaratish'; renderCashierScreen(restaurantName, onBack); });
      return;
    }
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">${escapeHtml(restaurantName || 'Kassir')}</div>
        ${isEditing ? `<div class="xabar ok" style="margin-bottom:12px;">✏️ Buyurtma${cashierState.editingOrderNumber ? ' #' + escapeHtml(String(cashierState.editingOrderNumber)) : ''} tahrirlanmoqda — mahsulot qo'shing yoki olib tashlang.</div>` : ''}
        ${isEditing ? `<button class="btn ikkinchi" id="cashierCancelEditBtn" style="margin-bottom:8px;">✕ Tahrirlashni bekor qilish</button>
        <button class="btn xavfli" id="cashierRejectOrderBtn" style="margin-bottom:12px;">❌ Zakazni otkaz qilish</button>` : (onBack ? `<button class="btn ikkinchi" id="cashierBackBtn" style="margin-bottom:12px;">← Orqaga</button>` : '')}
        ${isEditing ? '' : cashierTabRowHtml()}
        ${isEditing ? '' : shiftWidgetHtml()}
        <div id="cashierBranchBar"></div>
        <div class="bosh" id="cashierMenuHint">Taomni bosib savatga qo'shing.</div>
        <div id="cashierMenu" style="margin-top:14px;"><div class="bosh">Yuklanmoqda...</div></div>
        <div class="cart-bar">
          <div id="cashierCartItemsWrap">${cashierCartItemsHtml()}</div>
          <div class="cart-total"><span>Jami:</span><span id="cartTotalVal">${fmtNum(cashierCartTotal())} so'm</span></div>
          <button class="btn" id="cashierOpenCheckoutBtn">${isEditing ? 'Buyurtmani yangilash' : "Oshxonaga yuborish"}</button>
          <div class="xabar" id="cashierCartMsg"></div>
        </div>
      </div>
    `);

    if (isEditing) {
      document.getElementById('cashierCancelEditBtn').addEventListener('click', () => cancelEditOrder(restaurantName, onBack));
      document.getElementById('cashierRejectOrderBtn').addEventListener('click', () => openRejectOrderModal(restaurantName, onBack));
    } else if (onBack) {
      document.getElementById('cashierBackBtn').addEventListener('click', () => onBack());
    }
    if (!isEditing) {
      document.querySelector('.tab-row').addEventListener('click', (e) => {
        const t = e.target.getAttribute('data-cashier-tab');
        if (!t || t === cashierState.tab) return;
        cashierState.tab = t;
        renderCashierScreen(restaurantName, onBack);
      });
    }

    document.getElementById('cashierOpenCheckoutBtn').addEventListener('click', () => openCashierCheckoutClick(restaurantName, onBack));
    document.getElementById('cashierCartItemsWrap').addEventListener('click', (e) => {
      const key = e.target.getAttribute('data-cart-remove');
      if (!key) return;
      cashierState.cart[key] = 0;
      updateCashierQtyDisplay(key);
      updateCashierCartItemsList();
      updateCartTotal();
    });

    attachShiftWidgetHandler();
    loadShiftWidget();
    loadCashierMenu(restaurantName);
    watchCashierCartBarHeight();
  }

  // "Oshxonaga yuborish" bosilganda: savat bo'sh bo'lsa shu yerdayoq xabar
  // ko'rsatiladi; bo'lmasa — "Olib ketish/Dostavka/Zal/Tashqari",
  // "Naqd/Karta/Click" va izoh shu tugma bosilgandan KEYIN, keyingi oynada
  // (modalda) ochiladi. Savat ro'yxati esa asosiy ekranda, x bilan
  // o'chirsa bo'ladigan holda qolaveradi.
  function openCashierCheckoutClick(restaurantName, onBack) {
    const cartItems = Object.entries(cashierState.cart).filter(([, qty]) => qty > 0);
    const comboItems = cashierState.editingComboItems || [];
    const msgEl = document.getElementById('cashierCartMsg');
    if (!cartItems.length && !comboItems.length) {
      if (msgEl) { msgEl.textContent = "Savat bo'sh. Kamida bitta taom tanlang."; msgEl.className = 'xabar err'; }
      return;
    }
    if (msgEl) { msgEl.textContent = ''; msgEl.className = 'xabar'; }
    openCashierCheckoutModal(restaurantName, onBack);
  }

  function cashierCheckoutModalBodyHtml(isEditing) {
    return `
      <h3>${isEditing ? 'Buyurtmani yangilash' : 'Buyurtmani rasmiylashtirish'}</h3>
      <div class="type-row" id="orderTypeRow">
        ${Object.entries(ORDER_TYPE_LABELS).map(([k, label]) => `
          <div class="type-opt ${cashierState.orderType === k ? 'selected' : ''}" data-order-type="${k}">${label}</div>
        `).join('')}
      </div>
      <div class="type-row" id="paymentTypeRow">
        ${visiblePaymentTypeEntries(cashierState.orderType).map(([k, label]) => `
          <div class="type-opt ${cashierState.paymentType === k ? 'selected' : ''}" data-payment-type="${k}">${label}</div>
        `).join('')}
      </div>
      <textarea id="orderCommentInput" placeholder="Izoh (masalan: piyozsiz, achchiq sous ko'proq...)" rows="2">${escapeHtml(cashierState.comment || '')}</textarea>
      <div class="cart-total"><span>Jami:</span><span id="cartTotalVal">${fmtNum(cashierCartTotal())} so'm</span></div>
      <div class="xabar" id="orderMsg"></div>
      <div class="btn-row">
        <button type="button" class="btn ikkinchi" id="cashierCheckoutCloseBtn">Bekor qilish</button>
        <button type="button" class="btn" id="sendOrderBtn">${isEditing ? 'Buyurtmani yangilash' : "Oshxonaga yuborish"}</button>
      </div>
    `;
  }

  function renderCashierCheckoutModalBody(overlay, restaurantName, onBack) {
    const modalEl = overlay.querySelector('.modal');
    modalEl.innerHTML = cashierCheckoutModalBodyHtml(!!cashierState.editingOrderId);
    wireCashierCheckoutModal(overlay, restaurantName, onBack);
  }

  function wireCashierCheckoutModal(overlay, restaurantName, onBack) {
    const modalEl = overlay.querySelector('.modal');
    modalEl.querySelector('#cashierCheckoutCloseBtn').addEventListener('click', () => overlay.remove());
    modalEl.querySelector('#orderTypeRow').addEventListener('click', (e) => {
      const t = e.target.getAttribute('data-order-type');
      if (!t) return;
      cashierState.orderType = t;
      ensureValidPaymentType(cashierState);
      renderCashierCheckoutModalBody(overlay, restaurantName, onBack);
    });
    modalEl.querySelector('#paymentTypeRow').addEventListener('click', (e) => {
      const t = e.target.getAttribute('data-payment-type');
      if (!t) return;
      cashierState.paymentType = t;
      renderCashierCheckoutModalBody(overlay, restaurantName, onBack);
    });
    modalEl.querySelector('#orderCommentInput').addEventListener('input', (e) => {
      cashierState.comment = e.target.value;
    });
    modalEl.querySelector('#sendOrderBtn').addEventListener('click', () => sendCashierOrder(restaurantName, onBack, overlay));
  }

  function openCashierCheckoutModal(restaurantName, onBack) {
    const overlay = openOverlay(`<div class="modal" style="max-width:380px; max-height:85vh; overflow:auto;"></div>`);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    renderCashierCheckoutModalBody(overlay, restaurantName, onBack);
  }

  function renderCashierOrdersTab(restaurantName, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">${escapeHtml(restaurantName || 'Kassir')}</div>
        ${onBack ? `<button class="btn ikkinchi" id="cashierBackBtn" style="margin-bottom:12px;">← Orqaga</button>` : ''}
        ${cashierTabRowHtml()}
        ${shiftWidgetHtml()}
        ${soundToggleBtnHtml()}
        ${cashierStatusChipsHtml()}
        <div id="ordersBoard"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    if (onBack) {
      document.getElementById('cashierBackBtn').addEventListener('click', () => onBack());
    }
    document.querySelector('.tab-row').addEventListener('click', (e) => {
      const t = e.target.getAttribute('data-cashier-tab');
      if (!t || t === cashierState.tab) return;
      cashierState.tab = t;
      renderCashierScreen(restaurantName, onBack);
    });
    document.getElementById('cashierStatusChips').addEventListener('click', (e) => {
      const key = e.target.getAttribute('data-status-chip');
      if (!key || key === cashierStatusFilter) return;
      cashierStatusFilter = key;
      document.querySelectorAll('#cashierStatusChips [data-status-chip]').forEach(el => {
        el.classList.toggle('selected', el.getAttribute('data-status-chip') === key);
      });
      lastOrdersSnapshot = null;
      refreshOrdersBoard('kassir', restaurantName, cashierOrdersReturnFn(restaurantName, onBack));
    });
    attachSoundToggleHandler();
    attachShiftWidgetHandler();
    loadShiftWidget();
    startOrdersPolling('kassir', restaurantName, cashierOrdersReturnFn(restaurantName, onBack));
  }

  // Tahrirlashdan qaytganda (yoki bekor qilinganda) kassirning "Buyurtmalar
  // holati" bo'limiga qayta chiqib kelishi uchun.
  function cashierOrdersReturnFn(restaurantName, onBack) {
    return () => { cashierState.tab = 'holat'; renderCashierScreen(restaurantName, onBack); };
  }

  function groupMenuItems(items, categories) {
    const orderIndex = {};
    (categories || []).forEach((c, i) => { orderIndex[c.name] = i; });
    const order = [];
    const groups = {};
    items.forEach(m => {
      const cat = m.category || 'Boshqa';
      if (!groups[cat]) { groups[cat] = []; order.push(cat); }
      groups[cat].push(m);
    });
    order.sort((a, b) => {
      const ai = Object.prototype.hasOwnProperty.call(orderIndex, a) ? orderIndex[a] : Infinity;
      const bi = Object.prototype.hasOwnProperty.call(orderIndex, b) ? orderIndex[b] : Infinity;
      return ai - bi;
    });
    return { order, groups };
  }

  // ---------------------------------------------------------------------------
  // ICHIMLIKLARNI BREND BO'YICHA IXCHAMLASH (faqat ko'rinish). "Coca-Cola 0.5L",
  // "Coca-Cola 1L", "Coca-Cola 1.5L" alohida kartochka emas — bitta "Coca-Cola"
  // kartochkasi, ichida hajmlar qatori. Menyu ma'lumoti o'zgarmaydi: har qatordagi
  // +/- haqiqiy taom ID'si bilan ishlaydi, shuning uchun savat, narx va sklad
  // avvalgidek. Faqat ichimlik bo'limlarida (nomiga qarab) qo'llanadi.
  const DRINK_CATEGORY_RE = /ichimlik|ичимлик|napit|напит|drink|bever|sharbat|suv|sok|сок|choy|чай|qahva|kofe|coffee|кофе|limonad|лимонад/i;

  function brandKeyOf(name) {
    const first = String(name || '').trim().toLowerCase().split(/[\s\-‑–—_.,()/]+/).filter(Boolean)[0] || '';
    return /^\d/.test(first) ? '' : first; // raqam bilan boshlansa ("0.5 Cola") — guruhlanmaydi
  }

  // Bir brenddagi nomlarning umumiy boshi: "Fuse tea limon 0.5" + "Fuse tea shaftoli 1L" -> "Fuse tea"
  function brandTitleOf(names) {
    const words = names.map(n => String(n).trim().split(/\s+/));
    const common = [];
    for (let i = 0; i < words[0].length; i++) {
      const w = words[0][i].toLowerCase();
      if (!words.every(ws => ws[i] && ws[i].toLowerCase() === w)) break;
      common.push(words[0][i]);
    }
    while (common.length > 1 && /\d/.test(common[common.length - 1])) common.pop();
    if (common.length && !/^\d/.test(common[0])) return common.join(' ');
    return words.reduce((a, b) => (b.join(' ').length < a.join(' ').length ? b : a))[0];
  }

  function bundleBrandItems(list) {
    const byKey = new Map();
    list.forEach(m => {
      const k = brandKeyOf(m.name);
      if (!k) return;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(m);
    });
    const out = [];
    const done = new Set();
    list.forEach(m => {
      const k = brandKeyOf(m.name);
      const members = k ? byKey.get(k) : null;
      if (!members || members.length < 2) { out.push(m); return; }
      if (done.has(k)) return;
      done.add(k);
      const title = brandTitleOf(members.map(x => x.name));
      const rows = [];
      members.forEach(x => {
        let rest = String(x.name).trim();
        if (rest.toLowerCase().startsWith(title.toLowerCase())) rest = rest.slice(title.length).replace(/^[\s\-–—:,]+/, '');
        if (Array.isArray(x.prices) && x.prices.length) {
          x.prices.forEach((p, idx) => rows.push({ key: cartKeyFor(x.id, p.id), label: rest ? `${rest} · ${variantLabel(p, idx)}` : variantLabel(p, idx), price: p.price, outOfStock: !!(x.outOfStock || p.outOfStock) }));
        } else {
          rows.push({ key: x.id, label: rest || String(x.name).trim(), price: x.price, outOfStock: !!x.outOfStock });
        }
      });
      const withImg = members.find(x => x.imageUrl);
      out.push({
        brandGroup: true, id: 'brand:' + k, name: title, imageUrl: withImg ? withImg.imageUrl : null,
        rows, outOfStock: members.every(x => x.outOfStock)
      });
    });
    return out;
  }

  function brandMinPrice(g) {
    const live = g.rows.filter(r => !r.outOfStock);
    return Math.min(...(live.length ? live : g.rows).map(r => r.price));
  }

  // Kassir ekrani uchun brend kartochkasi
  function cashierBrandGroupHtml(g) {
    const thumbHtml = g.imageUrl
      ? `<img class="menu-item-thumb" src="${escapeHtml(g.imageUrl)}" onerror="this.style.display='none'">`
      : `<div class="menu-item-thumb-empty"></div>`;
    return `
      <div class="menu-item brand-group" style="flex-direction:column; align-items:stretch;${g.outOfStock ? ' opacity:0.55;' : ''}">
        <div class="menu-item-info">
          ${thumbHtml}
          <div class="m-name">${escapeHtml(g.name)} <span class="brand-count">${g.rows.length} xil</span></div>
        </div>
        <div class="price-variant-list">
          ${g.rows.map(r => r.outOfStock ? `
            <div class="price-variant-row is-out">
              <span class="price-variant-label">${escapeHtml(r.label)}</span>
              <span class="badge warning">Tugagan</span>
            </div>` : `
            <div class="price-variant-row">
              <span class="price-variant-label brand-row-text"><span>${escapeHtml(r.label)}</span><small>${fmtNum(r.price)} so'm</small></span>
              <div class="qty-controls">
                <button data-qty-minus="${escapeHtml(r.key)}">-</button>
                <span class="qty-val">${cashierState.cart[r.key] || 0}</span>
                <button data-qty-plus="${escapeHtml(r.key)}">+</button>
              </div>
            </div>`).join('')}
        </div>
      </div>
    `;
  }

  // Mijoz katalogi uchun brend kartochkasi
  function customerBrandGroupHtml(g) {
    return `
      <div class="catalog-item brand-group"${g.outOfStock ? ' style="opacity:0.55;"' : ''}>
        <div class="catalog-img-wrap">
          ${g.imageUrl ? `<img class="catalog-img" src="${escapeHtml(g.imageUrl)}" onerror="this.style.display='none'">` : `<div class="catalog-img-empty"></div>`}
        </div>
        <div class="catalog-body">
          <div class="m-name">${escapeHtml(g.name)}</div>
          <div class="catalog-desc">${g.rows.length} xil · ${fmtNum(brandMinPrice(g))} so'm dan</div>
          <div class="price-variant-list">
            ${g.rows.map(r => {
              if (r.outOfStock) {
                return `
                  <div class="price-variant-row is-out">
                    <span class="price-variant-label">${escapeHtml(r.label)}</span>
                    <span class="badge warning">Tugagan</span>
                  </div>`;
              }
              const q = customerState.cart[r.key] || 0;
              return `
                <div class="price-variant-row">
                  <span class="price-variant-label brand-row-text"><span>${escapeHtml(r.label)}</span><small>${fmtNum(r.price)} so'm</small></span>
                  ${q > 0 ? `
                    <div class="qty-controls">
                      <button data-cqty-minus="${escapeHtml(r.key)}">-</button>
                      <span class="qty-val">${q}</span>
                      <button data-cqty-plus="${escapeHtml(r.key)}">+</button>
                    </div>
                  ` : `<button type="button" class="qty-add-btn" data-cqty-plus="${escapeHtml(r.key)}">+</button>`}
                </div>`;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderSectionedMenu(items, opts) {
    if (!items.length) return `<div class="bosh">${opts.emptyText}</div>`;
    const { order, groups } = groupMenuItems(items, opts.categories);
    return order.map((cat, i) => `
      <div class="menu-section" id="${opts.sectionIdPrefix}-${i}">
        <div class="cat-heading">${escapeHtml(cat)}</div>
        <div class="${opts.itemsWrapperClass || ''}">${(DRINK_CATEGORY_RE.test(cat) ? bundleBrandItems(groups[cat]) : groups[cat]).map(opts.renderItem).join('')}</div>
      </div>
    `).join('');
  }

  function sectionedMenuTabsHtml(items, opts) {
    const { order } = groupMenuItems(items, opts.categories);
    if (order.length <= 1) return '';
    return `
      <div class="cat-row sectioned-menu-tabs" id="${opts.tabRowId}">
        ${order.map((c, i) => `<div class="cat-opt" data-section-id="${opts.sectionIdPrefix}-${i}">${escapeHtml(c)}</div>`).join('')}
      </div>
    `;
  }

  const sectionedMenuObservers = {};

  function disconnectSectionedMenuObserver(tabRowId) {
    if (sectionedMenuObservers[tabRowId]) {
      sectionedMenuObservers[tabRowId].disconnect();
      delete sectionedMenuObservers[tabRowId];
    }
  }

  function attachSectionedMenuTabHandlers(tabRowId) {
    const tabRow = document.getElementById(tabRowId);
    if (!tabRow) return;
    tabRow.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-section-id]');
      if (!opt) return;
      const targetEl = document.getElementById(opt.getAttribute('data-section-id'));
      if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function attachSectionedMenuScrollSpy(tabRowId, listElId) {
    disconnectSectionedMenuObserver(tabRowId);
    const tabRow = document.getElementById(tabRowId);
    if (!tabRow) return;
    const sections = Array.from(document.querySelectorAll('#' + listElId + ' .menu-section'));
    if (!sections.length) return;

    const setActiveTab = (sectionId) => {
      tabRow.querySelectorAll('[data-section-id]').forEach(opt => {
        const isActive = opt.getAttribute('data-section-id') === sectionId;
        opt.classList.toggle('selected', isActive);
        if (isActive) {
          // opt.scrollIntoView() ishlatilganda, tabRow "position: sticky"
          // ekani uchun ba'zi brauzerlarda butun sahifani tepaga (elementning
          // "stuck bo'lmagan" asl joyiga) aylantirib yuboradi — masalan,
          // menyuni pastga tushirganda sahifa to'satdan tepaga otilib ketardi.
          // Shu sababli faqat tabRow'ning o'zini (gorizontal) aylantiramiz,
          // butun sahifa scroll holatiga tegmaymiz.
          const rowRect = tabRow.getBoundingClientRect();
          const optRect = opt.getBoundingClientRect();
          const delta = (optRect.left + optRect.width / 2) - (rowRect.left + rowRect.width / 2);
          tabRow.scrollTo({ left: tabRow.scrollLeft + delta, behavior: 'smooth' });
        }
      });
    };
    setActiveTab(sections[0].id);

    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => { if (entry.isIntersecting) setActiveTab(entry.target.id); });
    }, { rootMargin: '-96px 0px -70% 0px', threshold: 0 });
    sections.forEach(sec => observer.observe(sec));
    sectionedMenuObservers[tabRowId] = observer;
  }

  function cashierItemRowHtml(m) {
    if (m.brandGroup) return cashierBrandGroupHtml(m);
    const hasVariants = Array.isArray(m.prices) && m.prices.length > 0;
    const qty = cashierState.cart[m.id] || 0;
    const thumbHtml = m.imageUrl
      ? `<img class="menu-item-thumb" src="${escapeHtml(m.imageUrl)}" onerror="this.style.display='none'">`
      : `<div class="menu-item-thumb-empty"></div>`;

    if (m.outOfStock) {
      return `
        <div class="menu-item" style="opacity:0.55;">
          <div class="menu-item-info">
            ${thumbHtml}
            <div>
              <div class="m-name">${escapeHtml(m.name)} <span class="badge warning">Tugagan</span></div>
              <div class="m-price">${menuPriceFromLabel(m)}</div>
            </div>
          </div>
          <div class="qty-controls">
            <button disabled>-</button>
            <span class="qty-val">0</span>
            <button disabled>+</button>
          </div>
        </div>
      `;
    }

    if (hasVariants) {
      return `
        <div class="menu-item" style="flex-direction:column; align-items:stretch;">
          <div class="menu-item-info">
            ${thumbHtml}
            <div class="m-name">${escapeHtml(m.name)}</div>
          </div>
          <div class="price-variant-list">
            ${m.prices.map((p, idx) => {
              const key = cartKeyFor(m.id, p.id);
              const vQty = cashierState.cart[key] || 0;
              if (p.outOfStock) return `<div class="price-variant-row is-out"><span class="price-variant-label">${escapeHtml(variantLabel(p, idx))} — ${fmtNum(p.price)} so'm</span><span class="badge warning">Tugagan</span></div>`;
              return `
                <div class="price-variant-row">
                  <span class="price-variant-label">${escapeHtml(variantLabel(p, idx))} — ${fmtNum(p.price)} so'm</span>
                  <div class="qty-controls">
                    <button data-qty-minus="${escapeHtml(key)}">-</button>
                    <span class="qty-val">${vQty}</span>
                    <button data-qty-plus="${escapeHtml(key)}">+</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    return `
      <div class="menu-item">
        <div class="menu-item-info">
          ${thumbHtml}
          <div>
            <div class="m-name">${escapeHtml(m.name)}</div>
            <div class="m-price">${fmtNum(m.price)} so'm</div>
          </div>
        </div>
        <div class="qty-controls">
          <button data-qty-minus="${escapeHtml(m.id)}">-</button>
          <span class="qty-val">${qty}</span>
          <button data-qty-plus="${escapeHtml(m.id)}">+</button>
        </div>
      </div>
    `;
  }

  function cashierMenuHtml() {
    return `
      ${sectionedMenuTabsHtml(cashierState.menu, { tabRowId: 'cashierCatRow', sectionIdPrefix: 'menu-section-cashier', listElId: 'cashierMenuList', categories: cashierState.categories })}
      <div id="cashierMenuList">${renderSectionedMenu(cashierState.menu, {
        sectionIdPrefix: 'menu-section-cashier',
        itemsWrapperClass: '',
        renderItem: cashierItemRowHtml,
        emptyText: "Menyu hali bo'sh. Egadan menyuga taom qo'shishni so'rang.",
        categories: cashierState.categories
      })}</div>
    `;
  }

  // Egasi "Kassir paneli"ni o'zi sinab ko'rganda (Mini App'dagi profil
  // ekranidan) qaysi filial nomidan buyurtma yaratayotganini tanlashi kerak —
  // aks holda buyurtma har doim MARKAZIY (filialsiz) hisoblanib, filialga
  // biriktirilgan guruhga hech qachon yetib bormaydi. Oddiy kassir uchun bu
  // panel ko'rsatilmaydi — server ularning o'z ctx.branchId'sidan foydalanadi.
  // Bir nechta filialda ishlaydigan xodim ham shu tugmalar bilan filialni almashtiradi
  // (faqat egasi ruxsat bergan filiallar ko'rinadi).
  function cashierBranchBarHtml() {
    if (cashierState.editingOrderId) return '';
    const all = [{ id: '', name: cashierState.centralBranchName || 'Markaziy' },
      ...(cashierState.branches || []).map(b => ({ id: b.id, name: b.name }))];
    const locs = cashierState.role === 'egasi' ? all : all.filter(l => (cashierState.allowedBranchIds || []).includes(l.id));
    if (locs.length < 2) return '';
    const cur = cashierState.branchId || '';
    return `
      <div class="bosh" style="margin-top:10px;">Filial:</div>
      <div class="tab-row branch-switch-row">
        ${locs.map(l => `<button type="button" class="tab-opt ${l.id === cur ? 'selected' : ''}" data-cashier-branch="${escapeHtml(l.id)}">${escapeHtml(l.name)}</button>`).join('')}
      </div>
    `;
  }

  // Kassir ekranida chek sozlamalari oldindan yuklanadi (avtomatik chop etish uchun kerak).
  function preloadPrinterSettings() {
    if (!printerSettings) loadPrinterSettings().catch(() => {});
  }

  // ---- Kassani ochish auditi: server talab qilsa, menyu o'rnida shu oyna chiqadi ----
  function setCashierCartVisible(visible) {
    [document.querySelector('.cart-bar'), document.getElementById('cashierMenuHint')]
      .forEach(x => { if (x) x.style.display = visible ? '' : 'none'; });
  }

  async function renderOpenAuditGate(restaurantName) {
    const el = document.getElementById('cashierMenu');
    if (!el) return;
    setCashierCartVisible(false);
    const branchId = cashierState.branchId;
    const done = () => { loadShiftWidget(); loadCashierMenu(restaurantName); };
    const call = (url, data) => apiPost(url, Object.assign({ branchId }, data));
    // Boshqa kassir topshirib bo'lgan bo'lsa — to'g'ridan menyuga
    const failed = (res, msgEl) => {
      if (res.alreadyDone) { done(); return; }
      setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
    };

    const res = await call('/api/open-audit-status');
    if (res.networkError) { renderNetworkErrorInline(el, res.reason, () => renderOpenAuditGate(restaurantName)); return; }
    if (!res.ok) {
      if (res.alreadyDone) done();
      else el.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    const items = res.items;

    function intro() {
      const started = items.some(it => it.counted);
      el.innerHTML = `
        <div class="kartochka">
          <h2>🔒 Kassa yopiq</h2>
          <div class="bosh">${res.full ? `<b>Bugun katta audit:</b> skladdagi barcha ${items.length} ta mahsulotni sanang.` : `Zakaz qabul qilishdan oldin ${items.length} ta mahsulotni sanang.`} Mijozlar ham hozir zakaz bera olmaydi.</div>
          <button class="btn" id="oaStartBtn" style="margin-top:14px;">${started ? 'Auditni davom ettirish' : 'Auditni boshlash'}</button>
          ${res.canSkip ? `<button class="btn ikkinchi" id="oaSkipBtn" style="margin-top:8px;">Bugun auditsiz ochish (faqat ega)</button>` : ''}
          <div class="xabar" id="oaMsg"></div>
        </div>`;
      document.getElementById('oaStartBtn').onclick = next;
      const skip = document.getElementById('oaSkipBtn');
      if (skip) skip.onclick = async () => {
        if (!confirm('Kassa bugun auditsiz ochilsinmi?')) return;
        skip.disabled = true;
        const r = await call('/api/open-audit-skip');
        if (r.ok) { done(); return; }
        skip.disabled = false;
        failed(r, document.getElementById('oaMsg'));
      };
    }

    function next() {
      const idx = items.findIndex(it => !it.counted);
      if (idx === -1) summary();
      else ask(idx, false);
    }

    function ask(idx, recount) {
      const it = items[idx];
      const countedN = items.filter(x => x.counted).length;
      el.innerHTML = `
        <div class="kartochka">
          <div class="bosh">${res.full ? 'Katta audit · ' : ''}${countedN + 1} / ${items.length}</div>
          <div class="stock-level-track"><div class="stock-level-fill" style="width:${Math.round(countedN / items.length * 100)}%;"></div></div>
          <h2 style="margin-top:14px;">${escapeHtml(it.name)}</h2>
          <label class="field-label" for="oaQtyInput">Hozir qancha bor? (${escapeHtml(it.unit)})</label>
          ${recount ? `<div class="xabar err" style="margin-bottom:8px;">Tizimdagi hisobga to'g'ri kelmadi. Yana bir marta sanab, sonni qayta yozing.</div>` : ''}
          <input type="text" id="oaQtyInput" inputmode="decimal" autocomplete="off" style="font-size:24px; text-align:center;">
          <div class="xabar" id="oaMsg"></div>
          <button class="btn" id="oaNextBtn">Keyingisi</button>
        </div>`;
      const input = document.getElementById('oaQtyInput');
      const btn = document.getElementById('oaNextBtn');
      const msgEl = document.getElementById('oaMsg');
      input.oninput = () => setMsg(msgEl, '');
      input.onkeydown = e => { if (e.key === 'Enter') btn.click(); };
      input.focus();
      btn.onclick = async () => {
        const val = input.value.trim().replace(',', '.');
        if (val === '' || !Number.isFinite(Number(val)) || Number(val) < 0) {
          setMsg(msgEl, 'Sonni yozing. Tugagan bo\'lsa 0 yozing.', 'err');
          return;
        }
        btn.disabled = true;
        const r = await call('/api/open-audit-count', { stockId: it.id, qty: val });
        if (!r.ok) { btn.disabled = false; failed(r, msgEl); return; }
        if (r.recount) { ask(idx, true); return; }
        it.counted = true;
        next();
      };
    }

    async function summary() {
      const r = await call('/api/open-audit-preview');
      if (!r.ok) {
        if (r.incomplete || r.networkError) { renderOpenAuditGate(restaurantName); return; }
        el.innerHTML = `<div class="xabar err" id="oaMsg"></div>`;
        failed(r, document.getElementById('oaMsg'));
        return;
      }
      el.innerHTML = `
        <div class="kartochka">
          <h2>Audit natijasi</h2>
          ${r.rows.map(x => `<div class="profile-row" style="display:flex; justify-content:space-between; gap:8px;"><span>${escapeHtml(x.name)}</span><span><b>${x.actualQty}</b> ${escapeHtml(x.unit)}${x.diff ? ` (${x.diff > 0 ? '+' : ''}${x.diff})` : ''}</span></div>`).join('')}
          ${r.needReason ? `<label class="field-label" for="oaReasonInput" style="margin-top:12px;">Farq sababi</label><textarea id="oaReasonInput" placeholder="Masalan: kecha 5 ta non kuyib ketdi"></textarea>` : ''}
          <div class="xabar" id="oaMsg"></div>
          <button class="btn" id="oaOpenBtn">Kassani ochish</button>
        </div>`;
      const btn = document.getElementById('oaOpenBtn');
      const msgEl = document.getElementById('oaMsg');
      btn.onclick = async () => {
        const reasonEl = document.getElementById('oaReasonInput');
        const reason = reasonEl ? reasonEl.value.trim() : '';
        if (r.needReason && reason.length < 3) { setMsg(msgEl, 'Farq sababini yozing.', 'err'); return; }
        btn.disabled = true;
        setMsg(msgEl, 'Yuborilmoqda...');
        const s = await call('/api/open-audit-submit', { reason });
        if (s.ok) { done(); return; }
        btn.disabled = false;
        failed(s, msgEl);
      };
    }

    intro();
  }

  async function loadCashierMenu(restaurantName) {
    const el = document.getElementById('cashierMenu');
    const res = await apiPost('/api/menu-list', { branchId: cashierState.branchId });
    if (res.networkError) { renderNetworkErrorInline(el, res.reason, () => loadCashierMenu(restaurantName)); return; }
    cashierState.menu = res.ok ? res.menu : [];
    cashierState.categories = res.ok ? (res.categories || []) : [];
    cashierState.role = res.ok ? res.role : cashierState.role;
    cashierState.branches = res.ok ? (res.branches || []) : cashierState.branches;
    if (res.ok) {
      cashierState.allowedBranchIds = res.allowedBranchIds || null;
      cashierState.centralBranchName = res.centralBranchName || null;
      if (res.role !== 'egasi') cashierState.branchId = res.branchId || null; // xodimda server hal qiladi
    }
    const auditGate = res.ok && res.openAuditRequired && !cashierState.editingOrderId;
    setCashierCartVisible(!auditGate);
    if (auditGate) {
      renderOpenAuditGate(restaurantName);
    } else {
      el.innerHTML = cashierMenuHtml();
      attachQtyHandlers(restaurantName);
      attachSectionedMenuTabHandlers('cashierCatRow');
      attachSectionedMenuScrollSpy('cashierCatRow', 'cashierMenuList');
    }
    const branchBarEl = document.getElementById('cashierBranchBar');
    if (branchBarEl) {
      branchBarEl.innerHTML = cashierBranchBarHtml();
      branchBarEl.querySelectorAll('[data-cashier-branch]').forEach(btn => btn.onclick = async () => {
        const target = btn.getAttribute('data-cashier-branch') || '';
        if (target === (cashierState.branchId || '')) return;
        const hasItems = Object.values(cashierState.cart || {}).some(q => q > 0);
        if (hasItems && !confirm('Savatdagi taomlar tozalanadi. Filialni almashtirasizmi?')) return;
        branchBarEl.querySelectorAll('[data-cashier-branch]').forEach(b => { b.disabled = true; });
        if (cashierState.role !== 'egasi') {
          const r = await apiPost('/api/switch-my-branch', { branchId: target });
          if (!r.ok) {
            alert(r.reason || 'Filialni almashtirib bo\'lmadi.');
            branchBarEl.querySelectorAll('[data-cashier-branch]').forEach(b => { b.disabled = false; });
            return;
          }
        }
        cashierState.branchId = target || null;
        cashierState.cart = {};
        if (typeof updateCashierCartItemsList === 'function') updateCashierCartItemsList();
        if (typeof updateCartTotal === 'function') updateCartTotal();
        loadCashierMenu(restaurantName);
      });
    }
  }

  function attachQtyHandlers(restaurantName) {
    const el = document.getElementById('cashierMenu');
    el.querySelectorAll('[data-qty-plus]').forEach(btn => btn.onclick = () => {
      const id = btn.getAttribute('data-qty-plus');
      cashierState.cart[id] = (cashierState.cart[id] || 0) + 1;
      updateCashierQtyDisplay(id);
      updateCashierCartItemsList();
      updateCartTotal();
    });
    el.querySelectorAll('[data-qty-minus]').forEach(btn => btn.onclick = () => {
      const id = btn.getAttribute('data-qty-minus');
      cashierState.cart[id] = Math.max(0, (cashierState.cart[id] || 0) - 1);
      updateCashierQtyDisplay(id);
      updateCashierCartItemsList();
      updateCartTotal();
    });
  }

  // Savat ro'yxatini (pastdagi bekitilmas panelda) joriy holatga moslab
  // qayta chizadi — "+"/"-" bosilganda va "✕" bilan bekor qilinganda chaqiriladi.
  function updateCashierCartItemsList() {
    const wrap = document.getElementById('cashierCartItemsWrap');
    if (wrap) wrap.innerHTML = cashierCartItemsHtml();
  }

  // Pastki savat paneli "fixed" bo'lgani uchun, uning balandligi o'zgarganda
  // (mahsulot qo'shilib-ro'chirilganda, izoh matni ko'p qatorli bo'lganda)
  // .panel pastiga xuddi shuncha bo'sh joy qo'shib turamiz — aks holda
  // panel tagidagi kontent savat paneli ostida yashirinib qolardi.
  let cashierCartBarRO = null;
  function watchCashierCartBarHeight() {
    if (cashierCartBarRO) { cashierCartBarRO.disconnect(); cashierCartBarRO = null; }
    const barEl = document.querySelector('.cart-bar');
    const panelEl = document.querySelector('.panel');
    if (!barEl || !panelEl) return;
    const sync = () => { panelEl.style.paddingBottom = (barEl.offsetHeight + 16) + 'px'; };
    sync();
    if (window.ResizeObserver) {
      cashierCartBarRO = new ResizeObserver(sync);
      cashierCartBarRO.observe(barEl);
    } else {
      window.addEventListener('resize', sync);
    }
  }

  // Miqdor +/- bosilganda BUTUN menyuni qayta chizib yubormaslik uchun — bu
  // fokusdagi tugmani yo'q qilib, brauzerni sahifa boshiga aylantirib yuborardi
  // (har bo'limni o'zgartirgach yuqoriga otilib ketish muammosi shundan edi).
  // Endi faqat tegishli miqdor yozuvi joyida yangilanadi, qolgan DOM va scroll
  // holati tegilmaydi.
  function updateCashierQtyDisplay(key) {
    const el = document.getElementById('cashierMenu');
    if (!el) return;
    const qty = cashierState.cart[key] || 0;
    el.querySelectorAll('[data-qty-plus]').forEach(btn => {
      if (btn.getAttribute('data-qty-plus') !== key) return;
      const qtyEl = btn.previousElementSibling;
      if (qtyEl && qtyEl.classList.contains('qty-val')) qtyEl.textContent = String(qty);
    });
    el.querySelectorAll('[data-qty-minus]').forEach(btn => {
      if (btn.getAttribute('data-qty-minus') !== key) return;
      const qtyEl = btn.nextElementSibling;
      if (qtyEl && qtyEl.classList.contains('qty-val')) qtyEl.textContent = String(qty);
    });
  }

  function updateCartTotal() {
    const el = document.getElementById('cartTotalVal');
    if (el) el.textContent = fmtNum(cashierCartTotal()) + " so'm";
  }

  async function sendCashierOrder(restaurantName, onBack, overlay) {
    const msgEl = document.getElementById('orderMsg');
    const sendBtn = document.getElementById('sendOrderBtn');
    const cartItems = Object.entries(cashierState.cart)
      .filter(([, qty]) => qty > 0)
      .map(([key, qty]) => {
        const { itemId, priceId } = cartKeyParts(key);
        return priceId ? { id: itemId, qty, priceId } : { id: itemId, qty };
      });
    // Tahrirlash rejimida combo'lar kassir savatida ko'rinmaydi (kassir UI faqat
    // oddiy menyu bandlarini boshqaradi) - shuning uchun ular o'zgartirilmagan
    // holda saqlanib, yangilangan buyurtmaga qaytadan qo'shiladi.
    const comboItems = (cashierState.editingComboItems || []).map(it => ({ id: it.id, qty: it.qty, isCombo: true }));
    const items = cartItems.concat(comboItems);

    if (!items.length) {
      setMsg(msgEl, 'Savat bo\'sh. Kamida bitta taom tanlang.', 'err');
      return;
    }
    if (sendBtn) sendBtn.disabled = true;

    if (cashierState.editingOrderId) {
      setMsg(msgEl, 'Yangilanmoqda...');
      const res = await apiPost('/api/edit-order', {
        orderId: cashierState.editingOrderId,
        items,
        orderType: cashierState.orderType,
        paymentType: cashierState.paymentType,
        comment: cashierState.comment,
        branchId: cashierState.branchId
      });

      if (res.ok) {
        const returnFn = cashierState.editingReturn;
        cashierState.cart = {};
        cashierState.comment = '';
        cashierState.editingOrderId = null;
        cashierState.editingOrderNumber = null;
        cashierState.editingComboItems = null;
        cashierState.editingReturn = null;
        lastOrdersSnapshot = null;
        if (overlay) overlay.remove();
        if (returnFn) {
          returnFn();
        } else {
          renderCashierScreen(restaurantName, onBack);
        }
      } else {
        if (sendBtn) sendBtn.disabled = false;
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
      return;
    }

    if (!cashierState.lastOrderRequestId) {
      cashierState.lastOrderRequestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }

    setMsg(msgEl, 'Yuborilmoqda...');
    const res = await apiPost('/api/create-order', {
      items: cartItems,
      orderType: cashierState.orderType,
      paymentType: cashierState.paymentType,
      comment: cashierState.comment,
      requestId: cashierState.lastOrderRequestId,
      branchId: cashierState.branchId
    });

    if (res.ok) {
      cashierState.cart = {};
      cashierState.comment = '';
      cashierState.lastOrderRequestId = null;
      // Yuborilgandan keyin keyingi buyurtma uchun "Olib ketish" / "Naqd"
      // standart tanlovga qaytadi (oldingi buyurtmadagi tur saqlanib qolmasin).
      cashierState.orderType = 'olib_ketish';
      cashierState.paymentType = 'naqd';
      msgEl.textContent = '';
      if (overlay) overlay.remove();
      renderCashierScreen(restaurantName, onBack);
      const topMsg = document.createElement('div');
      topMsg.className = 'xabar ok';
      topMsg.innerHTML = `${icon('check-circle', 'icon-xs icon-success')} Buyurtma yuborildi (${fmtNum(res.total)} so'm)`;
      document.querySelector('.panel').prepend(topMsg);

      // Chek: sozlamada avtomatik yoqilgan bo'lsa o'zi ochiladi, aks holda tugma orqali.
      if (res.orderId) {
        const printBtn = document.createElement('button');
        printBtn.className = 'btn ikkinchi';
        printBtn.style.marginTop = '8px';
        printBtn.textContent = '🖨 Chekni chop etish';
        printBtn.addEventListener('click', () => openReceipt(res.orderId, 'oshxona'));
        topMsg.after(printBtn);
        // Chekni server printer agentiga o'zi yuboradi — drayver/chop etish oynasi ishlatilmaydi
        if (res.printQueued) {
          // Printer ulanmagan bo'lsa — hech qanday ogohlantirish chiqmaydi
          if (res.agentOnline) showPrintToast('🖨 Mijoz va oshxona cheklari printerga yuborildi');
        } else if (printerSettings && printerSettings.mode === 'rawbt' && (printerSettings.auto || printerSettings.autoCustomer)) {
          // Android + RawBT: avval mijoz cheki, 3 soniyadan keyin oshxona cheki — tugmasiz
          openReceipt(res.orderId, 'ikkala');
        }
      }
    } else {
      if (sendBtn) sendBtn.disabled = false;
      setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      if (res.auditRequired) { // yangi ish kuni boshlangan, ekran esa kechadan ochiq qolgan
        if (overlay) overlay.remove();
        loadCashierMenu(restaurantName);
      }
    }
  }

  const ORDER_STATUS_LABELS = { yangi: 'Yangi', tayyorlanmoqda: 'Tayyorlanmoqda', tayyor: 'Tayyor', bekor_qilindi: 'Bekor qilindi' };
  let ordersPollTimer = null;
  let lastOrdersSnapshot = null;
  let knownOrderIds = null;

  let cashierStatusFilter = 'hammasi';
  const CASHIER_STATUS_CHIPS = [
    { key: 'hammasi', label: 'Hammasi' },
    { key: 'yangi', label: 'Yangi' },
    { key: 'tayyorlanmoqda', label: 'Tayyorlanmoqda' },
    { key: 'tayyor', label: 'Tayyor' }
  ];
  function cashierStatusChipsHtml() {
    return `
      <div class="cat-row" id="cashierStatusChips">
        ${CASHIER_STATUS_CHIPS.map(c => `<div class="cat-opt ${cashierStatusFilter === c.key ? 'selected' : ''}" data-status-chip="${c.key}">${escapeHtml(c.label)}</div>`).join('')}
      </div>
    `;
  }

  function stopOrdersPolling() {
    if (ordersPollTimer) { clearInterval(ordersPollTimer); ordersPollTimer = null; }
    lastOrdersSnapshot = null;
    knownOrderIds = null;
  }

  const SOUND_NOTIF_STORAGE_KEY = 'kitchenOsSoundNotif';
  function soundNotifEnabled() {
    return localStorage.getItem(SOUND_NOTIF_STORAGE_KEY) !== 'off';
  }
  function setSoundNotifEnabled(on) {
    localStorage.setItem(SOUND_NOTIF_STORAGE_KEY, on ? 'on' : 'off');
  }
  let sharedAudioCtx = null;
  function playNewOrderBeep() {
    if (!soundNotifEnabled()) return;
    try {
      if (!sharedAudioCtx) sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const ctx = sharedAudioCtx;
      if (ctx.state === 'suspended') ctx.resume();

      [0, 0.22].forEach(delay => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + delay + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + delay);
        osc.stop(ctx.currentTime + delay + 0.2);
      });
    } catch (e) {

    }
  }

  let shiftState = { active: false, startedAt: null };
  let shiftTickTimer = null;

  function shiftDurationText(startedAt) {
    if (!startedAt) return '';
    const ms = Date.now() - new Date(startedAt).getTime();
    const totalMin = Math.max(0, Math.floor(ms / 60000));
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return h > 0 ? `${h} soat ${m} daqiqa` : `${m} daqiqa`;
  }

  function stopShiftTicker() {
    if (shiftTickTimer) { clearInterval(shiftTickTimer); shiftTickTimer = null; }
  }

  function startShiftTickerIfNeeded() {
    stopShiftTicker();
    if (!shiftState.active) return;
    shiftTickTimer = setInterval(() => {
      const el = document.getElementById('shiftElapsedText');
      if (!el) { stopShiftTicker(); return; }
      el.textContent = shiftDurationText(shiftState.startedAt);
    }, 30000);
  }

  function shiftWidgetInnerHtml() {
    if (shiftState.active) {
      return `
        <div class="kartochka shift-widget shift-widget-active">
          <div class="shift-widget-row">
            <div class="shift-widget-info">
              ${icon('clock', 'icon-xs')}
              <div>
                <b>Smena boshlangan</b>
                <div class="shift-widget-time" id="shiftElapsedText">${escapeHtml(shiftDurationText(shiftState.startedAt))}</div>
              </div>
            </div>
            <button type="button" class="btn xavfli shift-widget-btn" id="shiftToggleBtn">Tugatish</button>
          </div>
        </div>
      `;
    }
    return `
      <div class="kartochka shift-widget">
        <div class="shift-widget-row">
          <div class="shift-widget-info">${icon('clock', 'icon-xs')}<b>Smena boshlanmagan</b></div>
          <button type="button" class="btn shift-widget-btn" id="shiftToggleBtn">Smenani boshlash</button>
        </div>
      </div>
    `;
  }

  function shiftWidgetHtml() {
    return `<div id="shiftWidgetWrap" style="margin-bottom:12px;">${shiftWidgetInnerHtml()}</div>`;
  }

  function attachShiftWidgetHandler() {
    const btn = document.getElementById('shiftToggleBtn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const res = await apiPost('/api/shift-toggle');
      if (res.ok) {
        shiftState.active = res.active;
        shiftState.startedAt = res.startedAt;
        const wrap = document.getElementById('shiftWidgetWrap');
        if (wrap) wrap.innerHTML = shiftWidgetInnerHtml();
        attachShiftWidgetHandler();
        startShiftTickerIfNeeded();
      } else {
        btn.disabled = false;
        alert(res.reason || 'Xatolik yuz berdi.');
      }
    });
  }

  async function loadShiftWidget() {
    const res = await apiPost('/api/shift-status');
    if (!res.ok) return;
    shiftState.active = res.active;
    shiftState.startedAt = res.startedAt;
    const wrap = document.getElementById('shiftWidgetWrap');
    if (wrap) wrap.innerHTML = shiftWidgetInnerHtml();
    attachShiftWidgetHandler();
    startShiftTickerIfNeeded();
  }

  function soundToggleBtnHtml() {
    const on = soundNotifEnabled();
    return `<button class="btn ikkinchi" id="soundNotifToggleBtn" style="margin-bottom:12px;">${on ? '🔔 Ovoz: Yoqilgan' : '🔕 Ovoz: O\'chirilgan'}</button>`;
  }
  function attachSoundToggleHandler() {
    const btn = document.getElementById('soundNotifToggleBtn');
    if (!btn) return;
    btn.addEventListener('click', () => {
      setSoundNotifEnabled(!soundNotifEnabled());
      btn.textContent = soundNotifEnabled() ? '🔔 Ovoz: Yoqilgan' : '🔕 Ovoz: O\'chirilgan';

      if (soundNotifEnabled()) playNewOrderBeep();
    });
  }

  function timeAgo(iso) {
    const ms = Date.now() - new Date(iso).getTime();
    const min = Math.floor(ms / 60000);
    if (min < 1) return 'hozirgina';
    if (min < 60) return `${min} daqiqa oldin`;
    const soat = Math.floor(min / 60);
    return `${soat} soat oldin`;
  }

  function orderCardHtml(order, role) {
    const orderLabel = `${ORDER_TYPE_LABELS[order.orderType] || order.orderType}`;
    const itemsHtml = order.items.map(it => `${escapeHtml(it.name)} x${it.qty}`).join('<br>');

    const allDirectStock = Array.isArray(order.items) && order.items.length > 0 &&
      order.items.every(it => it.directStockId);

    let actionBtn = '';
    const paymentPending = order.paymentProofStatus === 'kutilmoqda';
    if (paymentPending) {
      // To'lov (karta skrinshoti yoki stoldagi naqd) hali tasdiqlanmagan -
      // shu buyurtma uchun HECH QANDAY holat o'zgartirish tugmasi
      // ko'rsatilmaydi (backend ham buni taqiqlaydi, qarang: canSetOrderStatus).
    } else if (order.status === 'yangi') {
      if (allDirectStock && (role === 'oshpaz' || role === 'kassir')) {
        actionBtn = `<button class="order-action-btn ready" data-order-id="${escapeHtml(order.id)}" data-set-status="tayyor">Tayyor</button>`;
      } else if (role === 'oshpaz') {
        actionBtn = `<button class="order-action-btn start" data-order-id="${escapeHtml(order.id)}" data-set-status="tayyorlanmoqda">Boshlash</button>`;
      } else if (role === 'egasi') {

        actionBtn = `<button class="order-action-btn ready" data-order-id="${escapeHtml(order.id)}" data-set-status="tayyor">Tayyor (majburiy)</button>`;
      }

    } else if (order.status === 'tayyorlanmoqda') {
      actionBtn = `<button class="order-action-btn ready" data-order-id="${escapeHtml(order.id)}" data-set-status="tayyor">Tayyor</button>`;
    } else if ((role === 'kassir' || role === 'egasi') && order.orderType !== 'dostavka' && order.status === 'tayyor' && !order.customerReceivedAt) {
      actionBtn = `<button class="order-action-btn ready" data-mark-received-id="${escapeHtml(order.id)}">${icon('check-circle', 'icon-xs')} Mijoz oldi</button>`;
    } else if (role === 'egasi' && order.orderType === 'dostavka' && order.deliveredBy) {

      actionBtn = `<button class="order-action-btn ikkinchi" data-undo-deliver-id="${escapeHtml(order.id)}">Yetkazildi belgisini bekor qilish</button>`;
    }

    // Mijoz qo'shimcha narsa xohlasa yoki buyurtmadan biror narsani olib
    // tashlashni so'rasa, kassir/ega yangi buyurtma yaratmasdan shu buyurtmani
    // tahrirlab qo'yishi mumkin — "Tayyor" bo'lgan buyurtmalarda ham (bekor
    // qilingan buyurtma bundan mustasno). Agar "Tayyor" buyurtmaga yangi
    // mahsulot qo'shilsa, backend o'sha qo'shimchani alohida oshxona guruhiga
    // (o'ziga xos "Tayyor" tugmasi bilan) yuboradi.
    // Chek: kassir, oshpaz va ega istalgan paytda qayta chiqara oladi.
    const printBtn = ['kassir', 'egasi', 'oshpaz'].includes(role)
      ? `<button class="order-action-btn ikkinchi" data-print-order-id="${escapeHtml(order.id)}">🖨 Chek</button>`
      : '';

    let editBtn = '';
    if (!paymentPending && (role === 'kassir' || role === 'egasi') && order.status !== 'bekor_qilindi') {
      editBtn = `<button class="order-action-btn ikkinchi" data-edit-order-id="${escapeHtml(order.id)}">✏️ Tahrirlash</button>`;
    }
    const deliveredNote = (order.orderType === 'dostavka' && order.deliveredBy)
      ? `<div class="order-time">✅ Yetkazib berilgan (${timeAgo(order.deliveredAt)})</div>`
      : '';
    const receivedNote = (order.orderType !== 'dostavka' && order.customerReceivedAt)
      ? `<div class="order-time">✅ Mijoz oldi (${timeAgo(order.customerReceivedAt)})</div>`
      : '';
    const paymentPendingNote = paymentPending
      ? `<div class="order-time" style="color:var(--danger);">⏳ To'lov hali tasdiqlanmagan</div>`
      : '';

    return `
      <div class="order-card">
        <div class="order-top">
          <div>
            <div class="order-type">${orderLabel}</div>
            <div class="order-time">${timeAgo(order.createdAt)}</div>
          </div>
          <span class="status-badge ${order.status}">${ORDER_STATUS_LABELS[order.status] || order.status}</span>
        </div>
        ${order.customerName ? `<div class="order-time">👤 ${escapeHtml(order.customerName)}${order.customerPhone ? ` · <button type="button" class="call-link" data-call-phone="${escapeHtml(order.customerPhone)}" data-call-tgid="${escapeHtml(String(order.customerId || ''))}">📞 ${escapeHtml(order.customerPhone)}</button>` : ''}</div>` : ''}
        ${order.orderType === 'dostavka' && order.extraPhone ? `<div class="order-time"><button type="button" class="call-link" data-call-phone="${escapeHtml(order.extraPhone)}">📞 ${escapeHtml(order.extraPhone)}</button></div>` : ''}
        <div class="order-items">${itemsHtml}</div>
        ${order.comment ? `<div class="order-time" style="color:var(--warning);">💬 ${escapeHtml(order.comment)}</div>` : ''}
        ${deliveredNote}
        ${receivedNote}
        ${paymentPendingNote}
        <div class="order-bottom">
          <span class="order-total">${fmtNum(order.total)} so'm</span>
          ${printBtn}
          ${editBtn}
          ${actionBtn}
        </div>
      </div>
    `;
  }

  function ordersBoardHtml(orders, role) {
    let list = orders || [];
    if (role === 'kassir' && cashierStatusFilter !== 'hammasi') {
      list = list.filter(o => o.status === cashierStatusFilter);
    }
    if (!list.length) {
      return `<div class="bosh">${role === 'kassir' && cashierStatusFilter !== 'hammasi' ? "Bu holatda buyurtma yo'q." : "Hozircha buyurtmalar yo'q."}</div>`;
    }
    return list.map(o => orderCardHtml(o, role)).join('');
  }

  let lastOrdersForBoard = [];

  function attachOrdersBoardHandlers(role, restaurantName, onReturn) {
    const board = document.getElementById('ordersBoard');
    if (!board) return;
    board.querySelectorAll('[data-print-order-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await openReceipt(btn.getAttribute('data-print-order-id'), 'oshxona');
        btn.disabled = false;
      });
    });
    board.querySelectorAll('[data-set-status]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const orderId = btn.getAttribute('data-order-id');
        const status = btn.getAttribute('data-set-status');
        const res = await apiPost('/api/update-order-status', { orderId, status });
        if (!res.ok) {
          alert(res.reason || 'Xatolik yuz berdi.');
        }
        lastOrdersSnapshot = null;
        await refreshOrdersBoard(role, restaurantName, onReturn);
      });
    });
    board.querySelectorAll('[data-mark-received-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const orderId = btn.getAttribute('data-mark-received-id');
        const res = await apiPost('/api/staff-mark-received', { orderId });
        if (!res.ok) {
          alert(res.reason || 'Xatolik yuz berdi.');
        }
        lastOrdersSnapshot = null;
        await refreshOrdersBoard(role, restaurantName, onReturn);
      });
    });
    board.querySelectorAll('[data-undo-deliver-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Bu buyurtmaning "Yetkazildi" belgisini bekor qilmoqchimisiz?')) return;
        btn.disabled = true;
        const orderId = btn.getAttribute('data-undo-deliver-id');
        const res = await apiPost('/api/undo-deliver-order', { orderId });
        if (!res.ok) {
          alert(res.reason || 'Xatolik yuz berdi.');
        }
        lastOrdersSnapshot = null;
        await refreshOrdersBoard(role, restaurantName, onReturn);
      });
    });
    board.querySelectorAll('[data-edit-order-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const orderId = btn.getAttribute('data-edit-order-id');
        const order = lastOrdersForBoard.find(o => o.id === orderId);
        if (!order) { alert('Buyurtma topilmadi. Ro\'yxatni yangilab qayta urinib ko\'ring.'); return; }
        stopOrdersPolling();
        cashierState.tab = 'yaratish';
        cashierState.editingOrderId = order.id;
        cashierState.editingOrderNumber = order.orderNumber || null;
        cashierState.editingReturn = onReturn || null;
        cashierState.orderType = order.orderType;
        cashierState.paymentType = order.paymentType;
        cashierState.comment = order.comment || '';
        cashierState.cart = {};
        (order.items || []).forEach(it => {
          if (it.isCombo) return;
          const key = it.priceId ? cartKeyFor(it.id, it.priceId) : it.id;
          cashierState.cart[key] = (cashierState.cart[key] || 0) + it.qty;
        });
        cashierState.editingComboItems = (order.items || []).filter(it => it.isCombo);
        renderCashierScreen(restaurantName, onReturn);
      });
    });
  }

  async function refreshOrdersBoard(role, restaurantName, onReturn) {
    const board = document.getElementById('ordersBoard');
    if (!board) { stopOrdersPolling(); return; }
    const res = await apiPost('/api/orders-list', { branchId: role === 'egasi' ? activeBranchIdForApi() : undefined });
    if (!res.ok) {

      if (res.networkError && lastOrdersSnapshot === null) {
        renderNetworkErrorInline(board, res.reason, () => refreshOrdersBoard(role, restaurantName, onReturn));
      }
      return;
    }

    lastOrdersForBoard = res.orders || [];

    const currentIds = new Set((res.orders || []).map(o => o.id));
    if (knownOrderIds && (role === 'oshpaz' || role === 'kassir' || role === 'egasi')) {
      const hasNew = (res.orders || []).some(o => o.status === 'yangi' && !knownOrderIds.has(o.id));
      if (hasNew) playNewOrderBeep();
    }
    knownOrderIds = currentIds;

    const snapshot = JSON.stringify(res.orders);
    if (snapshot === lastOrdersSnapshot) return;
    lastOrdersSnapshot = snapshot;
    board.innerHTML = ordersBoardHtml(res.orders, role);
    attachOrdersBoardHandlers(role, restaurantName, onReturn);
  }

  function startOrdersPolling(role, restaurantName, onReturn) {
    stopOrdersPolling();
    refreshOrdersBoard(role, restaurantName, onReturn);
    ordersPollTimer = setInterval(() => refreshOrdersBoard(role, restaurantName, onReturn), 4000);
  }

  function renderKitchenScreen(restaurantName, onBack) {
    // onBack faqat do'kon egasi shu ekranga o'z menyusidan kirganda beriladi
    // (haqiqiy oshpaz xodim to'g'ridan-to'g'ri renderStaffScreen orqali,
    // onBack'siz kiradi) - shu orqali egasi uchun 'egasi' rolini ishlatib,
    // "Mijoz oldi" (va boshqa egasiga xos) tugmalari ham shu yerda chiqadi.
    const boardRole = onBack ? 'egasi' : 'oshpaz';

    ekran(`
      <div class="panel">
        ${onBack ? `<button type="button" class="btn" id="kitchenMenuManageBtn" style="margin-bottom:12px;">${icon('restaurant', 'icon-xs')} Menyu boshqaruvi</button>` : ''}
        <div class="salom" style="font-size:20px;">Kelgan buyurtmalar</div>
        ${onBack ? `<button class="btn ikkinchi" id="kitchenBackBtn" style="margin-bottom:12px;">← Orqaga</button>` : ''}
        <button class="btn ikkinchi" id="kitchenStatsBtn" style="margin-bottom:12px;">📊 Statistikam</button>
        ${shiftWidgetHtml()}
        ${soundToggleBtnHtml()}
        <div class="bosh">Pastdagi tugmalar bilan holatini o'zgartiring.</div>
        <div id="ordersBoard" class="orders-board-large" style="margin-top:14px;"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    if (onBack) document.getElementById('kitchenBackBtn').addEventListener('click', () => { stopOrdersPolling(); onBack(); });
    document.getElementById('kitchenStatsBtn').addEventListener('click', () => {
      stopOrdersPolling();
      renderMyStatsScreen(() => renderKitchenScreen(restaurantName, onBack));
    });
    attachSoundToggleHandler();
    attachShiftWidgetHandler();
    loadShiftWidget();
    startOrdersPolling(boardRole, restaurantName, () => renderKitchenScreen(restaurantName, onBack));
    if (onBack) {
      document.getElementById('kitchenMenuManageBtn').addEventListener('click', () => openKitchenMenuManageMenu(restaurantName, onBack));
    }
  }

  function openKitchenMenuManageMenu(restaurantName, onBack) {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px;">
        <h3>Menyu boshqaruvi</h3>
        <div class="ko-menu-grid" style="margin-top:10px;">
          <button type="button" class="ko-menu-item" id="kmmAddMenuBtn">
            <span class="ko-menu-item-icon">${icon('plus')}</span>
            <span class="ko-menu-item-label">Menyu qo'shish</span>
          </button>
          <button type="button" class="ko-menu-item" id="kmmAddRecipeBtn">
            <span class="ko-menu-item-icon">${icon('clipboard')}</span>
            <span class="ko-menu-item-label">Retsept qo'shish</span>
          </button>
          <button type="button" class="ko-menu-item" id="kmmStockBtn">
            <span class="ko-menu-item-icon">${icon('box')}</span>
            <span class="ko-menu-item-label">Mahsulotlar</span>
          </button>
          <button type="button" class="ko-menu-item" id="kmmComboBtn">
            <span class="ko-menu-item-icon">${icon('star')}</span>
            <span class="ko-menu-item-label">Combo</span>
          </button>
        </div>
        <button class="btn ikkinchi" id="kmmCancelBtn" style="margin-top:14px;">Bekor qilish</button>
      </div>
    `);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    document.getElementById('kmmCancelBtn').addEventListener('click', close);
    document.getElementById('kmmAddMenuBtn').addEventListener('click', () => {
      close();
      openMenuAddOverlay();
    });
    document.getElementById('kmmAddRecipeBtn').addEventListener('click', () => {
      close();
      openRecipePickerOverlay();
    });
    document.getElementById('kmmStockBtn').addEventListener('click', () => {
      close();
      stopOrdersPolling();
      renderStockScreen(restaurantName, 'egasi', () => renderKitchenScreen(restaurantName, onBack));
    });
    document.getElementById('kmmComboBtn').addEventListener('click', () => {
      close();
      stopOrdersPolling();
      renderComboScreen(restaurantName, () => renderKitchenScreen(restaurantName, onBack));
    });
  }

  function openMenuAddOverlay() {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:480px; max-height:85vh; overflow-y:auto;">
        <button type="button" class="btn ikkinchi" id="menuAddOverlayCloseBtn" style="margin-bottom:12px;">← Yopish</button>
        ${menuAddSectionHtml()}
      </div>
    `);
    const close = () => overlay.remove();
    document.getElementById('menuAddOverlayCloseBtn').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    attachMenuAddSectionHandlers();
  }

  let comboScreenMenuCache = [];

  function comboItemsSummary(combo, menu) {
    return (combo.itemIds || []).map(e => {
      const m = (menu || []).find(mm => mm.id === e.menuItemId);
      return `${m ? m.name : '?'} x${e.qty}`;
    }).join(', ');
  }

  function comboListHtml(combos, menu) {
    if (!combos || !combos.length) return `<div class="bosh">Hali combo qo'shilmagan.</div>`;
    return combos.map(c => `
      <div class="owner-item" style="align-items:flex-start;">
        <div>
          <div class="owner-id">${escapeHtml(c.name)} — ${fmtNum(c.price)} so'm${c.outOfStock ? ' <span class="badge unpaid">Tugagan</span>' : ''}</div>
          <div class="owner-username">${escapeHtml(comboItemsSummary(c, menu))}</div>
          ${c.category ? `<div class="owner-username">Bo'lim: ${escapeHtml(c.category)}</div>` : ''}
        </div>
        <div class="owner-actions">
          <span class="badge ${c.available !== false ? 'paid' : 'unpaid'}">${c.available !== false ? 'Faol' : 'Nofaol'}</span>
          <button data-edit-combo-id="${escapeHtml(c.id)}">Tahrirlash</button>
          <button data-toggle-combo-id="${escapeHtml(c.id)}">${c.available !== false ? 'Yashirish' : 'Faollashtirish'}</button>
          <button data-remove-combo-id="${escapeHtml(c.id)}">O'chirish</button>
        </div>
      </div>
    `).join('');
  }

  function comboItemPickerRowsHtml(menu, prefix, selectedMap) {
    selectedMap = selectedMap || {};
    if (!menu || !menu.length) return `<div class="bosh">Avval menyuga taom qo'shing.</div>`;
    return menu.map(m => {
      const checked = Object.prototype.hasOwnProperty.call(selectedMap, m.id);
      const qty = checked ? selectedMap[m.id] : 1;
      return `
        <div class="menu-item" style="align-items:center;">
          <label style="display:flex; align-items:center; gap:8px; flex:1; min-width:0; cursor:pointer;">
            <input type="checkbox" class="${prefix}-item-check" data-combo-item-id="${escapeHtml(m.id)}" ${checked ? 'checked' : ''}>
            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(m.name)} (${fmtNum(m.price)} so'm)</span>
          </label>
          <input type="text" class="${prefix}-item-qty" data-combo-item-qty="${escapeHtml(m.id)}" value="${qty}" inputmode="numeric" style="width:56px; text-align:center;" ${checked ? '' : 'disabled'}>
        </div>
      `;
    }).join('');
  }

  function wireComboItemPicker(container, prefix) {
    container.querySelectorAll(`.${prefix}-item-check`).forEach(cb => {
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-combo-item-id');
        const qtyInput = container.querySelector(`.${prefix}-item-qty[data-combo-item-qty="${id}"]`);
        if (qtyInput) qtyInput.disabled = !cb.checked;
      });
    });
  }

  function collectComboItemIds(container, prefix) {
    const itemIds = [];
    container.querySelectorAll(`.${prefix}-item-check:checked`).forEach(cb => {
      const id = cb.getAttribute('data-combo-item-id');
      const qtyInput = container.querySelector(`.${prefix}-item-qty[data-combo-item-qty="${id}"]`);
      const qty = qtyInput ? (parseInt(qtyInput.value, 10) || 1) : 1;
      itemIds.push({ menuItemId: id, qty });
    });
    return itemIds;
  }

  async function loadComboMenuPickerAndRender() {
    const picker = document.getElementById('comboItemPicker');
    if (!picker) return;
    const res = await apiPost('/api/menu-list');
    comboScreenMenuCache = res.ok ? res.menu : [];
    picker.innerHTML = comboItemPickerRowsHtml(comboScreenMenuCache, 'combo', {});
    wireComboItemPicker(picker, 'combo');
  }

  async function loadComboListAndRender() {
    const listEl = document.getElementById('comboList');
    if (!listEl) return;
    const res = await apiPost('/api/combo-list');
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, loadComboListAndRender); return; }
    const combos = res.ok ? res.combos : [];
    let menu = comboScreenMenuCache;
    if (!menu.length) {
      const menuRes = await apiPost('/api/menu-list');
      menu = menuRes.ok ? menuRes.menu : [];
    }
    listEl.innerHTML = comboListHtml(combos, menu);
    listEl.querySelectorAll('[data-remove-combo-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm("Combo o'chirilsinmi?")) return;
        btn.disabled = true;
        await apiPost('/api/combo-remove', { id: btn.getAttribute('data-remove-combo-id') });
        loadComboListAndRender();
      });
    });
    listEl.querySelectorAll('[data-toggle-combo-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-toggle-combo-id');
        const combo = combos.find(c => c.id === id);
        btn.disabled = true;
        await apiPost('/api/combo-update', { id, available: combo ? combo.available === false : true });
        loadComboListAndRender();
      });
    });
    listEl.querySelectorAll('[data-edit-combo-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-combo-id');
        const combo = combos.find(c => c.id === id);
        if (combo) renderComboEditOverlay(combo, menu);
      });
    });
  }

  function renderComboEditOverlay(combo, menu) {
    const selectedMap = {};
    (combo.itemIds || []).forEach(e => { selectedMap[e.menuItemId] = e.qty; });
    let pendingImage = combo.imageUrl || '';
    const overlay = openOverlay(`
      <div class="modal" style="max-width:420px; max-height:85vh; overflow:auto;">
        <h3>Comboni tahrirlash</h3>
        <input type="text" id="editComboNameInput" placeholder="Combo nomi" value="${escapeHtml(combo.name || '')}">
        <label class="field-label" style="margin-top:8px;">Tarkibi (kamida 2 ta taom)</label>
        <div id="editComboItemPicker">${comboItemPickerRowsHtml(menu, 'editCombo', selectedMap)}</div>
        <label class="field-label" style="margin-top:10px;">Narx</label>
        <select id="editComboPriceModeInput">
          <option value="auto" ${combo.priceMode !== 'manual' ? 'selected' : ''}>Avtomatik (tarkib narxlari yig'indisi)</option>
          <option value="manual" ${combo.priceMode === 'manual' ? 'selected' : ''}>Qo'lda kiritish</option>
        </select>
        <input type="text" id="editComboPriceInput" placeholder="Combo narxi (so'm)" inputmode="numeric" value="${escapeHtml(String(combo.price || ''))}" class="${combo.priceMode === 'manual' ? '' : 'hidden'}" style="margin-top:8px;">
        <label class="field-label" style="margin-top:10px;">Bo'lim (ixtiyoriy)</label>
        <input type="text" id="editComboCategoryInput" placeholder="Masalan: Combolar" value="${escapeHtml(combo.category || '')}">
        <div class="staff-hint" style="margin-top:8px;">Rasm (galereyadan yangisini tanlash ixtiyoriy):</div>
        <img id="editComboImagePreview" src="${escapeHtml(pendingImage)}" class="logo-preview" style="${pendingImage ? '' : 'display:none;'} width:120px; height:120px; display:block;">
        <input type="file" id="editComboImageFileInput" accept="image/*">
        <label style="display:flex; align-items:center; gap:8px; margin-top:10px;">
          <input type="checkbox" id="editComboAvailableInput" ${combo.available !== false ? 'checked' : ''}>
          <span>Faol (mijozlar menyusida ko'rinadi)</span>
        </label>
        <div class="xabar" id="editComboMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="editComboCancelBtn">Bekor qilish</button>
          <button class="btn" id="editComboSaveBtn">Saqlash</button>
        </div>
      </div>
    `);
    const picker = document.getElementById('editComboItemPicker');
    wireComboItemPicker(picker, 'editCombo');

    document.getElementById('editComboCancelBtn').onclick = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

    document.getElementById('editComboPriceModeInput').addEventListener('change', (e) => {
      document.getElementById('editComboPriceInput').classList.toggle('hidden', e.target.value !== 'manual');
    });

    document.getElementById('editComboImageFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const msgEl = document.getElementById('editComboMsg');
      if (!file) return;
      try {
        const dataUrl = await readImageFileAsCompressedDataUrl(file);
        pendingImage = dataUrl || '';
        const preview = document.getElementById('editComboImagePreview');
        preview.src = pendingImage;
        preview.style.display = pendingImage ? 'block' : 'none';
      } catch (err) {
        setMsg(msgEl, err.message || 'Rasmni yuklab bo\'lmadi.', 'err');
        e.target.value = '';
      }
    });

    document.getElementById('editComboSaveBtn').onclick = async () => {
      const name = document.getElementById('editComboNameInput').value.trim();
      const itemIds = collectComboItemIds(picker, 'editCombo');
      const priceMode = document.getElementById('editComboPriceModeInput').value;
      const price = document.getElementById('editComboPriceInput').value.trim();
      const category = document.getElementById('editComboCategoryInput').value.trim();
      const available = document.getElementById('editComboAvailableInput').checked;
      const msgEl = document.getElementById('editComboMsg');

      if (!name) {
        setMsg(msgEl, 'Combo nomini kiriting.', 'err');
        return;
      }
      if (itemIds.length < 2) {
        setMsg(msgEl, 'Combo tarkibida kamida 2 ta taom tanlang.', 'err');
        return;
      }
      if (priceMode === 'manual' && (!price || !Number.isFinite(Number(price)) || Number(price) <= 0)) {
        setMsg(msgEl, 'Combo narxini to\'g\'ri kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/combo-update', {
        id: combo.id, name, itemIds, priceMode, price, category, imageUrl: pendingImage, available
      });
      if (res.ok) {
        overlay.remove();
        loadComboListAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    };
  }

  function renderComboScreen(restaurantName, onBack) {
    ekran(`
      <div class="panel">
        <button class="btn ikkinchi" id="comboBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="salom" style="font-size:20px;">${icon('star', 'icon-xs')} Combo</div>
        <div class="bosh">Bir nechta taomni birlashtirib, chegirmali combo yarating.</div>
        <div class="kartochka" style="margin-top:14px;">
          <h2>Yangi combo qo'shish</h2>
          <input type="text" id="comboNameInput" placeholder="Combo nomi">
          <label class="field-label" style="margin-top:8px;">Tarkibi (kamida 2 ta taom tanlang)</label>
          <div id="comboItemPicker"><div class="bosh">Yuklanmoqda...</div></div>
          <label class="field-label" style="margin-top:10px;">Narx</label>
          <select id="comboPriceModeInput">
            <option value="auto">Avtomatik (tarkib narxlari yig'indisi)</option>
            <option value="manual">Qo'lda kiritish</option>
          </select>
          <input type="text" id="comboPriceInput" placeholder="Combo narxi (so'm)" inputmode="numeric" class="hidden" style="margin-top:8px;">
          <label class="field-label" style="margin-top:10px;">Bo'lim (ixtiyoriy)</label>
          <input type="text" id="comboCategoryInput" placeholder="Masalan: Combolar">
          <div class="staff-hint" style="margin-top:8px;">Rasm (ixtiyoriy):</div>
          <input type="file" id="comboImageFileInput" accept="image/*">
          <img id="comboImagePreview" class="logo-preview" style="display:none; width:120px; height:120px; margin-top:8px;">
          <input type="hidden" id="comboImageInput">
          <button class="btn" id="addComboBtn" style="margin-top:10px;">Qo'shish</button>
          <div class="xabar" id="comboMsg"></div>
        </div>
        <div class="kartochka">
          <h2>${icon('star', 'icon-xs')} Combolar</h2>
          <div id="comboList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);

    document.getElementById('comboBackBtn').addEventListener('click', onBack);

    document.getElementById('comboPriceModeInput').addEventListener('change', (e) => {
      document.getElementById('comboPriceInput').classList.toggle('hidden', e.target.value !== 'manual');
    });

    document.getElementById('comboImageFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const msgEl = document.getElementById('comboMsg');
      if (!file) return;
      try {
        const dataUrl = await readImageFileAsCompressedDataUrl(file);
        document.getElementById('comboImageInput').value = dataUrl || '';
        const preview = document.getElementById('comboImagePreview');
        preview.src = dataUrl;
        preview.style.display = 'block';
      } catch (err) {
        setMsg(msgEl, err.message || 'Rasmni yuklab bo\'lmadi.', 'err');
        e.target.value = '';
      }
    });

    document.getElementById('addComboBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('comboMsg');
      const name = document.getElementById('comboNameInput').value.trim();
      const picker = document.getElementById('comboItemPicker');
      const itemIds = collectComboItemIds(picker, 'combo');
      const priceMode = document.getElementById('comboPriceModeInput').value;
      const price = document.getElementById('comboPriceInput').value.trim();
      const category = document.getElementById('comboCategoryInput').value.trim();
      const imageUrl = document.getElementById('comboImageInput').value.trim();

      if (!name) {
        setMsg(msgEl, 'Combo nomini kiriting.', 'err');
        return;
      }
      if (itemIds.length < 2) {
        setMsg(msgEl, 'Combo tarkibida kamida 2 ta taom tanlang.', 'err');
        return;
      }
      if (priceMode === 'manual' && (!price || !Number.isFinite(Number(price)) || Number(price) <= 0)) {
        setMsg(msgEl, 'Combo narxini to\'g\'ri kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/combo-add', { name, itemIds, priceMode, price, category, imageUrl });
      if (res.ok) {
        setMsg(msgEl, 'Combo qo\'shildi.', 'ok');
        document.getElementById('comboNameInput').value = '';
        document.getElementById('comboPriceInput').value = '';
        document.getElementById('comboCategoryInput').value = '';
        document.getElementById('comboImageInput').value = '';
        document.getElementById('comboImageFileInput').value = '';
        document.getElementById('comboImagePreview').style.display = 'none';
        document.getElementById('comboPriceModeInput').value = 'auto';
        document.getElementById('comboPriceInput').classList.add('hidden');
        loadComboMenuPickerAndRender();
        loadComboListAndRender();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    loadComboMenuPickerAndRender();
    loadComboListAndRender();
  }

  async function openRecipePickerOverlay() {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:420px; max-height:80vh; overflow-y:auto;">
        <h3>Retsept qo'shish</h3>
        <div class="bosh">Retsept qo'shmoqchi bo'lgan taomni tanlang.</div>
        <div id="recipePickerList" style="margin-top:10px;"><div class="bosh">Yuklanmoqda...</div></div>
        <button type="button" class="btn ikkinchi" id="recipePickerCloseBtn" style="margin-top:12px;">Yopish</button>
      </div>
    `);
    const close = () => overlay.remove();
    document.getElementById('recipePickerCloseBtn').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    const listEl = document.getElementById('recipePickerList');
    const res = await apiPost('/api/menu-list');
    if (!listEl.isConnected) return;
    if (!res.ok) {
      listEl.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    const menu = (res.menu || []).filter(m => !m.directStockId);
    if (!menu.length) {
      listEl.innerHTML = `<div class="bosh">Retsept qo'shish uchun avval menyuga taom qo'shing.</div>`;
      return;
    }
    listEl.innerHTML = menu.map(m => `
      <div class="menu-item">
        <div>
          <div class="m-name">${escapeHtml(m.name)}</div>
          ${dishRecipes(m).length ? `<div class="m-cat">Retsept mavjud ${icon('check', 'icon-xs icon-success')}</div>` : ''}
        </div>
        <button type="button" data-pick-recipe-id="${escapeHtml(m.id)}" class="row-action-btn brand">${dishRecipes(m).length ? "Tahrirlash" : "Qo'shish"}</button>
      </div>
    `).join('');
    listEl.querySelectorAll('[data-pick-recipe-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-pick-recipe-id');
        const menuItem = menu.find(m => m.id === id);
        close();
        if (menuItem) openRecipeEditor(menuItem);
      });
    });
  }

  function deliveryRouteUrl(order) {
    const loc = order.location;
    if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
      return `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}&travelmode=driving`;
    }
    if (order.addressNote && order.addressNote.trim()) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.addressNote.trim())}`;
    }
    return null;
  }
  function openExternalLink(url) {
    if (tg && typeof tg.openLink === 'function') {
      tg.openLink(url);
    } else {
      window.open(url, '_blank');
    }
  }

  function deliveryCardHtml(order) {
    const itemsHtml = order.items.map(it => `${escapeHtml(it.name)} x${it.qty}`).join('<br>');

    const isDelivered = !!order.deliveredBy;
    const routeUrl = deliveryRouteUrl(order);
    return `
      <div class="order-card">
        <div class="order-top">
          <div>
            <div class="order-type">Dostavka</div>
            <div class="order-time">${timeAgo(order.createdAt)}</div>
          </div>
          <span class="status-badge tayyor">${isDelivered ? 'Yetkazildi' : ORDER_STATUS_LABELS.tayyor}</span>
        </div>
        ${order.customerName ? `<div class="order-time">👤 ${escapeHtml(order.customerName)}${order.customerPhone ? ` · <button type="button" class="call-link" data-call-phone="${escapeHtml(order.customerPhone)}" data-call-tgid="${escapeHtml(String(order.customerId || ''))}">📞 ${escapeHtml(order.customerPhone)}</button>` : ''}</div>` : ''}
        ${order.addressNote ? `<div class="order-time">📝 ${escapeHtml(order.addressNote)}</div>` : ''}
        ${order.extraPhone ? `<div class="order-time"><button type="button" class="call-link" data-call-phone="${escapeHtml(order.extraPhone)}">📞 ${escapeHtml(order.extraPhone)}</button> (qo'shimcha)</div>` : ''}
        ${routeUrl ? `<button type="button" class="btn ikkinchi" data-route-order-id="${escapeHtml(order.id)}" style="margin:8px 0; width:100%;">🗺️ Marshrut (Google Maps)</button>` : ''}
        <div class="order-items">${itemsHtml}</div>
        ${order.comment ? `<div class="order-time" style="color:var(--warning);">💬 ${escapeHtml(order.comment)}</div>` : ''}
        <div class="order-bottom">
          <span class="order-total">${fmtNum(order.total)} so'm (${PAYMENT_TYPE_LABELS[order.paymentType] || order.paymentType})</span>
          ${isDelivered
            ? `<span class="order-time">✅ Yetkazib berildi (${timeAgo(order.deliveredAt)})</span>`
            : `<button class="order-action-btn ready" data-deliver-order-id="${escapeHtml(order.id)}">Yetkazildi</button>`}
        </div>
        ${isDelivered ? '' : `<button type="button" class="btn ikkinchi" data-reject-order-id="${escapeHtml(order.id)}" style="width:100%; margin-top:8px; color:var(--danger); border-color:var(--danger);">Mijoz qabul qilmadi</button>`}
      </div>
    `;
  }

  let lastDeliveryOrdersById = new Map();
  function deliveryBoardHtml(orders) {

    const relevant = (orders || []).filter(o => o.orderType === 'dostavka' && o.status === 'tayyor');
    lastDeliveryOrdersById = new Map(relevant.map(o => [o.id, o]));
    if (!relevant.length) return `<div class="bosh">Hozircha yetkazib berish uchun buyurtma yo'q.</div>`;
    return relevant.map(o => deliveryCardHtml(o)).join('');
  }

  function attachDeliveryBoardHandlers() {
    const board = document.getElementById('ordersBoard');
    if (!board) return;
    board.querySelectorAll('[data-deliver-order-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const orderId = btn.getAttribute('data-deliver-order-id');
        const res = await apiPost('/api/deliver-order', { orderId });
        if (!res.ok) alert(res.reason || 'Xatolik yuz berdi.');
        lastOrdersSnapshot = null;
        await refreshDeliveryBoard();
      });
    });
    board.querySelectorAll('[data-route-order-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const orderId = btn.getAttribute('data-route-order-id');
        const order = lastDeliveryOrdersById.get(orderId);
        const url = order ? deliveryRouteUrl(order) : null;
        if (url) openExternalLink(url);
      });
    });
    board.querySelectorAll('[data-reject-order-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        let reason = '';
        while (true) {
          reason = prompt('Buyurtma bekor qilinadi. Sababini yozing (majburiy):', reason || '');
          if (reason === null) return;
          reason = reason.trim();
          if (reason) break;
          alert('Bekor qilish sababini yozish majburiy.');
        }
        const orderId = btn.getAttribute('data-reject-order-id');
        const order = lastDeliveryOrdersById.get(orderId);
        const returnedItems = order ? await promptReturnedStockItems(order) : [];
        btn.disabled = true;
        const res = await apiPost('/api/reject-delivery-order', { orderId, reason, returnedItems });
        if (!res.ok) { alert(res.reason || 'Xatolik yuz berdi.'); btn.disabled = false; return; }
        lastOrdersSnapshot = null;
        await refreshDeliveryBoard();
      });
    });
  }

  function promptReturnedStockItems(order) {
    const candidates = (order.items || [])
      .map((it, index) => Object.assign({}, it, { index }))
      .filter(it => it.directStockId && it.qty > 0);
    if (!candidates.length) return Promise.resolve([]);

    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      const rowsHtml = candidates.map(it => `
        <div class="profile-row" style="display:flex; align-items:center; gap:8px;">
          <label style="flex:1; display:flex; align-items:center; gap:8px;">
            <input type="checkbox" class="return-stock-check" data-return-index="${it.index}" checked>
            ${escapeHtml(it.name)} (jami ${it.qty} dona)
          </label>
          <input type="number" class="return-stock-qty" data-return-qty-index="${it.index}" min="0" max="${it.qty}" value="${it.qty}" style="width:60px;">
        </div>
      `).join('');
      overlay.innerHTML = `
        <div class="modal" style="max-width:380px; text-align:left;">
          <h3>📦 Ochilmagan mahsulotlar</h3>
          <div class="bosh" style="margin-bottom:8px;">Qaysi mahsulotlar ochilmagan holda skladga qaytarildi? Kerak bo'lmasa, belgini olib tashlang yoki miqdorni o'zgartiring.</div>
          ${rowsHtml}
          <div class="btn-row" style="margin-top:12px;">
            <button class="btn ikkinchi" id="returnStockNoneBtn">Hech nima qaytmadi</button>
            <button class="btn" id="returnStockOkBtn">Tasdiqlash</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      overlay.querySelectorAll('.return-stock-check').forEach(chk => {
        chk.addEventListener('change', () => {
          const idx = chk.getAttribute('data-return-index');
          const qtyInput = overlay.querySelector(`[data-return-qty-index="${idx}"]`);
          if (qtyInput) qtyInput.disabled = !chk.checked;
        });
      });

      overlay.querySelector('#returnStockNoneBtn').onclick = () => {
        overlay.remove();
        resolve([]);
      };
      overlay.querySelector('#returnStockOkBtn').onclick = () => {
        const result = [];
        overlay.querySelectorAll('.return-stock-check').forEach(chk => {
          if (!chk.checked) return;
          const idx = Number(chk.getAttribute('data-return-index'));
          const qtyInput = overlay.querySelector(`[data-return-qty-index="${idx}"]`);
          const qty = Math.max(0, Math.floor(Number(qtyInput.value) || 0));
          if (qty > 0) result.push({ index: idx, qty });
        });
        overlay.remove();
        resolve(result);
      };
    });
  }

  async function refreshDeliveryBoard() {
    const board = document.getElementById('ordersBoard');
    if (!board) { stopOrdersPolling(); return; }
    const res = await apiPost('/api/orders-list');
    if (!res.ok) {
      if (res.networkError && lastOrdersSnapshot === null) {
        renderNetworkErrorInline(board, res.reason, () => refreshDeliveryBoard());
      }
      return;
    }

    const relevant = (res.orders || []).filter(o => o.orderType === 'dostavka' && o.status === 'tayyor' && !o.deliveredBy);
    const currentIds = new Set(relevant.map(o => o.id));
    if (knownOrderIds) {
      const hasNew = relevant.some(o => !knownOrderIds.has(o.id));
      if (hasNew) playNewOrderBeep();
    }
    knownOrderIds = currentIds;

    const snapshot = JSON.stringify(res.orders);
    if (snapshot === lastOrdersSnapshot) return;
    lastOrdersSnapshot = snapshot;
    board.innerHTML = deliveryBoardHtml(res.orders);
    attachDeliveryBoardHandlers();
  }

  function startDeliveryPolling() {
    stopOrdersPolling();
    refreshDeliveryBoard();
    ordersPollTimer = setInterval(refreshDeliveryBoard, 4000);
  }

  function renderDeliveryScreen(restaurantName, onBack) {

    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Yetkazib berish</div>
        ${onBack ? `<button class="btn ikkinchi" id="deliveryBackBtn" style="margin-bottom:12px;">← Orqaga</button>` : ''}
        <button class="btn ikkinchi" id="deliveryStatsBtn" style="margin-bottom:12px;">📊 Statistikam</button>
        ${onBack ? `<button class="btn ikkinchi" id="restrictedCustomersBtn" style="margin-bottom:12px;">🚫 Cheklangan mijozlar</button>` : ''}
        ${onBack ? `<button class="btn ikkinchi" id="ownerReviewsBtn" style="margin-bottom:12px;">⭐ Mijoz sharhlari</button>` : ''}
        ${soundToggleBtnHtml()}
        <div class="bosh">Tayyor bo'lgan dostavka buyurtmalari — yetkazib bergach "Yetkazildi" tugmasini bosing.</div>
        <div id="ordersBoard" class="orders-board-large" style="margin-top:14px;"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    if (onBack) document.getElementById('deliveryBackBtn').addEventListener('click', () => { stopOrdersPolling(); onBack(); });
    document.getElementById('deliveryStatsBtn').addEventListener('click', () => {
      stopOrdersPolling();
      renderMyStatsScreen(() => renderDeliveryScreen(restaurantName, onBack));
    });

    const restrictedBtn = document.getElementById('restrictedCustomersBtn');
    if (restrictedBtn) {
      restrictedBtn.addEventListener('click', () => {
        stopOrdersPolling();
        renderRestrictedCustomersScreen(() => renderDeliveryScreen(restaurantName, onBack));
      });
    }
    const ownerReviewsBtn = document.getElementById('ownerReviewsBtn');
    if (ownerReviewsBtn) {
      ownerReviewsBtn.addEventListener('click', () => {
        stopOrdersPolling();
        renderReviewsScreen(null, 'Mijoz sharhlari', () => renderDeliveryScreen(restaurantName, onBack));
      });
    }
    attachSoundToggleHandler();
    startDeliveryPolling();
  }

  function restrictedCustomerCardHtml(c) {
    const cancelsHtml = (c.recentCancellations || []).map(rc => `
      <div class="order-time" style="margin-top:4px;">
        ${timeAgo(rc.cancelledAt)} — ${fmtNum(rc.total)} so'm${rc.reason ? ' · ' + escapeHtml(rc.reason) : ''}
      </div>
    `).join('');
    return `
      <div class="order-card">
        <div class="order-top">
          <div>
            <div class="order-type">${escapeHtml(c.name)}${c.username ? ' · @' + escapeHtml(c.username) : ''}</div>
            <div class="order-time">Bekor qilingan dostavkalar: ${c.cancelledCount} ta</div>
          </div>
          <span class="status-badge ${c.restricted ? 'yangi' : 'tayyor'}">${c.restricted ? 'Cheklangan' : 'Cheklov olib tashlangan'}</span>
        </div>
        ${cancelsHtml}
        <button type="button" class="btn ikkinchi" style="width:100%; margin-top:10px;"
          data-toggle-restriction-id="${escapeHtml(String(c.id))}"
          data-toggle-restriction-action="${c.restricted ? 'clear' : 'restore'}">
          ${c.restricted ? '✅ Cheklovni olib tashlash' : '🚫 Cheklovni qayta tiklash'}
        </button>
      </div>
    `;
  }

  async function renderReviewsScreen(targetOwnerId, title, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">${escapeHtml(title)}</div>
        <button class="btn ikkinchi" id="reviewsBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div id="reviewsSummary" class="bosh">Yuklanmoqda...</div>
        <div id="reviewsList" style="margin-top:14px;"></div>
      </div>
    `);
    document.getElementById('reviewsBackBtn').addEventListener('click', onBack);

    const summaryEl = document.getElementById('reviewsSummary');
    const listEl = document.getElementById('reviewsList');
    const body = targetOwnerId ? { targetOwnerId } : {};
    const res = await apiPost('/api/owner-reviews', body);
    if (!res.ok) {
      if (res.networkError) { renderNetworkErrorInline(summaryEl, res.reason, () => renderReviewsScreen(targetOwnerId, title, onBack)); return; }
      summaryEl.textContent = res.reason || 'Xatolik yuz berdi.';
      return;
    }
    summaryEl.innerHTML = res.avgRating !== null
      ? `⭐ O'rtacha baho: <b>${escapeHtml(String(res.avgRating))}</b> (${res.ratingCount} ta baho)`
      : `Hozircha baho yo'q.`;
    if (!res.reviews.length) {
      listEl.innerHTML = `<div class="bosh">Hozircha sharhlar yo'q.</div>`;
      return;
    }
    listEl.innerHTML = res.reviews.map(r => `
      <div class="order-card">
        <div class="order-top">
          <div class="order-type">${'⭐️'.repeat(r.stars)}</div>
          <div class="order-time">${timeAgo(r.ratedAt)}</div>
        </div>
        ${r.comment ? `<div class="order-time" style="margin-top:6px;">"${escapeHtml(r.comment)}"</div>` : ''}
        ${r.customerName ? `<div class="order-time" style="margin-top:4px;">— ${escapeHtml(r.customerName)}</div>` : ''}
      </div>
    `).join('');
  }

  function renderAdminOwnerReviewsScreen(ownerId, ownerName, onBack) {
    renderReviewsScreen(ownerId, `${ownerName} — sharhlar`, onBack);
  }

  async function renderRestrictedCustomersScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Cheklangan mijozlar</div>
        <button class="btn ikkinchi" id="restrictedBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="bosh">Ketma-ket 2 marta yoki ko'proq dostavkani bekor qildirgan mijozlarga tizim avtomatik ravishda faqat "Karta" bilan to'lashni taklif qiladi. Sabab asosli bo'lsa, cheklovni bu yerdan olib tashlashingiz mumkin.</div>
        <div id="restrictedList" style="margin-top:14px;"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    document.getElementById('restrictedBackBtn').addEventListener('click', onBack);

    const listEl = document.getElementById('restrictedList');
    const res = await apiPost('/api/restricted-customers');
    if (!res.ok) {
      if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, () => renderRestrictedCustomersScreen(onBack)); return; }
      listEl.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    if (!res.customers.length) {
      listEl.innerHTML = `<div class="bosh">Hozircha cheklangan mijozlar yo'q.</div>`;
      return;
    }
    listEl.innerHTML = res.customers.map(restrictedCustomerCardHtml).join('');
    listEl.querySelectorAll('[data-toggle-restriction-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const customerId = btn.getAttribute('data-toggle-restriction-id');
        const action = btn.getAttribute('data-toggle-restriction-action');
        const res2 = await apiPost('/api/toggle-customer-restriction', { customerId, action });
        if (!res2.ok) { alert(res2.reason || 'Xatolik yuz berdi.'); btn.disabled = false; return; }
        renderRestrictedCustomersScreen(onBack);
      });
    });
  }

  const STOCK_UNIT_LABELS = { kg: 'kg', g: 'g', l: 'l', ml: 'ml', dona: 'dona' };

  function unitConversionPair(unit) {
    if (unit === 'kg' || unit === 'g') return { big: 'kg', small: 'g', bigLabel: 'Kilogramm', smallLabel: 'Gramm' };
    if (unit === 'l' || unit === 'ml') return { big: 'l', small: 'ml', bigLabel: 'Litr', smallLabel: 'Mililitr' };
    return null;
  }

  function openUnitConverter(targetUnit, onApply) {
    const pair = unitConversionPair(targetUnit);
    if (!pair) return;
    const overlay = openOverlay(`
      <div class="modal" style="max-width:340px;">
        <h3>${pair.bigLabel} ⇄ ${pair.smallLabel}</h3>
        <p class="bosh" style="margin-bottom:10px;">Birini kiriting — ikkinchisi avtomatik hisoblanadi.</p>
        <input type="text" id="convBigInput" placeholder="${pair.bigLabel}, masalan 0.2" inputmode="decimal">
        <input type="text" id="convSmallInput" placeholder="${pair.smallLabel}, masalan 200" inputmode="decimal">
        <div class="xabar" id="convMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="convCancelBtn">Bekor qilish</button>
          <button class="btn" id="convApplyBtn">${STOCK_UNIT_LABELS[targetUnit] || targetUnit} sifatida ishlatish</button>
        </div>
      </div>
    `);
    const bigInput = overlay.querySelector('#convBigInput');
    const smallInput = overlay.querySelector('#convSmallInput');
    bigInput.addEventListener('input', () => {
      const v = parseFloat(bigInput.value);
      smallInput.value = Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e3) : '';
    });
    smallInput.addEventListener('input', () => {
      const v = parseFloat(smallInput.value);
      bigInput.value = Number.isFinite(v) ? String(Math.round((v / 1000) * 1e6) / 1e6) : '';
    });
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#convCancelBtn').addEventListener('click', close);
    overlay.querySelector('#convApplyBtn').addEventListener('click', () => {
      const msgEl = overlay.querySelector('#convMsg');
      const bigVal = parseFloat(bigInput.value);
      const smallVal = parseFloat(smallInput.value);
      let result = null;
      if (targetUnit === pair.big && Number.isFinite(bigVal) && bigVal > 0) result = bigVal;
      else if (targetUnit === pair.small && Number.isFinite(smallVal) && smallVal > 0) result = smallVal;
      if (result === null) {
        setMsg(msgEl, "To'g'ri qiymat kiriting.", 'err');
        return;
      }
      onApply(result);
      close();
    });
  }

  let stockState = { stock: [] };
  let currentStockRole = null;
  let currentStockBranchId = null;

  function stockListHtml(stock, canRemove, canTransfer) {
    if (!stock || !stock.length) return `<div class="bosh">Sklad hali bo'sh.</div>`;

    const sorted = stock.slice().sort((a, b) => {
      const lowA = !a.noQty && a.minQty != null && a.qty <= a.minQty;
      const lowB = !b.noQty && b.minQty != null && b.qty <= b.minQty;
      if (lowA !== lowB) return lowA ? -1 : 1;
      return 0;
    });
    return sorted.map(s => {
      const low = !s.noQty && s.minQty !== null && s.minQty !== undefined && s.qty <= s.minQty;

      const levelPct = !s.noQty && s.minQty != null && s.minQty > 0
        ? Math.max(4, Math.min(100, Math.round(s.qty / (s.minQty * 2) * 100)))
        : null;
      return `
        <div class="menu-item ${low ? 'low-stock' : ''}">
          <div style="flex:1;">
            <div class="m-name">${escapeHtml(s.name)}${low ? ' <span class="badge warning">Kam qoldi</span>' : ''}</div>
            <div class="m-price">${s.noQty ? 'Miqdor kiritilmagan' : `${s.qty} ${escapeHtml(s.unit)}`}${s.minQty != null ? ' · chegara: ' + s.minQty + ' ' + escapeHtml(s.unit) : ''}</div>
            ${levelPct !== null ? `<div class="stock-level-track"><div class="stock-level-fill ${low ? 'low' : ''}" style="width:${levelPct}%;"></div></div>` : ''}
          </div>
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
            <button data-writeoff-stock-id="${escapeHtml(s.id)}" class="row-action-btn brand">🗑 Spisaniya</button>
            ${canTransfer ? `<button data-transfer-stock-id="${escapeHtml(s.id)}" class="row-action-btn brand">Filialga o'tkazish</button>` : ''}
            ${canRemove ? `<button data-key-stock-id="${escapeHtml(s.id)}" data-key-now="${s.keyAudit ? '1' : ''}" class="row-action-btn brand">${s.keyAudit ? '★ Muhim' : '☆ Muhim qilish'}</button>` : ''}
            ${canRemove ? `<button data-remove-stock-id="${escapeHtml(s.id)}" class="row-action-btn danger">O'chirish</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  function movementTypeLabel(type) {
    return { kirim: 'Kirim', chiqim: 'Chiqim', audit_tuzatish: 'Audit tuzatish' }[type] || type;
  }

  function movementsListHtml(movements) {
    if (!movements || !movements.length) return `<div class="bosh">Hozircha harakatlar yo'q.</div>`;
    return movements.map(mv => `
      <div class="menu-item">
        <div>
          <div class="m-name">${escapeHtml(mv.stockName)} — ${movementTypeLabel(mv.type)}</div>
          ${mv.note ? `<div class="m-cat">${escapeHtml(mv.note)}</div>` : ''}
          <div class="m-price">${mv.qty > 0 ? '+' : ''}${mv.qty} ${escapeHtml(mv.unit)} · ${timeAgo(mv.createdAt)}</div>
        </div>
      </div>
    `).join('');
  }

  function renderStockScreen(restaurantName, role, onBack) {
    currentStockRole = role;
    currentStockBranchId = null;
    ekran(`
      <div class="panel">
        ${onBack ? `<button class="btn ikkinchi" id="stockBackBtn" style="margin-bottom:12px;">← Orqaga</button>` : ''}
        <div class="salom" style="font-size:20px;">Sklad</div>
        ${role !== 'egasi' ? `<button class="btn ikkinchi" id="stockStatsBtn" style="margin-bottom:12px;">📊 Statistikam</button>` : ''}
        ${role === 'egasi' ? `
        <div class="kartochka">
          <h2>Joylashuv</h2>
          <select id="stockBranchSelect">${branchOptionsHtml(null, { centralSuffix: ' sklad' })}</select>
          <div class="staff-hint" style="margin-top:6px;">Tanlangan joylashuv shu ekrandagi sklad va menyuni boshqaradi — har bir filialning menyusi mustaqil.</div>
        </div>` : ''}
        <div class="kartochka">
          <h2>Mahsulot kiritish (kirim)</h2>
          <input type="text" id="stockNameInput" placeholder="Mahsulot nomi">
          <input type="text" id="stockQtyInput" placeholder="Miqdor (ixtiyoriy)" inputmode="decimal">
          <div class="staff-hint" style="margin-bottom:8px;">Bo'sh qoldirilsa, taomlar sotuvi to'xtamaydi. Miqdor bir marta kiritilgach hisob yuradi va 0 bo'lganda sotuv to'xtaydi.</div>
          <select id="stockUnitInput">
            ${Object.entries(STOCK_UNIT_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}
          </select>
          <button type="button" class="btn ikkinchi" id="stockUnitConvertBtn" style="margin-top:-2px;">${icon('repeat', 'icon-xs')} kg/gramm, litr/ml hisoblagich</button>
          <input type="text" id="stockPriceInput" placeholder="Narxi, so'm *" inputmode="numeric">
          <input type="text" id="stockMinInput" placeholder="Kam qolish chegarasi (ixtiyoriy)" inputmode="decimal">
          <button class="btn" id="stockAddBtn">Qo'shish</button>
          <div class="xabar" id="stockAddMsg"></div>
        </div>
        <div class="kartochka">
          <h2>${icon('box', 'icon-xs')} Sklad qoldig'i</h2>
          <div id="openAuditSetting"></div>
          <div id="stockList"><div class="bosh">Yuklanmoqda...</div></div>
          <button class="btn ikkinchi" id="openAuditBtn" style="margin-top:10px;">${icon('clipboard', 'icon-xs')} Kunlik audit qilish</button>
        </div>
        <div class="kartochka">
          <h2>${icon('trending-up', 'icon-xs')} Harakatlar tarixi</h2>
          <div id="stockMovements"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        ${role === 'egasi' ? menuAddSectionHtml() : ''}
      </div>
    `);

    if (onBack) document.getElementById('stockBackBtn').addEventListener('click', onBack);
    if (role !== 'egasi') {
      document.getElementById('stockStatsBtn').addEventListener('click', () => {
        renderMyStatsScreen(() => renderStockScreen(restaurantName, role, onBack));
      });
    }

    if (role === 'egasi') {
      document.getElementById('stockBranchSelect').addEventListener('change', (e) => {
        currentStockBranchId = e.target.value || null;
        loadStockAndRender();
        loadMovementsAndRender();
        loadCategoriesAndRender(currentStockBranchId);
        loadMenuAndRender();
      });

      apiPost('/api/branch-list').then(res => {
        branchState.branches = res.ok ? res.branches : [];
        const sel = document.getElementById('stockBranchSelect');
        if (sel) {
          const current = sel.value;
          sel.innerHTML = branchOptionsHtml(current, { centralSuffix: ' sklad' });
        }
      });
    }

    document.getElementById('stockAddBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('stockAddMsg');
      const name = document.getElementById('stockNameInput').value.trim();
      const qty = document.getElementById('stockQtyInput').value.trim();
      const unit = document.getElementById('stockUnitInput').value;
      const price = document.getElementById('stockPriceInput').value.trim();
      const minQty = document.getElementById('stockMinInput').value.trim();
      if (!name) {
        setMsg(msgEl, 'Mahsulot nomini kiriting.', 'err');
        return;
      }
      if (qty && (!Number.isFinite(Number(qty)) || Number(qty) < 0)) {
        setMsg(msgEl, 'Miqdorni to\'g\'ri kiriting yoki bo\'sh qoldiring.', 'err');
        return;
      }

      if (!price || !Number.isFinite(Number(price)) || Number(price) <= 0) {
        setMsg(msgEl, 'Narxni kiriting — u avtomatik xarajat yozish uchun kerak.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/stock-add', { name, qty, unit, price, minQty, branchId: currentStockBranchId });
      if (res.ok) {
        setMsg(msgEl, !(Number(qty) > 0)
          ? 'Saqlandi. Qoldiq va xarajat o\'zgarmadi.'
          : 'Qo\'shildi. Xarajat Moliyaga avtomatik yozildi.', 'ok');
        document.getElementById('stockNameInput').value = '';
        document.getElementById('stockQtyInput').value = '';
        document.getElementById('stockPriceInput').value = '';
        document.getElementById('stockMinInput').value = '';
        loadStockAndRender();
        loadMovementsAndRender();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('openAuditBtn').addEventListener('click', () => openAuditForm());

    document.getElementById('stockUnitConvertBtn').addEventListener('click', () => {
      const unit = document.getElementById('stockUnitInput').value;
      if (unit === 'dona') { alert("Bu birlik uchun konvertatsiya kerak emas."); return; }
      openUnitConverter(unit, (value) => {
        document.getElementById('stockQtyInput').value = String(value);
      });
    });

    if (role === 'egasi') {
      attachMenuAddSectionHandlers();
    }

    loadStockAndRender();
    loadMovementsAndRender();
  }

  // Ega sozlamasi: kassani ochishdan oldin "Muhim" mahsulotlarni majburiy sanash
  const OPEN_AUDIT_WEEKDAYS = [[1, 'Dushanba'], [2, 'Seshanba'], [3, 'Chorshanba'], [4, 'Payshanba'], [5, 'Juma'], [6, 'Shanba'], [0, 'Yakshanba']];
  function renderOpenAuditSetting(enabled, weekday) {
    const box = document.getElementById('openAuditSetting');
    if (!box) return;
    box.innerHTML = `
      <label class="check-label"><input type="checkbox" id="openAuditToggle" ${enabled ? 'checked' : ''}> Kassani ochishdan oldin audit majburiy</label>
      <div class="staff-hint">Kassir mahsulotlarni sanamaguncha zakaz qabul qilinmaydi, mijozlarniki ham. Yoqilganda keyingi ish kunidan boshlanadi.<br><b>Kichik audit</b> — har kuni, faqat "★ Muhim" mahsulotlar.<br><b>Katta audit</b> — haftada bir kun, skladdagi barcha mahsulotlar.</div>
      <label class="field-label" for="openAuditWeekday" style="margin-top:10px;">Katta audit kuni</label>
      <select id="openAuditWeekday">${OPEN_AUDIT_WEEKDAYS.map(([v, l]) => `<option value="${v}" ${v === weekday ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="xabar" id="openAuditToggleMsg"></div>`;
    const daySel = document.getElementById('openAuditWeekday');
    daySel.onchange = async () => {
      const r = await apiPost('/api/open-audit-weekday', { day: Number(daySel.value) });
      if (r.ok) weekday = r.day; else daySel.value = String(weekday);
      setMsg(document.getElementById('openAuditToggleMsg'), r.ok ? `Saqlandi. Katta audit: ${r.dayName}.` : (r.reason || 'Xatolik yuz berdi.'), r.ok ? 'ok' : 'err');
    };
    const cb = document.getElementById('openAuditToggle');
    cb.onchange = async () => {
      cb.disabled = true;
      const want = cb.checked;
      const r = await apiPost('/api/open-audit-toggle', { enabled: want });
      cb.disabled = false;
      const msgEl = document.getElementById('openAuditToggleMsg');
      if (!r.ok) { cb.checked = !want; setMsg(msgEl, r.reason || 'Xatolik yuz berdi.', 'err'); return; }
      setMsg(msgEl, want ? 'Yoqildi. Keyingi ish kunidan boshlanadi.' : 'O\'chirildi.', 'ok');
    };
  }

  async function loadStockAndRender() {
    const el = document.getElementById('stockList');
    if (!el) return;
    const res = await apiPost('/api/stock-list', { branchId: currentStockBranchId });
    if (res.networkError) { renderNetworkErrorInline(el, res.reason, loadStockAndRender); return; }
    stockState.stock = res.ok ? res.stock : [];
    const canTransfer = currentStockRole === 'egasi' && !currentStockBranchId && branchState.branches.length > 0;
    el.innerHTML = stockListHtml(stockState.stock, currentStockRole === 'egasi', canTransfer);
    if (res.ok && currentStockRole === 'egasi') renderOpenAuditSetting(!!res.openAuditEnabled, res.openAuditWeekday);
    el.querySelectorAll('[data-key-stock-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const r = await apiPost('/api/stock-key-toggle', { id: btn.getAttribute('data-key-stock-id'), key: !btn.getAttribute('data-key-now'), branchId: currentStockBranchId });
        if (!r.ok) alert(r.reason || 'Xatolik yuz berdi.');
        loadStockAndRender();
      });
    });
    el.querySelectorAll('[data-remove-stock-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await apiPost('/api/stock-remove', { id: btn.getAttribute('data-remove-stock-id'), branchId: currentStockBranchId });
        loadStockAndRender();
      });
    });
    el.querySelectorAll('[data-writeoff-stock-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-writeoff-stock-id');
        const item = stockState.stock.find(s => s.id === id);
        if (item) openWriteoffForm(item);
      });
    });
    el.querySelectorAll('[data-transfer-stock-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-transfer-stock-id');
        const item = stockState.stock.find(s => s.id === id);
        if (item) openTransferForm(item);
      });
    });
  }

  function openTransferForm(item) {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px;">
        <h3>Filialga o'tkazish</h3>
        <p>${escapeHtml(item.name)} — omborda: ${item.qty} ${escapeHtml(item.unit)}</p>
        <select id="transferBranchSelect">${branchOptionsHtml(null, { includeCentral: false })}</select>
        <input type="text" id="transferQtyInput" placeholder="Miqdor (${escapeHtml(item.unit)})" inputmode="decimal">
        <div class="xabar" id="transferMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="transferCancelBtn">Bekor qilish</button>
          <button class="btn" id="transferSubmitBtn">O'tkazish</button>
        </div>
      </div>
    `);

    document.getElementById('transferCancelBtn').onclick = () => overlay.remove();
    document.getElementById('transferSubmitBtn').onclick = async () => {
      const branchId = document.getElementById('transferBranchSelect').value;
      const qty = document.getElementById('transferQtyInput').value.trim();
      const msgEl = document.getElementById('transferMsg');
      if (!branchId) {
        setMsg(msgEl, 'Filialni tanlang.', 'err');
        return;
      }
      if (!qty || !Number.isFinite(Number(qty)) || Number(qty) <= 0) {
        setMsg(msgEl, 'To\'g\'ri miqdor kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'O\'tkazilmoqda...');
      const res = await apiPost('/api/stock-transfer', { stockId: item.id, branchId, qty });
      if (res.ok) {
        overlay.remove();
        loadStockAndRender();
        loadMovementsAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    };
  }

  // Backenddagi WRITEOFF_REASONS bilan bir xil (server.js) — katlet kuysa,
  // non qotib qolsa yoki yirtilsa kabi holatlarda spisaniya sababini tanlash uchun.
  const WRITEOFF_REASON_LABELS = {
    kuydi: '🔥 Kuydi',
    qotib_qoldi: '🧊 Qotib qoldi',
    yirtildi: '💔 Yirtildi / shikastlandi',
    tushib_ketdi: "🫗 Tushib ketdi / to'kildi",
    muddati_otdi: "⏳ Muddati o'tdi / buzilgan",
    boshqa: '✏️ Boshqa sabab'
  };

  function openWriteoffForm(item) {
    let selectedReason = null;
    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px;">
        <h3>🗑 Spisaniya qilish</h3>
        <p>${escapeHtml(item.name)} — omborda: ${item.qty} ${escapeHtml(item.unit)}</p>
        <input type="text" id="writeoffQtyInput" placeholder="Miqdor (${escapeHtml(item.unit)})" inputmode="decimal">
        <div class="bosh" style="margin:8px 0 4px;text-align:left;">Sababi:</div>
        <div class="type-row" id="writeoffReasonRow" style="flex-wrap:wrap;">
          ${Object.entries(WRITEOFF_REASON_LABELS).map(([k, label]) => `
            <div class="type-opt" data-writeoff-reason="${k}">${escapeHtml(label)}</div>
          `).join('')}
        </div>
        <input type="text" id="writeoffNoteInput" placeholder="Izoh (ixtiyoriy, 'Boshqa sabab'da shart)" style="margin-top:8px;">
        <div class="xabar" id="writeoffMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="writeoffCancelBtn">Bekor qilish</button>
          <button class="btn" id="writeoffSubmitBtn">Spisaniya qilish</button>
        </div>
      </div>
    `);

    document.getElementById('writeoffReasonRow').addEventListener('click', (e) => {
      const opt = e.target.closest('[data-writeoff-reason]');
      if (!opt) return;
      selectedReason = opt.getAttribute('data-writeoff-reason');
      overlay.querySelectorAll('[data-writeoff-reason]').forEach(el => {
        el.classList.toggle('selected', el.getAttribute('data-writeoff-reason') === selectedReason);
      });
    });

    document.getElementById('writeoffCancelBtn').onclick = () => overlay.remove();
    document.getElementById('writeoffSubmitBtn').onclick = async () => {
      const qty = document.getElementById('writeoffQtyInput').value.trim();
      const note = document.getElementById('writeoffNoteInput').value.trim();
      const msgEl = document.getElementById('writeoffMsg');
      if (!qty || !Number.isFinite(Number(qty)) || Number(qty) <= 0) {
        setMsg(msgEl, 'To\'g\'ri miqdor kiriting.', 'err');
        return;
      }
      if (!selectedReason) {
        setMsg(msgEl, 'Spisaniya sababini tanlang.', 'err');
        return;
      }
      if (selectedReason === 'boshqa' && !note) {
        setMsg(msgEl, '"Boshqa sabab" tanlansa, izoh yozish shart.', 'err');
        return;
      }
      setMsg(msgEl, 'Yuborilmoqda...');
      const res = await apiPost('/api/stock-writeoff', {
        id: item.id, qty, reason: selectedReason, note, branchId: currentStockBranchId
      });
      if (res.ok) {
        overlay.remove();
        loadStockAndRender();
        loadMovementsAndRender();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    };
  }

  async function loadMovementsAndRender() {
    const el = document.getElementById('stockMovements');
    if (!el) return;
    const res = await apiPost('/api/stock-movements', { branchId: currentStockBranchId });
    if (res.networkError) { renderNetworkErrorInline(el, res.reason, loadMovementsAndRender); return; }
    el.innerHTML = movementsListHtml(res.ok ? res.movements : []);
  }

  function openAuditForm() {
    const stock = stockState.stock;
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    const rowsHtml = stock.length ? stock.map(s => `
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
        <div style="flex:1; font-size:14px;">${escapeHtml(s.name)} <span style="opacity:.6;">(${s.noQty ? 'miqdor kiritilmagan' : `tizimda: ${s.qty} ${escapeHtml(s.unit)}`})</span></div>
        <input type="text" inputmode="decimal" data-audit-qty="${escapeHtml(s.id)}" placeholder="${s.noQty ? '—' : s.qty}" style="width:80px; margin:0;">
      </div>
    `).join('') : `<div class="bosh">Sklad bo'sh.</div>`;

    overlay.innerHTML = `
      <div class="modal" style="max-width:380px; max-height:80vh; overflow:auto;">
        <h3>Kunlik audit</h3>
        <p>Har bir mahsulotning haqiqiy (ko'zdan kechirilgan) qoldig'ini kiriting. Bo'sh qoldirilsa — o'zgarmaydi.</p>
        <div>${rowsHtml}</div>
        <div class="xabar" id="auditMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="auditCancelBtn">Bekor qilish</button>
          <button class="btn" id="auditSubmitBtn">Yuborish</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById('auditCancelBtn').onclick = () => overlay.remove();
    document.getElementById('auditSubmitBtn').onclick = async () => {
      const entries = [];
      overlay.querySelectorAll('[data-audit-qty]').forEach(inp => {
        const val = inp.value.trim();
        if (val === '') return;
        const num = Number(val);
        if (Number.isFinite(num) && num >= 0) {
          entries.push({ stockId: inp.getAttribute('data-audit-qty'), actualQty: num });
        }
      });
      const msgEl = document.getElementById('auditMsg');
      if (!entries.length) {
        setMsg(msgEl, 'Kamida bitta mahsulot uchun qoldiq kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Yuborilmoqda...');
      const res = await apiPost('/api/audit-submit', { entries, branchId: currentStockBranchId });
      if (res.ok) {
        overlay.remove();
        showAuditReport(res.audit);
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    };
  }

  function shortDateLabel(dateKey) {
    const parts = String(dateKey || '').split('-');
    if (parts.length !== 3) return dateKey || '';
    return `${parts[2]}.${parts[1]}`;
  }

  function trendBarChartSvg(points) {
    if (!points || !points.length) return `<div class="bosh">Hali ma'lumot yo'q.</div>`;
    const W = 300, H = 120, padTop = 10, padBottom = 20, padSide = 6;
    const chartH = H - padTop - padBottom;
    const maxAbs = Math.max(1, ...points.map(p => Math.abs(p.value)));
    const n = points.length;
    const slot = (W - padSide * 2) / n;
    const barW = Math.max(4, Math.min(22, slot * 0.55));
    const zeroY = padTop + chartH / 2;
    const bars = points.map((p, i) => {
      const cx = padSide + slot * i + slot / 2;
      const h = Math.abs(p.value) / maxAbs * (chartH / 2 - 4);
      const y = p.value >= 0 ? zeroY - h : zeroY;
      const cls = p.value >= 0 ? 'trend-bar-pos' : 'trend-bar-neg';
      return `<rect class="${cls}" x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2"></rect>
        <text class="trend-label" x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle">${escapeHtml(p.label)}</text>`;
    }).join('');
    return `
      <svg class="trend-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Sof foyda dinamikasi">
        <line class="trend-axis" x1="0" y1="${zeroY.toFixed(1)}" x2="${W}" y2="${zeroY.toFixed(1)}"></line>
        ${bars}
      </svg>
    `;
  }

  function incomeExpenseChartSvg(points) {
    if (!points || !points.length) return `<div class="bosh">Hali ma'lumot yo'q.</div>`;
    const W = 300, H = 130, padTop = 10, padBottom = 20, padSide = 6;
    const chartH = H - padTop - padBottom;
    const maxVal = Math.max(1, ...points.map(p => Math.max(p.income, p.expense)));
    const n = points.length;
    const slot = (W - padSide * 2) / n;
    const barW = Math.max(3, Math.min(11, slot * 0.32));
    const gap = 2;
    const baseY = padTop + chartH;
    const bars = points.map((p, i) => {
      const cx = padSide + slot * i + slot / 2;
      const hIncome = p.income / maxVal * chartH;
      const hExpense = p.expense / maxVal * chartH;
      const xIncome = cx - barW - gap / 2;
      const xExpense = cx + gap / 2;
      return `
        <rect class="trend-bar-income" x="${xIncome.toFixed(1)}" y="${(baseY - hIncome).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, hIncome).toFixed(1)}" rx="2"></rect>
        <rect class="trend-bar-expense" x="${xExpense.toFixed(1)}" y="${(baseY - hExpense).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, hExpense).toFixed(1)}" rx="2"></rect>
        <text class="trend-label" x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle">${escapeHtml(p.label)}</text>
      `;
    }).join('');
    return `
      <svg class="trend-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Savdo va xarajat dinamikasi">
        <line class="trend-axis" x1="0" y1="${baseY.toFixed(1)}" x2="${W}" y2="${baseY.toFixed(1)}"></line>
        ${bars}
      </svg>
      <div class="chart-legend">
        <div class="chart-legend-item"><span class="chart-legend-dot income"></span>Kirim</div>
        <div class="chart-legend-item"><span class="chart-legend-dot expense"></span>Chiqim</div>
      </div>
    `;
  }

  function categoryBarChartHtml(rows) {
    if (!rows || !rows.length) return '';
    const maxSum = Math.max(1, ...rows.map(r => r.sum));
    return rows.map(r => `
      <div class="cat-bar-row">
        <div class="cat-bar-top"><span class="cat-bar-name">${escapeHtml(r.name)}</span><span class="cat-bar-sum">${cfFormatSum(r.sum)}</span></div>
        <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${Math.max(3, Math.round(r.sum / maxSum * 100))}%;"></div></div>
      </div>
    `).join('');
  }

  let cashflowState = { period: 'today', branchId: undefined };

  function cashflowLocationOptionsHtml(selected) {
    const parts = [`<option value="__all__" ${selected === undefined ? 'selected' : ''}>Barcha joylashuvlar (umumiy)</option>`];
    parts.push(`<option value="" ${selected === null ? 'selected' : ''}>${escapeHtml(centralLocationLabel())}</option>`);
    for (const b of branchState.branches) {
      parts.push(`<option value="${escapeHtml(b.id)}" ${selected === b.id ? 'selected' : ''}>${escapeHtml(b.name)}</option>`);
    }
    return parts.join('');
  }
  let cashflowCategories = { ijara: 'Ijara', maosh: 'Maosh', kommunal: 'Kommunal', mahsulot: 'Mahsulot xaridi', boshqa: 'Boshqa' };

  function cfFormatSum(n) {
    return fmtNum(n) + " so'm";
  }

  function cfCategoryOptionsHtml() {
    return Object.entries(cashflowCategories).map(([k, label]) => `<option value="${escapeHtml(k)}">${escapeHtml(label)}</option>`).join('');
  }

  function cashflowStatsHtml(cf) {
    const bucket = cf[cashflowState.period];
    const netClass = bucket.net >= 0 ? 'positive' : 'negative';
    const paymentRows = Object.entries(bucket.paymentBreakdown || {})
      .filter(([, sum]) => sum > 0)
      .map(([key, sum]) => `
        <button type="button" class="profile-row cf-payment-row" data-cf-payment-type="${escapeHtml(key)}" style="width:100%; text-align:left; cursor:pointer; background:none; border:none;">
          <b>${escapeHtml(PAYMENT_TYPE_LABELS[key] || key)}:</b> ${cfFormatSum(sum)}
        </button>
      `).join('');
    return `
      <div class="cf-stats">
        <div class="cf-stat income">
          <div class="cf-label">Kirim (savdo)</div>
          <div class="cf-val">${cfFormatSum(bucket.income)}</div>
        </div>
        <div class="cf-stat expense">
          <div class="cf-label">Chiqim (xarajat)</div>
          <div class="cf-val">${cfFormatSum(bucket.expense)}</div>
        </div>
        <div class="cf-stat net ${netClass}" style="grid-column: 1 / -1;">
          <div class="cf-label">Sof foyda</div>
          <div class="cf-val">${cfFormatSum(bucket.net)}</div>
        </div>
      </div>
      <div class="kartochka" style="margin-top:10px;">
        <h2>Kassa va dostavka (alohida)</h2>
        <div class="profile-row"><b>Kassadagi pul</b> (olib ketish + kartali dostavka): ${cfFormatSum(bucket.kassaIncome)}</div>
        ${cfKassaBreakdownHtml(bucket.kassaBreakdown)}
        <div class="profile-row"><b>Kuryer qo'lidagi naqd pul:</b> ${cfFormatSum(bucket.dostavkaIncome)} (${bucket.dostavkaOrderCount} ta buyurtma)</div>
      </div>
      ${paymentRows ? `
      <div class="kartochka" style="margin-top:10px;">
        <h2>To'lov turi bo'yicha</h2>
        <div class="bosh" style="margin-bottom:6px;">Buyurtmalar tarixini shu turda ko'rish uchun bosing.</div>
        ${paymentRows}
      </div>` : ''}
      <div class="bosh" style="margin-top:8px;">Buyurtmalar soni: ${bucket.orderCount}</div>
      ${cfCategoryBreakdownHtml(bucket.byCategory)}
    `;
  }

  function cfKassaBreakdownHtml(kassaBreakdown) {
    if (!kassaBreakdown) return '';
    const rows = Object.entries(kassaBreakdown)
      .filter(([key, sum]) => key !== 'dostavka_orqali' && sum > 0)
      .map(([key, sum]) => `<div>${escapeHtml(PAYMENT_TYPE_LABELS[key] || key)}: ${cfFormatSum(sum)}</div>`)
      .join('');
    if (!rows) return '';
    return `<div class="bosh" style="margin:2px 0 8px 0; padding-left:4px;">${rows}</div>`;
  }

  function cfCategoryBreakdownHtml(byCategory) {
    if (!byCategory) return '';
    const rows = Object.entries(byCategory)
      .filter(([, sum]) => sum > 0)
      .map(([key, sum]) => ({ name: cashflowCategories[key] || key, sum }))
      .sort((a, b) => b.sum - a.sum);
    if (!rows.length) return '';
    return `
      <div class="kartochka" style="margin-top:10px;">
        <h2>Xarajat kategoriyalari</h2>
        ${categoryBarChartHtml(rows)}
      </div>
    `;
  }

  function cashflowExpensesHtml(expenses) {
    if (!expenses.length) return `<div class="bosh">Xarajat kiritilmagan.</div>`;
    return expenses.map(e => `
      <div class="cf-expense-item">
        <div>
          <div class="cf-e-amount">-${cfFormatSum(e.amount)}</div>
          <div class="cf-e-note">${escapeHtml(cashflowCategories[e.category] || 'Boshqa')}${e.note ? ' — ' + escapeHtml(e.note) : ''}</div>
          <div class="cf-e-date">${new Date(e.createdAt).toLocaleString('uz-UZ')}</div>
        </div>
        <button data-remove-expense="${escapeHtml(e.id)}">O'chirish</button>
      </div>
    `).join('');
  }

  function renderCashflowScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Moliya</div>
        <button class="btn ikkinchi" id="cfBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <button class="btn ikkinchi" id="cfZReportBtn" style="margin-bottom:12px;">${icon('clipboard', 'icon-xs')} Kunlik Z-hisobot</button>
        <button class="btn ikkinchi" id="cfOrderHistoryBtn" style="margin-bottom:12px;">${icon('clipboard', 'icon-xs')} Buyurtmalar tarixi</button>
        ${branchState.branches.length ? `
        <div class="kartochka">
          <h2>Joylashuv</h2>
          <select id="cfBranchSelect">${cashflowLocationOptionsHtml(cashflowState.branchId)}</select>
        </div>` : ''}
        <div class="tab-row">
          <div class="tab-opt ${cashflowState.period === 'today' ? 'selected' : ''}" data-cf-period="today">Smena</div>
          <div class="tab-opt ${cashflowState.period === 'week' ? 'selected' : ''}" data-cf-period="week">Hafta</div>
          <div class="tab-opt ${cashflowState.period === 'month' ? 'selected' : ''}" data-cf-period="month">Oy</div>
        </div>
        <div id="cfStats"><div class="bosh">Yuklanmoqda...</div></div>
        <div class="kartochka chart-card">
          <h2>${icon('trending-up', 'icon-xs')} Savdo va xarajat dinamikasi</h2>
          <div class="bosh">Oxirgi yopilgan kunlar bo'yicha (Z-hisobot asosida).</div>
          <div id="cfTrendChart"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        ${branchState.branches.length ? `
        <div class="kartochka">
          <h2>Filiallar solishtiruvi</h2>
          <div id="cfBranchReport"><div class="bosh">Yuklanmoqda...</div></div>
        </div>` : ''}
        <div class="kartochka">
          <h2>Xarajat qo'shish</h2>
          ${branchState.branches.length ? `<select id="cfExpenseBranchSelect">${branchOptionsHtml(cashflowState.branchId || null)}</select>` : ''}
          <input type="text" id="cfAmountInput" placeholder="Summa (so'm)" inputmode="numeric">
          <select id="cfCategoryInput">${cfCategoryOptionsHtml()}</select>
          <input type="text" id="cfNoteInput" placeholder="Izoh (ixtiyoriy)">
          <button class="btn" id="cfAddExpenseBtn">Qo'shish</button>
          <div class="xabar" id="cfExpenseMsg"></div>
        </div>
        <div class="kartochka">
          <h2>So'nggi xarajatlar</h2>
          <div id="cfExpenseList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
      </div>
    `);

    document.getElementById('cfBackBtn').addEventListener('click', () => onBack && onBack());
    document.getElementById('cfZReportBtn').addEventListener('click', () => {
      renderZReportScreen(profile, () => renderCashflowScreen(profile, onBack));
    });
    document.getElementById('cfOrderHistoryBtn').addEventListener('click', () => {
      renderOrderHistoryScreen(profile, () => renderCashflowScreen(profile, onBack));
    });

    document.querySelector('.tab-row').addEventListener('click', (e) => {
      const p = e.target.getAttribute('data-cf-period');
      if (!p || p === cashflowState.period) return;
      cashflowState.period = p;
      renderCashflowScreen(profile, onBack);
    });

    const cfBranchSelectEl = document.getElementById('cfBranchSelect');
    if (cfBranchSelectEl) {
      cfBranchSelectEl.addEventListener('change', (e) => {
        const v = e.target.value;
        cashflowState.branchId = v === '__all__' ? undefined : (v || null);
        renderCashflowScreen(profile, onBack);
      });
    }

    document.getElementById('cfAddExpenseBtn').addEventListener('click', async () => {
      const amount = document.getElementById('cfAmountInput').value.trim();
      const category = document.getElementById('cfCategoryInput').value;
      const note = document.getElementById('cfNoteInput').value.trim();
      const branchSelectEl = document.getElementById('cfExpenseBranchSelect');
      const branchId = branchSelectEl ? (branchSelectEl.value || null) : null;
      const msgEl = document.getElementById('cfExpenseMsg');
      if (!amount || !/^\d+$/.test(amount) || parseInt(amount, 10) <= 0) {
        setMsg(msgEl, 'To\'g\'ri summa kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/expense-add', { amount, category, note, branchId });
      if (res.ok) {
        document.getElementById('cfAmountInput').value = '';
        document.getElementById('cfNoteInput').value = '';
        loadCashflowData(profile, onBack);
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    loadCashflowData(profile, onBack);
    loadCfTrendChart();
    if (branchState.branches.length) loadBranchReportAndRender();
  }

  async function loadCfTrendChart() {
    const el = document.getElementById('cfTrendChart');
    if (!el) return;
    const res = await apiPost('/api/z-report-list', { branchId: cashflowState.branchId });
    if (res.networkError) { renderNetworkErrorInline(el, res.reason, loadCfTrendChart); return; }
    if (!res.ok || !res.reports || !res.reports.length) {
      el.innerHTML = `<div class="bosh">Grafik uchun hali yopilgan kun yo'q. "Kunlik Z-hisobot" bo'limidan kunni yoping.</div>`;
      return;
    }
    const points = res.reports.slice(0, 7).slice().reverse().map(z => ({
      label: shortDateLabel(z.date), income: z.income, expense: z.expense
    }));
    el.innerHTML = incomeExpenseChartSvg(points);
  }

  function branchReportHtml(report) {
    if (!report || !report.length) return `<div class="bosh">Ma'lumot yo'q.</div>`;
    const maxIncome = Math.max(1, ...report.map(r => r.income));
    return report.map(r => `
      <div class="menu-item">
        <div style="flex:1;">
          <div class="m-name">${escapeHtml(r.branchName)}</div>
          <div class="m-price">${cfFormatSum(r.income)} · ${r.orderCount} buyurtma · o'rtacha chek: ${cfFormatSum(r.avgCheck)}</div>
          <div style="background:rgba(120,120,120,.2); border-radius:4px; height:6px; margin-top:6px; overflow:hidden;">
            <div style="background:var(--tg-theme-button-color,#2ea6ff); height:100%; width:${Math.round(r.income / maxIncome * 100)}%;"></div>
          </div>
        </div>
      </div>
    `).join('');
  }

  async function loadBranchReportAndRender() {
    const el = document.getElementById('cfBranchReport');
    if (!el) return;
    const res = await apiPost('/api/branch-report', { period: cashflowState.period });
    if (res.networkError) { renderNetworkErrorInline(el, res.reason, loadBranchReportAndRender); return; }
    el.innerHTML = branchReportHtml(res.ok ? res.report : []);
  }

  async function loadCashflowData(profile, onBack) {
    const statsEl = document.getElementById('cfStats');
    const listEl = document.getElementById('cfExpenseList');
    const msgEl = document.getElementById('cfExpenseMsg');
    if (!statsEl || !listEl) return;
    const res = await apiPost('/api/cashflow', { branchId: cashflowState.branchId });
    if (res.networkError) {
      renderNetworkErrorInline(statsEl, res.reason, () => loadCashflowData(profile, onBack));
      listEl.innerHTML = '';
      return;
    }
    if (!res.ok) {
      statsEl.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    if (msgEl) { msgEl.textContent = ''; msgEl.className = 'xabar'; }
    if (res.categories) cashflowCategories = res.categories;
    statsEl.innerHTML = cashflowStatsHtml(res.cashflow);
    listEl.innerHTML = cashflowExpensesHtml(res.expenses);

    statsEl.querySelectorAll('[data-cf-payment-type]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pt = btn.getAttribute('data-cf-payment-type');
        orderHistoryState = { dateFrom: '', dateTo: '', employeeId: '', paymentType: pt, orderType: '', page: 1 };
        renderOrderHistoryScreen(profile, () => renderCashflowScreen(profile, onBack));
      });
    });

    listEl.querySelectorAll('[data-remove-expense]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await apiPost('/api/expense-remove', { id: btn.getAttribute('data-remove-expense') });
        loadCashflowData(profile, onBack);
      });
    });
  }

  let aiState = { period: 'week' };

  let aiChatState = { messages: [], sending: false };
  const AI_SUGGESTIONS = [
    "Bugun foyda qancha bo'ldi?",
    'Eng ko\'p sotilgan taom qaysi?',
    "Ertaga sklad kerakmi?",
    'Bu hafta qanday o\'tdi?'
  ];

  function aiTopItemsHtml(topItems) {
    if (!topItems || !topItems.length) return `<div class="bosh">Bu davrda buyurtma bo'lmagan.</div>`;
    const maxQty = Math.max(1, ...topItems.map(it => it.qty));
    return topItems.map((it, i) => `
      <div class="menu-item">
        <div style="flex:1;">
          <div class="m-name">${i + 1}. ${escapeHtml(it.name)}</div>
          <div class="m-price">${it.qty} dona · ${cfFormatSum(it.revenue)}</div>
          <div style="background:rgba(120,120,120,.2); border-radius:4px; height:6px; margin-top:6px; overflow:hidden;">
            <div style="background:var(--tg-theme-button-color,#2ea6ff); height:100%; width:${Math.round(it.qty / maxQty * 100)}%;"></div>
          </div>
        </div>
      </div>
    `).join('');
  }

  function aiPeakHtml(topHours, topDays) {
    const hoursText = (topHours && topHours.length)
      ? topHours.map(h => `${h.hour}:00 (${h.count} ta)`).join(', ')
      : 'Ma\'lumot yo\'q';
    const daysText = (topDays && topDays.length)
      ? topDays.map(d => `${d.dayLabel} (${d.count} ta)`).join(', ')
      : 'Ma\'lumot yo\'q';
    return `
      <div class="profile-row"><b>Eng band soatlar:</b> ${escapeHtml(hoursText)}</div>
      <div class="profile-row"><b>Eng band kunlar:</b> ${escapeHtml(daysText)}</div>
    `;
  }

  function aiForecastHtml(forecast) {
    if (!forecast || !forecast.length) return `<div class="bosh">Prognoz uchun yetarli sklad harakati tarixi yo'q (oxirgi 7 kun).</div>`;
    const urgentCount = forecast.filter(f => f.urgent).length;
    const urgentNote = urgentCount
      ? `<div class="xabar err" style="margin-bottom:8px;">⚠️ ${urgentCount} ta mahsulot 3 kun ichida tugashi mumkin.</div>`
      : '';
    return urgentNote + forecast.slice(0, 10).map(f => `
      <div class="menu-item">
        <div style="flex:1;">
          <div class="m-name">${escapeHtml(f.name)}${f.urgent ? ' ' + icon('warning', 'icon-xs icon-warning') : ''}</div>
          <div class="m-price">Bor: ${f.currentQty} ${escapeHtml(f.unit)} · Kunlik o'rtacha sarf: ${f.avgDailyUsage} ${escapeHtml(f.unit)}</div>
          <div class="m-price">${f.daysLeft === null ? 'Muddatni hisoblab bo\'lmadi' : (f.daysLeft < 1 ? 'Bugun-erta tugashi mumkin' : `Taxminan ${f.daysLeft} kunga yetadi`)}</div>
        </div>
      </div>
    `).join('');
  }

  function aiChatMessagesHtml() {
    if (!aiChatState.messages.length) {
      return `<div class="ai-msg-empty">Savolingizni yozing yoki quyidagi takliflardan birini tanlang.</div>`;
    }
    const bubbles = aiChatState.messages.map(m => `
      <div class="ai-msg ${m.role}">
        <div class="ai-msg-bubble${m.isError ? ' err' : ''}">${escapeHtml(m.text)}</div>
      </div>
    `).join('');
    const typing = aiChatState.sending ? `
      <div class="ai-msg bot">
        <div class="ai-msg-bubble">
          <div class="ai-typing-bubble"><span class="ai-typing-dot"></span><span class="ai-typing-dot"></span><span class="ai-typing-dot"></span></div>
        </div>
      </div>
    ` : '';
    return bubbles + typing;
  }

  function aiScrollChatToBottom() {
    const el = document.getElementById('aiChatMessages');
    if (el) el.scrollTop = el.scrollHeight;
  }

  function aiRenderChat() {
    const el = document.getElementById('aiChatMessages');
    if (!el) return;
    el.innerHTML = aiChatMessagesHtml();
    aiScrollChatToBottom();
  }

  async function aiSendQuestion(question) {
    const qTrim = (question || '').trim();
    if (!qTrim || aiChatState.sending) return;
    aiChatState.messages.push({ role: 'user', text: qTrim });
    aiChatState.sending = true;
    aiRenderChat();

    const input = document.getElementById('aiQuestionInput');
    const sendBtn = document.getElementById('aiSendBtn');
    if (input) input.value = '';
    if (sendBtn) sendBtn.disabled = true;

    const res = await apiPost('/api/ai-ask', { question: qTrim });
    aiChatState.sending = false;
    if (res.ok) {
      aiChatState.messages.push({ role: 'bot', text: res.answer });
    } else {
      aiChatState.messages.push({ role: 'bot', text: res.reason || 'Xatolik yuz berdi.', isError: true });
    }
    aiRenderChat();
    if (sendBtn) sendBtn.disabled = false;
    if (input) input.focus();
  }

  function renderAiScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">AI tahlil</div>
        <button class="btn ikkinchi" id="aiBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="tab-row">
          <div class="tab-opt ${aiState.period === 'week' ? 'selected' : ''}" data-ai-period="week">Hafta</div>
          <div class="tab-opt ${aiState.period === 'month' ? 'selected' : ''}" data-ai-period="month">Oy</div>
          <div class="tab-opt ${aiState.period === 'all' ? 'selected' : ''}" data-ai-period="all">Hammasi</div>
        </div>
        <div class="kartochka">
          <h2>Eng ko'p sotilgan taomlar</h2>
          <div id="aiTopItems"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="kartochka">
          <h2>Pik vaqtlar</h2>
          <div id="aiPeak"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="kartochka">
          <h2>Ertangi sklad ehtiyoji (prognoz)</h2>
          <div id="aiForecast"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="kartochka">
          <h2>📊 Kunlik savdo hisoboti (Z-hisobot)</h2>
          <div class="bosh" style="margin-bottom:8px;">Har kuni soat 08:00 (Toshkent) o'tgan kunning savdo/xarajat hisoboti avtomatik Telegram'ga yuboriladi.</div>
          <label class="check-label" style="font-size:var(--fs-body);">
            <input type="checkbox" id="dailyReportToggle">
            Avtomatik kunlik hisobotni yoqish
          </label>
          <div id="dailyReportText" class="bosh" style="margin-top:8px;">Yuklanmoqda...</div>
          <button class="btn ikkinchi" id="dailyReportSendBtn" style="margin-top:10px;">Hozir yubor</button>
          <div class="xabar" id="dailyReportMsg"></div>
        </div>
        <div class="kartochka">
          <h2>🤖 AI Direktor — kunlik hisobot</h2>
          <div class="bosh" style="margin-bottom:8px;">Har kuni soat 08:00 (Toshkent) shu hisobot avtomatik Telegram'ga yuboriladi.</div>
          <label class="check-label" style="font-size:var(--fs-body);">
            <input type="checkbox" id="aiDirDailyToggle">
            Avtomatik kunlik hisobotni yoqish
          </label>
          <div id="aiDirDailyText" class="bosh" style="margin-top:8px;">Yuklanmoqda...</div>
          <button class="btn ikkinchi" id="aiDirDailySendBtn" style="margin-top:10px;">Hozir yubor</button>
          <div class="xabar" id="aiDirDailyMsg"></div>
        </div>
        <div class="kartochka">
          <h2>📅 AI Direktor — haftalik hisobot</h2>
          <div class="bosh" style="margin-bottom:8px;">Har Dushanba soat 08:00 (Toshkent) haftalik yig'ma hisobot avtomatik Telegram'ga yuboriladi.</div>
          <label class="check-label" style="font-size:var(--fs-body);">
            <input type="checkbox" id="aiDirWeeklyToggle">
            Avtomatik haftalik hisobotni yoqish
          </label>
          <div id="aiDirWeeklyText" class="bosh" style="margin-top:8px;">Yuklanmoqda...</div>
          <button class="btn ikkinchi" id="aiDirWeeklySendBtn" style="margin-top:10px;">Hozir yubor</button>
          <div class="xabar" id="aiDirWeeklyMsg"></div>
        </div>
        <div class="kartochka ai-chat-card">
          <h2>${icon('ai', 'icon-xs')} AI-yordamchi</h2>
          <div class="ai-chat-messages" id="aiChatMessages">${aiChatMessagesHtml()}</div>
          <div class="ai-suggest-row" id="aiSuggestRow">
            ${AI_SUGGESTIONS.map(s => `<button type="button" class="ai-suggest-chip" data-ai-suggest="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}
          </div>
          <div class="ai-chat-input-row">
            <input type="text" id="aiQuestionInput" placeholder="Savolingizni yozing...">
            <button class="btn ai-send-btn" id="aiSendBtn" aria-label="Yuborish">${icon('send')}</button>
          </div>
        </div>
      </div>
    `);

    document.getElementById('aiBackBtn').addEventListener('click', () => onBack && onBack());

    document.querySelector('.tab-row').addEventListener('click', (e) => {
      const p = e.target.getAttribute('data-ai-period');
      if (!p || p === aiState.period) return;
      aiState.period = p;
      renderAiScreen(profile, onBack);
    });

    const questionInput = document.getElementById('aiQuestionInput');
    document.getElementById('aiSendBtn').addEventListener('click', () => aiSendQuestion(questionInput.value));
    questionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); aiSendQuestion(questionInput.value); }
    });
    document.getElementById('aiSuggestRow').addEventListener('click', (e) => {
      const q = e.target.getAttribute('data-ai-suggest');
      if (q) aiSendQuestion(q);
    });

    document.getElementById('dailyReportToggle').addEventListener('change', async (e) => {
      const checked = e.target.checked;
      e.target.disabled = true;
      const res = await apiPost('/api/daily-report-toggle', { enabled: checked });
      e.target.disabled = false;
      if (!res.ok) { e.target.checked = !checked; alert(res.reason || 'Xatolik yuz berdi.'); }
    });
    document.getElementById('dailyReportSendBtn').addEventListener('click', async () => {
      const btn = document.getElementById('dailyReportSendBtn');
      const msgEl = document.getElementById('dailyReportMsg');
      btn.disabled = true;
      const res = await apiPost('/api/daily-report-send-now');
      btn.disabled = false;
      if (!res.ok) { msgEl.textContent = res.reason || 'Xatolik yuz berdi.'; msgEl.className = 'xabar err'; return; }
      setMsg(msgEl, 'Yuborildi — Telegram\'dagi bot xabarini tekshiring.', 'ok');
    });

    document.getElementById('aiDirDailyToggle').addEventListener('change', async (e) => {
      const checked = e.target.checked;
      e.target.disabled = true;
      const res = await apiPost('/api/ai-director-toggle', { enabled: checked });
      e.target.disabled = false;
      if (!res.ok) { e.target.checked = !checked; alert(res.reason || 'Xatolik yuz berdi.'); }
    });
    document.getElementById('aiDirDailySendBtn').addEventListener('click', async () => {
      const btn = document.getElementById('aiDirDailySendBtn');
      const msgEl = document.getElementById('aiDirDailyMsg');
      btn.disabled = true;
      const res = await apiPost('/api/ai-director-send-now');
      btn.disabled = false;
      if (!res.ok) { msgEl.textContent = res.reason || 'Xatolik yuz berdi.'; msgEl.className = 'xabar err'; return; }
      setMsg(msgEl, 'Yuborildi — Telegram\'dagi bot xabarini tekshiring.', 'ok');
    });

    document.getElementById('aiDirWeeklyToggle').addEventListener('change', async (e) => {
      const checked = e.target.checked;
      e.target.disabled = true;
      const res = await apiPost('/api/ai-director-weekly-toggle', { enabled: checked });
      e.target.disabled = false;
      if (!res.ok) { e.target.checked = !checked; alert(res.reason || 'Xatolik yuz berdi.'); }
    });
    document.getElementById('aiDirWeeklySendBtn').addEventListener('click', async () => {
      const btn = document.getElementById('aiDirWeeklySendBtn');
      const msgEl = document.getElementById('aiDirWeeklyMsg');
      btn.disabled = true;
      const res = await apiPost('/api/ai-director-weekly-send-now');
      btn.disabled = false;
      if (!res.ok) { msgEl.textContent = res.reason || 'Xatolik yuz berdi.'; msgEl.className = 'xabar err'; return; }
      setMsg(msgEl, 'Yuborildi — Telegram\'dagi bot xabarini tekshiring.', 'ok');
    });

    aiRenderChat();
    loadAiData();
    loadAiDirectorPreviews();
  }

  async function loadAiDirectorPreviews() {
    const dailyReportTextEl = document.getElementById('dailyReportText');
    const dailyReportToggleEl = document.getElementById('dailyReportToggle');
    if (dailyReportTextEl) {
      const res = await apiPost('/api/daily-report-preview');
      if (res.ok) {
        dailyReportTextEl.innerHTML = `<div style="white-space:pre-line;">${res.text}</div>` +
          (res.sentToday ? `<div class="bosh" style="margin-top:6px;">✅ Bugun allaqachon yuborilgan.</div>` : '');
        dailyReportToggleEl.checked = res.enabled;
      } else if (res.blockedFeature) {
        renderFeatureBlockedInline(dailyReportTextEl, res.reason);
      } else {
        dailyReportTextEl.textContent = res.reason || 'Yuklab bo\'lmadi.';
      }
    }

    const dailyTextEl = document.getElementById('aiDirDailyText');
    const dailyToggle = document.getElementById('aiDirDailyToggle');
    if (dailyTextEl) {
      const res = await apiPost('/api/ai-director-preview');
      if (res.ok) {
        dailyTextEl.innerHTML = `<div style="white-space:pre-line;">${res.text}</div>` +
          (res.sentToday ? `<div class="bosh" style="margin-top:6px;">✅ Bugun allaqachon yuborilgan.</div>` : '');
        dailyToggle.checked = res.enabled;
      } else if (res.blockedFeature) {
        renderFeatureBlockedInline(dailyTextEl, res.reason);
      } else {
        dailyTextEl.textContent = res.reason || 'Yuklab bo\'lmadi.';
      }
    }

    const weeklyTextEl = document.getElementById('aiDirWeeklyText');
    const weeklyToggle = document.getElementById('aiDirWeeklyToggle');
    if (weeklyTextEl) {
      const res = await apiPost('/api/ai-director-weekly-preview');
      if (res.ok) {
        weeklyTextEl.innerHTML = `<div style="white-space:pre-line;">${res.text}</div>` +
          (res.sentThisWeek ? `<div class="bosh" style="margin-top:6px;">✅ Shu hafta allaqachon yuborilgan.</div>` : '');
        weeklyToggle.checked = res.enabled;
      } else if (res.blockedFeature) {
        renderFeatureBlockedInline(weeklyTextEl, res.reason);
      } else {
        weeklyTextEl.textContent = res.reason || 'Yuklab bo\'lmadi.';
      }
    }
  }

  async function loadAiData() {
    const topEl = document.getElementById('aiTopItems');
    const peakEl = document.getElementById('aiPeak');
    const forecastEl = document.getElementById('aiForecast');
    if (!topEl) return;
    const res = await apiPost('/api/ai-analytics', { period: aiState.period });
    if (res.networkError) {
      renderNetworkErrorInline(topEl, res.reason, loadAiData);
      peakEl.innerHTML = '';
      forecastEl.innerHTML = '';
      return;
    }
    if (!res.ok) {
      if (res.blockedFeature) {
        renderFeatureBlockedInline(topEl, res.reason);
      } else {
        topEl.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      }
      peakEl.innerHTML = '';
      forecastEl.innerHTML = '';
      return;
    }
    topEl.innerHTML = aiTopItemsHtml(res.topItems);
    peakEl.innerHTML = aiPeakHtml(res.topHours, res.topDays);
    forecastEl.innerHTML = aiForecastHtml(res.forecast);
  }

  let staffControlState = { period: 'month' };
  const STAFF_ACTION_LABELS = {
    buyurtma_yaratdi: 'Buyurtma yaratdi',
    holat_tayyorlanmoqda: 'Tayyorlanmoqda deb belgiladi',
    holat_tayyor: 'Tayyor deb belgiladi',
    yetkazdi: 'Yetkazib berdi',
    sklad_kirim: 'Skladga kirim qildi',
    audit_topshirdi: 'Audit topshirdi',
    smena_boshladi: 'Smenani boshladi',
    smena_tugatdi: 'Smenani tugatdi'
  };

  function staffPerformanceHtml(report) {
    if (!report || !report.length) return `<div class="bosh">Hali xodim qo'shilmagan.</div>`;
    return report.map((s, i) => `
      <div class="owner-item">
        <div>
          <div class="owner-id">${i + 1}. ${escapeHtml(s.fullName || (s.username ? '@' + s.username : 'ID: ' + s.id))}${s.isTop ? ' ' + icon('trophy', 'icon-xs icon-warning') : ''}</div>
          <div class="owner-username">${escapeHtml(s.roleLabel)}${(s.fullName && s.username) ? ` · @${escapeHtml(s.username)}` : ''}</div>
          <div class="owner-expiry">Amallar: ${s.actionCount} ta${s.errorCount ? ` · Kamomad: ${s.errorCount} ta` : ''}</div>
        </div>
        <div class="rating-badge">${s.score}<div class="rating-unit">ball</div></div>
      </div>
    `).join('');
  }

  function notificationErrorLogHtml(entries) {
    if (!entries || !entries.length) return `<div class="bosh">Hammasi joyida — yaqinda yetkazilmagan bildirishnoma yo'q.</div>`;
    return entries.map(e => `
      <div class="owner-item">
        <div>
          <div class="owner-id">${escapeHtml(e.targetName || ('ID: ' + e.targetId))}</div>
          <div class="owner-username">${escapeHtml(e.context || '')}</div>
          <div class="owner-expiry" style="color:var(--danger);">${escapeHtml(e.reason)} · ${timeAgo(e.createdAt)}</div>
        </div>
      </div>
    `).join('');
  }

  function staffActivityLogHtml(entries) {
    if (!entries || !entries.length) return `<div class="bosh">Hali amal qayd etilmagan.</div>`;
    return entries.map(e => `
      <div class="cf-expense-item">
        <div>
          <div class="cf-e-note"><b>${escapeHtml(e.displayName)}</b> (${escapeHtml(e.roleLabel)}) — ${escapeHtml(STAFF_ACTION_LABELS[e.action] || e.action)}</div>
          ${e.note ? `<div class="cf-e-note">${escapeHtml(e.note)}</div>` : ''}
          <div class="cf-e-date">${new Date(e.createdAt).toLocaleString('uz-UZ')}</div>
        </div>
      </div>
    `).join('');
  }

  function renderStaffControlScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Xodimlar</div>
        <button class="btn ikkinchi" id="scBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <h2>Xodim qo'shish</h2>
          <input type="text" id="staffInput" placeholder="Telegram ID, @username yoki t.me havolasi">
          <div class="staff-hint" style="margin-top:8px;">Lavozim:</div>
          <div class="staff-role-grid">
            <label class="check-label"><input type="checkbox" class="staffRoleAddCheckbox" value="kassir" checked> Kassir</label>
            <label class="check-label"><input type="checkbox" class="staffRoleAddCheckbox" value="egasi"> Egasi (hamkor — to'liq huquq)</label>
          </div>
          <select id="staffBranchInput">
            <option value="">— Markaziy (filialsiz) —</option>
          </select>
          <button class="btn" id="addStaffBtn">Xodim qo'shish</button>
          <div class="xabar" id="staffMsg"></div>
          <div class="staff-hint" style="margin-top:14px; border-top:1px solid var(--border-color); padding-top:12px;">
            Yoki xodimning ID/username'ini bilmasangiz — yuqorida lavozim(lar)ni belgilab, bir martalik havola yarating. Xodim shu havolani bosib botni ochsa, avtomatik shu lavozim(lar) bilan qo'shiladi.<br>
            <b>Eslatma:</b> "Egasi (hamkor)" huquqi havola orqali berilmaydi — buni faqat yuqorida ID/username kiritib, to'g'ridan-to'g'ri qo'shishda tanlash mumkin.
          </div>
          <button class="btn ikkinchi" id="createStaffInviteBtn" style="margin-top:8px;">${icon('link', 'icon-xs')} Bir martalik havola yaratish</button>
          <div id="staffInviteLinkWrap"></div>
          <div class="xabar" id="staffInviteMsg"></div>
        </div>
        <div class="kartochka">
          <h2>Xodimlar ro'yxati</h2>
          <div class="owner-list" id="staffList"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="section-label">${icon('bar-chart', 'icon-xs')} Nazorat</div>
        <div class="tab-row">
          <div class="tab-opt ${staffControlState.period === 'week' ? 'selected' : ''}" data-sc-period="week">Hafta</div>
          <div class="tab-opt ${staffControlState.period === 'month' ? 'selected' : ''}" data-sc-period="month">30 kun</div>
          <div class="tab-opt ${staffControlState.period === 'all' ? 'selected' : ''}" data-sc-period="all">Hammasi</div>
        </div>
        <div class="kartochka">
          <h2>Xodimlar reytingi</h2>
          <div id="scRating"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="kartochka">
          <h2>So'nggi amallar (jurnal)</h2>
          <div id="scLog"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div class="kartochka">
          <h2>Bildirishnoma xatolari</h2>
          <div class="staff-hint">Xodimga Telegram orqali xabar yetib bormagan holatlar (odatda xodim botga hali <code>/start</code> bosmagan yoki uni block qilgan bo'lsa yuz beradi).</div>
          <div id="scNotifErrors" style="margin-top:8px;"><div class="bosh">Yuklanmoqda...</div></div>
          <button class="btn ikkinchi" id="clearNotifErrorsBtn" style="margin-top:8px;">Jurnalni tozalash</button>
        </div>
      </div>
    `);

    document.getElementById('scBackBtn').addEventListener('click', () => onBack && onBack());
    document.querySelector('.tab-row').addEventListener('click', (e) => {
      const p = e.target.getAttribute('data-sc-period');
      if (!p || p === staffControlState.period) return;
      staffControlState.period = p;
      renderStaffControlScreen(profile, onBack);
    });

    document.getElementById('addStaffBtn').addEventListener('click', async () => {
      const val = document.getElementById('staffInput').value.trim();
      const roles = Array.from(document.querySelectorAll('.staffRoleAddCheckbox:checked')).map(cb => cb.value);
      const branchId = document.getElementById('staffBranchInput').value;
      const msgEl = document.getElementById('staffMsg');
      if (!val) {
        setMsg(msgEl, 'Iltimos, ID yoki username kiriting.', 'err');
        return;
      }
      if (!roles.length) {
        setMsg(msgEl, 'Kamida bitta lavozim belgilang.', 'err');
        return;
      }
      setMsg(msgEl, 'Qo\'shilmoqda...');
      const res = await apiPost('/api/add-staff', { input: val, roles, branchId });
      if (res.ok) {
        setMsg(msgEl, 'Xodim qo\'shildi.', 'ok');
        document.getElementById('staffInput').value = '';
        document.querySelectorAll('.staffRoleAddCheckbox').forEach(cb => cb.checked = false);
        loadStaffAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    document.getElementById('createStaffInviteBtn').addEventListener('click', async () => {
      const roles = Array.from(document.querySelectorAll('.staffRoleAddCheckbox:checked')).map(cb => cb.value).filter(r => r !== 'egasi');
      const branchId = document.getElementById('staffBranchInput').value;
      const msgEl = document.getElementById('staffInviteMsg');
      const wrap = document.getElementById('staffInviteLinkWrap');
      if (!roles.length) {
        setMsg(msgEl, 'Kamida bitta lavozim belgilang. ("Egasi (hamkor)" havola orqali berilmaydi — buni faqat ID/username orqali qo\'shishda tanlang.)', 'err');
        return;
      }
      setMsg(msgEl, 'Yaratilmoqda...');
      wrap.innerHTML = '';
      const res = await apiPost('/api/create-staff-invite', { roles, branchId });
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        return;
      }
      msgEl.textContent = '';
      wrap.innerHTML = `
        <div class="link-box">
          <span>${escapeHtml(res.link)}</span>
          <button id="copyStaffInviteLinkBtn">Nusxalash</button>
        </div>
        <div class="customer-link-hint">Havola bir marta ishlatiladi va 24 soatdan keyin muddati tugaydi (${escapeHtml(rolesLabelClient(res.roles))}).</div>
      `;
      document.getElementById('copyStaffInviteLinkBtn').addEventListener('click', () => {
        navigator.clipboard.writeText(res.link).then(() => {
          setMsg(msgEl, 'Havola nusxalandi.', 'ok');
        }).catch(() => {
          setMsg(msgEl, 'Nusxalab bo\'lmadi, havolani qo\'lda ko\'chiring.', 'err');
        });
      });
    });

    document.getElementById('staffList').addEventListener('click', async (e) => {
      const id = e.target.getAttribute('data-remove-staff-id');
      if (!id) return;
      e.target.disabled = true;
      await apiPost('/api/remove-staff', { id });
      loadStaffAndRender();
    });

    document.getElementById('staffList').addEventListener('change', async (e) => {
      const branchStaffId = e.target.getAttribute('data-staff-branch-checkbox');
      if (branchStaffId) {
        const boxes = document.querySelectorAll(`[data-staff-branch-checkbox="${branchStaffId}"]`);
        const branchIds = Array.from(boxes).filter(cb => cb.checked).map(cb => cb.value);
        if (!branchIds.length) {
          e.target.checked = true;
          alert('Xodim kamida bitta filialda ishlashi kerak.');
          return;
        }
        boxes.forEach(cb => { cb.disabled = true; });
        const res = await apiPost('/api/set-staff-branch', { id: branchStaffId, branchIds });
        if (!res.ok) alert(res.reason || 'Xatolik yuz berdi.');
        loadStaffAndRender();
        return;
      }
      const roleStaffId = e.target.getAttribute('data-staff-role-checkbox');
      if (roleStaffId) {
        const checkboxes = document.querySelectorAll(`[data-staff-role-checkbox="${roleStaffId}"]`);
        const roles = Array.from(checkboxes).filter(cb => cb.checked).map(cb => cb.value);
        if (!roles.length) {
          e.target.checked = true;
          alert('Xodimda kamida bitta lavozim qolishi kerak.');
          return;
        }
        checkboxes.forEach(cb => cb.disabled = true);
        await apiPost('/api/set-staff-roles', { id: roleStaffId, roles });
        loadStaffAndRender();
      }
    });

    document.getElementById('clearNotifErrorsBtn').addEventListener('click', async () => {
      if (!confirm('Bildirishnoma xatolari jurnalini tozalamoqchimisiz?')) return;
      await apiPost('/api/notification-error-log-clear');
      loadStaffControlData();
    });

    loadBranchAndRender().then(loadStaffAndRender);
    loadStaffControlData();
  }

  async function loadStaffControlData() {
    const ratingEl = document.getElementById('scRating');
    const logEl = document.getElementById('scLog');
    if (!ratingEl) return;

    const perfRes = await apiPost('/api/staff-performance-report', { period: staffControlState.period });
    if (perfRes.networkError) {
      renderNetworkErrorInline(ratingEl, perfRes.reason, loadStaffControlData);
      return;
    }
    ratingEl.innerHTML = perfRes.ok
      ? staffPerformanceHtml(perfRes.report)
      : `<div class="xabar err">${escapeHtml(perfRes.reason || 'Xatolik yuz berdi.')}</div>`;

    const logRes = await apiPost('/api/staff-activity-log', { limit: 50 });
    if (logRes.networkError) {
      renderNetworkErrorInline(logEl, logRes.reason, loadStaffControlData);
      return;
    }
    logEl.innerHTML = logRes.ok
      ? staffActivityLogHtml(logRes.entries)
      : `<div class="xabar err">${escapeHtml(logRes.reason || 'Xatolik yuz berdi.')}</div>`;

    const notifErrEl = document.getElementById('scNotifErrors');
    if (notifErrEl) {
      const notifRes = await apiPost('/api/notification-error-log');
      notifErrEl.innerHTML = notifRes.ok
        ? notificationErrorLogHtml(notifRes.entries)
        : `<div class="xabar err">${escapeHtml((notifRes.reason) || 'Xatolik yuz berdi.')}</div>`;
    }
  }

  let orderHistoryState = { dateFrom: '', dateTo: '', employeeId: '', paymentType: '', orderType: '', page: 1 };
  let orderHistoryEmployeesCache = null;

  function orderHistoryStatusLabel(status) {
    return ORDER_STATUS_LABELS[status] || status;
  }

  function orderHistoryRowsHtml(orders) {
    if (!orders.length) return `<div class="bosh">Bu filtrga mos buyurtma topilmadi.</div>`;
    return orders.map(o => {
      const d = new Date(o.createdAt);
      const sana = d.toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const itemsText = (o.items || []).map(it => `${escapeHtml(it.name)} x${it.qty}`).join(', ');
      return `
        <div class="owner-item">
          <div>
            <div class="owner-id">${sana}</div>
            <div class="owner-username">${escapeHtml(ORDER_TYPE_LABELS[o.orderType] || o.orderType)} · ${escapeHtml(PAYMENT_TYPE_LABELS[o.paymentType] || o.paymentType)} · ${escapeHtml(orderHistoryStatusLabel(o.status))}</div>
            <div class="owner-expiry">${itemsText}</div>
            <div class="owner-expiry">Xodim: ${escapeHtml(o.createdByName || '—')}</div>
          </div>
          <div class="rating-badge">${cfFormatSum(o.total)}</div>
        </div>
      `;
    }).join('');
  }

  function orderHistoryEmployeeOptionsHtml(employees) {
    const opts = ['<option value="">Barcha xodimlar</option>']
      .concat((employees || []).map(e => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.name)}</option>`));
    return opts.join('');
  }

  function renderOrderHistoryScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Buyurtmalar tarixi</div>
        <button class="btn ikkinchi" id="ohBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka">
          <h2>Filtr</h2>
          <div class="profile-row"><b>Sana (dan)</b></div>
          <input type="date" id="ohDateFrom" value="${escapeHtml(orderHistoryState.dateFrom)}">
          <div class="profile-row"><b>Sana (gacha)</b></div>
          <input type="date" id="ohDateTo" value="${escapeHtml(orderHistoryState.dateTo)}">
          <div class="profile-row"><b>Xodim</b></div>
          <select id="ohEmployee"><option value="">Yuklanmoqda...</option></select>
          <div class="profile-row"><b>To'lov turi</b></div>
          <select id="ohPaymentType">
            <option value="" ${!orderHistoryState.paymentType ? 'selected' : ''}>Barcha to'lov turlari</option>
            <option value="naqd" ${orderHistoryState.paymentType === 'naqd' ? 'selected' : ''}>Naqd</option>
            <option value="karta" ${orderHistoryState.paymentType === 'karta' ? 'selected' : ''}>Karta</option>
            <option value="click" ${orderHistoryState.paymentType === 'click' ? 'selected' : ''}>Click</option>
            <option value="dostavka_orqali" ${orderHistoryState.paymentType === 'dostavka_orqali' ? 'selected' : ''}>Naqd</option>
          </select>
          <div class="profile-row"><b>Buyurtma turi</b></div>
          <select id="ohOrderType">
            <option value="" ${!orderHistoryState.orderType ? 'selected' : ''}>Barcha turlar</option>
            <option value="olib_ketish" ${orderHistoryState.orderType === 'olib_ketish' ? 'selected' : ''}>Olib ketish</option>
            <option value="dostavka" ${orderHistoryState.orderType === 'dostavka' ? 'selected' : ''}>Dostavka</option>
            <option value="zal" ${orderHistoryState.orderType === 'zal' ? 'selected' : ''}>Zal</option>
            <option value="tashqari" ${orderHistoryState.orderType === 'tashqari' ? 'selected' : ''}>Tashqari</option>
          </select>
          <button class="btn" id="ohApplyBtn" style="margin-top:10px;">Filtrlash</button>
          <button class="btn ikkinchi" id="ohResetBtn" style="margin-top:8px;">Tozalash</button>
          <div style="display:flex; gap:8px; margin-top:8px;">
            <button class="btn ikkinchi" id="ohExportCsvBtn" style="flex:1;">${icon('file-plus', 'icon-xs')} Excel</button>
            <button class="btn ikkinchi" id="ohExportPdfBtn" style="flex:1;">${icon('file-plus', 'icon-xs')} PDF</button>
          </div>
        </div>
        <div class="kartochka">
          <div id="ohSummary" class="bosh">Yuklanmoqda...</div>
        </div>
        <div class="kartochka">
          <h2>Buyurtmalar</h2>
          <div id="ohList" class="owner-list"><div class="bosh">Yuklanmoqda...</div></div>
          <div id="ohPagination" style="display:flex; justify-content:space-between; align-items:center; margin-top:10px;"></div>
        </div>
      </div>
    `);

    document.getElementById('ohBackBtn').addEventListener('click', () => onBack && onBack());

    document.getElementById('ohApplyBtn').addEventListener('click', () => {
      orderHistoryState.dateFrom = document.getElementById('ohDateFrom').value;
      orderHistoryState.dateTo = document.getElementById('ohDateTo').value;
      orderHistoryState.employeeId = document.getElementById('ohEmployee').value;
      orderHistoryState.paymentType = document.getElementById('ohPaymentType').value;
      orderHistoryState.orderType = document.getElementById('ohOrderType').value;
      orderHistoryState.page = 1;
      loadOrderHistory();
    });

    document.getElementById('ohResetBtn').addEventListener('click', () => {
      orderHistoryState = { dateFrom: '', dateTo: '', employeeId: '', paymentType: '', orderType: '', page: 1 };
      renderOrderHistoryScreen(profile, onBack);
    });

    document.getElementById('ohExportCsvBtn').addEventListener('click', (e) => exportOrderHistory('csv', e.target));
    document.getElementById('ohExportPdfBtn').addEventListener('click', (e) => exportOrderHistory('pdf', e.target));

    fillOrderHistoryEmployeeSelect();
    loadOrderHistory();
  }

  async function fillOrderHistoryEmployeeSelect() {
    const selectEl = document.getElementById('ohEmployee');
    if (!selectEl) return;
    if (orderHistoryEmployeesCache) {
      selectEl.innerHTML = orderHistoryEmployeeOptionsHtml(orderHistoryEmployeesCache);
      selectEl.value = orderHistoryState.employeeId;
    }
  }

  function downloadFile(filename, mime, content, isBase64) {
    let blob;
    if (isBase64) {
      const binary = atob(content);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      blob = new Blob([bytes], { type: mime });
    } else {
      blob = new Blob([content], { type: mime });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function exportOrderHistory(format, btnEl) {
    if (btnEl) btnEl.disabled = true;
    const res = await apiPost('/api/order-history-export', {
      format,
      dateFrom: orderHistoryState.dateFrom || undefined,
      dateTo: orderHistoryState.dateTo || undefined,
      employeeId: orderHistoryState.employeeId || undefined,
      paymentType: orderHistoryState.paymentType || undefined,
      orderType: orderHistoryState.orderType || undefined
    });
    if (btnEl) btnEl.disabled = false;
    if (res.networkError || !res.ok) {
      const alertFn = (tg && tg.showAlert) ? (msg) => tg.showAlert(msg) : (msg) => alert(msg);
      alertFn(res.reason || "Fayl tayyorlanmadi. Qayta urinib ko'ring.");
      return;
    }
    if (res.format === 'csv') downloadFile(res.filename, res.mime, res.content, false);
    else downloadFile(res.filename, res.mime, res.contentBase64, true);
  }

  async function loadOrderHistory() {
    const listEl = document.getElementById('ohList');
    const summaryEl = document.getElementById('ohSummary');
    const pagEl = document.getElementById('ohPagination');
    if (!listEl) return;
    const res = await apiPost('/api/order-history', {
      dateFrom: orderHistoryState.dateFrom || undefined,
      dateTo: orderHistoryState.dateTo || undefined,
      employeeId: orderHistoryState.employeeId || undefined,
      paymentType: orderHistoryState.paymentType || undefined,
      orderType: orderHistoryState.orderType || undefined,
      page: orderHistoryState.page
    });
    if (res.networkError) { renderNetworkErrorInline(listEl, res.reason, () => loadOrderHistory()); return; }
    if (!res.ok) {
      listEl.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      if (summaryEl) summaryEl.innerHTML = '';
      if (pagEl) pagEl.innerHTML = '';
      return;
    }

    orderHistoryEmployeesCache = res.employees || [];
    const selectEl = document.getElementById('ohEmployee');
    if (selectEl) {
      selectEl.innerHTML = orderHistoryEmployeeOptionsHtml(orderHistoryEmployeesCache);
      selectEl.value = orderHistoryState.employeeId;
    }

    if (summaryEl) {
      summaryEl.innerHTML = `Topildi: <b>${res.totalCount}</b> ta buyurtma · Jami summa: <b>${cfFormatSum(res.totalSum)}</b>`;
    }

    listEl.innerHTML = orderHistoryRowsHtml(res.orders);

    if (pagEl) {
      if (res.totalPages > 1) {
        pagEl.innerHTML = `
          <button class="btn ikkinchi" id="ohPrevBtn" ${res.page <= 1 ? 'disabled' : ''} style="flex:1; margin-right:6px;">← Oldingi</button>
          <span class="bosh" style="white-space:nowrap; padding:0 8px;">${res.page} / ${res.totalPages}</span>
          <button class="btn ikkinchi" id="ohNextBtn" ${res.page >= res.totalPages ? 'disabled' : ''} style="flex:1; margin-left:6px;">Keyingi →</button>
        `;
        const prevBtn = document.getElementById('ohPrevBtn');
        const nextBtn = document.getElementById('ohNextBtn');
        if (prevBtn) prevBtn.addEventListener('click', () => { orderHistoryState.page = Math.max(1, res.page - 1); loadOrderHistory(); });
        if (nextBtn) nextBtn.addEventListener('click', () => { orderHistoryState.page = Math.min(res.totalPages, res.page + 1); loadOrderHistory(); });
      } else {
        pagEl.innerHTML = '';
      }
    }
  }

  function zReportCardHtml(z) {
    const netClass = z.net >= 0 ? 'positive' : 'negative';
    return `
      <div class="kartochka">
        <h2>${escapeHtml(z.date)}</h2>
        <div class="cf-stats">
          <div class="cf-stat income">
            <div class="cf-label">Savdo</div>
            <div class="cf-val">${cfFormatSum(z.income)}</div>
          </div>
          <div class="cf-stat expense">
            <div class="cf-label">Xarajat</div>
            <div class="cf-val">${cfFormatSum(z.expense)}</div>
          </div>
          <div class="cf-stat net ${netClass}" style="grid-column: 1 / -1;">
            <div class="cf-label">Sof foyda</div>
            <div class="cf-val">${cfFormatSum(z.net)}</div>
          </div>
        </div>
        <div class="profile-row" style="margin-top:8px;"><b>Kassa:</b> ${cfFormatSum(z.kassaIncome)}</div>
        ${cfKassaBreakdownHtml(z.kassaBreakdown)}
        <div class="profile-row"><b>Dostavka:</b> ${cfFormatSum(z.dostavkaIncome)}</div>
        ${z.deliveryIncome ? `<div class="profile-row" style="margin-top:8px;"><b>🚚 Shundan dostavka:</b> ${cfFormatSum(z.deliveryIncome)} (${z.deliveryCount || 0} ta)</div>
        <div class="profile-row"><b>🏪 Zal / olib ketish:</b> ${cfFormatSum((z.income || 0) - z.deliveryIncome)}</div>` : ''}
        <div class="bosh" style="margin-top:8px;">Buyurtmalar soni: ${z.orderCount}</div>
        ${zItemSalesHtml(z.itemSales)}
      </div>
    `;
  }

  // Nima nimadan nechta sotilgani (bo'limlar bo'yicha)
  function zItemSalesHtml(itemSales) {
    if (!Array.isArray(itemSales) || !itemSales.length) return '';
    return `
      <div style="margin-top:10px;">
        <div class="profile-row"><b>Sotilgan mahsulotlar:</b></div>
        ${itemSales.map(c => `
          <div class="profile-row" style="margin-top:6px;"><b>${escapeHtml(c.category)} — jami ${fmtNum(c.qty)} ta, ${fmtNum(c.revenue)} so'm</b></div>
          ${c.items.map(it => `<div class="profile-row" style="padding-left:12px; display:flex; justify-content:space-between; gap:8px;"><span>${escapeHtml(it.name)}</span><span style="white-space:nowrap;"><b>${fmtNum(it.qty)}</b> ta · ${fmtNum(it.revenue)} so'm</span></div>`).join('')}
        `).join('')}
      </div>
    `;
  }

  function zReportListHtml(reports) {
    if (!reports.length) return `<div class="bosh">Hali Z-hisobot yopilmagan.</div>`;
    return reports.map(z => zReportCardHtml(z)).join('');
  }

  let supportStaffPollTimer = null;

  function supportStaffMsgTime(iso) {
    return new Date(iso).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });
  }

  function renderSupportInboxScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Yordam so'rovlari</div>
        <button class="btn ikkinchi" id="supBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div id="supInboxList"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    document.getElementById('supBackBtn').addEventListener('click', () => {
      if (supportStaffPollTimer) { clearInterval(supportStaffPollTimer); supportStaffPollTimer = null; }
      onBack && onBack();
    });
    loadSupportInbox(profile, onBack);
    supportStaffPollTimer = setInterval(() => loadSupportInbox(profile, onBack, true), 5000);
  }

  async function loadSupportInbox(profile, onBack, isBackgroundRefresh) {
    const listEl = document.getElementById('supInboxList');
    if (!listEl) { if (supportStaffPollTimer) { clearInterval(supportStaffPollTimer); supportStaffPollTimer = null; } return; }
    const res = await apiPost('/api/support-inbox');
    if (res.networkError) { if (!isBackgroundRefresh) renderNetworkErrorInline(listEl, res.reason, () => loadSupportInbox(profile, onBack)); return; }
    if (!res.ok) {
      if (!isBackgroundRefresh) { handleFeatureBlocked(res); renderFeatureBlockedInline(listEl, res.reason); }
      return;
    }
    if (!res.threads.length) {
      listEl.innerHTML = `<div class="bosh">Hozircha yordam so'rovlari yo'q.</div>`;
      return;
    }
    listEl.innerHTML = res.threads.map(t => `
      <div class="kartochka" data-thread-customer="${escapeHtml(t.customerId)}" style="cursor:pointer; display:flex; align-items:center; gap:10px;">
        <div style="flex:1; min-width:0;">
          <div style="font-weight:700; display:flex; align-items:center; gap:6px;">
            ${escapeHtml(t.customerName)}
            ${t.unreadCount > 0 ? `<span class="badge danger">${t.unreadCount}</span>` : ''}
          </div>
          <div class="owner-username" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${t.lastFrom === 'staff' ? "Siz: " : ''}${escapeHtml(t.lastText)}</div>
        </div>
        <div style="font-size:var(--fs-xs); color:var(--text-secondary); flex-shrink:0;">${supportStaffMsgTime(t.lastAt)}</div>
      </div>
    `).join('');
    listEl.querySelectorAll('[data-thread-customer]').forEach(el => {
      el.addEventListener('click', () => {
        if (supportStaffPollTimer) { clearInterval(supportStaffPollTimer); supportStaffPollTimer = null; }
        renderSupportThreadScreen(profile, el.getAttribute('data-thread-customer'), () => renderSupportInboxScreen(profile, onBack));
      });
    });
  }

  function renderSupportThreadScreen(profile, customerId, onBack) {
    ekran(`
      <div class="panel" style="display:flex; flex-direction:column; height:calc(100vh - 32px);">
        <div class="salom" style="font-size:20px;">Suhbat</div>
        <button class="btn ikkinchi" id="supThreadBackBtn" style="margin-bottom:12px;">← Ro'yxatga</button>
        <div id="supThreadMsgs" style="flex:1; overflow-y:auto; margin-bottom:10px;">
          <div class="bosh">Yuklanmoqda...</div>
        </div>
        <div style="display:flex; gap:8px;">
          <input type="text" id="supThreadInput" placeholder="Javob yozing..." style="margin-bottom:0; flex:1;">
          <button type="button" class="btn" id="supThreadSendBtn" style="width:auto; padding:0 18px;">${icon('send', 'icon-sm')}</button>
        </div>
      </div>
    `);
    document.getElementById('supThreadBackBtn').addEventListener('click', () => {
      if (supportStaffPollTimer) { clearInterval(supportStaffPollTimer); supportStaffPollTimer = null; }
      onBack && onBack();
    });

    const msgsEl = document.getElementById('supThreadMsgs');
    const scrollToBottom = () => { msgsEl.scrollTop = msgsEl.scrollHeight; };
    const loadThread = async (isFirstLoad) => {
      const res = await apiPost('/api/support-thread-staff', { customerId });
      if (!document.getElementById('supThreadMsgs')) { if (supportStaffPollTimer) { clearInterval(supportStaffPollTimer); supportStaffPollTimer = null; } return; }
      if (!res.ok) { msgsEl.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`; return; }
      msgsEl.innerHTML = customerSupportMessagesHtml(res.messages || []);
      if (isFirstLoad) scrollToBottom();
    };
    loadThread(true);
    supportStaffPollTimer = setInterval(() => loadThread(false), 4000);

    const input = document.getElementById('supThreadInput');
    const sendBtn = document.getElementById('supThreadSendBtn');
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      const res = await apiPost('/api/support-reply', { customerId, text });
      sendBtn.disabled = false;
      if (!res.ok) { alert(res.reason || 'Xabar yuborilmadi.'); return; }
      input.value = '';
      msgsEl.innerHTML = customerSupportMessagesHtml(res.messages || []);
      scrollToBottom();
    };
    sendBtn.addEventListener('click', send);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  }

  let adminSupportPollTimer = null;

  function adminSupportMessagesHtml(messages) {
    if (!messages.length) {
      return `<div class="bosh" style="padding:24px 8px;">Hali xabar yo'q.</div>`;
    }
    return messages.map(m => `
      <div class="support-msg ${m.from === 'admin' ? 'mine' : 'staff'}">
        <div class="support-msg-bubble">${escapeHtml(m.text)}</div>
        <div class="support-msg-time">${customerSupportMsgTime(m.at)}</div>
      </div>
    `).join('');
  }

  function renderAdminSupportInboxScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Chatlar</div>
        <button class="btn ikkinchi" id="adminSupBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div id="adminSupInboxList"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    document.getElementById('adminSupBackBtn').addEventListener('click', () => {
      if (adminSupportPollTimer) { clearInterval(adminSupportPollTimer); adminSupportPollTimer = null; }
      onBack && onBack();
    });
    loadAdminSupportInbox(onBack);
    adminSupportPollTimer = setInterval(() => loadAdminSupportInbox(onBack, true), 5000);
  }

  async function loadAdminSupportInbox(onBack, isBackgroundRefresh) {
    const listEl = document.getElementById('adminSupInboxList');
    if (!listEl) { if (adminSupportPollTimer) { clearInterval(adminSupportPollTimer); adminSupportPollTimer = null; } return; }
    const res = await apiPost('/api/admin-support-inbox');
    if (res.networkError) { if (!isBackgroundRefresh) renderNetworkErrorInline(listEl, res.reason, () => loadAdminSupportInbox(onBack)); return; }
    if (!res.ok) {
      if (!isBackgroundRefresh) listEl.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Yuklanmadi.')}</div>`;
      return;
    }
    if (!res.threads.length) {
      listEl.innerHTML = `<div class="bosh">Hozircha egalardan xabar yo'q.</div>`;
      return;
    }
    listEl.innerHTML = res.threads.map(t => `
      <div class="kartochka" data-thread-owner="${escapeHtml(t.ownerId)}" style="cursor:pointer; display:flex; align-items:center; gap:10px;">
        <div style="flex:1; min-width:0;">
          <div style="font-weight:700; display:flex; align-items:center; gap:6px;">
            ${escapeHtml(t.ownerName)}
            ${t.unreadCount > 0 ? `<span class="badge danger">${t.unreadCount}</span>` : ''}
          </div>
          <div class="owner-username" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${t.lastFrom === 'admin' ? "Siz: " : ''}${escapeHtml(t.lastText)}</div>
        </div>
        <div style="font-size:var(--fs-xs); color:var(--text-secondary); flex-shrink:0;">${supportStaffMsgTime(t.lastAt)}</div>
      </div>
    `).join('');
    listEl.querySelectorAll('[data-thread-owner]').forEach(el => {
      el.addEventListener('click', () => {
        if (adminSupportPollTimer) { clearInterval(adminSupportPollTimer); adminSupportPollTimer = null; }
        renderAdminSupportThreadScreen(el.getAttribute('data-thread-owner'), () => renderAdminSupportInboxScreen(onBack));
      });
    });
  }

  function renderAdminSupportThreadScreen(ownerId, onBack) {
    ekran(`
      <div class="panel" style="display:flex; flex-direction:column; height:calc(100vh - 32px);">
        <div class="salom" style="font-size:20px;">Suhbat</div>
        <button class="btn ikkinchi" id="adminSupThreadBackBtn" style="margin-bottom:12px;">← Ro'yxatga</button>
        <div id="adminSupThreadMsgs" style="flex:1; overflow-y:auto; margin-bottom:10px;">
          <div class="bosh">Yuklanmoqda...</div>
        </div>
        <div style="display:flex; gap:8px;">
          <input type="text" id="adminSupThreadInput" placeholder="Javob yozing..." style="margin-bottom:0; flex:1;">
          <button type="button" class="btn" id="adminSupThreadSendBtn" style="width:auto; padding:0 18px;">${icon('send', 'icon-sm')}</button>
        </div>
      </div>
    `);
    document.getElementById('adminSupThreadBackBtn').addEventListener('click', () => {
      if (adminSupportPollTimer) { clearInterval(adminSupportPollTimer); adminSupportPollTimer = null; }
      onBack && onBack();
    });

    const msgsEl = document.getElementById('adminSupThreadMsgs');
    const scrollToBottom = () => { msgsEl.scrollTop = msgsEl.scrollHeight; };
    const loadThread = async (isFirstLoad) => {
      const res = await apiPost('/api/admin-support-thread', { ownerId });
      if (!document.getElementById('adminSupThreadMsgs')) { if (adminSupportPollTimer) { clearInterval(adminSupportPollTimer); adminSupportPollTimer = null; } return; }
      if (!res.ok) { msgsEl.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`; return; }
      msgsEl.innerHTML = adminSupportMessagesHtml(res.messages || []);
      if (isFirstLoad) scrollToBottom();
    };
    loadThread(true);
    adminSupportPollTimer = setInterval(() => loadThread(false), 4000);

    const input = document.getElementById('adminSupThreadInput');
    const sendBtn = document.getElementById('adminSupThreadSendBtn');
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      const res = await apiPost('/api/admin-support-reply', { ownerId, text });
      sendBtn.disabled = false;
      if (!res.ok) { alert(res.reason || 'Xabar yuborilmadi.'); return; }
      input.value = '';
      msgsEl.innerHTML = adminSupportMessagesHtml(res.messages || []);
      scrollToBottom();
    };
    sendBtn.addEventListener('click', send);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  }

  let zReportState = { branchId: undefined };

  function renderZReportScreen(profile, onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Smena Z-hisoboti</div>
        <button class="btn ikkinchi" id="zrBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        ${branchState.branches.length ? `
        <div class="kartochka">
          <h2>Joylashuv</h2>
          <select id="zrBranchSelect">${cashflowLocationOptionsHtml(zReportState.branchId)}</select>
          <div class="bosh" style="margin-top:6px;">"Smenani yopish" tanlangan joylashuv uchun alohida yopiladi.</div>
        </div>` : ''}
        <div class="kartochka">
          <div class="bosh">Smena ochilgan vaqtdan hozirgacha bo'lgan savdo/xarajat/sof foydani rasmiy hisobot sifatida saqlaydi (yarim tundan keyingi savdo ham shu smenaga kiradi).</div>
          <button class="btn" id="zrCreateBtn" style="margin-top:10px;">Smenani yopish (Z-hisobot)</button>
          <div class="xabar" id="zrMsg"></div>
        </div>
        ${profile && profile.isSuperAdmin ? `
        <div class="kartochka" style="margin-top:10px; border-color:#d33;">
          <h2 style="color:#d33;">${icon('trash', 'icon-xs')} Super admin</h2>
          <div class="bosh">Barcha savdo, xarajat va Z-hisobotlarni butunlay o'chirib, hisobotlarni yangidan boshlaydi. Bu amalni qaytarib bo'lmaydi.</div>
          <button class="btn xavfli" id="zrDeleteAllBtn" style="margin-top:10px; background:#d33;">Hammasini o'chirish</button>
          <div class="xabar" id="zrDeleteAllMsg"></div>
        </div>` : ''}
        <div class="kartochka" style="margin-top:10px;">
          <h2>${icon('download', 'icon-xs')} Zaxira nusxa</h2>
          <div class="bosh">Butun bazani faylga yuklab olish yoki avvalgi faylni o'qib tiklash.</div>
          <button class="btn ikkinchi" id="zrBackupBtn" style="margin-top:10px;">${icon('download', 'icon-xs')} DB zaxira (yuklash / tiklash)</button>
        </div>
        <div class="kartochka chart-card">
          <h2>${icon('trending-up', 'icon-xs')} Sof foyda dinamikasi</h2>
          <div id="zrChart"><div class="bosh">Yuklanmoqda...</div></div>
        </div>
        <div id="zrList"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);

    document.getElementById('zrBackBtn').addEventListener('click', () => onBack && onBack());

    const zrBranchSelectEl = document.getElementById('zrBranchSelect');
    if (zrBranchSelectEl) {
      zrBranchSelectEl.addEventListener('change', (e) => {
        const v = e.target.value;
        zReportState.branchId = v === '__all__' ? undefined : (v || null);
        loadZReportList();
      });
    }

    document.getElementById('zrCreateBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('zrMsg');
      setMsg(msgEl, 'Yopilmoqda...');
      const res = await apiPost('/api/z-report-create', { branchId: zReportState.branchId || null });
      if (res.ok) {
        setMsg(msgEl, res.wasUpdate ? 'Smena hisoboti yangilandi.' : 'Smena hisoboti saqlandi.', 'ok');
        loadZReportList();
      } else {
        handleFeatureBlocked(res);
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });

    const deleteAllBtn = document.getElementById('zrDeleteAllBtn');
    if (deleteAllBtn) {
      deleteAllBtn.addEventListener('click', async () => {
        if (!confirm("DIQQAT: barcha savdo, xarajat va Z-hisobotlar butunlay, qaytarib bo'lmaydigan tarzda o'chiriladi. Davom etasizmi?")) return;
        if (!confirm("Tasdiqlang: rostdan ham HAMMASINI o'chirasizmi?")) return;
        const msgEl = document.getElementById('zrDeleteAllMsg');
        setMsg(msgEl, 'O\'chirilmoqda...');
        const res = await apiPost('/api/super-admin-reset-reports');
        if (res.ok) {
          setMsg(msgEl, 'Barcha hisobotlar o\'chirildi. Hammasi yangidan boshlandi.', 'ok');
          loadZReportList();
        } else {
          setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        }
      });
    }

    const backupBtn = document.getElementById('zrBackupBtn');
    if (backupBtn) {
      backupBtn.addEventListener('click', () => renderBackupScreen(() => renderZReportScreen(profile, onBack)));
    }

    loadZReportList();
  }

  async function loadZReportList() {
    const listEl = document.getElementById('zrList');
    const chartEl = document.getElementById('zrChart');
    if (!listEl) return;
    const res = await apiPost('/api/z-report-list', { branchId: zReportState.branchId });
    if (res.networkError) {
      renderNetworkErrorInline(listEl, res.reason, loadZReportList);
      if (chartEl) chartEl.innerHTML = '';
      return;
    }
    if (!res.ok) {
      listEl.innerHTML = `<div class="xabar err">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`;
      return;
    }
    listEl.innerHTML = zReportListHtml(res.reports);
    if (chartEl) {
      const points = res.reports.slice(0, 14).slice().reverse().map(z => ({ label: shortDateLabel(z.date), value: z.net }));
      chartEl.innerHTML = trendBarChartSvg(points);
    }
  }

  function showAuditReport(audit) {
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    const rows = audit.entries.map(e => `
      <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:6px;">
        <span>${escapeHtml(e.name)}</span>
        <span style="font-weight:700; color:${e.diff === 0 ? '#2fa84f' : (e.diff > 0 ? '#2fa84f' : '#d33')};">
          ${e.diff > 0 ? '+' : ''}${e.diff} ${escapeHtml(e.unit)}
        </span>
      </div>
    `).join('');
    overlay.innerHTML = `
      <div class="modal" style="max-width:380px;">
        <h3>Audit natijasi</h3>
        <p>Farqlar (haqiqiy − tizimdagi):</p>
        <div>${rows}</div>
        <div class="btn-row">
          <button class="btn" id="auditReportOkBtn">Yopish</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    document.getElementById('auditReportOkBtn').onclick = () => {
      overlay.remove();
      loadStockAndRender();
      loadMovementsAndRender();
    };
  }

  let recipeEditorMenuId = null;
  let recipeEditorStock = [];
  let recipeEditorBranchId = null;

  async function loadMenuDirectStockOptions() {
    const select = document.getElementById('menuDirectStockInput');
    if (!select) return;
    select.innerHTML = '<option value="">Yuklanmoqda...</option>';
    const res = await apiPost('/api/stock-list', { branchId: currentStockBranchId });
    if (!select.isConnected) return;
    const stock = (res.ok && Array.isArray(res.stock)) ? res.stock : [];
    if (!stock.length) {
      select.innerHTML = '<option value="">Avval skladga mahsulot qo\'shing</option>';
      return;
    }
    select.innerHTML = '<option value="">— Tanlang —</option>' +
      stock.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(STOCK_UNIT_LABELS[s.unit] || s.unit)})</option>`).join('');
  }

  async function openRecipeEditor(menuItem) {
    recipeEditorMenuId = menuItem.id;
    recipeEditorBranchId = currentStockBranchId;
    const res = await apiPost('/api/stock-list', { branchId: recipeEditorBranchId });
    recipeEditorStock = res.ok ? res.stock : [];
    renderRecipeEditorOverlay(menuItem);
  }

  function renderRecipeEditorOverlay(menuItem, priceId) {
    const options = Array.isArray(menuItem.prices) ? menuItem.prices : [];
    const option = options.length ? (options.find(p => p.id === priceId) || options[0]) : null;
    const current = option && option.recipe && option.recipe.length ? option.recipe : (menuItem.recipe || []);
    const existingMap = {};
    current.forEach(r => { existingMap[r.stockId] = r.qty; });
    const rowsHtml = recipeEditorStock.length
      ? recipeEditorStock.map(s => `
          <div class="recipe-row">
            <label class="recipe-name" style="display:flex; align-items:center; gap:8px; min-height:44px;">
              <input type="checkbox" data-recipe-use="${escapeHtml(s.id)}" ${existingMap[s.id] != null ? 'checked' : ''} style="width:18px; height:18px; flex-shrink:0; margin:0;">
              <span>${escapeHtml(s.name)} <span class="recipe-unit">(${escapeHtml(s.unit)})</span></span>
            </label>
            <input type="text" inputmode="decimal" data-recipe-qty="${escapeHtml(s.id)}" placeholder="—" value="${existingMap[s.id] > 0 ? existingMap[s.id] : ''}">
            ${unitConversionPair(s.unit) ? `<button type="button" class="row-action-btn brand" data-recipe-convert="${escapeHtml(s.id)}" data-recipe-unit="${escapeHtml(s.unit)}" title="kg/gramm, litr/ml hisoblagich">${icon('repeat', 'icon-xs')}</button>` : ''}
          </div>
        `).join('')
      : `<div class="bosh">Avval skladga mahsulot qo'shing.</div>`;

    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px; max-height:80vh; overflow:auto;">
        <h3>Retsept: ${escapeHtml(menuItem.name)}</h3>
        ${option ? `<label class="field-label" for="recipeOptionSelect">Qaysi narx uchun</label>
        <select id="recipeOptionSelect">${options.map((p, idx) => `<option value="${escapeHtml(p.id)}" ${p.id === option.id ? 'selected' : ''}>${escapeHtml(variantLabel(p, idx))} — ${fmtNum(p.price)} so'm</option>`).join('')}</select>` : ''}
        <p>Taomga ketadigan mahsulotlarni belgilang va bitta taomga sarfini yozing. Miqdorni keyin yozsa ham bo'ladi, unda u skladdan ayirilmaydi.</p>
        <div>${rowsHtml}</div>
        <div class="xabar" id="recipeMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="recipeCancelBtn">Bekor qilish</button>
          <button class="btn" id="recipeSaveBtn">Saqlash</button>
        </div>
      </div>
    `);

    overlay.querySelectorAll('[data-recipe-convert]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-recipe-convert');
        const unit = btn.getAttribute('data-recipe-unit');
        openUnitConverter(unit, (value) => {
          const inp = overlay.querySelector(`[data-recipe-qty="${id}"]`);
          if (inp) { inp.value = String(value); useBox(id).checked = true; }
        });
      });
    });
    let dirty = false;
    overlay.addEventListener('input', e => { if (e.target.id !== 'recipeOptionSelect') dirty = true; });
    const optionSelect = document.getElementById('recipeOptionSelect');
    if (optionSelect) optionSelect.onchange = () => {
      const target = optionSelect.value;
      if (dirty && !confirm('Saqlanmagan o\'zgarishlar yo\'qoladi. Boshqa narxga o\'tasizmi?')) { optionSelect.value = option.id; return; }
      overlay.remove();
      renderRecipeEditorOverlay(menuItem, target);
    };
    const useBox = id => overlay.querySelector(`[data-recipe-use="${id}"]`);
    // Miqdor yozilsa belgi o'zi qo'yiladi, belgi olinsa miqdor tozalanadi
    overlay.querySelectorAll('[data-recipe-qty]').forEach(inp => inp.addEventListener('input', () => {
      if (inp.value.trim()) useBox(inp.getAttribute('data-recipe-qty')).checked = true;
    }));
    overlay.querySelectorAll('[data-recipe-use]').forEach(cb => cb.addEventListener('change', () => {
      if (!cb.checked) overlay.querySelector(`[data-recipe-qty="${cb.getAttribute('data-recipe-use')}"]`).value = '';
    }));

    document.getElementById('recipeCancelBtn').onclick = () => overlay.remove();
    document.getElementById('recipeSaveBtn').onclick = async () => {
      const recipe = [];
      const msgEl = document.getElementById('recipeMsg');
      let badName = null;
      overlay.querySelectorAll('[data-recipe-qty]').forEach(inp => {
        const id = inp.getAttribute('data-recipe-qty');
        if (!useBox(id).checked) return;
        const num = Number(inp.value.trim().replace(',', '.') || 0);
        if (!Number.isFinite(num) || num < 0) { badName = badName || (recipeEditorStock.find(s => s.id === id) || {}).name; return; }
        recipe.push({ stockId: id, qty: num });
      });
      if (badName) { setMsg(msgEl, `${badName}: miqdorni to'g'ri yozing yoki bo'sh qoldiring.`, 'err'); return; }
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/menu-set-recipe', { menuId: recipeEditorMenuId, recipe, priceId: option ? option.id : null, branchId: recipeEditorBranchId });
      if (res.ok) {
        overlay.remove();
        loadMenuAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    };
  }

  async function renderMenuItemEditOverlay(menuItem) {
    let pendingImage = menuItem.imageUrl || '';
    const isDirectInitially = !!menuItem.directStockId;
    const overlayBranchId = currentStockBranchId;

    const stockRes = await apiPost('/api/stock-list', { branchId: overlayBranchId });
    const stockList = (stockRes.ok && Array.isArray(stockRes.stock)) ? stockRes.stock : [];
    const stockOptionsHtml = stockList.length
      ? stockList.map(s => `<option value="${escapeHtml(s.id)}" ${s.id === menuItem.directStockId ? 'selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(STOCK_UNIT_LABELS[s.unit] || s.unit)})</option>`).join('')
      : '';

    const catRes = await apiPost('/api/category-list', { branchId: overlayBranchId });
    const categoriesList = (catRes.ok && Array.isArray(catRes.categories)) ? catRes.categories : [];
    let categoryOptionsHtml = '<option value="">— Bo\'lim tanlanmagan —</option>';
    if (menuItem.category && !categoriesList.some(c => c.name === menuItem.category)) {
      categoryOptionsHtml += `<option value="${escapeHtml(menuItem.category)}" selected>${escapeHtml(menuItem.category)} (ro'yxatda yo'q)</option>`;
    }
    categoryOptionsHtml += categoriesList.map(c => `<option value="${escapeHtml(c.name)}" ${c.name === (menuItem.category || '') ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px; max-height:85vh; overflow:auto;">
        <h3>Taomni tahrirlash</h3>
        <input type="text" id="editMenuNameInput" placeholder="Taom nomi" value="${escapeHtml(menuItem.name || '')}">
        <input type="text" id="editMenuPriceInput" placeholder="Narxi (so'm) — bitta narx bo'lsa" inputmode="numeric" value="${escapeHtml(String(menuItem.price || ''))}">
        <label class="field-label" style="margin-top:10px;">Bir nechta narx (masalan: Kichik / Katta) — ixtiyoriy</label>
        <div class="staff-hint">Bo'lsa, yuqoridagi yakka narx o'rniga shu variantlar ishlatiladi va mijoz tanlab buyurtma beradi.</div>
        <div id="editMenuPriceOptionsWrap">${(Array.isArray(menuItem.prices) ? menuItem.prices : []).map(p => priceOptionRowHtml(p.label, p.price)).join('')}</div>
        <button type="button" class="row-action-btn" id="addPriceOptionEditBtn" style="margin-top:6px;">+ Narx varianti qo'shish</button>
        <label class="field-label">Bo'lim (ixtiyoriy)</label>
        <select id="editMenuCategoryInput">${categoryOptionsHtml}</select>
        <label class="field-label">Tayyorlanish vaqti, daqiqa (oshxona taymeri uchun)</label>
        <input type="text" id="editMenuPrepInput" inputmode="decimal" value="${escapeHtml(String(menuItem.prepMinutes || ''))}"
          placeholder="${menuItem.prepMinutesAuto ? `Hozir: ${menuItem.prepMinutesAuto} daq (standart)` : 'Masalan: 10 — ichimlik bo\'lsa bo\'sh qoldiring'}">
        <textarea id="editMenuDescriptionInput" placeholder="Tavsif (ixtiyoriy)">${escapeHtml(menuItem.description || '')}</textarea>
        <div class="staff-hint" style="margin-top:8px;">Rasm (galereyadan yangisini tanlash ixtiyoriy):</div>
        <img id="editMenuImagePreview" src="${escapeHtml(pendingImage)}" class="logo-preview" style="${pendingImage ? '' : 'display:none;'} width:120px; height:120px; display:block;">
        <input type="file" id="editMenuImageFileInput" accept="image/*">

        <label class="field-label" style="margin-top:10px;">Turi</label>
        <select id="editMenuTypeInput">
          <option value="recipe" ${isDirectInitially ? '' : 'selected'}>Tayyorlanadigan (retsept)</option>
          <option value="direct" ${isDirectInitially ? 'selected' : ''}>To'g'ridan skladdan (masalan: shishada suv)</option>
        </select>
        <div id="editMenuDirectStockWrap" class="${isDirectInitially ? '' : 'hidden'}" style="margin-top:8px;">
          <label class="field-label">Sklad mahsuloti</label>
          <select id="editMenuDirectStockInput">${stockOptionsHtml || '<option value="">Avval skladga mahsulot qo\'shing</option>'}</select>
        </div>

        <div class="xabar" id="editMenuMsg"></div>
        <div class="btn-row">
          <button class="btn ikkinchi" id="editMenuCancelBtn">Bekor qilish</button>
          <button class="btn" id="editMenuSaveBtn">Saqlash</button>
        </div>
      </div>
    `);

    document.getElementById('editMenuCancelBtn').onclick = () => overlay.remove();

    attachPriceOptionsHandlers('editMenuPriceOptionsWrap', 'addPriceOptionEditBtn');

    document.getElementById('editMenuTypeInput').addEventListener('change', (e) => {
      document.getElementById('editMenuDirectStockWrap').classList.toggle('hidden', e.target.value !== 'direct');
    });

    document.getElementById('editMenuImageFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const msgEl = document.getElementById('editMenuMsg');
      if (!file) return;
      try {
        const dataUrl = await readImageFileAsCompressedDataUrl(file);
        pendingImage = dataUrl || '';
        const preview = document.getElementById('editMenuImagePreview');
        preview.src = pendingImage;
        preview.style.display = pendingImage ? 'block' : 'none';
      } catch (err) {
        setMsg(msgEl, err.message || 'Rasmni yuklab bo\'lmadi.', 'err');
        e.target.value = '';
      }
    });

    document.getElementById('editMenuSaveBtn').onclick = async () => {
      const name = document.getElementById('editMenuNameInput').value.trim();
      const price = document.getElementById('editMenuPriceInput').value.trim();
      const category = document.getElementById('editMenuCategoryInput').value.trim();
      const description = document.getElementById('editMenuDescriptionInput').value.trim();
      const prepMinutes = document.getElementById('editMenuPrepInput').value.trim();
      const menuType = document.getElementById('editMenuTypeInput').value;
      const directStockId = menuType === 'direct' ? document.getElementById('editMenuDirectStockInput').value : '';
      const msgEl = document.getElementById('editMenuMsg');
      const priceOptions = collectPriceOptions('editMenuPriceOptionsWrap');
      if (priceOptions === null) {
        setMsg(msgEl, 'Narx variantlarini to\'g\'ri kiriting (nomi va narxi).', 'err');
        return;
      }
      if (priceOptions.length === 1) {
        setMsg(msgEl, 'Kamida 2 ta narx variantini kiriting yoki bittasini o\'chirib, yakka narxdan foydalaning.', 'err');
        return;
      }
      if (!priceOptions.length && (!name || !price || !/^\d+$/.test(price) || parseInt(price, 10) <= 0)) {
        setMsg(msgEl, 'Taom nomi va to\'g\'ri narx kiriting.', 'err');
        return;
      }
      if (!name) {
        setMsg(msgEl, 'Taom nomini kiriting.', 'err');
        return;
      }
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/menu-update', {
        id: menuItem.id, name, price, prices: priceOptions, category, description, prepMinutes, imageUrl: pendingImage, directStockId, branchId: overlayBranchId
      });
      if (res.ok) {
        overlay.remove();
        loadMenuAndRender();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    };
  }

  async function loadOwnProfileAndRender() {
    const res = await apiPost('/api/my-profile');
    if (res.networkError) { renderNetworkErrorScreen(res.reason, loadOwnProfileAndRender); return; }
    if (res.ok && res.profile) {
      applyBrandColor(res.profile.brandColor);
      cashierState.tab = 'yaratish';
      renderCashierScreen(res.profile.name, () => renderOwnerHomeScreen(res.profile));
    }
    else { resetBrandColor(); renderProfileForm(res.ok ? res.profile : null); }
  }

  async function loadOwnersAndRender() {
    resetBrandColor();
    const res = await apiPost('/api/owners');
    if (res.networkError) { renderNetworkErrorScreen(res.reason, loadOwnersAndRender); return; }
    renderAdminPanel(res.ok ? res.owners : [], res.ok ? res.revenue : null);
  }

  let customerState = {
    ownerId: null,
    restaurant: null,
    // 3-bosqich: mijoz tanlagan filial (null — markaziy/asosiy filial).
    branchId: null,
    branches: [],
    menu: [],
    categories: [],
    promotions: [],
    banners: [],
    favorites: [],
    addresses: [],
    bonusPoints: 0,
    bonusEnabled: false,
    personRegistered: false,
    cart: {},
    orderType: 'olib_ketish',
    paymentType: 'naqd',
    location: null,
    addressNote: '',
    extraPhone: '',
    comment: '',
    tab: 'menyu',
    category: 'hammasi',
    promoId: '',
    usePoints: false,
    cardOnlyRestricted: false,
    lastOrderRequestId: null,
    searchQuery: '',
    sortBy: 'default',
    notifUnseenCount: 0,
    aiRecommendations: null
  };

  function customerNotifSeenKey() {
    return `kitchenOsCustNotifSeen_${customerState.ownerId}`;
  }

  // 3-bosqich: mijoz oldin tanlagan filialni eslab qolamiz (qurilma bo'yicha),
  // shunda har safar qayta so'ralmaydi. '__central__' — markaziy/asosiy filial.
  function customerBranchStorageKey() {
    return `kitchenOsCustBranch_${customerState.ownerId}`;
  }
  function getStoredCustomerBranch() {
    try { return localStorage.getItem(customerBranchStorageKey()); } catch (e) { return null; }
  }
  function setStoredCustomerBranch(branchId) {
    try { localStorage.setItem(customerBranchStorageKey(), branchId || '__central__'); } catch (e) {}
  }
  function customerCurrentBranchLabel() {
    if (!customerState.branchId) {
      const r = customerState.restaurant || {};
      return r.centralBranchName || 'Asosiy filial';
    }
    const b = (customerState.branches || []).find(x => String(x.id) === String(customerState.branchId));
    return b ? b.name : 'Filial';
  }
  function getCustomerNotifSeenTime() {
    try { return localStorage.getItem(customerNotifSeenKey()) || null; } catch (e) { return null; }
  }
  function setCustomerNotifSeenNow() {
    try { localStorage.setItem(customerNotifSeenKey(), new Date().toISOString()); } catch (e) {  }
  }
  function updateCustomerNotifBellBadge() {
    const btn = document.getElementById('custNotifBellBtn');
    if (!btn) return;
    const existing = btn.querySelector('.cust-notif-bell-badge');
    if (existing) existing.remove();
    if (customerState.notifUnseenCount > 0) {
      const span = document.createElement('span');
      span.className = 'cust-notif-bell-badge';
      span.textContent = customerState.notifUnseenCount > 9 ? '9+' : String(customerState.notifUnseenCount);
      btn.appendChild(span);
    }
  }
  async function refreshCustomerNotifBadge() {
    if (!customerState.ownerId) return;
    const res = await apiPost('/api/customer-notifications', { ownerId: customerState.ownerId });
    if (!res || !res.ok) return;
    const seen = getCustomerNotifSeenTime();
    customerState.notifUnseenCount = seen
      ? res.notifications.filter(n => new Date(n.time) > new Date(seen)).length
      : res.notifications.length;
    updateCustomerNotifBellBadge();
  }

  function customerCartTotal() {
    return Object.entries(customerState.cart).reduce((sum, [key, qty]) => sum + (qty || 0) * menuItemPriceForCartKey(customerState.menu, key), 0);
  }

  function customerCartQty() {
    return Object.values(customerState.cart).reduce((sum, q) => sum + (q || 0), 0);
  }

  function customerTabRowHtml() {
    return `
      <div class="tab-row">
        <div class="tab-opt ${customerState.tab === 'menyu' ? 'selected' : ''}" data-customer-tab="menyu">Menyu</div>
        <div class="tab-opt ${customerState.tab === 'sevimli' ? 'selected' : ''}" data-customer-tab="sevimli">Sevimlilar</div>
        <div class="tab-opt ${customerState.tab === 'tarix' ? 'selected' : ''}" data-customer-tab="tarix">Buyurtmalarim</div>
      </div>
    `;
  }

  function customerHeaderHtml() {
    const r = customerState.restaurant || {};
    return `
      <div class="profile-view" style="margin-bottom:12px;">
        ${r.logoUrl ? `<img class="logo-preview" src="${escapeHtml(r.logoUrl)}" onerror="this.style.display='none'">` : ''}
        <div class="info">
          <div class="salom" style="font-size:20px; margin-bottom:2px; display:flex; align-items:center; gap:8px; min-width:0;">
            <span style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(r.name || 'Oshxona')}</span>
            <button type="button" id="custSwitchRestBtn" title="Oshxonadan chiqish" aria-label="Oshxonadan chiqish" style="flex-shrink:0; display:flex; align-items:center; gap:4px; background:none; border:1px solid var(--border-color); border-radius:var(--radius-pill); padding:3px 10px; font-size:var(--fs-xs); font-weight:600; color:var(--text-secondary); cursor:pointer;">
              ${icon('x', 'icon-xs')}<span>Chiqish</span>
            </button>
          </div>
          ${r.address ? `<div class="profile-row" style="margin-top:0;">${escapeHtml(r.address)}</div>` : ''}
          ${(customerState.branches && customerState.branches.length > 0) ? `
            <button type="button" id="custBranchSwitchBtn" title="Filialni almashtirish" aria-label="Filialni almashtirish" style="margin-top:6px; display:inline-flex; align-items:center; gap:4px; background:none; border:1px solid var(--border-color); border-radius:var(--radius-pill); padding:3px 10px; font-size:var(--fs-xs); font-weight:600; color:var(--text-secondary); cursor:pointer;">
              ${icon('pin', 'icon-xs')}<span>${escapeHtml(customerCurrentBranchLabel())}</span>
            </button>
          ` : ''}
          ${customerState.bonusEnabled ? `<div class="badge paid" style="margin-top:6px;">${icon('star', 'icon-xs')} Bonus: ${customerState.bonusPoints} ball</div>` : ''}
        </div>
        <button type="button" class="cust-notif-bell-btn" id="custAddrBookBtn" title="Manzillarim" aria-label="Manzillarim" style="margin-right:6px;">
          ${icon('pin', 'icon-sm')}
        </button>
        <button type="button" class="cust-notif-bell-btn" id="custSupportBtn" title="Yordam" aria-label="Yordam" style="margin-right:6px;">
          ${icon('message-circle', 'icon-sm')}
        </button>
        <button type="button" class="cust-notif-bell-btn" id="custNotifBellBtn" title="Bildirishnomalar" aria-label="Bildirishnomalar">
          ${icon('bell', 'icon-sm')}
          ${customerState.notifUnseenCount > 0 ? `<span class="cust-notif-bell-badge">${customerState.notifUnseenCount > 9 ? '9+' : customerState.notifUnseenCount}</span>` : ''}
        </button>
      </div>
    `;
  }

  function customerVisibleMenu() {
    let items = customerState.menu.slice();
    const q = (customerState.searchQuery || '').trim().toLowerCase();
    if (q) {
      items = items.filter(m =>
        (m.name || '').toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    }
    if (customerState.sortBy === 'price_asc') items.sort((a, b) => a.price - b.price);
    else if (customerState.sortBy === 'price_desc') items.sort((a, b) => b.price - a.price);
    else if (customerState.sortBy === 'name_asc') items.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uz'));
    return items;
  }

  function customerSearchSortBarHtml() {
    return `
      <div class="cust-search-row">
        <div class="admin-search-wrap">
          ${icon('search', 'icon-xs icon-muted admin-search-icon')}
          <input type="text" id="cMenuSearchInput" placeholder="Taom qidirish..." value="${escapeHtml(customerState.searchQuery)}" autocomplete="off">
        </div>
        <select id="cMenuSortSelect" class="cust-sort-select">
          <option value="default" ${customerState.sortBy === 'default' ? 'selected' : ''}>Tartib</option>
          <option value="price_asc" ${customerState.sortBy === 'price_asc' ? 'selected' : ''}>Arzon → Qimmat</option>
          <option value="price_desc" ${customerState.sortBy === 'price_desc' ? 'selected' : ''}>Qimmat → Arzon</option>
          <option value="name_asc" ${customerState.sortBy === 'name_asc' ? 'selected' : ''}>Nomi (A-Ya)</option>
        </select>
      </div>
    `;
  }

  function customerCategoriesHtml() {
    if ((customerState.searchQuery || '').trim()) return '';
    return sectionedMenuTabsHtml(customerVisibleMenu(), {
      tabRowId: 'customerCatRow', sectionIdPrefix: 'menu-section-cust', listElId: 'customerMenuList', categories: customerState.categories
    });
  }

  function customerItemCardHtml(m) {
    if (m.brandGroup) return customerBrandGroupHtml(m);
    const hasVariants = Array.isArray(m.prices) && m.prices.length > 0;
    const qty = customerState.cart[m.id] || 0;
    const isFav = customerState.favorites.includes(m.id);

    if (m.outOfStock) {
      return `
        <div class="catalog-item" style="opacity:0.55;">
          <div class="catalog-img-wrap">
            ${m.imageUrl ? `<img class="catalog-img" src="${escapeHtml(m.imageUrl)}" onerror="this.style.display='none'">` : `<div class="catalog-img-empty"></div>`}
          </div>
          <div class="catalog-body">
            <div class="m-name">${escapeHtml(m.name)} <span class="badge warning">Tugagan</span></div>
            ${m.description ? `<div class="catalog-desc">${escapeHtml(m.description)}</div>` : ''}
            <div class="catalog-bottom-row">
              <div class="m-price">${menuPriceFromLabel(m)}</div>
            </div>
          </div>
        </div>
      `;
    }

    if (hasVariants) {
      return `
        <div class="catalog-item">
          <div class="catalog-img-wrap">
            ${m.imageUrl ? `<img class="catalog-img" src="${escapeHtml(m.imageUrl)}" onerror="this.style.display='none'">` : `<div class="catalog-img-empty"></div>`}
            <button class="fav-btn" data-fav-id="${escapeHtml(m.id)}">${icon('heart', isFav ? 'icon-danger icon-filled' : 'icon-muted')}</button>
          </div>
          <div class="catalog-body">
            <div class="m-name">${escapeHtml(m.name)}</div>
            ${m.description ? `<div class="catalog-desc">${escapeHtml(m.description)}</div>` : ''}
            <div class="price-variant-list">
              ${m.prices.map((p, idx) => {
                const key = cartKeyFor(m.id, p.id);
                const vQty = customerState.cart[key] || 0;
                if (p.outOfStock) return `<div class="price-variant-row is-out"><span class="price-variant-label">${escapeHtml(variantLabel(p, idx))} — ${fmtNum(p.price)} so'm</span><span class="badge warning">Tugagan</span></div>`;
                return `
                  <div class="price-variant-row">
                    <span class="price-variant-label">${escapeHtml(variantLabel(p, idx))} — ${fmtNum(p.price)} so'm</span>
                    ${vQty > 0 ? `
                      <div class="qty-controls">
                        <button data-cqty-minus="${escapeHtml(key)}">-</button>
                        <span class="qty-val">${vQty}</span>
                        <button data-cqty-plus="${escapeHtml(key)}">+</button>
                      </div>
                    ` : `<button type="button" class="qty-add-btn" data-cqty-plus="${escapeHtml(key)}">+</button>`}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="catalog-item">
        <div class="catalog-img-wrap">
          ${m.imageUrl ? `<img class="catalog-img" src="${escapeHtml(m.imageUrl)}" onerror="this.style.display='none'">` : `<div class="catalog-img-empty"></div>`}
          <button class="fav-btn" data-fav-id="${escapeHtml(m.id)}">${icon('heart', isFav ? 'icon-danger icon-filled' : 'icon-muted')}</button>
        </div>
        <div class="catalog-body">
          <div class="m-name">${escapeHtml(m.name)}</div>
          ${m.description ? `<div class="catalog-desc">${escapeHtml(m.description)}</div>` : ''}
          <div class="catalog-bottom-row">
            <div class="m-price">${fmtNum(m.price)} so'm</div>
            ${qty > 0 ? `
              <div class="qty-controls">
                <button data-cqty-minus="${escapeHtml(m.id)}">-</button>
                <span class="qty-val">${qty}</span>
                <button data-cqty-plus="${escapeHtml(m.id)}">+</button>
              </div>
            ` : `
              <button type="button" class="qty-add-btn" data-cqty-plus="${escapeHtml(m.id)}">+</button>
            `}
          </div>
        </div>
      </div>
    `;
  }

  function customerMenuListHtml() {
    const items = customerVisibleMenu();
    const q = (customerState.searchQuery || '').trim();
    if (q) {
      return `<div class="catalog-grid">${
        items.length ? items.map(customerItemCardHtml).join('')
          : `<div class="bosh">"${escapeHtml(q)}" bo'yicha hech narsa topilmadi.</div>`
      }</div>`;
    }
    return renderSectionedMenu(items, {
      sectionIdPrefix: 'menu-section-cust',
      itemsWrapperClass: 'catalog-grid',
      renderItem: customerItemCardHtml,
      emptyText: "Menyu hali bo'sh.",
      categories: customerState.categories
    });
  }

  function customerAdBannerHtml() {
    if (!customerState.banners || !customerState.banners.length) return '';
    return `
      <div class="ad-banner-row">
        ${customerState.banners.map(b => `
          <div class="ad-banner-card" data-ad-banner-id="${escapeHtml(b.id)}" ${b.link ? 'style="cursor:pointer;"' : ''}>
            <img src="${escapeHtml(b.imageUrl)}" alt="${escapeHtml(b.title || '')}" onerror="this.closest('.ad-banner-card').style.display='none'">
            ${b.title ? `<div class="ad-banner-title">${escapeHtml(b.title)}</div>` : ''}
          </div>
        `).join('')}
      </div>
    `;
  }

  function attachCustomerAdBannerHandlers() {
    document.querySelectorAll('[data-ad-banner-id]').forEach(el => {
      const banner = (customerState.banners || []).find(b => b.id === el.getAttribute('data-ad-banner-id'));
      if (banner && banner.link) {
        el.addEventListener('click', () => openExternalLink(banner.link));
      }
    });
  }

  function customerPromoBannerHtml() {
    if (!customerState.promotions.length) return '';
    return customerState.promotions.map(p => `
      <div class="promo-banner ${customerState.promoId === p.id ? 'selected' : ''}" data-promo-id="${escapeHtml(p.id)}">
        <div style="font-weight:700;">🎁 ${escapeHtml(p.title)} — ${p.discountPercent}% chegirma</div>
        ${p.description ? `<div style="font-size:12px; opacity:0.8; margin-top:2px;">${escapeHtml(p.description)}</div>` : ''}
        ${p.minTotal ? `<div style="font-size:12px; opacity:0.7; margin-top:2px;">Minimal buyurtma: ${escapeHtml(String(p.minTotal))} so'm</div>` : ''}
      </div>
    `).join('');
  }

  function attachCustomerCatalogHandlers() {
    const listEl = document.getElementById('customerMenuList');
    if (!listEl) return;
    listEl.querySelectorAll('[data-cqty-plus]').forEach(btn => btn.onclick = () => {
      const id = btn.getAttribute('data-cqty-plus');
      customerState.cart[id] = (customerState.cart[id] || 0) + 1;
      listEl.innerHTML = customerState.tab === 'sevimli'
        ? customerState.menu.filter(m => customerState.favorites.includes(m.id)).map(customerItemCardHtml).join('')
        : customerMenuListHtml();
      attachCustomerCatalogHandlers();
      if (customerState.tab !== 'sevimli') attachSectionedMenuScrollSpy('customerCatRow', 'customerMenuList');
      updateCustomerCartFab();
    });
    listEl.querySelectorAll('[data-cqty-minus]').forEach(btn => btn.onclick = () => {
      const id = btn.getAttribute('data-cqty-minus');
      customerState.cart[id] = Math.max(0, (customerState.cart[id] || 0) - 1);
      listEl.innerHTML = customerState.tab === 'sevimli'
        ? customerState.menu.filter(m => customerState.favorites.includes(m.id)).map(customerItemCardHtml).join('')
        : customerMenuListHtml();
      attachCustomerCatalogHandlers();
      if (customerState.tab !== 'sevimli') attachSectionedMenuScrollSpy('customerCatRow', 'customerMenuList');
      updateCustomerCartFab();
    });
    listEl.querySelectorAll('[data-fav-id]').forEach(btn => btn.onclick = async () => {
      const id = btn.getAttribute('data-fav-id');
      btn.disabled = true;
      const res = await apiPost('/api/customer-favorite-toggle', { ownerId: customerState.ownerId, itemId: id });
      if (res.ok) customerState.favorites = res.favorites;
      else if (handleFeatureBlocked(res)) { btn.disabled = false; return; }
      if (customerState.tab === 'sevimli') renderCustomerFavoritesTab();
      else {
        listEl.innerHTML = customerMenuListHtml();
        attachCustomerCatalogHandlers();
        attachSectionedMenuScrollSpy('customerCatRow', 'customerMenuList');
      }
    });
  }

  function cartFabBarHtml() {
    const qty = customerCartQty();
    return `
      <div class="cart-fab-bar ${qty ? '' : 'hidden'}" id="cCartFab">
        <div class="cart-fab-info">
          <span class="cart-fab-count" id="cCartFabCount">${qty} ta mahsulot</span>
          <span class="cart-fab-total" id="cCartFabTotal">${fmtNum(customerCartTotal())} so'm</span>
        </div>
        <button type="button" class="btn" id="cOpenCheckoutBtn">Buyurtma berish</button>
      </div>
    `;
  }

  function attachCartFabHandler() {
    const btn = document.getElementById('cOpenCheckoutBtn');
    if (btn) btn.onclick = openCustomerCheckoutModal;
  }

  function updateCustomerCartFab() {
    const qty = customerCartQty();
    const bar = document.getElementById('cCartFab');
    if (bar) bar.classList.toggle('hidden', !qty);
    const panelEl = document.querySelector('.panel');
    if (panelEl) panelEl.classList.toggle('has-cart-fab', !!qty);
    const countEl = document.getElementById('cCartFabCount');
    if (countEl) countEl.textContent = qty + ' ta mahsulot';
    const totalEl = document.getElementById('cCartFabTotal');
    if (totalEl) totalEl.textContent = fmtNum(customerCartTotal()) + " so'm";

    const modalTotalEl = document.getElementById('cCartTotalVal');
    if (modalTotalEl) modalTotalEl.textContent = fmtNum(customerCartTotal()) + " so'm";
  }

  function customerAiRecommendationsHtml() {
    const reco = customerState.aiRecommendations;
    if (!reco || (!reco.favorites.length && !reco.similar.length)) return '';
    const block = (title, items) => !items.length ? '' : `
      <div class="ai-reco-block">
        <div class="ai-reco-title">🤖 ${escapeHtml(title)}</div>
        <div class="ai-reco-row">${items.map(customerItemCardHtml).join('')}</div>
      </div>
    `;
    return `
      <div class="ai-reco-wrap" id="aiRecoSection">
        ${block('Sizga tavsiya — doim yoqtiradiganlaringiz', reco.favorites)}
        ${block('Bular ham sizga yoqishi mumkin', reco.similar)}
      </div>
    `;
  }

  function attachAiRecoHandlers() {
    const wrap = document.getElementById('aiRecoSection');
    if (!wrap) return;
    wrap.querySelectorAll('[data-cqty-plus]').forEach(btn => btn.onclick = () => {
      const id = btn.getAttribute('data-cqty-plus');
      customerState.cart[id] = (customerState.cart[id] || 0) + 1;
      renderCustomerMenuTab();
    });
    wrap.querySelectorAll('[data-cqty-minus]').forEach(btn => btn.onclick = () => {
      const id = btn.getAttribute('data-cqty-minus');
      customerState.cart[id] = Math.max(0, (customerState.cart[id] || 0) - 1);
      renderCustomerMenuTab();
    });
    wrap.querySelectorAll('[data-fav-id]').forEach(btn => btn.onclick = async () => {
      const id = btn.getAttribute('data-fav-id');
      btn.disabled = true;
      const res = await apiPost('/api/customer-favorite-toggle', { ownerId: customerState.ownerId, itemId: id });
      if (res.ok) customerState.favorites = res.favorites;
      else if (handleFeatureBlocked(res)) { btn.disabled = false; return; }
      renderCustomerMenuTab();
    });
  }

  function renderCustomerMenuTab() {
    ekran(`
      <div class="panel ${customerCartQty() ? 'has-cart-fab' : ''}">
        ${customerHeaderHtml()}
        ${customerAdBannerHtml()}
        ${customerTabRowHtml()}
        ${customerAiRecommendationsHtml()}
        ${customerPromoBannerHtml()}
        ${customerSearchSortBarHtml()}
        <div id="customerCatRowWrap">${customerCategoriesHtml()}</div>
        <div id="customerMenuList" style="margin-top:8px;">${customerMenuListHtml()}</div>
      </div>
      ${cartFabBarHtml()}
    `);

    attachCustomerCatalogHandlers();
    attachCustomerTabHandlers();
    attachCartFabHandler();
    attachCustomerSearchSortHandlers();
    attachCustomerAdBannerHandlers();
    attachAiRecoHandlers();
    if (!(customerState.searchQuery || '').trim()) {
      attachSectionedMenuTabHandlers('customerCatRow');
      attachSectionedMenuScrollSpy('customerCatRow', 'customerMenuList');
    }

    document.querySelectorAll('[data-promo-id]').forEach(el => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-promo-id');
        customerState.promoId = customerState.promoId === id ? '' : id;
        renderCustomerMenuTab();
      });
    });
  }

  function attachCustomerSearchSortHandlers() {
    const searchInput = document.getElementById('cMenuSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        customerState.searchQuery = searchInput.value;
        updateCustomerMenuListAndTabs();
      });
    }
    const sortSelect = document.getElementById('cMenuSortSelect');
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        customerState.sortBy = sortSelect.value;
        updateCustomerMenuListAndTabs();
      });
    }
  }

  function updateCustomerMenuListAndTabs() {
    const tabWrap = document.getElementById('customerCatRowWrap');
    if (tabWrap) tabWrap.innerHTML = customerCategoriesHtml();
    const listEl = document.getElementById('customerMenuList');
    if (listEl) listEl.innerHTML = customerMenuListHtml();
    attachCustomerCatalogHandlers();
    if (!(customerState.searchQuery || '').trim()) {
      attachSectionedMenuTabHandlers('customerCatRow');
      attachSectionedMenuScrollSpy('customerCatRow', 'customerMenuList');
    } else {
      disconnectSectionedMenuObserver('customerCatRow');
    }
  }

  function customerPaymentCardBoxHtml() {
    const card = (customerState.restaurant && customerState.restaurant.paymentCard) || {};
    if (!card.cardNumber) {
      return `<div class="xabar err" style="margin-bottom:10px;">Oshxona hali to'lov kartasini kiritmagan. Buyurtmani yuborib, kassaga murojaat qiling.</div>`;
    }
    return `
      <div class="link-box" style="margin-bottom:10px;">
        <span id="cPayCardNumberText">${escapeHtml(card.cardNumber)}</span>
        <button id="cPayCardCopyBtn" type="button">${icon('clipboard', 'icon-xs')}<span>Nusxalash</span></button>
      </div>
      ${card.cardHolder ? `<div class="bosh" style="margin-top:-6px; margin-bottom:10px;">Egasi: ${escapeHtml(card.cardHolder)}</div>` : ''}
    `;
  }

  function customerCheckoutModalBodyHtml() {
    return `
      <h3>Buyurtmani rasmiylashtirish</h3>
      ${(customerState.branches && customerState.branches.length > 0) ? `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:var(--radius-md); padding:8px 12px; margin-bottom:12px;">
          <div style="min-width:0;">
            <div style="font-size:var(--fs-xs); color:var(--text-secondary); margin-bottom:2px;">Buyurtma filiali</div>
            <div style="font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${icon('pin', 'icon-xs')} ${escapeHtml(customerCurrentBranchLabel())}</div>
          </div>
          <button type="button" id="cCheckoutBranchChangeBtn" style="flex-shrink:0; background:none; border:1px solid var(--border-color); border-radius:var(--radius-pill); padding:4px 12px; font-size:var(--fs-xs); font-weight:600; color:var(--text-secondary); cursor:pointer;">O'zgartirish</button>
        </div>
      ` : ''}
      <div class="type-row" id="cOrderTypeRow">
        ${Object.entries(CUSTOMER_ORDER_TYPE_LABELS).map(([k, label]) => `
          <div class="type-opt ${customerState.orderType === k ? 'selected' : ''}" data-corder-type="${k}">${label}</div>
        `).join('')}
      </div>
      <div id="cDeliveryWrap" class="${customerState.orderType === 'dostavka' ? '' : 'hidden'}">
        ${customerState.addresses.length ? `
          <div class="cust-addr-chip-row" id="cAddrChipRow">
            ${customerState.addresses.map(a => `<div class="cust-addr-chip" data-addr-chip="${escapeHtml(a.id)}">${icon('pin', 'icon-xs')} ${escapeHtml(a.label)}</div>`).join('')}
          </div>
        ` : ''}
        <textarea id="cAddressNoteInput" placeholder="Manzilni tushuntiring (orientir, qavat, kod va h.k.) - kuryer oson topishi uchun" rows="2">${escapeHtml(customerState.addressNote)}</textarea>
        <button type="button" class="btn ikkinchi" id="cLocationBtn" style="width:100%; margin-bottom:6px; margin-top:6px;">
          ${customerState.location ? icon('check-circle', 'icon-xs icon-success') + ' Joylashuv aniqlandi (qayta aniqlash)' : icon('pin', 'icon-xs') + ' Joylashuvni aniqlash'}
        </button>
        <div id="cLocationStatus" class="xabar" style="margin-bottom:6px;"></div>
        <input type="tel" id="cExtraPhoneInput" class="phone-input-lg" placeholder="Qo'shimcha tel. raqam (majburiy)" value="${escapeHtml(customerState.extraPhone)}" inputmode="tel">
      </div>
      <div class="type-row" id="cPaymentTypeRow">
        ${visiblePaymentTypeEntries(customerState.orderType).map(([k, label]) => `
          <div class="type-opt ${customerState.paymentType === k ? 'selected' : ''}" data-cpayment-type="${k}">${label}</div>
        `).join('')}
      </div>
      ${customerState.paymentType === 'karta' ? customerPaymentCardBoxHtml() : ''}
      ${customerState.orderType === 'dostavka' && customerState.cardOnlyRestricted ? `
        <div class="xabar err" style="margin-bottom:10px;">Avvalgi buyurtma(lar)ingizda kuryer sizga bog'lana olmagani sababli, hozircha faqat Karta orqali oldindan to'lov mavjud.</div>
      ` : ''}
      ${customerState.bonusEnabled && customerState.bonusPoints > 0 ? `
        <label style="display:flex; align-items:center; gap:8px; font-size:var(--fs-body); margin-bottom:10px;">
          <input type="checkbox" id="cUsePoints" ${customerState.usePoints ? 'checked' : ''}>
          Bonus ballaridan foydalanish (${customerState.bonusPoints} ball mavjud)
        </label>
      ` : ''}
      <textarea id="cCommentInput" placeholder="Izoh (ixtiyoriy) — masalan: kam achchiq, piyozsiz, ko'proq sous..." rows="2">${escapeHtml(customerState.comment || '')}</textarea>
      <div class="cart-total"><span>Jami:</span><span id="cCartTotalVal">${fmtNum(customerCartTotal())} so'm</span></div>
      <div class="xabar" id="cOrderMsg"></div>
      <div class="btn-row">
        <button type="button" class="btn ikkinchi" id="cCloseCheckoutBtn">Bekor qilish</button>
        <button type="button" class="btn" id="cSendOrderBtn">Buyurtma berish</button>
      </div>
    `;
  }

  let customerSupportPollTimer = null;

  function customerSupportMsgTime(iso) {
    return new Date(iso).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });
  }

  function customerSupportMessagesHtml(messages) {
    if (!messages.length) {
      return `<div class="bosh" style="padding:24px 8px;">Hali xabar yo'q. Savolingiz yoki muammoingiz bo'lsa, pastdan yozing — oshxona tez orada javob beradi.</div>`;
    }
    return messages.map(m => `
      <div class="support-msg ${m.from === 'customer' ? 'mine' : 'staff'}">
        <div class="support-msg-bubble">${escapeHtml(m.text)}</div>
        <div class="support-msg-time">${customerSupportMsgTime(m.at)}</div>
      </div>
    `).join('');
  }

  function openCustomerSupportChat() {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px; max-height:85vh; display:flex; flex-direction:column; padding:0; overflow:hidden;">
        <div style="padding:16px 16px 10px; border-bottom:1px solid var(--border-color); display:flex; align-items:center; gap:8px;">
          ${icon('message-circle', 'icon-sm')}
          <div style="font-weight:700; flex:1;">Tezkor yordam</div>
          <button type="button" id="custSupportCloseBtn" style="background:none; border:none; cursor:pointer; padding:4px; display:flex;">${icon('x', 'icon-sm')}</button>
        </div>
        <div id="custSupportMsgs" style="flex:1; overflow-y:auto; padding:14px 16px; min-height:200px; max-height:50vh;">
          <div class="bosh">Yuklanmoqda...</div>
        </div>
        <div style="display:flex; gap:8px; padding:12px 16px; border-top:1px solid var(--border-color);">
          <input type="text" id="custSupportInput" placeholder="Xabar yozing..." style="margin-bottom:0; flex:1;">
          <button type="button" class="btn" id="custSupportSendBtn" style="width:auto; padding:0 18px;">${icon('send', 'icon-sm')}</button>
        </div>
      </div>
    `);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeCustomerSupportChat(overlay); });
    overlay.querySelector('#custSupportCloseBtn').addEventListener('click', () => closeCustomerSupportChat(overlay));

    const msgsEl = overlay.querySelector('#custSupportMsgs');
    const scrollToBottom = () => { msgsEl.scrollTop = msgsEl.scrollHeight; };

    const loadThread = async (isFirstLoad) => {
      const res = await apiPost('/api/support-thread', { ownerId: customerState.ownerId });
      if (handleFeatureBlocked(res)) { closeCustomerSupportChat(overlay); return; }
      if (!res.ok) { msgsEl.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`; return; }
      msgsEl.innerHTML = customerSupportMessagesHtml(res.messages || []);
      if (isFirstLoad) scrollToBottom();
    };

    loadThread(true);
    customerSupportPollTimer = setInterval(() => loadThread(false), 4000);

    const input = overlay.querySelector('#custSupportInput');
    const sendBtn = overlay.querySelector('#custSupportSendBtn');
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      const res = await apiPost('/api/support-send', { ownerId: customerState.ownerId, text });
      sendBtn.disabled = false;
      if (handleFeatureBlocked(res)) { closeCustomerSupportChat(overlay); return; }
      if (!res.ok) { alert(res.reason || 'Xabar yuborilmadi.'); return; }
      input.value = '';
      msgsEl.innerHTML = customerSupportMessagesHtml(res.messages || []);
      scrollToBottom();
    };
    sendBtn.addEventListener('click', send);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  }

  function closeCustomerSupportChat(overlay) {
    if (customerSupportPollTimer) { clearInterval(customerSupportPollTimer); customerSupportPollTimer = null; }
    overlay.remove();
  }

  let ownerAdminSupportPollTimer = null;

  function ownerAdminSupportMessagesHtml(messages) {
    if (!messages.length) {
      return `<div class="bosh" style="padding:24px 8px;">Hali xabar yo'q. Savolingiz yoki muammoingiz bo'lsa, pastdan yozing — admin tez orada javob beradi.</div>`;
    }
    return messages.map(m => `
      <div class="support-msg ${m.from === 'owner' ? 'mine' : 'staff'}">
        <div class="support-msg-bubble">${escapeHtml(m.text)}</div>
        <div class="support-msg-time">${customerSupportMsgTime(m.at)}</div>
      </div>
    `).join('');
  }

  function openOwnerAdminSupportChat() {
    const overlay = openOverlay(`
      <div class="modal" style="max-width:380px; max-height:85vh; display:flex; flex-direction:column; padding:0; overflow:hidden;">
        <div style="padding:16px 16px 10px; border-bottom:1px solid var(--border-color); display:flex; align-items:center; gap:8px;">
          ${icon('send', 'icon-sm')}
          <div style="font-weight:700; flex:1;">Admin bilan bog'lanish</div>
          <button type="button" id="ownerAdminSupportCloseBtn" style="background:none; border:none; cursor:pointer; padding:4px; display:flex;">${icon('x', 'icon-sm')}</button>
        </div>
        <div id="ownerAdminSupportMsgs" style="flex:1; overflow-y:auto; padding:14px 16px; min-height:200px; max-height:50vh;">
          <div class="bosh">Yuklanmoqda...</div>
        </div>
        <div style="display:flex; gap:8px; padding:12px 16px; border-top:1px solid var(--border-color);">
          <input type="text" id="ownerAdminSupportInput" placeholder="Xabar yozing..." style="margin-bottom:0; flex:1;">
          <button type="button" class="btn" id="ownerAdminSupportSendBtn" style="width:auto; padding:0 18px;">${icon('send', 'icon-sm')}</button>
        </div>
      </div>
    `);
    const close = () => closeOwnerAdminSupportChat(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#ownerAdminSupportCloseBtn').addEventListener('click', close);

    const msgsEl = overlay.querySelector('#ownerAdminSupportMsgs');
    const scrollToBottom = () => { msgsEl.scrollTop = msgsEl.scrollHeight; };

    const loadThread = async (isFirstLoad) => {
      const res = await apiPost('/api/owner-admin-support-thread');
      if (!document.body.contains(overlay)) return;
      if (!res.ok) { msgsEl.innerHTML = `<div class="bosh">${escapeHtml(res.reason || 'Xatolik yuz berdi.')}</div>`; return; }
      msgsEl.innerHTML = ownerAdminSupportMessagesHtml(res.messages || []);
      if (isFirstLoad) scrollToBottom();
    };

    loadThread(true);
    ownerAdminSupportPollTimer = setInterval(() => loadThread(false), 4000);

    const input = overlay.querySelector('#ownerAdminSupportInput');
    const sendBtn = overlay.querySelector('#ownerAdminSupportSendBtn');
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      const res = await apiPost('/api/owner-admin-support-send', { text });
      sendBtn.disabled = false;
      if (!res.ok) { alert(res.reason || 'Xabar yuborilmadi.'); return; }
      input.value = '';
      msgsEl.innerHTML = ownerAdminSupportMessagesHtml(res.messages || []);
      scrollToBottom();
    };
    sendBtn.addEventListener('click', send);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  }

  function closeOwnerAdminSupportChat(overlay) {
    if (ownerAdminSupportPollTimer) { clearInterval(ownerAdminSupportPollTimer); ownerAdminSupportPollTimer = null; }
    overlay.remove();
  }

  function openCustomerCheckoutModal() {
    if (!customerCartQty()) return;
    if (!customerState.personRegistered) {
      renderPersonRegistrationScreen(() => {
        customerState.personRegistered = true;
        renderCustomerMenuTab();
        openCustomerCheckoutModal();
      });
      return;
    }
    const fabBar = document.getElementById('cCartFab');
    if (fabBar) fabBar.classList.add('hidden');
    const overlay = openOverlay(`<div class="modal" style="max-width:380px; max-height:85vh; overflow:auto;"></div>`);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) { overlay.remove(); updateCustomerCartFab(); } });
    renderCheckoutModalBody(overlay);
  }

  function renderCheckoutModalBody(overlay) {
    const modalEl = overlay.querySelector('.modal');
    modalEl.innerHTML = customerCheckoutModalBodyHtml();
    wireCheckoutModal(overlay);
  }

  function wireCheckoutModal(overlay) {
    const modalEl = overlay.querySelector('.modal');

    modalEl.querySelector('#cCloseCheckoutBtn').addEventListener('click', () => { overlay.remove(); updateCustomerCartFab(); });

    const checkoutBranchChangeBtn = modalEl.querySelector('#cCheckoutBranchChangeBtn');
    if (checkoutBranchChangeBtn) {
      checkoutBranchChangeBtn.addEventListener('click', () => {
        if (!confirm('Filialni almashtirsangiz, savatchangizdagi mahsulotlar yo\'qoladi. Davom etasizmi?')) return;
        stopCustomerHistoryPolling();
        customerState.cart = {};
        overlay.remove();
        renderCustomerBranchPicker(customerState.ownerId);
      });
    }

    modalEl.querySelector('#cOrderTypeRow').addEventListener('click', (e) => {
      const t = e.target.getAttribute('data-corder-type');
      if (!t) return;
      customerState.orderType = t;
      ensureValidPaymentType(customerState);
      renderCheckoutModalBody(overlay);
    });
    modalEl.querySelector('#cPaymentTypeRow').addEventListener('click', (e) => {
      const t = e.target.getAttribute('data-cpayment-type');
      if (!t) return;
      customerState.paymentType = t;
      renderCheckoutModalBody(overlay);
    });
    const payCopyBtn = modalEl.querySelector('#cPayCardCopyBtn');
    if (payCopyBtn) payCopyBtn.addEventListener('click', () => {
      const card = (customerState.restaurant && customerState.restaurant.paymentCard) || {};
      const rawNumber = (card.cardNumber || '').replace(/\s+/g, '');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(rawNumber).then(() => {
          payCopyBtn.innerHTML = `${icon('check-circle', 'icon-xs')}<span>Nusxalandi</span>`;
        }).catch(() => alert('Nusxalab bo\'lmadi, raqamni qo\'lda ko\'chiring.'));
      } else {
        alert('Nusxalab bo\'lmadi, raqamni qo\'lda ko\'chiring.');
      }
    });
    const locationBtn = modalEl.querySelector('#cLocationBtn');
    const locationStatusEl = modalEl.querySelector('#cLocationStatus');
    if (locationBtn) locationBtn.addEventListener('click', () => {
      if (!navigator.geolocation) {
        setMsg(locationStatusEl, 'Bu qurilma/brauzer joylashuvni aniqlay olmaydi. Joylashuv (GPS) sozlamalarini tekshiring yoki manzilni pastga yozib qoldiring.', 'err');
        return;
      }
      setMsg(locationStatusEl, 'Aniqlanmoqda...');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          customerState.location = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          locationStatusEl.innerHTML = `${icon('check-circle', 'icon-xs icon-success')} Joylashuv aniqlandi.`;
          locationStatusEl.className = 'xabar ok';
          locationBtn.innerHTML = `${icon('check-circle', 'icon-xs icon-success')} Joylashuv aniqlandi (qayta aniqlash)`;
        },
        (geoErr) => {
          let hint = 'Iltimos, telefoningizda joylashuv (GPS/geolokatsiya) yoqilganini va brauzerga ruxsat berilganini tekshiring, so\'ng qayta urinib ko\'ring — yoki manzilni pastga yozib qoldiring.';
          if (geoErr && geoErr.code === 3) {
            hint = 'Joylashuvni aniqlash vaqti tugadi. Telefoningizda joylashuv (GPS) yoqilganini tekshirib, qayta urinib ko\'ring — yoki manzilni pastga yozib qoldiring.';
          }
          locationStatusEl.innerHTML = `${icon('x-circle', 'icon-xs icon-danger')} Joylashuvni aniqlab bo'lmadi. ${hint}`;
          locationStatusEl.className = 'xabar err';
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
    const addressNoteInput = modalEl.querySelector('#cAddressNoteInput');
    if (addressNoteInput) addressNoteInput.addEventListener('input', (e) => { customerState.addressNote = e.target.value; });

    const addrChipRow = modalEl.querySelector('#cAddrChipRow');
    if (addrChipRow) {
      addrChipRow.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-addr-chip]');
        if (!chip) return;
        const id = chip.getAttribute('data-addr-chip');
        const addr = customerState.addresses.find(a => a.id === id);
        if (!addr) return;
        customerState.location = addr.location || null;
        customerState.addressNote = addr.addressNote || '';
        if (addr.extraPhone) customerState.extraPhone = addr.extraPhone;
        renderCheckoutModalBody(overlay);
      });
    }

    const extraPhoneInput = modalEl.querySelector('#cExtraPhoneInput');
    if (extraPhoneInput) extraPhoneInput.addEventListener('input', (e) => { customerState.extraPhone = e.target.value; });

    const pointsCheckbox = modalEl.querySelector('#cUsePoints');
    if (pointsCheckbox) pointsCheckbox.addEventListener('change', (e) => { customerState.usePoints = e.target.checked; });

    const commentInput = modalEl.querySelector('#cCommentInput');
    if (commentInput) commentInput.addEventListener('input', (e) => { customerState.comment = e.target.value; });

    modalEl.querySelector('#cSendOrderBtn').addEventListener('click', () => sendCustomerOrder(overlay));
  }

  function attachCustomerTabHandlers() {
    const tabRow = document.querySelector('.tab-row');
    if (tabRow) {
      tabRow.addEventListener('click', (e) => {
        const t = e.target.getAttribute('data-customer-tab');
        if (!t || t === customerState.tab) return;
        customerState.tab = t;
        disconnectSectionedMenuObserver('customerCatRow');
        if (t !== 'tarix') stopCustomerHistoryPolling();
        if (t === 'sevimli') renderCustomerFavoritesTab();
        else if (t === 'tarix') renderCustomerHistoryTab();
        else renderCustomerMenuTab();
      });
    }
    const bellBtn = document.getElementById('custNotifBellBtn');
    if (bellBtn) {
      bellBtn.addEventListener('click', () => {
        stopCustomerHistoryPolling();
        renderCustomerNotificationsScreen(() => {
          if (customerState.tab === 'sevimli') renderCustomerFavoritesTab();
          else if (customerState.tab === 'tarix') renderCustomerHistoryTab();
          else renderCustomerMenuTab();
        });
      });
    }
    const switchRestBtn = document.getElementById('custSwitchRestBtn');
    if (switchRestBtn) {
      switchRestBtn.addEventListener('click', () => {
        if (customerCartQty() && !confirm('Savatchangizdagi mahsulotlar yo\'qoladi. Boshqa oshxonaga o\'tasizmi?')) return;
        stopCustomerHistoryPolling();
        customerState.cart = {};
        renderCustomerEntry();
      });
    }
    const branchSwitchBtn = document.getElementById('custBranchSwitchBtn');
    if (branchSwitchBtn) {
      branchSwitchBtn.addEventListener('click', () => {
        if (customerCartQty() && !confirm('Filialni almashtirsangiz, savatchangizdagi mahsulotlar yo\'qoladi. Davom etasizmi?')) return;
        stopCustomerHistoryPolling();
        customerState.cart = {};
        renderCustomerBranchPicker(customerState.ownerId);
      });
    }
    const addrBookBtn = document.getElementById('custAddrBookBtn');
    if (addrBookBtn) {
      addrBookBtn.addEventListener('click', () => {
        stopCustomerHistoryPolling();
        renderCustomerAddressesScreen(() => {
          if (customerState.tab === 'sevimli') renderCustomerFavoritesTab();
          else if (customerState.tab === 'tarix') renderCustomerHistoryTab();
          else renderCustomerMenuTab();
        });
      });
    }
    const supportBtn = document.getElementById('custSupportBtn');
    if (supportBtn) {
      supportBtn.addEventListener('click', () => openCustomerSupportChat());
    }
  }

  function customerAddressItemHtml(a) {
    const parts = [];
    if (a.location) parts.push(`${icon('pin', 'icon-xs icon-muted')} Joylashuv aniqlangan`);
    if (a.addressNote) parts.push(escapeHtml(a.addressNote));
    if (a.extraPhone) parts.push(`${icon('send', 'icon-xs icon-muted')} ${escapeHtml(a.extraPhone)}`);
    return `
      <div class="owner-item" data-addr-id="${escapeHtml(a.id)}">
        <div class="owner-item-heading">
          <div class="owner-item-top"><span class="owner-id">${escapeHtml(a.label)}</span></div>
          <div class="owner-username">${parts.join(' · ') || 'Manzil ma\'lumoti yo\'q'}</div>
        </div>
        <button type="button" class="owner-remove-btn" data-addr-remove="${escapeHtml(a.id)}" title="O'chirish" aria-label="O'chirish">${icon('trash', 'icon-xs')}</button>
      </div>
    `;
  }

  function renderCustomerAddressesScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Manzillarim</div>
        <button class="btn ikkinchi" id="custAddrBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka" id="custAddrList"><div class="bosh">Yuklanmoqda...</div></div>
        <button type="button" class="btn" id="custAddrAddBtn" style="margin-top:12px;">${icon('plus', 'icon-xs')} Yangi manzil qo'shish</button>
      </div>
    `);
    document.getElementById('custAddrBackBtn').addEventListener('click', () => onBack && onBack());
    document.getElementById('custAddrAddBtn').addEventListener('click', () => renderCustomerAddressFormScreen(null, () => renderCustomerAddressesScreen(onBack)));
    loadCustomerAddressList(onBack);
  }

  async function loadCustomerAddressList(onBack) {
    const el = document.getElementById('custAddrList');
    if (!el) return;
    const res = await apiPost('/api/customer-address-list', { ownerId: customerState.ownerId });
    const el2 = document.getElementById('custAddrList');
    if (!el2) return;
    if (res.networkError) { renderNetworkErrorInline(el2, res.reason, () => loadCustomerAddressList(onBack)); return; }
    if (!res.ok) { el2.innerHTML = `<div class="bosh">Manzillar yuklanmadi.</div>`; return; }
    customerState.addresses = res.addresses || [];
    el2.innerHTML = customerState.addresses.length
      ? customerState.addresses.map(customerAddressItemHtml).join('')
      : `<div class="bosh">Hali saqlangan manzil yo'q.</div>`;
    el2.querySelectorAll('[data-addr-remove]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        const id = btn.getAttribute('data-addr-remove');
        const res2 = await apiPost('/api/customer-address-remove', { ownerId: customerState.ownerId, addressId: id });
        if (res2.ok) { customerState.addresses = res2.addresses || []; loadCustomerAddressList(onBack); }
        else btn.disabled = false;
      });
    });
    el2.querySelectorAll('[data-addr-id]').forEach(row => {
      row.addEventListener('click', () => {
        const id = row.getAttribute('data-addr-id');
        const addr = customerState.addresses.find(a => a.id === id);
        if (addr) renderCustomerAddressFormScreen(addr, () => renderCustomerAddressesScreen(onBack));
      });
    });
  }

  function renderCustomerAddressFormScreen(existing, onDone) {
    const formLoc = { current: existing ? existing.location : null };
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">${existing ? 'Manzilni tahrirlash' : 'Yangi manzil'}</div>
        <button class="btn ikkinchi" id="custAddrFormBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <input type="text" id="custAddrLabelInput" placeholder="Nomi (masalan: Uy, Ish)" value="${escapeHtml(existing ? existing.label : '')}" style="margin-bottom:8px;">
        <textarea id="custAddrNoteInput" placeholder="Manzilni tushuntiring (orientir, qavat, kod va h.k.)" rows="2" style="margin-bottom:8px;">${escapeHtml(existing ? (existing.addressNote || '') : '')}</textarea>
        <button type="button" class="btn ikkinchi" id="custAddrLocBtn" style="width:100%; margin-bottom:6px;">
          ${formLoc.current ? icon('check-circle', 'icon-xs icon-success') + ' Joylashuv aniqlandi (qayta aniqlash)' : icon('pin', 'icon-xs') + ' Joylashuvni aniqlash'}
        </button>
        <div id="custAddrLocStatus" class="xabar" style="margin-bottom:6px;"></div>
        <input type="tel" id="custAddrPhoneInput" class="phone-input-lg" placeholder="Qo'shimcha tel. raqam" value="${escapeHtml(existing ? (existing.extraPhone || '') : '')}" inputmode="tel" style="margin-bottom:8px;">
        <div class="xabar" id="custAddrFormMsg"></div>
        <div class="btn-row">
          <button type="button" class="btn" id="custAddrSaveBtn">Saqlash</button>
        </div>
      </div>
    `);
    document.getElementById('custAddrFormBackBtn').addEventListener('click', () => onDone && onDone());
    const locBtn = document.getElementById('custAddrLocBtn');
    const locStatusEl = document.getElementById('custAddrLocStatus');
    locBtn.addEventListener('click', () => {
      if (!navigator.geolocation) {
        setMsg(locStatusEl, 'Bu qurilma/brauzer joylashuvni aniqlay olmaydi. Manzilni pastga yozib qoldiring.', 'err');
        return;
      }
      setMsg(locStatusEl, 'Aniqlanmoqda...');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          formLoc.current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          locStatusEl.innerHTML = `${icon('check-circle', 'icon-xs icon-success')} Joylashuv aniqlandi.`;
          locStatusEl.className = 'xabar ok';
          locBtn.innerHTML = `${icon('check-circle', 'icon-xs icon-success')} Joylashuv aniqlandi (qayta aniqlash)`;
        },
        () => {
          setMsg(locStatusEl, 'Joylashuvni aniqlab bo\'lmadi. Manzilni pastga yozib qoldiring.', 'err');
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
    document.getElementById('custAddrSaveBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('custAddrFormMsg');
      const label = document.getElementById('custAddrLabelInput').value;
      const addressNote = document.getElementById('custAddrNoteInput').value;
      const extraPhone = document.getElementById('custAddrPhoneInput').value;
      if (!label.trim()) {
        setMsg(msgEl, 'Manzil nomini kiriting (masalan: Uy, Ish).', 'err');
        return;
      }
      if (!formLoc.current && !addressNote.trim()) {
        setMsg(msgEl, 'Joylashuvni aniqlang yoki manzilni yozib qoldiring.', 'err');
        return;
      }
      setMsg(msgEl, 'Saqlanmoqda...');
      const res = await apiPost('/api/customer-address-save', {
        ownerId: customerState.ownerId,
        addressId: existing ? existing.id : null,
        label, addressNote, extraPhone,
        location: formLoc.current
      });
      if (res.ok) {
        customerState.addresses = res.addresses || [];
        onDone && onDone();
      } else {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
      }
    });
  }

  function customerNotifItemHtml(n) {
    return `
      <div class="cust-notif-item">
        <span class="cust-notif-icon ${n.type === 'promo' ? 'promo' : 'order'}">${icon(n.icon || 'bell', 'icon-xs')}</span>
        <div class="cust-notif-body">
          <div class="cust-notif-title">${escapeHtml(n.title)}</div>
          ${n.text ? `<div class="cust-notif-text">${escapeHtml(n.text)}</div>` : ''}
          <div class="cust-notif-time">${timeAgo(n.time)}</div>
        </div>
      </div>
    `;
  }

  function customerNotifListHtml(notifications) {
    return (notifications && notifications.length)
      ? notifications.map(customerNotifItemHtml).join('')
      : `<div class="bosh">Hozircha bildirishnoma yo'q.</div>`;
  }

  function renderCustomerNotificationsScreen(onBack) {
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Bildirishnomalar</div>
        <button class="btn ikkinchi" id="custNotifBackBtn" style="margin-bottom:12px;">← Orqaga</button>
        <div class="kartochka" id="custNotifList"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    document.getElementById('custNotifBackBtn').addEventListener('click', () => {

      customerState.notifUnseenCount = 0;
      onBack && onBack();
    });
    loadCustomerNotifList();
  }

  async function loadCustomerNotifList() {
    const el = document.getElementById('custNotifList');
    if (!el) return;
    const res = await apiPost('/api/customer-notifications', { ownerId: customerState.ownerId });
    const el2 = document.getElementById('custNotifList');
    if (!el2) return;
    if (res.networkError) { renderNetworkErrorInline(el2, res.reason, () => loadCustomerNotifList()); return; }
    if (!res.ok) {
      el2.innerHTML = `<div class="bosh">Bildirishnomalar yuklanmadi.</div>`;
      return;
    }
    el2.innerHTML = customerNotifListHtml(res.notifications);
    setCustomerNotifSeenNow();
    customerState.notifUnseenCount = 0;
  }

  function renderCustomerFavoritesTab() {
    const favItems = customerState.menu.filter(m => customerState.favorites.includes(m.id));
    ekran(`
      <div class="panel ${customerCartQty() ? 'has-cart-fab' : ''}">
        ${customerHeaderHtml()}
        ${customerTabRowHtml()}
        <div id="customerMenuList" class="catalog-grid" style="margin-top:10px;">
          ${favItems.length ? favItems.map(customerItemCardHtml).join('') : `<div class="bosh">Hali sevimli taomlar yo'q. Menyuda ${icon('heart', 'icon-xs icon-muted')} tugmasini bosing.</div>`}
        </div>
      </div>
      ${cartFabBarHtml()}
    `);
    attachCustomerCatalogHandlers();
    attachCustomerTabHandlers();
    attachCartFabHandler();
  }

  function customerOrderTrackHtml(o) {
    if (o.status === 'bekor_qilindi') return '';
    const isDelivery = o.orderType === 'dostavka';
    const steps = [
      { key: 'tayyorlanmoqda', label: 'Tayyorlanmoqda' },
      { key: 'tayyor', label: isDelivery ? "Tayyor bo'ldi" : 'Tayyor' }
    ];
    if (isDelivery) steps.push({ key: 'yetkazildi', label: 'Yetkazildi' });
    else steps.push({ key: 'oldim', label: 'Oldim' });

    let activeIdx = -1;
    if (o.status === 'tayyorlanmoqda') activeIdx = 0;
    else if (o.status === 'tayyor') {
      if (isDelivery) activeIdx = o.deliveredAt ? 2 : 1;
      else activeIdx = o.customerReceivedAt ? 2 : 1;
    }

    return `
      <div class="order-track" data-order-track="${escapeHtml(o.id)}">
        ${steps.map((s, i) => `
          <div class="order-track-step ${i < activeIdx ? 'done' : ''} ${i === activeIdx ? 'active' : ''}">
            <div class="order-track-dot"></div>
            <div class="order-track-label">${escapeHtml(s.label)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function customerOrderHistoryCardHtml(o) {
    const itemsText = o.items.map(it => `${escapeHtml(it.name)} x${it.qty}`).join(', ');
    return `
      <div class="order-card" data-order-card-id="${escapeHtml(o.id)}">
        <div class="order-top">
          <div>
            <div class="order-type">${ORDER_TYPE_LABELS[o.orderType] || o.orderType}</div>
            <div class="order-time">${timeAgo(o.createdAt)}</div>
          </div>
          <span class="status-badge ${o.status}">${o.status === 'tayyor' && o.deliveredAt ? 'Yetkazildi' : (o.status === 'tayyor' && o.customerReceivedAt ? (o.customerReceivedAuto ? 'Avtomatik yopilgan' : 'Oldingiz') : (ORDER_STATUS_LABELS[o.status] || o.status))}</span>
        </div>
        ${customerOrderTrackHtml(o)}
        <div class="order-items">${itemsText}</div>
        <div class="order-bottom">
          <div class="order-total">${fmtNum(o.total)} so'm${o.discountAmount ? ` <span style="opacity:0.6; font-weight:400;">(-${fmtNum(o.discountAmount)})</span>` : ''}</div>
          ${o.pointsEarned ? `<span style="font-size:12px; color:#2fa84f;">+${o.pointsEarned} ball</span>` : ''}
        </div>
        ${o.orderType !== 'dostavka' && o.status === 'tayyor' && !o.customerReceivedAt ? `<button type="button" class="order-received-btn" data-received-id="${escapeHtml(o.id)}">${icon('check-circle', 'icon-xs')} Oldim</button>` : ''}
        <button type="button" class="order-reorder-btn" data-reorder-id="${escapeHtml(o.id)}">${icon('repeat', 'icon-xs')} Yana buyurtma berish</button>
      </div>
    `;
  }

  let customerHistoryPollTimer = null;
  let lastCustomerHistorySnapshot = null;
  let knownCustomerOrderStates = null;

  function stopCustomerHistoryPolling() {
    if (customerHistoryPollTimer) { clearInterval(customerHistoryPollTimer); customerHistoryPollTimer = null; }
    lastCustomerHistorySnapshot = null;
    knownCustomerOrderStates = null;
  }

  function attachCustomerHistoryHandlers(listEl, orders) {
    listEl.querySelectorAll('[data-received-id]').forEach(btn => btn.addEventListener('click', async () => {
      const orderId = btn.getAttribute('data-received-id');
      btn.disabled = true;
      const res = await apiPost('/api/customer-confirm-received', { ownerId: customerState.ownerId, orderId });
      if (!res.ok) {
        btn.disabled = false;
        const alertFn = (tg && tg.showAlert) ? (msg) => tg.showAlert(msg) : (msg) => alert(msg);
        alertFn(res.reason || 'Amalni bajarib bo\'lmadi.');
        return;
      }
      if (tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred) {
        try { tg.HapticFeedback.notificationOccurred('success'); } catch (e) {}
      }
      refreshCustomerHistoryList();
    }));

    listEl.querySelectorAll('[data-reorder-id]').forEach(btn => btn.addEventListener('click', () => {
      const orderId = btn.getAttribute('data-reorder-id');
      const order = orders.find(o => o.id === orderId);
      if (!order) return;
      btn.disabled = true;
      const newCart = {};
      let skipped = 0;
      order.items.forEach(it => {
        if (it.isCombo) { skipped++; return; }
        const menuItem = customerState.menu.find(m => m.id === it.id && !m.outOfStock);
        if (!menuItem) { skipped++; return; }
        if (it.priceId) {
          const stillHasVariant = Array.isArray(menuItem.prices) && menuItem.prices.some(p => p.id === it.priceId);
          if (!stillHasVariant) { skipped++; return; }
          const key = cartKeyFor(it.id, it.priceId);
          newCart[key] = (newCart[key] || 0) + it.qty;
        } else {
          newCart[it.id] = (newCart[it.id] || 0) + it.qty;
        }
      });
      if (!Object.keys(newCart).length) {
        btn.disabled = false;
        const alertFn = (tg && tg.showAlert) ? (msg) => tg.showAlert(msg) : (msg) => alert(msg);
        alertFn("Afsuski, bu buyurtmadagi taomlar hozir menyuda mavjud emas.");
        return;
      }
      customerState.cart = newCart;
      customerState.tab = 'menyu';
      customerState.searchQuery = '';
      stopCustomerHistoryPolling();
      renderCustomerMenuTab();
      if (skipped > 0) {
        const alertFn = (tg && tg.showAlert) ? (msg) => tg.showAlert(msg) : (msg) => alert(msg);
        alertFn(`Savatga qo'shildi. ${skipped} ta taom hozir mavjud emasligi sababli o'tkazib yuborildi.`);
      }
    }));
  }

  async function refreshCustomerHistoryList() {
    const listEl = document.getElementById('customerHistoryList');
    if (!listEl) { stopCustomerHistoryPolling(); return; }
    const res = await apiPost('/api/customer-orders-history', { ownerId: customerState.ownerId });
    const listEl2 = document.getElementById('customerHistoryList');
    if (!listEl2) return;
    if (!res.ok) {
      if (lastCustomerHistorySnapshot === null) {
        listEl2.innerHTML = `<div class="bosh">Yuklab bo'lmadi.</div>`;
      }
      return;
    }
    const orders = res.orders || [];

    const snapshot = JSON.stringify(orders);
    if (snapshot === lastCustomerHistorySnapshot) return;

    const newStates = new Map(orders.map(o => [o.id, `${o.status}|${o.deliveredAt || ''}`]));
    const changedIds = [];
    if (knownCustomerOrderStates) {
      newStates.forEach((state, id) => {
        if (knownCustomerOrderStates.get(id) && knownCustomerOrderStates.get(id) !== state) changedIds.push(id);
      });
    }
    lastCustomerHistorySnapshot = snapshot;
    knownCustomerOrderStates = newStates;

    listEl2.innerHTML = orders.length ? orders.map(customerOrderHistoryCardHtml).join('') : `<div class="bosh">Hali buyurtmalar yo'q.</div>`;
    attachCustomerHistoryHandlers(listEl2, orders);

    if (changedIds.length) {
      if (tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred) {
        try { tg.HapticFeedback.notificationOccurred('success'); } catch (e) {}
      }
      changedIds.forEach(id => {
        const card = listEl2.querySelector(`[data-order-card-id="${CSS && CSS.escape ? CSS.escape(id) : id}"]`);
        if (card) card.classList.add('order-track-flash');
      });
    }
  }

  function startCustomerHistoryPolling() {
    stopCustomerHistoryPolling();
    refreshCustomerHistoryList();
    customerHistoryPollTimer = setInterval(refreshCustomerHistoryList, 5000);
  }

  async function renderCustomerHistoryTab() {
    ekran(`
      <div class="panel">
        ${customerHeaderHtml()}
        ${customerTabRowHtml()}
        <div id="customerHistoryList"><div class="bosh">Yuklanmoqda...</div></div>
      </div>
    `);
    attachCustomerTabHandlers();
    startCustomerHistoryPolling();
  }

  async function sendCustomerOrder(overlay) {
    const msgEl = document.getElementById('cOrderMsg');
    const sendBtn = overlay ? overlay.querySelector('#cSendOrderBtn') : document.getElementById('cSendOrderBtn');
    const items = Object.entries(customerState.cart)
      .filter(([, qty]) => qty > 0)
      .map(([key, qty]) => {
        const { itemId, priceId } = cartKeyParts(key);
        return priceId ? { id: itemId, qty, priceId } : { id: itemId, qty };
      });

    if (!items.length) {
      setMsg(msgEl, 'Savat bo\'sh. Kamida bitta taom tanlang.', 'err');
      return;
    }
    if (customerState.orderType === 'dostavka' && !customerState.location) {
      setMsg(msgEl, 'Dostavka uchun joylashuvingizni (location) aniqlashingiz shart.', 'err');
      return;
    }
    if (customerState.orderType === 'dostavka' && !isUzPhone(customerState.extraPhone)) {
      setMsg(msgEl, 'Telefon raqamini O\'zbekiston formatida kiriting (masalan: +998901234567).', 'err');
      return;
    }

    if (sendBtn) sendBtn.disabled = true;

    if (!customerState.lastOrderRequestId) {
      customerState.lastOrderRequestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }

    setMsg(msgEl, 'Yuborilmoqda...');
    const res = await apiPost('/api/customer-order', {
      ownerId: customerState.ownerId,
      branchId: customerState.branchId || null,
      items,
      orderType: customerState.orderType,
      paymentType: customerState.paymentType,
      promoId: customerState.promoId || null,
      usePoints: customerState.usePoints ? customerState.bonusPoints : 0,
      location: customerState.orderType === 'dostavka' ? customerState.location : null,
      addressNote: customerState.orderType === 'dostavka' ? customerState.addressNote : '',
      extraPhone: customerState.orderType === 'dostavka' ? customerState.extraPhone : '',
      comment: customerState.comment || '',
      requestId: customerState.lastOrderRequestId
    });

    if (res.ok) {
      customerState.cart = {};
      customerState.usePoints = false;
      customerState.bonusPoints = res.bonusBalance;
      customerState.location = null;
      customerState.addressNote = '';
      customerState.extraPhone = '';
      customerState.comment = '';
      customerState.lastOrderRequestId = null;
      if (overlay) overlay.remove();

      let successMsgHtml;
      let needsPaymentProofModal = false;
      if (res.paymentPending) {
        if (res.paymentConfirmMethod === 'naqd_kassa') {
          successMsgHtml = `${icon('restaurant', 'icon-xs icon-success')} Buyurtma qabul qilindi (${fmtNum(res.total)} so'm).<br>` +
            `Iltimos, kassaga borib to'lovni amalga oshiring - to'lov qabul qilingach, taomingiz tayyorlanishni boshlaydi.`;
        } else {
          successMsgHtml = `${icon('card', 'icon-xs icon-success')} Buyurtma qabul qilindi (${fmtNum(res.total)} so'm) — <b>tasdiqlash kutilmoqda</b>.`;
          needsPaymentProofModal = true;
        }
      } else {
        successMsgHtml = `${icon('check-circle', 'icon-xs icon-success')} Buyurtma qabul qilindi (${fmtNum(res.total)} so'm)${res.pointsEarned ? ` · +${res.pointsEarned} bonus ball` : ''}`;
      }

      customerState.tab = 'tarix';
      renderCustomerHistoryTab();
      const topMsg = document.createElement('div');
      topMsg.className = 'xabar ok';
      topMsg.innerHTML = successMsgHtml;
      const panelEl = document.querySelector('.panel');
      const listWrap = document.getElementById('customerHistoryList');
      if (panelEl && listWrap) panelEl.insertBefore(topMsg, listWrap);
      else if (panelEl) panelEl.prepend(topMsg);
      setTimeout(() => { if (topMsg.parentNode) topMsg.remove(); }, 6000);

      if (needsPaymentProofModal) showPaymentProofModal();
    } else {
      if (sendBtn) sendBtn.disabled = false;
      setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
    }
  }

  function showPaymentProofModal() {
    const overlay = openOverlay(`
      <div class="modal payment-proof-modal">
        <h3>${icon('warning', 'icon-sm modal-warn-icon')} Chek rasmini yuboring</h3>
        <p>Buyurtma hali <b>tasdiqlanmagan</b>.<br>To'lov chekining rasmini botning shaxsiy chatiga yuboring.</p>
        <div class="btn-row">
          <button type="button" class="btn xavfli" id="paymentProofOkBtn" style="width:100%;">Tushundim</button>
        </div>
      </div>
    `);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('#paymentProofOkBtn').addEventListener('click', () => overlay.remove());
  }

  async function renderPersonRegistrationScreen(onDone) {
    const canRequestContact = tg && typeof tg.requestContact === 'function';
    ekran(`
      <div class="panel">
        <div class="salom">Tanishuv</div>
        <div class="bosh">Davom etishdan oldin ismingiz, familiyangiz va telefon raqamingizni kiriting.</div>
        <div class="kartochka">
          <label class="field-label">Ism</label>
          <input type="text" id="regFirstName" placeholder="Ism" autocomplete="given-name">
          <label class="field-label" style="margin-top:10px;">Familiya</label>
          <input type="text" id="regLastName" placeholder="Familiya" autocomplete="family-name">
          <label class="field-label" style="margin-top:10px;">Telefon raqam</label>
          <input type="tel" id="regPhone" placeholder="+998901234567" autocomplete="tel">
          ${canRequestContact ? `<button type="button" class="btn" id="regContactBtn" style="margin-top:8px;">${icon('user', 'icon-xs')}<span>Raqamni Telegram orqali yuborish</span></button>` : ''}
          <button class="btn" id="regSubmitBtn" style="margin-top:14px;">${icon('check-circle', 'icon-xs')}<span>Davom etish</span></button>
          <div class="xabar" id="regMsg"></div>
        </div>
      </div>
    `);

    const contactBtn = document.getElementById('regContactBtn');
    if (contactBtn) {
      contactBtn.addEventListener('click', () => {
        try {
          tg.requestContact((granted, contactData) => {
            if (!granted) return;
            const c = (contactData && (contactData.responseUnsafe || contactData)) || {};
            const contact = c.contact || c;
            if (contact && contact.phone_number) {
              document.getElementById('regPhone').value = contact.phone_number;
            }
            if (contact && contact.first_name && !document.getElementById('regFirstName').value) {
              document.getElementById('regFirstName').value = contact.first_name;
            }
            if (contact && contact.last_name && !document.getElementById('regLastName').value) {
              document.getElementById('regLastName').value = contact.last_name;
            }
          });
        } catch (e) {  }
      });
    }

    const doSubmit = async () => {
      const msgEl = document.getElementById('regMsg');
      const btn = document.getElementById('regSubmitBtn');
      const firstName = document.getElementById('regFirstName').value.trim();
      const lastName = document.getElementById('regLastName').value.trim();
      const phone = document.getElementById('regPhone').value.trim();
      if (!firstName || !lastName || !phone) {
        setMsg(msgEl, 'Barcha maydonlarni to\'ldiring.', 'err');
        return;
      }
      if (!isUzPhone(phone)) {
        setMsg(msgEl, 'Telefon raqamini O\'zbekiston formatida kiriting (masalan: +998901234567).', 'err');
        return;
      }
      btn.disabled = true;
      setMsg(msgEl, 'Yuborilmoqda...');
      const res = await apiPost('/api/profile-register', { firstName, lastName, phone });
      if (res.networkError) {
        setMsg(msgEl, res.reason, 'err');
        btn.disabled = false;
        return;
      }
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
        btn.disabled = false;
        return;
      }
      onDone();
    };
    document.getElementById('regSubmitBtn').addEventListener('click', doSubmit);
  }

  function customerWelcomeLoadingHtml(brand) {
    const name = (brand && brand.name) || 'Oshxona';
    const logoUrl = brand && brand.logoUrl;
    return `
      <div class="customer-welcome-loading"${logoUrl ? ` style="background-image:url('${escapeHtml(logoUrl)}')"` : ''}>
        <div class="customer-welcome-overlay">
          ${logoUrl
            ? `<img class="customer-welcome-logo" src="${escapeHtml(logoUrl)}" alt="">`
            : `<div class="customer-welcome-logo customer-welcome-logo-fallback">${icon('restaurant', 'icon-lg')}</div>`}
          <div class="customer-welcome-title">Xush kelibsiz!</div>
          <div class="customer-welcome-sub">${escapeHtml(name)}</div>
          <div class="customer-welcome-loading-text">Yuklanmoqda...</div>
        </div>
      </div>
    `;
  }

  // ---- Kursor ortidan qoladigan "olov" effekti + hotdog-kursor (faqat mijoz ilovasida) ----
  let __cursorFxStarted = false;
  function initCursorFireEffect() {
    if (__cursorFxStarted) return;
    __cursorFxStarted = true;

    // Kursorning o'zini hotdogga aylantiramiz. MUAMMO EDI: tugma/havola kabi
    // elementlarning o'zida "cursor: pointer" bor edi, shu sababli sichqoncha
    // ular ustiga kelganda hotdog emas, oddiy o'q ko'rinardi (CSS specificity
    // — ichki elementning o'z qoidasi body'nikidan ustun turadi). YECHIM: endi
    // butun body uchun klass-asosli qoida (!important + universal selektor)
    // yozamiz, shunda HAR QANDAY ichki elementning o'z cursor qoidasidan
    // ustun turadi — bosiladigan narsa ustida esa hotdog emas, KETCHUP
    // shishasi ko'rinadi (interaktivlikni bildiradi, o'zi ham jonli detal).
    // TUZATISH: ikkalasi ham 32x32'da juda mayda va notanish shakl bo'lib
    // ko'rinar edi (bitta rangli to'rtburchak + chiziq). Endi 40x40'ga
    // kattalashtirilgan va har biri bir nechta qatlamdan (soya/asosiy/
    // yaltiroq) tuzilgan — shu bilan kursor o'lchamida ham "hotdog" va
    // "ketchup shishasi" ekani darhol tanilishi kerak.
    const hotdogSvg = `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 40 40'>
      <g transform='rotate(-40 20 20)'>
        <rect x='3' y='13' width='34' height='16' rx='8' fill='%23D9A15C'/>
        <rect x='7' y='12' width='26' height='12' rx='6' fill='%238C3A1B'/>
        <rect x='7' y='12' width='26' height='5.5' rx='2.75' fill='%23B5511F'/>
        <path d='M9 16 Q13 11 17 16 T25 16 T31 16' stroke='%23805300' stroke-width='3.4' fill='none' stroke-linecap='round'/>
        <path d='M9 16 Q13 11 17 16 T25 16 T31 16' stroke='%23FFCE3A' stroke-width='2' fill='none' stroke-linecap='round'/>
      </g>
    </svg>`.replace(/\s+/g, ' ').trim();

    const ketchupSvg = `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 40 40'>
      <g transform='rotate(-40 20 20)'>
        <path d='M8 14 L30 10.5 Q35.5 20 30 29.5 L8 26 Q5 20 8 14 Z' fill='%23A81E0C'/>
        <path d='M10 15.6 L28.4 12.6 Q32.4 20 28.4 27.4 L10 24.4 Q7.8 20 10 15.6 Z' fill='%23E5391A'/>
        <ellipse cx='20.5' cy='20' rx='8.6' ry='5' fill='white' opacity='0.92'/>
        <rect x='0' y='16' width='8' height='8' rx='3' fill='%231c1c1c'/>
        <circle cx='1.2' cy='20' r='2.2' fill='%23A81E0C'/>
        <path d='M13 15.4 L15.4 14.9 L16 17 L13.5 17.5 Z' fill='white' opacity='0.5'/>
      </g>
    </svg>`.replace(/\s+/g, ' ').trim();

    const cursorStyleTag = document.createElement('style');
    cursorStyleTag.textContent = `
      body.ko-cursor-hotdog, body.ko-cursor-hotdog * {
        cursor: url("data:image/svg+xml,${hotdogSvg}") 8 8, auto !important;
      }
      body.ko-cursor-ketchup, body.ko-cursor-ketchup * {
        cursor: url("data:image/svg+xml,${ketchupSvg}") 5 20, pointer !important;
      }
    `;
    document.head.appendChild(cursorStyleTag);
    document.body.classList.add('ko-cursor-hotdog');

    function isInteractiveTarget(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.closest('button, a, input, select, textarea, label, [role="button"], .btn, [onclick]')) return true;
      try { return window.getComputedStyle(el).cursor === 'pointer'; } catch (e) { return false; }
    }

    document.addEventListener('pointerover', (e) => {
      if (isInteractiveTarget(e.target)) {
        document.body.classList.add('ko-cursor-ketchup');
        document.body.classList.remove('ko-cursor-hotdog');
      }
    }, { passive: true });
    document.addEventListener('pointerout', (e) => {
      if (!isInteractiveTarget(e.relatedTarget)) {
        document.body.classList.add('ko-cursor-hotdog');
        document.body.classList.remove('ko-cursor-ketchup');
      }
    }, { passive: true });

    const canvas = document.createElement('canvas');
    canvas.id = 'cursorFireCanvas';
    canvas.style.position = 'fixed';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '9999';
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = window.innerWidth + 'px';
      canvas.style.height = window.innerHeight + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    let particles = [];
    let lastSpawn = 0;

    function spawn(x, y) {
      const now = Date.now();
      if (now - lastSpawn < 14) return;
      lastSpawn = now;
      // TUZATISH: oldin zarrachalar juda YORQIN edi (deyarli oq yadro, ~0.85-1.0
      // shaffoflik) va "lighter" rejimda ustma-ust tushib fon matnini butunlay
      // yopib qo'yardi. Endi boshlang'ich shaffoflik pasaytirildi (matn orqada
      // ham o'qilishi uchun), izning O'ZI esa uzunroq bo'lishi uchun so'nish
      // (pastda p.alpha -= ...) sekinlashtirildi — zarracha kamroq yorqin,
      // lekin uzoqroq umr ko'radi (demak iz uzunroq ko'rinadi).
      for (let i = 0; i < 4; i++) {
        particles.push({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 8,
          r: 7 + Math.random() * 9,
          alpha: 0.5 + Math.random() * 0.16,
          vx: (Math.random() - 0.5) * 0.6,
          vy: -0.8 - Math.random() * 1.0,
          grow: 0.07 + Math.random() * 0.09,
          seed: Math.random() * Math.PI * 2
        });
      }
      if (particles.length > 340) particles.splice(0, particles.length - 340);
    }

    window.addEventListener('pointermove', (e) => spawn(e.clientX, e.clientY), { passive: true });
    window.addEventListener('touchmove', (e) => {
      const t = e.touches && e.touches[0];
      if (t) spawn(t.clientX, t.clientY);
    }, { passive: true });

    function tick() {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      // "lighter" — bir-birining ustiga tushgan zarrachalar bir-birini
      // yorqinlashtiradi (haqiqiy olov/porlash yig'indisi kabi), shunchaki
      // xira dumaloqlar emas.
      ctx.globalCompositeOperation = 'lighter';
      const now2 = Date.now();
      particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.r += p.grow;
        p.alpha -= 0.011;
        if (p.alpha > 0) {
          const wobble = 1 + Math.sin(now2 / 90 + p.seed) * 0.18;
          const r = p.r * wobble;
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          // Markazda deyarli oq-issiq yadro, keyin yorqin sariq, to'q
          // to'qsariq, chetda qizil — chetlarga borgan sari tezroq so'nadi.
          // TUZATISH: har bir bosqichning shaffofligi pasaytirildi (0.28/0.6
          // nuqtalaridagi ko'paytiruvchilar kichraytirildi) — orqadagi matn
          // butunlay yopilib qolmasligi uchun, "lighter" rejimda zarrachalar
          // ustma-ust tushganda ham fon o'qilishi imkonini beradi.
          grad.addColorStop(0, `rgba(255, 253, 230, ${p.alpha * 0.8})`);
          grad.addColorStop(0.28, `rgba(255, 210, 90, ${p.alpha * 0.6})`);
          grad.addColorStop(0.6, `rgba(255, 120, 30, ${p.alpha * 0.4})`);
          grad.addColorStop(1, 'rgba(210, 30, 10, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      ctx.globalCompositeOperation = 'source-over';
      particles = particles.filter(p => p.alpha > 0);
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  async function renderCustomerApp(ownerId) {
    initCursorFireEffect();
    clearAppHeader();
    ekran(customerWelcomeLoadingHtml(null));

    let stillLoading = true;
    apiPost('/api/restaurant-brand', { ownerId }).then(r => {
      if (stillLoading && r && r.ok) ekran(customerWelcomeLoadingHtml(r));
    }).catch(() => {});
    const verifyRes = await apiPost('/api/customer-verify', { ownerId });
    stillLoading = false;
    if (verifyRes.networkError) {
      renderNetworkErrorScreen(verifyRes.reason, () => renderCustomerApp(ownerId));
      return;
    }
    if (!verifyRes.ok) {
      ekran(`<div class="xato">Kirish rad etildi.<br>${escapeHtml(verifyRes.reason || 'Bu menyu hozircha mavjud emas.')}</div>`);
      return;
    }
    applyBrandColor(verifyRes.restaurant.brandColor);
    setAppHeader(verifyRes.restaurant.logoUrl, verifyRes.restaurant.name);
    customerState.ownerId = ownerId;
    customerState.restaurant = verifyRes.restaurant;
    customerState.branches = verifyRes.restaurant.branches || [];
    customerState.favorites = verifyRes.customer.favorites || [];
    customerState.addresses = verifyRes.customer.addresses || [];
    customerState.bonusPoints = verifyRes.customer.bonusPoints || 0;
    customerState.bonusEnabled = !!verifyRes.bonusEnabled;
    customerState.cardOnlyRestricted = !!verifyRes.customer.cardOnlyRestricted;
    customerState.personRegistered = !!verifyRes.personRegistered;

    // 3-bosqich (yangilangan): mijozdan filialni ilova ochilishi bilanoq
    // so'ramaymiz — avval markaziy (yoki oldin shu qurilmada tanlangan)
    // filial menyusi ko'rsatiladi, mijoz erkin ko'rib-tanlaydi. Filialni
    // tasdiqlash/almashtirish so'rovi endi buyurtma rasmiylashtirish
    // (checkout) oynasida, "Buyurtma berish" tugmasidan oldin ko'rsatiladi.
    if (customerState.branches.length > 0) {
      const stored = getStoredCustomerBranch();
      const storedValid = stored === '__central__' || customerState.branches.some(b => String(b.id) === String(stored));
      customerState.branchId = storedValid ? (stored === '__central__' ? null : stored) : null;
    } else {
      customerState.branchId = null;
    }

    await continueCustomerAppLoad(ownerId);
  }

  async function continueCustomerAppLoad(ownerId) {
    const kitchenStatus = await apiPost('/api/kitchen-status', { ownerId });
    if (kitchenStatus.ok && !kitchenStatus.open) {
      renderKitchenClosedScreen(ownerId, kitchenStatus);
      return;
    }

    const menuRes = await apiPost('/api/customer-menu-list', { ownerId, branchId: customerState.branchId });
    if (menuRes.ok && menuRes.preparing) {
      renderKitchenPreparingScreen(ownerId);
      return;
    }
    customerState.menu = menuRes.ok ? menuRes.menu : [];
    customerState.categories = menuRes.ok ? (menuRes.categories || []) : [];
    customerState.promotions = menuRes.ok ? menuRes.promotions : [];
    customerState.banners = menuRes.ok ? (menuRes.banners || []) : [];
    customerState.aiRecommendations = menuRes.ok ? (menuRes.recommendations || null) : null;

    renderCustomerMenuTab();

    refreshCustomerNotifBadge();
  }

  // 3-bosqich: filial tanlash ekrani. Markaziy (asosiy) filial ham ro'yxatda
  // birinchi variant sifatida ko'rsatiladi.
  function customerBranchPickerHtml(branches, centralLabel) {
    const centralItem = `
      <div class="owner-item" data-pick-branch-id="" style="cursor:pointer;">
        <div>
          <div class="owner-id">${escapeHtml(centralLabel)}</div>
        </div>
        <div style="font-size:20px;">›</div>
      </div>
    `;
    const branchItems = (branches || []).map(b => `
      <div class="owner-item" data-pick-branch-id="${escapeHtml(b.id)}" style="cursor:pointer;">
        <div>
          <div class="owner-id">${escapeHtml(b.name)}</div>
          ${b.address ? `<div class="owner-username">${escapeHtml(b.address)}</div>` : ''}
        </div>
        <div style="font-size:20px;">›</div>
      </div>
    `).join('');
    return centralItem + branchItems;
  }

  function renderCustomerBranchPicker(ownerId) {
    clearAppHeader();
    const r = customerState.restaurant || {};
    setAppHeader(r.logoUrl, r.name);
    const centralLabel = r.centralBranchName || `${r.name || 'Oshxona'} (asosiy)`;
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Filialni tanlang</div>
        <div class="bosh">Buyurtma berish uchun qaysi filialdan xarid qilishni tanlang.</div>
        <div class="owner-list" style="margin-top:14px;">${customerBranchPickerHtml(customerState.branches, centralLabel)}</div>
      </div>
    `);
    document.querySelectorAll('[data-pick-branch-id]').forEach(el => {
      el.addEventListener('click', () => selectCustomerBranch(ownerId, el.getAttribute('data-pick-branch-id') || null));
    });
  }

  function selectCustomerBranch(ownerId, branchId) {
    customerState.branchId = branchId || null;
    setStoredCustomerBranch(customerState.branchId);
    continueCustomerAppLoad(ownerId);
  }

  let kitchenCountdownTimer = null;

  function customerClosedScreenHtml(status) {
    const already = !!status.alreadyReminded;
    return `
      <div class="panel" style="padding-top:6px;">
        <svg width="100%" viewBox="0 0 380 380" style="display:block; border-radius:12px; overflow:hidden;">
          <rect x="0" y="0" width="380" height="120" fill="#0E1A33"/>
          <circle cx="315" cy="30" r="15" fill="#F4E9C9"/>
          <circle cx="55" cy="24" r="1.4" fill="#F4E9C9"/>
          <circle cx="105" cy="46" r="1.1" fill="#F4E9C9"/>
          <circle cx="260" cy="12" r="1.2" fill="#F4E9C9"/>
          <rect x="0" y="120" width="380" height="260" fill="#182233"/>
          <rect x="65" y="118" width="6" height="236" fill="#4A3A2A"/>
          <rect x="309" y="118" width="6" height="236" fill="#4A3A2A"/>
          <rect x="66" y="64" width="248" height="32" rx="3" fill="#2B2B28"/>
          <rect x="66" y="64" width="248" height="32" rx="3" fill="none" stroke="var(--brand-primary)" stroke-width="2"/>
          <text x="190" y="85" text-anchor="middle" font-size="17" font-weight="700" fill="#F0E9DC">TOSHKENT HOT-DOG</text>
          <rect x="60" y="96" width="20" height="26" fill="var(--brand-primary)"/>
          <rect x="80" y="96" width="20" height="26" fill="#F0E9DC"/>
          <rect x="100" y="96" width="20" height="26" fill="var(--brand-primary)"/>
          <rect x="120" y="96" width="20" height="26" fill="#F0E9DC"/>
          <rect x="140" y="96" width="20" height="26" fill="var(--brand-primary)"/>
          <rect x="160" y="96" width="20" height="26" fill="#F0E9DC"/>
          <rect x="180" y="96" width="20" height="26" fill="var(--brand-primary)"/>
          <rect x="200" y="96" width="20" height="26" fill="#F0E9DC"/>
          <rect x="220" y="96" width="20" height="26" fill="var(--brand-primary)"/>
          <rect x="240" y="96" width="20" height="26" fill="#F0E9DC"/>
          <rect x="260" y="96" width="20" height="26" fill="var(--brand-primary)"/>
          <rect x="280" y="96" width="20" height="26" fill="#F0E9DC"/>
          <rect x="300" y="96" width="20" height="26" fill="var(--brand-primary)"/>
          <circle cx="70" cy="122" r="9" fill="var(--brand-primary)"/>
          <circle cx="90" cy="122" r="9" fill="#F0E9DC"/>
          <circle cx="110" cy="122" r="9" fill="var(--brand-primary)"/>
          <circle cx="130" cy="122" r="9" fill="#F0E9DC"/>
          <circle cx="150" cy="122" r="9" fill="var(--brand-primary)"/>
          <circle cx="170" cy="122" r="9" fill="#F0E9DC"/>
          <circle cx="190" cy="122" r="9" fill="var(--brand-primary)"/>
          <circle cx="210" cy="122" r="9" fill="#F0E9DC"/>
          <circle cx="230" cy="122" r="9" fill="var(--brand-primary)"/>
          <circle cx="250" cy="122" r="9" fill="#F0E9DC"/>
          <circle cx="270" cy="122" r="9" fill="var(--brand-primary)"/>
          <circle cx="290" cy="122" r="9" fill="#F0E9DC"/>
          <circle cx="310" cy="122" r="9" fill="var(--brand-primary)"/>
          <rect x="60" y="132" width="260" height="220" fill="#2B2B28"/>
          <rect x="80" y="146" width="220" height="88" fill="#8A8F98"/>
          <line x1="80" y1="154" x2="300" y2="154" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="162" x2="300" y2="162" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="170" x2="300" y2="170" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="178" x2="300" y2="178" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="186" x2="300" y2="186" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="194" x2="300" y2="194" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="202" x2="300" y2="202" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="210" x2="300" y2="210" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="218" x2="300" y2="218" stroke="#6B7078" stroke-width="1.5"/>
          <line x1="80" y1="226" x2="300" y2="226" stroke="#6B7078" stroke-width="1.5"/>
          <circle cx="190" cy="190" r="9" fill="#5A5F66"/>
          <rect x="187" y="196" width="6" height="10" fill="#5A5F66"/>
          <line x1="178" y1="146" x2="182" y2="180" stroke="#4A3A2A" stroke-width="1"/>
          <line x1="202" y1="146" x2="198" y2="180" stroke="#4A3A2A" stroke-width="1"/>
          <g transform="rotate(-4 190 194)">
            <rect x="160" y="180" width="60" height="26" rx="2" fill="#F0E9DC"/>
            <text x="190" y="197" text-anchor="middle" font-size="14" font-weight="700" fill="#792A1F">yopiq</text>
          </g>
          <ellipse cx="290" cy="304" rx="14" ry="5" fill="#D9A463"/>
          <rect x="278" y="295" width="24" height="7" rx="3" fill="#6B4226"/>
          <path d="M278 293 L284 289 L290 293 L296 289 L302 293 L302 296 L278 296 Z" fill="#F2C94C"/>
          <path d="M278 289 Q283 284 290 289 Q297 284 302 289" fill="none" stroke="#6FA83B" stroke-width="3" stroke-linecap="round"/>
          <ellipse cx="290" cy="286" rx="14" ry="8" fill="#E4B673"/>
          <circle cx="284" cy="283" r="1.1" fill="#F7EFDD"/>
          <circle cx="290" cy="281" r="1.1" fill="#F7EFDD"/>
          <circle cx="296" cy="283" r="1.1" fill="#F7EFDD"/>
          <rect x="86" y="240" width="188" height="8" fill="#4A3A2A"/>
          <rect x="90" y="248" width="180" height="100" rx="3" fill="#24322B"/>
          <rect x="90" y="248" width="180" height="100" rx="3" fill="none" stroke="#4A3A2A" stroke-width="3"/>
          <text x="180" y="266" text-anchor="middle" font-size="13" font-weight="600" fill="#E9E2D0">
            <tspan x="180" dy="0">Kunduzi sizga yaxshiroq va</tspan>
            <tspan x="180" dy="16">mazaliroq tayyorlash uchun</tspan>
            <tspan x="180" dy="16">hozir dam olyabmiz</tspan>
          </text>
          <text id="kitchenTimerSvgText" x="180" y="335" text-anchor="middle" font-size="26" font-weight="700" fill="#F0E9DC" font-family="monospace">00:00:00</text>
          <rect x="50" y="354" width="280" height="14" fill="#4A3A2A"/>
        </svg>
        <div style="text-align:center; margin-top:14px;">
          <div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;">Ish vaqti: ${pad2(status.openHour)}:${pad2(status.openMinute || 0)} — ${pad2(status.closeHour)}:${pad2(status.closeMinute || 0)}</div>
          <div style="height:4px; background:var(--surface-1); border-radius:4px; overflow:hidden; max-width:260px; margin:0 auto 16px;">
            <div id="kitchenProgressFill" style="height:100%; width:0%; background:var(--brand-primary); border-radius:4px;"></div>
          </div>
          <button class="btn" id="kitchenRemindBtn" ${already ? 'disabled' : ''}>
            <span>${already ? "🔔 Eslatma yoqilgan" : "🔔 Ochilganda eslatib qo'y"}</span>
          </button>
        </div>
      </div>
    `;
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  // Oshxona ish vaqtida, lekin kassa hali ochilmagan (ochilish auditi ketmoqda)
  function renderKitchenPreparingScreen(ownerId) {
    clearAppHeader();
    ekran(`
      <div class="panel" id="kitchenPreparing" style="text-align:center; padding-top:60px;">
        <div style="font-size:48px;">👨‍🍳</div>
        <div class="salom" style="font-size:20px; margin-top:12px;">Ochilishga tayyorlanyapmiz</div>
        <div class="bosh">Bir necha daqiqadan keyin zakaz qabul qilamiz. Bu sahifa o'zi yangilanadi.</div>
        <button class="btn" id="preparingRefreshBtn" style="margin-top:18px;">Yangilash</button>
      </div>`);
    const screen = document.getElementById('kitchenPreparing');
    let again = false;
    const retry = () => {
      if (again || !screen.isConnected) return;
      again = true;
      continueCustomerAppLoad(ownerId);
    };
    document.getElementById('preparingRefreshBtn').onclick = retry;
    setTimeout(retry, 30000);
  }

  function renderKitchenClosedScreen(ownerId, status) {
    clearAppHeader();
    if (kitchenCountdownTimer) { clearInterval(kitchenCountdownTimer); kitchenCountdownTimer = null; }
    ekran(customerClosedScreenHtml(status));

    const opensAt = new Date(status.opensAt).getTime();
    const openMinTotal = status.openHour * 60 + (status.openMinute || 0);
    const closeMinTotal = status.closeHour * 60 + (status.closeMinute || 0);
    const closedMinutes = (((openMinTotal - closeMinTotal) % 1440) + 1440) % 1440 || 1440;
    const totalWindowMs = closedMinutes * 60 * 1000;
    const timerEl = document.getElementById('kitchenTimerSvgText');
    const progressEl = document.getElementById('kitchenProgressFill');

    function tick() {
      const now = Date.now();
      const diff = opensAt - now;
      if (diff <= 0) {
        clearInterval(kitchenCountdownTimer);
        kitchenCountdownTimer = null;
        renderCustomerApp(ownerId);
        return;
      }
      const totalSec = Math.floor(diff / 1000);
      const hh = Math.floor(totalSec / 3600);
      const mm = Math.floor((totalSec % 3600) / 60);
      const ss = totalSec % 60;
      if (timerEl) timerEl.textContent = pad2(hh) + ':' + pad2(mm) + ':' + pad2(ss);
      if (progressEl && totalWindowMs > 0) {
        const elapsed = totalWindowMs - diff;
        const pct = Math.max(0, Math.min(100, (elapsed / totalWindowMs) * 100));
        progressEl.style.width = pct.toFixed(0) + '%';
      }
    }
    tick();
    kitchenCountdownTimer = setInterval(tick, 1000);

    const btn = document.getElementById('kitchenRemindBtn');
    if (btn) {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const r = await apiPost('/api/kitchen-remind', { ownerId });
        if (r.ok) {
          btn.innerHTML = '<span>🔔 Eslatma yoqilgan</span>';
        } else {
          btn.disabled = false;
          alert(r.reason || 'Xatolik yuz berdi.');
        }
      });
    }
  }

  function customerRestaurantPickerHtml(restaurants) {
    return restaurants.map(r => `
      <div class="owner-item" data-pick-restaurant-id="${escapeHtml(r.id)}" style="cursor:pointer;">
        <div>
          <div class="owner-id">${r.avgRating !== null && r.avgRating !== undefined ? `⭐ ${r.avgRating} · ` : ''}${escapeHtml(r.name)}</div>
          ${r.address ? `<div class="owner-username">${escapeHtml(r.address)}</div>` : ''}
        </div>
        <div style="font-size:20px;">›</div>
      </div>
    `).join('');
  }

  // "Siz ham oshxona egasimisiz? Hamkor bo'ling" — ilgari bu HAR BIR yangi
  // mijozga botning /start xabarida alohida tugma sifatida chiqardi va
  // "oshxona egasimisiz?" deb so'ralayotgandek tuyular edi. Endi mijozlar
  // to'g'ridan-to'g'ri menyuga o'tadi (yoki ro'yxatdan tanlaydi), hamkorlik
  // taklifi esa shu — kamroq ko'zga tashlanadigan — havola orqali, faqat
  // "aniq bir oshxonaga bog'lanmagan" umumiy kirish ekranida beriladi.
  function becomePartnerLinkHtml() {
    return `
      <button type="button" id="becomePartnerBtn" style="margin-top:18px; width:100%; text-align:center; background:none; border:none; color:var(--text-secondary); font-size:var(--fs-sm); text-decoration:underline; cursor:pointer; padding:8px;">
        🏪 Siz ham oshxona egasimisiz? Hamkor bo'ling
      </button>
    `;
  }
  function wireBecomePartnerLink() {
    const btn = document.getElementById('becomePartnerBtn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const res = await apiPost('/api/partner-register-link');
      btn.disabled = false;
      if (!res.ok) { alert(res.reason || 'Xatolik yuz berdi.'); return; }
      if (tg && typeof tg.openTelegramLink === 'function') {
        tg.openTelegramLink(`https://t.me/${res.botUsername}?start=owner_register`);
      } else {
        window.open(`https://t.me/${res.botUsername}?start=owner_register`, '_blank');
      }
    });
  }

  async function renderCustomerEntry() {
    clearAppHeader();
    resetBrandColor();
    ekran(customerWelcomeLoadingHtml(readCachedBrand()));
    const res = await apiPost('/api/customer-restaurants-list');
    if (res.networkError) {
      renderNetworkErrorScreen(res.reason, renderCustomerEntry);
      return;
    }
    const restaurants = res.ok ? res.restaurants : [];

    if (!restaurants.length) {
      ekran(`
        <div class="panel">
          <div class="xato">Hozircha faol oshxona topilmadi.<br>Iltimos, keyinroq urinib ko'ring.</div>
          ${becomePartnerLinkHtml()}
        </div>
      `);
      wireBecomePartnerLink();
      return;
    }
    if (restaurants.length === 1) {
      renderCustomerApp(restaurants[0].id);
      return;
    }
    ekran(`
      <div class="panel">
        <div class="salom" style="font-size:20px;">Oshxonani tanlang</div>
        <div class="owner-list" style="margin-top:14px;">${customerRestaurantPickerHtml(restaurants)}</div>
        ${becomePartnerLinkHtml()}
      </div>
    `);
    document.querySelectorAll('[data-pick-restaurant-id]').forEach(el => {
      el.addEventListener('click', () => renderCustomerApp(el.getAttribute('data-pick-restaurant-id')));
    });
    wireBecomePartnerLink();
  }

  const urlParams = new URLSearchParams(location.search);
  const customerOwnerId = urlParams.get('customer');

  if (!tg && !customerOwnerId) {

    if (initData) {
      bootstrapApp();
    } else {
      renderOwnerLoginScreen();
    }
  } else if (!tg) {
    ekran('<div class="xato">Kirish rad etildi.<br>Bu havola faqat Telegram orqali ishlaydi.</div>');
  } else {
    tg.ready();
    tg.expand();
    if (typeof tg.disableVerticalSwipes === 'function') tg.disableVerticalSwipes();

    if (customerOwnerId) {
      renderCustomerApp(customerOwnerId);
    } else {
      bootstrapApp();
    }
  }

  // Kirish oynasi foni: fast-food emojilari bir tekis to'r bo'ylab, har biri biroz buriltirilgan.
  // Joylashuv har safar bir xil (tasodifiy emas), shuning uchun sahifa "sakramaydi".
  function loginEmojiBackgroundHtml() {
    const emojis = ['🌭', '🍔', '🍟', '🍕', '🥤', '🌮', '🍗', '🥪', '🧃', '🍩'];
    const cols = 6, rows = 11;
    let html = '';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const x = (c + (r % 2 ? 0.5 : 0)) * (100 / cols) + 2;
        const y = r * (100 / rows) + 2;
        const rot = ((i * 37) % 50) - 25;
        const size = 26 + ((i * 13) % 3) * 6;
        html += `<span style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%;font-size:${size}px;transform:rotate(${rot}deg)">${emojis[(i * 7 + r) % emojis.length]}</span>`;
      }
    }
    return `<div class="login-emoji-bg" aria-hidden="true">${html}</div>`;
  }

  function renderOwnerLoginScreen(errorText) {
    clearAppHeader();
    resetBrandColor();
    ekran(`
      <div class="login-screen">
        ${loginEmojiBackgroundHtml()}
        <div class="login-card">
          <div class="login-logo" aria-hidden="true">🌭</div>
          <h1 class="login-title">Xush kelibsiz!</h1>
          <p class="login-sub">Login va parolingizni kiriting</p>
          <p class="login-hint login-staff-hint">👨‍🍳 Xodimlar: login o'rniga <b>Telegram ID</b> raqamingizni yozing (botga <b>/myid</b> deb yozsangiz ko'rsatadi)</p>
          <div id="loginFormBox">
            <label class="field-label" for="ownerLoginInput">Login</label>
            <input type="text" id="ownerLoginInput" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Login">
            <label class="field-label" for="ownerPasswordInput">Parol</label>
            <input type="password" id="ownerPasswordInput" autocomplete="current-password" placeholder="Parol">
            <button class="btn login-submit" id="ownerLoginBtn">${icon('user', 'icon-xs')}<span>Kirish</span></button>
            <div class="xabar ${errorText ? 'err' : ''}" id="ownerLoginMsg">${errorText ? escapeHtml(errorText) : ''}</div>
            <button type="button" class="login-link" id="forgotPwBtn">Parolni unutdim</button>
          </div>
          <div id="forgotFormBox" class="hidden">
            <p class="login-hint">Telegram ID raqamingizni kiriting. Bot sizga yangi login va parolni yuboradi.<br>
              ID ni bilmasangiz, botimizga <b>/myid</b> deb yozing.</p>
            <label class="field-label" for="forgotTgIdInput">Telegram ID</label>
            <input type="tel" id="forgotTgIdInput" inputmode="numeric" placeholder="Masalan: 123456789">
            <button class="btn login-submit" id="forgotSendBtn">${icon('send', 'icon-xs')}<span>Yuborish</span></button>
            <div class="xabar" id="forgotMsg"></div>
            <button type="button" class="login-link" id="forgotBackBtn">← Kirish oynasiga qaytish</button>
          </div>
        </div>
      </div>
    `);

    const loginBox = document.getElementById('loginFormBox');
    const forgotBox = document.getElementById('forgotFormBox');
    document.getElementById('forgotPwBtn').addEventListener('click', () => {
      loginBox.classList.add('hidden');
      forgotBox.classList.remove('hidden');
      document.getElementById('forgotTgIdInput').focus();
    });
    document.getElementById('forgotBackBtn').addEventListener('click', () => {
      forgotBox.classList.add('hidden');
      loginBox.classList.remove('hidden');
    });
    const sendForgot = async () => {
      const telegramId = document.getElementById('forgotTgIdInput').value.replace(/\D/g, '');
      const msgEl = document.getElementById('forgotMsg');
      const btn = document.getElementById('forgotSendBtn');
      if (!telegramId) { setMsg(msgEl, 'Telegram ID ni kiriting.', 'err'); return; }
      btn.disabled = true;
      setMsg(msgEl, 'Yuborilmoqda...');
      const res = await apiPost('/api/password-reset-request', { telegramId });
      btn.disabled = false;
      if (!res.ok) { setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err'); return; }
      setMsg(msgEl, res.message, 'ok');
    };
    document.getElementById('forgotSendBtn').addEventListener('click', sendForgot);
    document.getElementById('forgotTgIdInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendForgot();
    });

    const doLogin = async () => {
      const login = document.getElementById('ownerLoginInput').value.trim();
      const password = document.getElementById('ownerPasswordInput').value;
      const msgEl = document.getElementById('ownerLoginMsg');
      const btn = document.getElementById('ownerLoginBtn');
      if (!login || !password) {
        setMsg(msgEl, 'Login va parolni kiriting.', 'err');
        return;
      }
      btn.disabled = true;
      setMsg(msgEl, 'Tekshirilmoqda...');
      const res = await apiPost('/api/owner-login', { login, password });
      btn.disabled = false;
      if (res.networkError) {
        setMsg(msgEl, res.reason, 'err');
        return;
      }
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Login yoki parol noto\'g\'ri.', 'err');
        return;
      }
      initData = res.sessionToken;
      usingOwnerSession = true;
      localStorage.setItem(OWNER_SESSION_STORAGE_KEY, res.sessionToken);
      bootstrapApp();
    };

    document.getElementById('ownerLoginBtn').addEventListener('click', doLogin);
    document.getElementById('ownerPasswordInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doLogin();
    });
  }

  function attachOwnerPasswordSecurityHandlers() {
    const toggleChangeBtn = document.getElementById('togglePwChangeBtn');
    const changeForm = document.getElementById('pwChangeForm');
    if (toggleChangeBtn && changeForm) {
      toggleChangeBtn.addEventListener('click', () => changeForm.classList.toggle('hidden'));
    }

    const changeCancelBtn = document.getElementById('pwChangeCancelBtn');
    if (changeCancelBtn) {
      changeCancelBtn.addEventListener('click', () => {
        document.getElementById('pwCurrentInput').value = '';
        document.getElementById('pwNewInput').value = '';
        document.getElementById('pwNewRepeatInput').value = '';
        const msgEl = document.getElementById('pwChangeMsg');
        setMsg(msgEl, '');
        changeForm.classList.add('hidden');
      });
    }

    const changeSaveBtn = document.getElementById('pwChangeSaveBtn');
    if (changeSaveBtn) {
      changeSaveBtn.addEventListener('click', async () => {
        const currentPassword = document.getElementById('pwCurrentInput').value;
        const newPassword = document.getElementById('pwNewInput').value;
        const newPasswordRepeat = document.getElementById('pwNewRepeatInput').value;
        const msgEl = document.getElementById('pwChangeMsg');
        if (!currentPassword || !newPassword) {
          setMsg(msgEl, 'Barcha maydonlarni to\'ldiring.', 'err');
          return;
        }
        if (newPassword.length < 6) {
          setMsg(msgEl, 'Yangi parol kamida 6 belgidan iborat bo\'lishi kerak.', 'err');
          return;
        }
        if (newPassword !== newPasswordRepeat) {
          setMsg(msgEl, 'Yangi parollar mos kelmadi.', 'err');
          return;
        }
        changeSaveBtn.disabled = true;
        setMsg(msgEl, 'Saqlanmoqda...');
        const res = await apiPost('/api/owner-change-password', { currentPassword, newPassword });
        changeSaveBtn.disabled = false;
        if (res.networkError) {
          setMsg(msgEl, res.reason, 'err');
          return;
        }
        if (!res.ok) {
          setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
          return;
        }
        if (usingOwnerSession) {

          localStorage.removeItem(OWNER_SESSION_STORAGE_KEY);
          initData = null;
          renderOwnerLoginScreen('Parol muvaffaqiyatli o\'zgartirildi. Yangi parol bilan qayta kiring.');
          return;
        }
        setMsg(msgEl, 'Parol muvaffaqiyatli o\'zgartirildi.', 'ok');
        document.getElementById('pwCurrentInput').value = '';
        document.getElementById('pwNewInput').value = '';
        document.getElementById('pwNewRepeatInput').value = '';
      });
    }

    const toggleRemoveBtn = document.getElementById('togglePwRemoveBtn');
    const removeForm = document.getElementById('pwRemoveForm');
    if (toggleRemoveBtn && removeForm) {
      toggleRemoveBtn.addEventListener('click', () => removeForm.classList.toggle('hidden'));
    }

    const removeCancelBtn = document.getElementById('pwRemoveCancelBtn');
    if (removeCancelBtn) {
      removeCancelBtn.addEventListener('click', () => {
        document.getElementById('pwRemoveCurrentInput').value = '';
        const msgEl = document.getElementById('pwRemoveMsg');
        setMsg(msgEl, '');
        removeForm.classList.add('hidden');
      });
    }

    const removeConfirmBtn = document.getElementById('pwRemoveConfirmBtn');
    if (removeConfirmBtn) {
      removeConfirmBtn.addEventListener('click', async () => {
        const currentPassword = document.getElementById('pwRemoveCurrentInput').value;
        const msgEl = document.getElementById('pwRemoveMsg');
        if (!currentPassword) {
          setMsg(msgEl, 'Joriy parolni kiriting.', 'err');
          return;
        }
        removeConfirmBtn.disabled = true;
        setMsg(msgEl, 'Bajarilmoqda...');
        const res = await apiPost('/api/owner-remove-password', { currentPassword });
        removeConfirmBtn.disabled = false;
        if (res.networkError) {
          setMsg(msgEl, res.reason, 'err');
          return;
        }
        if (!res.ok) {
          setMsg(msgEl, res.reason || 'Xatolik yuz berdi.', 'err');
          return;
        }

        const gateKey = ownerTelegramGateKey();
        if (gateKey) localStorage.removeItem(gateKey);
        ownerHasTelegramLogin = false;
        location.reload();
      });
    }
  }

  async function ownerLogout() {
    await apiPost('/api/owner-logout');
    localStorage.removeItem(OWNER_SESSION_STORAGE_KEY);
    location.reload();
  }

  const LAST_BRAND_STORAGE_KEY = 'kitchenOsLastBrand';
  function readCachedBrand() {
    try {
      const raw = localStorage.getItem(LAST_BRAND_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeCachedBrand(name, logoUrl) {
    if (!name && !logoUrl) return;
    try { localStorage.setItem(LAST_BRAND_STORAGE_KEY, JSON.stringify({ name, logoUrl })); } catch (e) {  }
  }

  async function bootstrapApp() {

    ekran(customerWelcomeLoadingHtml(readCachedBrand()));
    const data = await apiPost('/api/verify');
    if (data.networkError) {
      renderNetworkErrorScreen(data.reason, bootstrapApp);
      return;
    }
    if (data.ok && data.ownerRestaurantName) {
      writeCachedBrand(data.ownerRestaurantName, data.ownerLogoUrl);
    }
    if (!data.ok) {
      if (usingOwnerSession) {

        localStorage.removeItem(OWNER_SESSION_STORAGE_KEY);
        initData = null;
        renderOwnerLoginScreen(data.reason);
        return;
      }

      renderCustomerEntry();
      return;
    }
    if (!data.personRegistered) {
      renderPersonRegistrationScreen(() => bootstrapApp());
      return;
    }
    if (data.isAdmin) {
      loadOwnersAndRender();
    } else if (data.isOwner || data.role === 'egasi') {
      maybeGateOwnerWithPassword(data);
    } else if (data.role) {

      if (Array.isArray(data.roles) && data.roles.length > 1) {
        const key = staffChosenRoleKey();
        const savedRole = key ? localStorage.getItem(key) : null;
        if (savedRole && data.roles.includes(savedRole)) {
          renderStaffScreen(savedRole, ROLE_LABELS[savedRole] || data.roleLabel, data.ownerRestaurantName, data.ownerLogoUrl, data.ownerBrandColor, data.roles);
        } else {
          renderStaffRolePicker(data);
        }
      } else {
        renderStaffScreen(data.role, data.roleLabel, data.ownerRestaurantName, data.ownerLogoUrl, data.ownerBrandColor, data.roles);
      }
    } else {
      renderCustomerEntry();
    }
  }

  function ownerTelegramGateKey() {
    const tgUserId = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id;
    return tgUserId ? `kitchenOsOwnerPwOk:${tgUserId}` : null;
  }

  function maybeGateOwnerWithPassword(data) {
    ownerHasTelegramLogin = !!data.hasOwnerLogin;
    if (!data.hasOwnerLogin) { loadOwnProfileAndRender(); return; }
    const gateKey = ownerTelegramGateKey();
    if (gateKey && localStorage.getItem(gateKey) === '1') { loadOwnProfileAndRender(); return; }
    renderOwnerTelegramPasswordGate(gateKey);
  }

  function renderOwnerTelegramPasswordGate(gateKey, errorText) {
    clearAppHeader();
    resetBrandColor();
    ekran(`
      <div class="panel">
        <div class="salom">Parolni kiriting</div>
        <div class="bosh">Xavfsizlik uchun administrator o'rnatgan parolni kiriting. Bu faqat shu qurilmada bir marta so'raladi.</div>
        <div class="kartochka">
          <label class="field-label">Parol</label>
          <input type="password" id="ownerGatePasswordInput" autocomplete="current-password" placeholder="Parol">
          <button class="btn" id="ownerGateBtn" style="margin-top:10px;">${icon('user', 'icon-xs')}<span>Tasdiqlash</span></button>
          <div class="xabar ${errorText ? 'err' : ''}" id="ownerGateMsg">${errorText ? escapeHtml(errorText) : ''}</div>
        </div>
      </div>
    `);

    const doConfirm = async () => {
      const password = document.getElementById('ownerGatePasswordInput').value;
      const msgEl = document.getElementById('ownerGateMsg');
      const btn = document.getElementById('ownerGateBtn');
      if (!password) {
        setMsg(msgEl, 'Parolni kiriting.', 'err');
        return;
      }
      btn.disabled = true;
      setMsg(msgEl, 'Tekshirilmoqda...');
      const res = await apiPost('/api/owner-confirm-password', { password });
      btn.disabled = false;
      if (res.networkError) {
        setMsg(msgEl, res.reason, 'err');
        return;
      }
      if (!res.ok) {
        setMsg(msgEl, res.reason || 'Parol noto\'g\'ri.', 'err');
        return;
      }
      if (gateKey) localStorage.setItem(gateKey, '1');
      loadOwnProfileAndRender();
    };

    document.getElementById('ownerGateBtn').addEventListener('click', doConfirm);
    document.getElementById('ownerGatePasswordInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doConfirm();
    });
  }

  function ownerTelegramGateLogout() {
    const gateKey = ownerTelegramGateKey();
    if (gateKey) localStorage.removeItem(gateKey);
    location.reload();
  }
