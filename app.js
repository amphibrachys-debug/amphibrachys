(() => {
  'use strict';

  // ===== Config (match Swift AdventConfig) =====
  const CONFIG = {
    startYear: 2026, // 1 Dec startYear; Jan 1 is next year. (set 2025 for testing)
    startMonth: 12,   // 1-12
    startDay: 1,
    ornamentDays: 30,
    starDayOffset: 30,  // Dec 31
    giftsDayOffset: 31, // Jan 1
    revealHour: 7,
    revealMinute: 0,
    photoIntervalMs: 3800,
  };

  const STORAGE_KEYS = {
    positions: 'loveadvent.positions.v1',
    placed: 'loveadvent.placed.v1',
    muted: 'loveadvent.muted.v1',
  };

  // ===== State =====
  const state = {
    captions: {},
    mediaByDay: {},
    music: { bg: null, ornament: {}, gift: null },
    ornaments: [],
    placed: new Set(),
    selected: null, // {type:'ornament'|'gift', item}
    slideIndex: 0,
    slideTimer: null,
    muted: false,
    audioUnlocked: false,
    bgWanted: true,
    effectPlaying: null, // HTMLAudioElement
    now: new Date(),
    draggingId: null,
  };

  // ===== Elements =====
  const $ = (id) => document.getElementById(id);
  const treeArea = $('treeArea');
  const placedLayer = $('placedLayer');
  const pile = $('pile');
  const giftBtn = $('giftBtn');
  const hint = $('hint');
  const overlay = $('overlay');
  const overlayBackdrop = $('overlayBackdrop');
  const overlayClose = $('overlayClose');
  const overlaySlide = $('overlaySlide');
  const overlayDots = $('overlayDots');
  const overlayCaption = $('overlayCaption');
  const giftOverlay = $('giftOverlay');
  const giftBackdrop = $('giftBackdrop');
  const giftClose = $('giftClose');
  const giftCaption = $('giftCaption');
  const musicBtn = $('musicBtn');
  const snowCanvas = $('snow');

  // ===== Utilities =====
  const pad2 = (n) => String(n).padStart(2, '0');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function makeDate(y, m, d, hh = 0, mm = 0, ss = 0) {
    // local time
    return new Date(y, m - 1, d, hh, mm, ss, 0);
  }

  function revealDate(dayOffset) {
    // start date + dayOffset, at reveal time
    const base = makeDate(CONFIG.startYear, CONFIG.startMonth, CONFIG.startDay, CONFIG.revealHour, CONFIG.revealMinute, 0);
    const d = new Date(base.getTime());
    d.setDate(d.getDate() + dayOffset);
    return d;
  }

  function giftsRevealDate() {
    const d = revealDate(CONFIG.giftsDayOffset);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0); // start of day
  }

  function dayLabel(dayOffset) {
    const d = revealDate(dayOffset);
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  }

  function isUnlocked(reveal) {
    return state.now >= reveal;
  }

  function parseCaptions(text) {
    const out = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('|');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      const value = line.slice(idx + 1); // keep as-is (including leading spaces if any)
      out[key] = value;
    }
    return out;
  }

  function captionFor(dayOrId) {
    return state.captions[String(dayOrId)] ?? '';
  }

  function extOf(name) { return (name.split('.').pop() || '').toLowerCase(); }
  function baseOf(name) { return name.replace(/\.[^.]+$/, ''); }
  function kindOf(name) {
    const e = extOf(name);
    if (['jpg','jpeg','png','heic','heif','gif','webp'].includes(e)) return 'image';
    if (['mp4','mov','m4v','webm'].includes(e)) return 'video';
    if (['mp3','m4a','wav','aac'].includes(e)) return 'audio';
    return 'other';
  }

  function parseMediaName(name) {
    const base = baseOf(name);
    const m = base.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return null;
    return { day: Number(m[1]), order: m[2] ? Number(m[2]) : 0 };
  }

  function buildMediaByDay(manifest) {
    const grouped = {};
    for (const item of manifest) {
      if (item.kind !== 'image' && item.kind !== 'video') continue;
      const meta = parseMediaName(item.file);
      if (!meta) continue;
      if (meta.day < 1 || meta.day > 31) continue;
      (grouped[meta.day] ||= []).push({
        file: item.file,
        day: meta.day,
        order: meta.order,
        kind: item.kind,
        url: `media/${encodeURIComponent(item.file).replace(/%2F/g,'/')}`
      });
    }
    for (const day of Object.keys(grouped)) {
      grouped[day].sort((a,b) => (a.order - b.order) || a.file.localeCompare(b.file, undefined, {numeric:true, sensitivity:'base'}));
    }
    return grouped;
  }

  function discoverMusic(manifest) {
    const byName = new Map();
    for (const it of manifest) {
      if (it.kind === 'audio') byName.set(it.file, it.file);
    }
    const pick = (base) => {
      // prefer mp3 then m4a then wav
      for (const ext of ['mp3','m4a','wav','aac']) {
        const n = `${base}.${ext}`;
        if (byName.has(n)) return `media/${n}`;
      }
      return null;
    };
    state.music.bg = pick('fon');
    state.music.gift = pick('gift');
    for (let d=1; d<=31; d++) {
      const p = pick(`music_${d}`);
      if (p) state.music.ornament[d] = p;
    }
  }

  // ===== Data / persistence =====
  function loadJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || ''); return v ?? fallback; } catch { return fallback; }
  }
  function saveJSON(key, value) { localStorage.setItem(key, JSON.stringify(value)); }

  function defaultOrnaments() {
    // Match OrnamentData positions (normalized 0..1)
    const base = [
      { id: 1,  dayOffset: 0,  x: 0.30, y: 0.85 },
      { id: 2,  dayOffset: 1,  x: 0.50, y: 0.83 },
      { id: 3,  dayOffset: 2,  x: 0.70, y: 0.86 },
      { id: 4,  dayOffset: 3,  x: 0.22, y: 0.79 },
      { id: 5,  dayOffset: 4,  x: 0.40, y: 0.77 },
      { id: 6,  dayOffset: 5,  x: 0.60, y: 0.80 },
      { id: 7,  dayOffset: 6,  x: 0.78, y: 0.78 },
      { id: 8,  dayOffset: 7,  x: 0.20, y: 0.71 },
      { id: 9,  dayOffset: 8,  x: 0.37, y: 0.69 },
      { id: 10, dayOffset: 9,  x: 0.50, y: 0.72 },
      { id: 11, dayOffset: 10, x: 0.64, y: 0.68 },
      { id: 12, dayOffset: 11, x: 0.80, y: 0.71 },
      { id: 13, dayOffset: 12, x: 0.28, y: 0.63 },
      { id: 14, dayOffset: 13, x: 0.43, y: 0.60 },
      { id: 15, dayOffset: 14, x: 0.57, y: 0.63 },
      { id: 16, dayOffset: 15, x: 0.72, y: 0.61 },
      { id: 17, dayOffset: 16, x: 0.34, y: 0.55 },
      { id: 18, dayOffset: 17, x: 0.50, y: 0.53 },
      { id: 19, dayOffset: 18, x: 0.66, y: 0.56 },
      { id: 20, dayOffset: 19, x: 0.31, y: 0.47 },
      { id: 21, dayOffset: 20, x: 0.44, y: 0.44 },
      { id: 22, dayOffset: 21, x: 0.58, y: 0.47 },
      { id: 23, dayOffset: 22, x: 0.70, y: 0.44 },
      { id: 24, dayOffset: 23, x: 0.38, y: 0.39 },
      { id: 25, dayOffset: 24, x: 0.52, y: 0.36 },
      { id: 26, dayOffset: 25, x: 0.63, y: 0.39 },
      { id: 27, dayOffset: 26, x: 0.42, y: 0.31 },
      { id: 28, dayOffset: 27, x: 0.58, y: 0.29 },
      { id: 29, dayOffset: 28, x: 0.46, y: 0.24 },
      { id: 30, dayOffset: 29, x: 0.55, y: 0.22 },
      { id: 100, dayOffset: CONFIG.starDayOffset, x: 0.50, y: 0.045, isStar: true },
    ];
    return base.map(o => ({
      ...o,
      isStar: !!o.isStar,
      revealDate: revealDate(o.dayOffset),
      mediaDay: o.dayOffset + 1,
      caption: o.isStar ? (captionFor(100) || '') : (captionFor(o.dayOffset + 1) || ''),
    }));
  }

  function loadState() {
    const pos = loadJSON(STORAGE_KEYS.positions, {});
    const placedArr = loadJSON(STORAGE_KEYS.placed, null);
    state.placed = new Set(Array.isArray(placedArr) ? placedArr : []);
    for (const o of state.ornaments) {
      const p = pos[String(o.id)];
      if (p && typeof p.x === 'number' && typeof p.y === 'number') {
        o.x = p.x; o.y = p.y;
      }
    }
    state.muted = !!loadJSON(STORAGE_KEYS.muted, false);
  }

  function savePositions() {
    const pos = {};
    for (const o of state.ornaments) pos[String(o.id)] = { x: o.x, y: o.y };
    saveJSON(STORAGE_KEYS.positions, pos);
  }
  function savePlaced() { saveJSON(STORAGE_KEYS.placed, Array.from(state.placed)); }
  function saveMuted() { saveJSON(STORAGE_KEYS.muted, state.muted); }

  // ===== Rendering =====
  function getTreeImageRect() {
    const img = $('treeImg');
    const r = img.getBoundingClientRect();
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh || !r.width || !r.height) return r;
    // object-fit: contain; object-position: bottom center
    const scale = Math.min(r.width / nw, r.height / nh);
    const w = nw * scale;
    const h = nh * scale;
    const left = r.left + (r.width - w) / 2;
    const top = r.top + (r.height - h);
    return { left, top, width: w, height: h, right: left + w, bottom: top + h };
  }

  function getTreeRect() {
    // Use the actual image rect so placement/lights align with the visible tree.
    return getTreeImageRect();
  }

  function layoutTreeDecor() {
    const areaRect = treeArea.getBoundingClientRect();
    const imgRect = getTreeImageRect();
    const left = imgRect.left - areaRect.left;
    const top = imgRect.top - areaRect.top;
    const w = imgRect.width;
    const h = imgRect.height;
    if (!w || !h) return;
    for (const el of [placedLayer, $('treeLights')]) {
      el.style.position = 'absolute';
      el.style.left = left + 'px';
      el.style.top = top + 'px';
      el.style.width = w + 'px';
      el.style.height = h + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    }
  }

  function isPlaced(id) { return state.placed.has(id); }
  function setPlaced(id, val) { if (val) state.placed.add(id); else state.placed.delete(id); savePlaced(); }

  function unlockedOrnaments() { return state.ornaments.filter(o => isUnlocked(o.revealDate)); }
  function unplacedOrnaments() { return unlockedOrnaments().filter(o => !isPlaced(o.id)); }
  function placedOrnaments() { return unlockedOrnaments().filter(o => isPlaced(o.id)); }

  function ornamentTilt(id) {
    // Stable small random-looking tilt per ornament (-10..10 deg).
    const x = Math.sin(id * 127.1) * 43758.5453;
    const frac = x - Math.floor(x);
    return (frac * 20 - 10).toFixed(2);
  }

  function makeOrnamentEl(o, opts = {}) {
    const el = document.createElement(opts.inPile ? 'button' : 'div');
    el.className = `ornament ${o.isStar ? 'star' : ''} ${opts.inPile ? 'in-pile' : 'placed'}`;
    el.dataset.id = String(o.id);
    el.dataset.star = o.isStar ? '1' : '0';
    if (opts.inPile) el.type = 'button';
    if (!o.isStar) el.style.setProperty('--tilt', ornamentTilt(o.id) + 'deg');

    if (o.isStar) {
      const star = document.createElement('div');
      star.className = 'star-shape';
      el.appendChild(star);
    } else {
      const cap = document.createElement('div');
      cap.className = 'cap';
      const ball = document.createElement('div');
      ball.className = 'ball';
      ball.style.background = ornamentGradient(o.id);

      const unlocked = isUnlocked(o.revealDate);
      const items = state.mediaByDay[o.mediaDay] || [];
      const thumb = items[0];
      // Do not reveal photos/videos for unopened items.
      if (thumb && unlocked) {
        if (thumb.kind === 'image') {
          const img = document.createElement('img');
          img.className = 'thumb';
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.src = thumb.url;
          ball.appendChild(img);
        } else {
          // video day: lightweight static preview (no autoplay) to keep Telegram WebView fast
          const vid = document.createElement('video');
          vid.className = 'thumb thumb-video';
          vid.muted = true;
          vid.defaultMuted = true;
          vid.playsInline = true;
          vid.preload = 'metadata';
          vid.src = thumb.url + '#t=0.1';
          ball.appendChild(vid);
          const badge = document.createElement('div');
          badge.style.position = 'absolute';
          badge.style.inset = '0';
          badge.style.display = 'grid';
          badge.style.placeItems = 'center';
          badge.style.fontSize = '16px';
          badge.style.color = 'rgba(255,255,255,0.92)';
          badge.style.textShadow = '0 2px 8px rgba(0,0,0,0.45)';
          badge.textContent = '▶';
          ball.appendChild(badge);
        }
      }

      el.appendChild(cap);
      el.appendChild(ball);
    }

    // interactions
    el.addEventListener('click', (e) => {
      if (el.dataset.dragging === '1') return; // suppress click after drag
      if (Date.now() - lastDragEndAt < 350) return; // and right after a drag ends
      e.preventDefault();
      handleOrnamentTap(o);
    });
    attachPointerDrag(el, o, { fromPile: !!opts.inPile });

    return el;
  }

  function ornamentGradient(id) {
    // colorful decorative balls (like Swift ornaments: varied)
    const palettes = [
      ['#f06a6a', '#b83a4a'],
      ['#f2c35f', '#d28a1f'],
      ['#74c7e8', '#3d7fb8'],
      ['#7fd0a2', '#2f8a5b'],
      ['#d9a1f0', '#8a4fb8'],
      ['#f2a6c2', '#c85d86'],
      ['#9fd3ff', '#5a86d8'],
      ['#ffcf8b', '#e08a4a'],
    ];
    const p = palettes[(id - 1) % palettes.length];
    return `radial-gradient(circle at 30% 28%, rgba(255,255,255,0.9), rgba(255,255,255,0.0) 28%), linear-gradient(180deg, ${p[0]}, ${p[1]})`;
  }

  function positionPlacedElement(el, o) {
    const r = getTreeRect();
    el.style.left = (o.x * r.width) + 'px';
    el.style.top = (o.y * r.height) + 'px';
  }

  function renderPlaced() {
    placedLayer.innerHTML = '';
    const list = placedOrnaments();
    for (const o of list) {
      const el = makeOrnamentEl(o, { inPile: false });
      positionPlacedElement(el, o);
      placedLayer.appendChild(el);
    }
  }

  function pileSlot(index, total, pileWidth, pileHeight) {
    // Only currently draggable items are shown; keep them in a compact cluster near the bottom.
    const maxCols = Math.max(1, Math.floor((pileWidth - 16) / 46));
    const cols = Math.max(1, Math.min(total, maxCols));
    const rows = Math.ceil(total / cols);
    const col = index % cols;
    const row = Math.floor(index / cols); // 0 = top row within the pile
    const xPad = 24;
    const usableW = Math.max(40, pileWidth - xPad * 2);
    const x = cols === 1 ? pileWidth / 2 : xPad + (col * usableW / (cols - 1));
    const rowH = 46;
    const bottomY = pileHeight - 24;
    const y = bottomY - ((rows - 1 - row) * rowH);
    return { x, y };
  }

  function renderPile() {
    pile.innerHTML = '';
    // Only unplaced items that can be dragged now (unlocked).
    const items = state.ornaments
      .filter(o => !isPlaced(o.id) && isUnlocked(o.revealDate))
      .sort((a, b) => a.dayOffset - b.dayOffset);

    const pileRect = pile.getBoundingClientRect();
    const pileWidth = pileRect.width || pile.clientWidth || 260;
    const pileHeight = pileRect.height || pile.clientHeight || 120;

    items.forEach((o, i) => {
      const slot = pileSlot(i, items.length, pileWidth, pileHeight);
      const el = makeOrnamentEl(o, { inPile: true });
      el.style.left = slot.x + 'px';
      el.style.top = slot.y + 'px';
      el.style.zIndex = String(1000 - i);
      pile.appendChild(el);
    });
  }

  function renderAll() {
    if (state.draggingId != null) return;
    layoutTreeDecor();
    renderPlaced();
    renderPile();
    syncMusicButton();
  }

  function showHint(message) {
    hint.textContent = message;
    hint.classList.add('show');
    clearTimeout(showHint._t);
    showHint._t = setTimeout(() => hint.classList.remove('show'), 1800);
  }

  function handleOrnamentTap(o) {
    if (!isUnlocked(o.revealDate)) {
      showHint(state.captions['ornamentLockedHint'] || 'Один шарик в день 🌟');
      return;
    }
    openOrnament(o);
  }

  function handleGiftTap() {
    if (state.now < giftsRevealDate()) return; // lock icon is already shown
    openGift();
  }

  // ===== Drag & drop (pointer events) =====
  // One drag at a time. pointermove/up are tracked on window so the gesture
  // keeps working when the ball is re-parented to <body> or the finger
  // outruns the ball. This also avoids a "stuck" drag that would block all
  // further grabs (state.draggingId).
  let activeDrag = null;
  let lastDragEndAt = 0;

  function removeDragListeners() {
    window.removeEventListener('pointermove', onDragMove, true);
    window.removeEventListener('pointerup', onDragEnd, true);
    window.removeEventListener('pointercancel', onDragEnd, true);
  }

  function startDrag(e, el, ornament, fromPile) {
    if (activeDrag) return;
    activeDrag = {
      el, ornament, fromPile,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: 0,
      offsetY: 0,
      dragging: false,
      movedToBody: false,
    };
    window.addEventListener('pointermove', onDragMove, true);
    window.addEventListener('pointerup', onDragEnd, true);
    window.addEventListener('pointercancel', onDragEnd, true);
  }

  function onDragMove(e) {
    const d = activeDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;

    if (!d.dragging) {
      if (Math.hypot(dx, dy) < 5) return;
      d.dragging = true;
      state.draggingId = d.ornament.id;
      d.el.dataset.dragging = '1';
      d.el.classList.add('dragging');
      const r = d.el.getBoundingClientRect();
      d.offsetX = e.clientX - (r.left + r.width / 2);
      d.offsetY = e.clientY - (r.top + r.height / 2);
      // Float the ball above everything while dragging.
      d.el.style.width = r.width + 'px';
      d.el.style.height = r.height + 'px';
      d.el.style.position = 'fixed';
      d.el.style.zIndex = '2000';
      d.el.style.pointerEvents = 'none';
      document.body.appendChild(d.el);
      d.movedToBody = true;
    }

    d.el.style.left = (e.clientX - d.offsetX) + 'px';
    d.el.style.top = (e.clientY - d.offsetY) + 'px';
    if (e.cancelable) e.preventDefault();
  }

  function onDragEnd(e) {
    const d = activeDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    activeDrag = null;
    removeDragListeners();

    if (!d.dragging) return; // plain tap: let the click handler open the item

    lastDragEndAt = Date.now();
    d.el.classList.remove('dragging');
    if (d.movedToBody) d.el.remove();

    if (e.type !== 'pointercancel') {
      const x = e.clientX;
      const y = e.clientY;
      const treeR = getTreeRect();
      const pad = 24;
      const overTree =
        x >= treeR.left - pad && x <= treeR.right + pad &&
        y >= treeR.top - pad && y <= treeR.bottom + pad;

      if (overTree) {
        // Save by ball center (where the user sees it while dragging).
        const centerX = x - d.offsetX;
        const centerY = y - d.offsetY;
        d.ornament.x = clamp((centerX - treeR.left) / treeR.width, 0.08, 0.92);
        d.ornament.y = clamp((centerY - treeR.top) / treeR.height, 0.08, 0.94);
        setPlaced(d.ornament.id, true);
        savePositions();
      } else if (!d.fromPile) {
        // dragged off the tree -> back to the pile
        setPlaced(d.ornament.id, false);
        savePositions();
      }
    }

    state.draggingId = null;
    renderAll();
  }

  function cancelActiveDrag() {
    if (!activeDrag) return;
    const d = activeDrag;
    activeDrag = null;
    removeDragListeners();
    d.el.classList.remove('dragging');
    if (d.movedToBody) d.el.remove();
    state.draggingId = null;
    renderAll();
  }

  function attachPointerDrag(el, ornament, { fromPile }) {
    el.addEventListener('pointerdown', (e) => {
      if (!isUnlocked(ornament.revealDate)) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (activeDrag) return; // only one drag at a time
      startDrag(e, el, ornament, fromPile);
    });
  }

  // ===== Slideshow / overlays =====
  function stopSlideTimer() {
    clearTimeout(state.slideTimer);
    state.slideTimer = null;
  }

  function clearSlideMedia() {
    stopSlideTimer();
    // stop any playing video
    overlaySlide.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
    overlaySlide.innerHTML = '';
    overlayDots.innerHTML = '';
  }

  function openOrnament(o) {
    state.selected = { type: 'ornament', item: o };
    state.slideIndex = 0;
    overlayCaption.innerHTML = `<span class="festive">${escapeHtml(o.caption || '')}</span>`;
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');
    renderSlide();
    playEffectForOrnament(o.mediaDay);
  }

  function closeOrnament() {
    if (!overlay.classList.contains('show')) return;
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
    clearSlideMedia();
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function openGift() {
    state.selected = { type: 'gift' };
    giftCaption.textContent = state.captions['gift'] || '';
    giftOverlay.classList.add('show');
    giftOverlay.setAttribute('aria-hidden', 'false');
    playGiftMusic();
  }

  function closeGift() {
    if (!giftOverlay.classList.contains('show')) return;
    giftOverlay.classList.remove('show');
    giftOverlay.setAttribute('aria-hidden', 'true');
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function currentMediaItems() {
    if (!state.selected || state.selected.type !== 'ornament') return [];
    return state.mediaByDay[state.selected.item.mediaDay] || [];
  }

  function renderSlide() {
    stopSlideTimer();
    overlayDots.innerHTML = '';
    const items = currentMediaItems();
    const previous = Array.from(overlaySlide.querySelectorAll('.media-frame'));

    const fadeOutPrevious = () => {
      for (const old of previous) {
        // ensure it starts from visible, then fades to opacity 0
        old.classList.add('show');
        void old.offsetWidth;
        old.classList.remove('show');
        old.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
        setTimeout(() => old.remove(), 1600);
      }
    };

    if (items.length === 0) {
      fadeOutPrevious();
      const empty = document.createElement('div');
      empty.className = 'media-frame show';
      empty.style.display = 'grid';
      empty.style.placeItems = 'center';
      empty.style.color = 'rgba(255,244,230,0.75)';
      empty.style.fontSize = '18px';
      empty.textContent = 'Нет фото для этого дня';
      overlaySlide.appendChild(empty);
      return;
    }
    if (state.slideIndex >= items.length) state.slideIndex = 0;
    if (state.slideIndex < 0) state.slideIndex = items.length - 1;
    const item = items[state.slideIndex];

    const frame = document.createElement('div');
    frame.className = 'media-frame'; // starts at opacity:0 (CSS)

    const reveal = () => {
      if (!frame.isConnected) return;
      // Commit opacity:0, then transition to opacity:1.
      void frame.offsetWidth;
      frame.classList.add('show');
      // Fade the previous out at the same time (true crossfade).
      fadeOutPrevious();
    };

    if (item.kind === 'image') {
      // Preload so the swap never reveals a half-loaded image.
      const pre = new Image();
      pre.decoding = 'async';
      pre.src = item.url;

      const bg = document.createElement('img');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.alt = '';
      bg.decoding = 'async';
      const img = document.createElement('img');
      img.className = 'media-main';
      img.src = item.url;
      img.alt = '';
      img.decoding = 'async';
      frame.appendChild(bg);
      frame.appendChild(img);
      overlaySlide.appendChild(frame);

      const ready = (pre.decode ? pre.decode().catch(() => {}) : new Promise(res => {
        if (pre.complete) return res();
        pre.onload = () => res();
        pre.onerror = () => res();
      }));
      Promise.race([ready, new Promise(r => setTimeout(r, 800))]).then(() => {
        // small delay so the eye can register the crossfade (not an instant swap)
        setTimeout(reveal, 30);
      });

      // auto-advance photos
      if (items.length > 1) {
        state.slideTimer = setTimeout(() => {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }, CONFIG.photoIntervalMs);
      }
    } else {
      // Video: muted + autoplay. On end advance (or loop for single).
      const bg = document.createElement('video');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.muted = true;
      bg.playsInline = true;
      bg.preload = 'metadata';
      bg.autoplay = true;
      bg.loop = items.length <= 1;
      const vid = document.createElement('video');
      vid.className = 'media-main';
      vid.src = item.url;
      vid.muted = true;
      vid.defaultMuted = true;
      vid.playsInline = true;
      vid.autoplay = true;
      vid.preload = 'metadata';
      vid.controls = false;
      vid.loop = items.length <= 1; // single video loops like Swift

      vid.addEventListener('ended', () => {
        if (items.length > 1) {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }
      });
      const tryPlay = () => { vid.play().catch(()=>{}); bg.play().catch(()=>{}); };
      vid.addEventListener('loadeddata', tryPlay, { once: true });

      frame.appendChild(bg);
      frame.appendChild(vid);
      overlaySlide.appendChild(frame);

      let revealed = false;
      const revealOnce = () => { if (revealed) return; revealed = true; reveal(); };
      vid.addEventListener('loadeddata', revealOnce, { once: true });
      setTimeout(revealOnce, 250);

      vid.play().catch(() => {});
      bg.play().catch(() => {});
    }

    // dots
    if (items.length > 1) {
      items.forEach((_, i) => {
        const dot = document.createElement('button');
        dot.className = 'dot' + (i === state.slideIndex ? ' active' : '');
        dot.type = 'button';
        dot.setAttribute('aria-label', `Слайд ${i+1}`);
        dot.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (i === state.slideIndex) return;
          state.slideIndex = i;
          renderSlide();
        });
        overlayDots.appendChild(dot);
      });
    }
  }

  function openOrnament(o) {
    state.selected = { type: 'ornament', item: o };
    state.slideIndex = 0;
    overlayCaption.innerHTML = `<span class="festive">${escapeHtml(o.caption || '')}</span>`;
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');
    renderSlide();
    playEffectForOrnament(o.mediaDay);
  }

  function closeOrnament() {
    if (!overlay.classList.contains('show')) return;
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
    clearSlideMedia();
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function openGift() {
    state.selected = { type: 'gift' };
    giftCaption.textContent = state.captions['gift'] || '';
    giftOverlay.classList.add('show');
    giftOverlay.setAttribute('aria-hidden', 'false');
    playGiftMusic();
  }

  function closeGift() {
    if (!giftOverlay.classList.contains('show')) return;
    giftOverlay.classList.remove('show');
    giftOverlay.setAttribute('aria-hidden', 'true');
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function currentMediaItems() {
    if (!state.selected || state.selected.type !== 'ornament') return [];
    return state.mediaByDay[state.selected.item.mediaDay] || [];
  }

  function renderSlide() {
    stopSlideTimer();
    overlayDots.innerHTML = '';
    const items = currentMediaItems();
    const previous = Array.from(overlaySlide.querySelectorAll('.media-frame'));

    const fadeOutPrevious = () => {
      for (const old of previous) {
        // start fully visible, then fade to 0 (simultaneously with new fade-in)
        old.classList.remove('fade-enter', 'fade-show');
        old.classList.add('fade-leave');
        old.style.opacity = '1';
        // force layout so opacity:1 is the starting point
        void old.offsetWidth;
        old.classList.add('fade-hide');
        old.style.opacity = ''; // let CSS transition drive to 0
        old.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
        setTimeout(() => old.remove(), 1400);
      }
    };

    if (items.length === 0) {
      fadeOutPrevious();
      const empty = document.createElement('div');
      empty.className = 'media-frame';
      empty.style.display = 'grid';
      empty.style.placeItems = 'center';
      empty.style.color = 'rgba(255,244,230,0.75)';
      empty.style.fontSize = '18px';
      empty.textContent = 'Нет фото для этого дня';
      overlaySlide.appendChild(empty);
      return;
    }
    if (state.slideIndex >= items.length) state.slideIndex = 0;
    if (state.slideIndex < 0) state.slideIndex = items.length - 1;
    const item = items[state.slideIndex];

    const frame = document.createElement('div');
    frame.className = 'media-frame' + (previous.length ? ' fade-enter' : '');

    const reveal = () => {
      if (!frame.isConnected) return;
      if (previous.length) {
        // Commit opacity:0, then animate to opacity:1 while old animates to 0.
        frame.style.opacity = '0';
        void frame.offsetWidth; // commit start state
        frame.classList.add('fade-show');
        frame.style.opacity = ''; // transition to 1 via CSS
        // start fading old out at the same moment (overlap crossfade)
        fadeOutPrevious();
      } else {
        fadeOutPrevious();
      }
    };

    if (item.kind === 'image') {
      // Preload so the swap never reveals a half-loaded image.
      const pre = new Image();
      pre.decoding = 'async';
      pre.src = item.url;

      const bg = document.createElement('img');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.alt = '';
      bg.decoding = 'async';
      const img = document.createElement('img');
      img.className = 'media-main';
      img.src = item.url;
      img.alt = '';
      img.decoding = 'async';
      frame.appendChild(bg);
      frame.appendChild(img);
      overlaySlide.appendChild(frame);

      const ready = (pre.decode ? pre.decode().catch(() => {}) : new Promise(res => {
        if (pre.complete) return res();
        pre.onload = () => res();
        pre.onerror = () => res();
      }));
      Promise.race([ready, new Promise(r => setTimeout(r, 600))]).then(reveal);

      // auto-advance photos
      if (items.length > 1) {
        state.slideTimer = setTimeout(() => {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }, CONFIG.photoIntervalMs);
      }
    } else {
      // Video: muted + autoplay. On end advance (or loop for single).
      const bg = document.createElement('video');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.muted = true;
      bg.playsInline = true;
      bg.preload = 'metadata';
      bg.autoplay = true;
      bg.loop = items.length <= 1;
      const vid = document.createElement('video');
      vid.className = 'media-main';
      vid.src = item.url;
      vid.muted = true;
      vid.defaultMuted = true;
      vid.playsInline = true;
      vid.autoplay = true;
      vid.preload = 'metadata';
      vid.controls = false;
      vid.loop = items.length <= 1; // single video loops like Swift

      vid.addEventListener('ended', () => {
        if (items.length > 1) {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }
      });
      const tryPlay = () => { vid.play().catch(()=>{}); bg.play().catch(()=>{}); };
      vid.addEventListener('loadeddata', tryPlay, { once: true });

      frame.appendChild(bg);
      frame.appendChild(vid);
      overlaySlide.appendChild(frame);

      let revealed = false;
      const revealOnce = () => { if (revealed) return; revealed = true; reveal(); };
      vid.addEventListener('loadeddata', revealOnce, { once: true });
      setTimeout(revealOnce, 250);

      vid.play().catch(() => {});
      bg.play().catch(() => {});
    }

    // dots
    if (items.length > 1) {
      items.forEach((_, i) => {
        const dot = document.createElement('button');
        dot.className = 'dot' + (i === state.slideIndex ? ' active' : '');
        dot.type = 'button';
        dot.setAttribute('aria-label', `Слайд ${i+1}`);
        dot.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (i === state.slideIndex) return;
          state.slideIndex = i;
          renderSlide();
        });
        overlayDots.appendChild(dot);
      });
    }
  }

  function openOrnament(o) {
    state.selected = { type: 'ornament', item: o };
    state.slideIndex = 0;
    overlayCaption.innerHTML = `<span class="festive">${escapeHtml(o.caption || '')}</span>`;
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');
    renderSlide();
    playEffectForOrnament(o.mediaDay);
  }

  function closeOrnament() {
    if (!overlay.classList.contains('show')) return;
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
    clearSlideMedia();
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function openGift() {
    state.selected = { type: 'gift' };
    giftCaption.textContent = state.captions['gift'] || '';
    giftOverlay.classList.add('show');
    giftOverlay.setAttribute('aria-hidden', 'false');
    playGiftMusic();
  }

  function closeGift() {
    if (!giftOverlay.classList.contains('show')) return;
    giftOverlay.classList.remove('show');
    giftOverlay.setAttribute('aria-hidden', 'true');
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function currentMediaItems() {
    if (!state.selected || state.selected.type !== 'ornament') return [];
    return state.mediaByDay[state.selected.item.mediaDay] || [];
  }

  function renderSlide() {
    stopSlideTimer();
    overlayDots.innerHTML = '';
    const items = currentMediaItems();
    const previous = Array.from(overlaySlide.querySelectorAll('.media-frame'));

    const fadeOutPrevious = () => {
      for (const old of previous) {
        old.classList.remove('fade-enter', 'fade-enter-active');
        old.classList.add('fade-leave');
        // force reflow then activate transition
        void old.offsetWidth;
        old.classList.add('fade-active');
        old.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
        setTimeout(() => old.remove(), 750);
      }
    };

    if (items.length === 0) {
      fadeOutPrevious();
      const empty = document.createElement('div');
      empty.className = 'media-frame';
      empty.style.display = 'grid';
      empty.style.placeItems = 'center';
      empty.style.color = 'rgba(255,244,230,0.75)';
      empty.style.fontSize = '18px';
      empty.textContent = 'Нет фото для этого дня';
      overlaySlide.appendChild(empty);
      return;
    }
    if (state.slideIndex >= items.length) state.slideIndex = 0;
    if (state.slideIndex < 0) state.slideIndex = items.length - 1;
    const item = items[state.slideIndex];

    const frame = document.createElement('div');
    frame.className = 'media-frame' + (previous.length ? ' fade-enter' : '');

    const reveal = () => {
      if (!frame.isConnected) return;
      if (previous.length) {
        // commit initial hidden state, then animate to visible
        void frame.offsetWidth;
        frame.classList.add('fade-active');
        // fade old out slightly after new starts fading in
        setTimeout(fadeOutPrevious, 60);
      } else {
        fadeOutPrevious();
      }
    };

    if (item.kind === 'image') {
      // Preload so the swap never reveals a half-loaded image.
      const pre = new Image();
      pre.decoding = 'async';
      pre.src = item.url;

      const bg = document.createElement('img');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.alt = '';
      bg.decoding = 'async';
      const img = document.createElement('img');
      img.className = 'media-main';
      img.src = item.url;
      img.alt = '';
      img.decoding = 'async';
      frame.appendChild(bg);
      frame.appendChild(img);
      overlaySlide.appendChild(frame);

      const ready = (pre.decode ? pre.decode().catch(() => {}) : new Promise(res => {
        if (pre.complete) return res();
        pre.onload = () => res();
        pre.onerror = () => res();
      }));
      Promise.race([ready, new Promise(r => setTimeout(r, 600))]).then(reveal);

      // auto-advance photos
      if (items.length > 1) {
        state.slideTimer = setTimeout(() => {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }, CONFIG.photoIntervalMs);
      }
    } else {
      // Video: muted + autoplay. On end advance (or loop for single).
      const bg = document.createElement('video');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.muted = true;
      bg.playsInline = true;
      bg.preload = 'metadata';
      bg.autoplay = true;
      bg.loop = items.length <= 1;
      const vid = document.createElement('video');
      vid.className = 'media-main';
      vid.src = item.url;
      vid.muted = true;
      vid.defaultMuted = true;
      vid.playsInline = true;
      vid.autoplay = true;
      vid.preload = 'metadata';
      vid.controls = false;
      vid.loop = items.length <= 1; // single video loops like Swift

      vid.addEventListener('ended', () => {
        if (items.length > 1) {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }
      });
      const tryPlay = () => { vid.play().catch(()=>{}); bg.play().catch(()=>{}); };
      vid.addEventListener('loadeddata', tryPlay, { once: true });

      frame.appendChild(bg);
      frame.appendChild(vid);
      overlaySlide.appendChild(frame);

      let revealed = false;
      const revealOnce = () => { if (revealed) return; revealed = true; reveal(); };
      vid.addEventListener('loadeddata', revealOnce, { once: true });
      setTimeout(revealOnce, 250);

      vid.play().catch(() => {});
      bg.play().catch(() => {});
    }

    // dots
    if (items.length > 1) {
      items.forEach((_, i) => {
        const dot = document.createElement('button');
        dot.className = 'dot' + (i === state.slideIndex ? ' active' : '');
        dot.type = 'button';
        dot.setAttribute('aria-label', `Слайд ${i+1}`);
        dot.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (i === state.slideIndex) return;
          state.slideIndex = i;
          renderSlide();
        });
        overlayDots.appendChild(dot);
      });
    }
  }

  function openOrnament(o) {
    state.selected = { type: 'ornament', item: o };
    state.slideIndex = 0;
    overlayCaption.innerHTML = `<span class="festive">${escapeHtml(o.caption || '')}</span>`;
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');
    renderSlide();
    playEffectForOrnament(o.mediaDay);
  }

  function closeOrnament() {
    if (!overlay.classList.contains('show')) return;
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
    clearSlideMedia();
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function openGift() {
    state.selected = { type: 'gift' };
    giftCaption.textContent = state.captions['gift'] || '';
    giftOverlay.classList.add('show');
    giftOverlay.setAttribute('aria-hidden', 'false');
    playGiftMusic();
  }

  function closeGift() {
    if (!giftOverlay.classList.contains('show')) return;
    giftOverlay.classList.remove('show');
    giftOverlay.setAttribute('aria-hidden', 'true');
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function currentMediaItems() {
    if (!state.selected || state.selected.type !== 'ornament') return [];
    return state.mediaByDay[state.selected.item.mediaDay] || [];
  }

  function renderSlide() {
    stopSlideTimer();
    overlayDots.innerHTML = '';
    const items = currentMediaItems();
    const previous = Array.from(overlaySlide.querySelectorAll('.media-frame'));

    const fadeOutPrevious = () => {
      for (const old of previous) {
        old.classList.add('leaving');
        old.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
        setTimeout(() => old.remove(), 500);
      }
    };

    if (items.length === 0) {
      fadeOutPrevious();
      const empty = document.createElement('div');
      empty.className = 'media-frame entering';
      empty.style.display = 'grid';
      empty.style.placeItems = 'center';
      empty.style.color = 'rgba(255,244,230,0.75)';
      empty.style.fontSize = '18px';
      empty.textContent = 'Нет фото для этого дня';
      overlaySlide.appendChild(empty);
      requestAnimationFrame(() => { empty.classList.add('visible'); });
      return;
    }
    if (state.slideIndex >= items.length) state.slideIndex = 0;
    if (state.slideIndex < 0) state.slideIndex = items.length - 1;
    const item = items[state.slideIndex];

    const frame = document.createElement('div');
    frame.className = 'media-frame' + (previous.length ? ' entering' : '');

    const reveal = () => {
      if (!frame.isConnected) return;
      if (previous.length) {
        // Double rAF ensures the "entering" (opacity 0) state is committed
        // before we add "visible", so the CSS transition actually runs.
        requestAnimationFrame(() => {
          frame.classList.add('visible');
          requestAnimationFrame(() => fadeOutPrevious());
        });
      } else {
        // first slide: no crossfade needed
        fadeOutPrevious();
      }
    };

    if (item.kind === 'image') {
      const bg = document.createElement('img');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.alt = '';
      bg.decoding = 'async';
      const img = document.createElement('img');
      img.className = 'media-main';
      img.src = item.url;
      img.alt = '';
      img.decoding = 'async';
      frame.appendChild(bg);
      frame.appendChild(img);
      overlaySlide.appendChild(frame);

      // Fade in only when the image is ready (prevents a blank flash).
      const ready = (img.decode ? img.decode().catch(() => {}) : Promise.resolve());
      Promise.race([ready, new Promise(r => setTimeout(r, 250))]).then(reveal);

      // auto-advance photos
      if (items.length > 1) {
        state.slideTimer = setTimeout(() => {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }, CONFIG.photoIntervalMs);
      }
    } else {
      // Video: muted + autoplay. On end advance (or loop for single).
      const bg = document.createElement('video');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.muted = true;
      bg.playsInline = true;
      bg.preload = 'metadata';
      bg.autoplay = true;
      bg.loop = items.length <= 1;
      const vid = document.createElement('video');
      vid.className = 'media-main';
      vid.src = item.url;
      vid.muted = true;
      vid.defaultMuted = true;
      vid.playsInline = true;
      vid.autoplay = true;
      vid.preload = 'metadata';
      vid.controls = false;
      vid.loop = items.length <= 1; // single video loops like Swift

      vid.addEventListener('ended', () => {
        if (items.length > 1) {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }
      });
      const tryPlay = () => { vid.play().catch(()=>{}); bg.play().catch(()=>{}); };
      vid.addEventListener('loadeddata', tryPlay, { once: true });

      frame.appendChild(bg);
      frame.appendChild(vid);
      overlaySlide.appendChild(frame);

      // Reveal once we have data (or after a short fallback).
      let revealed = false;
      const revealOnce = () => { if (revealed) return; revealed = true; reveal(); };
      vid.addEventListener('loadeddata', revealOnce, { once: true });
      setTimeout(revealOnce, 200);

      // Try immediate play too
      vid.play().catch(() => {});
      bg.play().catch(() => {});
    }

    // dots
    if (items.length > 1) {
      items.forEach((_, i) => {
        const dot = document.createElement('button');
        dot.className = 'dot' + (i === state.slideIndex ? ' active' : '');
        dot.type = 'button';
        dot.setAttribute('aria-label', `Слайд ${i+1}`);
        dot.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (i === state.slideIndex) return;
          state.slideIndex = i;
          renderSlide();
        });
        overlayDots.appendChild(dot);
      });
    }
  }

  function openOrnament(o) {
    state.selected = { type: 'ornament', item: o };
    state.slideIndex = 0;
    overlayCaption.innerHTML = `<span class="festive">${escapeHtml(o.caption || '')}</span>`;
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');
    renderSlide();
    playEffectForOrnament(o.mediaDay);
  }

  function closeOrnament() {
    if (!overlay.classList.contains('show')) return;
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
    clearSlideMedia();
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function openGift() {
    state.selected = { type: 'gift' };
    giftCaption.textContent = state.captions['gift'] || '';
    giftOverlay.classList.add('show');
    giftOverlay.setAttribute('aria-hidden', 'false');
    playGiftMusic();
  }

  function closeGift() {
    if (!giftOverlay.classList.contains('show')) return;
    giftOverlay.classList.remove('show');
    giftOverlay.setAttribute('aria-hidden', 'true');
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function currentMediaItems() {
    if (!state.selected || state.selected.type !== 'ornament') return [];
    return state.mediaByDay[state.selected.item.mediaDay] || [];
  }

  function renderSlide() {
    clearSlideMedia();
    const items = currentMediaItems();
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'media-frame';
      empty.style.display = 'grid';
      empty.style.placeItems = 'center';
      empty.style.color = 'rgba(255,244,230,0.75)';
      empty.style.fontSize = '18px';
      empty.textContent = 'Нет фото для этого дня';
      overlaySlide.appendChild(empty);
      return;
    }
    if (state.slideIndex >= items.length) state.slideIndex = 0;
    if (state.slideIndex < 0) state.slideIndex = items.length - 1;
    const item = items[state.slideIndex];

    const frame = document.createElement('div');
    frame.className = 'media-frame';

    if (item.kind === 'image') {
      const bg = document.createElement('img');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.alt = '';
      bg.decoding = 'async';
      const img = document.createElement('img');
      img.className = 'media-main';
      img.src = item.url;
      img.alt = '';
      img.decoding = 'async';
      frame.appendChild(bg);
      frame.appendChild(img);
      overlaySlide.appendChild(frame);

      // auto-advance photos (even if single? Swift: auto-advances when multiple; single just stays)
      if (items.length > 1) {
        state.slideTimer = setTimeout(() => {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }, CONFIG.photoIntervalMs);
      }
    } else {
      // video: blurred backdrop uses the video element itself (muted) as background
      const bg = document.createElement('video');
      bg.className = 'media-backdrop';
      bg.src = item.url;
      bg.muted = true;
      bg.playsInline = true;
      bg.preload = 'metadata';
      bg.autoplay = true;
      bg.loop = true;
      bg.setAttribute('aria-hidden', 'true');

      const vid = document.createElement('video');
      vid.className = 'media-main';
      vid.src = item.url;
      vid.muted = true;
      vid.defaultMuted = true;
      vid.playsInline = true;
      vid.autoplay = true;
      vid.preload = 'metadata';
      vid.controls = false;
      vid.loop = items.length === 1; // loop if single

      vid.addEventListener('ended', () => {
        if (items.length > 1) {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }
      });
      // if autoplay blocked, try once (muted video); no heavy thumbnail autoplay in list
      const tryPlay = () => { vid.play().catch(()=>{}); bg.play().catch(()=>{}); };
      vid.addEventListener('loadeddata', tryPlay, { once: true });

      frame.appendChild(bg);
      frame.appendChild(vid);
      overlaySlide.appendChild(frame);
      tryPlay();
    }

    // dots only (no arrows)
    if (items.length > 1) {
      items.forEach((_, i) => {
        const dot = document.createElement('button');
        dot.className = 'dot' + (i === state.slideIndex ? ' active' : '');
        dot.type = 'button';
        dot.setAttribute('aria-label', `Слайд ${i+1}`);
        dot.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          state.slideIndex = i;
          renderSlide();
        });
        overlayDots.appendChild(dot);
      });
    }
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ===== Audio =====
  function ensureBgAudio() {
    if (!state.music.bg) return null;
    if (!state._bgAudio) {
      const a = new Audio(state.music.bg);
      a.loop = true;
      a.preload = 'auto';
      a.volume = 0.55;
      state._bgAudio = a;
    }
    return state._bgAudio;
  }

  function unlockAudio() {
    if (state.audioUnlocked) return;
    state.audioUnlocked = true;
    // try start bg if desired
    if (state.bgWanted && !state.muted) playBackground();
  }

  function playBackground() {
    const a = ensureBgAudio();
    if (!a || state.muted) return;
    a.muted = false;
    const p = a.play();
    if (p && p.catch) p.catch(() => { /* will retry on next gesture */ });
  }

  function pauseBackground() {
    const a = state._bgAudio;
    if (a && !a.paused) { try { a.pause(); } catch {} }
  }

  function stopEffectAndResumeBg() {
    if (state.effectPlaying) {
      try { state.effectPlaying.pause(); state.effectPlaying.currentTime = 0; } catch {}
      state.effectPlaying = null;
    }
    if (state.bgWanted && !state.muted) playBackground();
  }

  function playEffect(src) {
    if (!src) { stopEffectAndResumeBg(); return; }
    // pause bg
    pauseBackground();
    // stop previous
    if (state.effectPlaying) {
      try { state.effectPlaying.pause(); state.effectPlaying.currentTime = 0; } catch {}
    }
    const a = new Audio(src);
    a.loop = false;
    a.volume = 0.9;
    a.muted = !!state.muted;
    state.effectPlaying = a;
    a.addEventListener('ended', () => {
      if (state.effectPlaying === a) {
        state.effectPlaying = null;
        if (state.bgWanted && !state.muted) playBackground();
      }
    });
    const p = a.play();
    if (p && p.catch) p.catch(() => {
      // if blocked, resume bg
      if (state.effectPlaying === a) state.effectPlaying = null;
      if (state.bgWanted && !state.muted) playBackground();
    });
  }

  function playEffectForOrnament(mediaDay) {
    const src = state.music.ornament[mediaDay];
    if (!src) {
      // no ornament-specific music: keep bg playing (do not pause)
      // but if something else was playing, stop it
      if (state.effectPlaying) { stopEffectAndResumeBg(); }
      return;
    }
    playEffect(src);
  }

  function playGiftMusic() {
    const src = state.music.gift;
    if (!src) { if (state.effectPlaying) stopEffectAndResumeBg(); return; }
    playEffect(src);
  }

  function syncMusicButton() {
    musicBtn.classList.toggle('muted', state.muted);
    musicBtn.setAttribute('aria-pressed', state.muted ? 'false' : 'true');
    musicBtn.setAttribute('aria-label', state.muted ? 'Включить музыку' : 'Выключить музыку');
    musicBtn.title = state.muted ? 'Включить музыку' : 'Выключить музыку';
    // swap icon
    const icon = $('musicIcon');
    if (state.muted) {
      icon.innerHTML = '<path d="M11 5 6 9H2v6h4l5 4V5z"></path><path d="M16 9l5 5"></path><path d="M21 9l-5 5"></path>';
    } else {
      icon.innerHTML = '<path d="M11 5 6 9H2v6h4l5 4V5z"></path><path d="M15 9a4 4 0 0 1 0 6"></path><path d="M18.5 5.5a8 8 0 0 1 0 13"></path>';
    }
  }

  function toggleMusic() {
    state.muted = !state.muted;
    saveMuted();
    syncMusicButton();
    const bg = ensureBgAudio();
    if (state.muted) {
      if (bg) bg.muted = true;
      if (state.effectPlaying) state.effectPlaying.muted = true;
      // pause bg to be clean
      pauseBackground();
    } else {
      if (bg) bg.muted = false;
      if (state.effectPlaying) {
        state.effectPlaying.muted = false;
        // if effect is playing, don't start bg
      } else {
        playBackground();
      }
    }
  }

  // ===== Tree lights & snow =====
  function renderLights() {
    const container = $('treeLights');
    container.innerHTML = '';
    // Mirror Swift GarlandLightsView layout (normalized to the visible tree image).
    const rows = [
      { y: 0.24, width: 0.20, count: 4 },
      { y: 0.36, width: 0.34, count: 5 },
      { y: 0.50, width: 0.46, count: 6 },
      { y: 0.64, width: 0.56, count: 7 },
      { y: 0.78, width: 0.62, count: 7 },
    ];
    let id = 0;
    for (const row of rows) {
      for (let i = 0; i < row.count; i++) {
        const t = row.count > 1 ? i / (row.count - 1) : 0.5;
        const x = 0.5 - row.width / 2 + t * row.width;
        const arc = Math.sin(t * Math.PI) * 0.015;
        const y = row.y + arc;
        const el = document.createElement('div');
        el.className = 'light';
        el.textContent = '✨';
        el.style.left = (x * 100) + '%';
        el.style.top = (y * 100) + '%';
        el.style.animationDelay = (((id * 37) % 20) * 0.07).toFixed(2) + 's';
        el.style.opacity = (0.45 + (id % 4) * 0.12).toFixed(2);
        container.appendChild(el);
        id++;
      }
    }
  }

  function startSnow() {
    const c = snowCanvas;
    const ctx = c.getContext('2d');
    let w=0,h=0,dpr=1, flakes=[];
    function resize(){
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = c.clientWidth; h = c.clientHeight;
      c.width = Math.floor(w*dpr); c.height = Math.floor(h*dpr);
      ctx.setTransform(dpr,0,0,dpr,0,0);
    }
    function makeFlake(randomY=true){
      return {
        x: Math.random()*w,
        y: randomY ? Math.random()*h : -10,
        r: 1 + Math.random()*2.6,
        v: 0.35 + Math.random()*0.9,
        drift: (Math.random()-0.5)*0.5,
        a: 0.35 + Math.random()*0.55,
        sway: Math.random()*Math.PI*2
      };
    }
    function init(){
      resize();
      const count = Math.max(40, Math.min(90, Math.floor(w*h/9000)));
      flakes = Array.from({length: count}, () => makeFlake(true));
    }
    function tick(){
      ctx.clearRect(0,0,w,h);
      for (const f of flakes) {
        f.sway += 0.008;
        f.y += f.v;
        f.x += f.drift + Math.sin(f.sway)*0.25;
        if (f.y > h + 8) { f.y = -8; f.x = Math.random()*w; }
        if (f.x < -10) f.x = w+10;
        if (f.x > w+10) f.x = -10;
        ctx.beginPath();
        ctx.fillStyle = `rgba(255,255,255,${f.a})`;
        ctx.arc(f.x, f.y, f.r, 0, Math.PI*2);
        ctx.fill();
      }
      requestAnimationFrame(tick);
    }
    window.addEventListener('resize', () => { resize(); renderAll(); });
    init();
    requestAnimationFrame(tick);
  }

  // ===== Gift lock indicator =====
  function syncGiftLock() {
    const locked = state.now < giftsRevealDate();
    giftBtn.classList.toggle('locked', locked);
    let badge = giftBtn.querySelector('.gift-lock');
    if (locked) {
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'gift-lock';
        badge.textContent = '🔒';
        giftBtn.appendChild(badge);
      }
    } else if (badge) {
      badge.remove();
    }
  }

  // ===== Events =====
  function wireEvents() {
    musicBtn.addEventListener('click', (e) => { e.preventDefault(); unlockAudio(); toggleMusic(); });
    // unlock audio on first gesture anywhere
    const unlock = () => { unlockAudio(); };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
    window.addEventListener('keydown', unlock);

    const treeImg = $('treeImg');
    if (treeImg) {
      treeImg.addEventListener('load', () => { layoutTreeDecor(); renderPlaced(); });
      if (treeImg.complete) { layoutTreeDecor(); renderPlaced(); }
    }

    giftBtn.addEventListener('click', (e) => { e.preventDefault(); unlockAudio(); handleGiftTap(); });

    overlayBackdrop.addEventListener('click', closeOrnament);
    overlayClose.addEventListener('click', (e) => { e.preventDefault(); closeOrnament(); });
    giftBackdrop.addEventListener('click', closeGift);
    giftClose.addEventListener('click', (e) => { e.preventDefault(); closeGift(); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeOrnament(); closeGift(); }
    });

    // keep placed ornaments and pile layout in sync on resize/orientation changes
    let resizeTimer = null;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { renderAll(); }, 50);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    // safety: abort drags interrupted by app switching / hidden page
    window.addEventListener('blur', cancelActiveDrag);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') cancelActiveDrag();
    });

    // swallow the synthetic click that may follow the end of a drag
    // (otherwise dropping a ball over the gift could open the gift)
    document.addEventListener('click', (e) => {
      if (Date.now() - lastDragEndAt < 350) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);
  }

  // ===== Init =====
  async function init() {

    // load captions
    try {
      const res = await fetch('captions.txt', { cache: 'no-store' });
      if (res.ok) state.captions = parseCaptions(await res.text());
    } catch (e) {
      console.warn('Could not load captions.txt', e);
    }

    // load manifest
    let manifest = [];
    try {
      const res = await fetch('manifest.json', { cache: 'no-store' });
      if (res.ok) manifest = await res.json();
    } catch (e) {
      console.warn('Could not load manifest.json', e);
    }
    state.mediaByDay = buildMediaByDay(manifest);
    discoverMusic(manifest);

    // build ornaments
    state.ornaments = defaultOrnaments();
    loadState();
    // refresh captions on ornaments (in case loaded after defaults)
    for (const o of state.ornaments) {
      o.caption = o.isStar ? (captionFor(100) || '') : (captionFor(o.dayOffset + 1) || '');
      o.revealDate = revealDate(o.dayOffset); // keep in sync with config
    }

    renderLights();
    wireEvents();
    renderAll();
    syncGiftLock();
    startSnow();
    // extra layout passes (image/fonts/layout settle)
    requestAnimationFrame(() => { layoutTreeDecor(); renderPlaced(); });
    setTimeout(() => { layoutTreeDecor(); renderPlaced(); }, 150);

    // update unlock state periodically (in case page stays open across reveal time)
    setInterval(() => {
      state.now = new Date();
      syncGiftLock();
      // re-render pile/placed visibility when new day unlocks
      renderAll();
    }, 30000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
