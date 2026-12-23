/* Clock & time-trouble analytics ([%clk] parser).
   Pure, dependency-free module: runs in the browser (window.ClockAnalysis) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ClockAnalysis = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TIME_TROUBLE_LABELS = { mistake: true, miss: true, blunder: true };
  const TIME_SINK_LABELS = { inaccuracy: true, mistake: true, miss: true, blunder: true };
  const HEADER_LINE_RE = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/;
  const CLK_TAG_RE = /\[%clk\s+([^\]]+?)\s*\]/i;

  function round1(val) {
    return Number(val.toFixed(1));
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /**
   * Parses a PGN TimeControl header value into { baseSec, incrementSec }.
   * Handles "base+inc", "base", correspondence ("1/86400"), "-", missing, etc.
   */
  function parseTimeControl(tc) {
    if (tc == null) return { baseSec: null, incrementSec: 0 };
    const s = String(tc).trim();
    if (!s || s === '-' || s === '?' || s.indexOf('/') !== -1) {
      return { baseSec: null, incrementSec: 0 };
    }
    const plusMatch = /^(\d+(?:\.\d+)?)\+(\d+(?:\.\d+)?)$/.exec(s);
    if (plusMatch) {
      const base = Number(plusMatch[1]);
      const inc = Number(plusMatch[2]);
      if (!Number.isFinite(base) || !Number.isFinite(inc) || base < 0 || inc < 0) {
        return { baseSec: null, incrementSec: 0 };
      }
      if (base === 0 && inc === 0) return { baseSec: null, incrementSec: 0 };
      return { baseSec: base, incrementSec: inc };
    }
    const singleMatch = /^(\d+(?:\.\d+)?)$/.exec(s);
    if (singleMatch) {
      const base = Number(singleMatch[1]);
      if (!Number.isFinite(base) || base <= 0) {
        return { baseSec: null, incrementSec: 0 };
      }
      return { baseSec: base, incrementSec: 0 };
    }
    return { baseSec: null, incrementSec: 0 };
  }

  /**
   * Parses a clock string ("H:MM:SS", "H:MM:SS.d", "M:SS", "M:SS.d") into seconds, or null.
   */
  function parseClkString(str) {
    if (str == null) return null;
    const s = String(str).trim();
    if (!s) return null;
    let m = /^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)$/.exec(s);
    if (m) {
      const hours = Number(m[1]);
      const mins = Number(m[2]);
      const secs = Number(m[3]);
      if (!Number.isFinite(hours) || !Number.isFinite(mins) || !Number.isFinite(secs)) return null;
      return Number((hours * 3600 + mins * 60 + secs).toFixed(3));
    }
    m = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(s);
    if (m) {
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      if (!Number.isFinite(mins) || !Number.isFinite(secs)) return null;
      return Number((mins * 60 + secs).toFixed(3));
    }
    return null;
  }

  function splitPgnHeadersAndBody(pgn) {
    const headers = {};
    if (pgn == null) return { headers, body: '' };
    const lines = String(pgn).replace(/\r\n?/g, '\n').split('\n');
    const bodyLines = [];
    let inHeaders = true;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (inHeaders) {
        const hm = HEADER_LINE_RE.exec(line);
        if (hm) {
          headers[hm[1]] = hm[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
          continue;
        }
        if (!line.trim()) continue;
        inHeaders = false;
      }
      bodyLines.push(line);
    }
    return { headers, body: bodyLines.join('\n') };
  }

  function isMoveToken(raw) {
    if (!raw) return false;
    if (/^\d+\.+$/.test(raw) || /^\.+$/.test(raw) || /^\$\d+$/.test(raw)) return false;
    if (raw === '1-0' || raw === '0-1' || raw === '1/2-1/2' || raw === '*') return false;
    if (/^e\.?p\.?$/i.test(raw)) return false;
    const cleaned = raw.replace(/^\d*\.+/, '').replace(/(?:\$\d+|[!?]+)+$/, '');
    if (!cleaned) return false;
    if (/^(?:O-O(?:-O)?|0-0(?:-0)?)[+#]?$/i.test(cleaned)) return true;
    if (/^[KQRBNP]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?$/.test(cleaned)) return true;
    if (/^[a-h][1-8][a-h][1-8][qrbnQRBN]?[+#]?$/.test(cleaned)) return true;
    return false;
  }

  /**
   * Extracts main-line [%clk ...] timestamps aligned to main-line plies (0..moveCount-1).
   * Strips PGN headers and arbitrarily nested variations (...) before aligning comments.
   * Respects comments {...} and line comments ;... so parens inside comments do not corrupt depth.
   */
  function extractMainlineClocks(pgn, moveCount) {
    const hasTarget = typeof moveCount === 'number' && Number.isFinite(moveCount) && moveCount >= 0;
    const target = hasTarget ? Math.floor(moveCount) : null;
    if (pgn == null || !String(pgn).trim()) {
      return target != null ? new Array(target).fill(null) : [];
    }

    const { body } = splitPgnHeadersAndBody(pgn);
    const clocks = [];
    const n = body.length;
    let i = 0;
    let depth = 0;

    while (i < n) {
      const ch = body[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\f' || ch === '\v') {
        i++;
        continue;
      }
      if (ch === '{') {
        const end = body.indexOf('}', i + 1);
        const closeIdx = end === -1 ? n : end;
        if (depth === 0 && clocks.length > 0 && clocks[clocks.length - 1] == null) {
          const comment = body.slice(i + 1, closeIdx);
          const cm = CLK_TAG_RE.exec(comment);
          if (cm) {
            const parsed = parseClkString(cm[1]);
            if (parsed != null) clocks[clocks.length - 1] = parsed;
          }
        }
        i = end === -1 ? n : closeIdx + 1;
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
        const token = body.slice(i, j);
        if (isMoveToken(token)) {
          clocks.push(null);
        }
      }
      i = j > i ? j : i + 1;
    }

    if (target != null) {
      if (clocks.length > target) return clocks.slice(0, target);
      while (clocks.length < target) clocks.push(null);
    }
    return clocks;
  }

  function avgOrNull(sum, count) {
    return count > 0 ? round1(sum / count) : null;
  }

  function maxOrNull(maxVal, count) {
    return count > 0 ? round1(maxVal) : null;
  }

  /**
   * Analyzes per-ply clock usage, time-trouble blunders, time sinks, and summary stats.
   */
  function analyze(pgn, game, results) {
    const parsed = splitPgnHeadersAndBody(pgn);
    const tcRaw = game && game.headers && game.headers.TimeControl != null
      ? game.headers.TimeControl
      : parsed.headers.TimeControl;
    const { baseSec, incrementSec } = parseTimeControl(tcRaw);

    const moves = game && Array.isArray(game.moves) ? game.moves : null;
    const resArr = Array.isArray(results) ? results : null;
    const moveCount = moves && moves.length > 0
      ? moves.length
      : (resArr && resArr.length > 0 ? resArr.length : undefined);

    const rawClocks = extractMainlineClocks(pgn, moveCount);
    const hasClocks = rawClocks.some((c) => c != null && Number.isFinite(c));
    if (!hasClocks) {
      return { hasClocks: false, baseSec, incrementSec, plies: [], summary: null };
    }

    const totalPlies = rawClocks.length;
    const lastClock = { w: null, b: null };
    const seenSide = { w: false, b: false };
    const plies = [];

    const tt = { w: 0, b: 0, total: 0 };
    const ts = { w: 0, b: 0, total: 0 };
    const sumSpent = { w: 0, b: 0, all: 0 };
    const countSpent = { w: 0, b: 0, all: 0 };
    const maxSpent = { w: 0, b: 0, all: 0 };

    const isRapidOrLonger = baseSec != null && baseSec >= 600;
    const sinkMinSec = isRapidOrLonger ? 60 : 25;

    for (let i = 0; i < totalPlies; i++) {
      const mv = moves && moves[i] ? moves[i] : null;
      const res = resArr && resArr[i] ? resArr[i] : null;
      const color = (mv && (mv.color === 'w' || mv.color === 'b'))
        ? mv.color
        : ((res && (res.color === 'w' || res.color === 'b')) ? res.color : (i % 2 === 0 ? 'w' : 'b'));
      const label = res && typeof res.label === 'string' ? res.label : null;

      let prevRemainingSec;
      if (!seenSide[color]) {
        prevRemainingSec = baseSec != null ? baseSec : null;
        seenSide[color] = true;
      } else {
        prevRemainingSec = lastClock[color];
      }

      const remainingSec = rawClocks[i] != null && Number.isFinite(rawClocks[i]) ? rawClocks[i] : null;
      const timeSpentSec = (prevRemainingSec != null && remainingSec != null)
        ? Math.max(0, round1(prevRemainingSec - remainingSec + incrementSec))
        : null;

      lastClock[color] = remainingSec;

      let flag = null;
      const inTimeTrouble = remainingSec != null && (
        remainingSec <= 30 ||
        (isRapidOrLonger && remainingSec <= baseSec * 0.10)
      );
      if (label && TIME_TROUBLE_LABELS[label] && inTimeTrouble) {
        flag = 'timeTrouble';
      } else if (label && TIME_SINK_LABELS[label] && timeSpentSec != null) {
        const refRemaining = prevRemainingSec != null
          ? prevRemainingSec
          : (remainingSec != null ? remainingSec + timeSpentSec : null);
        if (refRemaining != null && timeSpentSec >= sinkMinSec && timeSpentSec >= 0.20 * refRemaining) {
          flag = 'timeSink';
        }
      }

      if (flag === 'timeTrouble') {
        tt[color]++;
        tt.total++;
      } else if (flag === 'timeSink') {
        ts[color]++;
        ts.total++;
      }

      if (timeSpentSec != null) {
        sumSpent[color] += timeSpentSec;
        countSpent[color]++;
        if (countSpent[color] === 1 || timeSpentSec > maxSpent[color]) {
          maxSpent[color] = timeSpentSec;
        }
        sumSpent.all += timeSpentSec;
        countSpent.all++;
        if (countSpent.all === 1 || timeSpentSec > maxSpent.all) {
          maxSpent.all = timeSpentSec;
        }
      }

      plies.push({
        ply: i,
        color,
        prevRemainingSec,
        remainingSec,
        timeSpentSec,
        label,
        flag
      });
    }

    const summary = {
      timeTroubleBlunders: tt,
      timeSinks: ts,
      avgMoveTimeSec: {
        w: avgOrNull(sumSpent.w, countSpent.w),
        b: avgOrNull(sumSpent.b, countSpent.b),
        all: avgOrNull(sumSpent.all, countSpent.all)
      },
      maxSpentSec: {
        w: maxOrNull(maxSpent.w, countSpent.w),
        b: maxOrNull(maxSpent.b, countSpent.b),
        all: maxOrNull(maxSpent.all, countSpent.all)
      }
    };

    return { hasClocks: true, baseSec, incrementSec, plies, summary };
  }

  /**
   * Formats remaining clock seconds as "0:18", "9:42", or "1:02:05".
   * Uses ceiling for fractional positive seconds so 0.4s displays as "0:01".
   */
  function formatClk(sec) {
    if (sec == null || !Number.isFinite(sec)) return '';
    const clamped = Math.max(0, Number(sec.toFixed(3)));
    const total = Math.ceil(clamped);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return h + ':' + pad2(m) + ':' + pad2(s);
    return m + ':' + pad2(s);
  }

  /**
   * Formats elapsed move time as "6.4s", "28s", or "1m 12s".
   */
  function formatSpent(sec) {
    if (sec == null || !Number.isFinite(sec)) return '';
    const val = Math.max(0, round1(sec));
    const whole = Math.round(val);
    if (whole >= 60) {
      const m = Math.floor(whole / 60);
      const s = whole % 60;
      return s === 0 ? m + 'm' : m + 'm ' + s + 's';
    }
    if (val < 10 && val % 1 !== 0) {
      return val.toFixed(1) + 's';
    }
    return whole + 's';
  }

  /**
   * Returns a concise natural Dex coaching note for a flagged clock entry.
   */
  function dexNote(entry) {
    if (!entry || !entry.flag) return '';
    if (entry.flag === 'timeTrouble') {
      const rem = entry.remainingSec;
      const bucket = rem != null && Number.isFinite(rem)
        ? (rem <= 20 ? 20 : Math.max(5, Math.ceil(rem / 5) * 5))
        : 30;
      return 'Under ' + bucket + ' seconds on the clock—practical time pressure likely caused this slip.';
    }
    if (entry.flag === 'timeSink') {
      return 'Spent ' + formatSpent(entry.timeSpentSec) + ' here and still slipped—try narrowing to 2–3 candidate moves earlier.';
    }
    return '';
  }

  return {
    parseTimeControl,
    parseClkString,
    extractMainlineClocks,
    analyze,
    formatClk,
    formatSpent,
    dexNote
  };
});
