/* Instant Last-20/25-Games "Scout Report" aggregator (zero Stockfish wait).
   Pure, dependency-free UMD module: runs in the browser (window.ScoutReport) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoutReport = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CACHE_KEY = 'tempo_scout_cache_v1';
  const CACHE_TTL_MS = 10 * 60 * 1000;
  const DEFAULT_MAX_GAMES = 25;
  const MIN_OPENING_GAMES = 2;
  const MAX_OPENING_PLIES = 24;
  const TIME_TROUBLE_SEC = 30;
  const HEADER_LINE_RE = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/;
  const ECO_PREFIX_RE = /^([A-E]\d{2})(?:\s+|$)(.*)$/i;
  const ECO_CODE_RE = /^[A-E]\d{2}$/i;

  let memCache = Object.create(null);
  let memOnly = false;

  function normalizePlatform(platform) {
    if (typeof platform !== 'string') return '';
    const p = platform.trim().toLowerCase();
    if (p === 'chesscom' || p === 'chess.com' || p === 'chess') return 'chesscom';
    if (p === 'lichess' || p === 'lichess.org') return 'lichess';
    return p;
  }

  function makeCacheKey(platform, username) {
    const p = normalizePlatform(platform);
    const u = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!p || !u) return '';
    return p + ':' + u;
  }

  function getStorage() {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        const s = window.sessionStorage;
        if (typeof s.getItem === 'function' && typeof s.setItem === 'function') return s;
      }
    } catch (_) {
      // Blocked storage (privacy mode / sandboxed iframe)
    }
    try {
      if (typeof globalThis !== 'undefined' && globalThis.sessionStorage) {
        const s = globalThis.sessionStorage;
        if (typeof s.getItem === 'function' && typeof s.setItem === 'function') return s;
      }
    } catch (_) {
      // Blocked or unavailable global storage
    }
    return null;
  }

  function cloneValue(val) {
    if (val === undefined) return undefined;
    try {
      return JSON.parse(JSON.stringify(val));
    } catch (_) {
      return val;
    }
  }

  function pruneExpired(map, nowMs) {
    const out = Object.create(null);
    if (!map || typeof map !== 'object') return out;
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const entry = map[k];
      if (!entry || typeof entry !== 'object' || !entry.report || !Number.isFinite(entry.savedAt)) continue;
      if (nowMs - entry.savedAt > CACHE_TTL_MS) continue;
      out[k] = entry;
    }
    return out;
  }

  function readStorageMap() {
    const store = getStorage();
    if (!store) return { available: false, map: null };
    try {
      const raw = store.getItem(CACHE_KEY);
      if (!raw) return { available: true, map: Object.create(null) };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { available: true, map: Object.create(null) };
      }
      return { available: true, map: parsed };
    } catch (_) {
      return { available: false, map: null };
    }
  }

  function stripUnrankedAllPgns(report) {
    const copy = cloneValue(report);
    if (!copy || !copy.openings || !Array.isArray(copy.openings.all)) return copy;
    const keep = new Set();
    const best = Array.isArray(copy.openings.best) ? copy.openings.best : [];
    const worst = Array.isArray(copy.openings.worst) ? copy.openings.worst : [];
    for (let i = 0; i < best.length; i++) {
      if (best[i] && best[i].family) keep.add(String(best[i].family).toLowerCase());
    }
    for (let i = 0; i < worst.length; i++) {
      if (worst[i] && worst[i].family) keep.add(String(worst[i].family).toLowerCase());
    }
    for (let i = 0; i < copy.openings.all.length; i++) {
      const item = copy.openings.all[i];
      if (!item || !item.sampleGame) continue;
      if (!keep.has(String(item.family || '').toLowerCase())) {
        item.sampleGame.pgn = '';
      }
    }
    return copy;
  }

  function saveToCache(platform, username, report, nowMs) {
    const key = makeCacheKey(platform, username);
    if (!key || !report) return;
    const savedAt = Number.isFinite(nowMs) ? nowMs : Date.now();
    const storedReport = cloneValue(report);
    const entry = { savedAt, report: storedReport };

    memCache = pruneExpired(memCache, savedAt);
    memCache[key] = entry;

    const store = getStorage();
    if (!store) {
      memOnly = true;
      return;
    }

    const baseState = readStorageMap();
    const nextMap = pruneExpired(baseState.available ? baseState.map : memCache, savedAt);
    nextMap[key] = entry;

    try {
      store.setItem(CACHE_KEY, JSON.stringify(nextMap));
      memOnly = false;
      return;
    } catch (_) {
      // Retry with only the newest entry
    }

    try {
      const single = Object.create(null);
      single[key] = entry;
      store.setItem(CACHE_KEY, JSON.stringify(single));
      memOnly = false;
      return;
    } catch (_) {
      // Retry stripping PGNs from unranked openings.all items
    }

    try {
      const slim = Object.create(null);
      slim[key] = { savedAt, report: stripUnrankedAllPgns(storedReport) };
      store.setItem(CACHE_KEY, JSON.stringify(slim));
      memOnly = false;
      return;
    } catch (_) {
      // Quota unavailable or blocked: keep full report in memory for this session
      memOnly = true;
    }
  }

  function getCached(platform, username, opts) {
    const key = makeCacheKey(platform, username);
    if (!key) return null;
    const nowMs = opts && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();

    if (!memOnly) {
      const state = readStorageMap();
      if (state.available) {
        const entry = state.map[key];
        if (!entry || typeof entry !== 'object' || !entry.report || !Number.isFinite(entry.savedAt)) {
          return null;
        }
        if (nowMs - entry.savedAt > CACHE_TTL_MS) {
          const pruned = pruneExpired(state.map, nowMs);
          delete memCache[key];
          const store = getStorage();
          if (store) {
            try {
              if (Object.keys(pruned).length === 0 && typeof store.removeItem === 'function') {
                store.removeItem(CACHE_KEY);
              } else {
                store.setItem(CACHE_KEY, JSON.stringify(pruned));
              }
            } catch (_) {
              // Ignore cleanup write failures
            }
          }
          return null;
        }
        memCache[key] = entry;
        return cloneValue(entry.report);
      }
    }

    const memEntry = memCache[key];
    if (!memEntry || typeof memEntry !== 'object' || !memEntry.report || !Number.isFinite(memEntry.savedAt)) {
      return null;
    }
    if (nowMs - memEntry.savedAt > CACHE_TTL_MS) {
      delete memCache[key];
      return null;
    }
    return cloneValue(memEntry.report);
  }

  function clearCache() {
    memCache = Object.create(null);
    memOnly = false;
    const store = getStorage();
    if (store && typeof store.removeItem === 'function') {
      try {
        store.removeItem(CACHE_KEY);
      } catch (_) {
        // Ignore blocked removeItem
      }
    }
  }

  function splitPgnHeadersAndBody(pgn) {
    const headers = Object.create(null);
    if (pgn == null) return { headers, body: '' };
    const lines = String(pgn).replace(/\r\n?/g, '\n').split('\n');
    const bodyLines = [];
    let inHeaders = true;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (inHeaders) {
        const hm = HEADER_LINE_RE.exec(line);
        if (hm) {
          headers[hm[1]] = hm[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
          continue;
        }
        if (!line.trim()) continue;
        inHeaders = false;
      }
      bodyLines.push(line);
    }
    return { headers, body: bodyLines.join('\n') };
  }

  function extractMainlineMoves(body, limit) {
    const moves = [];
    if (!body) return moves;
    const maxMoves = typeof limit === 'number' && limit > 0 ? limit : Infinity;
    const n = body.length;
    let i = 0;
    let depth = 0;

    while (i < n && moves.length < maxMoves) {
      const ch = body[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\f' || ch === '\v') {
        i++;
        continue;
      }
      if (ch === '{') {
        const end = body.indexOf('}', i + 1);
        i = end === -1 ? n : end + 1;
        continue;
      }
      if (ch === ';') {
        const nl = body.indexOf('\n', i + 1);
        i = nl === -1 ? n : nl + 1;
        continue;
      }
      if (ch === '(') {
        depth++;
        i++;
        continue;
      }
      if (ch === ')') {
        if (depth > 0) depth--;
        i++;
        continue;
      }
      if (ch === '<') {
        const gt = body.indexOf('>', i + 1);
        i = gt === -1 ? n : gt + 1;
        continue;
      }
      let j = i;
      while (j < n) {
        const c = body[j];
        if (
          c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\v' ||
          c === '{' || c === '}' || c === '(' || c === ')' || c === ';' || c === '<'
        ) {
          break;
        }
        j++;
      }
      if (depth === 0 && j > i) {
        const raw = body.slice(i, j);
        if (
          raw !== '1-0' && raw !== '0-1' && raw !== '1/2-1/2' && raw !== '*' &&
          !/^\d+\.+$/.test(raw) && !/^\.+$/.test(raw) && !/^\$\d+$/.test(raw) &&
          !/^e\.?p\.?$/i.test(raw)
        ) {
          const cleaned = raw.replace(/^\d*\.+/, '').replace(/(?:\$\d+|[!?]+)+$/, '');
          if (
            /^(?:O-O(?:-O)?|0-0(?:-0)?)[+#]?$/i.test(cleaned) ||
            /^[KQRBNP]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?$/.test(cleaned) ||
            /^[a-h][1-8][a-h][1-8][qrbnQRBN]?[+#]?$/.test(cleaned)
          ) {
            moves.push(cleaned);
          }
        }
      }
      i = j > i ? j : i + 1;
    }

    return moves;
  }

  function cleanEcoUrlName(url) {
    if (!url || typeof url !== 'string') return '';
    const marker = '/openings/';
    const idx = url.toLowerCase().indexOf(marker);
    if (idx === -1) return '';
    let slug = url.slice(idx + marker.length).split(/[?#]/)[0];
    if (!slug) return '';
    try {
      slug = decodeURIComponent(slug);
    } catch (_) {
      // Keep raw slug if percent-encoding is malformed
    }
    const parts = slug.split(/[-_]+/).filter(Boolean);
    const words = [];
    for (let i = 0; i < parts.length; i++) {
      const tok = parts[i];
      if (/^\d+\.{1,3}[A-Za-z0-9+#=]*$/.test(tok)) break;
      words.push(tok);
    }
    return words.join(' ').replace(/\s+/g, ' ').trim();
  }

  /**
   * Strips variation text after ":" and separates any leading ECO code.
   * Example: "C50 Italian Game: Giuoco Piano" -> { family: "Italian Game", eco: "C50" }
   */
  function extractFamily(openingName) {
    if (openingName == null) return { family: '', eco: '' };
    const raw = String(openingName).replace(/\s+/g, ' ').trim();
    if (!raw || raw === '?' || raw.toLowerCase() === 'undefined') {
      return { family: '', eco: '' };
    }
    let eco = '';
    let rest = raw;
    const em = ECO_PREFIX_RE.exec(raw);
    if (em) {
      eco = em[1].toUpperCase();
      rest = em[2].trim();
    }
    const colonIdx = rest.indexOf(':');
    if (colonIdx !== -1) {
      rest = rest.slice(0, colonIdx).trim();
    }
    if (!rest || rest === '?' || rest.toLowerCase() === 'undefined') {
      return { family: '', eco };
    }
    return { family: rest, eco };
  }

  /**
   * Classifies how a game ended into: 'timeout' | 'checkmate' | 'resignation' | 'draw' | 'other'.
   * Uses Lichess g.status, PGN [Termination], PGN [Result], and trailing '#' in mainline moves.
   */
  function parseTermination(g) {
    if (!g || typeof g !== 'object') return 'other';

    const status = typeof g.status === 'string' ? g.status.trim().toLowerCase() : '';
    if (status) {
      if (status === 'outoftime' || status === 'timeout' || status === 'time') return 'timeout';
      if (status === 'mate' || status === 'checkmate' || status === 'checkmated') return 'checkmate';
      if (status === 'resign' || status === 'resigned' || status === 'resignation') return 'resignation';
      if (
        status === 'draw' || status === 'stalemate' || status === 'repetition' ||
        status === 'threefoldrepetition' || status === 'fiftymovrule' ||
        status === 'fiftymoves' || status === 'insufficientmaterial' || status === 'insufficient'
      ) {
        return 'draw';
      }
      if (
        status === 'aborted' || status === 'nostart' || status === 'cheat' ||
        status === 'variantend' || status === 'unknownfinish' || status === 'started' ||
        status === 'created'
      ) {
        return 'other';
      }
    }

    const parsed = splitPgnHeadersAndBody(g.pgn);
    const termRaw = (typeof g.termination === 'string' && g.termination.trim())
      ? g.termination.trim()
      : (parsed.headers.Termination || '');
    const term = termRaw.toLowerCase();
    const resTag = parsed.headers.Result || '';
    const isDrawResult = g.result === 'draw' || resTag === '1/2-1/2';
    const isDecisiveResult = g.result === 'win' || g.result === 'loss' || resTag === '1-0' || resTag === '0-1';

    if (term) {
      // Check draw before timeout so "Game drawn by timeout vs insufficient material" maps to 'draw'.
      if (/\bdrawn?\b|stalemate|repetition|insufficient|agreement|50[- ]move|fifty[- ]move/.test(term)) {
        return 'draw';
      }
      if (/time\s*forfeit|out\s*of\s*time|on\s*time|\btime\s*out\b|\btimeout\b|\bflagged\b/.test(term)) {
        return 'timeout';
      }
      if (/checkmate|\bmate\b|checkmated/.test(term)) {
        return 'checkmate';
      }
      if (/resign/.test(term)) {
        return 'resignation';
      }
      if (/abandon|abort|cheat|rules\s*infraction|unterminated/.test(term)) {
        return 'other';
      }
      if (term === 'normal') {
        if (isDrawResult) return 'draw';
        const moves = extractMainlineMoves(parsed.body);
        if (moves.length > 0) {
          if (/#$/.test(moves[moves.length - 1])) return 'checkmate';
          if (isDecisiveResult) return 'resignation';
        }
        return 'other';
      }
    }

    if (isDrawResult) return 'draw';
    const moves = extractMainlineMoves(parsed.body);
    if (moves.length > 0 && /#$/.test(moves[moves.length - 1])) return 'checkmate';
    return 'other';
  }

  function toPositiveInt(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(n);
  }

  function toUnixMs(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 1e11 ? Math.round(n) : Math.round(n * 1000);
  }

  function pct(part, total) {
    if (!total || total <= 0) return 0;
    return Math.round((part / total) * 100);
  }

  function inferResult(g, headers, userColor) {
    if (g.result === 'win' || g.result === 'draw' || g.result === 'loss') return g.result;
    const tag = headers.Result || '';
    if (tag === '1-0') return userColor === 'w' ? 'win' : 'loss';
    if (tag === '0-1') return userColor === 'b' ? 'win' : 'loss';
    return 'draw';
  }

  function inferDateString(g, headers, endTime) {
    const hdrDate = headers.Date || headers.UTCDate || '';
    if (hdrDate && hdrDate !== '????.??.??') return hdrDate;
    if (endTime > 0) return new Date(endTime).toISOString().slice(0, 10);
    return typeof g.relativeTime === 'string' ? g.relativeTime : '';
  }

  function detectOpening(g, parsed, opts) {
    const book = opts && opts.book && typeof opts.book.has === 'function' ? opts.book : null;
    const bookNames = opts && opts.bookNames && typeof opts.bookNames === 'object' ? opts.bookNames : null;
    const R = opts && opts.R && typeof opts.R.hash === 'function' && typeof opts.R.epdKey === 'function'
      ? opts.R
      : null;
    const ChessCtor = opts && typeof opts.Chess === 'function' ? opts.Chess : null;

    let matched = '';
    if (ChessCtor && R && bookNames && parsed.body) {
      const moves = extractMainlineMoves(parsed.body, MAX_OPENING_PLIES);
      if (moves.length > 0) {
        try {
          const chess = new ChessCtor();
          for (let i = 0; i < moves.length; i++) {
            const mv = chess.move(moves[i], { sloppy: true });
            if (!mv) break;
            const key = R.hash(R.epdKey(chess.fen()));
            if (book && !book.has(key)) break;
            if (Object.prototype.hasOwnProperty.call(bookNames, key) && bookNames[key]) {
              matched = bookNames[key];
            }
          }
        } catch (_) {
          // Fall back to header / explicit opening metadata
        }
      }
    }

    const rawCandidate = matched
      || (typeof g.opening === 'string' && g.opening.trim())
      || parsed.headers.Opening
      || cleanEcoUrlName(parsed.headers.ECOUrl)
      || '';

    const extracted = extractFamily(rawCandidate);
    const hdrEco = parsed.headers.ECO && ECO_CODE_RE.test(parsed.headers.ECO)
      ? parsed.headers.ECO.toUpperCase()
      : '';
    const eco = extracted.eco || hdrEco;
    return { family: extracted.family, eco };
  }

  function trimGame(g, headers, userColor, result, endTime) {
    const white = typeof g.white === 'string' && g.white.trim()
      ? g.white.trim()
      : (headers.White || '');
    const black = typeof g.black === 'string' && g.black.trim()
      ? g.black.trim()
      : (headers.Black || '');
    const whiteRating = toPositiveInt(g.whiteRating != null ? g.whiteRating : headers.WhiteElo);
    const blackRating = toPositiveInt(g.blackRating != null ? g.blackRating : headers.BlackElo);
    const opponent = typeof g.opponent === 'string' && g.opponent.trim()
      ? g.opponent.trim()
      : (userColor === 'w' ? black : white);
    const opponentRating = toPositiveInt(
      g.opponentRating != null ? g.opponentRating : (userColor === 'w' ? blackRating : whiteRating)
    );
    return {
      id: g.id != null ? String(g.id) : '',
      platform: typeof g.platform === 'string' ? g.platform : '',
      pgn: typeof g.pgn === 'string' ? g.pgn : '',
      white,
      black,
      whiteRating,
      blackRating,
      userColor,
      result,
      opponent,
      opponentRating,
      timeControl: typeof g.timeControl === 'string' ? g.timeControl : (headers.TimeControl || ''),
      speedLabel: typeof g.speedLabel === 'string' ? g.speedLabel : '',
      opening: typeof g.opening === 'string' ? g.opening : '',
      endTime,
      relativeTime: typeof g.relativeTime === 'string' ? g.relativeTime : ''
    };
  }

  function pickMostFrequentEco(ecoCounts, fallbackEco) {
    let bestEco = fallbackEco || '';
    let bestCount = -1;
    const keys = Object.keys(ecoCounts);
    for (let i = 0; i < keys.length; i++) {
      const code = keys[i];
      if (!code) continue;
      const cnt = ecoCounts[code];
      if (cnt > bestCount) {
        bestCount = cnt;
        bestEco = code;
      }
    }
    return bestEco;
  }

  function sortBest(a, b) {
    return (b.winRate - a.winRate) || (b.games - a.games) || a.displayName.localeCompare(b.displayName);
  }

  function sortWorst(a, b) {
    return (a.winRate - b.winRate) || (b.games - a.games) || a.displayName.localeCompare(b.displayName);
  }

  /**
   * Aggregates overview stats, rating trend, best/worst opening families, clock & finish profile,
   * and most recent loss across an array of normalized games with zero Stockfish wait.
   */
  function analyzeGames(games, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const clockApi = options.ClockAnalysis
      || (typeof window !== 'undefined' && window.ClockAnalysis)
      || null;

    const list = Array.isArray(games)
      ? games.filter((g) => g && typeof g === 'object')
      : [];
    const totalGames = list.length;

    let wins = 0;
    let draws = 0;
    let losses = 0;
    const white = { games: 0, wins: 0, draws: 0, losses: 0, winPct: 0 };
    const black = { games: 0, wins: 0, draws: 0, losses: 0, winPct: 0 };

    const lossReasons = { timeout: 0, checkmate: 0, resignation: 0, other: 0, totalLosses: 0 };
    const winReasons = { timeout: 0, checkmate: 0, resignation: 0, other: 0, totalWins: 0 };

    let clockedGames = 0;
    let timeTroubleGames = 0;
    let moveTimeSum = 0;
    let moveTimeCount = 0;

    const openingMap = Object.create(null);
    const enriched = [];

    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      const parsed = splitPgnHeadersAndBody(g.pgn);
      const userColor = g.userColor === 'b' ? 'b' : 'w';
      const result = inferResult(g, parsed.headers, userColor);
      const endTime = toUnixMs(g.endTime);
      const side = userColor === 'w' ? white : black;
      const sample = trimGame(g, parsed.headers, userColor, result, endTime);

      side.games++;
      if (result === 'win') {
        wins++;
        side.wins++;
        winReasons.totalWins++;
        const reason = parseTermination(g);
        if (reason === 'timeout' || reason === 'checkmate' || reason === 'resignation') {
          winReasons[reason]++;
        } else {
          winReasons.other++;
        }
      } else if (result === 'loss') {
        losses++;
        side.losses++;
        lossReasons.totalLosses++;
        const reason = parseTermination(g);
        if (reason === 'timeout' || reason === 'checkmate' || reason === 'resignation') {
          lossReasons[reason]++;
        } else {
          lossReasons.other++;
        }
      } else {
        draws++;
        side.draws++;
      }

      const op = detectOpening(g, parsed, options);
      if (op.family) {
        if (!sample.opening) {
          sample.opening = op.eco ? op.eco + ' ' + op.family : op.family;
        }
        const key = op.family.toLowerCase();
        let bucket = openingMap[key];
        if (!bucket) {
          bucket = {
            family: op.family,
            ecoCounts: Object.create(null),
            firstEco: op.eco || '',
            games: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            sampleGame: sample,
            sampleEndTime: endTime,
            sampleIdx: i
          };
          openingMap[key] = bucket;
        } else if (endTime > bucket.sampleEndTime || (endTime === bucket.sampleEndTime && i < bucket.sampleIdx)) {
          bucket.sampleGame = sample;
          bucket.sampleEndTime = endTime;
          bucket.sampleIdx = i;
        }
        if (op.eco) {
          bucket.ecoCounts[op.eco] = (bucket.ecoCounts[op.eco] || 0) + 1;
          if (!bucket.firstEco) bucket.firstEco = op.eco;
        }
        bucket.games++;
        if (result === 'win') bucket.wins++;
        else if (result === 'loss') bucket.losses++;
        else bucket.draws++;
      }

      if (clockApi && typeof clockApi.analyze === 'function' && sample.pgn) {
        let ca = null;
        try {
          ca = clockApi.analyze(sample.pgn, null, null);
        } catch (_) {
          ca = null;
        }
        if (ca && ca.hasClocks && Array.isArray(ca.plies)) {
          clockedGames++;
          let hitTimeTrouble = false;
          for (let p = 0; p < ca.plies.length; p++) {
            const ply = ca.plies[p];
            if (!ply || ply.color !== userColor) continue;
            if (ply.remainingSec != null && Number.isFinite(ply.remainingSec) && ply.remainingSec <= TIME_TROUBLE_SEC) {
              hitTimeTrouble = true;
            }
            if (ply.timeSpentSec != null && Number.isFinite(ply.timeSpentSec)) {
              moveTimeSum += ply.timeSpentSec;
              moveTimeCount++;
            }
          }
          if (hitTimeTrouble) timeTroubleGames++;
        }
      }

      const userRating = userColor === 'w' ? sample.whiteRating : sample.blackRating;
      enriched.push({
        origIdx: i,
        endTime,
        result,
        rating: userRating,
        date: inferDateString(g, parsed.headers, endTime),
        opponent: sample.opponent,
        speedLabel: sample.speedLabel,
        sample
      });
    }

    white.winPct = pct(white.wins, white.games);
    black.winPct = pct(black.wins, black.games);

    // Chronological order (oldest -> newest) for ratingTrend & ratingDelta.
    const hasTimestamps = enriched.some((e) => e.endTime > 0);
    const chrono = enriched.slice().sort((a, b) => {
      if (hasTimestamps && a.endTime !== b.endTime) return a.endTime - b.endTime;
      return b.origIdx - a.origIdx;
    });
    const ratingTrend = [];
    for (let i = 0; i < chrono.length; i++) {
      const e = chrono[i];
      if (e.rating == null) continue;
      ratingTrend.push({
        idx: ratingTrend.length,
        rating: e.rating,
        result: e.result,
        date: e.date,
        opponent: e.opponent,
        speedLabel: e.speedLabel
      });
    }
    const ratingDelta = ratingTrend.length >= 2
      ? ratingTrend[ratingTrend.length - 1].rating - ratingTrend[0].rating
      : null;

    // Most recent loss (newest-first).
    const newestFirst = enriched.slice().sort((a, b) => {
      if (hasTimestamps && a.endTime !== b.endTime) return b.endTime - a.endTime;
      return a.origIdx - b.origIdx;
    });
    let worstGame = null;
    for (let i = 0; i < newestFirst.length; i++) {
      if (newestFirst[i].result === 'loss') {
        worstGame = newestFirst[i].sample;
        break;
      }
    }

    const allOpenings = Object.keys(openingMap).map((k) => {
      const b = openingMap[k];
      const eco = pickMostFrequentEco(b.ecoCounts, b.firstEco);
      const displayName = eco ? eco + ' ' + b.family : b.family;
      return {
        family: b.family,
        eco,
        displayName,
        games: b.games,
        wins: b.wins,
        draws: b.draws,
        losses: b.losses,
        winRate: pct(b.wins, b.games),
        sampleGame: b.sampleGame
      };
    });
    allOpenings.sort((a, b) => (b.games - a.games) || (b.winRate - a.winRate) || a.displayName.localeCompare(b.displayName));

    const eligible = allOpenings.filter((o) => o.games >= MIN_OPENING_GAMES);
    const bestSorted = eligible.slice().sort(sortBest);
    const worstSorted = eligible.slice().sort(sortWorst);

    let best = [];
    let worst = [];
    if (eligible.length === 1) {
      if (eligible[0].winRate < 50) worst = [eligible[0]];
      else best = [eligible[0]];
    } else if (eligible.length > 1) {
      const bestCount = Math.min(3, Math.ceil(eligible.length / 2));
      best = bestSorted.slice(0, bestCount);
      const used = new Set(best.map((o) => o.family.toLowerCase()));
      for (let i = 0; i < worstSorted.length && worst.length < 3; i++) {
        const item = worstSorted[i];
        if (!used.has(item.family.toLowerCase())) {
          worst.push(item);
        }
      }
    }

    return {
      totalGames,
      overview: {
        wins,
        draws,
        losses,
        winPct: pct(wins, totalGames),
        drawPct: pct(draws, totalGames),
        lossPct: pct(losses, totalGames),
        white,
        black,
        ratingTrend,
        ratingDelta
      },
      openings: {
        best,
        worst,
        all: allOpenings,
        minGames: MIN_OPENING_GAMES
      },
      clockAndFinish: {
        clockedGames,
        timeTroubleGames,
        timeTroublePct: clockedGames > 0 ? pct(timeTroubleGames, clockedGames) : null,
        avgMoveTimeSec: moveTimeCount > 0 ? Number((moveTimeSum / moveTimeCount).toFixed(1)) : null,
        lossReasons,
        winReasons
      },
      worstGame,
      analyzedAt: nowMs
    };
  }

  /**
   * Checks sessionStorage cache (10-minute TTL unless opts.force === true), fetches games via
   * opts.GameFeed.fetchGames, runs analyzeGames, caches, and returns the report.
   */
  async function fetchAndAnalyze(platform, username, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const p = normalizePlatform(platform);
    const u = typeof username === 'string' ? username.trim() : '';
    if (!p) throw new Error('Unsupported platform "' + String(platform) + '".');
    if (!u) throw new Error('Please enter a username.');

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    if (options.force !== true) {
      const cached = getCached(p, u, { nowMs });
      if (cached) return cached;
    }

    const feed = options.GameFeed || (typeof window !== 'undefined' && window.GameFeed) || null;
    if (!feed || typeof feed.fetchGames !== 'function') {
      throw new Error('GameFeed is unavailable.');
    }

    const games = await feed.fetchGames(p, u, {
      max: options.max || DEFAULT_MAX_GAMES,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      now: nowMs
    });

    const report = analyzeGames(games, Object.assign({}, options, { nowMs }));
    saveToCache(p, u, report, nowMs);
    return report;
  }

  return {
    CACHE_KEY,
    CACHE_TTL_MS,
    getCached,
    clearCache,
    extractFamily,
    parseTermination,
    analyzeGames,
    fetchAndAnalyze
  };
});
