/* Move classification, accuracy, phase accuracy, and calibrated game rating.
   Pure UMD module: runs in both browser (window.ChessReview) and Node (module.exports).

   Mathematical specifications:
   - Win%: Lichess scalachess eval.scala (CP ceiling ±1000, k = -0.00368208, mates -> ±1000 cp).
   - Accuracy: Lichess lila AccuracyPercent.scala (+1 uncertainty bonus, sliding-window stdev
     volatility clamped [0.5, 12.0], 50/50 weighted + harmonic mean, independent per-phase slices).
   - Classification: Lichess Advice.scala error cutoffs (5% Inaccuracy / 10% Mistake / 15% Blunder)
     paired with Chess.com-style positive labels (Best / Excellent / Good / Great / Brilliant / Miss / Tricky).
   - Game Rating ("Plays like"): Zero-bias empirical accuracy-to-Elo ladder blended via Bayesian
     shrinkage with the game's Elo baseline and a bounded result adjustment. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ChessReview = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const SEE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  /* ---------- Lichess exact published constants & classification thresholds ---------- */
  const THRESHOLDS = {
    // Lichess scalachess eval.scala
    CP_CEILING: 1000,
    WIN_PCT_K: -0.00368208,

    // Lichess lila AccuracyPercent.scala
    ACC_A: 103.1668100711649,
    ACC_K: -0.04354415386753951,
    ACC_B: -3.166924740191411,
    ACC_UNCERTAINTY_BONUS: 1.0,
    VOLATILITY_MIN: 0.5,
    VOLATILITY_MAX: 12.0,
    HARMONIC_FLOOR: 1.0,

    // Positive tiers + Lichess Advice.scala error cutoffs (5% / 10% / 15%)
    BEST: 0.5,
    EXCELLENT: 2.0,
    GOOD: 5.0,
    INACCURACY: 10.0,
    MISTAKE: 15.0,

    // Conservative centipawn backstop ONLY for move labels in flat eval zones
    // (never alters Win% or Accuracy%; catches hanging a full minor piece / rook when already behind)
    FLAT_CPL_INACCURACY: 180,
    FLAT_CPL_MISTAKE: 320,
    FLAT_MIN_BEST_WIN: 4,
    FLAT_MAX_WIN_AFTER: 90,

    // Miss: opponent blundered, you had a winning reply (>= 75%), missed it, yet stayed playable (>= 45%)
    MISS_PREV_LOSS: 15,
    MISS_MIN_BEST_WIN: 75,
    MISS_DROP: 15,
    MISS_MIN_WIN_AFTER: 45,

    // Key move ("great"): only strong move or decisive turnaround
    GREAT_ONLY_MOVE_GAP: 18,
    GREAT_SECOND_MAX_WIN: 68,
    GREAT_MIN_WIN_AFTER: 45,
    GREAT_LOSING_MAX: 35,
    GREAT_RECOVER_MIN: 45,
    GREAT_EQUAL_MAX: 55,
    GREAT_WINNING_MIN: 70,
    GREAT_TURNAROUND_GAP: 10,

    // Brilliant (!!): strict legal SEE piece sacrifice
    BRILLIANT_MAX_DROP: 0.5,
    BRILLIANT_MIN_SAC: 2,
    BRILLIANT_MAX_WIN_BEFORE: 85,
    BRILLIANT_MIN_WIN_AFTER: 45,
  };

  /* ---------- evaluation helpers (Lichess scalachess eval.scala) ---------- */
  function winPct(cp) {
    if (!Number.isFinite(cp)) {
      return cp > 0
        ? winPct(THRESHOLDS.CP_CEILING)
        : cp < 0
          ? winPct(-THRESHOLDS.CP_CEILING)
          : 50;
    }
    const c = clamp(cp, -THRESHOLDS.CP_CEILING, THRESHOLDS.CP_CEILING);
    const chances = clamp(2 / (1 + Math.exp(THRESHOLDS.WIN_PCT_K * c)) - 1, -1, 1);
    return clamp(50 + 50 * chances, 0, 100);
  }

  const MATE_WIN_HIGH = winPct(THRESHOLDS.CP_CEILING);   // ~97.545%
  const MATE_WIN_LOW = winPct(-THRESHOLDS.CP_CEILING);   // ~2.455%

  function lineWin(line) {
    if (!line) return 50;
    if (line.mate != null) {
      return line.mate > 0 ? MATE_WIN_HIGH : line.mate < 0 ? MATE_WIN_LOW : 50;
    }
    return winPct(line.cp || 0);
  }

  function posWinWhite(p) {
    if (!p) return 50;
    if (p.over === "mate") return p.turn === "w" ? 0 : 100;
    if (p.over === "draw") return 50;
    const w = lineWin(p.lines && p.lines[0]);
    return p.turn === "w" ? w : 100 - w;
  }

  function posWinWhiteCapped(p) {
    if (!p) return 50;
    if (p.over === "mate") return p.turn === "w" ? MATE_WIN_LOW : MATE_WIN_HIGH;
    if (p.over === "draw") return 50;
    const w = lineWin(p.lines && p.lines[0]);
    return p.turn === "w" ? w : 100 - w;
  }

  function posEvalWhite(p) {
    if (!p) return { cp: 0 };
    if (p.over === "mate") return { over: p.turn === "w" ? "b" : "w" };
    if (p.over === "draw") return { over: "draw" };
    const l = p.lines && p.lines[0];
    if (!l) return { cp: 0 };
    const s = p.turn === "w" ? 1 : -1;
    return l.mate != null ? { mate: l.mate * s } : { cp: (l.cp || 0) * s };
  }

  function evalText(e) {
    if (!e) return "0.00";
    if (e.over)
      return e.over === "draw" ? "½-½" : e.over === "w" ? "1-0" : "0-1";
    if (e.mate != null)
      return (e.mate > 0 ? "+" : "-") + "M" + Math.abs(e.mate);
    const v = (e.cp || 0) / 100;
    return (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toFixed(2);
  }

  function moveAccuracy(winDrop) {
    if (!Number.isFinite(winDrop) || winDrop <= 0) return 100;
    const raw =
      THRESHOLDS.ACC_A * Math.exp(THRESHOLDS.ACC_K * winDrop) +
      THRESHOLDS.ACC_B +
      THRESHOLDS.ACC_UNCERTAINTY_BONUS;
    return clamp(raw, 0, 100);
  }

  /* ---------- FEN helpers ---------- */
  function material(fen) {
    let w = 0,
      b = 0,
      nonPawn = 0;
    for (const ch of String(fen || "").split(" ")[0]) {
      const lo = ch.toLowerCase(),
        v = PIECE_VAL[lo];
      if (!v) continue;
      if (ch === lo) b += v;
      else w += v;
      if (lo !== "p") nonPawn += v;
    }
    return { diff: w - b, nonPawn };
  }

  function epdKey(fen) {
    return String(fen || "").split(" ").slice(0, 3).join(" ");
  }

  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  function flipTurn(fen, color) {
    const parts = fen.split(" ");
    parts[1] = color;
    parts[3] = "-";
    return parts.join(" ");
  }

  /* ---------- game building ---------- */
  function splitPgn(text) {
    const headers = {},
      body = [];
    String(text)
      .replace(/\r/g, "")
      .split("\n")
      .forEach((line) => {
        const m = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/.exec(line);
        if (m) headers[m[1]] = m[2];
        else body.push(line);
      });
    let moves = body
      .join(" ")
      .replace(/\{[^}]*\}/g, " ")
      .replace(/;[^\n]*/g, " ")
      .replace(/\$\d+/g, " ");
    for (let i = 0; i < 6; i++) moves = moves.replace(/\([^()]*\)/g, " ");
    moves = moves
      .replace(/\d+\.(\.\.)?/g, (m) => m)
      .replace(/\s+/g, " ")
      .trim();
    return { headers, moves };
  }

  function buildGame(Chess, pgn) {
    const parts = splitPgn(pgn);
    const g = new Chess();
    if (!g.load_pgn(parts.moves, { sloppy: true })) return null;
    const headers = parts.headers;
    const hist = g.history({ verbose: true });
    if (!hist.length) return null;
    const replay = new Chess();
    const moves = [],
      pos = [];
    const snap = () => {
      const legal = replay.moves().length;
      return {
        fen: replay.fen(),
        turn: replay.turn(),
        legal,
        inCheck: replay.in_check(),
        over: legal === 0 ? (replay.in_check() ? "mate" : "draw") : null,
        lines: null,
      };
    };
    pos.push(snap());
    for (const h of hist) {
      replay.move(h.san, { sloppy: true });
      moves.push({
        san: h.san,
        uci: h.from + h.to + (h.promotion || ""),
        from: h.from,
        to: h.to,
        piece: h.piece,
        color: h.color,
        captured: h.captured,
        capture: /[ce]/.test(h.flags),
        promotion: h.promotion || null,
        flags: h.flags,
      });
      pos.push(snap());
    }
    return { headers, moves, pos };
  }

  /* ---------- Static Exchange Evaluation (SEE) for Brilliant (!!) ---------- */
  function seeRec(g, targetSq, depth) {
    if (depth > 16) return 0;
    const caps = g
      .moves({ verbose: true })
      .filter(
        (mv) => mv.to === targetSq && (mv.captured || /[ce]/.test(mv.flags)),
      );
    if (!caps.length) return 0;
    caps.sort((a, b) => {
      const va =
        (SEE_VAL[a.piece] || 0) -
        (a.promotion ? (SEE_VAL[a.promotion] || 0) - 1 : 0);
      const vb =
        (SEE_VAL[b.piece] || 0) -
        (b.promotion ? (SEE_VAL[b.promotion] || 0) - 1 : 0);
      return va - vb;
    });
    const best = caps[0];
    const capVal = PIECE_VAL[best.captured] || 0;
    const promoGain = best.promotion ? (PIECE_VAL[best.promotion] || 0) - 1 : 0;
    const gain = capVal + promoGain;
    g.move(best);
    const reply = seeRec(g, targetSq, depth + 1);
    g.undo();
    return Math.max(0, gain - reply);
  }

  function seeSquare(Chess, fen, targetSq) {
    if (!Chess || !fen || !targetSq) return 0;
    try {
      const g = new Chess(fen);
      const target = g.get(targetSq);
      if (!target || target.color === g.turn()) return 0;
      return seeRec(g, targetSq, 0);
    } catch (e) {
      return 0;
    }
  }

  function netSacrifice(Chess, fenBefore, line) {
    if (!Chess || !line || !line.pv || !line.pv.length) return 0;
    const sign = fenBefore.split(" ")[1] === "w" ? 1 : -1;
    const before = material(fenBefore).diff * sign;
    const g = new Chess(fenBefore);
    const states = [];
    const len = Math.min(line.pv.length, 10);
    for (let k = 0; k < len; k++) {
      const u = line.pv[k];
      const mv = g.move({
        from: u.slice(0, 2),
        to: u.slice(2, 4),
        promotion: u[4],
      });
      if (!mv) break;
      states.push({
        fen: g.fen(),
        capture: /[ce]/.test(mv.flags),
        byMover: k % 2 === 0,
      });
    }
    let idx = -1;
    for (let k = 0; k < states.length; k++) {
      if (
        states[k].byMover &&
        (k + 1 >= states.length || !states[k + 1].capture)
      ) {
        idx = k;
        break;
      }
    }
    if (idx < 0) {
      for (let k = states.length - 1; k >= 0; k--) {
        if (states[k].byMover) {
          idx = k;
          break;
        }
      }
    }
    if (idx < 0) return 0;
    return before - material(states[idx].fen).diff * sign;
  }

  function offeredLoss(Chess, fenBefore, fenAfter) {
    if (!Chess || !fenAfter) return 0;
    try {
      const g = new Chess(fenAfter);
      const attacked = new Set();
      for (const mv of g.moves({ verbose: true })) {
        if (mv.captured && mv.captured !== "p") attacked.add(mv.to);
      }
      let best = 0;
      for (const sq of attacked) {
        const v = seeSquare(Chess, fenAfter, sq);
        if (v > best) best = v;
      }
      return best;
    } catch (e) {
      return 0;
    }
  }

  function isActiveTacticalMove(Chess, fenAfter, q, m) {
    if (!m) return false;
    if ((q && q.inCheck) || m.capture || m.promotion) return true;
    try {
      const g = new Chess(flipTurn(fenAfter, m.color));
      for (const mv of g.moves({ square: m.to, verbose: true })) {
        if (!mv.captured) continue;
        if (mv.captured === "k" || (PIECE_VAL[mv.captured] || 0) >= 3)
          return true;
      }
    } catch (e) {}
    return false;
  }

  function canPieceEscape(Chess, fenBefore, sq) {
    try {
      const g = new Chess(fenBefore);
      for (const mv of g.moves({ square: sq, verbose: true })) {
        const capVal = mv.captured ? PIECE_VAL[mv.captured] || 0 : 0;
        g.move(mv);
        const lossAfter = seeSquare(Chess, g.fen(), mv.to) - capVal;
        g.undo();
        if (lossAfter < THRESHOLDS.BRILLIANT_MIN_SAC) return true;
      }
    } catch (e) {}
    return false;
  }

  function evaluateSacrifice(Chess, fenBefore, fenAfter, p, q, m, playedLine) {
    if (!Chess || !m || m.piece === "k") return 0;
    const wasInCheck = !!(p && p.inCheck);

    if (m.piece !== "p") {
      const seeOnTo = seeSquare(Chess, fenAfter, m.to);
      const capturedVal = m.captured ? PIECE_VAL[m.captured] || 0 : 0;
      const promoGain = m.promotion ? (PIECE_VAL[m.promotion] || 0) - 1 : 0;
      const netSacOnTo = seeOnTo - capturedVal - promoGain;
      if (netSacOnTo >= THRESHOLDS.BRILLIANT_MIN_SAC) {
        return netSacOnTo;
      }
    }

    if (wasInCheck || !isActiveTacticalMove(Chess, fenAfter, q, m)) return 0;

    try {
      const gAfter = new Chess(fenAfter);
      const oppTurn = gAfter.turn();
      const targets = new Set();
      for (const mv of gAfter.moves({ verbose: true })) {
        if (mv.to !== m.to && mv.captured && mv.captured !== "p") {
          targets.add(mv.to);
        }
      }
      if (!targets.size) return 0;

      const flippedBefore = flipTurn(fenBefore, oppTurn);
      let bestSac = 0;

      for (const sq of targets) {
        const afterLoss = seeSquare(Chess, fenAfter, sq);
        if (afterLoss < THRESHOLDS.BRILLIANT_MIN_SAC) continue;

        const beforeLoss = seeSquare(Chess, flippedBefore, sq);
        if (beforeLoss < THRESHOLDS.BRILLIANT_MIN_SAC) {
          if (afterLoss > bestSac) bestSac = afterLoss;
        } else if (canPieceEscape(Chess, fenBefore, sq)) {
          const pvSac = playedLine
            ? netSacrifice(Chess, fenBefore, playedLine)
            : afterLoss;
          if (pvSac >= THRESHOLDS.BRILLIANT_MIN_SAC && afterLoss > bestSac) {
            bestSac = afterLoss;
          }
        }
      }
      return bestSac;
    } catch (e) {
      return 0;
    }
  }

  function hasCandidateSacrifice(
    Chess,
    fenBefore,
    fenAfter,
    p,
    q,
    m,
    playedLine,
  ) {
    return (
      evaluateSacrifice(Chess, fenBefore, fenAfter, p, q, m, playedLine) >=
      THRESHOLDS.BRILLIANT_MIN_SAC
    );
  }

  /* ---------- move classification ---------- */
  const LABELS = [
    "brilliant",
    "great",
    "tricky",
    "best",
    "excellent",
    "good",
    "book",
    "forced",
    "inaccuracy",
    "mistake",
    "miss",
    "blunder",
  ];

  function classify(Chess, game, book) {
    const { moves, pos } = game;
    const out = [];
    let prevLoss = 0;
    let prevLabel = null;

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i],
        p = pos[i],
        q = pos[i + 1];
      const lines = p.lines || [];
      const bestLine = lines[0];
      const wpBest = lineWin(bestLine);
      const exactPlayedLine =
        lines.find((l) => l.pv && l.pv[0] === m.uci) || null;
      const playedLine =
        exactPlayedLine ||
        (q.lines && q.lines[0] && Array.isArray(q.lines[0].pv)
          ? { pv: [m.uci].concat(q.lines[0].pv), _synthetic: true }
          : null);

      let wpAfter;
      if (q.over === "mate") wpAfter = MATE_WIN_HIGH;
      else if (q.over === "draw") wpAfter = 50;
      else if (exactPlayedLine) wpAfter = lineWin(exactPlayedLine);
      else wpAfter = 100 - lineWin(q.lines && q.lines[0]);

      const wasBook = i === 0 || out[i - 1].label === "book";
      const isBook = !!(wasBook && book && book.has(hash(epdKey(q.fen))));
      const isForced = !isBook && (p.legal === 1 || p.forced === true);
      const isTop = !!(bestLine && bestLine.pv && bestLine.pv[0] === m.uci);
      const wpSecond = lines.length >= 2 ? lineWin(lines[1]) : null;
      const pvGap = wpSecond != null ? Math.max(0, wpBest - wpSecond) : 0;

      // Forced mate sequence tracking (Lichess Advice.scala rules)
      const bestMateDist =
        bestLine && bestLine.mate != null && bestLine.mate > 0
          ? bestLine.mate
          : null;
      let afterMateDist = null;
      if (q.over === "mate") afterMateDist = 0;
      else if (
        exactPlayedLine &&
        exactPlayedLine.mate != null &&
        exactPlayedLine.mate > 0
      )
        afterMateDist = exactPlayedLine.mate;
      else if (
        q.lines &&
        q.lines[0] &&
        q.lines[0].mate != null &&
        q.lines[0].mate < 0
      )
        afterMateDist = Math.abs(q.lines[0].mate) + 1;
      const slowerMate = bestMateDist != null && afterMateDist != null;
      const droppedMate = bestMateDist != null && afterMateDist == null;

      let winDrop;
      if (isBook || isForced || isTop) winDrop = 0;
      else if (slowerMate)
        winDrop = Math.min(
          1.5,
          Math.max(0, (afterMateDist - bestMateDist) * 0.25),
        );
      else winDrop = Math.max(0, wpBest - wpAfter);

      const bestAlreadyMated = !!(
        bestLine &&
        bestLine.mate != null &&
        bestLine.mate < 0
      );
      const allowsMate =
        !isBook &&
        !isForced &&
        !isTop &&
        !slowerMate &&
        !q.over &&
        !bestAlreadyMated &&
        wpBest >= 15 &&
        ((exactPlayedLine &&
          exactPlayedLine.mate != null &&
          exactPlayedLine.mate < 0) ||
          (q.lines &&
            q.lines[0] &&
            q.lines[0].mate != null &&
            q.lines[0].mate > 0));

      let cpl = null;
      if (!isBook && !isForced) {
        const bestHasMate = !!(bestLine && bestLine.mate != null);
        const replyLine =
          !exactPlayedLine && q.lines && q.lines[0] ? q.lines[0] : null;
        const afterHasMate = !!(
          q.over === "mate" ||
          (exactPlayedLine && exactPlayedLine.mate != null) ||
          (replyLine && replyLine.mate != null)
        );
        if (!bestHasMate && !afterHasMate && bestLine) {
          if (isTop) cpl = 0;
          else if (exactPlayedLine || replyLine || q.over === "draw") {
            const bestCp = clamp(
              bestLine.cp || 0,
              -THRESHOLDS.CP_CEILING,
              THRESHOLDS.CP_CEILING,
            );
            const afterCp = clamp(
              exactPlayedLine
                ? exactPlayedLine.cp || 0
                : q.over === "draw"
                  ? 0
                  : -(replyLine.cp || 0),
              -THRESHOLDS.CP_CEILING,
              THRESHOLDS.CP_CEILING,
            );
            cpl = clamp(Math.max(0, bestCp - afterCp), 0, 1000);
          }
        }
      }

      let label;
      let why = "";
      const prev = i > 0 ? out[i - 1] : null;
      const prevMove = moves[i - 1];
      const recapture = !!(
        prevMove &&
        prevMove.capture &&
        prevMove.to === m.to &&
        m.capture
      );
      const notForced = !(p.legal != null && p.legal < 2) && !p.forced;

      if (isBook) {
        label = "book";
      } else if (isForced) {
        label = "forced";
      } else {
        if (isTop || winDrop <= THRESHOLDS.BEST) label = "best";
        else if (allowsMate) label = "blunder";
        else if (droppedMate) {
          // Lichess Advice.scala: throwing forced mate while staying clearly winning is Mistake/Inaccuracy, not Blunder
          if (wpAfter < 65) label = "blunder";
          else if (wpAfter < 85) label = "mistake";
          else label = winDrop >= THRESHOLDS.GOOD ? "inaccuracy" : "good";
        } else if (winDrop <= THRESHOLDS.EXCELLENT) label = "excellent";
        else if (winDrop <= THRESHOLDS.GOOD) label = "good";
        else if (winDrop <= THRESHOLDS.INACCURACY) label = "inaccuracy";
        else if (winDrop <= THRESHOLDS.MISTAKE) label = "mistake";
        else label = "blunder";

        // Conservative centipawn backstop for labels only when Win% sigmoid flattens
        if (
          !allowsMate &&
          !droppedMate &&
          !isTop &&
          !slowerMate &&
          cpl != null &&
          wpBest >= THRESHOLDS.FLAT_MIN_BEST_WIN &&
          wpAfter < THRESHOLDS.FLAT_MAX_WIN_AFTER
        ) {
          if (
            cpl >= THRESHOLDS.FLAT_CPL_MISTAKE &&
            (label === "best" ||
              label === "excellent" ||
              label === "good" ||
              label === "inaccuracy")
          ) {
            label = "mistake";
          } else if (
            cpl >= THRESHOLDS.FLAT_CPL_INACCURACY &&
            (label === "best" || label === "excellent" || label === "good")
          ) {
            label = "inaccuracy";
          }
        }

        // Miss: opponent blundered, you had a winning reply (>= 75%), missed it, yet stayed playable (>= 45%)
        const oppBlundered = !!(
          prev &&
          prev.color !== m.color &&
          (prev.label === "blunder" || prev.loss >= THRESHOLDS.MISS_PREV_LOSS)
        );
        if (
          !allowsMate &&
          (label === "inaccuracy" ||
            label === "mistake" ||
            label === "blunder") &&
          oppBlundered &&
          wpBest >= THRESHOLDS.MISS_MIN_BEST_WIN &&
          wpAfter >= THRESHOLDS.MISS_MIN_WIN_AFTER &&
          wpBest - wpAfter >= THRESHOLDS.MISS_DROP
        ) {
          label = "miss";
        }

        if (!allowsMate) {
                    const matDiff = material(p.fen).diff * (m.color === "w" ? 1 : -1);
          const notAlreadyWon =
            wpSecond != null
              ? wpSecond < THRESHOLDS.BRILLIANT_MAX_WIN_BEFORE
              : wpBest < THRESHOLDS.BRILLIANT_MAX_WIN_BEFORE ||
                (bestMateDist != null && matDiff <= 2);

          const brilliantEligible =
            m.piece !== "k" &&
            notForced &&
            !q.over &&
            notAlreadyWon &&
            wpAfter >= THRESHOLDS.BRILLIANT_MIN_WIN_AFTER &&
            (isTop || winDrop <= THRESHOLDS.BRILLIANT_MAX_DROP);


          let isBrilliant = false;
          if (brilliantEligible) {
            const sac = evaluateSacrifice(
              Chess,
              p.fen,
              q.fen,
              p,
              q,
              m,
              playedLine,
            );
            if (sac >= THRESHOLDS.BRILLIANT_MIN_SAC) {
              label = "brilliant";
              why = "sacrifice " + sac;
              isBrilliant = true;
            }
          }

          if (
            !isBrilliant &&
            !recapture &&
            notForced &&
            (isTop || winDrop <= THRESHOLDS.BEST) &&
            wpAfter >= THRESHOLDS.GREAT_MIN_WIN_AFTER
          ) {
            const onlyStrongMove =
              lines.length > 1 &&
              !q.over &&
              pvGap >= THRESHOLDS.GREAT_ONLY_MOVE_GAP &&
              wpSecond <= THRESHOLDS.GREAT_SECOND_MAX_WIN;
            const prevUsable =
              prev &&
              prev.color !== m.color &&
              !prev.isBook &&
              prev.label !== "forced";
            const prevMyWinBefore = prevUsable ? 100 - prev.wpBest : null;
            const turnaround =
              prevMyWinBefore != null &&
              lines.length > 1 &&
              pvGap >= THRESHOLDS.GREAT_TURNAROUND_GAP &&
              wpSecond <= THRESHOLDS.GREAT_SECOND_MAX_WIN &&
              ((prevMyWinBefore <= THRESHOLDS.GREAT_LOSING_MAX &&
                wpAfter >= THRESHOLDS.GREAT_RECOVER_MIN) ||
                (prevMyWinBefore <= THRESHOLDS.GREAT_EQUAL_MAX &&
                  wpAfter >= THRESHOLDS.GREAT_WINNING_MIN));
            if (onlyStrongMove) {
              label = "great";
              why = "only move";
            } else if (turnaround) {
              label = "great";
              why = "turnaround";
            }
          } else if (
            !isBrilliant &&
            label !== "miss" &&
            winDrop > THRESHOLDS.EXCELLENT &&
            winDrop <= THRESHOLDS.INACCURACY &&
            !q.over
          ) {
            const threat =
              q.inCheck || m.capture || offeredLoss(Chess, p.fen, q.fen) >= 1;
            if (
              !recapture &&
              threat &&
              q.legal >= 3 &&
              q.lines &&
              q.lines.length > 1 &&
              wpAfter >= 35 &&
              lineWin(q.lines[0]) - lineWin(q.lines[1]) >= 25 &&
              100 - lineWin(q.lines[0]) <= wpAfter + 5
            ) {
              label = "tricky";
              why = "sets a problem";
            }
          }
        }
      }

      // Exact Lichess AccuracyPercent.scala per-move score (Win% drop only)
      const acc =
        isBook || isForced || isTop || winDrop <= 0 ? 100 : moveAccuracy(winDrop);

      const contested = wpBest >= 15 && wpBest <= 85;
      const sharpChoice =
        !recapture && lines.length >= 2 && pvGap >= 10 && contested;
      const majorSwing =
        (winDrop >= THRESHOLDS.INACCURACY || allowsMate) &&
        wpBest >= 15 &&
        wpAfter < THRESHOLDS.FLAT_MAX_WIN_AFTER;
      const critical =
        !isBook && !isForced && !p.over && !q.over && (sharpChoice || majorSwing);

      out.push({
        ply: i,
        color: m.color,
        label,
        loss: winDrop,
        winDrop,
        why,
        acc,
        wpBest,
        wpAfter,
        best: (bestLine && bestLine.pv && bestLine.pv[0]) || m.uci,
        bestIsPlayed: isTop,
        eval: posEvalWhite(q),
        isBook,
        critical,
        pvGap,
        cpl,
        prevLoss,
        prevLabel,
      });
      prevLoss = winDrop;
      prevLabel = label;
    }
    return out;
  }

  /* ---------- Lichess exact accuracy aggregation (AccuracyPercent.scala) ---------- */
  function stdev(a) {
    if (!a || !a.length) return 0;
    const mean = a.reduce((s, x) => s + x, 0) / a.length;
    return Math.sqrt(
      a.reduce((s, x) => s + (x - mean) * (x - mean), 0) / a.length,
    );
  }

  function buildVolatilityWeights(moveCount, winsWhite) {
    if (!moveCount || !Array.isArray(winsWhite) || !winsWhite.length) return [];
    const size = clamp(Math.floor(moveCount / 10), 2, 8);
    const windows = [];
    const lead = Math.max(0, Math.min(size, winsWhite.length) - 2);
    for (let i = 0; i < lead && windows.length < moveCount; i++) {
      windows.push(winsWhite.slice(0, size));
    }
    for (
      let i = 0;
      i + size <= winsWhite.length && windows.length < moveCount;
      i++
    ) {
      windows.push(winsWhite.slice(i, i + size));
    }
    while (windows.length < moveCount) {
      windows.push(winsWhite.slice(-size));
    }
    return windows.map((winSlice) =>
      clamp(stdev(winSlice), THRESHOLDS.VOLATILITY_MIN, THRESHOLDS.VOLATILITY_MAX),
    );
  }

  function aggregateColorAccuracy(color, sliceResults, sliceWeights) {
    let sw = 0,
      sa = 0,
      inv = 0,
      c = 0;
    for (let i = 0; i < sliceResults.length; i++) {
      const r = sliceResults[i];
      if (!r || r.color !== color) continue;
      const w = sliceWeights[i] != null ? sliceWeights[i] : 1.0;
      const a = Number.isFinite(r.acc) ? clamp(r.acc, 0, 100) : 0;
      sw += w;
      sa += a * w;
      inv += 1 / Math.max(a, THRESHOLDS.HARMONIC_FLOOR);
      c++;
    }
    if (!c || sw === 0 || inv === 0) return null;
    const weightedMean = sa / sw;
    const harmonicMean = c / inv;
    return clamp((weightedMean + harmonicMean) / 2, 0, 100);
  }

  function accuracyFor(color, results, winsWhite) {
    if (!Array.isArray(results) || !results.length) return null;
    if (!Array.isArray(winsWhite) || !winsWhite.length) return null;
    const weights = buildVolatilityWeights(results.length, winsWhite);
    return aggregateColorAccuracy(color, results, weights);
  }

  // Independent per-phase accuracy matching Lichess phaseAccuracies()
  function phaseAccuracyFor(color, results, winsCapped, startPly, endPly) {
    const start = Math.max(0, startPly);
    const end = Math.min(results.length, endPly);
    if (end <= start) return null;
    const sliceResults = results.slice(start, end);
    const sliceWins = winsCapped.slice(start, Math.min(winsCapped.length, end + 1));
    const sliceWeights = buildVolatilityWeights(sliceResults.length, sliceWins);
    return aggregateColorAccuracy(color, sliceResults, sliceWeights);
  }

  function criticalAccuracyFor(color, results) {
    if (!Array.isArray(results) || !results.length)
      return { accuracy: null, count: 0 };
    let sum = 0,
      count = 0;
    for (const r of results) {
      if (r.color !== color || !r.critical) continue;
      sum += Number.isFinite(r.acc) ? clamp(r.acc, 0, 100) : 0;
      count++;
    }
    return { accuracy: count ? clamp(sum / count, 0, 100) : null, count };
  }

  function computeAcpl(color, results) {
    if (!Array.isArray(results) || !results.length) return null;
    let sum = 0,
      count = 0;
    for (const r of results) {
      if (r.color !== color || r.cpl == null || !Number.isFinite(r.cpl))
        continue;
      sum += clamp(r.cpl, 0, 1000);
      count++;
    }
    return count ? sum / count : null;
  }

  /* ---------- Calibrated Estimated Game Rating ("Plays like") ----------
     Empirical accuracy-by-rating ladder calibrated across Lichess & Chess.com rapid/classical data
     (Kaufman rapid study + Lichess full-game harmonic+volatility benchmarks + WCC grandmaster range).
     expectedAccForElo() and eloFromAccuracy() are exact mathematical inverses -> zero bias on average. */
  const RATING_LADDER = [
    [400, 62.0],
    [800, 68.5],
    [1000, 72.0],
    [1200, 75.0],
    [1400, 78.0],
    [1600, 80.5],
    [1800, 83.0],
    [2000, 85.5],
    [2200, 88.0],
    [2400, 90.5],
    [2600, 93.5],
    [2800, 96.5],
    [3000, 98.5],
  ];

  function expectedAccForElo(elo) {
    if (!Number.isFinite(elo)) return 80.5;
    if (elo <= RATING_LADDER[0][0]) return RATING_LADDER[0][1];
    const last = RATING_LADDER[RATING_LADDER.length - 1];
    if (elo >= last[0]) return last[1];
    for (let i = 0; i < RATING_LADDER.length - 1; i++) {
      const [e0, a0] = RATING_LADDER[i];
      const [e1, a1] = RATING_LADDER[i + 1];
      if (elo >= e0 && elo <= e1) {
        return a0 + ((elo - e0) / (e1 - e0)) * (a1 - a0);
      }
    }
    return 80.5;
  }

  function eloFromAccuracy(acc) {
    if (!Number.isFinite(acc)) return 1500;
    const a = clamp(acc, 0, 100);
    if (a <= RATING_LADDER[0][1]) {
      return clamp(400 - (RATING_LADDER[0][1] - a) * 14, 200, 400);
    }
    const last = RATING_LADDER[RATING_LADDER.length - 1];
    if (a >= last[1]) {
      return clamp(3000 + (a - last[1]) * 66, 3000, 3100);
    }
    for (let i = 0; i < RATING_LADDER.length - 1; i++) {
      const [e0, a0] = RATING_LADDER[i];
      const [e1, a1] = RATING_LADDER[i + 1];
      if (a >= a0 && a <= a1) {
        return e0 + ((a - a0) / (a1 - a0)) * (e1 - e0);
      }
    }
    return 1500;
  }

  function ratingFromAccuracy(acc) {
    if (acc == null || !Number.isFinite(acc)) return null;
    return Math.round(clamp(eloFromAccuracy(acc), 200, 3100) / 10) * 10;
  }

  function parseElo(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n >= 200 ? n : null;
  }

    function estimateRating(opts) {
    const o = opts || {};
    const accuracy = Number.isFinite(o.accuracy)
      ? clamp(o.accuracy, 0, 100)
      : null;
    const acpl = Number.isFinite(o.acpl) ? Math.max(0, o.acpl) : null;
    const nonBookMoves = Number.isFinite(o.nonBookMoves)
      ? Math.max(0, o.nonBookMoves)
      : 0;
    const effMoves = Number.isFinite(o.gameNonBookMoves)
      ? Math.max(0, o.gameNonBookMoves)
      : nonBookMoves;
    const wElo = parseElo(o.whiteElo);
    const bElo = parseElo(o.blackElo);

    if (accuracy == null && acpl == null)
      return { rating: null, anchored: false };

    const damp = clamp(effMoves / 16, 0.35, 1.0);
    const perfFromAcc =
      accuracy != null
        ? eloFromAccuracy(accuracy)
        : clamp(3050 * Math.exp(-0.0115 * acpl), 250, 3000);

    // Anchored mode: strictly monotonic in accuracy relative to the game's Elo baseline.
    // No win/loss or color swing -> higher accuracy in the same game ALWAYS rates higher.
    if (wElo != null || bElo != null) {
      const baseline =
        wElo != null && bElo != null
          ? (wElo + bElo) / 2
          : wElo != null
            ? wElo
            : bElo;

      const wAcc = 0.65 * damp;
      const offset = clamp(
        Math.round(wAcc * (perfFromAcc - baseline)),
        -650,
        750,
      );
      const rating = Math.round(clamp(baseline + offset, 200, 3100) / 10) * 10;
      return { rating, anchored: true };
    }

    // Unanchored mode (PGNs without Elo headers)
    const damped = 1500 + (perfFromAcc - 1500) * Math.max(0.5, damp);
    const rating = Math.round(clamp(damped, 200, 3100) / 10) * 10;
    return { rating, anchored: false };
  }


  /* ---------- Game phase division (Lichess scalachess Divider.scala) ---------- */
  function mixedness(rows) {
    const grid = rows.map((r) => {
      const o = [];
      for (const ch of r) {
        if (/\d/.test(ch)) for (let k = 0; k < +ch; k++) o.push(0);
        else o.push(ch === ch.toUpperCase() ? 1 : -1);
      }
      return o;
    });
    const at = (rank, file) => grid[8 - rank][file];
    const score = (y, w, b) => {
      if (w === 0)
        return b === 1
          ? 1 + y
          : b === 2
            ? y < 6
              ? 2 + (6 - y)
              : 0
            : b === 3 || b === 4
              ? y < 7
                ? 3 + (7 - y)
                : 0
              : 0;
      if (w === 1)
        return b === 0
          ? 1 + (8 - y)
          : b === 1
            ? 5 + Math.abs(4 - y)
            : b === 2
              ? 4 + (7 - y)
              : b === 3
                ? 5 + (7 - y)
                : 0;
      if (w === 2)
        return b === 0
          ? y > 2
            ? 2 + (y - 2)
            : 0
          : b === 1
            ? 4 + (y - 1)
            : b === 2
              ? 7
              : 0;
      if (w === 3)
        return b === 0 ? (y > 1 ? 3 + (y - 1) : 0) : b === 1 ? 5 + (y - 1) : 0;
      if (w === 4) return b === 0 ? (y > 1 ? 3 + (y - 1) : 0) : 0;
      return 0;
    };
    let total = 0;
    for (let y = 1; y <= 7; y++) {
      for (let x = 0; x < 7; x++) {
        let w = 0,
          b = 0;
        for (const [dr, df] of [
          [0, 0],
          [0, 1],
          [1, 0],
          [1, 1],
        ]) {
          const v = at(y + dr, x + df);
          if (v === 1) w++;
          else if (v === -1) b++;
        }
        total += score(y, w, b);
      }
    }
    return total;
  }

  function dividePhases(game, results) {
    const n = game.pos.length;
    let mid = -1,
      end = -1;
    for (let k = 0; k < n; k++) {
      const rows = game.pos[k].fen.split(" ")[0].split("/");
      const mm = (rows.join("").match(/[qrbnQRBN]/g) || []).length;
      if (mid < 0) {
        const sparse =
          (rows[7].match(/[A-Z]/g) || []).length < 4 ||
          (rows[0].match(/[a-z]/g) || []).length < 4;
        if (mm <= 10 || sparse || mixedness(rows) > 150) mid = k;
      }
      if (mid >= 0 && mm <= 6) {
        end = k;
        break;
      }
    }
    if (end < 0) end = n;
    if (mid < 0 || mid >= end) mid = Math.min(mid < 0 ? n : mid, end);
    let lastBook = -1;
    results.forEach((r) => {
      if (r.isBook) lastBook = r.ply;
    });
    mid = Math.min(Math.max(mid, lastBook + 1), end);
    return { mid, end };
  }

  /* ---------- game summary ---------- */
  function summarize(game, results) {
    const wins = game.pos.map(posWinWhite);
    const winsCapped = game.pos.map(posWinWhiteCapped);
    const weights =
      results.length && winsCapped.length
        ? buildVolatilityWeights(results.length, winsCapped)
        : [];
    const ph = dividePhases(game, results);
    const headers = game.headers || {};
    const whiteElo = headers.WhiteElo,
      blackElo = headers.BlackElo;

    let res = headers.Result || "";
    const lastPos = game.pos[game.pos.length - 1];
    if (!/^(1-0|0-1|1\/2-1\/2)$/.test(res) && lastPos && lastPos.over) {
      res =
        lastPos.over === "draw"
          ? "1/2-1/2"
          : lastPos.turn === "w"
            ? "0-1"
            : "1-0";
    }

    const sides = {};
        const gameNonBookMoves = Math.floor(
      results.filter((r) => !r.isBook).length / 2,
    );

    for (const color of ["w", "b"]) {
      const counts = {};
      LABELS.forEach((l) => (counts[l] = 0));
      let nonBookMoves = 0;

      results.forEach((r) => {
        if (r.color !== color) return;
        counts[r.label] = (counts[r.label] || 0) + 1;
        if (!r.isBook) nonBookMoves++;
      });

      const phases = {
        opening: phaseAccuracyFor(color, results, winsCapped, 0, ph.mid),
        middle: phaseAccuracyFor(color, results, winsCapped, ph.mid, ph.end),
        end: phaseAccuracyFor(color, results, winsCapped, ph.end, results.length),
      };

      const accuracy = aggregateColorAccuracy(color, results, weights);
      const crit = criticalAccuracyFor(color, results);
      const acpl = computeAcpl(color, results);

      const sideResult =
        res === "1-0"
          ? color === "w"
            ? "win"
            : "loss"
          : res === "0-1"
            ? color === "b"
              ? "win"
              : "loss"
            : res === "1/2-1/2"
              ? "draw"
              : null;

      const est = estimateRating({
        accuracy,
        acpl,
        nonBookMoves,
        gameNonBookMoves,
        whiteElo,
        blackElo,
        result: sideResult,
        color,
      });

      sides[color] = {
        counts,
        accuracy,
        criticalAccuracy: crit.accuracy,
        criticalCount: crit.count,
        acpl,
        nonBookMoves,
        rating: est.rating,
        ratingAnchored: est.anchored,
        phases,
      };
    }
    return { sides, wins };
  }

  return {
    LABELS,
    THRESHOLDS,
    winPct,
    lineWin,
    posWinWhite,
    posEvalWhite,
    evalText,
    moveAccuracy,
    material,
    epdKey,
    hash,
    buildGame,
    classify,
    summarize,
    seeSquare,
    hasCandidateSacrifice,
    netSacrifice,
    offeredLoss,
    accuracyFor,
    criticalAccuracyFor,
    computeAcpl,
    expectedAccForElo,
    eloFromAccuracy,
    estimateRating,
    ratingFromAccuracy,
  };
});
