(function () {
  'use strict';

  const STORAGE_KEY = 'tempoHandles';
  const DEFAULT_MAX = 10;
  const MAX_LIMIT = 50;
  const DEFAULT_MAX_ARCHIVES = 6;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const CHESSCOM_LOSSES = new Set([
    'checkmated',
    'timeout',
    'resigned',
    'abandoned',
    'lose',
    'kingofthehill',
    'threecheck',
  ]);
  const SPEED_LABELS = {
    ultrabullet: 'UltraBullet',
    bullet: 'Bullet',
    blitz: 'Blitz',
    rapid: 'Rapid',
    classical: 'Classical',
    daily: 'Daily',
    correspondence: 'Daily',
  };

  let memHandles = { chesscom: '', lichess: '', active: 'chesscom' };

  function normalizePlatform(platform) {
    if (typeof platform !== 'string') return null;
    const p = platform.trim().toLowerCase();
    if (p === 'chesscom' || p === 'chess.com' || p === 'chess') return 'chesscom';
    if (p === 'lichess' || p === 'lichess.org') return 'lichess';
    return null;
  }

  function sanitizeHandles(raw) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const chesscom = typeof obj.chesscom === 'string' ? obj.chesscom.trim() : '';
    const lichess = typeof obj.lichess === 'string' ? obj.lichess.trim() : '';
    const active = normalizePlatform(obj.active) || 'chesscom';
    return { chesscom, lichess, active };
  }

  function getStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const s = window.localStorage;
        if (typeof s.getItem === 'function' && typeof s.setItem === 'function') return s;
      }
    } catch (_) {
      // Blocked storage (privacy mode / sandboxed iframe)
    }
    try {
      if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
        const s = globalThis.localStorage;
        if (typeof s.getItem === 'function' && typeof s.setItem === 'function') return s;
      }
    } catch (_) {
      // Blocked or unconfigured global storage
    }
    return null;
  }

  function readHandles() {
    const store = getStorage();
    if (store) {
      try {
        const raw = store.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const clean = sanitizeHandles(parsed);
          memHandles = clean;
          return { ...clean };
        }
      } catch (_) {
        // Corrupt JSON or blocked read; fall back to in-memory copy
      }
    }
    return { ...sanitizeHandles(memHandles) };
  }

  function writeHandles(handles) {
    const clean = sanitizeHandles(handles);
    memHandles = clean;
    const store = getStorage();
    if (store) {
      try {
        store.setItem(STORAGE_KEY, JSON.stringify(clean));
      } catch (_) {
        // Ignore quota / security errors; in-memory fallback already updated
      }
    }
    return { ...clean };
  }

  function getHandles() {
    return readHandles();
  }

  function saveHandle(platform, username) {
    const p = normalizePlatform(platform);
    const cur = readHandles();
    if (!p) return cur;
    const name = typeof username === 'string' ? username.trim() : '';
    cur[p] = name;
    if (name) {
      cur.active = p;
    } else if (cur.active === p) {
      const other = p === 'chesscom' ? 'lichess' : 'chesscom';
      if (cur[other]) cur.active = other;
    }
    return writeHandles(cur);
  }

  function setActivePlatform(platform) {
    const p = normalizePlatform(platform);
    const cur = readHandles();
    if (!p) return cur;
    cur.active = p;
    return writeHandles(cur);
  }

  function clearHandle(platform) {
    const p = normalizePlatform(platform);
    const cur = readHandles();
    if (!p) return cur;
    cur[p] = '';
    if (cur.active === p) {
      const other = p === 'chesscom' ? 'lichess' : 'chesscom';
      if (cur[other]) cur.active = other;
    }
    return writeHandles(cur);
  }

  function clampMax(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX;
    return Math.max(1, Math.min(MAX_LIMIT, Math.floor(n)));
  }

  function toNullableInt(value) {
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

  function formatMinutes(seconds) {
    const s = Math.round(seconds);
    if (s <= 0) return '0';
    if (s % 60 === 0) return String(s / 60);
    if (s < 60) return s + 's';
    const m = s / 60;
    return String(Number(m.toFixed(1)));
  }

  function inferSpeed(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    if (seconds < 180) return 'bullet';
    if (seconds < 600) return 'blitz';
    if (seconds < 3600) return 'rapid';
    return 'classical';
  }

  function speedLabelFor(rawSpeed) {
    const s = typeof rawSpeed === 'string' ? rawSpeed.trim().toLowerCase() : '';
    if (!s) return '';
    if (SPEED_LABELS[s]) return SPEED_LABELS[s];
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function formatTimeControl(platform, raw, speedOrClass) {
    const p = normalizePlatform(platform);
    const speedKey = typeof speedOrClass === 'string' ? speedOrClass.trim().toLowerCase() : '';
    let label = speedLabelFor(speedKey);

    if (speedKey === 'daily' || speedKey === 'correspondence') {
      return 'Daily';
    }

    if (p === 'lichess') {
      if (raw && typeof raw === 'object') {
        const limit = Number(raw.limit);
        const inc = Number(raw.increment);
        if (Number.isFinite(limit) && limit >= 0) {
          if (!label) label = speedLabelFor(inferSpeed(limit));
          const incVal = Number.isFinite(inc) && inc >= 0 ? Math.round(inc) : 0;
          const tc = formatMinutes(limit) + '+' + incVal;
          return label ? label + ' ' + tc : tc;
        }
      }
      return label || 'Daily';
    }

    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed || trimmed === '-') {
        return label || '';
      }
      if (trimmed.includes('/')) {
        return 'Daily';
      }
      const match = /^(\d+)(?:\+(\d+))?$/.exec(trimmed);
      if (match) {
        const baseSec = Number(match[1]);
        const incSec = match[2] ? Number(match[2]) : 0;
        if (!label) label = speedLabelFor(inferSpeed(baseSec));
        const tc = formatMinutes(baseSec) + '+' + incSec;
        return label ? label + ' ' + tc : tc;
      }
      return label ? label + ' ' + trimmed : trimmed;
    }

    return label || '';
  }

  function unescapePgnHeader(value) {
    return value.replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
  }

  function extractPgnTag(pgn, tag) {
    if (typeof pgn !== 'string' || !pgn) return '';
    const re = new RegExp('^\\[' + tag + '\\s+"((?:\\\\.|[^"\\\\])*)"\\]', 'm');
    const m = re.exec(pgn);
    return m ? unescapePgnHeader(m[1]) : '';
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

  function extractOpening(pgn, explicitName) {
    if (typeof explicitName === 'string' && explicitName.trim()) {
      return explicitName.trim();
    }
    if (typeof pgn !== 'string' || !pgn) return '';
    const openingTag = extractPgnTag(pgn, 'Opening');
    if (openingTag && openingTag !== '?' && openingTag.toLowerCase() !== 'undefined') {
      return openingTag;
    }
    const ecoUrl = extractPgnTag(pgn, 'ECOUrl');
    if (ecoUrl) {
      return cleanEcoUrlName(ecoUrl);
    }
    return '';
  }

  function formatRelativeTime(ms, nowMs) {
    const t = Number(ms);
    if (!Number.isFinite(t) || t <= 0) return '';
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const diffSec = Math.floor((now - t) / 1000);
    if (diffSec < 60) return 'just now';
    if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm ago';
    if (diffSec < 86400) return Math.floor(diffSec / 3600) + 'h ago';
    if (diffSec < 7 * 86400) return Math.floor(diffSec / 86400) + 'd ago';
    const d = new Date(t);
    return MONTHS[d.getMonth()] + ' ' + d.getDate();
  }

  function resultForChessCom(res) {
    const s = typeof res === 'string' ? res.trim().toLowerCase() : '';
    if (s === 'win') return 'win';
    if (CHESSCOM_LOSSES.has(s)) return 'loss';
    return 'draw';
  }

  function resultFromPgn(pgn, userColor) {
    const tag = extractPgnTag(pgn, 'Result');
    if (tag === '1-0') return userColor === 'w' ? 'win' : 'loss';
    if (tag === '0-1') return userColor === 'b' ? 'win' : 'loss';
    return 'draw';
  }

  function resultForLichess(g, userColor) {
    if (!g || typeof g !== 'object') return 'draw';
    const winner = typeof g.winner === 'string' ? g.winner.trim().toLowerCase() : '';
    if (winner === 'white') return userColor === 'w' ? 'win' : 'loss';
    if (winner === 'black') return userColor === 'b' ? 'win' : 'loss';
    return 'draw';
  }

  function makeError(message, extras) {
    const err = new Error(message);
    if (extras && typeof extras === 'object') {
      Object.keys(extras).forEach((k) => {
        err[k] = extras[k];
      });
    }
    return err;
  }

  function resolveFetch(opts) {
    if (opts && typeof opts.fetchImpl === 'function') return opts.fetchImpl;
    if (typeof fetch === 'function') return fetch;
    throw makeError('Network fetch is unavailable in this environment.', { code: 'UNAVAILABLE' });
  }

  async function request(fetchImpl, url, init, platform, username) {
    const label = platform === 'lichess' ? 'Lichess' : 'Chess.com';
    let res;
    try {
      res = await fetchImpl(url, init);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw makeError(
        'Unable to reach ' + label + ' — check your connection or try again.',
        { code: 'NETWORK', platform, cause: err }
      );
    }

    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      if (status === 404) {
        throw makeError(
          'No ' + label + ' player found for "' + username + '".',
          { code: 'HTTP', status: 404, platform }
        );
      }
      if (status === 429) {
        throw makeError('Rate limited — try again shortly.', { code: 'HTTP', status: 429, platform });
      }
      throw makeError(
        label + ' returned an error (HTTP ' + status + '). Please try again.',
        { code: 'HTTP', status, platform }
      );
    }
    return res;
  }

  function normalizeChessComGame(g, queryUser, nowMs) {
    const wObj = g.white && typeof g.white === 'object' ? g.white : {};
    const bObj = g.black && typeof g.black === 'object' ? g.black : {};
    const white = typeof wObj.username === 'string' && wObj.username.trim() ? wObj.username.trim() : 'White';
    const black = typeof bObj.username === 'string' && bObj.username.trim() ? bObj.username.trim() : 'Black';
    const whiteRating = toNullableInt(wObj.rating);
    const blackRating = toNullableInt(bObj.rating);

    const lower = queryUser.toLowerCase();
    const isWhite = white.toLowerCase() === lower;
    const isBlack = black.toLowerCase() === lower;
    const userColor = isBlack && !isWhite ? 'b' : 'w';
    const userSide = userColor === 'w' ? wObj : bObj;

    const pgn = g.pgn.trim();
    const result = typeof userSide.result === 'string' && userSide.result.trim()
      ? resultForChessCom(userSide.result)
      : resultFromPgn(pgn, userColor);

    const opponent = userColor === 'w' ? black : white;
    const opponentRating = userColor === 'w' ? blackRating : whiteRating;
    const endTime = toUnixMs(g.end_time);
    const rawClass = typeof g.time_class === 'string' ? g.time_class.trim().toLowerCase() : '';
    const timeControl = formatTimeControl('chesscom', g.time_control, rawClass);
    const speedLabel = speedLabelFor(rawClass) || (timeControl.split(' ')[0] || '');
    const id = typeof g.uuid === 'string' && g.uuid
      ? g.uuid
      : (typeof g.url === 'string' && g.url ? g.url : 'chesscom-' + endTime + '-' + white + '-' + black);

    return {
      id,
      platform: 'chesscom',
      pgn,
      white,
      black,
      whiteRating,
      blackRating,
      userColor,
      result,
      opponent,
      opponentRating,
      timeControl,
      speedLabel,
      opening: extractOpening(pgn, ''),
      endTime,
      relativeTime: formatRelativeTime(endTime, nowMs),
    };
  }

  async function fetchChessCom(username, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const u = typeof username === 'string' ? username.trim() : '';
    if (!u) throw makeError('Please enter a Chess.com username.', { code: 'INPUT', platform: 'chesscom' });

    const max = clampMax(options.max);
    const maxArchivesRaw = Number(options.maxArchives);
    const maxArchives = Number.isFinite(maxArchivesRaw) && maxArchivesRaw > 0
      ? Math.max(1, Math.min(24, Math.floor(maxArchivesRaw)))
      : DEFAULT_MAX_ARCHIVES;
    const fetchImpl = resolveFetch(options);
    // Do NOT set a custom User-Agent or extra headers on Chess.com browser requests.
    const reqInit = options.signal ? { signal: options.signal } : {};

    const archivesUrl = 'https://api.chess.com/pub/player/' + encodeURIComponent(u.toLowerCase()) + '/games/archives';
    const archivesRes = await request(fetchImpl, archivesUrl, reqInit, 'chesscom', u);

    let archivesData;
    try {
      archivesData = await archivesRes.json();
    } catch (err) {
      throw makeError('Received invalid data from Chess.com.', { code: 'PARSE', platform: 'chesscom', cause: err });
    }

    const archives = Array.isArray(archivesData && archivesData.archives)
      ? archivesData.archives.filter((item) => typeof item === 'string' && item.trim())
      : [];
    if (archives.length === 0) return [];

    const collected = [];
    const seen = new Set();
    let fetchedCount = 0;

    for (let i = archives.length - 1; i >= 0 && fetchedCount < maxArchives; i--) {
      if (collected.length >= max) break;
      fetchedCount += 1;

      const monthRes = await request(fetchImpl, archives[i], reqInit, 'chesscom', u);
      let monthData;
      try {
        monthData = await monthRes.json();
      } catch (err) {
        throw makeError('Received invalid data from Chess.com.', { code: 'PARSE', platform: 'chesscom', cause: err });
      }

      const games = Array.isArray(monthData && monthData.games) ? monthData.games : [];
      for (let j = 0; j < games.length; j++) {
        const g = games[j];
        if (!g || typeof g !== 'object') continue;
        if (typeof g.pgn !== 'string' || !g.pgn.trim()) continue;
        const key = g.uuid || g.url || '';
        if (key) {
          if (seen.has(key)) continue;
          seen.add(key);
        }
        collected.push(g);
      }
    }

    collected.sort((a, b) => toUnixMs(b.end_time) - toUnixMs(a.end_time));
    return collected.slice(0, max).map((g) => normalizeChessComGame(g, u, options.now));
  }

  function parseLichessNdjson(text) {
    if (typeof text !== 'string') return [];
    const lines = text.trim().split(/\r?\n/).filter(Boolean);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object') out.push(obj);
      } catch (_) {
        // Defensively skip malformed NDJSON lines
      }
    }
    return out;
  }

  function normalizeLichessGame(g, queryUser, nowMs) {
    const players = g.players && typeof g.players === 'object' ? g.players : {};
    const wPlayer = players.white && typeof players.white === 'object' ? players.white : {};
    const bPlayer = players.black && typeof players.black === 'object' ? players.black : {};
    const wUser = wPlayer.user && typeof wPlayer.user === 'object' ? wPlayer.user : {};
    const bUser = bPlayer.user && typeof bPlayer.user === 'object' ? bPlayer.user : {};

    const white = (typeof wUser.name === 'string' && wUser.name.trim())
      || (typeof wUser.id === 'string' && wUser.id.trim())
      || (wPlayer.aiLevel ? 'Stockfish Lv ' + wPlayer.aiLevel : 'White');
    const black = (typeof bUser.name === 'string' && bUser.name.trim())
      || (typeof bUser.id === 'string' && bUser.id.trim())
      || (bPlayer.aiLevel ? 'Stockfish Lv ' + bPlayer.aiLevel : 'Black');

    const whiteRating = toNullableInt(wPlayer.rating);
    const blackRating = toNullableInt(bPlayer.rating);

    const lower = queryUser.toLowerCase();
    const isWhite = (typeof wUser.id === 'string' && wUser.id.toLowerCase() === lower)
      || (typeof wUser.name === 'string' && wUser.name.toLowerCase() === lower);
    const isBlack = (typeof bUser.id === 'string' && bUser.id.toLowerCase() === lower)
      || (typeof bUser.name === 'string' && bUser.name.toLowerCase() === lower);
    const userColor = isBlack && !isWhite ? 'b' : 'w';

    const opponent = userColor === 'w' ? black : white;
    const opponentRating = userColor === 'w' ? blackRating : whiteRating;
    const endTime = toUnixMs(g.lastMoveAt || g.createdAt || 0);
    const rawSpeed = typeof g.speed === 'string' && g.speed.trim()
      ? g.speed.trim().toLowerCase()
      : (typeof g.perf === 'string' ? g.perf.trim().toLowerCase() : '');
    const timeControl = formatTimeControl('lichess', g.clock, rawSpeed);
    const speedLabel = speedLabelFor(rawSpeed) || (timeControl.split(' ')[0] || '');
    const openingName = g.opening && typeof g.opening === 'object' ? g.opening.name : '';
    const pgn = g.pgn.trim();
    const id = typeof g.id === 'string' && g.id
      ? g.id
      : 'lichess-' + endTime + '-' + white + '-' + black;

    return {
      id,
      platform: 'lichess',
      pgn,
      white,
      black,
      whiteRating,
      blackRating,
      userColor,
      result: resultForLichess(g, userColor),
      opponent,
      opponentRating,
      timeControl,
      speedLabel,
      opening: extractOpening(pgn, openingName),
      endTime,
      relativeTime: formatRelativeTime(endTime, nowMs),
    };
  }

  async function fetchLichess(username, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const u = typeof username === 'string' ? username.trim() : '';
    if (!u) throw makeError('Please enter a Lichess username.', { code: 'INPUT', platform: 'lichess' });

    const max = clampMax(options.max);
    const fetchImpl = resolveFetch(options);
    const reqInit = { headers: { Accept: 'application/x-ndjson' } };
    if (options.signal) reqInit.signal = options.signal;

    const url = 'https://lichess.org/api/games/user/'
      + encodeURIComponent(u)
      + '?max=' + max
      + '&pgnInJson=true&clocks=true&evals=true&opening=true';
    const res = await request(fetchImpl, url, reqInit, 'lichess', u);

    let text;
    try {
      text = await res.text();
    } catch (err) {
      throw makeError('Received invalid data from Lichess.', { code: 'PARSE', platform: 'lichess', cause: err });
    }

    const parsed = parseLichessNdjson(text).filter(
      (g) => typeof g.pgn === 'string' && g.pgn.trim().length > 0
    );
    parsed.sort((a, b) => toUnixMs(b.lastMoveAt || b.createdAt) - toUnixMs(a.lastMoveAt || a.createdAt));
    return parsed.slice(0, max).map((g) => normalizeLichessGame(g, u, options.now));
  }

  async function fetchGames(platform, username, opts) {
    const p = normalizePlatform(platform);
    if (p === 'chesscom') return fetchChessCom(username, opts);
    if (p === 'lichess') return fetchLichess(username, opts);
    throw makeError('Unsupported platform "' + String(platform) + '".', { code: 'INPUT' });
  }

  const api = {
    STORAGE_KEY,
    getHandles,
    saveHandle,
    setActivePlatform,
    clearHandle,
    fetchChessCom,
    fetchLichess,
    fetchGames,
    parseLichessNdjson,
    formatTimeControl,
    extractOpening,
    formatRelativeTime,
    resultForChessCom,
    resultForLichess,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.GameFeed = api;
  }
  return api;
})();
