/* Two-Pass Adaptive Stockfish Pipeline + Local IndexedDB EvalCache + optional Lichess Tablebase lookup.
   Pure UMD module: works in the browser (`window.TempoAnalyzer`) and in Node (`module.exports`). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TempoAnalyzer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Tuned for stockfish-19-lite-single.wasm across a 2-3 worker pool:
  // Quick ~4-6s | Balanced ~15-22s | Deep ~35-50s on a typical 35-45 move game.
  const QUICK = {
    id: 'quick', label: 'Quick',
    pass1Nodes: 18000, pass1MultiPv: 1,
    pass2Nodes: 50000, pass2Max: 12,
    tablebase: false
  };
  const BALANCED = {
    id: 'balanced', label: 'Balanced',
    pass1Nodes: 65000, pass1MultiPv: 1,
    pass2Nodes: 160000, pass2Max: 28,
    tablebase: true
  };
  const DEEP = {
    id: 'deep', label: 'Deep',
    pass1Nodes: 140000, pass1MultiPv: 2,
    pass2Nodes: 300000, pass2Max: 40,
    tablebase: true
  };

  const MODES = {
    '12': QUICK,
    '14': BALANCED,
    '16': DEEP,
    quick: QUICK,
    balanced: BALANCED,
    deep: DEEP
  };

  function maxPoolSize(hwConcurrency) {
    const hc = hwConcurrency || (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    return Math.min(3, Math.max(2, hc - 1));
  }

  const MAX_BOOK_SKIP_PLIES = 16;
  const TB_ENDPOINT = 'https://tablebase.lichess.ovh/standard?fen=';

  function resolveMode(modeOrDepth) {
    if (modeOrDepth && typeof modeOrDepth === 'object' && modeOrDepth.pass1Nodes) {
      return modeOrDepth;
    }
    if (modeOrDepth != null) {
      const key = String(modeOrDepth).toLowerCase();
      if (MODES[key]) return MODES[key];
    }
    return MODES.balanced;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function resolveCache(optCache) {
    if (optCache === false || optCache === null) return null;
    if (optCache && typeof optCache.getBatch === 'function' && typeof optCache.put === 'function') {
      return optCache;
    }
    const g = (typeof window !== 'undefined' && window.EvalCache)
      || (typeof self !== 'undefined' && self.EvalCache)
      || null;
    return g && typeof g.getBatch === 'function' && typeof g.put === 'function' ? g : null;
  }

    function cacheSatisfies(hit, minNodes, minLines) {
    if (!hit || !Array.isArray(hit.lines) || hit.lines.length < minLines) return false;
    const nodes = hit.nodes || 0;
    return nodes >= minNodes * 0.9;
  }


  function countPieces(fen) {
    const board = String(fen || '').trim().split(/\s+/)[0] || '';
    let total = 0;
    let nonKing = 0;
    let hasMajorOrMinor = false;
    for (let i = 0; i < board.length; i++) {
      const lo = board[i].toLowerCase();
      if (lo === 'p' || lo === 'n' || lo === 'b' || lo === 'r' || lo === 'q' || lo === 'k') {
        total++;
        if (lo !== 'k') {
          nonKing++;
          if (lo !== 'p') hasMajorOrMinor = true;
        }
      }
    }
    return {
      total,
      nonKing,
      pawnsOnly: nonKing > 0 && !hasMajorOrMinor
    };
  }

  function probeTablebase(fen, opts) {
    opts = opts || {};
    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn || !fen) return Promise.resolve(null);
    const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 1000;
    const extSignal = opts.signal;
    if (extSignal && extSignal.aborted) return Promise.resolve(null);

    const hasAC = typeof AbortController === 'function';
    const controller = hasAC ? new AbortController() : null;
    let timer = null;
    let onExtAbort = null;
    let settled = false;

    return new Promise((resolve) => {
      const finish = (val) => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (extSignal && onExtAbort && typeof extSignal.removeEventListener === 'function') {
          extSignal.removeEventListener('abort', onExtAbort);
        }
        resolve(val);
      };

      if (extSignal && typeof extSignal.addEventListener === 'function') {
        onExtAbort = () => {
          if (controller) {
            try { controller.abort(); } catch (e) {}
          }
          finish(null);
        };
        extSignal.addEventListener('abort', onExtAbort, { once: true });
      }

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (controller) {
            try { controller.abort(); } catch (e) {}
          }
          finish(null);
        }, timeoutMs);
      }

      const url = TB_ENDPOINT + encodeURIComponent(fen);
      const reqOpts = controller ? { signal: controller.signal } : undefined;
      let p;
      try {
        p = reqOpts ? fetchFn(url, reqOpts) : fetchFn(url);
      } catch (e) {
        finish(null);
        return;
      }

      Promise.resolve(p).then((res) => {
        if (!res || !res.ok || typeof res.json !== 'function') {
          finish(null);
          return null;
        }
        return res.json();
      }).then((data) => {
        if (settled) return;
        if (!data || typeof data !== 'object' || typeof data.category !== 'string' || !data.category ||
            !Array.isArray(data.moves) || !data.moves.length || !data.moves[0] ||
            typeof data.moves[0].uci !== 'string' || !data.moves[0].uci) {
          finish(null);
          return;
        }
        finish({
          category: data.category,
          wdl: data.wdl,
          dtz: data.dtz,
          dtm: data.dtm,
          bestMove: data.moves[0].uci,
          moves: data.moves.slice(0, 3)
        });
      }).catch(() => {
        finish(null);
      });
    });
  }

  function mateInfo(pos) {
    if (!pos) return null;
    if (pos.over === 'mate') {
      return { side: pos.turn === 'w' ? 'b' : 'w', dist: 0 };
    }
    if (pos.over === 'draw') return null;
    const line = pos.lines && pos.lines[0];
    if (!line || line.mate == null || line.mate === 0) return null;
    const whiteMate = pos.turn === 'w' ? line.mate : -line.mate;
    return { side: whiteMate > 0 ? 'w' : 'b', dist: Math.abs(whiteMate) };
  }

  function hasMateChange(posBefore, posAfter) {
    const a = mateInfo(posBefore);
    const b = mateInfo(posAfter);
    if (!a && !b) return false;
    if (!a || !b) return true;
    if (a.side !== b.side) return true;
    const mover = posBefore.turn;
    if (mover === a.side) return b.dist !== a.dist - 1;
    return b.dist !== a.dist;
  }

  /* Rank critical plies for Pass 2 MultiPV 2 verification:
     candidate Brilliant (+1000) > big swings >= 10% (+400) > medium swings >= 4.5% (+200) > mate change (+150) > candidate Great (+80). */
  function scoreCriticalPlies(Chess, game, results, R) {
    if (!game || !Array.isArray(game.moves) || !Array.isArray(game.pos) || !Array.isArray(results)) {
      return [];
    }
    const moves = game.moves;
    const pos = game.pos;
    const scored = [];
    const seen = new Set();

    for (let i = 0; i < results.length && i < moves.length; i++) {
      const r = results[i];
      if (!r) continue;
      const ply = typeof r.ply === 'number' ? r.ply : i;
      if (seen.has(ply) || ply < 0 || ply >= moves.length || ply + 1 >= pos.length) continue;

      const m = moves[ply];
      const p = pos[ply];
      const q = pos[ply + 1];
      if (!m || !p || !q) continue;
      if (r.label === 'book' || r.isBook || p.bookSkip) continue;
      if (r.label === 'forced' || p.forced || p.legal === 1) continue;
      if (p.over) continue;

      const winDrop = Number.isFinite(r.winDrop) ? r.winDrop : (Number.isFinite(r.loss) ? r.loss : 0);
      const mateChanged = hasMateChange(p, q);
      const prevMove = ply > 0 ? moves[ply - 1] : null;
      const recapture = !!(prevMove && prevMove.capture && prevMove.to === m.to && m.capture);

      let isCandidateBrilliant = r.label === 'brilliant';
      if (!isCandidateBrilliant && Chess && R && !q.over && m.piece !== 'k' && winDrop <= 1.5 &&
          r.wpBest < 85 && r.wpAfter >= 45 && typeof R.hasCandidateSacrifice === 'function') {
        const pLines = p.lines || [];
        let playedLine = pLines.find((l) => l && l.pv && l.pv[0] === m.uci) || null;
        if (!playedLine && q.lines && q.lines[0] && Array.isArray(q.lines[0].pv)) {
          playedLine = { pv: [m.uci].concat(q.lines[0].pv) };
        }
        try {
          if (R.hasCandidateSacrifice(Chess, p.fen, q.fen, p, q, m, playedLine)) {
            isCandidateBrilliant = true;
          }
        } catch (e) {}
      }

      const isMajorSwing = winDrop >= 10;
      const isSwing = winDrop >= 4.5;
      const isCandidateGreat = !recapture && !q.over && winDrop <= 1.0 &&
        r.wpAfter >= 45 && r.wpBest >= 20 && r.wpBest <= 85 &&
        (r.prevLoss >= 8 || q.inCheck || m.capture);

      if (!isCandidateBrilliant && !isSwing && !mateChanged && !isCandidateGreat) continue;

      let score = winDrop;
      if (isCandidateBrilliant) score += 1000;
      else if (isMajorSwing) score += 400;
      else if (isSwing) score += 200;
      else if (mateChanged) score += 150;
      else if (isCandidateGreat) score += 80;

      seen.add(ply);
      scored.push({ ply, score });
    }

    scored.sort((a, b) => (b.score - a.score) || (a.ply - b.ply));
    return scored;
  }

  function selectCriticalPlies(Chess, game, results, R, maxCount) {
    const limit = typeof maxCount === 'number' ? Math.max(0, Math.floor(maxCount)) : 12;
    if (!limit) return [];
    return scoreCriticalPlies(Chess, game, results, R)
      .slice(0, limit)
      .map((x) => x.ply)
      .sort((a, b) => a - b);
  }

  async function runPool(engines, indices, onItem, onDone, isCancelled) {
    if (!indices.length) return;
    if (!engines || !engines.length) throw new Error('No engine available.');
    let next = 0;
    let done = 0;
    let failure = null;
    const total = indices.length;
    const t0 = Date.now();

    const worker = async (en) => {
      while (!failure) {
        if (isCancelled && isCancelled()) {
          failure = new Error('cancelled');
          return;
        }
        const k = next++;
        if (k >= total) return;
        const idx = indices[k];
        try {
          await onItem(en, idx);
        } catch (err) {
          if (!failure) failure = err;
          return;
        }
        if (isCancelled && isCancelled()) {
          if (!failure) failure = new Error('cancelled');
          return;
        }
        done++;
        const etaSec = done > 2
          ? Math.max(1, Math.round(((Date.now() - t0) / done) * (total - done) / 1000))
          : 0;
        if (onDone) onDone(done, total, etaSec);
      }
    };

    await Promise.all(engines.map((en) => worker(en)));
    if (failure) throw failure;
  }

  function applyTablebaseMate(pos, tb) {
    if (!pos || !tb || tb.dtm == null || tb.dtm === 0) return;
    const mateMoves = (tb.dtm > 0 ? 1 : -1) * Math.ceil(Math.abs(tb.dtm) / 2);
    if (!Array.isArray(pos.lines)) pos.lines = [];

    if (pos.lines.length) {
      const matchIdx = pos.lines.findIndex((l) => l && l.pv && l.pv[0] === tb.bestMove);
      if (matchIdx === 0) {
        pos.lines[0].mate = mateMoves;
        delete pos.lines[0].cp;
        pos.lines[0].tablebase = true;
        return;
      }
      if (matchIdx > 0) {
        const matched = pos.lines.splice(matchIdx, 1)[0];
        matched.mate = mateMoves;
        delete matched.cp;
        matched.tablebase = true;
        pos.lines.unshift(matched);
        return;
      }
    }
    pos.lines.unshift({
      mate: mateMoves,
      pv: tb.bestMove ? [tb.bestMove] : [],
      tablebase: true,
      depth: 99
    });
  }

  function isSyntheticPos(p) {
    return !!(p && (p.forced || p.bookSkip) && p.lines && p.lines[0] && !p.lines[0].depth);
  }

  function isEvaluatedDonor(p) {
    if (!p) return false;
    if (p.over === 'mate' || p.over === 'draw') return true;
    if (p.forced || p.bookSkip) return false;
    const l = p.lines && p.lines[0];
    return !!(l && (l.depth > 0 || l.mate != null || l.cp != null));
  }

  function whiteScoreOf(p) {
    if (p.over === 'mate') return { mate: p.turn === 'w' ? -1 : 1 };
    if (p.over === 'draw') return { cp: 0 };
    const l = p.lines[0];
    const s = p.turn === 'w' ? 1 : -1;
    if (l.mate != null) return { mate: l.mate * s };
    return { cp: (l.cp || 0) * s };
  }

  function smoothSyntheticPositions(pos) {
    const updates = [];
    for (let i = 0; i < pos.length; i++) {
      const p = pos[i];
      if (!isSyntheticPos(p)) continue;

      let later = -1;
      for (let j = i + 1; j < pos.length; j++) {
        if (isEvaluatedDonor(pos[j])) { later = j; break; }
      }
      let earlier = -1;
      for (let k = i - 1; k >= 0; k--) {
        if (isEvaluatedDonor(pos[k])) { earlier = k; break; }
      }

      let donor = -1;
      if (later >= 0 && earlier >= 0) donor = (later - i) <= (i - earlier) ? later : earlier;
      else if (later >= 0) donor = later;
      else if (earlier >= 0) donor = earlier;
      if (donor < 0) continue;
      updates.push({ idx: i, score: whiteScoreOf(pos[donor]) });
    }

    for (let u = 0; u < updates.length; u++) {
      const { idx, score } = updates[u];
      const p = pos[idx];
      const line = p.lines[0];
      const inv = p.turn === 'w' ? 1 : -1;
      if (score.mate != null) {
        line.mate = score.mate * inv;
        delete line.cp;
      } else {
        line.cp = score.cp * inv;
        delete line.mate;
      }
    }
  }

  async function analyzeGame(game, opts) {
    opts = opts || {};
    if (!game || !Array.isArray(game.moves) || !Array.isArray(game.pos)) {
      throw new Error('Invalid game object.');
    }
    const mode = resolveMode(opts.mode != null ? opts.mode : opts.depth);
    const engines = Array.isArray(opts.engines) ? opts.engines : [];
    const pool = engines.slice(0, maxPoolSize(opts.hardwareConcurrency));
    const book = opts.book || null;
    const R = opts.R || null;
    const Chess = opts.Chess || null;
    const cache = resolveCache(opts.cache);
    const isCancelled = typeof opts.isCancelled === 'function' ? opts.isCancelled : () => false;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const useTablebase = opts.tablebase != null ? opts.tablebase !== false : (mode.tablebase !== false);
    const tbThrottleMs = typeof opts.tbThrottleMs === 'number' ? opts.tbThrottleMs : 60;
    const tbMax = typeof opts.tbMax === 'number' ? Math.max(0, Math.floor(opts.tbMax)) : 4;
    const tbTimeoutMs = typeof opts.tbTimeoutMs === 'number' ? opts.tbTimeoutMs : 1000;

    const moves = game.moves;
    const pos = game.pos;
    const checkCancelled = () => { if (isCancelled()) throw new Error('cancelled'); };
    const pendingCacheWrites = [];
    let cacheHits = 0;

    checkCancelled();

    // 1. Opening Book Skip (first 16 plies).
    let wasBook = true;
    let bookSkippedCount = 0;
    const bookLimit = Math.min(MAX_BOOK_SKIP_PLIES, moves.length);
    for (let i = 0; i < bookLimit; i++) {
      const p = pos[i];
      const q = pos[i + 1];
      const inBook = !!(
        wasBook &&
        book &&
        typeof book.has === 'function' &&
        R &&
        typeof R.hash === 'function' &&
        typeof R.epdKey === 'function' &&
        p && !p.over && q &&
        book.has(R.hash(R.epdKey(q.fen)))
      );
      if (inBook) {
        moves[i].isBookHint = true;
        p.bookSkip = true;
        bookSkippedCount++;
      } else {
        wasBook = false;
        break;
      }
    }

    // 2. Forced Move Detection + terminal positions.
    let forcedCount = 0;
    const pass1Queue = [];
    for (let i = 0; i < pos.length; i++) {
      const p = pos[i];
      if (!p) continue;
      if (p.over) {
        p.lines = [];
        continue;
      }
      if (p.bookSkip) continue;
      if (p.legal === 1 && moves[i]) {
        p.forced = true;
        p.lines = [{ cp: 0, pv: [moves[i].uci], forced: true, depth: 0 }];
        forcedCount++;
        continue;
      }
      pass1Queue.push(i);
    }

    // 3. Pass 1: Check Local IndexedDB EvalCache first, then scan remaining positions.
    const scannedCount = pass1Queue.length;
    const p1MultiPv = mode.pass1MultiPv || 1;
    let pass1SearchQueue = pass1Queue;
    let pass1Cached = 0;

    if (cache && pass1Queue.length) {
      try {
        const fens = pass1Queue.map((idx) => pos[idx].fen);
        const batch = await cache.getBatch(fens, { minLines: p1MultiPv });
        checkCancelled();
        pass1SearchQueue = [];
        for (let k = 0; k < pass1Queue.length; k++) {
          const idx = pass1Queue[k];
          const p = pos[idx];
          const hit = batch.get(cache.posKey(p.fen));
          if (cacheSatisfies(hit, mode.pass1Nodes, p1MultiPv)) {
            p.lines = hit.lines;
            p.fromCache = true;
            pass1Cached++;
            cacheHits++;
          } else {
            pass1SearchQueue.push(idx);
          }
        }
      } catch (e) {
        pass1SearchQueue = pass1Queue;
      }
    }

    if (pass1Cached > 0 && pass1Queue.length) {
      onProgress({
        phase: 'scan',
        done: pass1Cached,
        total: pass1Queue.length,
        etaSec: 0,
        message: pass1SearchQueue.length
          ? 'Scanning game… ' + pass1Cached + ' / ' + pass1Queue.length + ' (' + pass1Cached + ' cached)'
          : 'Loaded ' + pass1Cached + ' cached positions'
      });
    }

    await runPool(
      pool,
      pass1SearchQueue,
      async (en, idx) => {
        const p = pos[idx];
        const lines = await en.search(p.fen, {
          nodes: mode.pass1Nodes,
          multipv: p1MultiPv
        });
        if (isCancelled()) throw new Error('cancelled');
        if (!lines || !lines.length) {
          throw new Error('The engine returned no result.');
        }
        p.lines = lines;
        if (cache) {
          const top = lines[0] || {};
          pendingCacheWrites.push(
            cache.put(p.fen, {
              lines,
              depth: top.depth || 0,
              nodes: Math.max(top.nodes || 0, mode.pass1Nodes)
            }).catch(() => {})
          );
        }
      },
      (done, _total, etaSec) => {
        const totalDone = done + pass1Cached;
        const eta = etaSec
          ? ' · ~' + (etaSec >= 60 ? Math.ceil(etaSec / 60) + 'm' : etaSec + 's') + ' left'
          : '';
        onProgress({
          phase: 'scan',
          done: totalDone,
          total: pass1Queue.length,
          etaSec,
          message: 'Scanning game… ' + totalDone + ' / ' + pass1Queue.length + eta
        });
      },
      isCancelled
    );

    checkCancelled();

    for (let i = 0; i < pos.length; i++) {
      const p = pos[i];
      if (p && p.bookSkip && (!p.lines || !p.lines.length) && moves[i]) {
        p.lines = [{ cp: 0, pv: [moves[i].uci], bookSkip: true, depth: 0 }];
      }
    }

    // 4. Pass 2: Deep MultiPV 2 verification, always adding [ply, ply+1] pairs together so before/after depths match.
    const prelim = (R && typeof R.classify === 'function') ? R.classify(Chess, game, book) : [];
    const rankedCritical = scoreCriticalPlies(Chess, game, prelim, R);
    const verifyMax = typeof mode.pass2Max === 'number' ? Math.max(0, Math.floor(mode.pass2Max)) : 24;
    const verifySet = new Set();
    const chosenPlies = [];

    const canVerifyPos = (idx) =>
      idx >= 0 && idx < pos.length && pos[idx] && !pos[idx].over && !pos[idx].bookSkip && !pos[idx].forced;

    for (let k = 0; k < rankedCritical.length; k++) {
      const ply = rankedCritical[k].ply;
      const toAdd = [];
      if (canVerifyPos(ply) && !verifySet.has(ply)) toAdd.push(ply);
      if (canVerifyPos(ply + 1) && !verifySet.has(ply + 1)) toAdd.push(ply + 1);
      if (!toAdd.length) continue;
      if (verifySet.size + toAdd.length > verifyMax) {
        if (verifySet.size >= verifyMax) break;
        continue;
      }
      for (const idx of toAdd) verifySet.add(idx);
      chosenPlies.push(ply);
    }

    const critical = chosenPlies.sort((a, b) => a - b);
    const verifyQueue = Array.from(verifySet).sort((a, b) => a - b);
    let verifySearchQueue = verifyQueue;
    let verifyCached = 0;

    if (cache && verifyQueue.length) {
      try {
        const fens = verifyQueue.map((idx) => pos[idx].fen);
        const batch = await cache.getBatch(fens, { minLines: 2 });
        checkCancelled();
        verifySearchQueue = [];
        for (let k = 0; k < verifyQueue.length; k++) {
          const idx = verifyQueue[k];
          const p = pos[idx];
          const hit = batch.get(cache.posKey(p.fen));
          if (cacheSatisfies(hit, mode.pass2Nodes, 2)) {
            p.lines = hit.lines;
            p.fromCache = true;
            verifyCached++;
            cacheHits++;
          } else {
            verifySearchQueue.push(idx);
          }
        }
      } catch (e) {
        verifySearchQueue = verifyQueue;
      }
    }

    if (verifyQueue.length) {
      onProgress({
        phase: 'verify',
        done: verifyCached,
        total: verifyQueue.length,
        criticalCount: critical.length,
        etaSec: 0,
        message: verifySearchQueue.length
          ? 'Verifying ' + critical.length + ' critical moment' + (critical.length === 1 ? '' : 's') + '…'
          : 'Loaded ' + critical.length + ' verified moment' + (critical.length === 1 ? '' : 's') + ' from cache'
      });
    }

    await runPool(
      pool,
      verifySearchQueue,
      async (en, idx) => {
        const p = pos[idx];
        const lines = await en.search(p.fen, {
          nodes: mode.pass2Nodes,
          multipv: 2
        });
        if (isCancelled()) throw new Error('cancelled');
        if (lines && lines.length) {
          const oldLines = p.lines || [];
          const oldTop = oldLines[0];
          const newTop = lines[0];
          const hasNodes = !!(newTop && Number.isFinite(newTop.nodes) && oldTop && Number.isFinite(oldTop.nodes));
          const shouldReplace = !oldLines.length ||
            lines.length > oldLines.length ||
            (hasNodes
              ? newTop.nodes >= oldTop.nodes
              : ((newTop && newTop.depth) || 0) >= ((oldTop && oldTop.depth) || 0));
          if (shouldReplace) {
            p.lines = lines;
          }
          if (cache) {
            const top = lines[0] || {};
            pendingCacheWrites.push(
              cache.put(p.fen, {
                lines,
                depth: top.depth || 0,
                nodes: Math.max(top.nodes || 0, mode.pass2Nodes)
              }).catch(() => {})
            );
          }
        }
      },
      (done, _total, etaSec) => {
        const totalDone = done + verifyCached;
        const eta = etaSec ? ' · ~' + etaSec + 's left' : '';
        onProgress({
          phase: 'verify',
          done: totalDone,
          total: verifyQueue.length,
          criticalCount: critical.length,
          etaSec,
          message: 'Verifying ' + critical.length + ' critical moment' + (critical.length === 1 ? '' : 's') + '…' + eta
        });
      },
      isCancelled
    );

    checkCancelled();

    // 5. Optional Lichess Tablebase lookup (<= 7 pieces, tightly capped so it never stalls).
    let tablebaseHits = 0;
    if (useTablebase && tbMax > 0) {
      const tbSet = new Set();
      for (let k = 0; k < critical.length; k++) {
        const ply = critical[k];
        const candidates = [ply, ply + 1];
        for (let c = 0; c < candidates.length; c++) {
          const idx = candidates[c];
          if (idx < 0 || idx >= pos.length || tbSet.has(idx)) continue;
          const p = pos[idx];
          if (!p || p.over) continue;
          const counts = countPieces(p.fen);
          if (counts.total <= 7 && counts.nonKing > 0 && (!counts.pawnsOnly || counts.total >= 4)) {
            tbSet.add(idx);
            if (tbSet.size >= tbMax) break;
          }
        }
        if (tbSet.size >= tbMax) break;
      }

      const tbQueue = Array.from(tbSet).sort((a, b) => a - b);
      for (let k = 0; k < tbQueue.length; k++) {
        checkCancelled();
        if (k > 0 && tbThrottleMs > 0) {
          await sleep(tbThrottleMs);
          checkCancelled();
        }
        const idx = tbQueue[k];
        const p = pos[idx];
        const tb = await probeTablebase(p.fen, {
          fetchImpl: opts.fetchImpl,
          timeoutMs: tbTimeoutMs
        });
        if (tb) {
          p.tablebase = tb;
          tablebaseHits++;
          if (tb.dtm != null && tb.dtm !== 0) {
            applyTablebaseMate(p, tb);
          }
        }
        onProgress({
          phase: 'tablebase',
          done: k + 1,
          total: tbQueue.length,
          message: 'Checking endgame tablebase…'
        });
      }
    }

    // 6. Smooth forced and bookSkip synthetic positions so eval graph never spikes to 50%.
    smoothSyntheticPositions(pos);

    if (pendingCacheWrites.length) {
      await Promise.all(pendingCacheWrites).catch(() => {});
    }

    return {
      mode,
      scannedCount,
      bookSkippedCount,
      forcedCount,
      criticalCount: critical.length,
      tablebaseHits,
      cacheHits
    };
  }

  return {
    MODES,
    maxPoolSize,
    countPieces,
    probeTablebase,
    selectCriticalPlies,
    analyzeGame
  };
});
