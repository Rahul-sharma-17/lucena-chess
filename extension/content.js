/* Tempo Companion — Unofficial MV3 content script.
 * Not affiliated with Chess.com or Lichess.
 */
const TEMPO_BASE_URL = 'http://127.0.0.1:8080'; // Replace with your deployed Tempo URL

(function initTempoCompanion(root) {
  'use strict';

  const BUTTON_MARKER_ATTR = 'data-tempo-btn';
  const MOUNT_MARKER_ATTR = 'data-tempo-mount';
  const URL_DATA_ATTR = 'data-tempo-url';
  const FALLBACK_ATTR = 'data-tempo-fallback';
  const BUTTON_LABEL = 'Review Free with Dex';
  const OBSERVER_DEBOUNCE_MS = 180;

  const LICHESS_SKIP_ROUTES = new Set([
    'analysis',
    'training',
    'settings',
    'accounts',
    'streamer',
    'features',
    'practice',
    'insights',
    'timeline',
    'messages',
    'feedback',
    'security',
    'calendar'
  ]);

  const CHESSCOM_PLAYER_SELECTORS = [
    '[data-test-element="user-tagline-username"]',
    '.user-username-component',
    '.player-component .user-username-link',
    'a[href*="/member/"]'
  ];

  const CHESSCOM_BOTTOM_SCOPES = [
    '#board-layout-player-bottom',
    '.player-bottom',
    '[data-test-element="player-bottom"]'
  ];

  const CHESSCOM_GAMEOVER_SELECTORS = [
    '.game-over-modal-container',
    '.game-over-header-component',
    '.game-over-dialog-content',
    '.game-over-message-component',
    '.game-over-buttons-component',
    '.live-game-over-buttons-component',
    '[data-cy="game-over-modal"]',
    '[data-test-element="game-over-modal"]'
  ];

  const CHESSCOM_REVIEW_SELECTORS = [
    '[data-cy="game-over-review-button"]',
    'a[href*="/analysis/game/"]'
  ];

  const CHESSCOM_RESULT_SELECTORS = [
    '.game-result',
    '.result-component',
    '.vertical-move-list-result',
    '.move-list-result-component',
    '.game-over-header-title',
    '.header-title-component',
    '.game-over-header-component',
    '.game-over-message-component',
    '.live-game-buttons-component',
    '.vertical-move-list .result',
    '.move-list .result'
  ];

  const CHESSCOM_MOUNT_SELECTORS = [
    '.game-over-buttons-component',
    '.live-game-over-buttons-component',
    '.game-over-dialog-content',
    '.game-over-modal-container .board-modal-body',
    '#board-layout-sidebar',
    '.board-layout-sidebar'
  ];

  const LICHESS_RESULT_SELECTORS = [
    '.game__meta .status',
    '.rcontrols .result',
    '.rcontrols .status',
    '.result-wrap .result',
    '.result-wrap .status'
  ];

  const LICHESS_MOUNT_SELECTORS = [
    '.rcontrols .follow-up',
    '.rcontrols',
    '.round__side',
    '.analyse__side'
  ];

  const CHESSCOM_RESULT_RE = /(?:^|\s)(?:1-0|0-1|½-½|1\/2-1\/2)(?:$|\s)|\b(?:you\s+won|you\s+lost|white\s+won|black\s+won|won|draw|drawn|checkmate|resign(?:ed|ation)|stalemate|timeout|time\s+out|on\s+time|insufficient\s+material|threefold\s+repetition|by\s+agreement|by\s+abandonment|game\s+over)\b/i;
  const LICHESS_RESULT_RE = /(?:^|\s)(?:1-0|0-1|½-½|1\/2-1\/2)(?:$|\s)|\b(?:checkmate|resign(?:ed|ation)?|draw|drawn|stalemate|time\s*out|out\s*of\s*time|flag(?:ged)?|victorious|repetition|insufficient|agreement|cheat\s*detected)\b/i;
  const SCORE_RE = /(?:^|\s)(?:1-0|0-1|½-½|1\/2-1\/2)(?:$|\s)/;
  const ABORTED_RE = /\bgame\s+aborted\b|\baborted\b/i;
  const GENERIC_USERNAMES = new Set(['anonymous', 'opponent', 'computer', 'stockfish']);
  const VALID_USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/;

  function stripQueryAndHash(pathname) {
    return String(pathname || '').split(/[?#]/)[0];
  }

  function normalizeBaseUrl(baseUrl) {
    return String(baseUrl || TEMPO_BASE_URL).replace(/\/+$/, '');
  }

  function getText(el) {
    if (!el) return '';
    return String(el.textContent || el.innerText || '').replace(/\s+/g, ' ').trim();
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      try {
        const style = window.getComputedStyle(el);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) {
          return false;
        }
      } catch (_) {
        // Ignore style lookup errors in detached/mock nodes
      }
    }
    return true;
  }

  function queryAll(scope, selector) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return [];
    return Array.from(scope.querySelectorAll(selector));
  }

  function queryOne(scope, selector) {
    if (!scope || typeof scope.querySelector !== 'function') return null;
    return scope.querySelector(selector);
  }

  function sanitizeUsername(raw) {
    const cleaned = String(raw || '').trim().replace(/^@+/, '');
    if (!cleaned || !VALID_USERNAME_RE.test(cleaned)) return '';
    if (GENERIC_USERNAMES.has(cleaned.toLowerCase())) return '';
    return cleaned;
  }

  function extractUsernameFromHref(href) {
    const match = String(href || '').match(/\/member\/([^/?#]+)/i);
    if (!match) return '';
    try {
      return sanitizeUsername(decodeURIComponent(match[1]));
    } catch (_) {
      return sanitizeUsername(match[1]);
    }
  }

  function extractChessComGameId(pathname) {
    const clean = stripQueryAndHash(pathname);
    const match = clean.match(/^\/(?:analysis\/)?game\/(?:(?:live|daily|computer|arena|club)\/)?(\d+)(?:\/|$)/i);
    return match ? match[1] : null;
  }

  function isChessComAnalysisRoute(pathname) {
    return /^\/analysis\/game\//i.test(stripQueryAndHash(pathname));
  }

  function extractChessComUsernameFromScope(scope) {
    for (const selector of CHESSCOM_PLAYER_SELECTORS) {
      const nodes = queryAll(scope, selector);
      for (const node of nodes) {
        if (!isElementVisible(node)) continue;
        const fromText = sanitizeUsername(getText(node));
        if (fromText) return fromText;
        if (typeof node.getAttribute === 'function') {
          const fromHref = extractUsernameFromHref(node.getAttribute('href'));
          if (fromHref) return fromHref;
        }
      }
    }
    return '';
  }

  function extractChessComUsername(doc) {
    if (!doc) return '';
    for (const scopeSelector of CHESSCOM_BOTTOM_SCOPES) {
      const scope = queryOne(doc, scopeSelector);
      if (scope) {
        const name = extractChessComUsernameFromScope(scope);
        if (name) return name;
      }
    }
    return extractChessComUsernameFromScope(doc);
  }

  function hasChessComReviewButton(doc) {
    for (const selector of CHESSCOM_REVIEW_SELECTORS) {
      const nodes = queryAll(doc, selector);
      if (nodes.some(isElementVisible)) return true;
    }
    const actionScopes = [
      '.game-over-modal-container',
      '.game-over-buttons-component',
      '.live-game-over-buttons-component',
      '.live-game-buttons-component',
      '#board-layout-sidebar',
      '.board-layout-sidebar'
    ];
    for (const scopeSelector of actionScopes) {
      const scope = queryOne(doc, scopeSelector);
      if (!scope) continue;
      const controls = queryAll(scope, 'button, a');
      for (const ctrl of controls) {
        if (!isElementVisible(ctrl)) continue;
        if (/^(?:game\s+)?review$/i.test(getText(ctrl))) return true;
      }
    }
    return false;
  }

  function isChessComFinished(doc, pathname) {
    if (isChessComAnalysisRoute(pathname)) return true;
    if (!doc) return false;

    for (const selector of CHESSCOM_RESULT_SELECTORS) {
      const nodes = queryAll(doc, selector);
      for (const node of nodes) {
        if (!isElementVisible(node)) continue;
        const text = getText(node);
        if (!text) continue;
        if (ABORTED_RE.test(text) && !SCORE_RE.test(text)) return false;
        if (CHESSCOM_RESULT_RE.test(text)) return true;
      }
    }

    for (const selector of CHESSCOM_GAMEOVER_SELECTORS) {
      const node = queryOne(doc, selector);
      if (!node || !isElementVisible(node)) continue;
      const text = getText(node);
      if (ABORTED_RE.test(text) && !SCORE_RE.test(text)) return false;
      return true;
    }

    return hasChessComReviewButton(doc);
  }

  function buildChessComReviewUrl(gameId, username, baseUrl) {
    const base = normalizeBaseUrl(baseUrl);
    if (!gameId) return null;
    if (username) {
      return `${base}/?platform=chesscom&user=${encodeURIComponent(username)}&gameId=${encodeURIComponent(gameId)}`;
    }
    return `${base}/?platform=chesscom&gameId=${encodeURIComponent(gameId)}`;
  }

  function extractLichessGameId(pathname) {
    const clean = stripQueryAndHash(pathname);
    const match = clean.match(/^\/([A-Za-z0-9]{8})(?:\/(?:white|black))?\/?$/);
    if (!match) return null;
    const id = match[1];
    if (LICHESS_SKIP_ROUTES.has(id.toLowerCase())) return null;
    return id;
  }

  function isLichessFinished(doc) {
    if (!doc) return false;

    for (const selector of LICHESS_RESULT_SELECTORS) {
      const nodes = queryAll(doc, selector);
      for (const node of nodes) {
        if (!isElementVisible(node)) continue;
        const text = getText(node);
        if (!text) continue;
        if (ABORTED_RE.test(text) && !SCORE_RE.test(text)) return false;
        if (LICHESS_RESULT_RE.test(text)) return true;
      }
    }

    const resultWrap = queryOne(doc, '.result-wrap');
    if (resultWrap && isElementVisible(resultWrap)) {
      const wrapText = getText(resultWrap);
      if (wrapText && !(ABORTED_RE.test(wrapText) && !SCORE_RE.test(wrapText))) {
        return true;
      }
    }

    const followUp = queryOne(doc, '.rcontrols .follow-up');
    if (followUp && isElementVisible(followUp)) {
      return true;
    }

    return false;
  }

  function buildLichessReviewUrl(gameId, baseUrl) {
    const base = normalizeBaseUrl(baseUrl);
    if (!gameId) return null;
    return `${base}/?lichessId=${encodeURIComponent(gameId)}`;
  }

  function detectTargetFromLocation(loc, doc, baseUrl) {
    const hostname = String((loc && loc.hostname) || '').toLowerCase();
    const pathname = String((loc && loc.pathname) || '');

    if (hostname === 'www.chess.com' || hostname === 'chess.com') {
      const gameId = extractChessComGameId(pathname);
      if (!gameId || !isChessComFinished(doc, pathname)) return null;
      const username = extractChessComUsername(doc);
      const url = buildChessComReviewUrl(gameId, username, baseUrl);
      return { platform: 'chesscom', gameId, username, url };
    }

    if (hostname === 'lichess.org' || hostname.endsWith('.lichess.org')) {
      const gameId = extractLichessGameId(pathname);
      if (!gameId || !isLichessFinished(doc)) return null;
      const url = buildLichessReviewUrl(gameId, baseUrl);
      return { platform: 'lichess', gameId, username: '', url };
    }

    return null;
  }

  function findPreferredMountTarget(doc, platform) {
    const selectors = platform === 'chesscom' ? CHESSCOM_MOUNT_SELECTORS : LICHESS_MOUNT_SELECTORS;
    for (const selector of selectors) {
      const el = queryOne(doc, selector);
      if (el && isElementVisible(el)) return el;
    }
    return null;
  }

  function createKnightIcon(doc) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('tempo-ext-icon');

    const path = doc.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M7 20h10M8 20c0-3 1-5 3-7-2 0-4-2-4-5l3-3 1-3 2 1 3 3c2 2 3 4 3 7 0 3-1 5-2 7');
    svg.appendChild(path);
    return svg;
  }

  function createReviewButton(doc, url) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'tempo-ext-btn';
    btn.setAttribute(BUTTON_MARKER_ATTR, 'true');
    btn.setAttribute(URL_DATA_ATTR, url);
    btn.setAttribute('aria-label', `${BUTTON_LABEL} in Tempo`);
    btn.setAttribute('title', 'Open this game in Tempo for free Stockfish analysis');

    const icon = createKnightIcon(doc);
    const label = doc.createElement('span');
    label.className = 'tempo-ext-label';
    label.textContent = BUTTON_LABEL;

    btn.appendChild(icon);
    btn.appendChild(label);

    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const targetUrl = btn.getAttribute(URL_DATA_ATTR);
      if (targetUrl) {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
    });

    return btn;
  }

  function removeExistingButtons(doc) {
    for (const btn of queryAll(doc, `[${BUTTON_MARKER_ATTR}="true"]`)) {
      if (btn.parentNode) btn.parentNode.removeChild(btn);
    }
    for (const mount of queryAll(doc, `[${MOUNT_MARKER_ATTR}="true"]`)) {
      if (mount.parentNode) mount.parentNode.removeChild(mount);
    }
  }

  function mountButton(doc, btn, platform) {
    const preferred = findPreferredMountTarget(doc, platform);
    if (preferred) {
      let wrap = btn.parentElement;
      if (!wrap || wrap.getAttribute(MOUNT_MARKER_ATTR) !== 'true') {
        wrap = doc.createElement('div');
        wrap.className = 'tempo-ext-mount';
        wrap.setAttribute(MOUNT_MARKER_ATTR, 'true');
      }
      btn.classList.remove('tempo-ext-btn--floating');
      btn.removeAttribute(FALLBACK_ATTR);
      if (btn.parentElement !== wrap) {
        wrap.appendChild(btn);
      }
      if (wrap.parentElement !== preferred) {
        preferred.appendChild(wrap);
      }
      return;
    }

    if (!doc.body) return;
    const oldWrap = btn.parentElement;
    btn.classList.add('tempo-ext-btn--floating');
    btn.setAttribute(FALLBACK_ATTR, 'true');
    if (btn.parentElement !== doc.body) {
      doc.body.appendChild(btn);
    }
    if (oldWrap && oldWrap.getAttribute(MOUNT_MARKER_ATTR) === 'true' && oldWrap.childElementCount === 0) {
      if (oldWrap.parentNode) oldWrap.parentNode.removeChild(oldWrap);
    }
  }

  function isOwnNode(node) {
    if (!node) return false;
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest(`[${BUTTON_MARKER_ATTR}="true"], [${MOUNT_MARKER_ATTR}="true"]`));
  }

  function syncButton() {
    const target = detectTargetFromLocation(window.location, document, TEMPO_BASE_URL);
    const existing = queryAll(document, `[${BUTTON_MARKER_ATTR}="true"]`);

    if (!target || !target.url) {
      if (existing.length > 0) removeExistingButtons(document);
      return;
    }

    let btn = existing[0] || null;
    if (existing.length > 1) {
      for (let i = 1; i < existing.length; i++) {
        const dup = existing[i];
        const dupParent = dup.parentElement;
        if (dup.parentNode) dup.parentNode.removeChild(dup);
        if (dupParent && dupParent.getAttribute(MOUNT_MARKER_ATTR) === 'true' && dupParent.childElementCount === 0) {
          if (dupParent.parentNode) dupParent.parentNode.removeChild(dupParent);
        }
      }
    }

    if (!btn) {
      btn = createReviewButton(document, target.url);
      mountButton(document, btn, target.platform);
      return;
    }

    if (btn.getAttribute(URL_DATA_ATTR) !== target.url) {
      btn.setAttribute(URL_DATA_ATTR, target.url);
    }

    const isFallback = btn.getAttribute(FALLBACK_ATTR) === 'true';
    const isDetached = !document.body || !document.body.contains(btn);
    if (isDetached || (isFallback && findPreferredMountTarget(document, target.platform))) {
      mountButton(document, btn, target.platform);
    }
  }

  function init() {
    let timer = null;
    let lastHref = window.location.href;

    const scheduleSync = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        lastHref = window.location.href;
        syncButton();
      }, OBSERVER_DEBOUNCE_MS);
    };

    syncButton();

    const observer = new MutationObserver((mutations) => {
      const hrefChanged = window.location.href !== lastHref;
      if (hrefChanged) {
        scheduleSync();
        return;
      }
      const hasExternalChange = mutations.some(
        (m) => !isOwnNode(m.target)
      );
      if (hasExternalChange) {
        scheduleSync();
      }
    });

    if (document.documentElement) {
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true
      });
    }

    window.addEventListener('popstate', scheduleSync);
    window.addEventListener('hashchange', scheduleSync);
  }

  const api = {
    TEMPO_BASE_URL,
    BUTTON_MARKER_ATTR,
    BUTTON_LABEL,
    LICHESS_SKIP_ROUTES,
    extractChessComGameId,
    isChessComAnalysisRoute,
    extractChessComUsername,
    isChessComFinished,
    buildChessComReviewUrl,
    extractLichessGameId,
    isLichessFinished,
    buildLichessReviewUrl,
    detectTargetFromLocation
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
