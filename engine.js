/* UCI wrapper that works with any transport: a Web Worker in the browser or a child process in Node.
   transport = { send(cmd), onLine: function(line) }  (the engine sets onLine) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UciEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const INFO_RE = /^info .*?\bdepth (\d+).*?\bmultipv (\d+).*?\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?.*? pv (.+)$/;
  const NODES_RE = /\bnodes (\d+)\b/;
  const OPTION_RE = /^option name (.+?) type (\S+)(?: (.*))?$/;
  const DEFAULT_SINGLE_URL = 'stockfish/stockfish-19-lite-single.js';

  function parseOption(line) {
    const m = OPTION_RE.exec(line);
    if (!m) return null;
    const name = m[1].trim();
    const type = m[2];
    const rest = m[3] || '';
    const opt = { type };
    if (type === 'string') {
      const dm = /^default(?: (.*))?$/.exec(rest);
      if (dm) opt.default = dm[1] !== undefined ? dm[1] : '';
    } else if (type === 'check') {
      const dm = /\bdefault (true|false)\b/.exec(rest);
      if (dm) opt.default = dm[1] === 'true';
    } else if (type === 'spin') {
      const dm = /\bdefault (-?\d+)\b/.exec(rest);
      const minM = /\bmin (-?\d+)\b/.exec(rest);
      const maxM = /\bmax (-?\d+)\b/.exec(rest);
      if (dm) opt.default = +dm[1];
      if (minM) opt.min = +minM[1];
      if (maxM) opt.max = +maxM[1];
    } else if (type === 'combo') {
      const dm = /\bdefault (.*?)(?= var\b|$)/.exec(rest);
      if (dm) opt.default = dm[1].trim();
    } else if (rest) {
      const dm = /\bdefault (.*?)(?= (?:min|max|var)\b|$)/.exec(rest);
      const minM = /\bmin (-?\d+)\b/.exec(rest);
      const maxM = /\bmax (-?\d+)\b/.exec(rest);
      if (dm) opt.default = dm[1].trim();
      if (minM) opt.min = +minM[1];
      if (maxM) opt.max = +maxM[1];
    }
    return { name, opt };
  }

  function Engine(transport) {
    this.t = transport;
    this.multipv = 1;
    this.options = {};
    this.job = null;         // the search currently running
    this.queue = Promise.resolve();
    this.waiters = [];
    this._terminated = false;
    transport.onLine = (line) => this._line(line);
  }

  /* Return true only when cross-origin isolation and SharedArrayBuffer enable WASM threads. */
  Engine.supportsThreads = function () {
    return typeof self !== 'undefined' && !!self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
  };

  /* Select the multi-thread WASM URL only when crossOriginIsolated and multiUrl is provided. */
  Engine.pickEngineUrl = function (opts) {
    opts = opts || {};
    const singleUrl = opts.singleUrl !== undefined ? opts.singleUrl : DEFAULT_SINGLE_URL;
    const multiUrl = opts.multiUrl !== undefined ? opts.multiUrl : null;
    const isolated = opts.crossOriginIsolated !== undefined
      ? !!opts.crossOriginIsolated
      : (typeof self !== 'undefined' && !!self.crossOriginIsolated);
    return isolated && multiUrl ? multiUrl : singleUrl;
  };

  Engine.prototype._line = function (line) {
    line = String(line).trim();
    if (!line) return;
    if (line.startsWith('option name ')) {
      const parsed = parseOption(line);
      if (parsed) this.options[parsed.name] = parsed.opt;
    }
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      if (this.waiters[i].test(line)) { const w = this.waiters.splice(i, 1)[0]; w.resolve(line); }
    }
    const job = this.job;
    if (!job) return;
    if (line.startsWith('info ')) {
      const m = INFO_RE.exec(line);
      if (!m || m[5]) return;
      const entry = { multipv: +m[2], depth: +m[1], pv: m[6].split(' ') };
      if (m[3] === 'cp') entry.cp = +m[4]; else entry.mate = +m[4];
      const pvIdx = line.indexOf(' pv ');
      const nm = NODES_RE.exec(pvIdx >= 0 ? line.slice(0, pvIdx) : line);
      if (nm) entry.nodes = +nm[1];
      job.lines[entry.multipv - 1] = entry;
      if (job.onInfo) job.onInfo(job.lines.filter(Boolean));
    } else if (line.startsWith('bestmove')) {
      this.job = null;
      job.resolve(job.lines.filter(Boolean));
    }
  };

  Engine.prototype._wait = function (re) {
    return new Promise((resolve) => this.waiters.push({ test: (l) => re.test(l), resolve }));
  };

  Engine.prototype._findOptionName = function (name) {
    if (Object.prototype.hasOwnProperty.call(this.options, name)) return name;
    const lower = String(name).toLowerCase();
    const keys = Object.keys(this.options);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return keys[i];
    }
    return null;
  };

  Engine.prototype.init = function () {
    if (this._terminated) return Promise.resolve('');
    this.options = {};
    const ok = this._wait(/^uciok/);
    this.t.send('uci');
    return ok.then(() => {
      if (this._terminated) return '';
      const ready = this._wait(/^readyok/);
      this.t.send('isready');
      return ready;
    });
  };

  /* Send a UCI setoption command. Returns true if sent, false if skipped or terminated. */
  Engine.prototype.setOption = function (name, value) {
    if (this._terminated || !name) return false;
    let targetName = name;
    if (Object.keys(this.options).length > 0) {
      const matched = this._findOptionName(name);
      if (!matched) return false;
      targetName = matched;
    }
    if (value === undefined) this.t.send('setoption name ' + targetName);
    else this.t.send('setoption name ' + targetName + ' value ' + value);
    if (targetName.toLowerCase() === 'multipv' && value !== undefined && Number(value) > 0) {
      this.multipv = +value;
    }
    return true;
  };

  /* Search one position. opts: nodes, depth, movetime, multipv, onInfo(lines). Resolves with the lines (best first). */
  Engine.prototype.search = function (fen, opts) {
    opts = opts || {};
    const run = () => new Promise((resolve) => {
      if (this._terminated) { resolve([]); return; }
      const mpv = opts.multipv || 1;
      if (mpv !== this.multipv) { this.t.send('setoption name MultiPV value ' + mpv); this.multipv = mpv; }
      this.job = { lines: [], resolve, onInfo: opts.onInfo };
      this.t.send('position fen ' + fen);
      const go = ['go'];
      if (Number(opts.nodes) > 0) go.push('nodes', opts.nodes);
      if (Number(opts.depth) > 0) go.push('depth', opts.depth);
      if (Number(opts.movetime) > 0) go.push('movetime', opts.movetime);
      if (go.length === 1) go.push('infinite');
      this.t.send(go.join(' '));
    });
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  };

  /* Stop the running search; its promise still resolves with what was found. */
  Engine.prototype.stop = function () { if (this.job && !this._terminated) this.t.send('stop'); };

  Engine.prototype.newGame = function () { if (!this._terminated) this.t.send('ucinewgame'); };

  /* Stop any active search, unblock pending waiters/queue, and terminate the attached worker if present. */
  Engine.prototype.terminate = function () {
    if (this._terminated) return;
    this._terminated = true;
    const job = this.job;
    this.job = null;
    if (job) {
      try { if (this.t && typeof this.t.send === 'function') this.t.send('stop'); } catch (_) {}
      job.resolve(job.lines.filter(Boolean));
    }
    const waiters = this.waiters.splice(0, this.waiters.length);
    for (let i = 0; i < waiters.length; i++) waiters[i].resolve('');
    const worker = this.worker;
    this.worker = null;
    if (worker && typeof worker.terminate === 'function') worker.terminate();
  };

  return Engine;
});
