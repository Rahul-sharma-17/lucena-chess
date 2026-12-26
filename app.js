(function () {
  'use strict';
  const R = window.ChessReview, Chess = window.Chess, UciEngine = window.UciEngine;
  const $ = (s, r) => (r || document).querySelector(s);
  const ENGINE_URL_SINGLE = 'stockfish/stockfish-19-lite-single.js';
  const ENGINE_URL_MULTI = 'stockfish/stockfish-19-lite.js';
  const FILES = 'abcdefgh';

  /* ---------- label look (own artwork: colours plus simple glyphs) ---------- */
  const ICONS = {
    best: '<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.7L12 17.6 6.1 20.8l1.3-6.7L2.5 9.5l6.6-.8z"/></svg>',
    excellent: '<svg viewBox="0 0 24 24"><path d="M3 10.5h4V21H3zM9 21V10.8l3.6-7.1c1.5-.2 2.6 1 2.3 2.4L14.3 9H19c1.2 0 2.2 1.1 1.9 2.3l-1.5 7c-.2 1.2-1.300 2.100-2.500 2.100z"/></svg>',
    good: '<svg class="stroke" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M3.500 5.500c3-1 6-.7 8.500 1.200 2.500-1.900 5.500-2.200 8.500-1.200v12.500c-3-1-6-.7-8.500 1.200-2.500-1.900-5.500-2.200-8.500-1.200z"/></svg>',
    forced: '<svg class="stroke" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    miss: '<svg class="stroke" viewBox="0 0 24 24"><path d="M6.500 6.500l11 11M17.500 6.500l-11 11"/></svg>'
  };
  const LABEL = {
    brilliant: { name: 'Brilliant', color: '#1ec8b0', glyph: '!!', say: 'is brilliant', mood: 'cheer' },
    great: { name: 'Key move', color: '#5BA8F7', glyph: '!', say: 'is a key move', mood: 'cheer' },
    tricky: { name: 'Trap', color: '#a97be8', glyph: '!?', say: 'sets a trap', mood: 'think' },
    best: { name: 'Best', color: '#81B64C', icon: 'best', say: 'is best', mood: 'cheer' },
    excellent: { name: 'Excellent', color: '#9cc65a', icon: 'excellent', say: 'is excellent', mood: 'smile' },
    good: { name: 'Good', color: '#8fa479', icon: 'good', say: 'is good', mood: 'smile' },
    book: { name: 'Opening', color: '#c49a6c', icon: 'book', say: 'is an opening move', mood: 'smile' },
    forced: { name: 'Forced', color: '#7e848d', icon: 'forced', say: 'is forced', mood: 'smile' },
    inaccuracy: { name: 'Inaccuracy', color: '#f4c430', glyph: '?!', say: 'is an inaccuracy', mood: 'think' },
    mistake: { name: 'Mistake', color: '#f29a2e', glyph: '?', say: 'is a mistake', mood: 'worry' },
    miss: { name: 'Missed chance', color: '#ff7b6b', icon: 'miss', say: 'is a missed chance', mood: 'worry' },
    blunder: { name: 'Blunder', color: '#e5484d', glyph: '??', say: 'is a blunder', mood: 'shock' }
  };
  const ORDER = ['brilliant', 'great', 'tricky', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const SHOW_ON_MOVE = new Set(['brilliant', 'great', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder']);
  const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
  const FLAG_HL = new Set(['brilliant', 'great', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder']);
  const START_MAT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const MAT_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const CAP_ORDER = ['q', 'r', 'b', 'n', 'p'];
  let linesOpen = false, multiPv = false;
  try { linesOpen = localStorage.getItem('tempoLinesOpen') === '1'; } catch (e) {}
  try { multiPv = localStorage.getItem('tempoMultiPv') === '1'; } catch (e) {}

  function badge(label, cls) {
    const L = LABEL[label];
    return '<span class="lb ' + (cls || '') + '" style="--c:' + L.color + '" aria-hidden="true">' + (L.glyph || ICONS[L.icon]) + '</span>';
  }
  const FIG = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞' };
  function fig(san) { return /^[KQRBN]/.test(san) ? '<span class="fig">' + FIG[san[0]] + '</span>' + san.slice(1) : san; }

  /* ---------- coaches (Dex default + original cartoon coaches, see coaches.js) ---------- */
  let coachId = 'dex';
  try {
    const img = localStorage.getItem('coachImg');
    if (img) Coaches.setCustom(img);
    const v = localStorage.getItem('coach');
    if (v && Coaches.get(v).id === v) coachId = v;
    else if (v) { coachId = 'dex'; localStorage.setItem('coach', 'dex'); }
  } catch (e) {}
  function coachState(labelOrMood) {
    if (window.CoachAvatar && typeof window.CoachAvatar.stateForLabel === 'function') {
      return window.CoachAvatar.stateForLabel(labelOrMood);
    }
    if (['brilliant', 'great', 'best', 'cheer'].includes(labelOrMood)) return 'brilliant';
    if (['inaccuracy', 'tricky', 'dubious', 'think'].includes(labelOrMood)) return 'inaccuracy';
    if (['mistake', 'miss', 'blunder', 'worry', 'shock'].includes(labelOrMood)) return 'blunder';
    return 'normal';
  }
  function face(moodOrState, id) {
    const useId = id || coachId;
    if (window.CoachAvatar && typeof window.CoachAvatar.render === 'function') {
      return window.CoachAvatar.render(moodOrState, useId);
    }
    return Coaches.face(moodOrState, useId);
  }
  function refreshCoachFaces() {
    const c = Coaches.get(coachId);
    $('#coachMini').innerHTML = face('normal', coachId);
    $('#heroFace').innerHTML = face('brilliant', coachId);
    $('#heroHi').textContent = c.hi;
    if (S.game) { renderSummaryCoach(); if (S.view === 'review') updateCoach(); }
  }
  function openCoachPicker() {
    $('#coachGrid').innerHTML = (Coaches.custom ? '<button class="cc' + (coachId === 'custom' ? ' on' : '') + '" data-id="custom"><div class="face">' + face('brilliant', 'custom') + '</div><b>My coach</b><span>Your own picture</span></button>' : '') + Coaches.list.map((c) => '<button class="cc' + (c.id === coachId ? ' on' : '') + '" data-id="' + c.id + '"><div class="face">' + face('brilliant', c.id) + '</div><b>' + c.name + '</b><span>' + c.tag + '</span></button>').join('') + '<button class="cc add" id="ccAdd"><div class="face plus">+</div><b>Use my picture</b><span>Stays on this device</span></button>';
    $('#ccAdd').onclick = () => $('#coachFile').click();
    $('#coachPick').hidden = false;
  }
  function pickCoach(id) {
    coachId = id; try { localStorage.setItem('coach', id); } catch (e) {}
    $('#coachPick').hidden = true; refreshCoachFaces();
  }
  function avatarColor(name) { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360; return 'hsl(' + h + ' 42% 40%)'; }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- state ---------- */
  const S = {
    view: 'load', game: null, results: null, summary: null, ply: 0, flip: false, showBest: false,
    retry: null, opening: '', note: '', depth: 14, pgn: '', enginePromise: null, engine: null,
    cancel: false, live: false, liveTok: 0, liveLines: null, free: null, keyOnly: false, keyPlies: [],
    preview: null, feedPlatform: 'chesscom', feedCache: { chesscom: null, lichess: null }, feedAbort: null, feedGames: [],
    clocks: { hasClocks: false, plies: [], summary: null }, sumGraphMode: 'adv',
    mistakeSide: null, puzzle: null, mFilter: { theme: 'all', dueOnly: false, sort: 'due' },
    playBot: null, pbTok: 0,
    share: null, scoutPlatform: 'chesscom', scoutReport: null, scoutAbort: null, scoutTok: 0
  };
  let book = new Set(), bookNames = {};
  const pieceEls = new Map();

  function updateMistakeBadge() {
    const badgeEl = $('#mistakeBadge'), btn = $('#btnMistakes');
    if (!badgeEl || !btn) return;
    const due = window.MistakeDeck && typeof window.MistakeDeck.getStats === 'function'
      ? (window.MistakeDeck.getStats().dueToday || 0) : 0;
    badgeEl.textContent = String(due);
    badgeEl.hidden = due <= 0;
    btn.setAttribute('aria-label', due > 0 ? 'My Mistakes (' + due + ' due)' : 'My Mistakes');
  }

    /* ---------- engine ---------- */
    function setStatus(kind, text) {
    const el = $('#status'); el.className = 'status ' + kind;
    const readyLabel = S.engine && S.engine.threaded ? 'Stockfish 19 ready (multi-thread)' : 'Stockfish 19 ready';
    $('span', el).textContent = text || ({ ready: readyLabel, busy: 'Stockfish thinking', error: 'Engine unavailable' }[kind] || 'Stockfish 19');
  }

  function canUseThreads() {
    return typeof self !== 'undefined' &&
      self.crossOriginIsolated === true &&
      typeof SharedArrayBuffer !== 'undefined';
  }
  function engineConfig() {
    const threaded = canUseThreads();
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    const phone = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    const cpuBudget = Math.max(2, Math.min(phone ? 3 : 6, cores - 1));
    const poolSize = threaded ? Math.min(2, cpuBudget) : Math.min(3, cpuBudget);
    const threadsPerWorker = threaded ? Math.max(1, Math.floor(cpuBudget / poolSize)) : 1;
    const liveThreads = threaded ? Math.min(4, cpuBudget) : 1;
    return { threaded, cpuBudget, poolSize, threadsPerWorker, liveThreads };
  }
  function makeEngine(opts) {
    const o = opts || {};
    const cfg = engineConfig();
    const wantThreaded = o.forceSingle ? false : cfg.threaded;
    const url = wantThreaded ? ENGINE_URL_MULTI : ENGINE_URL_SINGLE;
    const threads = wantThreaded ? Math.max(1, o.threads || cfg.liveThreads) : 1;
    const hash = o.hash || 32;

    return new Promise((resolve, reject) => {
            let worker;
      const fallback = (err) => {
        console.warn('Multi-thread fallback:', err);
        if (wantThreaded) makeEngine(Object.assign({}, o, { forceSingle: true })).then(resolve, reject);
        else reject(err);
      };
      try { worker = new Worker(url); } catch (e) { fallback(e); return; }


      const t = { send: (c) => worker.postMessage(c), onLine: null };
      worker.onmessage = (e) => {
        if (t.onLine) t.onLine(typeof e.data === 'string' ? e.data : String((e.data && e.data.data) || ''));
      };
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { worker.terminate(); } catch (e) {}
        fallback(err);
      };
      worker.onerror = (e) => fail(new Error(e.message || e.filename || 'Worker error'));

      const eng = new UciEngine(t);
      eng.worker = worker;
      eng.threaded = wantThreaded;
      eng.threads = 1;
      eng.setThreads = (n) => {
        if (!eng.threaded) return;
        const next = Math.max(1, Math.floor(n || 1));
        if (next === eng.threads) return;
        eng.threads = next;
        t.send('setoption name Threads value ' + next);
      };

      const timer = setTimeout(() => fail(new Error('The engine took too long to start.')), 30000);
      eng.init().then(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (wantThreaded && threads > 1) {
          eng.threads = threads;
          t.send('setoption name Threads value ' + threads);
        }
        t.send('setoption name Hash value ' + hash);
        eng.newGame();
        resolve(eng);
      }, fail);
    });
  }
  function getEngine() {
    if (S.enginePromise) return S.enginePromise;
    S.enginePromise = makeEngine().then((eng) => {
      S.engine = eng;
      setStatus('ready', eng.threaded ? 'Stockfish 19 ready (multi-thread)' : 'Stockfish 19 ready');
      return eng;
    }).catch((e) => { S.enginePromise = null; setStatus('error'); throw e; });
    return S.enginePromise;
  }
  function engineCount() {
    return engineConfig().poolSize;
  }

  /* ---------- helpers ---------- */
  function parseFen(fen) {
    const map = {};
    fen.split(' ')[0].split('/').forEach((row, r) => {
      let c = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) c += +ch;
        else { map[FILES[c] + (8 - r)] = (ch === ch.toLowerCase() ? 'b' : 'w') + ch.toUpperCase(); c++; }
      }
    });
    return map;
  }
  function xy(sq) {
    let c = FILES.indexOf(sq[0]), r = 8 - +sq[1];
    if (S.flip) { c = 7 - c; r = 7 - r; }
    return { c, r };
  }
  function uciToSan(fen, uci) {
    const g = new Chess(fen);
    const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return m ? m.san : uci;
  }
  function pvToSan(fen, pv, maxPlies, lineIdx) {
    const g = new Chess(fen), parts = [];
    let no = +fen.split(' ')[5] || 1, t = fen.split(' ')[1];
    const clickable = lineIdx != null;
    for (let k = 0; k < Math.min(pv.length, maxPlies); k++) {
      const u = pv[k];
      const mv = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (!mv) break;
      const num = t === 'w' ? '<i>' + no + '.</i>' : (k === 0 ? '<i>' + no + '…</i>' : '');
      const tok = clickable
        ? num + '<button class="pv-mv" type="button" data-line="' + lineIdx + '" data-step="' + (k + 1) + '">' + fig(mv.san) + '</button>'
        : num + fig(mv.san);
      parts.push(tok);
      if (t !== 'w') no++;
      t = t === 'w' ? 'b' : 'w';
    }
    return parts.join(' ');
  }
  function shortEval(e) {
    if (e.over) return e.over === 'draw' ? '0.0' : '#';
    if (e.mate != null) return 'M' + Math.abs(e.mate);
    const v = e.cp / 100, av = Math.abs(v);
    if (av < 0.05) return '0.0';
    return (v > 0 ? '+' : '-') + (av >= 10 ? Math.round(av) : av.toFixed(1));
  }
  function playerName(color) {
    const h = S.game.headers;
    return (color === 'w' ? h.White : h.Black) || (color === 'w' ? 'White' : 'Black');
  }
  const fmt = (v) => (v == null ? '—' : v.toFixed(1));
  function syncMuteBtn() {
    const btn = $('#btnMute'); if (!btn) return;
    const muted = !!(window.TempoSound && window.TempoSound.isMuted && window.TempoSound.isMuted());
    btn.setAttribute('aria-pressed', String(muted));
    btn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    btn.innerHTML = muted
      ? '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M22 9l-6 6M16 9l6 6"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
  }
  function setLinesOpen(open, persist) {
    linesOpen = !!open;
    const body = $('#linesBody'), tog = $('#linesToggle'), dr = $('#linesDrawer');
    if (body) body.hidden = !linesOpen;
    if (tog) tog.setAttribute('aria-expanded', String(linesOpen));
    if (dr) dr.classList.toggle('open', linesOpen);
    if (persist) { try { localStorage.setItem('tempoLinesOpen', linesOpen ? '1' : '0'); } catch (e) {} }
  }
  function setMultiPv(on, persist) {
    multiPv = !!on;
    const btn = $('#btnMultiPv');
    if (btn) btn.setAttribute('aria-pressed', String(multiPv));
    if (persist) { try { localStorage.setItem('tempoMultiPv', multiPv ? '1' : '0'); } catch (e) {} }
    if (S.view === 'review' && S.game && !S.preview && !S.retry) {
      if (S.free) updateFree(); else drawOverlays();
    }
  }
  function activeLinesFor(pos) {
    if (!pos) return [];
    return S.liveLines && S.liveLines.fen === pos.fen ? S.liveLines.lines : (pos.lines || []);
  }
  function soundKindFor(mv, fen, overHint) {
    const fl = (mv && mv.flags) || '';
    if (overHint) return 'end';
    if (fen) {
      const g = new Chess(fen);
      if (g.in_checkmate() || g.in_draw() || g.in_stalemate() || g.in_threefold_repetition()) return 'end';
      if (g.in_check()) return 'check';
    }
    if (mv && mv.piece === 'k' && /[kq]/.test(fl)) return 'castle';
    if (fl.includes('p') || (mv && mv.promotion)) return 'promote';
    if (fl.includes('c') || fl.includes('e')) return 'capture';
    return 'move';
  }
  function playSound(kind) {
    if (window.TempoSound && typeof window.TempoSound.play === 'function') {
      window.TempoSound.play(kind);
    }
  }
  function materialInfo(fen) {
    const counts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    const val = { w: 0, b: 0 };
    const board = (fen || '').split(' ')[0];
    for (const ch of board) {
      const lower = ch.toLowerCase();
      if (MAT_VAL[lower]) {
        const c = ch === lower ? 'b' : 'w';
        counts[c][lower]++;
        val[c] += MAT_VAL[lower];
      }
    }
    return { counts, val };
  }
  function capsHtml(color, fen) {
    if (!fen) return '';
    const opp = color === 'w' ? 'b' : 'w';
    const info = materialInfo(fen);
    let groups = '';
    for (const t of CAP_ORDER) {
      const missing = Math.max(0, START_MAT[t] - info.counts[opp][t]);
      if (!missing) continue;
      const code = opp + t.toUpperCase();
      const icon = window.TempoPieces && typeof window.TempoPieces.capturedIcon === 'function'
        ? window.TempoPieces.capturedIcon(code)
        : '<svg class="cap-ic" viewBox="0 0 45 45" aria-hidden="true"><use href="#' + code + '"/></svg>';
      groups += '<span class="cap-grp">' + icon.repeat(missing) + '</span>';
    }
    const adv = info.val[color] - info.val[opp];
    const advHtml = adv > 0 ? '<span class="mat-adv">+' + adv + '</span>' : '';
    return groups || advHtml ? '<span class="caps">' + groups + advHtml + '</span>' : '';
  }

  /* ---------- views ---------- */
  function showView(v) {
    const prevView = S.view;
    if (v === 'mistakes' && prevView !== 'mistakes') S.mistakesOrigFlip = S.flip;
    if (prevView === 'mistakes' && v !== 'mistakes' && S.mistakesOrigFlip != null) {
      S.flip = S.mistakesOrigFlip;
      S.mistakesOrigFlip = null;
    }
    S.view = v;
    const inStage = v === 'summary' || v === 'review' || v === 'mistakes';
    document.body.classList.toggle('in-load', v === 'load');
    document.body.classList.toggle('in-summary', v === 'summary');
    document.body.classList.toggle('in-review', v === 'review');
    document.body.classList.toggle('in-mistakes', v === 'mistakes');
    document.body.classList.toggle('in-scout', v === 'scout');
    document.body.classList.toggle('in-stage', inStage);
    $('#viewLoad').hidden = v !== 'load';
    $('#viewStage').hidden = !inStage;
    $('#viewSummary').hidden = v !== 'summary';
    $('#viewReview').hidden = v !== 'review';
    $('#viewMistakes').hidden = v !== 'mistakes';
    if ($('#viewScout')) $('#viewScout').hidden = v !== 'scout';
    $('#btnBack').hidden = !(v === 'review' || v === 'mistakes' || v === 'scout' || (v === 'load' && S.game));
    $('#btnFlip').hidden = !inStage;
    $('#btnNew').hidden = v === 'load';
    if ($('#btnMistakes')) $('#btnMistakes').setAttribute('aria-pressed', String(v === 'mistakes'));
    if ($('#btnScout')) $('#btnScout').setAttribute('aria-pressed', String(v === 'scout'));
    if (v !== 'review') { disposePlayBot(true); exitPreview(true); stopLive(); S.retry = null; if (S.free) { S.free = null; $('#freeBar').hidden = true; } S.sel = null; }
    if (v !== 'mistakes') { clearPuzzleTimer(); S.puzzle = null; $('#evalbar').classList.remove('masked'); }
    window.scrollTo(0, 0);
    if (v === 'summary' && S.game) { $('#evalbar').classList.remove('masked'); buildSquares(); renderBoardSummary(); }
    if (v === 'review' && S.game) { $('#evalbar').classList.remove('masked'); buildSquares(); go(S.ply, true); requestAnimationFrame(() => scrollActiveMove(true)); }
    if (v === 'mistakes') { openMistakesView(); }
    if (v === 'scout') { openScoutView(); }
    updateMistakeBadge();
  }

  /* ---------- summary ---------- */
    function renderBoardSummary(overridePly) {
    if (!S.game) return;
    const ply = overridePly != null
      ? Math.max(0, Math.min(S.game.moves.length, overridePly))
      : S.game.moves.length;
    const p = S.game.pos[ply];
    renderPieces(p.fen, null);
    const hl = $('#hlLayer'), bd = $('#badgeLayer'), ar = $('#arrows');
    hl.innerHTML = ''; bd.innerHTML = ''; ar.innerHTML = '';
    if (ply > 0) {
      const m = S.game.moves[ply - 1], r = S.results[ply - 1], L = LABEL[r.label];
      hl.appendChild(moveHlBox(m.from, r.label)); hl.appendChild(moveHlBox(m.to, r.label));
      ar.innerHTML = arrow(m.from, m.to, L.color, 0.58);
      placeBadge(bd, m.to, r.label);
    }
    const w = S.summary.wins[ply], e = R.posEvalWhite(p), fill = $('#evalFill');
    fill.style.height = w + '%';
    $('#evalTop').textContent = ''; $('#evalBot').textContent = '';
    const whiteBig = w >= 50, atTop = whiteBig === S.flip, lbl = atTop ? $('#evalTop') : $('#evalBot');
    lbl.textContent = shortEval(e); lbl.style.color = whiteBig ? '#21201D' : '#F1F0EC';
    const bottom = S.flip ? 'b' : 'w';
    strip($('#pBottom'), bottom, p.fen, p); strip($('#pTop'), bottom === 'w' ? 'b' : 'w', p.fen, p);
  }

    function buildSummaryStory(turnIdx) {
    const sm = S.summary, g = S.game;
    const wAcc = sm.sides.w.accuracy || 0, bAcc = sm.sides.b.accuracy || 0;
    const top = Math.max(wAcc, bAcc);

    let res = (g.headers && g.headers.Result) || '';
    const lastPos = g.pos[g.pos.length - 1];
    if (!/^(1-0|0-1|1\/2-1\/2)$/.test(res) && lastPos && lastPos.over) {
      res = lastPos.over === 'draw' ? '1/2-1/2' : (lastPos.turn === 'w' ? '0-1' : '1-0');
    }
    const winner = res === '1-0' ? 'w' : (res === '0-1' ? 'b' : null);

    // Detect if the user played White or Black using saved handles
    let userSide = null;
    const fApi = getFeedApi();
    if (fApi) {
      const h = fApi.getHandles();
      const mine = [h.chesscom, h.lichess].filter(Boolean).map((s) => s.toLowerCase());
      const wName = ((g.headers && g.headers.White) || '').toLowerCase();
      const bName = ((g.headers && g.headers.Black) || '').toLowerCase();
      if (mine.includes(wName)) userSide = 'w';
      else if (mine.includes(bName)) userSide = 'b';
    }
    const sideLabel = (c) => (userSide && c === userSide ? 'You' : (c === 'w' ? 'White' : 'Black'));

    const totalBlunders = (sm.sides.w.counts.blunder || 0) + (sm.sides.b.counts.blunder || 0);
    if (res === '1/2-1/2') {
      if (wAcc >= 88 && bAcc >= 88) return 'A sharp, accurate battle that ended evenly.';
      if (totalBlunders >= 4) return 'A wild game with chances for both sides.';
      return 'A balanced fight that finished in a draw.';
    }

    if (winner && turnIdx >= 0) {
      const wSide = sm.sides[winner];
      const who = sideLabel(winner);
      const phase = turnIdx < 24 ? 'opening' : (isEndgameMoment(g.pos[turnIdx], turnIdx) ? 'endgame' : 'middlegame');

      // Check material swing across the turning point
      const beforeFen = g.pos[Math.max(0, turnIdx - 1)].fen;
      const afterFen = g.pos[Math.min(g.pos.length - 1, turnIdx + 3)].fen;
      const mBefore = materialInfo(beforeFen).val;
      const mAfter = materialInfo(afterFen).val;
      const opp = winner === 'w' ? 'b' : 'w';
      const gain = (mAfter[winner] - mAfter[opp]) - (mBefore[winner] - mBefore[opp]);

      if ((wSide.counts.brilliant || 0) > 0 && wSide.accuracy >= 85) {
        return who + ' broke the game open with a brilliant ' + phase + ' strike.';
      }
      if (gain >= 2) {
        const pieceWord = gain >= 7 ? 'queen' : (gain >= 4 ? 'rook' : 'piece');
        if (wSide.accuracy >= 88) {
          return 'After winning a ' + pieceWord + ' in the ' + phase + ', ' + (who === 'You' ? 'the game was yours.' : who + ' never looked back.');
        }
        return who + ' won a ' + pieceWord + ' in the ' + phase + ' and sealed the win.';
      }
      if (wSide.accuracy >= 90) {
        return who + ' capitalized on a ' + phase + ' slip and converted cleanly.';
      }
      if (totalBlunders >= 5) {
        return 'A wild battle — ' + (who === 'You' ? 'you' : who) + ' came out on top after late swings.';
      }
      return who + ' took over in the ' + phase + ' and closed it out.';
    }

    return top >= 92 ? 'What a clean game!' : top >= 82 ? 'Solid game, nicely played.' : top >= 68 ? 'A lively game with a few slips.' : 'A wild one. Plenty to learn here.';
  }

  function renderSummaryCoach() {
    S.turn = '';
    S.turnPly = null;
    let wi = -1;
    S.results.forEach((r, i) => { if (wi < 0 || r.loss > S.results[wi].loss) wi = i; });
    if (wi >= 0 && S.results[wi].loss >= 10) {
      S.turn = (Math.floor(wi / 2) + 1) + (wi % 2 ? '…' : '.') + S.game.moves[wi].san;
      S.turnPly = wi + 1;
    } else {
      wi = -1;
    }
    const sm = S.summary;
    const w = sm.sides.w.accuracy, b = sm.sides.b.accuracy, top = Math.max(w || 0, b || 0);
    const head = buildSummaryStory(wi);
    $('#sumFace').innerHTML = face(top >= 82 ? 'brilliant' : top >= 68 ? 'normal' : 'inaccuracy', coachId);
    const bub = $('#sumBubble');
    bub.style.setProperty('--mood-c', '#81B64C');
    bub.innerHTML =
      '<div class="head"><span class="t">' + esc(head) + '</span></div>' +
      '<div class="sub">' +
        (S.turn
          ? 'Turning point: <button type="button" class="turn-link" data-ply="' + S.turnPly + '">' + esc(S.turn) + '</button>'
          : 'Tap any move count below to preview or review.') +
      '</div>';
    bub.onclick = (e) => {
      const btn = e.target.closest('.turn-link[data-ply]');
      if (btn) { S.ply = +btn.dataset.ply; showView('review'); }
    };
  }


  function kingEmblem(color) {
    const code = color + 'K';
    return window.TempoPieces && typeof window.TempoPieces.capturedIcon === 'function'
      ? window.TempoPieces.capturedIcon(code)
      : '<svg class="cap-ic" viewBox="0 0 45 45" aria-hidden="true"><use href="#' + code + '"/></svg>';
  }
    function movesForCategory(label, side) {
    if (!S.game || !S.results) return [];
    const out = [];
    for (let i = 0; i < S.results.length; i++) {
      const r = S.results[i];
      if (r.label !== label) continue;
      if (side && side !== 'all' && r.color !== side) continue;
      const m = S.game.moves[i];
      out.push({
        ply: i + 1,
        color: r.color,
        num: (Math.floor(i / 2) + 1) + (r.color === 'b' ? '…' : '.'),
        san: m.san
      });
    }
    return out;
  }

    function renderSumCounts() {
    const el = $('#sumCounts');
    if (!el || !S.summary) return;
    const sm = S.summary;
    const sel = S.sumSel || null;
    let hiddenZeros = 0;

    const rowsHtml = ORDER.map((l) => {
      const a = sm.sides.w.counts[l] || 0;
      const b = sm.sides.b.counts[l] || 0;
      const total = a + b;
      const L = LABEL[l];
      if ((l === 'forced' || l === 'tricky') && !total) return '';
      if (!total && !S.sumShowAll) {
        hiddenZeros++;
        return '';
      }

      const isOpen = !!(sel && sel.label === l);
      let drawer = '';
      if (isOpen) {
        const list = movesForCategory(l, sel.side);
        if (list.length) {
          drawer = '<div class="c-drawer" style="--rc:' + L.color + '">' +
            list.map((it) =>
              '<button type="button" class="c-chip" data-ply="' + it.ply + '" title="Jump to ' + esc(it.num + it.san) + '">' +
                '<span class="c-dot" aria-hidden="true"></span>' +
                '<span>' + esc(it.num) + fig(it.san) + '</span>' +
                (sel.side === 'all' ? '<span class="c-side">' + (it.color === 'w' ? 'W' : 'B') + '</span>' : '') +
              '</button>'
            ).join('') +
          '</div>';
        }
      }

      const wAct = isOpen && sel.side === 'w' ? ' active' : '';
      const bAct = isOpen && sel.side === 'b' ? ' active' : '';
      return '<div class="c-group' + (isOpen ? ' is-open' : '') + '" style="--rc:' + L.color + '">' +
        '<div class="c-row">' +
          '<button type="button" class="c-num' + wAct + '" data-label="' + l + '" data-side="w"' + (a ? '' : ' disabled') + ' aria-label="White ' + esc(L.name) + ': ' + a + '">' + a + '</button>' +
          '<button type="button" class="c-mid" data-label="' + l + '" data-side="all"' + (total ? '' : ' disabled') + '>' +
            badge(l, 'xs') + '<span>' + L.name + '</span>' + (total ? '<span class="c-chev" aria-hidden="true">▾</span>' : '') +
          '</button>' +
          '<button type="button" class="c-num' + bAct + '" data-label="' + l + '" data-side="b"' + (b ? '' : ' disabled') + ' aria-label="Black ' + esc(L.name) + ': ' + b + '">' + b + '</button>' +
        '</div>' +
        drawer +
      '</div>';
    }).join('');

    const anyZero = ORDER.some((l) => l !== 'forced' && l !== 'tricky' && !((sm.sides.w.counts[l] || 0) + (sm.sides.b.counts[l] || 0)));
    const moreBtn = anyZero
      ? '<button type="button" class="c-more">' + (S.sumShowAll ? 'Hide empty ▴' : 'Show ' + hiddenZeros + ' empty ▾') + '</button>'
      : '';
    el.innerHTML = rowsHtml + moreBtn;

    el.onclick = (e) => {
      if (e.target.closest('.c-more')) {
        S.sumShowAll = !S.sumShowAll;
        renderSumCounts();
        return;
      }
      const chip = e.target.closest('.c-chip[data-ply]');
      if (chip) { S.ply = +chip.dataset.ply; showView('review'); return; }
      const btn = e.target.closest('button[data-label]');
      if (!btn || btn.disabled) return;
      const label = btn.dataset.label, side = btn.dataset.side;
      if (S.sumSel && S.sumSel.label === label && S.sumSel.side === side) {
        S.sumSel = null;
        renderSumCounts();
        renderBoardSummary();
      } else {
        S.sumSel = { label, side };
        renderSumCounts();
        const first = movesForCategory(label, side)[0];
        if (first) renderBoardSummary(first.ply);
      }
    };

    el.onmouseover = (e) => {
      const chip = e.target.closest('.c-chip[data-ply]');
      if (chip) renderBoardSummary(+chip.dataset.ply);
    };

    el.onmouseleave = () => {
      if (S.sumSel) {
        const first = movesForCategory(S.sumSel.label, S.sumSel.side)[0];
        renderBoardSummary(first ? first.ply : undefined);
      } else {
        renderBoardSummary();
      }
    };
  }


    function renderSummary() {
    renderSummaryCoach();
    const sm = S.summary;
    const hasRating = !!(sm.sides.w.rating || sm.sides.b.rating);
    $('#sumPlayers').innerHTML = ['w', 'b'].map((c) => {
      const name = playerName(c);
      const rat = sm.sides[c].rating;
      return '<div class="pcard ' + c + '">' +
        '<div class="pcard-name" title="' + esc(name) + '">' + esc(name) + '</div>' +
        '<div class="pcard-pill">' + fmt(sm.sides[c].accuracy) + '</div>' +
        (hasRating
          ? '<div class="pcard-elo">Plays like <b>' + (rat || '—') + '</b></div>'
          : '') +
      '</div>';
    }).join('');

            const opPart = S.opening ? '<b>' + esc(S.opening) + '</b>' : '';
    $('#sumOpening').innerHTML = opPart +
      (S.note ? '<div class="op-note" title="' + esc(S.note) + '">' + esc(S.note) + '</div>' : '');




    const rw = sm.sides.w.rating, rb = sm.sides.b.rating;
    const playsLike = (rw || rb) ? 'Plays like <b>' + (rw || '—') + ' · ' + (rb || '—') + '</b>' : '';
    const sep = playsLike && opPart ? '<span class="op-sep">—</span>' : '';
    $('#sumOpening').innerHTML = playsLike + sep + opPart +
      (S.note ? '<div class="op-note" title="' + esc(S.note) + '">' + esc(S.note) + '</div>' : '');

    const anchored = !!(sm.sides.w.ratingAnchored || sm.sides.b.ratingAnchored);
    $('#ratingNote').textContent = anchored
      ? 'Anchored to game Elo'
      : 'Estimated from precision & ACPL';

    renderSumCounts();

    const wc = sm.sides.w.criticalCount || 0, bc = sm.sides.b.criticalCount || 0;
    const phases = [
      { name: 'Opening', w: sm.sides.w.phases.opening, b: sm.sides.b.phases.opening, title: 'Opening precision' },
      { name: 'Middle', w: sm.sides.w.phases.middle, b: sm.sides.b.phases.middle, title: 'Middlegame precision' },
      { name: 'Endgame', w: sm.sides.w.phases.end, b: sm.sides.b.phases.end, title: 'Endgame precision' },
      { name: 'Critical', w: sm.sides.w.criticalAccuracy, b: sm.sides.b.criticalAccuracy, title: 'Critical moves (W: ' + wc + ', B: ' + bc + ')' }
    ];
    $('#sumPhases').innerHTML = phases.map((ph) =>
      '<div class="ph-item" title="' + esc(ph.title) + '">' +
        '<div class="ph-head">' +
          '<span class="ph-lbl">' + ph.name + '</span>' +
          '<span class="ph-vals"><span class="w">' + (ph.w == null ? '—' : ph.w.toFixed(0)) + '</span><span class="sep">/</span><span class="b">' + (ph.b == null ? '—' : ph.b.toFixed(0)) + '</span></span>' +
        '</div>' +
        '<div class="ph-bars"><i><b style="width:' + (ph.w || 0) + '%;background:#E8E6DF"></b></i><i><b style="width:' + (ph.b || 0) + '%;background:#6FA33E"></b></i></div>' +
      '</div>'
    ).join('');

    const hasClk = !!(S.clocks && S.clocks.hasClocks);
    const gh = $('#sumGraphHead'), cs = $('#sumClockStat');
    if (gh) gh.hidden = !hasClk;
    if (hasClk && cs && S.clocks.summary) {
      const s = S.clocks.summary;
      const avg = s.avgMoveTimeSec && s.avgMoveTimeSec.all != null ? Math.round(s.avgMoveTimeSec.all) + 's' : '—';
      cs.textContent = s.timeTroubleBlunders.total + ' time-trouble · ' + avg + ' avg';
    } else if (cs) { cs.textContent = ''; }
    if (!hasClk) S.sumGraphMode = 'adv';
    syncSumGraphMode();
    syncSaveSideButtons();
  }

  function syncSaveSideButtons() {
    const wrap = $('#saveSideWrap');
    if (!wrap) return;
    const show = !!(S.game && !S.note && window.MistakeDeck);
    wrap.hidden = !show;
    if (!show) return;
    const wBtn = $('#ssWhite'), bBtn = $('#ssBlack');
    if (wBtn) wBtn.setAttribute('aria-pressed', String(S.mistakeSide === 'w'));
    if (bBtn) bBtn.setAttribute('aria-pressed', String(S.mistakeSide === 'b'));
  }
  function syncSumGraphMode() {
    document.querySelectorAll('.sg-btn').forEach((btn) => {
      const on = btn.dataset.gmode === S.sumGraphMode;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', String(on));
    });
    const svg = $('#sumGraph');
    if (!svg || !S.summary) return;
    if (S.sumGraphMode === 'clk' && S.clocks && S.clocks.hasClocks) drawClockGraph(svg, 600, 72);
    else drawGraph(svg, 600, 72, 'sg');
  }

  

  /* ---------- graph ---------- */
    function ensureSumGraphTip(svg) {
    if (!svg || !svg.parentElement) return null;
    let tip = svg.parentElement.querySelector('.sg-tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'sg-tip';
      tip.hidden = true;
      svg.parentElement.appendChild(tip);
    }
    return tip;
  }

  function moveLabelAtPly(ply) {
    if (!S.game || ply <= 0) return 'Start';
    const m = S.game.moves[ply - 1];
    if (!m) return 'Start';
    return (Math.floor((ply - 1) / 2) + 1) + ((ply - 1) % 2 ? '…' : '.') + m.san;
  }

  function drawClockGraph(svg, W, H) {
    const plies = (S.clocks && S.clocks.plies) || [];
    if (!plies.length) { drawGraph(svg, W, H, 'sg'); return; }
    const maxS = Math.max(10, (S.clocks.summary && S.clocks.summary.maxSpentSec && S.clocks.summary.maxSpentSec.all) || 10);
    const mid = H / 2, slot = W / plies.length, bw = Math.max(2, slot * 0.72);
    let bars = '';
    plies.forEach((entry, i) => {
      const sp = entry.timeSpentSec != null ? entry.timeSpentSec : 0;
      const frac = Math.min(1, sp / maxS);
      const bh = sp > 0 ? Math.max(2.5, frac * (mid - 6)) : 0;
      const x = (i * slot + (slot - bw) / 2).toFixed(1);
      const isW = entry.color === 'w';
      const y = isW ? (mid - bh).toFixed(1) : mid.toFixed(1);
      let fill = isW ? '#E8E6DF' : '#6FA33E';
      if (entry.flag === 'timeTrouble') fill = '#E5484D';
      else if (entry.flag === 'timeSink') fill = '#F2B84B';
      bars += '<rect x="' + x + '" y="' + y + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="1.5" fill="' + fill + '" data-ply="' + (i + 1) + '"/>';
    });
    svg.innerHTML =
      '<rect width="' + W + '" height="' + H + '" rx="6" fill="#262522"/>' +
      '<line x1="0" y1="' + mid + '" x2="' + W + '" y2="' + mid + '" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>' +
      bars +
      '<line class="hcur" x1="0" x2="0" y1="0" y2="' + H + '" stroke="#F2B84B" stroke-width="2" opacity="0"/>';
    const tip = ensureSumGraphTip(svg);
    const hcur = svg.querySelector('.hcur');
    svg.onpointermove = (e) => {
      const r = svg.getBoundingClientRect();
      const frac = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
      const idx = Math.floor(frac * plies.length);
      const entry = plies[idx];
      if (!entry) return;
      if (hcur) {
        const cx = (idx + 0.5) * slot;
        hcur.setAttribute('x1', cx); hcur.setAttribute('x2', cx); hcur.setAttribute('opacity', '0.85');
      }
      if (tip) {
        const spTxt = entry.timeSpentSec != null ? entry.timeSpentSec.toFixed(1) + 's' : '—';
        tip.innerHTML = '<b>' + esc(moveLabelAtPly(idx + 1)) + '</b>' + esc(spTxt);
        tip.style.left = Math.max(14, Math.min(86, frac * 100)) + '%';
        tip.hidden = false;
      }
    };
    svg.onpointerleave = () => {
      if (hcur) hcur.setAttribute('opacity', '0');
      if (tip) tip.hidden = true;
    };
    svg.onpointerdown = (e) => {
      const rect = e.target.closest('rect[data-ply]');
      if (rect) { S.ply = +rect.dataset.ply; showView('review'); return; }
      const r = svg.getBoundingClientRect();
      const idx = Math.floor(Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width)) * plies.length);
      S.ply = idx + 1; showView('review');
    };
  }

  function drawGraph(svg, W, H, id) {
    const wins = S.summary.wins, n = wins.length;
    const isSum = svg.id === 'sumGraph';
    const x = (i) => (i / Math.max(1, n - 1)) * W;
    const y = (w) => H - (w / 100) * H;
    const mid = H / 2;

    let d = 'M0 ' + H;
    let lineD = '';
    wins.forEach((w, i) => {
      const px = x(i).toFixed(1), py = y(w).toFixed(1);
      d += ' L' + px + ' ' + py;
      lineD += (i === 0 ? 'M' : ' L') + px + ' ' + py;
    });
    d += ' L' + W + ' ' + H + ' Z';

    let marks = '';
    S.results.forEach((r, i) => {
      if (!['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(r.label)) return;
      const cy = Math.max(4.5, Math.min(H - 4.5, y(wins[i + 1])));
      marks += '<circle cx="' + x(i + 1).toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (isSum ? 3.8 : (H > 90 ? 5 : 4)) + '" fill="' + LABEL[r.label].color + '" stroke="#1C1B19" stroke-width="1.4"/>';
    });

    svg.innerHTML =
      '<defs><clipPath id="' + id + 'c"><rect width="' + W + '" height="' + H + '" rx="' + (isSum ? 6 : 8) + '"/></clipPath></defs>' +
      '<g clip-path="url(#' + id + 'c)">' +
        '<rect width="' + W + '" height="' + H + '" fill="' + (isSum ? '#262522' : '#2C2A26') + '"/>' +
        '<path d="' + d + '" fill="' + (isSum ? '#DCDAD2' : '#E8E6DF') + '"/>' +
        (isSum ? '<path d="' + lineD + '" fill="none" stroke="#F1F0EC" stroke-width="1.4"/>' : '') +
        '<line x1="0" y1="' + mid + '" x2="' + W + '" y2="' + mid + '" stroke="' + (isSum ? 'rgba(129,182,76,0.45)' : '#81B64C') + '" stroke-opacity="' + (isSum ? '1' : '.55') + '" stroke-dasharray="5 5"/>' +
      '</g>' +
      marks +
      '<line class="cur" x1="0" x2="0" y1="0" y2="' + H + '" stroke="#F2B84B" stroke-width="2.2" opacity="0"/>';

    if (isSum) {
      const tip = ensureSumGraphTip(svg);
      const cur = svg.querySelector('.cur');
      svg.onpointermove = (e) => {
        const r = svg.getBoundingClientRect();
        const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const ply = Math.round(frac * (n - 1));
        if (cur) {
          const cx = x(ply);
          cur.setAttribute('x1', cx); cur.setAttribute('x2', cx); cur.setAttribute('opacity', '0.9');
        }
        if (tip && S.game && S.game.pos[ply]) {
          const ev = shortEval(R.posEvalWhite(S.game.pos[ply]));
          tip.innerHTML = '<b>' + esc(moveLabelAtPly(ply)) + '</b>' + esc(ev);
          tip.style.left = Math.max(14, Math.min(86, frac * 100)) + '%';
          tip.hidden = false;
        }
      };
      svg.onpointerleave = () => {
        if (cur) cur.setAttribute('opacity', '0');
        if (tip) tip.hidden = true;
      };
      svg.onpointerdown = (e) => {
        const r = svg.getBoundingClientRect();
        const ply = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (n - 1));
        if (tip) tip.hidden = true;
        S.ply = ply;
        showView('review');
      };
    } else {
      svg.onpointermove = null;
      svg.onpointerleave = null;
      svg.onpointerdown = (e) => {
        const pick = (ev) => { const r = svg.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * (n - 1)); };
        svg.setPointerCapture(e.pointerId); go(pick(e));
        svg.onpointermove = (ev) => go(pick(ev));
        svg.onpointerup = () => { svg.onpointermove = null; svg.onpointerup = null; };
      };
    }
  }

  function setCursor(svg, W, ply) {
    const n = S.summary.wins.length, line = $('.cur', svg);
    if (!line) return;
    const xx = (ply / Math.max(1, n - 1)) * W;
    line.setAttribute('x1', xx); line.setAttribute('x2', xx); line.setAttribute('opacity', '1');
  }

  /* ---------- board ---------- */
  function buildSquares() {
    const el = $('#squares'); el.innerHTML = '';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const f = S.flip ? 7 - c : c, rk = S.flip ? r + 1 : 8 - r;
      const d = document.createElement('div');
      d.className = 'sq' + ((f + rk) % 2 === 1 ? ' d' : '');
      if (c === 0) d.innerHTML += '<span class="co rk">' + rk + '</span>';
      if (r === 7) d.innerHTML += '<span class="co fl">' + FILES[f] + '</span>';
      el.appendChild(d);
    }
    $('#evalbar').classList.toggle('flipped', S.flip);
    for (const [sq, el2] of pieceEls) placeEl(el2, sq);
  }
  function placeEl(el, sq) { const p = xy(sq); el.style.transform = 'translate(' + p.c * 100 + '%,' + p.r * 100 + '%)'; }
  function makePiece(code, sq) {
    const el = document.createElement('div');
    el.className = 'piece'; el.dataset.code = code;
    el.innerHTML = '<svg viewBox="0 0 45 45"><use href="#' + code + '"/></svg>';
    el.style.transition = 'none'; placeEl(el, sq);
    $('#pieceLayer').appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; }));
    return el;
  }
  function removePiece(el) { el.classList.add('gone'); setTimeout(() => el.remove(), 160); }
  function renderPieces(fen, mv) {
    const target = parseFen(fen);
    if (mv) {
      const el = pieceEls.get(mv.from);
      if (el) {
        pieceEls.delete(mv.from);
        const cap = pieceEls.get(mv.to);
        if (cap) { removePiece(cap); pieceEls.delete(mv.to); }
        const fl = mv.flags || '';
        if (fl.includes('e')) { const cs = mv.to[0] + mv.from[1]; const ce = pieceEls.get(cs); if (ce) { removePiece(ce); pieceEls.delete(cs); } }
        if (mv.piece === 'k' && /[kq]/.test(fl)) {
          const rk = mv.from[1], pair = fl.includes('k') ? ['h' + rk, 'f' + rk] : ['a' + rk, 'd' + rk];
          const re = pieceEls.get(pair[0]);
          if (re) { pieceEls.delete(pair[0]); pieceEls.set(pair[1], re); placeEl(re, pair[1]); }
        }
        pieceEls.set(mv.to, el); placeEl(el, mv.to);
      }
    }
    for (const [sq, el] of [...pieceEls]) if (target[sq] !== el.dataset.code) { removePiece(el); pieceEls.delete(sq); }
    for (const sq in target) if (!pieceEls.has(sq)) pieceEls.set(sq, makePiece(target[sq], sq));
  }
  function hlBox(sq, cls, color) {
    const p = xy(sq), d = document.createElement('div');
    d.className = cls; if (color) d.style.setProperty('--c', color);
    d.style.left = p.c * 12.5 + '%'; d.style.top = p.r * 12.5 + '%';
    return d;
  }
  function moveHlBox(sq, label) {
    const flagged = label && FLAG_HL.has(label);
    return hlBox(sq, flagged ? 'hl flag' : 'hl', flagged ? LABEL[label].color : '');
  }
  function arrow(from, to, color, opacity, opts) {
    const a = xy(from), b = xy(to);
    const x1 = (a.c + 0.5) * 12.5, y1 = (a.r + 0.5) * 12.5;
    const x2 = (b.c + 0.5) * 12.5, y2 = (b.r + 0.5) * 12.5;
    const dc = b.c - a.c, dr = b.r - a.r;
    const head = (opts && opts.head) || 5.4;
    const halfW = (opts && opts.halfW) || 3.6;
    const shaftW = (opts && opts.shaftW) || 3.4;
    if ((Math.abs(dc) === 1 && Math.abs(dr) === 2) || (Math.abs(dc) === 2 && Math.abs(dr) === 1)) {
      const cx = Math.abs(dc) === 2 ? x2 : x1;
      const cy = Math.abs(dc) === 2 ? y1 : y2;
      const dx = x2 - cx, dy = y2 - cy, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const ex = x2 - ux * (head - 0.6), ey = y2 - uy * (head - 0.6);
      const bx = x2 - ux * head, by = y2 - uy * head;
      const px = -uy * halfW, py = ux * halfW;
      return '<g opacity="' + opacity + '"><path d="M' + x1 + ' ' + y1 + ' L' + cx + ' ' + cy + ' L' + ex + ' ' + ey + '" fill="none" stroke="' + color + '" stroke-width="' + shaftW + '" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<polygon points="' + x2 + ',' + y2 + ' ' + (bx + px) + ',' + (by + py) + ' ' + (bx - px) + ',' + (by - py) + '" fill="' + color + '"/></g>';
    }
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    const ex = x2 - ux * (head - 0.6), ey = y2 - uy * (head - 0.6);
    const bx = x2 - ux * head, by = y2 - uy * head;
    const px = -uy * halfW, py = ux * halfW;
    return '<g opacity="' + opacity + '"><line x1="' + x1 + '" y1="' + y1 + '" x2="' + ex + '" y2="' + ey + '" stroke="' + color + '" stroke-width="' + shaftW + '" stroke-linecap="round"/>' +
      '<polygon points="' + x2 + ',' + y2 + ' ' + (bx + px) + ',' + (by + py) + ' ' + (bx - px) + ',' + (by - py) + '" fill="' + color + '"/></g>';
  }
  function multiPvArrowsSvg(lines, skipUci) {
    if (!lines || !lines.length) return '';
    const top = lines.slice(0, 3).filter((l) => l && l.pv && l.pv[0]);
    if (!top.length) return '';
    const topWin = R.lineWin(top[0]);
    let svg = '';
    for (let k = top.length - 1; k >= 0; k--) {
      const u = top[k].pv[0];
      if (!u || u.length < 4 || (skipUci && u.slice(0, 4) === skipUci.slice(0, 4))) continue;
      const gap = Math.max(0, topWin - R.lineWin(top[k]));
      if (k === 0) {
        svg += arrow(u.slice(0, 2), u.slice(2, 4), '#81B64C', 0.9, { shaftW: 3.4, head: 5.4, halfW: 3.6 });
      } else if (k === 1) {
        const op = Math.max(0.36, Math.min(0.72, 0.72 - gap * 0.014)).toFixed(2);
        const col = gap <= 15 ? '#2DBEA9' : '#5BA8F7';
        svg += arrow(u.slice(0, 2), u.slice(2, 4), col, op, { shaftW: 2.6, head: 4.5, halfW: 3.0 });
      } else {
        const op = Math.max(0.26, Math.min(0.56, 0.56 - gap * 0.012)).toFixed(2);
        svg += arrow(u.slice(0, 2), u.slice(2, 4), '#F2B84B', op, { shaftW: 2.1, head: 4.0, halfW: 2.6 });
      }
    }
    return svg;
  }
  function placeBadge(bd, sq, label) {
    const p = xy(sq), b = document.createElement('div');
    b.className = 'bdg';
    b.style.left = Math.min(93.2, Math.max(0.4, (p.c + 1) * 12.5 - 5.6)) + '%';
    b.style.top = Math.min(93.2, Math.max(0.4, p.r * 12.5 + 0.4)) + '%';
    b.innerHTML = badge(label);
    bd.appendChild(b);
  }

  function drawOverlays() {
    const hl = $('#hlLayer'), bd = $('#badgeLayer'), ar = $('#arrows');
    hl.innerHTML = ''; bd.innerHTML = ''; ar.innerHTML = '';
    if (S.view === 'mistakes') { drawMistakeOverlays(); return; }
    if (S.playBot) { drawPlayBotOverlays(); return; }
    if (S.preview) { drawPreviewOverlays(); return; }
    if (S.retry) { drawRetryOverlays(); return; }
    const i = S.ply - 1, curPosObj = S.game.pos[S.ply];
    if (i < 0) {
      if (multiPv && !curPosObj.over) ar.innerHTML = multiPvArrowsSvg(activeLinesFor(curPosObj));
      selOverlays(hl, curPosObj.fen);
      return;
    }
    const m = S.game.moves[i], r = S.results[i], L = LABEL[r.label];
    hl.appendChild(moveHlBox(m.from, r.label)); hl.appendChild(moveHlBox(m.to, r.label));
    let svg = arrow(m.from, m.to, L.color, 0.58);
    const showBest = !r.bestIsPlayed && (S.showBest || BAD.has(r.label));
    if (showBest) svg += arrow(r.best.slice(0, 2), r.best.slice(2, 4), '#81B64C', 0.92);
    if (multiPv && !curPosObj.over) svg += multiPvArrowsSvg(activeLinesFor(curPosObj), showBest ? r.best : null);
    ar.innerHTML = svg;
    placeBadge(bd, m.to, r.label);
    selOverlays(hl, curPosObj.fen);
  }

  /* ---------- clock helpers ---------- */
  function clockForSideAtPly(color, ply) {
    if (!S.clocks || !S.clocks.hasClocks) return null;
    for (let k = Math.min(ply - 1, S.clocks.plies.length - 1); k >= 0; k--) {
      const e = S.clocks.plies[k];
      if (e && e.color === color && e.remainingSec != null) return e.remainingSec;
    }
    return S.clocks.baseSec != null ? S.clocks.baseSec : null;
  }
  function isEndgameMoment(pos, ply) {
    if (ply >= 40) return true;
    const b = (pos && pos.fen ? pos.fen.split(' ')[0] : '');
    let np = 0;
    for (const ch of b) { if (/[qrbnQRBN]/.test(ch)) np++; }
    return np <= 6;
  }

  /* ---------- review ---------- */
  function buildMoves() {
    const el = $('#moves'); el.innerHTML = '';
    const hasClk = !!(S.clocks && S.clocks.hasClocks && window.ClockAnalysis);
    let row = null;
    S.game.moves.forEach((m, i) => {
      if (i % 2 === 0) { row = document.createElement('div'); row.className = 'mrow'; const n = document.createElement('span'); n.className = 'num-m'; n.textContent = (i / 2 + 1) + '.'; row.appendChild(n); el.appendChild(row); }
      const b = document.createElement('button'); b.className = 'mv'; b.dataset.ply = i + 1;
      const l = S.results[i].label;
      let clkHtml = '';
      if (hasClk && S.clocks.plies[i]) {
        const ce = S.clocks.plies[i];
        if (ce.flag === 'timeTrouble') clkHtml = '<span class="clk-tag trouble" title="Time trouble">⏱ ' + esc(ClockAnalysis.formatClk(ce.remainingSec)) + '</span>';
        else if (ce.flag === 'timeSink') clkHtml = '<span class="clk-tag sink" title="Time sink (' + esc(ClockAnalysis.formatSpent(ce.timeSpentSec)) + ')">⌛</span>';
      }
      b.innerHTML = (SHOW_ON_MOVE.has(l) ? badge(l, 'sm') : '') + '<span>' + fig(m.san) + '</span>' + clkHtml;
      if (S.keyPlies.includes(i + 1)) { b.classList.add('key'); row.classList.add('haskey'); }
      row.appendChild(b);
    });
  }
  function strip(el, color, fen, posObj, customName) {
    const p = posObj || (S.game ? S.game.pos[S.ply] : { fen, turn: 'w', over: false });
    const name = customName || (S.game ? playerName(color) : (color === 'w' ? 'White' : 'Black'));
    const on = p.turn === color && !p.over && !S.retry && (S.view === 'review' || (S.view === 'mistakes' && !!S.puzzle));
    const elo = !customName && S.game ? (color === 'w' ? S.game.headers.WhiteElo : S.game.headers.BlackElo) : '';
    let clkHtml = '';
    if (!customName && S.view === 'review' && !S.playBot && !S.preview && !S.free && S.clocks && S.clocks.hasClocks && window.ClockAnalysis) {
      const rem = clockForSideAtPly(color, S.ply);
      if (rem != null) {
        clkHtml = '<span class="clk-pill' + (rem <= 30 ? ' low' : '') + '">⏱ ' + esc(ClockAnalysis.formatClk(rem)) + '</span>';
      }
    }
    el.className = 'pstrip' + (on ? ' on' : '');
    el.innerHTML = '<span class="av" style="background:' + avatarColor(name) + '">' + esc(name.slice(0, 1).toUpperCase()) + '</span><span class="nm">' + esc(name) + '</span>' + (elo && elo !== '?' ? '<span class="elo">' + esc(elo) + '</span>' : '') + capsHtml(color, fen || p.fen) + clkHtml + '<span class="turn"></span>';
  }
  function scrollActiveMove(instant) {
    const cur = document.querySelector('.mv.on'), box = $('#moves');
    if (!cur || !box) return;
    const isVertical = getComputedStyle(box).flexDirection === 'column';
    if (isVertical) {
      box.scrollTo({ top: Math.max(0, cur.offsetTop - box.clientHeight / 2 + cur.clientHeight / 2), behavior: instant ? 'auto' : 'smooth' });
    } else {
      box.scrollTo({ left: Math.max(0, cur.offsetLeft - box.clientWidth / 2 + cur.clientWidth / 2), behavior: instant ? 'auto' : 'smooth' });
    }
  }
  function step(dir) {
    if (S.free) return;
    let t;
    if (S.keyOnly) {
      const ks = S.keyPlies;
      t = dir > 0 ? ks.find((k) => k > S.ply) : [...ks].reverse().find((k) => k < S.ply);
      if (t == null) t = dir > 0 ? S.game.moves.length : 0;
    } else t = S.ply + dir;
    go(t);
  }
  function go(ply, force) {
    const n = S.game.moves.length;
    ply = Math.max(0, Math.min(n, ply));
    if (S.preview) exitPreview(true);
    if (S.retry) { S.retry = null; }
    S.sel = null;
    if (S.free) { stopLive(); S.free = null; $('#freeBar').hidden = true; force = true; }
    const prev = S.ply;
    let hint = null, shouldPlay = false;
    if (!force) {
      if (ply === prev + 1) { hint = S.game.moves[prev]; shouldPlay = true; }
      else if (ply === prev - 1 && prev >= 1) { const m = S.game.moves[prev - 1]; hint = { from: m.to, to: m.from, flags: '', piece: m.piece }; }
    }
    S.ply = ply; S.liveLines = null;
    renderPieces(S.game.pos[ply].fen, hint);
    if (shouldPlay) playSound(soundKindFor(hint, S.game.pos[ply].fen, S.game.pos[ply].over));
    updateAll(!!force);
    if (S.live) startLive();
  }
  function updateAll(instantScroll) {
    if (S.free) { updateFree(); return; }
    $('#freeBar').hidden = true;
    const ply = S.ply, p = S.game.pos[ply];
    drawOverlays();
    // eval bar
    const w = S.summary.wins[ply], e = R.posEvalWhite(p), fill = $('#evalFill');
    fill.style.height = w + '%';
    $('#evalTop').textContent = ''; $('#evalBot').textContent = '';
    const whiteBig = w >= 50, atTop = whiteBig === S.flip, lbl = atTop ? $('#evalTop') : $('#evalBot');
    lbl.textContent = shortEval(e); lbl.style.color = whiteBig ? '#21201D' : '#F1F0EC';
    // players
    const bottom = S.flip ? 'b' : 'w';
    strip($('#pBottom'), bottom, p.fen); strip($('#pTop'), bottom === 'w' ? 'b' : 'w', p.fen);
    // move strip
    document.querySelectorAll('.mv.on').forEach((b) => b.classList.remove('on'));
    const cur = document.querySelector('.mv[data-ply="' + ply + '"]');
    if (cur) { cur.classList.add('on'); scrollActiveMove(!!instantScroll); }
    $('#bPrev').disabled = $('#bFirst').disabled = ply === 0;
    $('#bNext').disabled = $('#bNext2').disabled = $('#bLast').disabled = ply === S.game.moves.length;
    $('#aRetry').disabled = ply === 0;
    $('#aBest').setAttribute('aria-pressed', String(S.showBest));
    setCursor($('#miniGraph'), 600, ply);
    updateCoach();
    renderLines();
  }
  function previewSpecForCurrentMove() {
    if (!S.game || S.ply <= 0) return null;
    const i = S.ply - 1, posAfter = S.game.pos[S.ply], posBefore = S.game.pos[i], r = S.results[i];
    const afterLines = activeLinesFor(posAfter);
    if (BAD.has(r.label) && !posAfter.over && afterLines.length && afterLines[0].pv && afterLines[0].pv.length) {
      return { fen: posAfter.fen, pv: afterLines[0].pv.slice(0, 5), title: 'Best reply', warn: true, line: afterLines[0] };
    }
    if (!posAfter.over && afterLines.length && afterLines[0].pv && afterLines[0].pv.length) {
      return { fen: posAfter.fen, pv: afterLines[0].pv.slice(0, 5), title: 'Best line', warn: false, line: afterLines[0] };
    }
    const beforeLines = posBefore && posBefore.lines ? posBefore.lines : [];
    if (!r.bestIsPlayed && beforeLines.length && beforeLines[0].pv && beforeLines[0].pv.length) {
      return { fen: posBefore.fen, pv: beforeLines[0].pv.slice(0, 5), title: 'Best move line', warn: BAD.has(r.label), line: beforeLines[0] };
    }
    return null;
  }
  function updateCoach() {
    const i = S.ply - 1, b = $('#bubble');
    if (i < 0) {
      $('#coachFace').innerHTML = face('normal');
      b.style.setProperty('--mood-c', '#81B64C');
      b.innerHTML = '<div class="head"><span class="t">' + esc(Coaches.get(coachId).hi) + '</span></div><div class="sub">' + (S.opening ? esc(S.opening) + '. ' : '') + 'Tap Next to step through each move, or move a piece yourself to test an idea.</div>';
      b.scrollTop = 0;
      return;
    }
    const m = S.game.moves[i], r = S.results[i], L = LABEL[r.label], p = S.game.pos[S.ply];
    $('#coachFace').innerHTML = face(coachState(r.label));
    b.style.setProperty('--mood-c', L.color);
    const ex = Explain.why(Chess, S.game, S.results, i, S.opening);
    let sub = ex.body;
    if (p.over === 'mate') sub = 'Checkmate! ' + sub;
    if (S.clocks && S.clocks.hasClocks && S.clocks.plies[i] && S.clocks.plies[i].flag && window.ClockAnalysis) {
      const ce = S.clocks.plies[i];
      const cn = ClockAnalysis.dexNote(ce);
      if (cn) sub += '<div class="clk-note ' + ce.flag + '">' + esc(cn) + '</div>';
    }
    const liveEval = S.liveLines && S.liveLines.fen === p.fen && S.liveLines.lines.length
      ? (p.turn === 'w'
          ? (S.liveLines.lines[0].mate != null ? { mate: S.liveLines.lines[0].mate } : { cp: S.liveLines.lines[0].cp })
          : (S.liveLines.lines[0].mate != null ? { mate: -S.liveLines.lines[0].mate } : { cp: -S.liveLines.lines[0].cp }))
      : r.eval;
    const spec = previewSpecForCurrentMove();
    const posBefore = S.game.pos[i];
    const saved = !!(window.MistakeDeck && MistakeDeck.hasFen(posBefore.fen));
    const bmBtn = window.MistakeDeck
      ? '<button class="btn-bm" id="btnBookmark" type="button" aria-pressed="' + String(saved) + '" title="' + (saved ? 'Remove from My Mistakes' : 'Add to My Mistakes') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"/></svg></button>'
      : '';
    const shareBtn = window.ShareCard
      ? '<button class="btn-share-ic" id="btnShareMoment" type="button" aria-label="Share Moment" title="Share Moment card"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13"/></svg></button>'
      : '';
    const showDexPlay = !p.over && (r.label === 'blunder' || r.label === 'miss' || isEndgameMoment(p, S.ply));
    const ideaBtn = ex.tip ? '<button class="btn-idea-tog" id="btnIdeaTog" type="button" aria-expanded="false">Idea ▾</button>' : '';
    const playBtn = showDexPlay ? '<button class="btn-dex-play" id="btnDexPlay" type="button" title="Play from here vs bot">Play here</button>' : '';
    const showBtn = spec ? '<button class="btn-show-moves' + (spec.warn ? ' warn' : '') + '" id="btnShowMoves" type="button" title="Play ' + esc(spec.title.toLowerCase()) + '">Show Moves</button>' : '';
    const btnsHtml = bmBtn || shareBtn || ideaBtn || playBtn || showBtn ? '<span class="bubble-btns">' + bmBtn + shareBtn + ideaBtn + playBtn + showBtn + '</span>' : '';
    const footHtml = ex.tip || btnsHtml
      ? '<div class="bubble-foot' + (ex.tip ? '' : ' only-btn') + '">' + (ex.tip ? '<div class="tip"><b>Idea</b> ' + ex.tip + '</div>' : '') + btnsHtml + '</div>'
      : '';
    b.innerHTML = '<div class="head">' + badge(r.label) + '<span class="t">' + fig(m.san) + ' ' + L.say + '</span><span class="ev">' + R.evalText(liveEval) + '</span></div><div class="sub">' + sub + '</div>' + footHtml;
    const smBtn = $('#btnShowMoves');
    if (smBtn && spec) {
      smBtn.onclick = () => startPreview(spec.fen, spec.pv, { title: spec.title, autoPlay: true, maxPlies: Math.min(5, spec.pv.length), line: spec.line });
    }
    const bmEl = $('#btnBookmark');
    if (bmEl && window.MistakeDeck) {
      bmEl.onclick = () => {
        if (MistakeDeck.hasFen(posBefore.fen)) {
          MistakeDeck.removeByFen(posBefore.fen);
          bmEl.setAttribute('aria-pressed', 'false');
          bmEl.title = 'Add to My Mistakes';
        } else {
          const bestLine = posBefore.lines && posBefore.lines[0] && posBefore.lines[0].pv ? posBefore.lines[0].pv : [];
          let tag = isEndgameMoment(posBefore, i) ? 'Endgame' : (i < 16 ? 'Opening' : 'Missed tactic');
          if (window.Explain && typeof Explain.analyzeTactics === 'function') {
            try {
              const t = Explain.analyzeTactics(Chess, posBefore.fen, p.fen, m, posBefore.lines && posBefore.lines[0], p.lines && p.lines[0]);
              if (t && t.mateThreat && t.mateThreat.againstMover > 0) tag = 'Mate threat';
              else if (t && t.fork) tag = 'Fork';
              else if (t && t.pin && t.pin.length) tag = 'Pin';
              else if (t && t.discovered && t.discovered.length) tag = 'Discovered attack';
              else if (t && t.hanging && t.hanging.length) tag = 'Hanging piece';
            } catch (err) {}
          }
          MistakeDeck.addManual({
            fen: posBefore.fen,
            sideToMove: posBefore.turn,
            playedMoveUci: m.uci || (m.from + m.to + (m.promotion || '')),
            bestLineUci: bestLine,
            themeTag: tag,
            gameMeta: {
              opponent: playerName(posBefore.turn === 'w' ? 'b' : 'w'),
              date: (S.game.headers && S.game.headers.Date) || '',
              opening: S.opening || ''
            },
            evalLoss: r.loss || 0,
            label: r.label
          });
          bmEl.setAttribute('aria-pressed', 'true');
          bmEl.title = 'Remove from My Mistakes';
        }
        updateMistakeBadge();
      };
    }
    const dpBtn = $('#btnDexPlay');
    if (dpBtn) dpBtn.onclick = enterPlayBot;
    const shmBtn = $('#btnShareMoment');
    if (shmBtn) shmBtn.onclick = openShareMoment;
        const ideaEl = $('#btnIdeaTog');
    if (ideaEl) {
      ideaEl.onclick = () => {
        const foot = ideaEl.closest('.bubble-foot');
        if (!foot) return;
        const open = foot.classList.toggle('idea-open');
        ideaEl.setAttribute('aria-expanded', String(open));
        ideaEl.textContent = open ? 'Idea ▴' : 'Idea ▾';
      };
    }

    b.scrollTop = 0;
  }
  function renderLines() {
    const p = S.game.pos[S.ply], el = $('#lines');
    const mpv = $('#btnMultiPv');
    if (mpv) mpv.setAttribute('aria-pressed', String(multiPv));
    let lines = p.lines || [];
    if (S.liveLines && S.liveLines.fen === p.fen) lines = S.liveLines.lines;
    $('#btnDeeper').textContent = S.live ? 'Stop' : 'Go deeper';
    if (p.over) { el.innerHTML = '<div class="muted small">' + (p.over === 'mate' ? 'Checkmate.' : 'Game over.') + '</div>'; $('#linesTitle').textContent = 'Engine lines'; return; }
    if (!lines.length) { el.innerHTML = '<div class="muted small">Waiting for the engine…</div>'; return; }
    $('#linesTitle').textContent = 'Engine lines · d' + (lines[0].depth || S.depth);
    el.innerHTML = lines.slice(0, 3).map((l, idx) => {
      const s = p.turn === 'w' ? 1 : -1;
      const e = l.mate != null ? { mate: l.mate * s } : { cp: l.cp * s };
      const neg = (e.mate != null ? e.mate < 0 : e.cp < 0);
      return '<div class="line"><span class="e' + (neg ? ' neg' : '') + '">' + R.evalText(e) + '</span><span class="san">' + pvToSan(p.fen, l.pv, 8, idx) + '</span></div>';
    }).join('');
    if (S.preview && S.preview.lineIdx != null) highlightActivePvBtn();
  }

  /* ---------- interactive PV preview ("Show Moves" / click line move) ---------- */
  function highlightActivePvBtn() {
    document.querySelectorAll('.pv-mv.active-pv').forEach((el) => el.classList.remove('active-pv'));
    const pv = S.preview;
    if (!pv || pv.lineIdx == null || pv.idx <= 0) return;
    const btn = document.querySelector('.pv-mv[data-line="' + pv.lineIdx + '"][data-step="' + pv.idx + '"]');
    if (btn) btn.classList.add('active-pv');
  }
  function clearPreviewTimer() {
    if (S.preview && S.preview.timer) { clearInterval(S.preview.timer); S.preview.timer = null; }
  }
  function startPreview(startFen, pvList, opts) {
    if (!startFen || !pvList || !pvList.length) return;
    if (S.preview) exitPreview(true);
    stopLive();
    if (S.retry) S.retry = null;
    if (S.free) { S.free = null; $('#freeBar').hidden = true; }
    S.sel = null;
    const o = opts || {};
    const maxPlies = Math.min(pvList.length, o.maxPlies || 8);
    const g = new Chess(startFen), fens = [startFen], moves = [];
    for (let k = 0; k < maxPlies; k++) {
      const u = pvList[k];
      if (!u || u.length < 4) break;
      const mv = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (!mv) break;
      moves.push(mv);
      fens.push(g.fen());
    }
    if (!moves.length) return;
    S.preview = {
      basePly: S.ply,
      startFen,
      fens,
      moves,
      idx: 0,
      playing: !!o.autoPlay,
      timer: null,
      title: o.title || 'Engine line',
      line: o.line || null,
      lineIdx: o.lineIdx != null ? o.lineIdx : null
    };
    const bar = $('#previewBar');
    if (bar) bar.hidden = false;
    if (o.jumpIdx != null) {
      S.preview.idx = Math.max(0, Math.min(moves.length, o.jumpIdx));
      S.preview.playing = false;
      renderPreviewStep(true);
    } else if (o.autoPlay) {
      S.preview.idx = 1;
      renderPreviewStep(true);
      schedulePreviewTimer();
    } else {
      renderPreviewStep(false);
    }
  }
  function schedulePreviewTimer() {
    clearPreviewTimer();
    if (!S.preview || !S.preview.playing) return;
    S.preview.timer = setInterval(() => {
      if (!S.preview || !S.preview.playing) { clearPreviewTimer(); return; }
      if (S.preview.idx >= S.preview.moves.length) {
        S.preview.playing = false;
        clearPreviewTimer();
        renderPreviewControls();
        return;
      }
      S.preview.idx++;
      renderPreviewStep(true);
      if (S.preview && S.preview.idx >= S.preview.moves.length) {
        S.preview.playing = false;
        clearPreviewTimer();
        renderPreviewControls();
      }
    }, 650);
  }
  function renderPreviewControls() {
    const pv = S.preview;
    if (!pv) return;
    const lbl = $('#pvLabel'), prev = $('#pvPrev'), next = $('#pvNext'), play = $('#pvPlay');
    if (lbl) lbl.textContent = pv.title + ' · ' + pv.idx + '/' + pv.moves.length + ' · Exit (Esc)';
    if (prev) prev.disabled = pv.idx <= 0;
    if (next) next.disabled = pv.idx >= pv.moves.length;
    if (play) {
      const done = pv.idx >= pv.moves.length && !pv.playing;
      play.textContent = pv.playing ? '❚❚' : '▶';
      play.setAttribute('aria-label', pv.playing ? 'Pause preview' : (done ? 'Replay preview' : 'Play preview'));
    }
    highlightActivePvBtn();
  }
  function drawPreviewOverlays() {
    const pv = S.preview, hl = $('#hlLayer'), ar = $('#arrows'), bd = $('#badgeLayer');
    hl.innerHTML = ''; ar.innerHTML = ''; bd.innerHTML = '';
    if (!pv || pv.idx <= 0) return;
    const mv = pv.moves[pv.idx - 1];
    hl.appendChild(hlBox(mv.from, 'hl'));
    hl.appendChild(hlBox(mv.to, 'hl'));
    ar.innerHTML = arrow(mv.from, mv.to, '#F2B84B', 0.85);
  }
  function renderPreviewStep(playSfx, hintMove) {
    const pv = S.preview;
    if (!pv) return;
    const fen = pv.fens[pv.idx];
    const mv = pv.idx > 0 ? pv.moves[pv.idx - 1] : null;
    renderPieces(fen, hintMove !== undefined ? hintMove : mv);
    if (playSfx && mv) playSound(soundKindFor(mv, fen));
    drawPreviewOverlays();
    const bottom = S.flip ? 'b' : 'w';
    const turn = fen.split(' ')[1];
    const gObj = { fen, turn, over: false };
    strip($('#pBottom'), bottom, fen, gObj);
    strip($('#pTop'), bottom === 'w' ? 'b' : 'w', fen, gObj);
    if (pv.line) {
      const s = pv.startFen.split(' ')[1] === 'w' ? 1 : -1;
      const ev = pv.line.mate != null ? { mate: pv.line.mate * s } : { cp: pv.line.cp * s };
      const wp = pv.line.mate != null ? (ev.mate > 0 ? 100 : 0) : R.winPct(ev.cp);
      $('#evalFill').style.height = wp + '%';
      $('#evalTop').textContent = ''; $('#evalBot').textContent = '';
      const whiteBig = wp >= 50, atTop = whiteBig === S.flip, elbl = atTop ? $('#evalTop') : $('#evalBot');
      elbl.textContent = shortEval(ev); elbl.style.color = whiteBig ? '#21201D' : '#F1F0EC';
    }
    renderPreviewControls();
  }
  function stepPreview(delta) {
    const pv = S.preview;
    if (!pv) return;
    pv.playing = false;
    clearPreviewTimer();
    const nextIdx = Math.max(0, Math.min(pv.moves.length, pv.idx + delta));
    if (nextIdx === pv.idx) return;
    const hint = delta < 0 ? { from: pv.moves[pv.idx - 1].to, to: pv.moves[pv.idx - 1].from, flags: '', piece: pv.moves[pv.idx - 1].piece } : undefined;
    pv.idx = nextIdx;
    renderPreviewStep(delta > 0, hint);
  }
  function togglePreviewPlay() {
    const pv = S.preview;
    if (!pv) return;
    if (pv.playing) {
      pv.playing = false;
      clearPreviewTimer();
      renderPreviewControls();
    } else {
      if (pv.idx >= pv.moves.length) {
        pv.idx = 0;
        renderPreviewStep(false, null);
      }
      pv.playing = true;
      renderPreviewControls();
      schedulePreviewTimer();
    }
  }
  function exitPreview(skipRestore) {
    if (!S.preview) return;
    const basePly = S.preview.basePly;
    clearPreviewTimer();
    S.preview = null;
    const bar = $('#previewBar');
    if (bar) bar.hidden = true;
    document.querySelectorAll('.pv-mv.active-pv').forEach((el) => el.classList.remove('active-pv'));
    if (!skipRestore && S.game) {
      S.ply = basePly;
      renderPieces(S.game.pos[basePly].fen, null);
      updateAll(true);
    }
  }

  /* ---------- live engine ("Go deeper" -> d20 + Dex refresh) ---------- */
  function stopLive() { S.liveTok++; if (S.engine) S.engine.stop(); S.live = false; if ($('#btnDeeper')) $('#btnDeeper').textContent = 'Go deeper'; }
  async function startLive() {
    if (S.free) { runFree(20); return; }
    const tok = ++S.liveTok; S.live = true;
    $('#btnDeeper').textContent = 'Stop';
    const p = S.game.pos[S.ply];
    if (p.over) return;
    let eng;
    try { eng = await getEngine(); } catch (e) { S.live = false; $('#lines').innerHTML = '<div class="msg">Stockfish could not start here. Use a recent Chrome, Edge, Safari or Firefox.</div>'; $('#btnDeeper').textContent = 'Go deeper'; return; }
    if (tok !== S.liveTok) return;
    eng.stop(); setStatus('busy');
    let queued = false;
    await eng.search(p.fen, { depth: 20, multipv: 3, onInfo: (ls) => {
      if (tok !== S.liveTok) return;
      S.liveLines = { fen: p.fen, lines: ls.map((l) => Object.assign({}, l)) };
      if (!queued) {
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          if (tok === S.liveTok) {
            renderLines();
            if (multiPv && !S.preview && !S.retry) drawOverlays();
          }
        });
      }
    } });
    if (tok === S.liveTok) {
      setStatus('ready');
      S.live = false;
      if (S.liveLines && S.liveLines.fen === p.fen && S.liveLines.lines.length) {
        const prevD = (p.lines && p.lines[0] && p.lines[0].depth) || 0;
        const newD = S.liveLines.lines[0].depth || 0;
        if (newD >= prevD) p.lines = S.liveLines.lines.map((l) => Object.assign({}, l));
                if (window.EvalCache && typeof window.EvalCache.put === 'function') {
          window.EvalCache.put(p.fen, {
            lines: S.liveLines.lines,
            depth: newD,
            nodes: Math.max((S.liveLines.lines[0] && S.liveLines.lines[0].nodes) || 0, newD >= 20 ? 400000 : 0)
          }).catch(() => {});
        }

      }
      renderLines();
      if (!S.preview && !S.retry) { drawOverlays(); updateCoach(); }
    }
  }

  /* ---------- retry ---------- */
  function startRetry() {
    const i = S.ply - 1;
    if (i < 0) return;
    if (S.free) { stopLive(); S.free = null; }
    S.retry = { idx: i, sel: null, done: false };
    const fen = S.game.pos[i].fen, m = S.game.moves[i];
    renderPieces(fen, { from: m.to, to: m.from, flags: '', piece: m.piece });
    $('#coachFace').innerHTML = face('inaccuracy');
    const b = $('#bubble');
    b.style.setProperty('--mood-c', '#F2B84B');
    b.innerHTML = '<div class="head"><span class="t">Try a better move for ' + (S.game.pos[i].turn === 'w' ? 'White' : 'Black') + '</span></div><div class="sub">Tap a piece, then tap where it should go.</div>';
    b.scrollTop = 0;
    drawOverlays(); strip($('#pBottom'), S.flip ? 'b' : 'w', fen); strip($('#pTop'), S.flip ? 'w' : 'b', fen);
  }
  function drawRetryOverlays() {
    const hl = $('#hlLayer'), fen = S.game.pos[S.retry.idx].fen;
    if (!S.retry.sel) return;
    hl.appendChild(hlBox(S.retry.sel, 'hl sel'));
    const g = new Chess(fen);
    g.moves({ square: S.retry.sel, verbose: true }).forEach((m) => hl.appendChild(hlBox(m.to, 'dotm')));
  }
  function retryTap(sq) {
    const R0 = S.retry; if (!R0 || R0.done) return;
    const fen = S.game.pos[R0.idx].fen, g = new Chess(fen);
    if (R0.sel) {
      const mv = g.moves({ square: R0.sel, verbose: true }).find((m) => m.to === sq);
      if (mv) { tryMove(mv); return; }
    }
    const pc = g.get(sq);
    R0.sel = pc && pc.color === g.turn() ? sq : null;
    $('#hlLayer').innerHTML = ''; drawRetryOverlays();
  }
  function tryMove(mv) {
    const R0 = S.retry, i = R0.idx, pos = S.game.pos[i], uci = mv.from + mv.to + (mv.promotion || '');
    R0.sel = null; $('#hlLayer').innerHTML = '';
    const g = new Chess(pos.fen); const done = g.move({ from: mv.from, to: mv.to, promotion: mv.promotion || 'q' });
    const nextFen = g.fen();
    renderPieces(nextFen, { from: mv.from, to: mv.to, flags: done.flags, piece: done.piece });
    playSound(soundKindFor(done, nextFen));
    strip($('#pBottom'), S.flip ? 'b' : 'w', nextFen); strip($('#pTop'), S.flip ? 'w' : 'b', nextFen);
    const best = pos.lines[0], wpBest = R.lineWin(best);
    const line = pos.lines.find((l) => l.pv[0] === uci);
    const ok = uci === best.pv[0] || (line && wpBest - R.lineWin(line) <= 3);
    const b = $('#bubble');
    if (ok) {
      R0.done = true; $('#coachFace').innerHTML = face('brilliant');
      b.style.setProperty('--mood-c', '#81B64C');
      b.innerHTML = '<div class="head">' + badge(uci === best.pv[0] ? 'best' : 'excellent') + '<span class="t">' + fig(done.san) + (uci === best.pv[0] ? ' is the best move' : ' is nearly as good') + '</span></div><div class="sub">Tap Next to continue the game.</div>';
    } else {
      const same = uci === S.game.moves[i].uci;
      $('#coachFace').innerHTML = face('blunder');
      b.style.setProperty('--mood-c', '#f29a2e');
      b.innerHTML = '<div class="head"><span class="t">' + fig(done.san) + ' is not it</span></div><div class="sub">' + (same ? 'That is the move from the game. Try another.' : 'There is something stronger. Try again.') + '</div>';
      const tok = R0;
      setTimeout(() => { if (S.retry === tok) { renderPieces(pos.fen, { from: mv.to, to: mv.from, flags: '', piece: done.piece }); strip($('#pBottom'), S.flip ? 'b' : 'w', pos.fen); strip($('#pTop'), S.flip ? 'w' : 'b', pos.fen); $('#coachFace').innerHTML = face('inaccuracy'); } }, 900);
    }
    b.scrollTop = 0;
  }

  /* ---------- free play: move the pieces, Stockfish evaluates ---------- */
  const FREE_DEPTH = 14;
  function curPos() { return S.free ? S.free.stack[S.free.stack.length - 1] : S.game.pos[S.ply]; }
  function winOfLines(pos) { return pos.over || (pos.lines && pos.lines.length) ? R.posWinWhite(pos) : null; }
  function boardTap(sq, isUp) {
    if (S.view !== 'review' || S.preview) return;
    const pos = curPos(); if (pos.over) return;
    const g = new Chess(pos.fen);
    if (S.sel && S.sel !== sq) {
      const mv = g.moves({ square: S.sel, verbose: true }).find((m) => m.to === sq);
      if (mv) { S.sel = null; freeMove(mv); return; }
    }
    if (isUp) return;
    const pc = g.get(sq);
    S.sel = pc && pc.color === g.turn() && S.sel !== sq ? sq : null;
    if (S.free) updateFree(); else drawOverlays();
  }
  function selOverlays(hl, fen) {
    if (!S.sel) return;
    hl.appendChild(hlBox(S.sel, 'hl sel'));
    new Chess(fen).moves({ square: S.sel, verbose: true }).forEach((m) => hl.appendChild(hlBox(m.to, 'dotm')));
  }
  function freeMove(mv) {
    if (S.retry) return;
    stopLive();
    if (!S.free) S.free = { stack: [S.game.pos[S.ply]] };
    const before = curPos(), g = new Chess(before.fen);
    const done = g.move({ from: mv.from, to: mv.to, promotion: mv.promotion || 'q' });
    if (!done) return;
    const over = g.in_checkmate() ? 'mate' : (g.game_over() ? 'draw' : null);
    S.free.stack.push({ fen: g.fen(), turn: g.turn(), over, lines: over ? [] : null,
      move: { from: done.from, to: done.to, san: done.san, uci: done.from + done.to + (done.promotion || ''), flags: done.flags, piece: done.piece }, res: null });
    renderPieces(g.fen(), { from: done.from, to: done.to, flags: done.flags, piece: done.piece });
    playSound(soundKindFor(done, g.fen(), over));
    S.liveLines = null;
    if (over) grade(); updateFree();
    if (!over) runFree(FREE_DEPTH);
  }
  function grade() {
    const st = S.free.stack, cur = st[st.length - 1], before = st[st.length - 2];
    if (!cur.move || !before.lines || !before.lines.length) { cur.res = null; return; }
    let wpAfter;
    if (cur.over === 'mate') wpAfter = 100; else if (cur.over === 'draw') wpAfter = 50;
    else if (cur.lines && cur.lines.length) wpAfter = 100 - R.lineWin(cur.lines[0]);
    else { cur.res = null; return; }
    const wpBest = R.lineWin(before.lines[0]);
    const isTop = before.lines[0].pv[0] === cur.move.uci;
    const loss = isTop ? 0 : Math.max(0, wpBest - wpAfter);
        const T = R.THRESHOLDS;
    const label = isTop || loss <= T.BEST ? 'best'
      : loss <= T.EXCELLENT ? 'excellent'
      : loss <= T.GOOD ? 'good'
      : loss <= T.INACCURACY ? 'inaccuracy'
      : loss <= T.MISTAKE ? 'mistake'
      : 'blunder';

    cur.res = { label, loss, best: before.lines[0].pv[0], isTop };
  }
  async function runFree(depth) {
    const tok = ++S.liveTok; S.live = depth > FREE_DEPTH;
    const st = S.free.stack, cur = st[st.length - 1];
    if (cur.over) { updateFree(); return; }
    let eng;
    try { eng = await getEngine(); } catch (e) { S.live = false; $('#lines').innerHTML = '<div class="msg">Stockfish could not start here. Use a recent Chrome, Edge, Safari or Firefox.</div>'; return; }
    if (tok !== S.liveTok) return;
    eng.stop(); setStatus('busy');
    let queued = false;
    await eng.search(cur.fen, { depth, multipv: 3, onInfo: (ls) => {
      if (tok !== S.liveTok) return;
      cur.lines = ls.map((l) => Object.assign({}, l));
      if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (tok === S.liveTok) { grade(); updateFree(); } }); }
    } });
        if (tok === S.liveTok) {
      setStatus('ready'); S.live = false; grade(); updateFree();
      if (cur.lines && cur.lines.length && window.EvalCache && typeof window.EvalCache.put === 'function') {
        const top = cur.lines[0] || {};
        window.EvalCache.put(cur.fen, {
          lines: cur.lines,
          depth: top.depth || depth,
          nodes: top.nodes || 0
        }).catch(() => {});
      }
    }

  }
  function freeUndo() {
    if (!S.free) return;
    stopLive();
    const st = S.free.stack, last = st.pop();
    if (st.length <= 1) { S.free = null; $('#freeBar').hidden = true; S.sel = null; renderPieces(S.game.pos[S.ply].fen, { from: last.move.to, to: last.move.from, flags: '', piece: last.move.piece }); S.liveLines = null; updateAll(); setStatus('ready'); return; }
    renderPieces(st[st.length - 1].fen, { from: last.move.to, to: last.move.from, flags: '', piece: last.move.piece });
    setStatus('ready'); updateFree();
  }
  function updateFree() {
    const st = S.free.stack, cur = st[st.length - 1];
    $('#freeBar').hidden = false;
    // overlays
    const hl = $('#hlLayer'), ar = $('#arrows'), bd = $('#badgeLayer');
    hl.innerHTML = ''; ar.innerHTML = ''; bd.innerHTML = '';
    const mv = cur.move, res = cur.res, L = res && LABEL[res.label];
    if (mv) {
      const col = L ? L.color : '';
      hl.appendChild(moveHlBox(mv.from, res ? res.label : '')); hl.appendChild(moveHlBox(mv.to, res ? res.label : ''));
      let svg = arrow(mv.from, mv.to, col || '#F2B84B', 0.58);
      const bad = res && !res.isTop && (S.showBest || BAD.has(res.label));
      if (bad) svg += arrow(res.best.slice(0, 2), res.best.slice(2, 4), '#81B64C', 0.92);
      if (multiPv && !cur.over && cur.lines && cur.lines.length) svg += multiPvArrowsSvg(cur.lines, bad ? res.best : null);
      ar.innerHTML = svg;
      if (res) placeBadge(bd, mv.to, res.label);
    }
    selOverlays(hl, cur.fen);
    // eval bar
    const w = winOfLines(cur);
    if (w != null) {
      const e = R.posEvalWhite(cur), fill = $('#evalFill');
      fill.style.height = w + '%';
      $('#evalTop').textContent = ''; $('#evalBot').textContent = '';
      const whiteBig = w >= 50, atTop = whiteBig === S.flip, lbl = atTop ? $('#evalTop') : $('#evalBot');
      lbl.textContent = shortEval(e); lbl.style.color = whiteBig ? '#21201D' : '#F1F0EC';
    }
    const bottom = S.flip ? 'b' : 'w';
    strip($('#pBottom'), bottom, cur.fen); strip($('#pTop'), bottom === 'w' ? 'b' : 'w', cur.fen);
    // strip highlights use the game position; fix the turn marker for free play
    [['#pBottom', bottom], ['#pTop', bottom === 'w' ? 'b' : 'w']].forEach(([s, c]) => $(s).classList.toggle('on', cur.turn === c && !cur.over));
    document.querySelectorAll('.mv.on').forEach((b) => b.classList.remove('on'));
    $('#bPrev').disabled = false; $('#bFirst').disabled = false;
    $('#bNext').disabled = $('#bNext2').disabled = $('#bLast').disabled = true;
    $('#aRetry').disabled = true;
    $('#aBest').setAttribute('aria-pressed', String(S.showBest));
    // coach
    const b = $('#bubble');
    if (res) {
      $('#coachFace').innerHTML = face(coachState(res.label));
      b.style.setProperty('--mood-c', L.color);
      let sub = res.isTop || res.loss <= 0.3 ? 'The strongest move here.' : (BAD.has(res.label) || res.label === 'good') ? 'Best was <b>' + fig(uciToSan(st[st.length - 2].fen, res.best)) + '</b>. About ' + Math.max(1, Math.round(res.loss)) + '% of win chance lost.' : 'Very close to the best move, <b>' + fig(uciToSan(st[st.length - 2].fen, res.best)) + '</b>.';
      if (cur.over === 'mate') sub = 'Checkmate. ' + sub;
      b.innerHTML = '<div class="head">' + badge(res.label) + '<span class="t">' + fig(mv.san) + ' ' + L.say + '</span><span class="ev">' + (w != null ? R.evalText(R.posEvalWhite(cur)) : '') + '</span></div><div class="sub">' + sub + '</div>';
    } else {
      $('#coachFace').innerHTML = face('inaccuracy');
      b.style.setProperty('--mood-c', '#81B64C');
      b.innerHTML = '<div class="head"><span class="t">' + (mv ? fig(mv.san) + ' · Thinking…' : 'Your move') + '</span></div><div class="sub">Keep playing moves for either side, or tap Back to game.</div>';
    }
    b.scrollTop = 0;
    // lines
    const el = $('#lines'); $('#btnDeeper').textContent = S.live ? 'Stop' : 'Go deeper';
    if (cur.over) { el.innerHTML = '<div class="muted small">' + (cur.over === 'mate' ? 'Checkmate.' : 'Game over.') + '</div>'; $('#linesTitle').textContent = 'Engine lines'; return; }
    if (!cur.lines || !cur.lines.length) { el.innerHTML = '<div class="muted small">Waiting for the engine…</div>'; return; }
    $('#linesTitle').textContent = 'Engine lines · d' + (cur.lines[0].depth || FREE_DEPTH);
    el.innerHTML = cur.lines.slice(0, 3).map((l, idx) => {
      const s = cur.turn === 'w' ? 1 : -1, e = l.mate != null ? { mate: l.mate * s } : { cp: l.cp * s };
      const neg = (e.mate != null ? e.mate < 0 : e.cp < 0);
      return '<div class="line"><span class="e' + (neg ? ' neg' : '') + '">' + R.evalText(e) + '</span><span class="san">' + pvToSan(cur.fen, l.pv, 8, idx) + '</span></div>';
    }).join('');
  }
  function squareFromEvent(e) {
    const r = $('#board').getBoundingClientRect();
    let c = Math.floor(((e.clientX - r.left) / r.width) * 8), rr = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (c < 0 || c > 7 || rr < 0 || rr > 7) return null;
    if (S.flip) { c = 7 - c; rr = 7 - rr; }
    return FILES[c] + (8 - rr);
  }

  /* ---------- loading and analysis ---------- */
  function openingFor(game, results) {
    let name = '';
    for (let i = 0; i < results.length; i++) {
      if (results[i].label !== 'book') break;
      const nm = bookNames[R.hash(R.epdKey(game.pos[i + 1].fen))];
      if (nm) name = nm;
    }
    return name;
  }
  function adopt(game, depth, note) {
    S.game = game; S.depth = depth; S.note = note || '';
    S.results = R.classify(Chess, game, book);
    S.summary = R.summarize(game, S.results);
    S.opening = openingFor(game, S.results);
    S.clocks = window.ClockAnalysis && typeof window.ClockAnalysis.analyze === 'function'
      ? window.ClockAnalysis.analyze(S.pgn, game, S.results)
      : { hasClocks: false, plies: [], summary: null };
    S.sumGraphMode = 'adv';
    S.sumSel = null;
        S.sumShowAll = false;

    S.ply = 0; S.showBest = false; S.retry = null; S.liveLines = null;
    S.mistakeSide = null;
    if (!S.note && window.MistakeDeck && typeof window.MistakeDeck.extractFromGame === 'function') {
      const fApi = getFeedApi();
      try {
        const ex = MistakeDeck.extractFromGame(game, S.results, {
          side: 'auto',
          savedHandles: fApi ? fApi.getHandles() : {},
          opening: S.opening,
          Chess,
          Explain
        });
        if (ex && ex.sideUsed) S.mistakeSide = ex.sideUsed;
      } catch (e) {}
    }
    if (window.PlayBot && typeof window.PlayBot.seedAdaptiveElo === 'function') {
      const h = game.headers || {};
      const myElo = S.mistakeSide === 'w' ? h.WhiteElo : (S.mistakeSide === 'b' ? h.BlackElo : (h.WhiteElo || h.BlackElo));
      if (myElo) window.PlayBot.seedAdaptiveElo(myElo);
      syncAdaptivePresetLabel();
    }
    pieceEls.forEach((el) => el.remove()); pieceEls.clear();
    const KEYL = ['brilliant', 'great', 'tricky', 'mistake', 'blunder', 'miss'];
    S.keyPlies = []; S.keyScore = {};
    S.results.forEach((r, i) => { const sw = Math.abs(S.summary.wins[i + 1] - S.summary.wins[i]); if (KEYL.includes(r.label) || sw >= 15) { S.keyPlies.push(i + 1); S.keyScore[i + 1] = sw + (r.label === 'brilliant' ? 30 : 0); } });
    S.keyOnly = false;
    buildMoves(); drawGraph($('#miniGraph'), 600, 66, 'mg');
    renderSummary(); showView('summary');
  }
  function msg(text, kind) {
    const el = $('#loadMsg'); el.hidden = !text; el.textContent = text || ''; el.className = 'msg' + (kind ? ' ' + kind : '');
  }
  function splitPgn(text) {
    return text.replace(/\r/g, '').split(/\n(?=\[Event )/).map((s) => s.trim()).filter((s) => /\d\./.test(s));
  }
  function headerOf(pgn, tag) { const m = new RegExp('\\[' + tag + ' "([^"]*)"\\]').exec(pgn); return m ? m[1] : ''; }
  async function analyze(pgn) {
    disposePlayBot(true);
    if (S.view !== 'load') showView('load');
    msg('');
    const game = R.buildGame(Chess, pgn);
    if (!game) { msg('That does not look like a valid PGN. Check that it includes the moves.'); return; }
    if (game.moves.length < 4) { msg('This game is too short to review. It needs at least 4 moves.'); return; }
    const depth = +document.querySelector('input[name=depth]:checked').value;
    $('#btnAnalyze').disabled = true; $('#progressWrap').hidden = false; $('#progressBar').style.width = '0';
    $('#progressText').textContent = 'Starting Stockfish…';
    S.cancel = false; stopLive();
    try {
            const cfg = engineConfig();
      const eng = await getEngine();
      if (eng.setThreads) eng.setThreads(cfg.threadsPerWorker);
      eng.newGame(); setStatus('busy');
      const total = game.pos.length;
      /* the main engine plus helpers, sized to avoid thread thrashing */
      const engines = [eng], helpers = []; S.helpers = helpers;
      try {
        const targetPool = eng.threaded ? cfg.poolSize : Math.min(3, cfg.cpuBudget);
        const want = targetPool - 1;
        for (let k = 0; k < want; k++) {
          if (S.cancel) throw new Error('cancelled');
          try {
            const h = await makeEngine({
              threads: cfg.threadsPerWorker,
              hash: 32,
              forceSingle: !eng.threaded
            });
            helpers.push(h); engines.push(h);
          } catch (e) { break; }
        }

        if (S.cancel) throw new Error('cancelled');
        if (window.TempoAnalyzer && typeof window.TempoAnalyzer.analyzeGame === 'function') {
          const pct = (p) => {
            const frac = Math.max(0, Math.min(1, (p.done || 0) / Math.max(1, p.total || 1)));
            if (p.phase === 'verify') return 72 + frac * 22;
            if (p.phase === 'tablebase') return 94 + frac * 6;
            return frac * 72;
          };
          await window.TempoAnalyzer.analyzeGame(game, {
            depth,
            engines,
            book,
            R,
            Chess,
            isCancelled: () => S.cancel,
            tablebase: true,
            onProgress: (p) => {
              $('#progressBar').style.width = pct(p).toFixed(1) + '%';
              if (p && p.message) $('#progressText').textContent = p.message;
            }
          });
        } else {
          let next = 0, done = 0, failure = null;
          const t0 = Date.now();
          const work = async (en) => {
            while (!failure) {
              if (S.cancel) throw new Error('cancelled');
              const i = next++; if (i >= total) return;
              const p = game.pos[i];
              if (p.over) { p.lines = []; } else {
                p.lines = await en.search(p.fen, { depth, multipv: 2 });
                if (!p.lines.length) { failure = new Error('The engine returned no result.'); return; }
              }
              done++;
              $('#progressBar').style.width = (done / total * 100) + '%';
              const left = done > 3 ? Math.max(1, Math.round((Date.now() - t0) / done * (total - done) / 1000)) : 0;
              $('#progressText').textContent = 'Analyzing position ' + done + ' of ' + total + (left ? ' · about ' + (left >= 60 ? Math.ceil(left / 60) + ' min' : left + ' s') + ' left' : '');
            }
          };
          await Promise.all(engines.map((en) => work(en)));
          if (failure) throw failure;
        }
      } finally {
        helpers.forEach((h) => {
          try {
            if (typeof h.terminate === 'function') h.terminate();
            else if (h.worker) h.worker.terminate();
          } catch (e) {}
        });
        S.helpers = [];
                if (eng.setThreads) eng.setThreads(cfg.liveThreads);

      }
      setStatus('ready'); S.pgn = pgn;
      adopt(game, depth, '');
    } catch (e) {
      setStatus(S.engine ? 'ready' : 'error');
      if (e.message !== 'cancelled') msg(e.message && /engine|start/i.test(e.message) ? 'Stockfish could not start in this browser. Try a recent Chrome, Edge, Safari or Firefox.' : 'Analysis failed: ' + e.message);
      else msg('Analysis cancelled.', 'info');
    } finally {
      $('#btnAnalyze').disabled = false; $('#progressWrap').hidden = true;
    }
  }
  function startFromText() {
    const text = $('#pgnInput').value.trim();
    if (!text) { msg('Paste a PGN first, or use the sample game.'); return; }
    const games = splitPgn(text);
    $('#multiCard').hidden = true;
    if (games.length > 1) {
      $('#multiCard').hidden = false;
      $('#multiList').innerHTML = games.map((g, i) => '<button data-i="' + i + '"><span>' + esc(headerOf(g, 'White') || 'White') + ' vs ' + esc(headerOf(g, 'Black') || 'Black') + '</span><span class="muted small">' + esc(headerOf(g, 'Result')) + ' · ' + esc(headerOf(g, 'Date')) + '</span></button>').join('');
      $('#multiList').onclick = (e) => { const b = e.target.closest('button'); if (b) { $('#multiCard').hidden = true; analyze(games[+b.dataset.i]); } };
      msg('Found ' + games.length + ' games. Pick one below.', 'info');
      return;
    }
    analyze(games[0] || text);
  }

  /* ---------- Saved Chess.com + Lichess Recent Games feed (Module 2) ---------- */
  function getFeedApi() { return window.GameFeed || null; }
  function feedLabel(p) { return p === 'lichess' ? 'Lichess' : 'Chess.com'; }
  function renderSavedHandles() {
    const bar = $('#savedHandlesBar'), api = getFeedApi();
    if (!bar || !api) { if (bar) bar.hidden = true; return; }
    const h = api.getHandles();
    const chips = [];
    for (const p of ['chesscom', 'lichess']) {
      if (!h[p]) continue;
      const act = S.feedPlatform === p;
      chips.push('<span class="handle-chip' + (act ? ' active' : '') + '">' +
        '<button type="button" class="hc-go" data-p="' + p + '">' + feedLabel(p) + ': <b>' + esc(h[p]) + '</b></button>' +
        '<button type="button" class="hc-x" data-clear="' + p + '" aria-label="Remove saved ' + feedLabel(p) + ' username">×</button>' +
      '</span>');
    }
    bar.innerHTML = chips.join('');
    bar.hidden = !chips.length;
  }
  function setFeedPlatform(platform, opts) {
    const p = platform === 'lichess' ? 'lichess' : 'chesscom';
    S.feedPlatform = p;
    const api = getFeedApi();
    if (api && api.setActivePlatform) api.setActivePlatform(p);
    const cBtn = $('#platChessCom'), lBtn = $('#platLichess');
    if (cBtn) { cBtn.classList.toggle('on', p === 'chesscom'); cBtn.setAttribute('aria-pressed', String(p === 'chesscom')); }
    if (lBtn) { lBtn.classList.toggle('on', p === 'lichess'); lBtn.setAttribute('aria-pressed', String(p === 'lichess')); }
    const inp = $('#cuser');
    if (inp) {
      inp.placeholder = feedLabel(p) + ' username';
      if (!opts || !opts.keepInput) {
        inp.value = api ? (api.getHandles()[p] || '') : '';
      }
    }
    renderSavedHandles();
    if (opts && opts.skipLoad) return;
    if (S.feedCache[p]) { renderFeedGames(S.feedCache[p]); return; }
    const saved = api ? api.getHandles()[p] : '';
    if (saved) loadRecentGames(p, saved, false);
    else $('#gameList').innerHTML = '<div class="muted small">Enter your ' + feedLabel(p) + ' username above to save and load your last 10 games.</div>';
  }
  function renderFeedGames(games) {
    const el = $('#gameList'); if (!el) return;
    S.feedGames = games || [];
    if (!S.feedGames.length) {
      el.innerHTML = '<div class="muted small">No recent finished games with PGN found.</div>';
      return;
    }
    el.innerHTML = S.feedGames.map((g, i) => {
      const rCls = g.result === 'win' ? 'w' : (g.result === 'loss' ? 'l' : 'd');
      const rTxt = g.result === 'win' ? 'W' : (g.result === 'loss' ? 'L' : 'D');
      const rat = g.opponentRating ? esc(g.opponentRating) : '';
      const spd = g.speedLabel || g.timeControl || '';
      return '<div class="gcard" data-i="' + i + '" role="button" tabindex="0">' +
        '<span class="gres ' + rCls + '" title="' + esc(g.result) + '">' + rTxt + '</span>' +
        '<div class="gmain">' +
          '<div class="gtop">' +
            '<span class="gopp">' + esc(g.opponent || 'Opponent') + '</span>' +
            (rat ? '<span class="grat">' + rat + '</span>' : '') +
            (spd ? '<span class="gspeed">' + esc(spd) + '</span>' : '') +
            (g.relativeTime ? '<span class="gdate">' + esc(g.relativeTime) + '</span>' : '') +
          '</div>' +
          (g.opening ? '<div class="gopen" title="' + esc(g.opening) + '">' + esc(g.opening) + '</div>' : '') +
        '</div>' +
        '<button class="btn sm g-an" type="button" data-i="' + i + '">Analyze</button>' +
      '</div>';
    }).join('');
  }
  async function loadRecentGames(platform, username, saveHandle, silent) {
    const api = getFeedApi();
    const listEl = $('#gameList');
    if (!api) {
      if (!silent && listEl) listEl.innerHTML = '<div class="msg">Recent games module is unavailable. Paste a PGN instead.</div>';
      return;
    }
    const p = platform === 'lichess' ? 'lichess' : 'chesscom';
    const u = (username || '').trim();
    if (!u) {
      if (!silent && listEl) listEl.innerHTML = '<div class="muted small">Enter your ' + feedLabel(p) + ' username first.</div>';
      return;
    }
    if (saveHandle) {
      api.saveHandle(p, u);
      api.setActivePlatform(p);
      renderSavedHandles();
    }
    if (S.feedAbort) { try { S.feedAbort.abort(); } catch (e) {} }
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    S.feedAbort = ac;
    if (!silent && listEl) listEl.innerHTML = '<div class="muted small">Loading recent ' + feedLabel(p) + ' games…</div>';
    try {
      const games = await api.fetchGames(p, u, { max: 10, signal: ac ? ac.signal : undefined });
      if (S.feedAbort !== ac) return;
      S.feedCache[p] = games;
      if (!silent || S.feedPlatform === p) renderFeedGames(games);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      if (S.feedAbort !== ac) return;
      if (!silent && listEl) listEl.innerHTML = '<div class="msg">' + esc((e && e.message) || 'Could not load recent games.') + '</div>';
    }
  }
  function findGames() {
    const u = $('#cuser').value.trim();
    if (!u) return;
    loadRecentGames(S.feedPlatform, u, true, false);
  }

  /* ---------- Phase 2 Module 1: My Mistakes Deck & Interactive Puzzles ---------- */
  function clearPuzzleTimer() {
    if (S.puzzle && S.puzzle.timer) { clearTimeout(S.puzzle.timer); S.puzzle.timer = null; }
  }
  function formatDueShort(item) {
    const now = Date.now();
    if (!item.nextDueAt || item.nextDueAt <= now) return 'Due';
    const d = Math.ceil((item.nextDueAt - now) / 86400000);
    return d <= 1 ? '1d' : d + 'd';
  }
  function openMistakesView() {
    clearPuzzleTimer();
    S.puzzle = null;
    $('#misListWrap').hidden = false;
    $('#misPzWrap').hidden = true;
    $('#evalbar').classList.add('masked');
    renderMistakesList();
  }
  function renderMistakesList() {
    const deck = window.MistakeDeck;
    const faceEl = $('#misFace'), bubEl = $('#misBubble');
    if (!deck) {
      if (faceEl) faceEl.innerHTML = face('inaccuracy');
      if (bubEl) { bubEl.style.setProperty('--mood-c', '#F2B84B'); bubEl.innerHTML = '<div class="head"><span class="t">Mistake deck unavailable</span></div><div class="sub">Reload the page to restore your saved puzzles.</div>'; }
      return;
    }
    const stats = deck.getStats();
    $('#msDue').textContent = String(stats.dueToday);
    $('#msMastered').textContent = String(stats.mastered);
    $('#msAcc').textContent = stats.accuracyPct == null ? '—' : stats.accuracyPct + '%';
    $('#msStreak').textContent = 'Accuracy · ' + stats.streak + ' streak';

    // Populate themes select while preserving current selection
    const thSel = $('#mTheme');
    const themes = deck.getThemes ? deck.getThemes() : [];
    const prevTheme = S.mFilter.theme || 'all';
    thSel.innerHTML = '<option value="all">All themes</option>' + themes.map((t) => '<option value="' + esc(t) + '">' + esc(t) + '</option>').join('');
    thSel.value = themes.includes(prevTheme) ? prevTheme : 'all';
    S.mFilter.theme = thSel.value;
    $('#mDueOnly').setAttribute('aria-pressed', String(S.mFilter.dueOnly));
    $('#mSort').value = S.mFilter.sort;

    const items = deck.filter({ theme: S.mFilter.theme, dueOnly: S.mFilter.dueOnly, sort: S.mFilter.sort });
    const allCount = deck.getAll().length;
    const listEl = $('#mList');
    if (!allCount) {
      listEl.innerHTML = '<div class="m-empty">Analyze a game or bookmark moves in Review to build your deck.</div>';
    } else if (!items.length) {
      listEl.innerHTML = '<div class="m-empty">No puzzles match these filters. Try turning off "Due only" or picking All themes.</div>';
    } else {
      listEl.innerHTML = items.map((it) => {
        const opp = (it.gameMeta && it.gameMeta.opponent) || 'Practice';
        const op = (it.gameMeta && it.gameMeta.opening) || '';
        const dueTxt = formatDueShort(it);
        const isDue = dueTxt === 'Due';
        const boxes = [1, 2, 3, 4].map((n) => '<i class="' + (n <= it.box ? 'on' : '') + '"></i>').join('');
        return '<div class="mitem" data-id="' + esc(it.id) + '" role="listitem">' +
          '<span class="mi-side ' + it.sideToMove + '" title="' + (it.sideToMove === 'w' ? 'White to move' : 'Black to move') + '"></span>' +
          '<div class="mi-main">' +
            '<div class="mi-top"><span class="mi-tag">' + esc(it.themeTag || 'Tactic') + '</span><span class="mi-opp">vs ' + esc(opp) + '</span></div>' +
            '<div class="mi-sub"><span class="mi-boxes" title="Mastery ' + it.box + '/4' + (it.fsrs && it.fsrs.stability ? ' · ' + Math.round(it.fsrs.stability) + 'd stability' : '') + '">' + boxes + '</span>' + (op ? '<span>' + esc(op) + '</span>' : '') + '</div>' +
          '</div>' +
          '<span class="mi-due' + (isDue ? '' : ' later') + '">' + dueTxt + '</span>' +
          '<button class="mi-del" type="button" data-del="' + esc(it.id) + '" aria-label="Delete puzzle">×</button>' +
        '</div>';
      }).join('');
    }

    const startDueBtn = $('#btnStartDue');
    if (stats.dueToday > 0) {
      startDueBtn.textContent = 'Start due session (' + stats.dueToday + ')';
      startDueBtn.disabled = false;
    } else if (allCount > 0) {
      startDueBtn.textContent = 'Practice all (' + allCount + ')';
      startDueBtn.disabled = false;
    } else {
      startDueBtn.textContent = 'Start due session';
      startDueBtn.disabled = true;
    }

    if (faceEl) faceEl.innerHTML = face(stats.dueToday > 0 ? 'normal' : 'brilliant');
    if (bubEl) {
      bubEl.style.setProperty('--mood-c', '#81B64C');
      const head = !allCount ? 'Build your puzzle deck' : (stats.dueToday > 0 ? stats.dueToday + ' mistake' + (stats.dueToday === 1 ? '' : 's') + ' ready to drill' : 'All caught up!');
      const sub = !allCount
        ? 'Your blunders and missed chances from analyzed games land here automatically.'
        : 'Pick any puzzle below or start a session. FSRS schedules each tactic from your speed and accuracy.'
;
      bubEl.innerHTML = '<div class="head"><span class="t">' + head + '</span></div><div class="sub">' + sub + '</div>';
    }

    // Preview top item or start position on shared board
    const previewItem = items[0] || deck.getAll()[0];
    if (previewItem) {
      S.flip = previewItem.sideToMove === 'b';
      buildSquares();
      renderPieces(previewItem.fen, null);
      const t = previewItem.sideToMove;
      const opp = (previewItem.gameMeta && previewItem.gameMeta.opponent) || 'Opponent';
      const bottom = S.flip ? 'b' : 'w';
      strip($('#pBottom'), bottom, previewItem.fen, { fen: previewItem.fen, turn: t, over: false }, bottom === t ? 'You' : opp);
      strip($('#pTop'), bottom === 'w' ? 'b' : 'w', previewItem.fen, { fen: previewItem.fen, turn: t, over: false }, bottom === t ? opp : 'You');
    } else {
      S.flip = false;
      const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      buildSquares();
      renderPieces(startFen, null);
      strip($('#pBottom'), 'w', startFen, { fen: startFen, turn: 'w', over: false }, 'White');
      strip($('#pTop'), 'b', startFen, { fen: startFen, turn: 'w', over: false }, 'Black');
    }
    $('#hlLayer').innerHTML = ''; $('#arrows').innerHTML = ''; $('#badgeLayer').innerHTML = '';
    updateMistakeBadge();
  }
  function startMistakeSession(queue, startIdx) {
    if (!queue || !queue.length) return;
    $('#misListWrap').hidden = true;
    $('#misPzWrap').hidden = false;
    $('#evalbar').classList.add('masked');
    loadPuzzleAt(queue, startIdx || 0);
  }

    function loadPuzzleAt(queue, idx) {
    clearPuzzleTimer();
    const item = queue[idx];
    if (!item) { openMistakesView(); return; }
    const pv = (item.bestLineUci || []).slice();
    // Ensure odd number of plies (1, 3, or 5) ending on a mover move
    let exp = Math.min(5, pv.length);
    if (exp > 1 && exp % 2 === 0) exp -= 1;
    S.puzzle = {
      queue,
      qIdx: idx,
      item,
      fen: item.fen,
      startFen: item.fen,
      pv,
      step: 0,
      expectedPlyCount: Math.max(1, exp),
      sel: null,
      solved: false,
      failedOnce: false,
      hintLevel: 0,
      usedHint: false,
      wrongTries: 0,
      startedAt: Date.now(),
      busy: false,
      lastMove: null,
      timer: null
    };
    S.flip = item.sideToMove === 'b';
    buildSquares();
    renderPieces(item.fen, null);
    const opp = (item.gameMeta && item.gameMeta.opponent) || 'Opponent';
    const bottom = S.flip ? 'b' : 'w';
    const pObj = { fen: item.fen, turn: item.sideToMove, over: false };
    strip($('#pBottom'), bottom, item.fen, pObj, bottom === item.sideToMove ? 'You' : opp);
    strip($('#pTop'), bottom === 'w' ? 'b' : 'w', item.fen, pObj, bottom === item.sideToMove ? opp : 'You');

    $('#pzTheme').textContent = item.themeTag || 'Tactic';
    $('#pzProg').textContent = (idx + 1) + ' / ' + queue.length;
    $('#pzBox').textContent = 'Box ' + item.box;
    const op = item.gameMeta && item.gameMeta.opening ? ' · ' + item.gameMeta.opening : '';
    const dt = item.gameMeta && item.gameMeta.date ? ' · ' + item.gameMeta.date : '';
    $('#pzGame').textContent = 'vs ' + opp + op + dt;
    $('#pzHintBox').hidden = true;
    $('#pzHintBox').textContent = '';
    $('#pzHint').disabled = !pv.length;
    $('#pzHint').textContent = 'Hint';
    $('#pzNext').textContent = idx + 1 < queue.length ? 'Next puzzle' : 'Finish';

    const playedSan = item.playedMoveUci ? uciToSan(item.fen, item.playedMoveUci) : '';
    const prompt = playedSan
      ? 'You played <b>' + esc(playedSan) + '</b> here against <b>' + esc(opp) + '</b>. Can you find the best move?'
      : 'Find the best move for <b>' + (item.sideToMove === 'w' ? 'White' : 'Black') + '</b>.';
    $('#misFace').innerHTML = face('normal');
    $('#misBubble').style.setProperty('--mood-c', '#81B64C');
    $('#misBubble').innerHTML = '<div class="head"><span class="t">Your turn</span></div><div class="sub">' + prompt + '</div>';
    drawMistakeOverlays();
  }
  function drawMistakeOverlays() {
    const hl = $('#hlLayer'), ar = $('#arrows'), bd = $('#badgeLayer');
    hl.innerHTML = ''; ar.innerHTML = ''; bd.innerHTML = '';
    const pz = S.puzzle;
    if (!pz) return;
    if (pz.lastMove) {
      hl.appendChild(hlBox(pz.lastMove.from, 'hl'));
      hl.appendChild(hlBox(pz.lastMove.to, 'hl'));
    }
    if (pz.hintLevel >= 1 && pz.step < pz.pv.length && !pz.solved) {
      const u = pz.pv[pz.step];
      if (u && u.length >= 4) {
        hl.appendChild(hlBox(u.slice(0, 2), 'hl sel'));
        if (pz.hintLevel >= 2) {
          hl.appendChild(hlBox(u.slice(2, 4), 'hl'));
          ar.innerHTML = arrow(u.slice(0, 2), u.slice(2, 4), '#81B64C', 0.9);
        }
      }
    }
    if (pz.sel) {
      hl.appendChild(hlBox(pz.sel, 'hl sel'));
      new Chess(pz.fen).moves({ square: pz.sel, verbose: true }).forEach((m) => hl.appendChild(hlBox(m.to, 'dotm')));
    }
  }
  function mistakeTap(sq, isUp) {
    const pz = S.puzzle;
    if (!pz || pz.solved || pz.busy) return;
    const g = new Chess(pz.fen);
    if (pz.sel && pz.sel !== sq) {
      const mv = g.moves({ square: pz.sel, verbose: true }).find((m) => m.to === sq);
      if (mv) { submitPuzzleMove(mv); return; }
    }
    if (isUp) return;
    const pc = g.get(sq);
    pz.sel = pc && pc.color === pz.item.sideToMove && g.turn() === pz.item.sideToMove ? sq : null;
    drawMistakeOverlays();
  }
  function submitPuzzleMove(mv) {
    const pz = S.puzzle;
    if (!pz || pz.solved || pz.busy) return;
    pz.sel = null;
    const g = new Chess(pz.fen);
    const done = g.move({ from: mv.from, to: mv.to, promotion: mv.promotion || 'q' });
    if (!done) return;
    const nextFen = g.fen();
    const uci = done.from + done.to + (done.promotion || '');
    const expected = pz.pv[pz.step] || '';
    const isMatch = (expected && uci === expected) || (expected && uci.slice(0, 4) === expected.slice(0, 4) && !done.promotion) || g.in_checkmate();

    renderPieces(nextFen, { from: done.from, to: done.to, flags: done.flags, piece: done.piece });
    playSound(soundKindFor(done, nextFen));

    if (!isMatch) {
      pz.busy = true;
      pz.wrongTries += 1;
      pz.lastMove = { from: done.from, to: done.to };
      drawMistakeOverlays();
      if (!pz.failedOnce && window.MistakeDeck) {
        pz.failedOnce = true;
        const out = MistakeDeck.recordAttempt(pz.item.id, false, Date.now(), {
          usedHint: pz.usedHint,
          elapsedMs: Date.now() - pz.startedAt,
          tries: 1 + pz.wrongTries
        });
        if (out && out.item) { pz.item = out.item; $('#pzBox').textContent = 'Box ' + out.item.box; }
        updateMistakeBadge();
      }
      $('#misFace').innerHTML = face(pz.hintLevel > 0 ? 'blunder' : 'inaccuracy');
      $('#misBubble').style.setProperty('--mood-c', '#e5484d');
      $('#misBubble').innerHTML = '<div class="head"><span class="t">' + fig(done.san) + ' isn’t best</span></div><div class="sub">Try again or tap <b>Hint</b> for a nudge.</div>';
      pz.timer = setTimeout(() => {
        if (S.puzzle !== pz) return;
        renderPieces(pz.fen, { from: done.to, to: done.from, flags: '', piece: done.piece });
        pz.lastMove = null;
        pz.busy = false;
        drawMistakeOverlays();
      }, 650);
      return;
    }

    // Correct move!
    pz.fen = nextFen;
    pz.step++;
    pz.hintLevel = 0;
    $('#pzHintBox').hidden = true;
    $('#pzHint').textContent = 'Hint';
    pz.lastMove = { from: done.from, to: done.to };
    drawMistakeOverlays();

    if (pz.step >= pz.expectedPlyCount || g.game_over()) {
      finishPuzzleSolved();
      return;
    }

    // Auto-play opponent reply from bestLineUci
    pz.busy = true;
    $('#misFace').innerHTML = face('normal');
    $('#misBubble').style.setProperty('--mood-c', '#81B64C');
    $('#misBubble').innerHTML = '<div class="head"><span class="t">Nice! Keep going…</span></div><div class="sub">' + fig(done.san) + ' keeps the attack rolling.</div>';
    const oppUci = pz.pv[pz.step];
    pz.timer = setTimeout(() => {
      if (S.puzzle !== pz) return;
      const g2 = new Chess(pz.fen);
      const reply = oppUci && oppUci.length >= 4 ? g2.move({ from: oppUci.slice(0, 2), to: oppUci.slice(2, 4), promotion: oppUci[4] }) : null;
      if (!reply) { finishPuzzleSolved(); return; }
      pz.fen = g2.fen();
      pz.step++;
      pz.lastMove = { from: reply.from, to: reply.to };
      renderPieces(pz.fen, { from: reply.from, to: reply.to, flags: reply.flags, piece: reply.piece });
      playSound(soundKindFor(reply, pz.fen));
      pz.busy = false;
      drawMistakeOverlays();
      $('#misBubble').innerHTML = '<div class="head"><span class="t">Opponent played ' + fig(reply.san) + '</span></div><div class="sub">Find the follow-up move.</div>';
    }, 450);
  }
  function finishPuzzleSolved() {
    const pz = S.puzzle;
    if (!pz) return;
    pz.solved = true;
    pz.busy = false;
    let note = 'Good recovery! Queued again soon to reinforce the pattern.';
    if (!pz.failedOnce && window.MistakeDeck) {
      const out = MistakeDeck.recordAttempt(pz.item.id, true, Date.now(), {
        usedHint: pz.usedHint,
        elapsedMs: Date.now() - (pz.startedAt || Date.now()),
        tries: 1 + (pz.wrongTries || 0)
      });
      if (out && out.item) {
        pz.item = out.item;
        $('#pzBox').textContent = 'Box ' + out.item.box;
        const gradeTxt = out.grade === 4 ? 'Fast solve (Easy)' : (out.grade === 2 ? 'Solved with hint (Hard)' : 'Clean solve (Good)');
        const nextTxt = out.intervalDays < 1 ? 'later today' : (out.intervalDays === 1 ? 'in 1 day' : 'in ' + Math.round(out.intervalDays) + ' days');
        note = gradeTxt + ' — next review <b>' + nextTxt + '</b> (Box ' + out.item.box + ').';
      }
      updateMistakeBadge();
    }
    $('#pzHint').disabled = true;
    $('#misFace').innerHTML = face('brilliant');
    $('#misBubble').style.setProperty('--mood-c', '#1ec8b0');
    $('#misBubble').innerHTML = '<div class="head"><span class="t">Solved!</span></div><div class="sub">' + note + '</div>';
  }
  function triggerPuzzleHint() {
    const pz = S.puzzle;
    if (!pz || pz.solved || pz.busy || pz.step >= pz.pv.length) return;
    const u = pz.pv[pz.step];
    const san = uciToSan(pz.fen, u);
    pz.usedHint = true;
    pz.hintLevel = Math.min(3, pz.hintLevel + 1);
    const box = $('#pzHintBox');
    box.hidden = false;
    if (pz.hintLevel === 1) {
      box.innerHTML = 'Hint 1/3: Move the piece on <b>' + esc(u.slice(0, 2)) + '</b>.';
      $('#pzHint').textContent = 'Show square';
    } else if (pz.hintLevel === 2) {
      box.innerHTML = 'Hint 2/3: Try moving from <b>' + esc(u.slice(0, 2)) + '</b> to <b>' + esc(u.slice(2, 4)) + '</b>.';
      $('#pzHint').textContent = 'Show solution';
    } else {
      box.innerHTML = 'Solution: <b>' + fig(san) + '</b>.';
      if (!pz.failedOnce && window.MistakeDeck) {
        pz.failedOnce = true;
        const out = MistakeDeck.recordAttempt(pz.item.id, false, Date.now(), {
          usedHint: true,
          elapsedMs: Date.now() - (pz.startedAt || Date.now()),
          tries: 1 + (pz.wrongTries || 0)
        });
        if (out && out.item) { pz.item = out.item; $('#pzBox').textContent = 'Box ' + out.item.box; }
        updateMistakeBadge();
      }
      $('#pzHint').disabled = true;
    }
    drawMistakeOverlays();
  }


  /* ---------- Phase 2 Module 2: "Play From Here" vs Rating-Matched Bot ---------- */
  function setPlayBotControlsVisible(playing) {
    for (const id of ['moves', 'graphCard', 'revControls', 'revActions', 'linesDrawer', 'freeBar', 'previewBar']) {
      const el = $('#' + id);
      if (el) el.hidden = playing ? true : (id === 'freeBar' || id === 'previewBar' ? true : false);
    }
    const bar = $('#playBotBar');
    if (bar) bar.hidden = !playing;
  }

    function syncAdaptivePresetLabel() {
    if (!window.PlayBot || typeof window.PlayBot.getAdaptiveState !== 'function') return;
    const opt = $('#pbPreset option[value="adaptive"]');
    if (!opt) return;
    const st = window.PlayBot.getAdaptiveState();
    opt.textContent = 'Adaptive (~' + st.elo + ')';
  }

  function recordPlayBotAdaptive(overText) {
    const pb = S.playBot;
    if (!pb || pb.adaptiveRecorded || pb.presetId !== 'adaptive') return '';
    if (!window.PlayBot || typeof window.PlayBot.recordAdaptiveResult !== 'function') return '';
    pb.adaptiveRecorded = true;
    const outcome = overText.includes('you won') ? 'win' : (overText.includes('bot won') ? 'loss' : 'draw');
    const upd = window.PlayBot.recordAdaptiveResult(outcome, {
      hintsUsed: pb.hintsUsed || 0,
      takebacks: pb.takebacks || 0,
      peeked: !!pb.peeked
    });
    syncAdaptivePresetLabel();
    if (!upd) return '';
    const sign = upd.delta > 0 ? '+' : '';
    return upd.delta !== 0
      ? ' Adaptive bot tuned to <b>~' + upd.elo + '</b> (' + sign + upd.delta + ').'
      : ' Adaptive bot stays at <b>~' + upd.elo + '</b>.';
  }


  function enterPlayBot() {
    if (!S.game) return;
    if (!window.PlayBot || typeof window.PlayBot.create !== 'function') {
      $('#bubble').innerHTML = '<div class="head"><span class="t">Bot unavailable</span></div><div class="sub">PlayBot module failed to load.</div>';
      return;
    }
    if (S.preview) exitPreview(true);
    if (S.free) { stopLive(); S.free = null; }
    S.retry = null;
    stopLive();
    const pos = S.game.pos[S.ply];
    S.playBot = {
      basePly: S.ply,
      origFlip: S.flip,
      startFen: pos.fen,
      baseMoves: S.game.moves.slice(0, S.ply),
      userSide: pos.turn,
      presetId: ($('#pbPreset') && $('#pbPreset').value) || 'adaptive',
      active: false,
      busy: false,
      bot: null,
      fens: [pos.fen],
      moves: [],
      sel: null,
      peek: false,
      peeked: false,
      hintsUsed: 0,
      takebacks: 0,
      adaptiveRecorded: false,
      hintArrow: null,
      over: null
    };
    setPlayBotControlsVisible(true);
    $('#evalbar').classList.add('masked');
    $('#pbPeek').setAttribute('aria-pressed', 'false');
    syncPlayBotSideBtns();
    $('#pbStart').textContent = 'Start';
    setPlayBotStatus('Setup', '');
    renderPlayBotMoves();
    renderPlayBotBoard();
    $('#coachFace').innerHTML = face('normal');
    $('#bubble').style.setProperty('--mood-c', '#5BA8F7');
    $('#bubble').innerHTML = '<div class="head"><span class="t">Play from here</span></div><div class="sub">Choose your side and bot strength, then press <b>Start</b>.</div>';
  }
  function syncPlayBotSideBtns() {
    const pb = S.playBot;
    if (!pb) return;
    const w = $('#pbWhite'), b = $('#pbBlack');
    if (w) { w.classList.toggle('on', pb.userSide === 'w'); w.setAttribute('aria-pressed', String(pb.userSide === 'w')); }
    if (b) { b.classList.toggle('on', pb.userSide === 'b'); b.setAttribute('aria-pressed', String(pb.userSide === 'b')); }
  }
  function setPlayBotStatus(text, cls) {
    const el = $('#pbStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'pb-status' + (cls ? ' ' + cls : '');
  }
  function renderPlayBotMoves() {
    const pb = S.playBot, el = $('#pbMoves');
    if (!pb || !el) return;
    if (!pb.moves.length) { el.innerHTML = '<span class="muted small">Moves played against the bot appear here.</span>'; return; }
    let no = +(pb.startFen.split(' ')[5]) || 1;
    let t = pb.startFen.split(' ')[1];
    let html = '', pair = '';
    pb.moves.forEach((m, k) => {
      if (t === 'w') { pair = '<i>' + no + '.</i>' + fig(m.san); }
      else {
        if (!pair) pair = '<i>' + no + '…</i>';
        pair += ' ' + fig(m.san);
        html += '<span class="pb-pair">' + pair + '</span>';
        pair = ''; no++;
      }
      t = t === 'w' ? 'b' : 'w';
    });
    if (pair) html += '<span class="pb-pair">' + pair + '</span>';
    el.innerHTML = html;
    el.scrollTop = el.scrollHeight;
  }
  function drawPlayBotOverlays() {
    const pb = S.playBot, hl = $('#hlLayer'), ar = $('#arrows'), bd = $('#badgeLayer');
    hl.innerHTML = ''; ar.innerHTML = ''; bd.innerHTML = '';
    if (!pb) return;
    const last = pb.moves[pb.moves.length - 1];
    if (last) { hl.appendChild(hlBox(last.from, 'hl')); hl.appendChild(hlBox(last.to, 'hl')); }
    if (pb.hintArrow) ar.innerHTML = arrow(pb.hintArrow.slice(0, 2), pb.hintArrow.slice(2, 4), '#81B64C', 0.92);
    if (pb.sel) {
      const fen = pb.fens[pb.fens.length - 1];
      hl.appendChild(hlBox(pzOrPbSel(pb), 'hl sel'));
      new Chess(fen).moves({ square: pb.sel, verbose: true }).forEach((m) => hl.appendChild(hlBox(m.to, 'dotm')));
    }
  }
  function pzOrPbSel(obj) { return obj.sel; }
  function renderPlayBotBoard(hintMove) {
    const pb = S.playBot;
    if (!pb) return;
    const fen = pb.fens[pb.fens.length - 1];
    renderPieces(fen, hintMove || null);
    drawPlayBotOverlays();
    const bottom = S.flip ? 'b' : 'w';
    const turn = fen.split(' ')[1];
    const pObj = { fen, turn, over: !!pb.over };
    const botLabel = ($('#pbPreset') && $('#pbPreset').selectedOptions && $('#pbPreset').selectedOptions[0])
      ? $('#pbPreset').selectedOptions[0].textContent : 'Bot';
    strip($('#pBottom'), bottom, fen, pObj, bottom === pb.userSide ? 'You' : botLabel);
    strip($('#pTop'), bottom === 'w' ? 'b' : 'w', fen, pObj, bottom === pb.userSide ? botLabel : 'You');
    $('#pbUndo').disabled = !pb.active || !pb.moves.length;
    $('#pbHint').disabled = !pb.active || pb.busy || !!pb.over;
    $('#pbPeek').disabled = !pb.active;
    $('#pbAnalyze').disabled = !pb.moves.length;
  }
  function ensurePlayBotInstance() {
    const pb = S.playBot;
    if (!pb) return null;
    if (!pb.bot) pb.bot = PlayBot.create();
    return pb.bot;
  }
  async function startPlayBotGame() {
    const pb = S.playBot;
    if (!pb) return;
    pb.presetId = ($('#pbPreset') && $('#pbPreset').value) || 'adaptive';
    const tok = ++S.pbTok;
    const bot = ensurePlayBotInstance();
    if (!bot) return;
    bot.stop();
    pb.fens = [pb.startFen];
    pb.moves = [];
    pb.sel = null;
    pb.hintArrow = null;
    pb.over = null;
    pb.hintsUsed = 0;
    pb.takebacks = 0;
    pb.peeked = !!pb.peek;
    pb.adaptiveRecorded = false;
    pb.active = true;
    pb.busy = true;
    S.flip = pb.userSide === 'b';
    buildSquares();
    $('#pbStart').textContent = 'Restart';
    renderPlayBotMoves();
    renderPlayBotBoard(null);
    setPlayBotStatus('Starting bot…', 'busy');
    try {
      if (typeof bot.init === 'function') await bot.init();
      await bot.configure(pb.presetId);
      await bot.newGame();
    } catch (e) {
      if (S.playBot !== pb || S.pbTok !== tok) return;
      pb.busy = false;
      setPlayBotStatus('Bot error', 'over');
      $('#bubble').innerHTML = '<div class="head"><span class="t">Could not start bot</span></div><div class="sub">' + esc((e && e.message) || 'Try again.') + '</div>';
      return;
    }
    if (S.playBot !== pb || S.pbTok !== tok) return;
    pb.busy = false;
    const turn = pb.startFen.split(' ')[1];
    if (turn !== pb.userSide) botPlayTurn();
    else { setPlayBotStatus('Your move', ''); $('#coachFace').innerHTML = face('normal'); renderPlayBotBoard(null); }
  }
  function playBotTap(sq, isUp) {
    const pb = S.playBot;
    if (!pb || !pb.active || pb.busy || pb.over) return;
    const fen = pb.fens[pb.fens.length - 1];
    const g = new Chess(fen);
    if (g.turn() !== pb.userSide) return;
    if (pb.sel && pb.sel !== sq) {
      const mv = g.moves({ square: pb.sel, verbose: true }).find((m) => m.to === sq);
      if (mv) { playBotUserMove(mv); return; }
    }
    if (isUp) return;
    const pc = g.get(sq);
    pb.sel = pc && pc.color === pb.userSide && pb.sel !== sq ? sq : null;
    drawPlayBotOverlays();
  }
  function checkPlayBotOver(g) {
    if (g.in_checkmate()) return g.turn() === S.playBot.userSide ? 'Checkmate — bot won' : 'Checkmate — you won!';
    if (g.in_stalemate()) return 'Draw (stalemate)';
    if (g.in_draw()) return 'Draw';
    return null;
  }
  function playBotUserMove(mv) {
    const pb = S.playBot;
    if (!pb) return;
    pb.sel = null;
    pb.hintArrow = null;
    const g = new Chess(pb.fens[pb.fens.length - 1]);
    const done = g.move({ from: mv.from, to: mv.to, promotion: mv.promotion || 'q' });
    if (!done) return;
    const nextFen = g.fen();
    pb.moves.push(done);
    pb.fens.push(nextFen);
    pb.over = checkPlayBotOver(g);
    playSound(soundKindFor(done, nextFen, !!pb.over));
    renderPlayBotMoves();
    renderPlayBotBoard({ from: done.from, to: done.to, flags: done.flags, piece: done.piece });
        if (pb.over) {
      const adNote = recordPlayBotAdaptive(pb.over);
      setPlayBotStatus(pb.over, 'over');
      $('#coachFace').innerHTML = face(pb.over.includes('you won') ? 'brilliant' : 'normal');
      $('#bubble').innerHTML = '<div class="head"><span class="t">' + esc(pb.over) + '</span></div><div class="sub">Hit <b>Analyze line</b> to review the continuation or <b>Restart</b>.' + adNote + '</div>';
      return;
    }

    if (pb.peek) updatePlayBotPeekEval();
    botPlayTurn();
  }
  async function botPlayTurn() {
    const pb = S.playBot;
    if (!pb || !pb.active || pb.over || !pb.bot) return;
    const tok = ++S.pbTok;
    pb.busy = true;
    setPlayBotStatus('Bot thinking…', 'busy');
    $('#coachFace').innerHTML = face('inaccuracy');
    const fen = pb.fens[pb.fens.length - 1];
    let res;
    try { res = await pb.bot.chooseMove(fen); }
    catch (e) { res = { uci: null, aborted: true }; }
    if (S.playBot !== pb || S.pbTok !== tok || res.aborted) { if (S.playBot === pb) pb.busy = false; return; }
    pb.busy = false;
    if (!res.uci || res.uci.length < 4) { setPlayBotStatus('Game over', 'over'); pb.over = 'Game over'; renderPlayBotBoard(null); return; }
    const g = new Chess(fen);
    const done = g.move({ from: res.uci.slice(0, 2), to: res.uci.slice(2, 4), promotion: res.uci[4] });
    if (!done) { setPlayBotStatus('Bot error', 'over'); return; }
    const nextFen = g.fen();
    pb.moves.push(done);
    pb.fens.push(nextFen);
    pb.over = checkPlayBotOver(g);
    playSound(soundKindFor(done, nextFen, !!pb.over));
    renderPlayBotMoves();
    renderPlayBotBoard({ from: done.from, to: done.to, flags: done.flags, piece: done.piece });
    if (pb.over) {
      const adNote = recordPlayBotAdaptive(pb.over);
      setPlayBotStatus(pb.over, 'over');
      $('#coachFace').innerHTML = face(pb.over.includes('bot won') ? 'blunder' : 'normal');
      $('#bubble').innerHTML = '<div class="head"><span class="t">' + esc(pb.over) + '</span></div><div class="sub">Hit <b>Analyze line</b> to review the continuation or <b>Restart</b>.' + adNote + '</div>';
    } else {
      setPlayBotStatus('Your move', '');
      $('#coachFace').innerHTML = face('normal');
      $('#bubble').innerHTML = '<div class="head"><span class="t">Bot played ' + fig(done.san) + '</span></div><div class="sub">Your turn. Use <b>Hint</b> or <b>Peek eval</b> if you want help.</div>';
      if (pb.peek) updatePlayBotPeekEval();
    }
  }
  async function updatePlayBotPeekEval() {
    const pb = S.playBot;
    if (!pb || !pb.bot || !pb.peek) return;
    const fen = pb.fens[pb.fens.length - 1];
    const tok = S.pbTok;
    try {
      const r = await pb.bot.peekEval(fen, { depth: 14, multipv: 2 });
      if (S.playBot !== pb || S.pbTok !== tok || !pb.peek || r.aborted || !r.lines || !r.lines.length) return;
      const l = r.lines[0];
      const s = fen.split(' ')[1] === 'w' ? 1 : -1;
      const ev = l.mate != null ? { mate: l.mate * s } : { cp: l.cp * s };
      const wp = l.mate != null ? (ev.mate > 0 ? 100 : 0) : R.winPct(ev.cp);
      $('#evalFill').style.height = wp + '%';
      $('#evalTop').textContent = ''; $('#evalBot').textContent = '';
      const whiteBig = wp >= 50, atTop = whiteBig === S.flip, elbl = atTop ? $('#evalTop') : $('#evalBot');
      elbl.textContent = shortEval(ev); elbl.style.color = whiteBig ? '#21201D' : '#F1F0EC';
    } catch (e) {}
  }
    async function playBotHint() {
    const pb = S.playBot;
    if (!pb || !pb.active || pb.busy || pb.over || !pb.bot) return;
    const fen = pb.fens[pb.fens.length - 1];
    setPlayBotStatus('Finding hint…', 'busy');
    try {
      const r = await pb.bot.peekEval(fen, { depth: 14, multipv: 2 });
      if (S.playBot !== pb) return;
      const bestUci = r && !r.aborted && r.lines && r.lines[0] && r.lines[0].pv && r.lines[0].pv[0];
      if (bestUci) {
        pb.hintArrow = bestUci;
        pb.hintsUsed += 1;
        drawPlayBotOverlays();
        setPlayBotStatus('Your move', '');
        $('#bubble').innerHTML = '<div class="head"><span class="t">Hint: ' + fig(uciToSan(fen, bestUci)) + '</span></div><div class="sub">Highlighted on the board in green.</div>';
      } else { setPlayBotStatus('Your move', ''); }
    } catch (e) { setPlayBotStatus('Your move', ''); }
  }
  function playBotUndo() {
    const pb = S.playBot;
    if (!pb || !pb.moves.length) return;
    S.pbTok++;
    if (pb.bot) pb.bot.stop();
    pb.busy = false;
    pb.over = null;
    pb.hintArrow = null;
    pb.sel = null;
    pb.takebacks += 1;
    // Pop back to user's turn (undo bot + user pair when possible)
    const curTurn = pb.fens[pb.fens.length - 1].split(' ')[1];
    if (curTurn === pb.userSide && pb.moves.length >= 2) {
      pb.moves.pop(); pb.fens.pop();
      pb.moves.pop(); pb.fens.pop();
    } else {
      pb.moves.pop(); pb.fens.pop();
    }
    setPlayBotStatus('Your move', '');
    renderPlayBotMoves();
    renderPlayBotBoard(null);
  }

  function buildPlayBotPgn() {
    const pb = S.playBot;
    if (!pb) return '';
    const all = pb.baseMoves.map((m) => m.san).concat(pb.moves.map((m) => m.san));
    let txt = '';
    for (let i = 0; i < all.length; i++) {
      if (i % 2 === 0) txt += (i / 2 + 1) + '. ' + all[i] + ' ';
      else txt += all[i] + ' ';
    }
    const w = (S.game && S.game.headers && S.game.headers.White) || (pb.userSide === 'w' ? 'You' : 'Bot');
    const b = (S.game && S.game.headers && S.game.headers.Black) || (pb.userSide === 'b' ? 'You' : 'Bot');
    return '[Event "Play from here continuation"]\n[White "' + w + '"]\n[Black "' + b + '"]\n\n' + txt.trim();
  }
  function disposePlayBot(silent) {
    const pb = S.playBot;
    if (!pb) { $('#evalbar').classList.remove('masked'); setPlayBotControlsVisible(false); return; }
    S.pbTok++;
    if (pb.bot) { try { pb.bot.dispose(); } catch (e) {} }
    const restorePly = pb.basePly;
    const restoreFlip = pb.origFlip;
    S.playBot = null;
    setPlayBotControlsVisible(false);
    $('#evalbar').classList.remove('masked');
    if (!silent && S.game) {
      S.ply = restorePly;
      S.flip = restoreFlip;
      buildSquares();
      go(restorePly, true);
    }
  }

  /* ---------- wiring ---------- */
  function wire() {
    $('#btnNew').onclick = () => { $('#pgnInput').value = ''; const ms = $('#loadMsg'); if (ms) { ms.textContent = ''; ms.hidden = true; } showView('load'); };
    if ($('#btnMistakes')) $('#btnMistakes').onclick = () => {
      if (S.view === 'mistakes') showView(S.game ? 'summary' : 'load');
      else showView('mistakes');
    };
    if ($('#mTheme')) $('#mTheme').onchange = (e) => { S.mFilter.theme = e.target.value; renderMistakesList(); };
    if ($('#mSort')) $('#mSort').onchange = (e) => { S.mFilter.sort = e.target.value; renderMistakesList(); };
    if ($('#mDueOnly')) $('#mDueOnly').onclick = () => { S.mFilter.dueOnly = !S.mFilter.dueOnly; renderMistakesList(); };
    if ($('#mList')) $('#mList').onclick = (e) => {
      const del = e.target.closest('[data-del]');
      if (del) {
        e.stopPropagation();
        if (window.MistakeDeck) MistakeDeck.removeById(del.dataset.del);
        renderMistakesList();
        return;
      }
      const row = e.target.closest('.mitem');
      if (!row || !window.MistakeDeck) return;
      const items = MistakeDeck.filter({ theme: S.mFilter.theme, dueOnly: S.mFilter.dueOnly, sort: S.mFilter.sort });
      const idx = items.findIndex((it) => it.id === row.dataset.id);
      if (idx >= 0) startMistakeSession(items, idx);
    };
    if ($('#btnStartDue')) $('#btnStartDue').onclick = () => {
      if (!window.MistakeDeck) return;
      const due = MistakeDeck.getDue();
      const q = due.length ? due : MistakeDeck.getAll();
      if (q.length) startMistakeSession(q, 0);
    };
    if ($('#pzHint')) $('#pzHint').onclick = triggerPuzzleHint;
    if ($('#pzBack')) $('#pzBack').onclick = openMistakesView;
    if ($('#pzNext')) $('#pzNext').onclick = () => {
      if (!S.puzzle) return;
      if (S.puzzle.qIdx + 1 < S.puzzle.queue.length) loadPuzzleAt(S.puzzle.queue, S.puzzle.qIdx + 1);
      else openMistakesView();
    };
    if ($('#btnPlayHere')) $('#btnPlayHere').onclick = enterPlayBot;
    if ($('#pbReturn')) $('#pbReturn').onclick = () => disposePlayBot(false);
    if ($('#pbWhite')) $('#pbWhite').onclick = () => { if (S.playBot && !S.playBot.active) { S.playBot.userSide = 'w'; syncPlayBotSideBtns(); } };
    if ($('#pbBlack')) $('#pbBlack').onclick = () => { if (S.playBot && !S.playBot.active) { S.playBot.userSide = 'b'; syncPlayBotSideBtns(); } };
    if ($('#pbStart')) $('#pbStart').onclick = startPlayBotGame;
    if ($('#pbRestart')) $('#pbRestart').onclick = startPlayBotGame;
    if ($('#pbUndo')) $('#pbUndo').onclick = playBotUndo;
    if ($('#pbHint')) $('#pbHint').onclick = playBotHint;
        if ($('#pbPeek')) $('#pbPeek').onclick = () => {
      if (!S.playBot) return;
      S.playBot.peek = !S.playBot.peek;
      if (S.playBot.peek) S.playBot.peeked = true;
      $('#pbPeek').setAttribute('aria-pressed', String(S.playBot.peek));
      $('#evalbar').classList.toggle('masked', !S.playBot.peek);
      if (S.playBot.peek) updatePlayBotPeekEval();
    };

    if ($('#pbAnalyze')) $('#pbAnalyze').onclick = () => {
      const pgn = buildPlayBotPgn();
      if (pgn) analyze(pgn);
    };
    if ($('#sumGraphToggle')) $('#sumGraphToggle').onclick = (e) => {
      const btn = e.target.closest('.sg-btn');
      if (!btn) return;
      S.sumGraphMode = btn.dataset.gmode === 'clk' ? 'clk' : 'adv';
      syncSumGraphMode();
    };
    if ($('#saveSideWrap')) $('#saveSideWrap').onclick = (e) => {
      const btn = e.target.closest('.ss-btn');
      if (!btn || !S.game || !window.MistakeDeck) return;
      const side = btn.dataset.side === 'b' ? 'b' : 'w';
      const fApi = getFeedApi();
      MistakeDeck.extractFromGame(S.game, S.results, {
        side,
        savedHandles: fApi ? fApi.getHandles() : {},
        opening: S.opening,
        Chess,
        Explain,
        replaceAuto: true
      });
      S.mistakeSide = side;
      syncSaveSideButtons();
      updateMistakeBadge();
    };
    if ($('#btnShareSummary')) $('#btnShareSummary').onclick = openShareSummary;
    if ($('#btnScout')) $('#btnScout').onclick = () => {
      if (S.view === 'scout') showView(S.game ? 'summary' : 'load');
      else showView('scout');
    };
    if ($('#shareClose')) $('#shareClose').onclick = closeShareModal;
    if ($('#shareModal')) $('#shareModal').onclick = (e) => { if (e.target.id === 'shareModal') closeShareModal(); };
    if ($('#shSquare')) $('#shSquare').onclick = () => setShareFormat('square');
    if ($('#shLand')) $('#shLand').onclick = () => setShareFormat('landscape');
    if ($('#shAnon')) $('#shAnon').onchange = () => {
      if (!S.share) return;
      S.share.anonymize = $('#shAnon').checked;
      renderActiveShareCard();
    };
    if ($('#btnShareCopy')) $('#btnShareCopy').onclick = async () => {
      if (!S.share || !S.share.blob || !window.ShareCard) return;
      const res = await ShareCard.copyBlob(S.share.blob);
      const t = $('#shareToast');
      if (t) t.textContent = (res && res.message) || (res && res.ok ? 'Image copied!' : 'Copy unavailable — use Download PNG.');
    };
    if ($('#btnShareDl')) $('#btnShareDl').onclick = () => {
      if (!S.share || !S.share.blob || !window.ShareCard) return;
      ShareCard.downloadBlob(S.share.blob, S.share.filename || 'lucena-share.png');
    };
    if ($('#scChessCom')) $('#scChessCom').onclick = () => setScoutPlatform('chesscom');
    if ($('#scLichess')) $('#scLichess').onclick = () => setScoutPlatform('lichess');
    if ($('#btnRunScout')) $('#btnRunScout').onclick = () => runScout(false);
    if ($('#btnScoutRefresh')) $('#btnScoutRefresh').onclick = () => runScout(true);
    if ($('#scUser')) $('#scUser').onkeydown = (e) => { if (e.key === 'Enter') runScout(false); };
    if ($('#scContent')) $('#scContent').onclick = (e) => {
      const opBtn = e.target.closest('[data-op-idx]');
      if (opBtn && S.scoutOpeningPgns) {
        const pgn = S.scoutOpeningPgns[+opBtn.dataset.opIdx];
        if (pgn) analyze(pgn);
        return;
      }
      const lossBtn = e.target.closest('#btnScoutLoss');
      if (lossBtn && S.scoutReport && S.scoutReport.worstGame && S.scoutReport.worstGame.pgn) {
        analyze(S.scoutReport.worstGame.pgn);
      }
    };
    $('#btnCoach').onclick = openCoachPicker;
    $('#coachFile').onchange = (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const img = new Image(), url = URL.createObjectURL(f);
      img.onload = () => {
        const s = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = 256;
        c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
        const data = c.toDataURL('image/jpeg', 0.85); URL.revokeObjectURL(url);
        Coaches.setCustom(data); try { localStorage.setItem('coachImg', data); } catch (er) {}
        pickCoach('custom');
      };
      img.src = url;
    };
    $('#coachClose').onclick = () => { $('#coachPick').hidden = true; };
    $('#coachPick').onclick = (e) => { if (e.target.id === 'coachPick') $('#coachPick').hidden = true; };
    $('#coachGrid').onclick = (e) => { const b = e.target.closest('.cc'); if (b) pickCoach(b.dataset.id); };
    $('#brand').onclick = () => { if (S.view !== 'load') showView('load'); };
    const tab = (user) => {
      $('#tabPgn').classList.toggle('on', !user); $('#tabUser').classList.toggle('on', user);
      $('#tabPgn').setAttribute('aria-selected', String(!user)); $('#tabUser').setAttribute('aria-selected', String(user));
      $('#panePgn').hidden = user; $('#paneUser').hidden = !user;
      $('#btnAnalyze').hidden = user;
      if (user) setFeedPlatform(S.feedPlatform, { skipLoad: false });
    };
    $('#tabPgn').onclick = () => tab(false);
    $('#tabUser').onclick = () => tab(true);
    if ($('#platChessCom')) $('#platChessCom').onclick = () => setFeedPlatform('chesscom');
    if ($('#platLichess')) $('#platLichess').onclick = () => setFeedPlatform('lichess');
    if ($('#btnRefreshGames')) $('#btnRefreshGames').onclick = () => {
      const api = getFeedApi();
      const u = $('#cuser').value.trim() || (api ? api.getHandles()[S.feedPlatform] : '');
      if (u) loadRecentGames(S.feedPlatform, u, false, false);
    };
    if ($('#savedHandlesBar')) $('#savedHandlesBar').onclick = (e) => {
      const clr = e.target.closest('[data-clear]');
      if (clr) {
        const p = clr.dataset.clear, api = getFeedApi();
        if (api) api.clearHandle(p);
        S.feedCache[p] = null;
        if (S.feedPlatform === p) { $('#cuser').value = ''; $('#gameList').innerHTML = ''; }
        renderSavedHandles();
        return;
      }
      const goBtn = e.target.closest('[data-p]');
      if (goBtn) setFeedPlatform(goBtn.dataset.p);
    };
    if ($('#gameList')) {
      const launchGame = (el) => {
        const idx = +el.dataset.i;
        const g = S.feedGames[idx];
        if (g && g.pgn) analyze(g.pgn);
      };
      $('#gameList').onclick = (e) => {
        const btn = e.target.closest('.g-an, .gcard');
        if (btn) launchGame(btn);
      };
      $('#gameList').onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          const card = e.target.closest('.gcard');
          if (card) { e.preventDefault(); launchGame(card); }
        }
      };
    }
    $('#btnBack').onclick = () => showView(S.view === 'mistakes' ? (S.game ? 'summary' : 'load') : 'summary');
    $('#btnFlip').onclick = $('#aFlip').onclick = () => {
      S.flip = !S.flip;
      buildSquares();
      if (S.view === 'mistakes') {
        const fen = S.puzzle ? S.puzzle.fen : ((() => { const d = window.MistakeDeck; const arr = d ? d.filter({ theme: S.mFilter.theme, dueOnly: S.mFilter.dueOnly, sort: S.mFilter.sort }) : []; const it = arr[0] || (d ? d.getAll()[0] : null); return it ? it.fen : 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'; })());
        const turn = fen.split(' ')[1];
        const bottom = S.flip ? 'b' : 'w';
        const pObj = { fen, turn, over: false };
        const it = S.puzzle ? S.puzzle.item : null;
        const opp = (it && it.gameMeta && it.gameMeta.opponent) || (it ? 'Opponent' : 'Black');
        const youSide = it ? it.sideToMove : 'w';
        strip($('#pBottom'), bottom, fen, pObj, it ? (bottom === youSide ? 'You' : opp) : (bottom === 'w' ? 'White' : 'Black'));
        strip($('#pTop'), bottom === 'w' ? 'b' : 'w', fen, pObj, it ? (bottom === youSide ? opp : 'You') : (bottom === 'w' ? 'Black' : 'White'));
        renderPieces(fen, null);
        if (S.puzzle) drawMistakeOverlays();
        return;
      }
      if (S.view === 'summary') { renderBoardSummary(); return; }
      if (S.playBot) { renderPlayBotBoard(null); return; }
      if (S.preview) { renderPreviewStep(false, null); return; }
      if (S.retry) startRetry(); else updateAll(true);
      if (S.free) renderPieces(curPos().fen);
    };
    $('#btnStart').onclick = () => { S.ply = 0; showView('review'); };
    $('#aSummary').onclick = () => showView('summary');
    $('#aBest').onclick = () => { if (S.preview) exitPreview(true); S.showBest = !S.showBest; if (S.retry) { S.retry = null; go(S.ply, true); } else updateAll(); };
    $('#aRetry').onclick = () => { if (S.preview) exitPreview(true); startRetry(); };
    $('#aKey').onclick = () => { S.keyOnly = !S.keyOnly; $('#moves').classList.toggle('keyonly', S.keyOnly); $('#aKey').setAttribute('aria-pressed', String(S.keyOnly)); if (S.keyOnly && S.keyPlies.length && !S.keyPlies.includes(S.ply)) step(1); };
    $('#bNext').onclick = $('#bNext2').onclick = () => { if (S.preview) exitPreview(true); step(1); };
    $('#bPrev').onclick = () => { if (S.preview) { exitPreview(); return; } if (S.free) freeUndo(); else step(-1); };
    $('#bFirst').onclick = () => { if (S.preview) exitPreview(true); if (S.free) go(S.ply, true); else go(0); };
    $('#bLast').onclick = () => { if (S.preview) exitPreview(true); go(S.game.moves.length); };
    $('#moves').onclick = (e) => { const b = e.target.closest('.mv'); if (b) go(+b.dataset.ply); };
    $('#btnDeeper').onclick = () => { if (S.preview) exitPreview(true); if (S.live) { stopLive(); setStatus('ready'); renderLines(); } else { setLinesOpen(true, false); startLive(); } };
    if ($('#btnMultiPv')) $('#btnMultiPv').onclick = () => setMultiPv(!multiPv, true);
    if ($('#linesToggle')) $('#linesToggle').onclick = () => setLinesOpen(!linesOpen, true);
    if ($('#lines')) $('#lines').onclick = (e) => {
      const btn = e.target.closest('.pv-mv');
      if (!btn || !S.game) return;
      const lineIdx = +btn.dataset.line, stepIdx = +btn.dataset.step;
      const cur = curPos();
      const lines = S.free ? (cur.lines || []) : activeLinesFor(cur);
      const l = lines[lineIdx];
      if (!l || !l.pv || !l.pv.length) return;
      startPreview(cur.fen, l.pv, { title: 'Line ' + (lineIdx + 1), jumpIdx: stepIdx, autoPlay: false, maxPlies: Math.min(8, l.pv.length), line: l, lineIdx });
    };
    if ($('#pvPrev')) $('#pvPrev').onclick = () => stepPreview(-1);
    if ($('#pvNext')) $('#pvNext').onclick = () => stepPreview(1);
    if ($('#pvPlay')) $('#pvPlay').onclick = togglePreviewPlay;
    if ($('#pvExit')) $('#pvExit').onclick = () => exitPreview();
    if ($('#btnMute')) $('#btnMute').onclick = () => {
      if (window.TempoSound && typeof window.TempoSound.toggle === 'function') window.TempoSound.toggle();
      syncMuteBtn();
    };
    $('#hit').onpointerdown = (e) => {
      const sq = squareFromEvent(e); if (!sq) return;
      if (S.view === 'mistakes') { S.downSq = sq; mistakeTap(sq, false); return; }
      if (S.view === 'review' && S.playBot) { S.downSq = sq; playBotTap(sq, false); return; }
      if (S.preview) return;
      if (S.retry) retryTap(sq); else { S.downSq = sq; boardTap(sq, false); }
    };
    $('#hit').onpointerup = (e) => {
      const sq = squareFromEvent(e);
      if (S.view === 'mistakes') { if (sq && S.downSq && sq !== S.downSq && S.puzzle && S.puzzle.sel) mistakeTap(sq, true); S.downSq = null; return; }
      if (S.view === 'review' && S.playBot) { if (sq && S.downSq && sq !== S.downSq && S.playBot.sel) playBotTap(sq, true); S.downSq = null; return; }
      if (S.retry || S.preview) return;
      if (sq && S.downSq && sq !== S.downSq && S.sel) boardTap(sq, true);
      S.downSq = null;
    };
    $('#fUndo').onclick = freeUndo;
    $('#fBack').onclick = () => go(S.ply, true);
    $('#btnAnalyze').onclick = startFromText;
    $('#btnCancel').onclick = () => {
      S.cancel = true;
      try { if (S.engine) S.engine.stop(); } catch (e) {}
      (S.helpers || []).forEach((h) => { try { if (h && typeof h.stop === 'function') h.stop(); } catch (e) {} });
    };
    $('#btnFile').onclick = () => $('#pgnFile').click();
    $('#pgnFile').onchange = (e) => { const f = e.target.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { $('#pgnInput').value = String(rd.result); startFromText(); }; rd.readAsText(f); e.target.value = ''; };
    $('#btnSample').onclick = () => { if (S.sample) { loadSample(); } };
    $('#btnFetch').onclick = findGames;
    $('#cuser').onkeydown = (e) => { if (e.key === 'Enter') findGames(); };
    document.querySelectorAll('input[name=depth]').forEach((r) => (r.onchange = () => {
      $('#depthHint').textContent = {
        12: 'Quick scans fast (35k nodes) and verifies key turning points at d15.',
        14: 'Balanced scans at 80k nodes and verifies critical moments at d18.',
        16: 'Deep scans at 180k nodes and verifies critical moments at d20.'
      }[r.value];
    }));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('#shareModal') && !$('#shareModal').hidden) { closeShareModal(); e.preventDefault(); return; }
        if (!$('#coachPick').hidden) { $('#coachPick').hidden = true; e.preventDefault(); return; }
        if (S.preview) { exitPreview(); e.preventDefault(); return; }
      }
      if (S.view !== 'review') return;
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      if (S.playBot) {
        if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) $('#btnFlip').click();
        return;
      }
      if (S.preview) {
        if (e.key === 'ArrowRight') { stepPreview(1); e.preventDefault(); return; }
        if (e.key === 'ArrowLeft') { stepPreview(-1); e.preventDefault(); return; }
        if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'SUMMARY' && tag !== 'A') { togglePreviewPlay(); e.preventDefault(); return; }
      }
      if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
      else if (e.key === 'ArrowLeft') { if (S.free) freeUndo(); else step(-1); e.preventDefault(); }
      else if (e.key === ' ') {
        if (tag === 'BUTTON' || tag === 'SUMMARY' || tag === 'A') return;
        e.preventDefault(); step(1);
      }
      else if (e.key === 'Home') { go(0); e.preventDefault(); }
      else if (e.key === 'End') { go(S.game.moves.length); e.preventDefault(); }
      else if (e.key === 'f' || e.key === 'F') { if (!e.ctrlKey && !e.metaKey && !e.altKey) $('#btnFlip').click(); }
      else if (e.key === 'b' || e.key === 'B') { if (!e.ctrlKey && !e.metaKey && !e.altKey) $('#aBest').click(); }
    });
  }

  function loadSample() {
    const d = S.sample, game = R.buildGame(Chess, d.pgn);
    game.pos.forEach((p, i) => { p.lines = d.positions[i].lines; });
    S.pgn = d.pgn;
    adopt(game, d.depth, 'Sample: Morphy’s Opera Game (1858), analyzed with Stockfish at depth ' + d.depth + '. Add your own game with the + button.');
  }

  /* ---------- Phase 3 Module 1: Share Card Modal ---------- */
  function stripHtmlPlain(html) {
    return String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  }
  function badgeGlyphFor(label) {
    const L = LABEL[label];
    if (!L) return '';
    if (L.glyph) return L.glyph;
    return { best: '★', excellent: '▲', good: '✓', book: '📖', forced: '→', miss: '×' }[L.icon] || '';
  }
  function setShareFormat(fmt) {
    if (!S.share) return;
    S.share.format = fmt === 'landscape' ? 'landscape' : 'square';
    const sq = $('#shSquare'), ld = $('#shLand');
    if (sq) { sq.classList.toggle('on', S.share.format === 'square'); sq.setAttribute('aria-pressed', String(S.share.format === 'square')); }
    if (ld) { ld.classList.toggle('on', S.share.format === 'landscape'); ld.setAttribute('aria-pressed', String(S.share.format === 'landscape')); }
    renderActiveShareCard();
  }
  function openShareMoment() {
    if (!S.game || S.ply <= 0 || !window.ShareCard) return;
    S.share = { kind: 'moment', format: 'square', anonymize: !!($('#shAnon') && $('#shAnon').checked), blob: null, filename: '' };
    $('#shareTitle').textContent = 'Share Moment';
    $('#shareToast').textContent = '';
    setShareFormat('square');
    $('#shareModal').hidden = false;
  }
  function openShareSummary() {
    if (!S.game || !S.summary || !window.ShareCard) return;
    S.share = { kind: 'summary', format: 'square', anonymize: !!($('#shAnon') && $('#shAnon').checked), blob: null, filename: '' };
    $('#shareTitle').textContent = 'Share Summary';
    $('#shareToast').textContent = '';
    setShareFormat('square');
    $('#shareModal').hidden = false;
  }
  function closeShareModal() {
    if ($('#shareModal')) $('#shareModal').hidden = true;
    S.share = null;
  }
  async function renderActiveShareCard() {
    const sh = S.share, canvas = $('#shareCanvas');
    if (!sh || !canvas || !window.ShareCard || !S.game) return;
    $('#shareToast').textContent = '';
    const g = S.game;
    const whiteName = playerName('w'), blackName = playerName('b');
    const whiteElo = g.headers.WhiteElo && g.headers.WhiteElo !== '?' ? g.headers.WhiteElo : '';
    const blackElo = g.headers.BlackElo && g.headers.BlackElo !== '?' ? g.headers.BlackElo : '';
    try {
      let out;
      if (sh.kind === 'moment') {
        const i = S.ply - 1;
        const m = g.moves[i], r = S.results[i], L = LABEL[r.label], p = g.pos[S.ply];
        const ex = Explain.why(Chess, g, S.results, i, S.opening);
        const mvNo = Math.floor(i / 2) + 1;
        const sanFull = mvNo + (i % 2 ? '…' : '.') + m.san;
        const liveEval = S.liveLines && S.liveLines.fen === p.fen && S.liveLines.lines.length
          ? (p.turn === 'w'
              ? (S.liveLines.lines[0].mate != null ? { mate: S.liveLines.lines[0].mate } : { cp: S.liveLines.lines[0].cp })
              : (S.liveLines.lines[0].mate != null ? { mate: -S.liveLines.lines[0].mate } : { cp: -S.liveLines.lines[0].cp }))
          : r.eval;
        const showBest = !r.bestIsPlayed && r.best && r.best.length >= 4 && (S.showBest || BAD.has(r.label));
        out = await ShareCard.renderMoment(canvas, {
          format: sh.format,
          fen: p.fen,
          flip: S.flip,
          lastMove: { from: m.from, to: m.to, color: L.color },
          bestMove: showBest ? { from: r.best.slice(0, 2), to: r.best.slice(2, 4) } : undefined,
          label: r.label,
          labelName: L.name,
          labelColor: L.color,
          badgeGlyphOrText: badgeGlyphFor(r.label),
          san: sanFull,
          headline: sanFull + ' ' + L.say,
          ideaText: stripHtmlPlain(ex.tip || ex.body),
          evalText: R.evalText(liveEval),
          whiteName,
          whiteElo,
          blackName,
          blackElo,
          anonymize: sh.anonymize,
          dexState: coachState(r.label)
        });
      } else {
        const sm = S.summary;
        const counts = {};
        const shOrder = ORDER.filter((l) => l !== 'forced' || (sm.sides.w.counts[l] || sm.sides.b.counts[l]));
        shOrder.forEach((l) => {
          counts[l] = { w: sm.sides.w.counts[l] || 0, b: sm.sides.b.counts[l] || 0, name: LABEL[l].name, color: LABEL[l].color };
        });
        const markers = [];
        S.results.forEach((r, idx) => {
          if (['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(r.label)) {
            markers.push({ ply: idx + 1, color: LABEL[r.label].color });
          }
        });
        const top = Math.max(sm.sides.w.accuracy || 0, sm.sides.b.accuracy || 0);
        out = await ShareCard.renderSummary(canvas, {
          format: sh.format,
          whiteName,
          whiteElo,
          blackName,
          blackElo,
          whiteAcc: sm.sides.w.accuracy,
          blackAcc: sm.sides.b.accuracy,
          whiteRating: sm.sides.w.rating,
          blackRating: sm.sides.b.rating,
          counts,
          order: shOrder,
          wins: sm.wins,
          markers,
          opening: S.opening || '',
          anonymize: sh.anonymize,
          dexState: top >= 82 ? 'brilliant' : (top >= 68 ? 'normal' : 'inaccuracy')
        });
      }
      if (S.share === sh && out) {
        sh.blob = out.blob;
        sh.filename = out.filename;
      }
    } catch (e) {
      if ($('#shareToast')) $('#shareToast').textContent = 'Could not render card.';
    }
  }

  /* ---------- Phase 3 Module 2: Instant Scout Report ---------- */
  function setScoutPlatform(p, opts) {
    S.scoutPlatform = p === 'lichess' ? 'lichess' : 'chesscom';
    const c = $('#scChessCom'), l = $('#scLichess');
    if (c) { c.classList.toggle('on', S.scoutPlatform === 'chesscom'); c.setAttribute('aria-pressed', String(S.scoutPlatform === 'chesscom')); }
    if (l) { l.classList.toggle('on', S.scoutPlatform === 'lichess'); l.setAttribute('aria-pressed', String(S.scoutPlatform === 'lichess')); }
    const fApi = getFeedApi();
    const inp = $('#scUser');
    if (inp) {
      inp.placeholder = feedLabel(S.scoutPlatform) + ' username';
      if (!opts || !opts.keepInput) inp.value = fApi ? (fApi.getHandles()[S.scoutPlatform] || '') : '';
    }
    if (opts && opts.skipLoad) return;
    const saved = inp ? inp.value.trim() : '';
    if (saved) runScout(false);
    else showScoutMessage('Enter your ' + feedLabel(S.scoutPlatform) + ' username above to generate an instant Scout Report.', false);
  }
  function showScoutMessage(text, isErr) {
    const m = $('#scMsg'), c = $('#scContent');
    if (c) c.hidden = true;
    if (m) {
      m.hidden = false;
      m.className = 'card scout-msg' + (isErr ? ' err' : '');
      m.textContent = text;
    }
  }
  function openScoutView() {
    if ($('#scoutFace')) $('#scoutFace').innerHTML = face('brilliant');
    const fApi = getFeedApi();
    const h = fApi ? fApi.getHandles() : { chesscom: '', lichess: '', active: 'chesscom' };
    if (!S.scoutInit) {
      S.scoutPlatform = h.active === 'lichess' ? 'lichess' : 'chesscom';
      S.scoutInit = true;
    }
    setScoutPlatform(S.scoutPlatform, { skipLoad: true });
    const u = ($('#scUser') && $('#scUser').value.trim()) || h[S.scoutPlatform] || '';
    if ($('#scUser')) $('#scUser').value = u;
    if (!window.ScoutReport) {
      showScoutMessage('Scout Report module is unavailable.', true);
      return;
    }
    if (!u) {
      showScoutMessage('Enter a Chess.com or Lichess username above to scan your last 25 games.', false);
      return;
    }
    const cached = ScoutReport.getCached(S.scoutPlatform, u);
    if (cached) { S.scoutReport = cached; renderScoutReport(cached); }
    else runScout(false);
  }
  async function runScout(force) {
    const api = window.ScoutReport, fApi = getFeedApi();
    if (!api || !fApi) { showScoutMessage('Scout Report requires GameFeed and ScoutReport modules.', true); return; }
    const p = S.scoutPlatform;
    const u = ($('#scUser') && $('#scUser').value.trim()) || '';
    if (!u) { showScoutMessage('Enter a ' + feedLabel(p) + ' username first.', false); return; }
    if (S.scoutAbort) { try { S.scoutAbort.abort(); } catch (e) {} }
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    S.scoutAbort = ac;
    const tok = ++S.scoutTok;
    fApi.saveHandle(p, u);
    fApi.setActivePlatform(p);
    showScoutMessage('Scanning last 25 ' + feedLabel(p) + ' games for ' + u + '…', false);
    try {
      const rep = await api.fetchAndAnalyze(p, u, {
        GameFeed: fApi,
        book,
        bookNames,
        R,
        Chess,
        ClockAnalysis: window.ClockAnalysis || null,
        force: !!force,
        max: 25,
        signal: ac ? ac.signal : undefined
      });
      if (tok !== S.scoutTok) return;
      S.scoutReport = rep;
      renderScoutReport(rep);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      if (tok !== S.scoutTok) return;
      showScoutMessage((e && e.message) || 'Could not generate Scout Report.', true);
    }
  }
  function buildSparklineSvg(trend) {
    if (!trend || trend.length < 2) return '<div class="sc-sub">Not enough rated games for a trend yet.</div>';
    const W = 240, H = 42, pad = 4;
    const vals = trend.map((t) => t.rating);
    const min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    const span = Math.max(10, max - min);
    const pts = trend.map((t, i) => {
      const x = pad + (i / (trend.length - 1)) * (W - pad * 2);
      const y = H - pad - ((t.rating - min) / span) * (H - pad * 2);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    const last = trend[trend.length - 1].rating;
    const first = trend[0].rating;
    const stroke = last >= first ? '#81B64C' : '#E5484D';
    return '<svg class="sc-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-label="Rating trend">' +
      '<polyline points="' + pts + '" fill="none" stroke="' + stroke + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  function renderScoutReport(rep) {
    const m = $('#scMsg'), c = $('#scContent');
    if (!rep || !rep.totalGames) {
      showScoutMessage('No finished games with PGN found for this player.', false);
      return;
    }
    if (m) m.hidden = true;
    if (c) c.hidden = false;
    const ov = rep.overview || { wins: 0, draws: 0, losses: 0, winPct: 0, drawPct: 0, lossPct: 0, white: { winPct: 0, games: 0 }, black: { winPct: 0, games: 0 }, ratingTrend: [], ratingDelta: 0 };
    const delta = ov.ratingDelta || 0;
    const dCls = delta > 0 ? 'pos' : (delta < 0 ? 'neg' : 'flat');
    const dTxt = delta > 0 ? '+' + delta : String(delta);
    const latestRat = ov.ratingTrend && ov.ratingTrend.length ? ov.ratingTrend[ov.ratingTrend.length - 1].rating : '—';
    $('#scOverview').innerHTML =
      '<div class="sc-stat"><span class="sc-lbl">Total Games</span><span class="sc-big">' + rep.totalGames + '</span><span class="sc-sub">' + ov.wins + 'W · ' + ov.draws + 'D · ' + ov.losses + 'L</span></div>' +
      '<div class="sc-stat"><span class="sc-lbl">Win / Draw / Loss</span>' +
        '<div class="wdl-bar"><i class="w" style="width:' + ov.winPct + '%"></i><i class="d" style="width:' + ov.drawPct + '%"></i><i class="l" style="width:' + ov.lossPct + '%"></i></div>' +
        '<div class="wdl-leg"><span class="w">' + ov.winPct + '% W</span><span class="d">' + ov.drawPct + '% D</span><span class="l">' + ov.lossPct + '% L</span></div></div>' +
      '<div class="sc-stat"><span class="sc-lbl">Color Split</span>' +
        '<div class="wb-split">' +
          '<div class="wb-row"><span>White</span><span class="wb-track"><i style="width:' + ov.white.winPct + '%;background:#F1F0EC"></i></span><span style="text-align:right;font-weight:700">' + ov.white.winPct + '%</span></div>' +
          '<div class="wb-row"><span>Black</span><span class="wb-track"><i style="width:' + ov.black.winPct + '%;background:#81B64C"></i></span><span style="text-align:right;font-weight:700">' + ov.black.winPct + '%</span></div>' +
        '</div></div>' +
      '<div class="sc-stat"><span class="sc-lbl">Rating Trend <span class="sc-delta ' + dCls + '">' + dTxt + '</span></span>' +
        buildSparklineSvg(ov.ratingTrend) +
        '<span class="sc-sub">Latest: ' + esc(latestRat) + '</span></div>';

    S.scoutOpeningPgns = [];
    const renderOpList = (arr, targetId, emptyTxt) => {
      const el = $(targetId); if (!el) return;
      if (!arr || !arr.length) { el.innerHTML = '<div class="muted small">' + emptyTxt + '</div>'; return; }
      el.innerHTML = arr.map((o) => {
        const idx = S.scoutOpeningPgns.length;
        S.scoutOpeningPgns.push((o.sampleGame && o.sampleGame.pgn) || '');
        const rCls = o.winRate >= 55 ? 'good' : (o.winRate >= 40 ? 'mid' : 'bad');
        const col = o.winRate >= 55 ? '#81B64C' : (o.winRate >= 40 ? '#F2B84B' : '#E5484D');
        return '<button class="op-row" type="button" data-op-idx="' + idx + '">' +
          '<div class="op-row-top">' + (o.eco ? '<span class="op-eco">' + esc(o.eco) + '</span>' : '') +
            '<span class="op-name">' + esc(o.family || o.displayName) + '</span>' +
            '<span class="op-rate ' + rCls + '">' + Math.round(o.winRate) + '%</span></div>' +
          '<div class="op-bar"><i style="width:' + o.winRate + '%;background:' + col + '"></i></div>' +
          '<div class="op-meta">' + o.games + ' games · ' + o.wins + 'W / ' + o.draws + 'D / ' + o.losses + 'L · Click to analyze</div>' +
        '</button>';
      }).join('');
    };
    const ops = rep.openings || { best: [], worst: [] };
    renderOpList(ops.best, '#scBestOpen', 'Play at least 2 games in an opening family to rank strengths.');
    renderOpList(ops.worst, '#scWorstOpen', 'No opening weaknesses with 2+ games yet.');

    const cf = rep.clockAndFinish || { clockedGames: 0, timeTroublePct: null, avgMoveTimeSec: null, lossReasons: { timeout: 0, checkmate: 0, resignation: 0, totalLosses: 0 } };
    const lr = cf.lossReasons || { timeout: 0, checkmate: 0, resignation: 0, totalLosses: 0 };
    const lt = Math.max(1, lr.totalLosses || 0);
    const pct = (n) => lr.totalLosses ? Math.round((n / lt) * 100) : 0;
    const ttText = cf.clockedGames > 0 && cf.timeTroublePct != null ? cf.timeTroublePct + '%' : '—';
    const avgText = cf.clockedGames > 0 && cf.avgMoveTimeSec != null ? cf.avgMoveTimeSec.toFixed(1) + 's' : '—';
    const ttSub = cf.clockedGames > 0 ? 'Time trouble (≤30s)' : 'No clocked games';
    $('#scClockCard').innerHTML =
      '<div class="sc-clk-stats">' +
        '<div class="sc-mini-stat"><b>' + ttText + '</b><span>' + ttSub + '</span></div>' +
        '<div class="sc-mini-stat"><b>' + avgText + '</b><span>Avg s / move</span></div>' +
      '</div>' +
      '<div class="sc-reasons">' +
        '<div class="sc-rrow"><span>Timeouts</span><span class="sc-rtrack"><i style="width:' + pct(lr.timeout) + '%;background:#F2B84B"></i></span><span style="text-align:right;font-weight:700">' + lr.timeout + '</span></div>' +
        '<div class="sc-rrow"><span>Checkmates</span><span class="sc-rtrack"><i style="width:' + pct(lr.checkmate) + '%;background:#E5484D"></i></span><span style="text-align:right;font-weight:700">' + lr.checkmate + '</span></div>' +
        '<div class="sc-rrow"><span>Resignations</span><span class="sc-rtrack"><i style="width:' + pct(lr.resignation) + '%;background:#8CA2AD"></i></span><span style="text-align:right;font-weight:700">' + lr.resignation + '</span></div>' +
      '</div>' +
      (rep.worstGame && rep.worstGame.pgn
        ? '<button class="btn go sm" id="btnScoutLoss" type="button" style="white-space:nowrap">Review latest loss</button>'
        : '');
  }

  /* ---------- boot and state restore ---------- */
  async function boot() {
    wire();
    document.documentElement.removeAttribute('data-board');
    try { localStorage.removeItem('tempoBoard'); } catch (e) {}
    syncMuteBtn();
    setLinesOpen(linesOpen, false);
    setMultiPv(multiPv, false);
    refreshCoachFaces();
    updateMistakeBadge();
    syncAdaptivePresetLabel();

    const fApi = getFeedApi();
    if (fApi) {
      const h = fApi.getHandles();
      S.feedPlatform = h.active === 'lichess' ? 'lichess' : 'chesscom';
      setFeedPlatform(S.feedPlatform, { skipLoad: true });
      if (h[S.feedPlatform]) loadRecentGames(S.feedPlatform, h[S.feedPlatform], false, true);
    }
    setStatus('', 'Stockfish 19 · starts when needed');
    showView('load');
    try {
      const [op, sample] = await Promise.all([fetch('openings.json').then((r) => r.json()), fetch('sample.json').then((r) => r.json())]);
      book = new Set(op.book); bookNames = op.names; S.sample = sample;
    } catch (e) { msg('Could not load opening data. The review still works without book moves.', 'info'); }
    // Module 3: Deep-link auto-loader
    if (window.DeepLink && typeof window.DeepLink.parseParams === 'function') {
      const params = window.DeepLink.parseParams(window.location.search, window.location.hash);
      if (params) {
        showView('load');
        msg('Loading game from link…', 'info');
        try {
          const res = await window.DeepLink.resolve(params, { GameFeed: getFeedApi() });
          window.DeepLink.clearUrl(window);
          if (res && res.pgn) {
            if ($('#pgnInput')) $('#pgnInput').value = res.pgn;
            await analyze(res.pgn);
          } else {
            msg('The link did not contain a valid game.', '');
          }
        } catch (err) {
          window.DeepLink.clearUrl(window);
          msg((err && err.message) || 'Could not load game from link.', '');
        }
      }
    }
  }
  boot();
})();
