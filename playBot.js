/* PlayBot — isolated rating-matched Stockfish bot for "Play From Here" with Adaptive Elo auto-tuning.
   Works in both browsers (window.PlayBot) and Node (module.exports) with zero dependencies. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlayBot = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_ENGINE_URL = 'stockfish/stockfish-19-lite-single.js';
  const ADAPTIVE_KEY = 'tempo_playbot_adaptive_v1';
  const ADAPTIVE_MIN_ELO = 800;
  const ADAPTIVE_MAX_ELO = 2400;
  const DEFAULT_ADAPTIVE = Object.freeze({
    elo: 1400,
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    seeded: false,
  });

  let memAdaptive = { ...DEFAULT_ADAPTIVE };

  function clamp(value, min, max) {
    let out = value;
    if (min != null && out < min) out = min;
    if (max != null && out > max) out = max;
    return out;
  }

  function getStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    } catch (_) {}
    try {
      if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
    } catch (_) {}
    return null;
  }

  function sanitizeAdaptive(raw) {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_ADAPTIVE };
    const elo = Number.isFinite(raw.elo)
      ? Math.round(clamp(raw.elo, ADAPTIVE_MIN_ELO, ADAPTIVE_MAX_ELO) / 10) * 10
      : DEFAULT_ADAPTIVE.elo;
    const nonNeg = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    return {
      elo,
      games: nonNeg(raw.games),
      wins: nonNeg(raw.wins),
      draws: nonNeg(raw.draws),
      losses: nonNeg(raw.losses),
      seeded: Boolean(raw.seeded),
    };
  }

  function loadAdaptive() {
    const store = getStorage();
    if (!store) return { ...memAdaptive };
    try {
      const raw = store.getItem(ADAPTIVE_KEY);
      if (!raw) return { ...memAdaptive };
      const clean = sanitizeAdaptive(JSON.parse(raw));
      memAdaptive = clean;
      return { ...clean };
    } catch (_) {
      return { ...memAdaptive };
    }
  }

  function saveAdaptive(state) {
    const clean = sanitizeAdaptive(state);
    memAdaptive = clean;
    const store = getStorage();
    if (store) {
      try { store.setItem(ADAPTIVE_KEY, JSON.stringify(clean)); } catch (_) {}
    }
    return { ...clean };
  }

  function buildAdaptivePreset(eloInput) {
    const elo = Math.round(clamp(
      Number.isFinite(eloInput) ? eloInput : loadAdaptive().elo,
      ADAPTIVE_MIN_ELO,
      ADAPTIVE_MAX_ELO
    ) / 10) * 10;
    const t = (elo - ADAPTIVE_MIN_ELO) / (ADAPTIVE_MAX_ELO - ADAPTIVE_MIN_ELO);
    const skill = Math.round(clamp(t * 20, 0, 20));
    const depth = Math.round(clamp(3 + t * 12, 3, 15));
    const movetime = Math.round(clamp(380 + t * 670, 380, 1050));
    const delayMin = Math.round(clamp(340 - t * 190, 150, 340));
    const delayMax = Math.round(clamp(600 - t * 300, 300, 600));
    return Object.freeze({
      id: 'adaptive',
      label: 'Adaptive (~' + elo + ')',
      elo,
      useLimit: elo >= 1320,
      skill,
      depth,
      movetime,
      delayMin,
      delayMax,
    });
  }

  function getAdaptiveState() {
    return loadAdaptive();
  }

  function seedAdaptiveElo(userElo) {
    const cur = loadAdaptive();
    if (cur.games > 0 || cur.seeded) return cur;
    const parsed = parseInt(userElo, 10);
    if (!Number.isFinite(parsed) || parsed < 200) return cur;
    cur.elo = Math.round(clamp(parsed, ADAPTIVE_MIN_ELO, ADAPTIVE_MAX_ELO) / 10) * 10;
    cur.seeded = true;
    return saveAdaptive(cur);
  }

  /* outcome: 'win' | 'draw' | 'loss' from the human player's perspective.
     meta (optional): { hintsUsed: number, takebacks: number, peeked: boolean } */
  function recordAdaptiveResult(outcome, meta) {
    const cur = loadAdaptive();
    const m = meta && typeof meta === 'object' ? meta : {};
    const prevElo = cur.elo;
    const hints = Number.isFinite(m.hintsUsed) && m.hintsUsed > 0 ? m.hintsUsed : 0;
    const undos = Number.isFinite(m.takebacks) && m.takebacks > 0 ? m.takebacks : 0;
    const peeked = Boolean(m.peeked);

    let score = outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
    if (outcome === 'win') cur.wins += 1;
    else if (outcome === 'draw') cur.draws += 1;
    else cur.losses += 1;

    // Trim upward Elo jump if the user relied on hints, takebacks, or eval peek
    const assistPenalty = hints * 0.14 + undos * 0.14 + (peeked ? 0.12 : 0);
    if (score > 0 && assistPenalty > 0) {
      score = Math.max(outcome === 'win' ? 0.5 : 0.25, score - assistPenalty);
    }

    const k = cur.games < 5 ? 80 : 44;
    const rawDelta = Math.round((k * (score - 0.5)) / 10) * 10;
    cur.games += 1;
    cur.seeded = true;
    cur.elo = Math.round(clamp(prevElo + rawDelta, ADAPTIVE_MIN_ELO, ADAPTIVE_MAX_ELO) / 10) * 10;
    const saved = saveAdaptive(cur);
    return { ...saved, prevElo, delta: saved.elo - prevElo };
  }

  function resetAdaptive(elo) {
    const next = { ...DEFAULT_ADAPTIVE };
    if (Number.isFinite(elo)) {
      next.elo = Math.round(clamp(elo, ADAPTIVE_MIN_ELO, ADAPTIVE_MAX_ELO) / 10) * 10;
    }
    return saveAdaptive(next);
  }

  const STATIC_PRESETS = Object.freeze([
    Object.freeze({ id: 'casual', label: 'Casual (~1000)', elo: 1000, useLimit: false, skill: 2, depth: 4, movetime: 400, delayMin: 350, delayMax: 650 }),
    Object.freeze({ id: 'club', label: 'Club (~1400)', elo: 1400, useLimit: true, skill: 7, depth: 8, movetime: 600, delayMin: 250, delayMax: 450 }),
    Object.freeze({ id: 'strong', label: 'Strong (~1800)', elo: 1800, useLimit: true, skill: 13, depth: 11, movetime: 800, delayMin: 200, delayMax: 380 }),
    Object.freeze({ id: 'master', label: 'Master (~2200)', elo: 2200, useLimit: true, skill: 18, depth: 14, movetime: 1000, delayMin: 150, delayMax: 300 }),
    Object.freeze({ id: 'max', label: 'Max Engine', elo: null, useLimit: false, skill: 20, depth: 16, movetime: 1200, delayMin: 80, delayMax: 160 }),
  ]);

  const PRESETS = Object.freeze([buildAdaptivePreset(), ...STATIC_PRESETS]);

  const PRESET_MAP = Object.freeze(PRESETS.reduce((acc, p) => {
    acc[p.id] = p;
    return acc;
  }, {}));

  function getPreset(presetId) {
    if (presetId === 'adaptive') return buildAdaptivePreset();
    return Object.prototype.hasOwnProperty.call(PRESET_MAP, presetId)
      ? PRESET_MAP[presetId]
      : null;
  }

  function parseInfoLine(line) {
    if (!line.startsWith('info ')) return null;
    const depthM = /\bdepth (\d+)\b/.exec(line);
    const scoreM = /\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?\b/.exec(line);
    const pvM = /\bpv (.+)$/.exec(line);
    if (!depthM || !scoreM || !pvM || scoreM[3]) return null;
    const mpvM = /\bmultipv (\d+)\b/.exec(line);
    const entry = {
      multipv: mpvM ? Number(mpvM[1]) : 1,
      depth: Number(depthM[1]),
      pv: pvM[1].trim().split(/\s+/),
    };
    if (scoreM[1] === 'cp') entry.cp = Number(scoreM[2]);
    else entry.mate = Number(scoreM[2]);
    return entry;
  }

  function parseOptionLine(line, caps) {
    const m = /^option name (.+?) type (\S+)(?:\s+(.*))?$/.exec(line);
    if (!m) return;
    const name = m[1];
    const type = m[2];
    const rest = m[3] || '';
    const minM = /\bmin (-?\d+)\b/.exec(rest);
    const maxM = /\bmax (-?\d+)\b/.exec(rest);

    if (name === 'Skill Level' && type === 'spin') {
      caps.skillLevel = true;
      if (minM) caps.skillMin = Number(minM[1]);
      if (maxM) caps.skillMax = Number(maxM[1]);
    } else if (name === 'UCI_LimitStrength' && type === 'check') {
      caps.limitStrength = true;
    } else if (name === 'UCI_Elo' && type === 'spin') {
      caps.uciElo = true;
      if (minM) caps.eloMin = Number(minM[1]);
      if (maxM) caps.eloMax = Number(maxM[1]);
    } else if (name === 'MultiPV' && type === 'spin') {
      caps.multiPV = true;
      if (maxM) caps.multiPVMax = Number(maxM[1]);
    }
  }

  function createWorkerTransport(url) {
    if (typeof Worker !== 'function') {
      throw new Error('PlayBot requires a Web Worker environment or opts.transportFactory');
    }
    const worker = new Worker(url);
    const transport = {
      onLine: null,
      onError: null,
      send(cmd) {
        worker.postMessage(cmd);
      },
      close() {
        worker.terminate();
      },
    };
    worker.onmessage = (event) => {
      if (transport.onLine && event && event.data != null) {
        transport.onLine(String(event.data));
      }
    };
    worker.onerror = (err) => {
      if (transport.onError) transport.onError(err);
    };
    return transport;
  }

  function create(opts) {
    opts = opts || {};
    const engineUrl = opts.engineUrl || DEFAULT_ENGINE_URL;
    const rng = typeof opts.random === 'function' ? opts.random : Math.random;
    const transportFactory = typeof opts.transportFactory === 'function'
      ? opts.transportFactory
      : createWorkerTransport;

    const initialPresetId = opts.preset && getPreset(opts.preset) ? opts.preset : 'adaptive';
    let activePreset = getPreset(initialPresetId);
    let currentMultiPV = 1;
    let disposed = false;
    let initPromise = null;
    let queue = Promise.resolve();
    let waiters = [];
    let activeJob = null;
    let activeDelay = null;
    const pendingTokens = new Set();
    let nextTokenId = 1;
    let caps = {
      skillLevel: false,
      skillMin: 0,
      skillMax: 20,
      limitStrength: false,
      uciElo: false,
      eloMin: null,
      eloMax: null,
      multiPV: false,
      multiPVMax: 1,
    };

    // Dedicated isolated transport; never shares Tempo's review analyzer engine.
    const transport = transportFactory(engineUrl);
    if (!transport || typeof transport.send !== 'function') {
      throw new Error('PlayBot transport must implement send(cmd)');
    }

    function send(cmd) {
      if (disposed) return;
      transport.send(cmd);
    }

    function resolveWaiters(line) {
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].test(line)) {
          const waiter = waiters.splice(i, 1)[0];
          waiter.resolve(line);
        }
      }
    }

    function waitFor(re) {
      if (disposed) return Promise.resolve(null);
      return new Promise((resolve) => {
        waiters.push({ test: (l) => re.test(l), resolve });
      });
    }

    function sendIsReady() {
      if (disposed) return Promise.resolve(null);
      const ready = waitFor(/^readyok\b/);
      send('isready');
      return ready;
    }

    function onLine(raw) {
      if (disposed) return;
      const line = String(raw).trim();
      if (!line) return;

      if (line.startsWith('option name ')) {
        parseOptionLine(line, caps);
      }

      resolveWaiters(line);

      const job = activeJob;
      if (!job) return;

      if (line.startsWith('info ')) {
        const entry = parseInfoLine(line);
        if (!entry) return;
        job.lines[entry.multipv - 1] = entry;
        if (job.onInfo && !job.token.aborted) {
          job.onInfo(job.lines.filter(Boolean));
        }
      } else if (line.startsWith('bestmove')) {
        activeJob = null;
        const m = /^bestmove\s+(\S+)/.exec(line);
        const rawMove = m ? m[1] : null;
        const uci = !rawMove || rawMove === '(none)' || rawMove === '0000' ? null : rawMove;
        job.resolve({ uci, lines: job.lines.filter(Boolean) });
      }
    }

    transport.onLine = onLine;

    function enqueue(fn) {
      const p = queue.then(fn);
      queue = p.catch(() => {});
      return p;
    }

    function applyPresetOptions(preset) {
      if (disposed) return;
      const canUseElo = preset.useLimit
        && caps.limitStrength
        && caps.uciElo
        && caps.eloMin != null
        && preset.elo != null
        && preset.elo >= caps.eloMin;

      if (canUseElo) {
        const eloVal = clamp(preset.elo, caps.eloMin, caps.eloMax);
        send('setoption name UCI_LimitStrength value true');
        send('setoption name UCI_Elo value ' + eloVal);
      } else {
        if (caps.limitStrength) {
          send('setoption name UCI_LimitStrength value false');
        }
        if (caps.skillLevel) {
          const skillVal = clamp(preset.skill, caps.skillMin, caps.skillMax);
          send('setoption name Skill Level value ' + skillVal);
        }
      }
    }

    function applyFullStrengthOptions(multipv) {
      if (disposed) return;
      if (caps.limitStrength) {
        send('setoption name UCI_LimitStrength value false');
      }
      if (caps.skillLevel) {
        send('setoption name Skill Level value ' + caps.skillMax);
      }
      if (caps.multiPV) {
        const mpv = clamp(multipv, 1, caps.multiPVMax);
        send('setoption name MultiPV value ' + mpv);
        currentMultiPV = mpv;
      }
    }

    function runSearch(command, token, onInfo) {
      if (disposed || token.aborted) {
        return Promise.resolve({ uci: null, lines: [] });
      }
      return new Promise((resolve) => {
        activeJob = { lines: [], onInfo, token, resolve };
        send(command);
      });
    }

    function waitHumanDelay(preset, elapsedMs, token) {
      if (disposed || token.aborted) return Promise.resolve();
      const lo = Math.max(0, preset.delayMin || 0);
      const hi = Math.max(lo, preset.delayMax || lo);
      const target = lo + Math.floor(rng() * (hi - lo + 1));
      const remaining = Math.max(0, target - Math.max(0, elapsedMs));
      if (remaining <= 0) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (activeDelay && activeDelay.timer === timer) activeDelay = null;
          resolve();
        }, remaining);
        activeDelay = { timer, resolve };
      });
    }

    function ensureInit() {
      if (disposed) return Promise.resolve(getCapabilities());
      if (initPromise) return initPromise;
      initPromise = enqueue(async () => {
        if (disposed) return getCapabilities();
        const uciOk = waitFor(/^uciok\b/);
        send('uci');
        await uciOk;
        if (disposed) return getCapabilities();
        if (activePreset.id === 'adaptive') activePreset = buildAdaptivePreset();
        applyPresetOptions(activePreset);
        await sendIsReady();
        return getCapabilities();
      });
      return initPromise;
    }

    function getCapabilities() {
      return Object.assign({}, caps);
    }

    function getActivePreset() {
      return Object.assign({}, activePreset.id === 'adaptive' ? buildAdaptivePreset() : activePreset);
    }

    function configure(presetId) {
      const preset = getPreset(presetId);
      if (!preset) {
        return Promise.reject(new Error('Unknown PlayBot preset: ' + String(presetId)));
      }
      if (disposed) return Promise.resolve(getActivePreset());
      activePreset = preset;
      return ensureInit().then(() => enqueue(async () => {
        if (disposed) return getActivePreset();
        applyPresetOptions(preset);
        await sendIsReady();
        return getActivePreset();
      }));
    }

    function newGame() {
      if (disposed) return Promise.resolve();
      return ensureInit().then(() => enqueue(async () => {
        if (disposed) return;
        if (activePreset.id === 'adaptive') {
          const latest = buildAdaptivePreset();
          if (latest.elo !== activePreset.elo) {
            activePreset = latest;
            applyPresetOptions(activePreset);
          }
        }
        send('ucinewgame');
        await sendIsReady();
      }));
    }

    function chooseMove(fen, moveOpts) {
      moveOpts = moveOpts || {};
      if (disposed) {
        return Promise.resolve({ uci: null, lines: [], aborted: true });
      }
      const token = { id: nextTokenId++, aborted: false, stopSent: false };
      pendingTokens.add(token);

      return ensureInit().then(() => enqueue(async () => {
        if (disposed || token.aborted) {
          return { uci: null, lines: [], aborted: true };
        }
        if (activePreset.id === 'adaptive') {
          const latest = buildAdaptivePreset();
          if (latest.elo !== activePreset.elo) {
            activePreset = latest;
            applyPresetOptions(activePreset);
          }
        }
        const preset = activePreset;
        if (caps.multiPV && currentMultiPV !== 1) {
          send('setoption name MultiPV value 1');
          currentMultiPV = 1;
          await sendIsReady();
          if (disposed || token.aborted) {
            return { uci: null, lines: [], aborted: true };
          }
        }

        const startMs = Date.now();
        send('position fen ' + fen);
        const searchRes = await runSearch(
          'go depth ' + preset.depth + ' movetime ' + preset.movetime,
          token,
          moveOpts.onInfo
        );

        if (disposed || token.aborted) {
          return { uci: null, lines: searchRes.lines, aborted: true };
        }

        if (searchRes.uci !== null) {
          await waitHumanDelay(preset, Date.now() - startMs, token);
          if (disposed || token.aborted) {
            return { uci: null, lines: searchRes.lines, aborted: true };
          }
        }

        return { uci: searchRes.uci, lines: searchRes.lines, aborted: false };
      })).finally(() => {
        pendingTokens.delete(token);
      });
    }

    function peekEval(fen, peekOpts) {
      peekOpts = peekOpts || {};
      const depth = peekOpts.depth != null ? peekOpts.depth : 14;
      const requestedMpv = peekOpts.multipv != null ? peekOpts.multipv : 2;

      if (disposed) {
        return Promise.resolve({ lines: [], aborted: true });
      }
      const token = { id: nextTokenId++, aborted: false, stopSent: false };
      pendingTokens.add(token);

      return ensureInit().then(() => enqueue(async () => {
        if (disposed || token.aborted) {
          return { lines: [], aborted: true };
        }
        const presetToRestore = activePreset.id === 'adaptive' ? buildAdaptivePreset() : activePreset;
        let searchRes = { uci: null, lines: [] };
        try {
          applyFullStrengthOptions(requestedMpv);
          await sendIsReady();
          if (disposed || token.aborted) {
            return { lines: [], aborted: true };
          }
          send('position fen ' + fen);
          searchRes = await runSearch('go depth ' + depth, token, peekOpts.onInfo);
        } finally {
          if (!disposed) {
            applyPresetOptions(presetToRestore);
            if (caps.multiPV) {
              send('setoption name MultiPV value 1');
              currentMultiPV = 1;
            }
            await sendIsReady();
          }
        }

        if (disposed || token.aborted) {
          return { lines: searchRes.lines, aborted: true };
        }
        return { lines: searchRes.lines, aborted: false };
      })).finally(() => {
        pendingTokens.delete(token);
      });
    }

    function stop() {
      for (const token of pendingTokens) {
        token.aborted = true;
      }
      if (activeDelay) {
        const delay = activeDelay;
        activeDelay = null;
        clearTimeout(delay.timer);
        delay.resolve();
      }
      if (activeJob && !activeJob.token.stopSent && !disposed) {
        activeJob.token.stopSent = true;
        send('stop');
      }
    }

    function dispose() {
      if (disposed) return;
      stop();
      disposed = true;

      const pendingWaiters = waiters;
      waiters = [];
      for (let i = 0; i < pendingWaiters.length; i++) {
        pendingWaiters[i].resolve(null);
      }

      if (activeJob) {
        const job = activeJob;
        activeJob = null;
        job.resolve({ uci: null, lines: job.lines.filter(Boolean) });
      }

      transport.onLine = null;
      if (typeof transport.close === 'function') transport.close();
      else if (typeof transport.terminate === 'function') transport.terminate();
    }

    return {
      init: ensureInit,
      getCapabilities,
      getPreset: getActivePreset,
      configure,
      newGame,
      chooseMove,
      peekEval,
      stop,
      dispose,
    };
  }

  return {
    ADAPTIVE_KEY,
    PRESETS,
    PRESET_MAP,
    getPreset,
    buildAdaptivePreset,
    getAdaptiveState,
    seedAdaptiveElo,
    recordAdaptiveResult,
    resetAdaptive,
    create,
  };
});
