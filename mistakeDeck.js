/* Personal Blunder Puzzle Deck ("My Mistakes") with FSRS-6 Spaced Repetition.
   Dependency-free browser (window.MistakeDeck) and Node (module.exports) module. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.MistakeDeck = api;
  if (typeof window !== 'undefined' && window) window.MistakeDeck = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STORAGE_KEY = 'tempo_mistake_puzzles_v1';
  const STATS_KEY = 'tempo_mistake_stats_v1';
  const DAY_MS = 86400000;
  const BOX_DAYS = Object.freeze({ 1: 0, 2: 1, 3: 3, 4: 7 });

  // Standard FSRS-6 default parameters (21 weights) targeting 90% recall retention.
  const FSRS_W = Object.freeze([
    0.212, 1.2931, 2.3065, 8.2956,
    6.4133, 0.8334, 3.0194, 0.001,
    1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483,
    0.6014, 1.8729,
    0.5425, 0.0912, 0.0658, 0.1542
  ]);
  const FSRS_RETENTION = 0.9;
  const FSRS_DECAY = -FSRS_W[20];
  const FSRS_FACTOR = Math.pow(0.9, 1 / FSRS_DECAY) - 1;
  const EASY_SOLVE_MS = 8000;

  const DEFAULT_STATS = Object.freeze({
    totalAttempts: 0,
    totalSolved: 0,
    streak: 0,
    bestStreak: 0,
  });

  let memPuzzles = [];
  let memStats = { ...DEFAULT_STATS };
  let memPuzzlesDirty = false;
  let memStatsDirty = false;
  let lastStoreRef = null;

  function clamp(x, a, b) {
    return x < a ? a : x > b ? b : x;
  }

  function validNow(nowMs) {
    return typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  }

  function clampBox(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 1;
    const i = Math.round(n);
    return i < 1 ? 1 : i > 4 ? 4 : i;
  }

  /* ---------- FSRS-6 core math ---------- */
  function fsrsInitDifficulty(grade) {
    return clamp(FSRS_W[4] - Math.exp(FSRS_W[5] * (grade - 1)) + 1, 1, 10);
  }

  function fsrsNextDifficulty(d, grade) {
    const deltaD = -FSRS_W[6] * (grade - 3);
    const linear = d + (deltaD * (10 - d)) / 9;
    const d0Easy = fsrsInitDifficulty(4);
    return clamp(FSRS_W[7] * d0Easy + (1 - FSRS_W[7]) * linear, 1, 10);
  }

  function fsrsRetrievability(elapsedDays, stability) {
    if (!Number.isFinite(stability) || stability <= 0) return 0;
    const t = Math.max(0, elapsedDays);
    return Math.pow(1 + (FSRS_FACTOR * t) / stability, FSRS_DECAY);
  }

  function fsrsIntervalDays(stability, desiredRetention) {
    const r = Number.isFinite(desiredRetention) ? clamp(desiredRetention, 0.7, 0.99) : FSRS_RETENTION;
    return (Math.max(0.1, stability) / FSRS_FACTOR) * (Math.pow(r, 1 / FSRS_DECAY) - 1);
  }

  function boxFromStability(stability, reps) {
    if (!reps || stability < 1.5) return 1;
    if (stability < 5) return 2;
    if (stability < 14) return 3;
    return 4;
  }

  function migrateFsrs(raw, box, attempts, solvedCount, createdAt) {
    if (raw && typeof raw === 'object' && Number.isFinite(raw.stability) && Number.isFinite(raw.difficulty)) {
      return {
        stability: clamp(raw.stability, 0, 3650),
        difficulty: clamp(raw.difficulty, 1, 10),
        reps: Number.isFinite(raw.reps) && raw.reps > 0 ? Math.floor(raw.reps) : 0,
        lapses: Number.isFinite(raw.lapses) && raw.lapses > 0 ? Math.floor(raw.lapses) : 0,
        lastReviewAt: Number.isFinite(raw.lastReviewAt) ? raw.lastReviewAt : null,
      };
    }
    if (!attempts && !solvedCount) {
      return { stability: 0, difficulty: 5, reps: 0, lapses: 0, lastReviewAt: null };
    }
    const seedStability = [0.5, 1.8, 5.2, 15][box - 1] || 0.5;
    return {
      stability: seedStability,
      difficulty: 5.2,
      reps: solvedCount,
      lapses: Math.max(0, attempts - solvedCount),
      lastReviewAt: createdAt || null,
    };
  }

  function gradeAttempt(solved, meta) {
    const m = meta && typeof meta === 'object' ? meta : {};
    if (Number.isInteger(m.rating) && m.rating >= 1 && m.rating <= 4) return m.rating;
    if (!solved) return 1; // Again
    if (m.usedHint || (Number.isFinite(m.tries) && m.tries > 1)) return 2; // Hard
    if (Number.isFinite(m.elapsedMs) && m.elapsedMs > 0 && m.elapsedMs <= EASY_SOLVE_MS) return 4; // Easy
    return 3; // Good
  }

  function stepFsrs(cur, grade, nowMs) {
    const isNew = !cur || cur.stability <= 0 || cur.lastReviewAt == null;
    let nextS;
    let nextD;
    let reps = (cur && cur.reps) || 0;
    let lapses = (cur && cur.lapses) || 0;

    if (isNew) {
      nextS = FSRS_W[grade - 1];
      nextD = fsrsInitDifficulty(grade);
    } else {
      const elapsedDays = Math.max(0, (nowMs - cur.lastReviewAt) / DAY_MS);
      const r = fsrsRetrievability(elapsedDays, cur.stability);
      nextD = fsrsNextDifficulty(cur.difficulty, grade);

      if (elapsedDays < 1) {
        const sameDay = cur.stability *
          Math.exp(FSRS_W[17] * (grade - 3 + FSRS_W[18])) *
          Math.pow(Math.max(0.1, cur.stability), -FSRS_W[19]);
        nextS = grade === 1 ? Math.min(cur.stability, sameDay) : Math.max(0.1, sameDay);
      } else if (grade === 1) {
        const lapseS = FSRS_W[11] *
          Math.pow(nextD, -FSRS_W[12]) *
          (Math.pow(cur.stability + 1, FSRS_W[13]) - 1) *
          Math.exp(FSRS_W[14] * (1 - r));
        nextS = Math.min(cur.stability, lapseS);
      } else {
        const hardPenalty = grade === 2 ? FSRS_W[15] : 1;
        const easyBonus = grade === 4 ? FSRS_W[16] : 1;
        const gain = Math.exp(FSRS_W[8]) *
          (11 - nextD) *
          Math.pow(cur.stability, -FSRS_W[9]) *
          (Math.exp(FSRS_W[10] * (1 - r)) - 1) *
          hardPenalty *
          easyBonus;
        nextS = cur.stability * (1 + gain);
      }
    }

    nextS = clamp(Math.round(nextS * 100) / 100, 0.1, 3650);
    nextD = clamp(Math.round(nextD * 100) / 100, 1, 10);

    if (grade === 1) {
      lapses += 1;
    } else {
      reps += 1;
    }

    let intervalDays = 0;
    if (grade === 1) {
      intervalDays = 0; // Immediately due again in session
    } else {
      const rawDays = fsrsIntervalDays(nextS, FSRS_RETENTION);
      intervalDays = grade === 2
        ? clamp(Math.round(rawDays * 2) / 2, 0.5, 365)
        : clamp(Math.round(rawDays), 1, 365);
    }

    return {
      fsrs: {
        stability: nextS,
        difficulty: nextD,
        reps,
        lapses,
        lastReviewAt: nowMs,
      },
      intervalDays,
      nextDueAt: nowMs + intervalDays * DAY_MS,
      box: grade === 1 ? 1 : boxFromStability(nextS, reps),
    };
  }

  function getRetrievability(item, nowMs) {
    if (!item || !item.fsrs || item.fsrs.stability <= 0 || item.fsrs.lastReviewAt == null) return 0;
    const elapsedDays = Math.max(0, (validNow(nowMs) - item.fsrs.lastReviewAt) / DAY_MS);
    return fsrsRetrievability(elapsedDays, item.fsrs.stability);
  }

  /* ---------- FEN & storage helpers ---------- */
  function normFen(fen) {
    if (typeof fen !== 'string') return '';
    const trimmed = fen.trim();
    if (!trimmed) return '';
    const parts = trimmed.split(/\s+/);
    return parts.length >= 4 ? parts.slice(0, 4).join(' ') : parts.join(' ');
  }

  function sideFromFen(fen) {
    if (typeof fen !== 'string') return 'w';
    const turn = fen.trim().split(/\s+/)[1];
    return turn === 'b' ? 'b' : 'w';
  }

  function countNonPawnPieces(fen) {
    if (typeof fen !== 'string') return 0;
    const board = fen.trim().split(/\s+/)[0] || '';
    const matches = board.match(/[qrbnQRBN]/g);
    return matches ? matches.length : 0;
  }

  function hash32(str, seed) {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  function makeId(normalizedFen) {
    return 'mz_' + hash32(normalizedFen, 0x811c9dc5) + '_' + hash32(normalizedFen, 0x9e3779b9);
  }

  function sanitizeGameMeta(meta) {
    const m = meta && typeof meta === 'object' ? meta : {};
    return {
      opponent: typeof m.opponent === 'string' ? m.opponent.trim() : '',
      date: typeof m.date === 'string' ? m.date.trim() : '',
      opening: typeof m.opening === 'string' ? m.opening.trim() : '',
    };
  }

  function sanitizeUciList(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      if (typeof u === 'string') {
        const trimmed = u.trim();
        if (trimmed.length >= 4) out.push(trimmed);
      }
    }
    return out;
  }

  function sanitizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const fen = typeof raw.fen === 'string' ? raw.fen.trim() : '';
    const nfen = normFen(fen);
    if (!nfen) return null;
    const sideToMove = raw.sideToMove === 'w' || raw.sideToMove === 'b'
      ? raw.sideToMove
      : sideFromFen(fen);
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeId(nfen);
    const lastResult = raw.lastResult === 'solved' || raw.lastResult === 'wrong' ? raw.lastResult : null;
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    const nextDueAt = Number.isFinite(raw.nextDueAt) ? raw.nextDueAt : createdAt;
    const attempts = Number.isFinite(raw.attempts) && raw.attempts > 0 ? Math.floor(raw.attempts) : 0;
    const solvedCount = Number.isFinite(raw.solvedCount) && raw.solvedCount > 0 ? Math.floor(raw.solvedCount) : 0;
    const evalLoss = Number.isFinite(raw.evalLoss) ? raw.evalLoss : 0;
    const box = clampBox(raw.box);
    const fsrs = migrateFsrs(raw.fsrs, box, attempts, solvedCount, createdAt);

    return {
      id,
      fen,
      sideToMove,
      playedMoveUci: typeof raw.playedMoveUci === 'string' ? raw.playedMoveUci.trim() : '',
      bestLineUci: sanitizeUciList(raw.bestLineUci),
      themeTag: typeof raw.themeTag === 'string' && raw.themeTag.trim() ? raw.themeTag.trim() : 'Missed tactic',
      gameMeta: sanitizeGameMeta(raw.gameMeta),
      box,
      nextDueAt,
      attempts,
      solvedCount,
      lastResult,
      createdAt,
      evalLoss,
      label: typeof raw.label === 'string' ? raw.label.trim() : '',
      manual: Boolean(raw.manual),
      fsrs,
    };
  }

  function cloneItem(item) {
    if (!item) return null;
    return {
      id: item.id,
      fen: item.fen,
      sideToMove: item.sideToMove,
      playedMoveUci: item.playedMoveUci,
      bestLineUci: item.bestLineUci.slice(),
      themeTag: item.themeTag,
      gameMeta: {
        opponent: item.gameMeta.opponent,
        date: item.gameMeta.date,
        opening: item.gameMeta.opening,
      },
      box: item.box,
      nextDueAt: item.nextDueAt,
      attempts: item.attempts,
      solvedCount: item.solvedCount,
      lastResult: item.lastResult,
      createdAt: item.createdAt,
      evalLoss: item.evalLoss,
      label: item.label,
      manual: item.manual,
      fsrs: item.fsrs ? { ...item.fsrs } : { stability: 0, difficulty: 5, reps: 0, lapses: 0, lastReviewAt: null },
    };
  }

  function sanitizeStats(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ...DEFAULT_STATS };
    }
    const nonNegInt = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    const totalAttempts = nonNegInt(raw.totalAttempts);
    const totalSolved = Math.min(totalAttempts, nonNegInt(raw.totalSolved));
    const streak = nonNegInt(raw.streak);
    const bestStreak = Math.max(streak, nonNegInt(raw.bestStreak));
    return { totalAttempts, totalSolved, streak, bestStreak };
  }

  function getStorage() {
    let store = null;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const s = window.localStorage;
        if (typeof s.getItem === 'function' && typeof s.setItem === 'function') store = s;
      }
    } catch (_) {}
    if (!store) {
      try {
        if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
          const s = globalThis.localStorage;
          if (typeof s.getItem === 'function' && typeof s.setItem === 'function') store = s;
        }
      } catch (_) {}
    }
    if (store !== lastStoreRef) {
      lastStoreRef = store;
      memPuzzlesDirty = false;
      memStatsDirty = false;
    }
    return store;
  }

  function loadPuzzles() {
    const store = getStorage();
    if (!store || memPuzzlesDirty) {
      return memPuzzles.map(sanitizeItem).filter(Boolean);
    }
    let raw;
    try {
      raw = store.getItem(STORAGE_KEY);
    } catch (_) {
      return memPuzzles.map(cloneItem);
    }
    if (raw == null || raw === '') {
      memPuzzles = [];
      return [];
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        memPuzzles = [];
        return [];
      }
      const clean = [];
      const seen = new Set();
      for (let i = 0; i < parsed.length; i++) {
        const item = sanitizeItem(parsed[i]);
        if (!item) continue;
        const key = normFen(item.fen);
        if (seen.has(key)) continue;
        seen.add(key);
        clean.push(item);
      }
      memPuzzles = clean;
      return clean.map(cloneItem);
    } catch (_) {
      memPuzzles = [];
      return [];
    }
  }

  function savePuzzles(items) {
    const clean = items.map(sanitizeItem).filter(Boolean);
    memPuzzles = clean;
    const store = getStorage();
    if (!store) {
      memPuzzlesDirty = true;
      return;
    }
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(clean));
      memPuzzlesDirty = false;
    } catch (_) {
      memPuzzlesDirty = true;
    }
  }

  function loadStats() {
    const store = getStorage();
    if (!store || memStatsDirty) {
      return sanitizeStats(memStats);
    }
    let raw;
    try {
      raw = store.getItem(STATS_KEY);
    } catch (_) {
      return { ...sanitizeStats(memStats) };
    }
    if (raw == null || raw === '') {
      memStats = { ...DEFAULT_STATS };
      return { ...DEFAULT_STATS };
    }
    try {
      const parsed = JSON.parse(raw);
      const clean = sanitizeStats(parsed);
      memStats = clean;
      return { ...clean };
    } catch (_) {
      memStats = { ...DEFAULT_STATS };
      return { ...DEFAULT_STATS };
    }
  }

  function saveStats(stats) {
    const clean = sanitizeStats(stats);
    memStats = clean;
    const store = getStorage();
    if (!store) {
      memStatsDirty = true;
      return;
    }
    try {
      store.setItem(STATS_KEY, JSON.stringify(clean));
      memStatsDirty = false;
    } catch (_) {
      memStatsDirty = true;
    }
  }

  function computeStats(items, rawStats, nowMs) {
    const now = validNow(nowMs);
    const total = items.length;
    let dueToday = 0;
    let mastered = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.nextDueAt <= now) dueToday++;
      if (it.box === 4) mastered++;
    }
    const accuracyPct = rawStats.totalAttempts > 0
      ? Math.max(0, Math.min(100, Math.round((rawStats.totalSolved / rawStats.totalAttempts) * 100)))
      : null;
    return {
      total,
      dueToday,
      mastered,
      accuracyPct,
      streak: rawStats.streak,
      bestStreak: rawStats.bestStreak,
    };
  }

  function sortDueItems(a, b, now) {
    const aDue = a.nextDueAt <= now;
    const bDue = b.nextDueAt <= now;
    if (aDue && bDue) {
      const ra = getRetrievability(a, now);
      const rb = getRetrievability(b, now);
      if (Math.abs(ra - rb) > 0.01) return ra - rb; // Most likely to forget first
    }
    return (a.nextDueAt - b.nextDueAt) || (a.box - b.box) || (b.createdAt - a.createdAt);
  }

  function getAll() {
    return loadPuzzles().map(cloneItem);
  }

  function getDue(nowMs) {
    const now = validNow(nowMs);
    return loadPuzzles()
      .filter((it) => it.nextDueAt <= now)
      .sort((a, b) => sortDueItems(a, b, now))
      .map(cloneItem);
  }

  function getThemes() {
    const set = new Set();
    const items = loadPuzzles();
    for (let i = 0; i < items.length; i++) {
      const t = items[i].themeTag;
      if (t) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  function getByFen(fen) {
    const target = normFen(fen);
    if (!target) return null;
    const items = loadPuzzles();
    for (let i = 0; i < items.length; i++) {
      if (normFen(items[i].fen) === target) return cloneItem(items[i]);
    }
    return null;
  }

  function hasFen(fen) {
    return getByFen(fen) !== null;
  }

  function getStats(nowMs) {
    return computeStats(loadPuzzles(), loadStats(), nowMs);
  }

  function filter(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = validNow(o.nowMs);
    const rawTheme = typeof o.theme === 'string' ? o.theme.trim() : '';
    const themeFilter = rawTheme && rawTheme.toLowerCase() !== 'all' ? rawTheme.toLowerCase() : '';
    const dueOnly = Boolean(o.dueOnly);
    const sort = typeof o.sort === 'string' ? o.sort.trim().toLowerCase() : 'due';

    let items = loadPuzzles();
    if (themeFilter) {
      items = items.filter((it) => it.themeTag.toLowerCase() === themeFilter);
    }
    if (dueOnly) {
      items = items.filter((it) => it.nextDueAt <= now);
    }

    if (sort === 'recency') {
      items.sort((a, b) => (b.createdAt - a.createdAt) || (a.nextDueAt - b.nextDueAt));
    } else if (sort === 'box') {
      items.sort((a, b) =>
        (a.box - b.box) ||
        ((a.fsrs.stability || 0) - (b.fsrs.stability || 0)) ||
        (a.nextDueAt - b.nextDueAt)
      );
    } else {
      items.sort((a, b) => sortDueItems(a, b, now));
    }
    return items.map(cloneItem);
  }

  function detectPlayerSide(game, savedHandles) {
    if (!game || !game.headers || !savedHandles || typeof savedHandles !== 'object') return null;
    const white = typeof game.headers.White === 'string' ? game.headers.White.trim().toLowerCase() : '';
    const black = typeof game.headers.Black === 'string' ? game.headers.Black.trim().toLowerCase() : '';
    if (!white && !black) return null;

    const cc = typeof savedHandles.chesscom === 'string' ? savedHandles.chesscom.trim().toLowerCase() : '';
    const li = typeof savedHandles.lichess === 'string' ? savedHandles.lichess.trim().toLowerCase() : '';
    const handles = [];
    if (cc) handles.push(cc);
    if (li && li !== cc) handles.push(li);
    if (!handles.length) return null;

    const whiteMatch = Boolean(white && handles.includes(white));
    const blackMatch = Boolean(black && handles.includes(black));
    if (whiteMatch && !blackMatch) return 'w';
    if (blackMatch && !whiteMatch) return 'b';
    if (whiteMatch && blackMatch) {
      const activeKey = savedHandles.active === 'lichess' ? li : cc;
      if (activeKey && white === activeKey && black !== activeKey) return 'w';
      if (activeKey && black === activeKey && white !== activeKey) return 'b';
      return null;
    }
    return null;
  }

  function hasTacticFlag(facts, key) {
    if (!facts || typeof facts !== 'object') return false;
    switch (key) {
      case 'mate':
        return Boolean(
          facts.mateThreat ||
          facts.mate ||
          (facts.kingSafety && facts.kingSafety.isCheckmate)
        );
      case 'fork':
        return Boolean(facts.fork && (Array.isArray(facts.fork) ? facts.fork.length > 0 : true));
      case 'pin':
        return Boolean(facts.pin && (Array.isArray(facts.pin) ? facts.pin.length > 0 : true));
      case 'discovered':
        return Boolean(facts.discovered && (Array.isArray(facts.discovered) ? facts.discovered.length > 0 : true));
      case 'hanging':
        return Boolean(facts.hanging && (Array.isArray(facts.hanging) ? facts.hanging.length > 0 : true));
      case 'passedPawn':
        return Boolean(facts.passedPawn && (Array.isArray(facts.passedPawn) ? facts.passedPawn.length > 0 : true));
      default:
        return false;
    }
  }

  function callAnalyzeTactics(Explain, Chess, beforeFen, afterFen, move, bestPv, replyPv) {
    if (!Explain || typeof Explain.analyzeTactics !== 'function') return null;
    try {
      const res = Explain.analyzeTactics(Chess, beforeFen, afterFen, move, bestPv, replyPv);
      return res && typeof res === 'object' ? res : null;
    } catch (_) {
      return null;
    }
  }

  function classifyTheme(beforeFen, afterFen, move, bestLine, replyLine, ply, Chess, Explain) {
    const factSets = [];
    if (Explain && typeof Explain.analyzeTactics === 'function') {
      const playedFacts = callAnalyzeTactics(Explain, Chess, beforeFen, afterFen, move, bestLine, replyLine);
      if (playedFacts) factSets.push(playedFacts);

      if (Chess) {
        if (replyLine && Array.isArray(replyLine.pv) && replyLine.pv[0] && afterFen) {
          const replyFacts = callAnalyzeTactics(Explain, Chess, afterFen, null, replyLine.pv[0], replyLine, null);
          if (replyFacts) factSets.push(replyFacts);
        }
        if (bestLine && Array.isArray(bestLine.pv) && bestLine.pv[0] && beforeFen) {
          const bestFacts = callAnalyzeTactics(Explain, Chess, beforeFen, null, bestLine.pv[0], bestLine, null);
          if (bestFacts) factSets.push(bestFacts);
        }
      }
    }

    const mapping = [
      ['mate', 'Mate threat'],
      ['fork', 'Fork'],
      ['pin', 'Pin'],
      ['discovered', 'Discovered attack'],
      ['hanging', 'Hanging piece'],
      ['passedPawn', 'Endgame'],
    ];

    for (let i = 0; i < mapping.length; i++) {
      const key = mapping[i][0];
      const tag = mapping[i][1];
      for (let j = 0; j < factSets.length; j++) {
        if (hasTacticFlag(factSets[j], key)) return tag;
      }
    }

    if (countNonPawnPieces(beforeFen) <= 6) return 'Endgame';
    if (ply < 16) return 'Opening';
    return 'Missed tactic';
  }

  function extractOpeningName(openingOpt, headers) {
    if (typeof openingOpt === 'string' && openingOpt.trim()) return openingOpt.trim();
    if (openingOpt && typeof openingOpt === 'object' && typeof openingOpt.name === 'string' && openingOpt.name.trim()) {
      return openingOpt.name.trim();
    }
    if (headers && typeof headers.Opening === 'string' && headers.Opening.trim()) return headers.Opening.trim();
    return '';
  }

  function extractFromGame(game, results, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = validNow(o.nowMs);
    const requestedSide = o.side === 'w' || o.side === 'b' ? o.side : 'auto';
    const sideUsed = requestedSide === 'auto'
      ? detectPlayerSide(game, o.savedHandles)
      : requestedSide;

    if (!sideUsed || !game || !Array.isArray(results) || !Array.isArray(game.pos)) {
      return { added: 0, skipped: 0, sideUsed: sideUsed || null, totalExtracted: 0 };
    }

    const headers = game.headers && typeof game.headers === 'object' ? game.headers : {};
    const opponentRaw = sideUsed === 'w' ? headers.Black : headers.White;
    const opponent = typeof opponentRaw === 'string' && opponentRaw.trim() ? opponentRaw.trim() : 'Opponent';
    const dateRaw = headers.Date || headers.UTCDate || '';
    const date = typeof dateRaw === 'string' ? dateRaw.trim() : '';
    const opening = extractOpeningName(o.opening, headers);
    const replaceAuto = Boolean(o.replaceAuto);
    const moves = Array.isArray(game.moves) ? game.moves : [];

    const items = loadPuzzles();
    const byNorm = new Map();
    for (let i = 0; i < items.length; i++) {
      byNorm.set(normFen(items[i].fen), i);
    }

    let added = 0;
    let skipped = 0;
    let totalExtracted = 0;
    let dirty = false;

    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (!r || typeof r !== 'object') continue;

      const label = typeof r.label === 'string' ? r.label.trim().toLowerCase() : '';
      if (label !== 'blunder' && label !== 'miss') continue;

      const ply = Number.isInteger(r.ply) ? r.ply : i;
      const pBefore = game.pos[ply];
      if (!pBefore || typeof pBefore.fen !== 'string') continue;

      const nfen = normFen(pBefore.fen);
      if (!nfen) continue;

      const m = moves[ply] || null;
      const moveColor = r.color || (m && m.color) || pBefore.turn || sideFromFen(pBefore.fen);
      if (moveColor !== sideUsed) continue;

      if (pBefore.over) continue;
      if (pBefore.legal != null && pBefore.legal <= 1) continue;

      const bestLine = Array.isArray(pBefore.lines) && pBefore.lines[0] ? pBefore.lines[0] : null;
      const bestLineUci = bestLine ? sanitizeUciList(bestLine.pv) : [];
      if (!bestLineUci.length) continue;

      totalExtracted++;

      const pAfter = game.pos[ply + 1] || null;
      const replyLine = pAfter && Array.isArray(pAfter.lines) && pAfter.lines[0] ? pAfter.lines[0] : null;
      const playedMoveUci = (m && typeof m.uci === 'string' && m.uci.trim())
        || (m && m.from && m.to ? m.from + m.to + (m.promotion || '') : '')
        || (typeof r.playedMoveUci === 'string' ? r.playedMoveUci.trim() : '');
      const evalLossRaw = Number.isFinite(r.loss)
        ? r.loss
        : (Number.isFinite(r.winDrop) ? r.winDrop : (Number.isFinite(r.evalLoss) ? r.evalLoss : 0));
      const evalLoss = Math.round(Math.max(0, evalLossRaw) * 10) / 10;

      const existingIdx = byNorm.has(nfen) ? byNorm.get(nfen) : -1;
      if (existingIdx >= 0) {
        const existing = items[existingIdx];
        if (replaceAuto && !existing.manual) {
          const themeTag = classifyTheme(
            pBefore.fen,
            pAfter ? pAfter.fen : null,
            m || playedMoveUci,
            bestLine,
            replyLine,
            ply,
            o.Chess,
            o.Explain
          );
          existing.fen = pBefore.fen.trim();
          existing.sideToMove = sideUsed;
          existing.playedMoveUci = playedMoveUci;
          existing.bestLineUci = bestLineUci;
          existing.themeTag = themeTag;
          existing.gameMeta = { opponent, date, opening };
          existing.evalLoss = evalLoss;
          existing.label = label;
          dirty = true;
        }
        skipped++;
        continue;
      }

      const themeTag = classifyTheme(
        pBefore.fen,
        pAfter ? pAfter.fen : null,
        m || playedMoveUci,
        bestLine,
        replyLine,
        ply,
        o.Chess,
        o.Explain
      );

      const item = {
        id: makeId(nfen),
        fen: pBefore.fen.trim(),
        sideToMove: sideUsed,
        playedMoveUci,
        bestLineUci,
        themeTag,
        gameMeta: { opponent, date, opening },
        box: 1,
        nextDueAt: now,
        attempts: 0,
        solvedCount: 0,
        lastResult: null,
        createdAt: now,
        evalLoss,
        label,
        manual: false,
        fsrs: { stability: 0, difficulty: 5, reps: 0, lapses: 0, lastReviewAt: null },
      };
      byNorm.set(nfen, items.length);
      items.push(item);
      added++;
      dirty = true;
    }

    if (dirty) savePuzzles(items);
    return { added, skipped, sideUsed, totalExtracted };
  }

  function addManual(puzzleInput) {
    if (!puzzleInput || typeof puzzleInput !== 'object') return { added: false, item: null };
    const fen = typeof puzzleInput.fen === 'string' ? puzzleInput.fen.trim() : '';
    const nfen = normFen(fen);
    if (!nfen) return { added: false, item: null };

    const items = loadPuzzles();
    for (let i = 0; i < items.length; i++) {
      if (normFen(items[i].fen) === nfen) {
        return { added: false, item: cloneItem(items[i]) };
      }
    }

    const now = validNow(puzzleInput.nowMs);
    const createdAt = Number.isFinite(puzzleInput.createdAt) ? puzzleInput.createdAt : now;
    const box = clampBox(puzzleInput.box != null ? puzzleInput.box : 1);
    const nextDueAt = Number.isFinite(puzzleInput.nextDueAt)
      ? puzzleInput.nextDueAt
      : now + BOX_DAYS[box] * DAY_MS;

    const item = sanitizeItem({
      id: typeof puzzleInput.id === 'string' && puzzleInput.id.trim() ? puzzleInput.id.trim() : makeId(nfen),
      fen,
      sideToMove: puzzleInput.sideToMove === 'w' || puzzleInput.sideToMove === 'b'
        ? puzzleInput.sideToMove
        : sideFromFen(fen),
      playedMoveUci: typeof puzzleInput.playedMoveUci === 'string' ? puzzleInput.playedMoveUci.trim() : '',
      bestLineUci: puzzleInput.bestLineUci,
      themeTag: typeof puzzleInput.themeTag === 'string' && puzzleInput.themeTag.trim()
        ? puzzleInput.themeTag.trim()
        : 'Saved position',
      gameMeta: puzzleInput.gameMeta,
      box,
      nextDueAt,
      attempts: 0,
      solvedCount: 0,
      lastResult: null,
      createdAt,
      evalLoss: Number.isFinite(puzzleInput.evalLoss) ? puzzleInput.evalLoss : 0,
      label: typeof puzzleInput.label === 'string' ? puzzleInput.label.trim() : '',
      manual: true,
    });

    items.push(item);
    savePuzzles(items);
    return { added: true, item: cloneItem(item) };
  }

  function removeById(id) {
    if (typeof id !== 'string' || !id) return false;
    const items = loadPuzzles();
    const next = items.filter((it) => it.id !== id);
    if (next.length === items.length) return false;
    savePuzzles(next);
    return true;
  }

  function removeByFen(fen) {
    const target = normFen(fen);
    if (!target) return false;
    const items = loadPuzzles();
    const next = items.filter((it) => normFen(it.fen) !== target);
    if (next.length === items.length) return false;
    savePuzzles(next);
    return true;
  }

  function clearAll() {
    savePuzzles([]);
    saveStats({ ...DEFAULT_STATS });
    return true;
  }

  /* meta (optional): { usedHint?: boolean, elapsedMs?: number, tries?: number, rating?: 1|2|3|4 } */
  function recordAttempt(id, solved, nowMs, meta) {
    const now = validNow(nowMs);
    const items = loadPuzzles();
    const stats = loadStats();
    let target = null;
    for (let i = 0; i < items.length; i++) {
      if (items[i].id === id) {
        target = items[i];
        break;
      }
    }
    if (!target) {
      return { item: null, stats: computeStats(items, stats, now), grade: null, intervalDays: 0 };
    }

    const grade = gradeAttempt(Boolean(solved), meta);
    const step = stepFsrs(target.fsrs, grade, now);

    target.attempts += 1;
    target.fsrs = step.fsrs;
    target.box = step.box;
    target.nextDueAt = step.nextDueAt;

    stats.totalAttempts += 1;
    if (solved) {
      target.solvedCount += 1;
      target.lastResult = 'solved';
      stats.totalSolved += 1;
      stats.streak += 1;
      stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
    } else {
      target.lastResult = 'wrong';
      stats.streak = 0;
    }

    savePuzzles(items);
    saveStats(stats);
    return {
      item: cloneItem(target),
      stats: computeStats(items, stats, now),
      grade,
      intervalDays: step.intervalDays,
    };
  }

  return {
    STORAGE_KEY,
    STATS_KEY,
    BOX_DAYS,
    normFen,
    getRetrievability,
    getAll,
    getDue,
    getThemes,
    getByFen,
    hasFen,
    getStats,
    filter,
    detectPlayerSide,
    extractFromGame,
    addManual,
    removeById,
    removeByFen,
    clearAll,
    recordAttempt,
  };
});
