(function () {
  'use strict';

  const LICHESS_ID_RE = /^[A-Za-z0-9]{8,12}$/;
  const BASE64URL_RE = /^[A-Za-z0-9\-_]+={0,2}$/;
  const PGN_TAG_PAIR_RE = /\[[A-Za-z0-9_]+\s+"(?:\\.|[^"\\])*"\]/g;
  const PGN_COMMENT_RE = /\{[^}]*\}/g;
  const PGN_MOVE_RE = /(?:^|[\s\r\n])\d+\.(?:\.\.)?\s*(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)/;
  const PGN_LINK_RE = /^\s*\[Link\s+"((?:\\.|[^"\\])*)"\]/mi;

  function makeError(message, extras) {
    const err = new Error(message);
    if (extras && typeof extras === 'object') {
      const keys = Object.keys(extras);
      for (let i = 0; i < keys.length; i++) {
        err[keys[i]] = extras[keys[i]];
      }
    }
    return err;
  }

  function normalizePlatform(value) {
    if (typeof value !== 'string') return '';
    const p = value.trim().toLowerCase();
    if (p === 'chesscom' || p === 'chess.com') return 'chesscom';
    return p;
  }

  function unescapePgnHeader(value) {
    return String(value || '').replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
  }

  function extractUrlTail(raw) {
    if (typeof raw !== 'string') return '';
    const stripped = raw.trim().split(/[?#]/)[0].replace(/\/+$/, '');
    if (!stripped) return '';
    const idx = stripped.lastIndexOf('/');
    const tail = idx === -1 ? stripped : stripped.slice(idx + 1);
    return tail.trim().toLowerCase();
  }

  function looksLikePgn(text) {
    if (typeof text !== 'string') return false;
    const trimmed = text.trim();
    if (!trimmed) return false;
    const body = trimmed.replace(PGN_TAG_PAIR_RE, ' ').replace(PGN_COMMENT_RE, ' ');
    return PGN_MOVE_RE.test(body);
  }

  function parseParams(search, hash) {
    const rawSearch = typeof search === 'string' ? search.replace(/^\?/, '') : '';
    const rawHash = typeof hash === 'string' ? hash.replace(/^#/, '') : '';

    if (rawSearch) {
      const sp = new URLSearchParams(rawSearch);

      if (sp.has('lichessId')) {
        return {
          kind: 'lichess',
          gameId: (sp.get('lichessId') || '').trim(),
        };
      }

      const platform = normalizePlatform(sp.get('platform'));
      if (platform === 'chesscom' && sp.has('gameId')) {
        return {
          kind: 'chesscom',
          user: (sp.get('user') || '').trim(),
          gameId: (sp.get('gameId') || '').trim(),
        };
      }

      if (sp.has('pgn')) {
        return {
          kind: 'pgn',
          encoded: (sp.get('pgn') || '').trim(),
        };
      }
    }

    if (rawHash) {
      const hp = new URLSearchParams(rawHash);
      if (hp.has('pgn')) {
        return {
          kind: 'pgn',
          encoded: (hp.get('pgn') || '').trim(),
        };
      }
    }

    return null;
  }

  function bytesToBase64(bytes) {
    if (typeof btoa === 'function') {
      const chunkSize = 0x8000;
      let binary = '';
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
        binary += String.fromCharCode.apply(null, chunk);
      }
      return btoa(binary);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
    throw makeError('Base64 encoding is unavailable in this environment.', { code: 'UNAVAILABLE' });
  }

  function encodePgn(pgn) {
    if (typeof pgn !== 'string') {
      throw makeError('PGN must be a string.', { code: 'INPUT' });
    }
    let b64;
    if (typeof TextEncoder === 'function' && typeof btoa === 'function') {
      b64 = bytesToBase64(new TextEncoder().encode(pgn));
    } else if (typeof Buffer !== 'undefined') {
      b64 = Buffer.from(pgn, 'utf8').toString('base64');
    } else {
      throw makeError('UTF-8 base64 encoding is unavailable in this environment.', { code: 'UNAVAILABLE' });
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function decodePgn(b64url) {
    if (typeof b64url !== 'string') {
      throw makeError('Malformed base64url PGN data.', { code: 'INVALID_BASE64' });
    }
    const clean = b64url.trim();
    if (!clean) {
      throw makeError('Encoded PGN link is empty.', { code: 'INVALID_BASE64' });
    }
    if (!BASE64URL_RE.test(clean)) {
      throw makeError('Malformed base64url PGN data.', { code: 'INVALID_BASE64' });
    }

    const unpadded = clean.replace(/=+$/, '');
    if (unpadded.length === 0 || unpadded.length % 4 === 1) {
      throw makeError('Malformed base64url PGN data.', { code: 'INVALID_BASE64' });
    }
    if (clean.length !== unpadded.length && clean.length % 4 !== 0) {
      throw makeError('Malformed base64url PGN data.', { code: 'INVALID_BASE64' });
    }

    const padLen = (4 - (unpadded.length % 4)) % 4;
    const b64 = unpadded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);

    if (typeof atob === 'function') {
      let binary;
      try {
        binary = atob(b64);
      } catch (err) {
        throw makeError('Malformed base64url PGN data.', { code: 'INVALID_BASE64', cause: err });
      }
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      if (typeof TextDecoder === 'function') {
        try {
          return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch (err) {
          throw makeError('Encoded PGN data is not valid UTF-8.', { code: 'INVALID_UTF8', cause: err });
        }
      }
      if (typeof Buffer !== 'undefined') {
        return Buffer.from(bytes).toString('utf8');
      }
      throw makeError('UTF-8 decoding is unavailable in this environment.', { code: 'UNAVAILABLE' });
    }

    if (typeof Buffer !== 'undefined') {
      return Buffer.from(b64, 'base64').toString('utf8');
    }

    throw makeError('Base64 decoding is unavailable in this environment.', { code: 'UNAVAILABLE' });
  }

  function resolveFetch(opts) {
    if (opts && typeof opts.fetchImpl === 'function') return opts.fetchImpl;
    if (typeof fetch === 'function') return fetch;
    throw makeError('Network fetch is unavailable in this environment.', { code: 'UNAVAILABLE' });
  }

  async function resolveLichess(gameId, opts) {
    const id = typeof gameId === 'string' ? gameId.trim() : '';
    if (!LICHESS_ID_RE.test(id)) {
      throw makeError('Invalid Lichess game ID. Expected 8–12 letters or digits.', {
        code: 'INVALID_ID',
        platform: 'lichess',
      });
    }

    const fetchImpl = resolveFetch(opts);
    const url = 'https://lichess.org/game/export/'
      + encodeURIComponent(id)
      + '?clocks=true&evals=true&opening=true';

    let res;
    try {
      res = opts && opts.signal
        ? await fetchImpl(url, { signal: opts.signal })
        : await fetchImpl(url);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw makeError('Unable to reach Lichess — check your connection or try again.', {
        code: 'NETWORK',
        platform: 'lichess',
        cause: err,
      });
    }

    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      if (status === 404) {
        throw makeError('Lichess game not found.', { code: 'HTTP', status: 404, platform: 'lichess' });
      }
      if (status === 429) {
        throw makeError('Lichess rate limit reached — please try again shortly.', {
          code: 'HTTP',
          status: 429,
          platform: 'lichess',
        });
      }
      throw makeError('Lichess returned an error (HTTP ' + status + '). Please try again.', {
        code: 'HTTP',
        status,
        platform: 'lichess',
      });
    }

    let pgn;
    try {
      pgn = (await res.text()).trim();
    } catch (err) {
      throw makeError('Received invalid PGN data from Lichess.', {
        code: 'PARSE',
        platform: 'lichess',
        cause: err,
      });
    }

    if (!looksLikePgn(pgn)) {
      throw makeError('Lichess game contains no valid PGN moves.', {
        code: 'INVALID_PGN',
        platform: 'lichess',
      });
    }

    return {
      pgn,
      source: 'lichess',
      label: 'Lichess game ' + id,
    };
  }

  function matchesChessComGame(g, targetId) {
    if (!g || typeof g !== 'object') return false;
    const target = String(targetId || '').trim().toLowerCase();
    if (!target) return false;

    if (g.id !== undefined && g.id !== null) {
      const idStr = String(g.id).trim().toLowerCase();
      if (idStr && (idStr === target || extractUrlTail(idStr) === target)) {
        return true;
      }
    }

    if (typeof g.url === 'string' && g.url.trim()) {
      const urlStr = g.url.trim().toLowerCase();
      if (urlStr === target || extractUrlTail(urlStr) === target) {
        return true;
      }
    }

    if (typeof g.pgn === 'string' && g.pgn) {
      const m = PGN_LINK_RE.exec(g.pgn);
      if (m) {
        const linkVal = unescapePgnHeader(m[1]);
        if (linkVal.toLowerCase() === target || extractUrlTail(linkVal) === target) {
          return true;
        }
      }
    }

    return false;
  }

  async function resolveChessCom(user, gameId, opts) {
    const cleanUser = typeof user === 'string' ? user.trim() : '';
    const cleanId = typeof gameId === 'string' || typeof gameId === 'number'
      ? String(gameId).trim()
      : '';

    if (!cleanUser) {
      throw makeError('Missing Chess.com username in link.', {
        code: 'INPUT',
        platform: 'chesscom',
      });
    }
    if (!cleanId) {
      throw makeError('Missing Chess.com game ID in link.', {
        code: 'INPUT',
        platform: 'chesscom',
      });
    }

    const GameFeed = (opts && opts.GameFeed)
      || (typeof window !== 'undefined' ? window.GameFeed : null);
    if (!GameFeed || typeof GameFeed.fetchChessCom !== 'function') {
      throw makeError('Chess.com game loader is unavailable.', {
        code: 'UNAVAILABLE',
        platform: 'chesscom',
      });
    }

    const feedOpts = { max: 50, maxArchives: 6 };
    if (opts && typeof opts.fetchImpl === 'function') feedOpts.fetchImpl = opts.fetchImpl;
    if (opts && opts.signal) feedOpts.signal = opts.signal;

    const games = await GameFeed.fetchChessCom(cleanUser, feedOpts);
    const list = Array.isArray(games) ? games : [];
    let matched = null;
    for (let i = 0; i < list.length; i++) {
      if (matchesChessComGame(list[i], cleanId)) {
        matched = list[i];
        break;
      }
    }

    if (!matched) {
      throw makeError(
        'Chess.com game "' + cleanId + '" was not found in ' + cleanUser + '\'s recent archives.',
        { code: 'NOT_FOUND', platform: 'chesscom' }
      );
    }

    const pgn = typeof matched.pgn === 'string' ? matched.pgn.trim() : '';
    if (!looksLikePgn(pgn)) {
      throw makeError('Matched Chess.com game contains no valid PGN moves.', {
        code: 'INVALID_PGN',
        platform: 'chesscom',
      });
    }

    return {
      pgn,
      source: 'chesscom',
      label: 'Chess.com game ' + cleanId + ' (' + cleanUser + ')',
    };
  }

  async function resolve(params, opts) {
    if (!params || typeof params !== 'object') {
      throw makeError('Invalid deep-link parameters.', { code: 'INPUT' });
    }
    const options = opts && typeof opts === 'object' ? opts : {};

    if (params.kind === 'lichess') {
      return resolveLichess(params.gameId, options);
    }

    if (params.kind === 'chesscom') {
      return resolveChessCom(params.user, params.gameId, options);
    }

    if (params.kind === 'pgn') {
      const pgn = decodePgn(params.encoded).trim();
      if (!looksLikePgn(pgn)) {
        throw makeError('Decoded link data does not look like valid PGN text.', {
          code: 'INVALID_PGN',
          platform: 'pgn',
        });
      }
      return {
        pgn,
        source: 'pgn',
        label: 'Shared PGN link',
      };
    }

    throw makeError('Unsupported deep-link type "' + String(params.kind) + '".', { code: 'INPUT' });
  }

  function clearUrl(win) {
    const target = win || (typeof window !== 'undefined' ? window : null);
    if (
      !target
      || !target.history
      || typeof target.history.replaceState !== 'function'
      || !target.location
      || typeof target.location.pathname !== 'string'
    ) {
      return false;
    }
    try {
      target.history.replaceState(null, '', target.location.pathname);
      return true;
    } catch (_) {
      return false;
    }
  }

  const api = {
    parseParams,
    encodePgn,
    decodePgn,
    resolve,
    clearUrl,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.DeepLink = api;
  }
  return api;
})();
