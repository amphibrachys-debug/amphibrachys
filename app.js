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
    garland: 'loveadvent.garland.v1',
    sparkles: 'loveadvent.sparkles.v1',
    toys: 'loveadvent.toys.v1',
    ornaments: 'loveadvent.ornaments.v1',
  };

  // Extra decorative toys (random order, no repeats). Files live in web/toys/.
  // Distributed roughly evenly from Dec 8 through Dec 31 (some days may get an extra toy).
  const TOY_FILES = [
    'toy1.png','toy2.png','toy3.png','toy4.png','toy5.png','toy6.png',
    'toy7.png','toy8.png','toy9.png','toy10.png','toy11.png','toy12.png',
    'toy13.png','toy14.png','toy15.png','toy16.png','toy17.png','toy18.png',
    'toy19.png','toy20.png','toy21.png','toy22.png','toy23.png','toy24.png',
    'toy25.png','toy26.png','toy27.png','toy28.png'
  ];

  // ===== State =====
  const state = {
    captions: {},
    mediaByDay: {},
    music: { bg: null, ornament: {}, gift: null },
    ornaments: [],
    toys: [],
    placed: new Set(),
    selected: null, // {type:'ornament'|'gift'|'toy', item}
    slideIndex: 0,
    slideTimer: null,
    muted: false,
    audioUnlocked: false,
    bgWanted: true,
    effectPlaying: null, // HTMLAudioElement
    now: new Date(),
    draggingId: null,
    garland: { enabled: true, color: 'multi' },
    sparklesEnabled: true,
    toyBoxPage: 0,
  };

  const TOYBOX_COLS = 4;
  const TOYBOX_ROWS = 3;
  const TOYBOX_PAGE_SIZE = TOYBOX_COLS * TOYBOX_ROWS;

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
  const toyBoxBtn = $('toyBoxBtn');
  const toyBoxOverlay = $('toyBoxOverlay');
  const toyBoxBackdrop = $('toyBoxBackdrop');
  const toyBoxClose = $('toyBoxClose');
  const toyBoxGrid = $('toyBoxGrid');
  const toyBoxPrev = $('toyBoxPrev');
  const toyBoxNext = $('toyBoxNext');
  const toyBoxPageLabel = $('toyBoxPageLabel');

  // ===== Utilities =====
  const pad2 = (n) => String(n).padStart(2, '0');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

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

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  }

  function currentDayOffset() {
    // Calendar day offset relative to Dec 1 of startYear (local). Used for "current day onward" toy gating.
    const start = startOfDay(makeDate(CONFIG.startYear, CONFIG.startMonth, CONFIG.startDay, 0, 0, 0));
    const today = startOfDay(state.now);
    return Math.round((today - start) / 86400000);
  }

  function giftsRevealDate() {
    const d = revealDate(CONFIG.giftsDayOffset);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0); // start of day
  }

  function dayLabel(dayOffset) {
    const d = revealDate(dayOffset);
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  }

  function isPreviewAll() {
    try { return new URLSearchParams(location.search).get('allToys') === '1'; } catch { return false; }
  }

  function isUnlocked(reveal) {
    return isPreviewAll() || state.now >= reveal;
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
      kind: 'ornament',
      revealDate: revealDate(o.dayOffset),
      mediaDay: o.dayOffset + 1,
      caption: o.isStar ? (captionFor(100) || '') : (captionFor(o.dayOffset + 1) || ''),
      inBox: true,
    }));
  }

  function hashString(str) {
    // FNV-1a 32-bit
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let t = seed >>> 0;
    return function() {
      t += 0x6D2B79F5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffledToys() {
    // Deterministic random order (stable across reloads) with no repeats.
    const arr = TOY_FILES.slice();
    const rand = mulberry32(hashString(`toys|${CONFIG.startYear}|${CONFIG.startMonth}|${CONFIG.startDay}`));
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function buildToys() {
    const files = shuffledToys(); // random order, no repeats
    const toys = [];
    // Distribute all toys from Dec 8 (dayOffset 7, "yesterday" at the time of request) through Dec 31.
    // This makes some days have 2 toys. Ornaments/star remain on their original schedule.
    const toyStartDayOffset = 7; // Dec 8
    const toyEndDayOffset = CONFIG.ornamentDays; // Dec 31 (inclusive)
    const totalDays = toyEndDayOffset - toyStartDayOffset + 1;
    const base = Math.floor(files.length / totalDays);
    const extra = files.length % totalDays;

    const dayOffsets = Array.from({ length: totalDays }, (_, i) => toyStartDayOffset + i);
    const randDays = mulberry32(hashString(`toys-days-v2|${CONFIG.startYear}|${CONFIG.startMonth}|${CONFIG.startDay}|${toyStartDayOffset}`));
    for (let i = dayOffsets.length - 1; i > 0; i--) {
      const j = Math.floor(randDays() * (i + 1));
      [dayOffsets[i], dayOffsets[j]] = [dayOffsets[j], dayOffsets[i]];
    }
    const extraDays = new Set(dayOffsets.slice(0, extra));

    let idx = 0;
    for (let dayOffset = toyStartDayOffset; dayOffset <= toyEndDayOffset; dayOffset++) {
      const count = base + (extraDays.has(dayOffset) ? 1 : 0);
      for (let k = 0; k < count; k++) {
        const file = files[idx++];
        if (!file) break;
        toys.push({
          id: k === 0 ? `toy-${dayOffset + 1}` : `toy-${dayOffset + 1}-${k + 1}`,
          kind: 'toy',
          dayOffset,
          mediaDay: dayOffset + 1,
          revealDate: revealDate(dayOffset),
          file,
          url: `toys/${encodeURIComponent(file)}`,
          x: 0.5,
          y: 0.5,
          inBox: true,
          placedOnTree: false,
        });
      }
    }
    return toys;
  }

  function loadState() {
    const pos = loadJSON(STORAGE_KEYS.positions, {});
    const placedArr = loadJSON(STORAGE_KEYS.placed, null);
    const legacyPlaced = new Set(Array.isArray(placedArr) ? placedArr.map(String) : []);
    state.placed = new Set(legacyPlaced);

    const ornamentState = loadJSON(STORAGE_KEYS.ornaments, {});
    const ostate = (ornamentState && typeof ornamentState === 'object') ? ornamentState : {};
    const oPlaced = new Set(Array.isArray(ostate.placed) ? ostate.placed.map(String) : []);
    const oInBox = new Set(Array.isArray(ostate.inBox) ? ostate.inBox.map(String) : []);
    const oInPile = new Set(Array.isArray(ostate.inPile) ? ostate.inPile.map(String) : []);
    const hasOrnamentLocationState = Array.isArray(ostate.inBox) || Array.isArray(ostate.inPile) || Array.isArray(ostate.placed);

    for (const o of state.ornaments) {
      const p = pos[String(o.id)];
      if (p && typeof p.x === 'number' && typeof p.y === 'number') {
        o.x = p.x; o.y = p.y;
      }
      const id = String(o.id);
      const wasPlaced = hasOrnamentLocationState ? (oPlaced.has(id) || legacyPlaced.has(id)) : legacyPlaced.has(id);
      if (hasOrnamentLocationState) {
        o.placedOnTree = wasPlaced;
        o.inBox = !o.placedOnTree && oInBox.has(id);
        if (!o.placedOnTree && !o.inBox && !oInPile.has(id)) {
          // Default unlocked/unplaced ornaments to box (new flow).
          o.inBox = true;
        }
      } else {
        // Migrate old schema: placed stays placed, everything else goes to box.
        o.placedOnTree = wasPlaced;
        o.inBox = !o.placedOnTree;
      }
      if (o.placedOnTree) state.placed.add(id); else state.placed.delete(id);
    }

    // Toys: stored separately. New toys appear in the toy box by default.
    const toyState = loadJSON(STORAGE_KEYS.toys, {});
    if (toyState && typeof toyState === 'object') {
      const tpos = (toyState.pos && typeof toyState.pos === 'object') ? toyState.pos : {};
      const hidden = new Set(Array.isArray(toyState.hidden) ? toyState.hidden : []);
      const placed = new Set(Array.isArray(toyState.placed) ? toyState.placed : []);
      const inBox = new Set(Array.isArray(toyState.inBox) ? toyState.inBox : []);
      const inPile = new Set(Array.isArray(toyState.inPile) ? toyState.inPile : []);
      const hasLocationState = Array.isArray(toyState.inBox) || Array.isArray(toyState.inPile);
      for (const t of state.toys) {
        const p = tpos[String(t.id)];
        if (p && typeof p.x === 'number' && typeof p.y === 'number') { t.x = p.x; t.y = p.y; }
        const id = String(t.id);
        const wasPlaced = placed.has(id);
        if (hasLocationState) {
          t.placedOnTree = wasPlaced || placed.has(id);
          t.inBox = !t.placedOnTree && inBox.has(id);
          // if neither placed nor inBox, treat as in pile (e.g. was taken out before)
          // but default missing entries for visible toys to box only when no explicit pile marker exists
          if (!t.placedOnTree && !t.inBox && !inPile.has(id)) {
            t.inBox = true;
          }
        } else {
          // Migrate old schema: unplaced toys now live in the toy box.
          t.placedOnTree = wasPlaced;
          t.inBox = !t.placedOnTree;
        }
        t.hidden = false;
      }
    }
    state.muted = !!loadJSON(STORAGE_KEYS.muted, false);

    const garland = loadJSON(STORAGE_KEYS.garland, null);
    if (garland && typeof garland === 'object') {
      state.garland.enabled = garland.enabled !== false;
      if (typeof garland.color === 'string' && GARLAND_COLORS[garland.color]) {
        state.garland.color = garland.color;
      }
    }
    const sparkles = loadJSON(STORAGE_KEYS.sparkles, null);
    if (typeof sparkles === 'boolean') state.sparklesEnabled = sparkles;
  }

  function savePositions() {
    const pos = {};
    for (const o of state.ornaments) pos[String(o.id)] = { x: o.x, y: o.y };
    saveJSON(STORAGE_KEYS.positions, pos);
  }
  function savePlaced() {
    const placed = [];
    const inBox = [];
    const inPile = [];
    for (const o of state.ornaments) {
      const id = String(o.id);
      const isOnTree = !!o.placedOnTree || state.placed.has(id);
      if (isOnTree) {
        placed.push(id);
        state.placed.add(id);
        o.placedOnTree = true;
        o.inBox = false;
      } else if (o.inBox) {
        inBox.push(id);
        state.placed.delete(id);
      } else {
        inPile.push(id);
        state.placed.delete(id);
      }
    }
    saveJSON(STORAGE_KEYS.placed, placed); // legacy/back-compat
    saveJSON(STORAGE_KEYS.ornaments, { placed, inBox, inPile });
  }
  function saveMuted() { saveJSON(STORAGE_KEYS.muted, state.muted); }
  function saveGarland() { saveJSON(STORAGE_KEYS.garland, state.garland); }
  function saveSparkles() { saveJSON(STORAGE_KEYS.sparkles, state.sparklesEnabled); }
  function saveToys() {
    const pos = {};
    const hidden = [];
    const placed = [];
    const inBox = [];
    const inPile = [];
    for (const t of state.toys) {
      const id = String(t.id);
      pos[id] = { x: t.x, y: t.y };
      if (t.hidden) hidden.push(id);
      if (t.placedOnTree) placed.push(id);
      if (t.inBox) inBox.push(id);
      if (!t.placedOnTree && !t.inBox) inPile.push(id);
    }
    saveJSON(STORAGE_KEYS.toys, { pos, hidden, placed, inBox, inPile });
  }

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

  function isPlaced(id) { return state.placed.has(String(id)); }
  function setPlaced(id, val) {
    const sid = String(id);
    const o = state.ornaments.find(x => String(x.id) === sid);
    if (val) {
      state.placed.add(sid);
      if (o) { o.placedOnTree = true; o.inBox = false; }
    } else {
      state.placed.delete(sid);
      if (o) { o.placedOnTree = false; /* leave inBox as-is; caller decides */ }
    }
    savePlaced();
  }

  function unlockedOrnaments() { return state.ornaments.filter(o => isUnlocked(o.revealDate)); }
  function placedOrnaments() { return unlockedOrnaments().filter(o => isPlaced(o.id) && !o.inBox); }
  function pileOrnaments() { return unlockedOrnaments().filter(o => !isPlaced(o.id) && !o.inBox); }
  function boxOrnaments() {
    return unlockedOrnaments()
      .filter(o => !!o.inBox && !isPlaced(o.id))
      .sort((a,b) => (a.dayOffset - b.dayOffset) || String(a.id).localeCompare(String(b.id)));
  }

  function isToyVisible(t) {
    // Show toys only starting from the current day onward (do not show toys for previous days).
    // One toy per day, random order/no repeats.
    // Preview helper: ?allToys=1 shows all toys for testing.
    if (isPreviewAll()) return true;
    const off = currentDayOffset();
    if (off < 0) return false;
    // If the advent window is fully in the past (e.g. test year), show all toys for preview/testing.
    if (off >= CONFIG.ornamentDays) return true;
    // During the advent window: show only the current day's toy (no previous days; future days appear when current).
    return t.dayOffset === off;
  }
  function visibleToys() { return state.toys.filter(isToyVisible); }
  function boxToys() {
    // Toys available for the current day(s) that are stored in the box.
    return visibleToys()
      .filter(t => !!t.inBox && !t.placedOnTree)
      .sort((a,b) => (a.dayOffset - b.dayOffset) || String(a.id).localeCompare(String(b.id)));
  }
  function placedToys() { return visibleToys().filter(t => !!t.placedOnTree && !t.inBox); }
  function pileToys() { return visibleToys().filter(t => !t.placedOnTree && !t.inBox); }

  function allPileItems() {
    // Ornaments and toys that were taken out of the box (pile), left of the tree.
    const ornaments = pileOrnaments()
      .map(o => ({ kind: 'ornament', sort: o.dayOffset, item: o }));
    const toys = pileToys().map(t => ({ kind: 'toy', sort: 100 + t.dayOffset, item: t }));
    return ornaments.concat(toys).sort((a,b) => (a.sort - b.sort) || String(a.item.id).localeCompare(String(b.item.id)));
  }

  function getBoxItems() {
    const ornaments = boxOrnaments().map(o => ({ kind: 'ornament', sort: o.dayOffset, item: o }));
    const toys = boxToys().map(t => ({ kind: 'toy', sort: 100 + t.dayOffset, item: t }));
    return ornaments.concat(toys).sort((a,b) => (a.sort - b.sort) || String(a.item.id).localeCompare(String(b.item.id)));
  }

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
    el.dataset.kind = 'ornament';
    el.dataset.star = o.isStar ? '1' : '0';
    if (opts.inPile) el.type = 'button';
    if (!o.isStar) el.style.setProperty('--tilt', ornamentTilt(o.id) + 'deg');

    if (o.isStar) {
      // Soft shimmering aura around the whole star (all edges)
      const aura = document.createElement('div');
      aura.className = 'star-aura';
      el.appendChild(aura);

      const star = document.createElement('div');
      star.className = 'star-shape';

      const unlocked = isUnlocked(o.revealDate);
      const items = state.mediaByDay[o.mediaDay] || [];
      const thumb = items[0];
      // Do not reveal photos/videos for unopened items.
      if (thumb && unlocked) {
        if (thumb.kind === 'image') {
          const img = document.createElement('img');
          img.className = 'star-media';
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.src = thumb.url;
          star.appendChild(img);
        } else {
          const vid = document.createElement('video');
          vid.className = 'star-media star-media-video';
          vid.muted = true;
          vid.defaultMuted = true;
          vid.playsInline = true;
          vid.preload = 'metadata';
          vid.src = thumb.url + '#t=0.1';
          star.appendChild(vid);
          const badge = document.createElement('div');
          badge.className = 'star-play-badge';
          badge.textContent = '▶';
          star.appendChild(badge);
        }
      }

      const shine = document.createElement('div');
      shine.className = 'star-shine';
      star.appendChild(shine);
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
    // Tap opens via pointerup in attachPointerDrag; click is a fallback only.
    el.addEventListener('click', (e) => {
      if (el.dataset.dragging === '1') return; // suppress click after drag
      if (Date.now() - lastDragEndAt < 450) return; // already handled on pointerup
      e.preventDefault();
      handleOrnamentTap(o);
    });
    attachPointerDrag(el, o, { fromPile: !!opts.inPile, kind: 'ornament' });

    return el;
  }

  function toyTilt(id) {
    const n = Number(String(id).replace(/\D/g,'')) || 1;
    const x = Math.sin(n * 91.7) * 43758.5453;
    const frac = x - Math.floor(x);
    return (frac * 16 - 8).toFixed(2);
  }

  function makeToyEl(t, opts = {}) {
    const el = document.createElement(opts.inPile ? 'button' : 'div');
    el.className = `ornament toy ${opts.inPile ? 'in-pile' : 'placed'}`;
    el.dataset.id = String(t.id);
    el.dataset.kind = 'toy';
    if (opts.inPile) el.type = 'button';
    el.style.setProperty('--tilt', toyTilt(t.id) + 'deg');

    const img = document.createElement('img');
    img.className = 'toy-img';
    img.src = t.url;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    el.appendChild(img);

    // Tap opens preview (same overlay as photos). Drag works via pointer handlers.
    el.addEventListener('click', (e) => {
      if (el.dataset.dragging === '1') return;
      if (Date.now() - lastDragEndAt < 450) return;
      e.preventDefault();
      openToy(t);
    });
    attachPointerDrag(el, t, { fromPile: !!opts.inPile, kind: 'toy' });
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
    for (const t of placedToys()) {
      const el = makeToyEl(t, { inPile: false });
      positionPlacedElement(el, t);
      placedLayer.appendChild(el);
    }
  }

  function pileSlot(index, total, pileWidth, pileHeight, pileRect) {
    // Only currently draggable items are shown; keep them in a compact cluster near the bottom.
    const slotSize = 56; // fits 57px toys (1.5x) and ornaments
    const minX = 34;
    const maxX = Math.max(minX, pileWidth - 34);
    // Keep left-side pile clear of the toy box overlap zone.
    // (Toy box sits bottom-right; when many items appear in preview, rows would otherwise go under it.)
    let avoidRight = 0;
    if (toyBoxBtn && pileRect) {
      const boxR = toyBoxBtn.getBoundingClientRect();
      const overlap = (pileRect.left + pileWidth) - (boxR.left - 10);
      if (overlap > 0) avoidRight = overlap + 28; // extra safety margin
    } else {
      avoidRight = Math.max(110, Math.min(180, pileWidth * 0.36));
    }
    const usableMaxX = Math.max(minX, maxX - avoidRight);
    const usableW = Math.max(40, usableMaxX - minX);
    const maxCols = Math.max(1, Math.floor((usableW + 8) / slotSize));
    const cols = Math.max(1, Math.min(total, maxCols));
    const rows = Math.ceil(total / cols);
    const col = index % cols;
    const row = Math.floor(index / cols); // 0 = top row within the pile
    const x = cols === 1 ? (minX + usableW / 2) : minX + (col * usableW / (cols - 1));
    const rowH = slotSize;
    const bottomY = pileHeight - 28;
    const y = bottomY - ((rows - 1 - row) * rowH);
    return { x, y };
  }


  function overlapsRect(a, b, margin = 0) {
    return !(
      a.right < b.left - margin ||
      a.left > b.right + margin ||
      a.bottom < b.top - margin ||
      a.top > b.bottom + margin
    );
  }

  function sweepPileItemsUnderBox() {
    if (!toyBoxBtn || !pile) return false;
    const boxR = toyBoxBtn.getBoundingClientRect();
    if (!boxR.width || !boxR.height) return false;
    let changed = false;
    const children = Array.from(pile.children);
    for (const el of children) {
      const id = el.dataset.id;
      const kind = el.dataset.kind;
      if (!id || !kind) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (!overlapsRect(r, boxR, 8)) continue;
      if (kind === 'toy') {
        const t = state.toys.find(x => String(x.id) === String(id));
        if (t && !t.placedOnTree && !t.inBox) {
          t.placedOnTree = false; t.inBox = true; t.hidden = false; changed = true;
        }
      } else {
        const o = state.ornaments.find(x => String(x.id) === String(id));
        if (o && !o.placedOnTree && !o.inBox) {
          o.placedOnTree = false; o.inBox = true; state.placed.delete(String(o.id)); changed = true;
        }
      }
    }
    if (changed) { saveToys(); savePlaced(); }
    return changed;
  }

  function renderPile() {
    pile.innerHTML = '';
    // Only unplaced ornament items that can be dragged now (unlocked).
    // Toys now live in the toy box and appear on the left only after being taken out.
    let items = allPileItems();

    const pileRect = pile.getBoundingClientRect();
    const pileWidth = pileRect.width || pile.clientWidth || 260;
    const pileHeight = pileRect.height || pile.clientHeight || 120;

    // Safety net: if any pile item would end up under the toy box (e.g. iPhone layout overlap),
    // auto-return it to the box so it never becomes unreachable.
    const boxR = toyBoxBtn ? toyBoxBtn.getBoundingClientRect() : null;
    let changed = false;
    const kept = [];
    items.forEach((entry, i) => {
      const slot = pileSlot(i, items.length, pileWidth, pileHeight, pileRect);
      entry._slot = slot;
      if (boxR && boxR.width && boxR.height) {
        const centerX = pileRect.left + slot.x;
        const centerY = pileRect.top + slot.y;
        const size = entry.kind === 'toy' ? 57 : (entry.item && entry.item.isStar ? 58 : 38);
        const half = size / 2;
        const margin = 12;
        const overlapsBox = !(
          centerX + half < boxR.left - margin ||
          centerX - half > boxR.right + margin ||
          centerY + half < boxR.top - margin ||
          centerY - half > boxR.bottom + margin
        );
        if (overlapsBox) {
          if (entry.kind === 'toy') {
            const t = entry.item;
            t.placedOnTree = false; t.inBox = true; t.hidden = false;
          } else {
            const o = entry.item;
            o.placedOnTree = false; o.inBox = true; state.placed.delete(String(o.id));
          }
          changed = true;
          return;
        }
      }
      kept.push(entry);
    });

    if (changed) {
      saveToys();
      savePlaced();
      // Recompute layout for remaining items so they compact into safe space.
      items = allPileItems();
      pile.innerHTML = '';
      items.forEach((entry, i) => {
        const slot = pileSlot(i, items.length, pileWidth, pileHeight, pileRect);
        const el = entry.kind === 'toy'
          ? makeToyEl(entry.item, { inPile: true })
          : makeOrnamentEl(entry.item, { inPile: true });
        el.style.left = slot.x + 'px';
        el.style.top = slot.y + 'px';
        el.style.zIndex = String(1000 - i);
        pile.appendChild(el);
      });
      if (toyBoxOverlay && toyBoxOverlay.classList.contains('show')) renderToyBox();
      if (!renderPile._sweeping) {
        renderPile._sweeping = true;
        requestAnimationFrame(() => {
          renderPile._sweeping = false;
          if (sweepPileItemsUnderBox()) renderAll();
        });
      }
      return;
    }

    kept.forEach((entry, i) => {
      const slot = entry._slot || pileSlot(i, kept.length, pileWidth, pileHeight, pileRect);
      const el = entry.kind === 'toy'
        ? makeToyEl(entry.item, { inPile: true })
        : makeOrnamentEl(entry.item, { inPile: true });
      el.style.left = slot.x + 'px';
      el.style.top = slot.y + 'px';
      el.style.zIndex = String(1000 - i);
      pile.appendChild(el);
    });

    // Final DOM-rect sweep (handles iOS layout shifts/font settling).
    if (!renderPile._sweeping) {
      renderPile._sweeping = true;
      requestAnimationFrame(() => {
        renderPile._sweeping = false;
        if (sweepPileItemsUnderBox()) renderAll();
      });
    }
  }

  function renderAll() {
    if (state.draggingId != null) return;
    layoutTreeDecor();
    renderPlaced();
    renderPile();
    syncMusicButton();
    if (toyBoxOverlay && toyBoxOverlay.classList.contains('show')) renderToyBox();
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

  function startDrag(e, el, item, fromPile, kind) {
    if (activeDrag) return;
    activeDrag = {
      el, item, kind, fromPile,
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

  function setToyBoxDropHover(on) {
    if (!toyBoxBtn) return;
    toyBoxBtn.classList.toggle('drop-hover', !!on);
  }

  function onDragMove(e) {
    const d = activeDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;

    if (!d.dragging) {
      if (Math.hypot(dx, dy) < 5) return;
      d.dragging = true;
      state.draggingId = d.item.id;
      d.el.dataset.dragging = '1';
      d.el.classList.add('dragging');
      const r = d.el.getBoundingClientRect();
      d.offsetX = e.clientX - (r.left + r.width / 2);
      d.offsetY = e.clientY - (r.top + r.height / 2);
      // Float the item above everything while dragging.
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
    if (toyBoxBtn) {
      const r = toyBoxBtn.getBoundingClientRect();
      const over = e.clientX >= r.left - 8 && e.clientX <= r.right + 8 && e.clientY >= r.top - 8 && e.clientY <= r.bottom + 8;
      setToyBoxDropHover(over);
    }
    if (e.cancelable) e.preventDefault();
  }

  function onDragEnd(e) {
    const d = activeDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    activeDrag = null;
    removeDragListeners();
    setToyBoxDropHover(false);

    if (!d.dragging) {
      // Plain tap: handle it here directly (click is unreliable in some iOS/Telegram cases).
      // Set lastDragEndAt so the follow-up synthetic click doesn't double-open.
      if (e.type !== 'pointercancel') {
        lastDragEndAt = Date.now();
        if (d.kind === 'ornament') handleOrnamentTap(d.item);
        else if (d.kind === 'toy') openToy(d.item);
      }
      return;
    }

    lastDragEndAt = Date.now();
    d.el.classList.remove('dragging');
    d.el.dataset.dragging = '0';
    if (d.movedToBody) d.el.remove();

    if (e.type !== 'pointercancel') {
      const x = e.clientX;
      const y = e.clientY;
      const treeR = getTreeRect();
      const pad = 24;
      const overTree =
        x >= treeR.left - pad && x <= treeR.right + pad &&
        y >= treeR.top - pad && y <= treeR.bottom + pad;

      const boxR = toyBoxBtn ? toyBoxBtn.getBoundingClientRect() : null;
      const overToyBox = !!(boxR &&
        x >= boxR.left - 8 && x <= boxR.right + 8 &&
        y >= boxR.top - 8 && y <= boxR.bottom + 8);

      if (overToyBox) {
        d.item.placedOnTree = false;
        d.item.inBox = true;
        d.item.hidden = false;
        if (d.kind === 'toy') {
          saveToys();
        } else {
          state.placed.delete(String(d.item.id));
          d.item.inBox = true;
          savePlaced();
          savePositions();
        }
        setToyBoxDropHover(false);
      } else if (overTree) {
        // Save by item center (where the user sees it while dragging).
        const centerX = x - d.offsetX;
        const centerY = y - d.offsetY;
        d.item.x = clamp((centerX - treeR.left) / treeR.width, 0.08, 0.92);
        d.item.y = clamp((centerY - treeR.top) / treeR.height, 0.08, 0.94);
        if (d.kind === 'toy') {
          d.item.placedOnTree = true;
          d.item.inBox = false;
          d.item.hidden = false;
          saveToys();
        } else {
          d.item.placedOnTree = true;
          d.item.inBox = false;
          setPlaced(d.item.id, true);
          savePositions();
        }
      } else {
        // Dropped outside the tree: return to pile / left side.
        if (d.kind === 'toy') {
          d.item.placedOnTree = false;
          d.item.inBox = false;
          d.item.hidden = false;
          saveToys();
        } else {
          d.item.placedOnTree = false;
          d.item.inBox = false;
          setPlaced(d.item.id, false);
          savePositions();
        }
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
    setToyBoxDropHover(false);
    renderAll();
  }

  function attachPointerDrag(el, item, { fromPile, kind }) {
    el.addEventListener('pointerdown', (e) => {
      if (kind === 'ornament' && !isUnlocked(item.revealDate)) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (activeDrag) return; // only one drag at a time
      startDrag(e, el, item, fromPile, kind);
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
    overlay.classList.remove('toy-preview');
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');
    renderSlide();
    playEffectForOrnament(o.mediaDay);
  }

  function closeOrnament() {
    if (!overlay.classList.contains('show')) return;
    overlay.classList.remove('show', 'toy-preview');
    overlay.setAttribute('aria-hidden', 'true');
    clearSlideMedia();
    state.selected = null;
    stopEffectAndResumeBg();
  }

  function getToyBoxPages() {
    const items = getBoxItems();
    const pages = [];
    for (let i = 0; i < items.length; i += TOYBOX_PAGE_SIZE) pages.push(items.slice(i, i + TOYBOX_PAGE_SIZE));
    if (pages.length === 0) pages.push([]);
    return pages;
  }

  function makeOrnamentPreviewEl(o) {
    const el = document.createElement('div');
    el.className = `ornament box-preview ${o.isStar ? 'star' : ''} in-pile`;
    if (!o.isStar) el.style.setProperty('--tilt', '0deg');

    if (o.isStar) {
      const aura = document.createElement('div');
      aura.className = 'star-aura';
      el.appendChild(aura);

      const star = document.createElement('div');
      star.className = 'star-shape';
      const items = state.mediaByDay[o.mediaDay] || [];
      const thumb = items[0];
      if (thumb) {
        if (thumb.kind === 'image') {
          const img = document.createElement('img');
          img.className = 'star-media';
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.src = thumb.url;
          star.appendChild(img);
        } else {
          const vid = document.createElement('video');
          vid.className = 'star-media star-media-video';
          vid.muted = true;
          vid.defaultMuted = true;
          vid.playsInline = true;
          vid.preload = 'metadata';
          vid.src = thumb.url + '#t=0.1';
          star.appendChild(vid);
          const badge = document.createElement('div');
          badge.className = 'star-play-badge';
          badge.textContent = '▶';
          star.appendChild(badge);
        }
      }
      const shine = document.createElement('div');
      shine.className = 'star-shine';
      star.appendChild(shine);
      el.appendChild(star);
    } else {
      const cap = document.createElement('div');
      cap.className = 'cap';
      const ball = document.createElement('div');
      ball.className = 'ball';
      ball.style.background = ornamentGradient(o.id);

      const items = state.mediaByDay[o.mediaDay] || [];
      const thumb = items[0];
      if (thumb) {
        if (thumb.kind === 'image') {
          const img = document.createElement('img');
          img.className = 'thumb';
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.src = thumb.url;
          ball.appendChild(img);
        } else {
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
    return el;
  }

  function renderToyBox() {
    if (!toyBoxGrid) return;
    const pages = getToyBoxPages();
    state.toyBoxPage = clamp(state.toyBoxPage, 0, pages.length - 1);
    const pageItems = pages[state.toyBoxPage] || [];
    toyBoxGrid.innerHTML = '';

    for (let i = 0; i < TOYBOX_PAGE_SIZE; i++) {
      const cell = document.createElement('div');
      cell.className = 'toybox-cell';
      const entry = pageItems[i];
      if (entry) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toybox-item' + (entry.kind === 'ornament' ? ' is-ornament' : ' is-toy');
        btn.title = 'Вынуть из коробки';

        if (entry.kind === 'ornament') {
          btn.appendChild(makeOrnamentPreviewEl(entry.item));
        } else {
          const img = document.createElement('img');
          img.src = entry.item.url;
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          btn.appendChild(img);
        }

        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          takeItemFromBox(entry.kind, entry.item.id);
        });
        cell.appendChild(btn);
      }
      toyBoxGrid.appendChild(cell);
    }

    if (toyBoxPageLabel) toyBoxPageLabel.textContent = `${state.toyBoxPage + 1} / ${pages.length}`;
    if (toyBoxPrev) toyBoxPrev.disabled = state.toyBoxPage <= 0;
    if (toyBoxNext) toyBoxNext.disabled = state.toyBoxPage >= pages.length - 1;
  }

  function openToyBox() {
    if (!toyBoxOverlay) return;
    renderToyBox();
    toyBoxOverlay.classList.add('show');
    toyBoxOverlay.setAttribute('aria-hidden', 'false');
  }

  function closeToyBox() {
    if (!toyBoxOverlay || !toyBoxOverlay.classList.contains('show')) return;
    toyBoxOverlay.classList.remove('show');
    toyBoxOverlay.setAttribute('aria-hidden', 'true');
  }

  function takeItemFromBox(kind, id) {
    if (kind === 'toy') {
      const t = state.toys.find(x => String(x.id) === String(id));
      if (!t) return;
      t.inBox = false;
      t.placedOnTree = false;
      t.hidden = false;
      saveToys();
    } else {
      const o = state.ornaments.find(x => String(x.id) === String(id));
      if (!o) return;
      if (!isUnlocked(o.revealDate)) return;
      o.inBox = false;
      o.placedOnTree = false;
      state.placed.delete(String(o.id));
      savePlaced();
      savePositions();
    }
    renderAll();
    renderToyBox();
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

  function openToy(t) {
    state.selected = { type: 'toy', item: t };
    state.slideIndex = 0;
    overlayCaption.innerHTML = '';
    overlay.classList.add('show', 'toy-preview');
    overlay.setAttribute('aria-hidden', 'false');
    renderSlide();
  }

  function currentMediaItems() {
    if (!state.selected) return [];
    if (state.selected.type === 'ornament') {
      return state.mediaByDay[state.selected.item.mediaDay] || [];
    }
    if (state.selected.type === 'toy') {
      return [{ kind: 'image', url: state.selected.item.url, file: state.selected.item.file }];
    }
    return [];
  }

  function renderSlide() {
    stopSlideTimer();
    overlayDots.innerHTML = '';
    const items = currentMediaItems();
    const previous = Array.from(overlaySlide.querySelectorAll('.media-frame'));

    const fadeOutPrevious = () => {
      for (const old of previous) {
        old.style.transition = 'opacity 1.2s ease-in-out';
        old.style.opacity = '1';
        void old.offsetWidth;
        old.style.opacity = '0';
        old.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
        setTimeout(() => old.remove(), 1300);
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
    frame.className = 'media-frame';
    // IMPORTANT: keep first slide visible; hide only when crossfading.
    if (previous.length) frame.style.opacity = '0';

    const reveal = () => {
      if (!frame.isConnected) return;
      if (previous.length) {
        frame.style.transition = 'opacity 1.2s ease-in-out';
        frame.style.opacity = '0';
        void frame.offsetWidth;
        frame.style.opacity = '1';
        fadeOutPrevious();
      }
    };

    if (item.kind === 'image') {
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
      Promise.race([ready, new Promise(r => setTimeout(r, 800))]).then(() => setTimeout(reveal, 30));

      if (items.length > 1) {
        state.slideTimer = setTimeout(() => {
          state.slideIndex = (state.slideIndex + 1) % items.length;
          renderSlide();
        }, CONFIG.photoIntervalMs);
      }
    } else {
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
      vid.loop = items.length <= 1;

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

      if (previous.length) {
        let revealed = false;
        const revealOnce = () => { if (revealed) return; revealed = true; reveal(); };
        vid.addEventListener('loadeddata', revealOnce, { once: true });
        setTimeout(revealOnce, 250);
      }
      vid.play().catch(() => {});
      bg.play().catch(() => {});
    }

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
  const GARLAND_COLORS = {
    warm:  ['#FFD86A'],
    red:   ['#FF5E6E'],
    blue:  ['#6EC8FF'],
    green: ['#66E3A0'],
    pink:  ['#FF8FD1'],
    multi: ['#FF5E6E', '#FFD86A', '#7DFFB2', '#6EC8FF', '#D6A3FF', '#FF9FD8', '#FFB86B'],
  };

  function bulbColor(mode, index) {
    const palette = GARLAND_COLORS[mode] || GARLAND_COLORS.multi;
    return palette[index % palette.length];
  }

  function hexToRgba(hex, alpha) {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const n = parseInt(full, 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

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

    // Original sparkles, but scattered chaotically over the tree area (deterministic).
    if (state.sparklesEnabled) {
      const sparkleCount = 28;
      for (let i = 0; i < sparkleCount; i++) {
        // deterministic pseudo-random positions (stable across renders)
        const rx = (Math.sin(i * 12.9898 + 1.3) * 43758.5453) % 1;
        const ry = (Math.sin(i * 78.233 + 4.1) * 43758.5453) % 1;
        const r1 = Math.abs(rx);
        const r2 = Math.abs(ry);
        // keep sparkles mostly within a tree-like silhouette (wider near bottom)
        const y = 0.18 + r2 * 0.68; // 18%..86% of tree height
        const halfWidth = 0.10 + (y - 0.16) * 0.42; // narrow top, wider bottom
        const x = 0.5 + (r1 - 0.5) * 2 * halfWidth;

        const el = document.createElement('div');
        el.className = 'sparkle';
        el.textContent = '✨';
        el.style.left = (x * 100) + '%';
        el.style.top = (y * 100) + '%';
        el.style.animationDelay = ((i * 0.17) % 1.8).toFixed(2) + 's';
        el.style.opacity = (0.35 + (i % 5) * 0.12).toFixed(2);
        const size = 7 + (i % 4) * 2;
        el.style.fontSize = size + 'px';
        container.appendChild(el);
      }
    }

    // Color garland bulbs (toggleable)
    if (!state.garland.enabled) return;

    let id = 0;
    for (const row of rows) {
      for (let i = 0; i < row.count; i++) {
        const t = row.count > 1 ? i / (row.count - 1) : 0.5;
        const x = 0.5 - row.width / 2 + t * row.width;
        const arc = Math.sin(t * Math.PI) * 0.015;
        const y = row.y + arc;
        const color = bulbColor(state.garland.color, id);

        const el = document.createElement('div');
        el.className = 'light';
        el.style.left = (x * 100) + '%';
        el.style.top = (y * 100) + '%';
        el.style.setProperty('--bulb', color);
        el.style.setProperty('--bulb-glow', hexToRgba(color, 0.9));
        el.style.setProperty('--bulb-glow2', hexToRgba(color, 0.35));
        el.style.animationDelay = (((id * 37) % 20) * 0.07).toFixed(2) + 's';
        // slight natural variation
        const dur = 1.15 + ((id * 13) % 7) * 0.12;
        el.style.animationDuration = dur.toFixed(2) + 's';
        container.appendChild(el);
        id++;
      }
    }
  }

  function syncGarlandControls() {
    const toggle = $('lightsToggle');
    const sparklesToggle = $('sparklesToggle');
    const colors = $('lightsColors');
    if (toggle) toggle.checked = !!state.garland.enabled;
    if (sparklesToggle) sparklesToggle.checked = !!state.sparklesEnabled;
    if (colors) {
      colors.classList.toggle('disabled', !state.garland.enabled);
      colors.querySelectorAll('.color-dot').forEach(btn => {
        const active = btn.dataset.color === state.garland.color;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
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

    const lightsToggle = $('lightsToggle');
    const sparklesToggle = $('sparklesToggle');
    const lightsColors = $('lightsColors');
    if (lightsToggle) {
      lightsToggle.addEventListener('change', () => {
        state.garland.enabled = !!lightsToggle.checked;
        saveGarland();
        syncGarlandControls();
        renderLights();
      });
    }
    if (sparklesToggle) {
      sparklesToggle.addEventListener('change', () => {
        state.sparklesEnabled = !!sparklesToggle.checked;
        saveSparkles();
        syncGarlandControls();
        renderLights();
      });
    }
    if (lightsColors) {
      lightsColors.addEventListener('click', (e) => {
        const btn = e.target.closest('.color-dot');
        if (!btn) return;
        const color = btn.dataset.color;
        if (!color || !GARLAND_COLORS[color]) return;
        state.garland.color = color;
        // choosing a color turns garland on
        state.garland.enabled = true;
        saveGarland();
        syncGarlandControls();
        renderLights();
      });
    }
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

    if (toyBoxBtn) {
      toyBoxBtn.addEventListener('click', (e) => { e.preventDefault(); unlockAudio(); openToyBox(); });
    }
    if (toyBoxBackdrop) toyBoxBackdrop.addEventListener('click', closeToyBox);
    if (toyBoxClose) toyBoxClose.addEventListener('click', (e) => { e.preventDefault(); closeToyBox(); });
    if (toyBoxPrev) toyBoxPrev.addEventListener('click', (e) => { e.preventDefault(); state.toyBoxPage = Math.max(0, state.toyBoxPage - 1); renderToyBox(); });
    if (toyBoxNext) toyBoxNext.addEventListener('click', (e) => { e.preventDefault(); state.toyBoxPage += 1; renderToyBox(); });

    overlayBackdrop.addEventListener('click', closeOrnament);
    overlayClose.addEventListener('click', (e) => { e.preventDefault(); closeOrnament(); });
    giftBackdrop.addEventListener('click', closeGift);
    giftClose.addEventListener('click', (e) => { e.preventDefault(); closeGift(); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeOrnament(); closeGift(); closeToyBox(); }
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
  function initTelegramMiniApp() {
    // Prevent page/sheet pull in Telegram WebView (the "whole app moves down" issue).
    document.addEventListener('touchmove', (e) => {
      // allow nothing to scroll; the UI is fixed/canvas-based
      e.preventDefault();
    }, { passive: false });

    // Load Telegram WebApp SDK only when inside Telegram (safe no-op in browsers).
    const inTelegram = /Telegram/i.test(navigator.userAgent || '');
    if (!inTelegram && !(window.Telegram && window.Telegram.WebApp)) return;

    const apply = () => {
      try {
        const tg = window.Telegram && window.Telegram.WebApp;
        if (!tg) return;
        tg.ready();
        if (typeof tg.expand === 'function') tg.expand();
        // Request fullscreen when supported (newer Telegram clients)
        if (typeof tg.requestFullscreen === 'function') {
          try { tg.requestFullscreen(); } catch (_) {}
        }
        if (typeof tg.disableVerticalSwipes === 'function') {
          try { tg.disableVerticalSwipes(); } catch (_) {}
        }
        const syncViewport = () => {
          const h = tg.viewportStableHeight || tg.viewportHeight;
          if (h) document.documentElement.style.setProperty('--tg-viewport-h', h + 'px');
        };
        syncViewport();
        if (typeof tg.onEvent === 'function') {
          tg.onEvent('viewportChanged', syncViewport);
          tg.onEvent('fullscreenChanged', syncViewport);
        }
      } catch (_) {}
    };

    if (window.Telegram && window.Telegram.WebApp) { apply(); return; }

    // Load SDK asynchronously (never block page load in normal browsers).
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.async = true;
    script.onload = () => { apply(); };
    document.head.appendChild(script);

    // Some clients require a user gesture for fullscreen.
    const once = () => {
      try {
        const tg = window.Telegram && window.Telegram.WebApp;
        if (tg && typeof tg.requestFullscreen === 'function' && !tg.isFullscreen) tg.requestFullscreen();
      } catch (_) {}
      window.removeEventListener('pointerdown', once, true);
      window.removeEventListener('touchstart', once, true);
    };
    window.addEventListener('pointerdown', once, true);
    window.addEventListener('touchstart', once, true);
  }

  async function init() {
    initTelegramMiniApp();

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
    state.toys = buildToys();
    loadState();
    // refresh captions on ornaments (in case loaded after defaults)
    for (const o of state.ornaments) {
      o.caption = o.isStar ? (captionFor(100) || '') : (captionFor(o.dayOffset + 1) || '');
      o.revealDate = revealDate(o.dayOffset); // keep in sync with config
    }
    for (const t of state.toys) {
      t.revealDate = revealDate(t.dayOffset);
    }

    renderLights();
    syncGarlandControls();
    wireEvents();
    renderAll();
    syncGiftLock();
    startSnow();
    // extra layout passes (image/fonts/layout settle)
    requestAnimationFrame(() => { layoutTreeDecor(); renderAll(); });
    setTimeout(() => { layoutTreeDecor(); renderAll(); }, 150);
    setTimeout(() => { layoutTreeDecor(); renderAll(); }, 600);
    setTimeout(() => { layoutTreeDecor(); renderAll(); }, 1500);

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
