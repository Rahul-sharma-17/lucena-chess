/* Coach explanations: turns verified board state and search lines into plain, accurate chess coaching.
   Pure logic. Works in the browser and in Node. Needs review.js (as R) and chess.js (as Chess). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./review.js'));
  else root.Explain = factory(root.ChessReview);
})(typeof self !== 'undefined' ? self : this, function (R) {
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const TARGET_RANK = { k: 100, q: 9, r: 5, b: 3, n: 3, p: 1 };
  const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const SIDE = { w: 'White', b: 'Black' };
  const FILES = 'abcdefgh';
  const DIRS_ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const DIRS_DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const DIRS_ALL = DIRS_ORTH.concat(DIRS_DIAG);
  const DIRS_KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];

  const art = (n) => (/^[aeiou]/.test(n) ? 'an ' : 'a ') + n;
  const oppOf = (color) => (color === 'w' ? 'b' : 'w');
  const escHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  const b = (s) => '<b>' + escHtml(s) + '</b>';
  const pct = (x) => Math.round(x) + '%';

  function sqToRC(sq) {
    if (!sq || sq.length < 2) return null;
    const c = FILES.indexOf(sq[0]);
    const r = 8 - Number(sq[1]);
    if (c < 0 || c > 7 || !Number.isInteger(r) || r < 0 || r > 7) return null;
    return { r, c };
  }
  function rcToSq(r, c) {
    if (r < 0 || r > 7 || c < 0 || c > 7) return null;
    return FILES[c] + (8 - r);
  }
  function at(board, r, c) {
    if (!board || r < 0 || r > 7 || c < 0 || c > 7) return null;
    return board[r][c] || null;
  }
  function boardOf(Chess, fen) {
    try {
      const g = new Chess(fen);
      return g.board();
    } catch (e) { return null; }
  }
  function cloneBoard(board) {
    return board.map((row) => row.map((cell) => (cell ? { type: cell.type, color: cell.color } : null)));
  }
  function canSlideDir(type, dr, dc) {
    if (type === 'q') return true;
    if (type === 'r') return dr === 0 || dc === 0;
    if (type === 'b') return dr !== 0 && dc !== 0;
    return false;
  }
  function normalizeLine(lineOrPv) {
    if (!lineOrPv) return null;
    if (Array.isArray(lineOrPv)) return lineOrPv.length ? { pv: lineOrPv } : null;
    if (typeof lineOrPv === 'object') {
      const pv = Array.isArray(lineOrPv.pv) ? lineOrPv.pv : [];
      return (pv.length || lineOrPv.mate != null || lineOrPv.cp != null) ? lineOrPv : null;
    }
    return null;
  }
  function parseMoveInput(move) {
    if (!move) return null;
    if (typeof move === 'string') {
      if (move.length < 4) return null;
      return { from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] || undefined };
    }
    if (move.from && move.to) {
      return { from: move.from, to: move.to, promotion: move.promotion || (move.uci && move.uci[4]) || undefined };
    }
    if (move.uci && move.uci.length >= 4) {
      return { from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), promotion: move.uci[4] || undefined };
    }
    if (move.san) return move.san;
    return null;
  }
  function moveOf(Chess, fen, move) {
    const parsed = parseMoveInput(move);
    if (!parsed || !fen) return null;
    try {
      const g = new Chess(fen);
      return typeof parsed === 'string' ? g.move(parsed, { sloppy: true }) : g.move(parsed);
    } catch (e) { return null; }
  }
  function sanOf(Chess, fen, uci) {
    const m = moveOf(Chess, fen, uci);
    return m ? m.san : (typeof uci === 'string' ? uci : '');
  }
  function safeNetSacrifice(Chess, fen, line) {
    if (!R || typeof R.netSacrifice !== 'function' || !fen || !line || !Array.isArray(line.pv) || !line.pv.length) return 0;
    try {
      const v = R.netSacrifice(Chess, fen, line);
      return Number.isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }
  function safeOfferedLoss(Chess, fenBefore, fenAfter) {
    if (!R || typeof R.offeredLoss !== 'function' || !fenBefore || !fenAfter) return 0;
    try {
      const v = R.offeredLoss(Chess, fenBefore, fenAfter);
      return Number.isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }

  /* ---------- material phrasing ---------- */
  function words(gain) {
    if (gain >= 8.5) return 'a queen';
    if (gain >= 4.5) return 'a rook';
    if (gain >= 2.5) return 'a piece';
    if (gain >= 1.5) return 'two pawns';
    return 'a pawn';
  }
  function gainWords(gain, capturedPiece, attackerPiece) {
    if (capturedPiece === 'q' && attackerPiece && VAL[attackerPiece] === 5) return 'a queen for a rook';
    if (capturedPiece === 'q' && attackerPiece && VAL[attackerPiece] === 3) return 'a queen for a piece';
    if (capturedPiece === 'r' && attackerPiece && VAL[attackerPiece] === 3) return 'the exchange';
    if (capturedPiece && VAL[capturedPiece] === 3 && attackerPiece === 'p') return 'a piece for a pawn';
    return words(gain);
  }
  function sacrificeWords(off, movedPiece, capturedPiece) {
    if (off >= 8.5) return 'a queen';
    if (off >= 4.5) return 'a rook';
    if (off >= 2.5) return 'a piece';
    if (off >= 1.5 && movedPiece === 'r' && capturedPiece && VAL[capturedPiece] === 3) return 'the exchange';
    if (off >= 1.5) return 'material';
    return 'a pawn';
  }
  function evalWord(e) { // from the mover's point of view, as a phrase
    if (e == null) return 'unclear';
    if (e >= 90) return 'winning'; if (e >= 70) return 'clearly better'; if (e >= 58) return 'a bit better'; if (e >= 42) return 'about equal';
    if (e >= 30) return 'a bit worse'; if (e >= 10) return 'clearly worse'; return 'losing';
  }

  /* ---------- board geometry & attack verification ---------- */
  function findKing(board, color) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.color === color && p.type === 'k') return { r, c, square: rcToSq(r, c) };
      }
    }
    return null;
  }

  function pieceAttacksSq(board, fromR, fromC, piece, targetR, targetC) {
    const dr = targetR - fromR;
    const dc = targetC - fromC;
    if (dr === 0 && dc === 0) return false;
    const t = piece.type;
    if (t === 'p') {
      const dir = piece.color === 'w' ? -1 : 1;
      return dr === dir && Math.abs(dc) === 1;
    }
    if (t === 'n') {
      const ar = Math.abs(dr), ac = Math.abs(dc);
      return (ar === 2 && ac === 1) || (ar === 1 && ac === 2);
    }
    if (t === 'k') {
      return Math.abs(dr) <= 1 && Math.abs(dc) <= 1;
    }
    const ar = Math.abs(dr), ac = Math.abs(dc);
    const isOrth = dr === 0 || dc === 0;
    const isDiag = ar === ac;
    if (!((t === 'r' && isOrth) || (t === 'b' && isDiag) || (t === 'q' && (isOrth || isDiag)))) return false;
    const sr = dr === 0 ? 0 : (dr > 0 ? 1 : -1);
    const sc = dc === 0 ? 0 : (dc > 0 ? 1 : -1);
    let r = fromR + sr, c = fromC + sc;
    while (r !== targetR || c !== targetC) {
      if (at(board, r, c)) return false;
      r += sr; c += sc;
    }
    return true;
  }

  function isSquareAttackedGeo(board, targetSq, byColor) {
    const trc = sqToRC(targetSq);
    if (!trc) return false;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p || p.color !== byColor) continue;
        if (pieceAttacksSq(board, r, c, p, trc.r, trc.c)) return true;
      }
    }
    return false;
  }

  function attackersGeo(board, targetSq, byColor) {
    const trc = sqToRC(targetSq);
    if (!trc) return [];
    const out = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p || p.color !== byColor) continue;
        if (pieceAttacksSq(board, r, c, p, trc.r, trc.c)) {
          out.push({ piece: p.type, color: p.color, square: rcToSq(r, c), r, c });
        }
      }
    }
    return out;
  }

  function attacksFromSquare(board, sq, piece) {
    const rc = sqToRC(sq);
    if (!rc || !piece) return [];
    const opp = oppOf(piece.color);
    const out = [];
    const pushIfEnemy = (r, c) => {
      const p = at(board, r, c);
      if (p && p.color === opp) out.push({ piece: p.type, color: p.color, square: rcToSq(r, c) });
    };
    if (piece.type === 'p') {
      const dir = piece.color === 'w' ? -1 : 1;
      pushIfEnemy(rc.r + dir, rc.c - 1);
      pushIfEnemy(rc.r + dir, rc.c + 1);
    } else if (piece.type === 'n') {
      for (const [dr, dc] of DIRS_KNIGHT) pushIfEnemy(rc.r + dr, rc.c + dc);
    } else if (piece.type === 'k') {
      for (const [dr, dc] of DIRS_ALL) pushIfEnemy(rc.r + dr, rc.c + dc);
    } else {
      const dirs = piece.type === 'r' ? DIRS_ORTH : piece.type === 'b' ? DIRS_DIAG : DIRS_ALL;
      for (const [dr, dc] of dirs) {
        let r = rc.r + dr, c = rc.c + dc;
        while (r >= 0 && r < 8 && c >= 0 && c < 8) {
          const p = board[r][c];
          if (p) {
            if (p.color === opp) out.push({ piece: p.type, color: p.color, square: rcToSq(r, c) });
            break;
          }
          r += dr; c += dc;
        }
      }
    }
    return out;
  }

  /* Returns [dr, dc] direction of absolute pin if piece at (pr, pc) is pinned to its own King, else null */
  function absPinRay(board, pr, pc, color) {
    const king = findKing(board, color);
    if (!king) return null;
    const dr = pr - king.r;
    const dc = pc - king.c;
    if (dr === 0 && dc === 0) return null;
    const isOrth = dr === 0 || dc === 0;
    const isDiag = Math.abs(dr) === Math.abs(dc);
    if (!isOrth && !isDiag) return null;
    const sr = dr === 0 ? 0 : (dr > 0 ? 1 : -1);
    const sc = dc === 0 ? 0 : (dc > 0 ? 1 : -1);
    // No blockers between King and piece
    let r = king.r + sr, c = king.c + sc;
    while (r !== pr || c !== pc) {
      if (at(board, r, c)) return null;
      r += sr; c += sc;
    }
    // First occupied piece beyond (pr, pc) must be enemy slider aligned with this ray
    const opp = oppOf(color);
    r = pr + sr; c = pc + sc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = board[r][c];
      if (p) {
        if (p.color === opp && canSlideDir(p.type, sr, sc)) return [sr, sc];
        return null;
      }
      r += sr; c += sc;
    }
    return null;
  }

  /* Check whether `defColor` has a piece (other than the piece on `targetSq`) that can legally recapture on `targetSq` */
  function isDefendedOnBoard(board, targetSq, defColor, attackerFromSq) {
    const trc = sqToRC(targetSq);
    if (!trc) return false;
    const atkColor = oppOf(defColor);
    const arc = attackerFromSq ? sqToRC(attackerFromSq) : null;
    // Simulate attacker landing on targetSq when verifying King recapture legality
    let sim = null;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (r === trc.r && c === trc.c) continue;
        const p = board[r][c];
        if (!p || p.color !== defColor) continue;
        if (!pieceAttacksSq(board, r, c, p, trc.r, trc.c)) continue;
        if (p.type === 'k') {
          if (!sim) {
            sim = cloneBoard(board);
            if (arc) {
              sim[trc.r][trc.c] = sim[arc.r][arc.c];
              sim[arc.r][arc.c] = null;
            } else {
              sim[trc.r][trc.c] = { type: 'p', color: atkColor };
            }
          }
          if (!isSquareAttackedGeo(sim, targetSq, atkColor)) return true;
        } else {
          const pin = absPinRay(board, r, c, defColor);
          if (!pin) return true;
          const dr = trc.r - r, dc = trc.c - c;
          const sr = dr === 0 ? 0 : (dr > 0 ? 1 : -1);
          const sc = dc === 0 ? 0 : (dc > 0 ? 1 : -1);
          const sameLine = (sr === pin[0] && sc === pin[1]) || (sr === -pin[0] && sc === -pin[1]);
          if (sameLine) return true;
        }
      }
    }
    return false;
  }

  function hasPawnPassed(board, r, c, color) {
    const opp = oppOf(color);
    const startR = color === 'w' ? 0 : r + 1;
    const endR = color === 'w' ? r - 1 : 7;
    if (startR > endR) return true;
    for (let rr = startR; rr <= endR; rr++) {
      for (let cc = Math.max(0, c - 1); cc <= Math.min(7, c + 1); cc++) {
        const p = board[rr][cc];
        if (p && p.color === opp && p.type === 'p') return false;
      }
    }
    return true;
  }

  function findPinsFromSquare(board, pinnerSq, mover, beforeBoard) {
    const rc = sqToRC(pinnerSq);
    if (!rc) return [];
    const pinner = at(board, rc.r, rc.c);
    if (!pinner || pinner.color !== mover) return [];
    if (!'brq'.includes(pinner.type)) return [];
    const opp = oppOf(mover);
    const dirs = pinner.type === 'r' ? DIRS_ORTH : pinner.type === 'b' ? DIRS_DIAG : DIRS_ALL;
    const pins = [];
    for (const [dr, dc] of dirs) {
      let r = rc.r + dr, c = rc.c + dc;
      let first = null, firstSq = null;
      while (r >= 0 && r < 8 && c >= 0 && c < 8) {
        const p = board[r][c];
        if (p) {
          if (!first) {
            if (p.color !== opp) break;
            first = p;
            firstSq = rcToSq(r, c);
          } else {
            if (p.color !== opp) break;
            const second = p;
            const secondSq = rcToSq(r, c);
            const isAbs = second.type === 'k';
            const isRel = (second.type === 'q' || second.type === 'r') && VAL[second.type] > VAL[first.type];
            if (isAbs || isRel) {
              // Confirm no identical pre-existing pin along this exact ray from mover
              let existed = false;
              if (beforeBoard) {
                const frc = sqToRC(firstSq), src = sqToRC(secondSq);
                const bp1 = at(beforeBoard, frc.r, frc.c);
                const bp2 = at(beforeBoard, src.r, src.c);
                if (bp1 && bp1.color === opp && bp1.type === first.type &&
                    bp2 && bp2.color === opp && bp2.type === second.type) {
                  let br = frc.r - dr, bc = frc.c - dc;
                  while (br >= 0 && br < 8 && bc >= 0 && bc < 8) {
                    const bp = beforeBoard[br][bc];
                    if (bp) {
                      if (bp.color === mover && canSlideDir(bp.type, dr, dc)) existed = true;
                      break;
                    }
                    br -= dr; bc -= dc;
                  }
                }
              }
              if (!existed) {
                pins.push({
                  absolute: isAbs,
                  pinner: pinner.type,
                  pinnerSquare: pinnerSq,
                  pinned: first.type,
                  pinnedSquare: firstSq,
                  target: second.type,
                  targetSquare: secondSq
                });
              }
            }
            break;
          }
        }
        r += dr; c += dc;
      }
    }
    return pins;
  }

  function findDiscoveredFromVacated(beforeBoard, afterBoard, vacatedSq, mover) {
    const vrc = sqToRC(vacatedSq);
    if (!vrc || at(afterBoard, vrc.r, vrc.c)) return [];
    const opp = oppOf(mover);
    const out = [];
    for (const [dr, dc] of DIRS_ALL) {
      // Walk backward from vacated square to find a friendly sliding piece
      let br = vrc.r - dr, bc = vrc.c - dc;
      let slider = null, sliderSq = null;
      while (br >= 0 && br < 8 && bc >= 0 && bc < 8) {
        const p = afterBoard[br][bc];
        if (p) {
          if (p.color === mover && canSlideDir(p.type, dr, dc)) {
            const bp = at(beforeBoard, br, bc);
            if (bp && bp.color === mover && bp.type === p.type) {
              slider = p;
              sliderSq = rcToSq(br, bc);
            }
          }
          break;
        }
        br -= dr; bc -= dc;
      }
      if (!slider) continue;
      // Walk forward from vacated square on afterBoard to find the first enemy piece exposed on this ray
      let fr = vrc.r + dr, fc = vrc.c + dc;
      while (fr >= 0 && fr < 8 && fc >= 0 && fc < 8) {
        const p = afterBoard[fr][fc];
        if (p) {
          if (p.color === opp) {
            const targetSq = rcToSq(fr, fc);
            const isCheck = p.type === 'k';
            const defended = isCheck ? false : isDefendedOnBoard(afterBoard, targetSq, opp, sliderSq);
            const isValuable = 'nbrq'.includes(p.type) && (
              p.type === 'q' ||
              VAL[p.type] > VAL[slider.type] ||
              !defended
            );
            if (isCheck || isValuable) {
              out.push({
                isCheck,
                by: slider.type,
                bySquare: sliderSq,
                target: p.type,
                targetSquare: targetSq,
                defended,
                viaSquare: vacatedSq
              });
            }
          }
          break;
        }
        fr += dr; fc += dc;
      }
    }
    return out;
  }

  function shieldPawnCount(board, king, color) {
    if (!king) return 0;
    const dir = color === 'w' ? -1 : 1;
    let count = 0;
    for (let step = 1; step <= 2; step++) {
      const r = king.r + dir * step;
      if (r < 0 || r > 7) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const c = king.c + dc;
        const p = at(board, r, c);
        if (p && p.color === color && p.type === 'p') count++;
      }
    }
    return count;
  }

  function kingZoneAttackerCount(board, king, opp) {
    if (!king) return 0;
    const seen = new Set();
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const sq = rcToSq(king.r + dr, king.c + dc);
        if (!sq) continue;
        for (const a of attackersGeo(board, sq, opp)) {
          if (a.piece === 'p' || a.piece === 'k') continue;
          seen.add(a.square);
        }
      }
    }
    return seen.size;
  }

  function castlingRightsFor(fen, color) {
    const field = (fen || '').split(' ')[2] || '-';
    if (field === '-') return '';
    return color === 'w' ? field.replace(/[^KQ]/g, '') : field.replace(/[^kq]/g, '');
  }

  function emptyFacts() {
    return {
      move: null,
      hanging: [],
      fork: null,
      attacks: [],
      pin: [],
      discovered: [],
      mateThreat: null,
      passedPawn: [],
      pvGain: { best: 0, against: 0 },
      castle: null,
      kingSafety: {
        isCheck: false, isCheckmate: false, directCheck: false, doubleCheck: false,
        kingMoved: false, lostCastlingRight: false, shieldExposed: false, kingZoneAttackers: 0
      },
      escape: false,
      develop: false,
      center: false,
      capture: null,
      promote: null
    };
  }

  /* ---------- board-state tactical analyzer ---------- */
  function analyzeTactics(Chess, beforeFen, afterFen, move, bestPv, replyPv) {
    const out = emptyFacts();
    if (!Chess || !beforeFen) return out;
    let beforeChess, afterChess, mv;
    try {
      beforeChess = new Chess(beforeFen);
      const parsed = parseMoveInput(move);
      if (parsed) {
        mv = typeof parsed === 'string' ? beforeChess.move(parsed, { sloppy: true }) : beforeChess.move(parsed);
      }
      if (!mv) return out;
      const derivedAfter = beforeChess.fen();
      afterFen = afterFen || derivedAfter;
      afterChess = new Chess(afterFen);
    } catch (e) {
      return out;
    }

    const beforeBoard = boardOf(Chess, beforeFen);
    const afterBoard = afterChess.board();
    if (!beforeBoard || !afterBoard) return out;

    const mover = mv.color;
    const opp = oppOf(mover);
    const toRC = sqToRC(mv.to);
    const fromRC = sqToRC(mv.from);
    if (!toRC || !fromRC) return out;

    // Verify piece ownership on destination square after move
    const movedPiece = at(afterBoard, toRC.r, toRC.c);
    if (!movedPiece || movedPiece.color !== mover) return out;

    out.move = {
      san: mv.san,
      uci: mv.from + mv.to + (mv.promotion || ''),
      from: mv.from,
      to: mv.to,
      piece: movedPiece.type,
      origPiece: mv.piece,
      color: mover,
      captured: mv.captured || null,
      promotion: mv.promotion || null,
      flags: mv.flags || ''
    };
    if (mv.captured) {
      const capSq = mv.flags.includes('e') ? mv.to[0] + mv.from[1] : mv.to;
      out.capture = { piece: mv.captured, square: capSq };
    }
    if (mv.promotion) out.promote = mv.promotion;

    // 1. Castling
    if (mv.flags.includes('k')) out.castle = 'kingside';
    else if (mv.flags.includes('q')) out.castle = 'queenside';

    // 2. Develop & center
    const back = mover === 'w' ? '1' : '8';
    if (movedPiece.type !== 'p' && movedPiece.type !== 'k' && mv.from[1] === back && !mv.captured && !out.castle) {
      out.develop = true;
    }
    if ('de'.includes(mv.to[0]) && '45'.includes(mv.to[1]) && (mv.piece === 'p' || mv.piece === 'n')) {
      out.center = true;
    }

    // 3. Escape (moved piece left a square where it was attacked by a strictly lower-value piece or undefended)
    if (!mv.captured && mv.piece !== 'k' && !beforeChess.in_check()) {
      // beforeChess already moved; use beforeBoard directly
      const threats = attackersGeo(beforeBoard, mv.from, opp);
      if (threats.length) {
        const minAtk = Math.min(...threats.map((a) => (a.piece === 'k' ? 0 : VAL[a.piece])));
        const wasDef = isDefendedOnBoard(beforeBoard, mv.from, mover, null);
        if (minAtk < VAL[mv.piece] || (!wasDef && VAL[mv.piece] >= 3)) {
          out.escape = true;
        }
      }
    }

    // 4. Hanging pieces belonging to mover in afterFen (strictly verified via legal captures & legal recaptures)
    if (!afterChess.in_checkmate()) {
      const bySquare = new Map();
      let legalCaps = [];
      try {
        legalCaps = afterChess.moves({ verbose: true }).filter((x) => x.captured);
      } catch (e) { legalCaps = []; }
      for (const cap of legalCaps) {
        const capSq = cap.flags.includes('e') ? cap.to[0] + cap.from[1] : cap.to;
        const crc = sqToRC(capSq);
        const frc = sqToRC(cap.from);
        const victim = crc ? at(afterBoard, crc.r, crc.c) : null;
        const attacker = frc ? at(afterBoard, frc.r, frc.c) : null;
        if (!victim || victim.color !== mover || victim.type !== cap.captured) continue;
        if (!attacker || attacker.color !== opp || attacker.type !== cap.piece) continue;

        let defended = false;
        try {
          const h = new Chess(afterFen);
          const applied = h.move(cap);
          if (!applied) continue;
          const recaps = h.moves({ verbose: true }).filter((r) => r.to === cap.to && r.captured);
          defended = recaps.length > 0;
        } catch (e) { continue; }

        const victimVal = VAL[cap.captured];
        const atkVal = cap.piece === 'k' ? 0 : VAL[cap.piece];
        let gain = 0;
        if (!defended) gain = victimVal;
        else if (atkVal < victimVal) gain = victimVal - atkVal;
        if (gain <= 0) continue;

        const entry = {
          piece: cap.captured,
          color: mover,
          square: capSq,
          by: cap.piece,
          bySquare: cap.from,
          san: cap.san,
          gain,
          defended,
          wasMoved: capSq === mv.to
        };
        const prev = bySquare.get(capSq);
        if (!prev || entry.gain > prev.gain || (entry.gain === prev.gain && VAL[entry.by] < VAL[prev.by])) {
          bySquare.set(capSq, entry);
        }
      }
      out.hanging = Array.from(bySquare.values()).sort((a, b2) =>
        b2.gain - a.gain || VAL[b2.piece] - VAL[a.piece] || (VAL[a.by] - VAL[b2.by])
      );
    }

    // 5. Attacks & Fork created by the moved piece (also include castled rook landing square if castled)
    const activeSquares = [mv.to];
    let rookTo = null;
    if (out.castle === 'kingside') rookTo = mover === 'w' ? 'f1' : 'f8';
    else if (out.castle === 'queenside') rookTo = mover === 'w' ? 'd1' : 'd8';
    if (rookTo) activeSquares.push(rookTo);

    const movedHits = attacksFromSquare(afterBoard, mv.to, movedPiece).map((h) => {
      const defended = h.piece === 'k' ? false : isDefendedOnBoard(afterBoard, h.square, opp, mv.to);
      return { piece: h.piece, square: h.square, defended };
    });
    const qualTargets = movedHits.filter((h) => {
      if (h.piece === 'k') return true;
      if (movedPiece.type === 'k') return !h.defended;
      return VAL[h.piece] > VAL[movedPiece.type] || !h.defended;
    }).sort((a, b2) => (TARGET_RANK[b2.piece] - TARGET_RANK[a.piece]) || (Number(a.defended) - Number(b2.defended)));
    out.attacks = qualTargets;
    if (qualTargets.length >= 2 && qualTargets.some((t) => t.piece !== 'p')) {
      out.fork = {
        by: movedPiece.type,
        bySquare: mv.to,
        targets: qualTargets
      };
    }

    // 6. Pins (absolute & relative) created by the moved piece (or castled rook)
    const pins = [];
    for (const sq of activeSquares) {
      for (const pn of findPinsFromSquare(afterBoard, sq, mover, beforeBoard)) pins.push(pn);
    }
    pins.sort((a, b2) => (Number(b2.absolute) - Number(a.absolute)) || (TARGET_RANK[b2.target] - TARGET_RANK[a.target]));
    out.pin = pins;

    // 7. Discovered attack / check (vacated mv.from; also vacated en passant pawn square)
    const vacated = [mv.from];
    if (mv.flags.includes('e')) vacated.push(mv.to[0] + mv.from[1]);
    const disc = [];
    const seenDisc = new Set();
    for (const vsq of vacated) {
      for (const d of findDiscoveredFromVacated(beforeBoard, afterBoard, vsq, mover)) {
        const key = d.bySquare + '-' + d.targetSquare;
        if (!seenDisc.has(key)) { seenDisc.add(key); disc.push(d); }
      }
    }
    disc.sort((a, b2) => (Number(b2.isCheck) - Number(a.isCheck)) || (Number(a.defended) - Number(b2.defended)) || (TARGET_RANK[b2.target] - TARGET_RANK[a.target]));
    out.discovered = disc;

    // 8. Check / king safety
    const isCheck = afterChess.in_check();
    const isCheckmate = afterChess.in_checkmate();
    let directCheck = movedHits.some((h) => h.piece === 'k');
    if (!directCheck && rookTo) {
      const rrc = sqToRC(rookTo);
      const rp = rrc ? at(afterBoard, rrc.r, rrc.c) : null;
      if (rp && rp.color === mover) directCheck = attacksFromSquare(afterBoard, rookTo, rp).some((h) => h.piece === 'k');
    }
    const discCheck = disc.some((d) => d.isCheck);
    const doubleCheck = isCheck && directCheck && discCheck;

    const myBeforeKing = findKing(beforeBoard, mover);
    const myAfterKing = findKing(afterBoard, mover);
    const rightsBefore = castlingRightsFor(beforeFen, mover);
    const rightsAfter = castlingRightsFor(afterFen, mover);
    const lostCastlingRight = Boolean(rightsBefore && !rightsAfter && !out.castle);
    const kingMoved = mv.piece === 'k' && !out.castle;
    let shieldExposed = false;
    if (!out.castle && mv.piece === 'p' && myAfterKing) {
      const backRow = mover === 'w' ? 7 : 0;
      const onWing = myAfterKing.c <= 2 || myAfterKing.c >= 5;
      if (myAfterKing.r === backRow && onWing) {
        const beforeShield = shieldPawnCount(beforeBoard, myBeforeKing, mover);
        const afterShield = shieldPawnCount(afterBoard, myAfterKing, mover);
        if (afterShield < beforeShield) shieldExposed = true;
      }
    }
    out.kingSafety = {
      isCheck,
      isCheckmate,
      directCheck,
      doubleCheck,
      kingMoved,
      lostCastlingRight,
      shieldExposed,
      kingZoneAttackers: kingZoneAttackerCount(afterBoard, myAfterKing, opp)
    };

    // 9. Passed pawns belonging to mover in afterFen
    let nonPawnMinorMajor = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = afterBoard[r][c];
        if (p && 'qrbn'.includes(p.type)) nonPawnMinorMajor++;
      }
    }
    const isEndgame = nonPawnMinorMajor <= 6;
    const passers = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = afterBoard[r][c];
        if (!p || p.color !== mover || p.type !== 'p') continue;
        if (!hasPawnPassed(afterBoard, r, c, mover)) continue;
        const sq = rcToSq(r, c);
        const rank = 8 - r;
        const advanced = mover === 'w' ? rank >= 4 : rank <= 5;
        const pushed = sq === mv.to && movedPiece.type === 'p';
        const prevCell = at(beforeBoard, r, c);
        const existedSame = prevCell && prevCell.color === mover && prevCell.type === 'p';
        const wasPassedSame = existedSame && hasPawnPassed(beforeBoard, r, c, mover);
        const wasPassedAtFrom = pushed && hasPawnPassed(beforeBoard, fromRC.r, fromRC.c, mover);
        const isNew = pushed ? !wasPassedAtFrom : !wasPassedSame;
        const notable = pushed || (isNew && (advanced || isEndgame)) || (advanced && (isEndgame || (mover === 'w' ? rank >= 6 : rank <= 3)));
        passers.push({
          square: sq,
          rank,
          file: FILES[c],
          color: mover,
          advanced,
          pushed,
          isNew,
          notable
        });
      }
    }
    passers.sort((a, b2) =>
      (Number(b2.pushed) - Number(a.pushed)) ||
      (Number(b2.isNew) - Number(a.isNew)) ||
      ((mover === 'w' ? b2.rank : 9 - b2.rank) - (mover === 'w' ? a.rank : 9 - a.rank))
    );
    out.passedPawn = passers;

    // 10. PV material gain & forced mate threats
    const bestLine = normalizeLine(bestPv);
    const replyLine = normalizeLine(replyPv);
    const pvBestGain = bestLine ? -safeNetSacrifice(Chess, beforeFen, bestLine) : 0;
    const pvAgainstGain = replyLine ? -safeNetSacrifice(Chess, afterFen, replyLine) : 0;
    out.pvGain = { best: pvBestGain, against: pvAgainstGain };

    const forMover = bestLine && bestLine.mate != null && bestLine.mate > 0 ? bestLine.mate : 0;
    const againstMover = replyLine && replyLine.mate != null && replyLine.mate > 0 ? replyLine.mate : 0;
    const moverForces = replyLine && replyLine.mate != null && replyLine.mate < 0 ? Math.abs(replyLine.mate) : 0;
    if (isCheckmate || forMover > 0 || againstMover > 0 || moverForces > 0) {
      const bestMateSan = forMover && bestLine && bestLine.pv && bestLine.pv[0] ? sanOf(Chess, beforeFen, bestLine.pv[0]) : null;
      const againstMateSan = againstMover && replyLine && replyLine.pv && replyLine.pv[0] ? sanOf(Chess, afterFen, replyLine.pv[0]) : null;
      const kind = isCheckmate ? 'checkmate' : againstMover > 0 ? 'against' : moverForces > 0 ? 'forces' : 'for';
      out.mateThreat = { kind, forMover, againstMover, moverForces, bestMateSan, againstMateSan };
    }

    return out;
  }

  /* ---------- phrase helpers strictly driven by verified facts ---------- */
  function tacticPhrase(t, actorPoss, victimPoss) {
    if (!t || !t.move) return null;
    const m = t.move;
    const own = actorPoss === 'your' ? 'your ' : actorPoss;
    const vic = victimPoss === 'your' ? 'your ' : victimPoss === 'the' ? 'the ' : victimPoss;

    if (t.kingSafety.isCheckmate) return 'delivers checkmate';
    if (t.mateThreat && t.mateThreat.moverForces > 0) {
      const whose = actorPoss === 'your' ? 'your ' : actorPoss === 'the ' ? 'the ' : actorPoss;
      return t.mateThreat.moverForces === 1
        ? 'forces checkmate on ' + whose + 'next move'
        : 'forces checkmate in ' + b(t.mateThreat.moverForces) + ' more moves';
    }
    if (t.discovered.length && t.discovered[0].isCheck) {
      const d = t.discovered[0];
      if (t.kingSafety.doubleCheck) return 'delivers double check with ' + own + NAME[d.by] + ' on ' + b(d.bySquare);
      return 'uncovers a check from ' + own + NAME[d.by] + ' on ' + b(d.bySquare);
    }
    if (t.fork) {
      const t0 = t.fork.targets[0], t1 = t.fork.targets[1];
      if (t0.piece === 'k') {
        return 'checks ' + vic + 'king on ' + b(t0.square) + ' and attacks ' + vic + NAME[t1.piece] + ' on ' + b(t1.square);
      }
      return 'attacks ' + vic + NAME[t0.piece] + ' on ' + b(t0.square) + ' and ' + vic + NAME[t1.piece] + ' on ' + b(t1.square) + ' at once';
    }
    if (t.pin.length) {
      const pn = t.pin[0];
      return 'pins ' + vic + NAME[pn.pinned] + ' on ' + b(pn.pinnedSquare) + ' to ' + vic + NAME[pn.target] + ' on ' + b(pn.targetSquare);
    }
    if (t.discovered.length) {
      const d = t.discovered[0];
      return 'uncovers an attack from ' + own + NAME[d.by] + ' on ' + b(d.bySquare) + ' against ' + vic + NAME[d.target] + ' on ' + b(d.targetSquare);
    }
    if (t.castle) return 'castles ' + t.castle + ' to shelter ' + own + 'king';
    if (t.capture) return 'takes ' + vic + NAME[t.capture.piece] + ' on ' + b(t.capture.square);
    if (t.promote) return 'promotes to ' + art(NAME[t.promote]) + ' on ' + b(m.to);
    if (t.passedPawn.length && t.passedPawn[0].pushed) return 'pushes ' + own + 'passed pawn to ' + b(t.passedPawn[0].square);
    if (t.kingSafety.isCheck) return 'gives check and forces a reply';
    const bigAttack = t.attacks.find((a) => a.piece !== 'p');
    if (bigAttack) return 'attacks ' + vic + NAME[bigAttack.piece] + ' on ' + b(bigAttack.square);
    if (t.escape) return 'moves ' + own + NAME[m.origPiece] + ' out of danger';
    if (t.develop) return 'develops ' + own + NAME[m.piece] + ' into the game';
    if (t.center) return 'claims central space on ' + b(m.to);
    if (t.attacks.length) {
      const a = t.attacks[0];
      return 'attacks ' + vic + NAME[a.piece] + ' on ' + b(a.square);
    }
    return null;
  }

  function tacticTags(t) {
    const tags = [];
    if (!t || !t.move) return tags;
    if (t.kingSafety.isCheckmate) tags.push('mate');
    else if (t.kingSafety.isCheck) tags.push('check');
    if (t.castle) tags.push('castle');
    if (t.capture) tags.push('capture');
    if (t.promote) tags.push('promote');
    if (t.fork) tags.push('fork');
    if (t.pin.length) tags.push('pin');
    if (t.discovered.length) tags.push('discovered');
    if (t.attacks.length && !t.fork) tags.push('attack');
    if (t.passedPawn.some((p) => p.pushed || p.isNew)) tags.push('passedPawn');
    if (t.develop) tags.push('develop');
    if (t.center) tags.push('center');
    if (t.escape) tags.push('escape');
    return tags;
  }

  function describe(Chess, fen, uci) {
    const t = analyzeTactics(Chess, fen, null, uci, null, null);
    if (!t.move) return { text: 'the strongest move', tags: [], move: null };
    const phrase = tacticPhrase(t, 'the ', 'the ') || 'improves the position';
    return { text: phrase.replace(/<\/?b>/g, ''), tags: tacticTags(t), move: moveOf(Chess, fen, uci) };
  }

  function pickTitle(L, t, hang, oppGain, bestMate, againstMate, bothMateForMover) {
    if (L === 'book') return 'Opening move';
    if (t.kingSafety.isCheckmate) return 'Checkmate';
    if (L === 'forced') return 'Forced move';
    if (L === 'brilliant') return (t.mateThreat && t.mateThreat.moverForces > 0) ? 'Mating sacrifice' : 'Sacrifice';
    if (bothMateForMover || (t.mateThreat && t.mateThreat.moverForces > 0 && (L === 'best' || L === 'great' || L === 'excellent'))) return 'Forced mate';
    if (L === 'inaccuracy' || L === 'mistake' || L === 'miss' || L === 'blunder') {
      if (bestMate) return 'Missed mate';
      if (againstMate) return 'Mate threat';
      if (hang && hang.gain >= 2.5) return 'Hanging piece';
      if (oppGain >= 2.5) return 'Drops material';
      return null;
    }
    if (t.discovered.some((d) => d.isCheck)) return t.kingSafety.doubleCheck ? 'Double check' : 'Discovered check';
    if (t.fork) return 'Fork';
    if (t.pin.length) return 'Pin';
    if (t.discovered.length) return 'Discovered attack';
    if (t.castle) return 'Castling';
    if (t.passedPawn.some((p) => p.pushed || (p.isNew && p.notable))) return 'Passed pawn';
    return null;
  }

  function capFirst(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

  /* ---------- deterministic coach wording ---------- */
  function why(Chess, game, results, i, opening) {
    if (!game || !Array.isArray(game.moves) || !Array.isArray(game.pos) || !Array.isArray(results)) {
      return { title: null, body: '', tip: '', facts: emptyFacts() };
    }
    const m = game.moves[i], p = game.pos[i], q = game.pos[i + 1], r = results[i];
    if (!m || !p || !q || !r) {
      return { title: null, body: '', tip: '', facts: emptyFacts() };
    }
    const pLines = Array.isArray(p.lines) ? p.lines : [];
    const qLines = Array.isArray(q.lines) ? q.lines : [];
    const opp = SIDE[oppOf(m.color)];
    const oppPoss = opp + "'s ";
    const prev = i > 0 ? results[i - 1] : null;
    const bestLine = pLines[0] || null;
    const bestUci = r.best || (bestLine && Array.isArray(bestLine.pv) && bestLine.pv[0] ? bestLine.pv[0] : null);
    const bestSan = bestUci ? sanOf(Chess, p.fen, bestUci) : '';
    const reply = qLines[0] && !q.over ? qLines[0] : null;
    const replyUci = reply && Array.isArray(reply.pv) && reply.pv[0] ? reply.pv[0] : null;
    const replySan = replyUci ? sanOf(Chess, q.fen, replyUci) : null;
    const replyMove = replyUci ? moveOf(Chess, q.fen, replyUci) : null;

    const facts = analyzeTactics(Chess, p.fen, q.fen, m, bestLine, reply);
    const isTop = Boolean(r.bestIsPlayed || (bestUci && m.uci === bestUci));
    const bestFacts = (!isTop && bestUci) ? analyzeTactics(Chess, p.fen, null, bestUci, bestLine, null) : facts;
    const replyFacts = (replyUci && !q.over) ? analyzeTactics(Chess, q.fen, null, replyUci, reply, null) : null;

    const myWin = r.wpAfter == null ? 50 : r.wpAfter;
    const lossVal = Number.isFinite(r.loss) ? r.loss : 0;
    const lossPts = Math.max(1, Math.round(lossVal));
    const oppGain = facts.pvGain.against;
    const myGainBest = facts.pvGain.best;
    const hangRaw = q.over ? null : (facts.hanging[0] || null);
    const isPendingTrade = Boolean(
      hangRaw && hangRaw.wasMoved && m.captured &&
      VAL[m.captured] >= VAL[hangRaw.piece] &&
      oppGain <= VAL[m.captured] + 0.5
    );
    const hang = isPendingTrade ? null : hangRaw;
    const bestMate = facts.mateThreat ? facts.mateThreat.forMover : 0;
    const againstMate = facts.mateThreat ? facts.mateThreat.againstMover : 0;
    const playedLine = pLines.find((l) => l && Array.isArray(l.pv) && l.pv[0] === m.uci) || null;
    const playedMate = playedLine && playedLine.mate != null && playedLine.mate > 0 ? playedLine.mate : 0;
    const moverForcesAfter = facts.mateThreat ? facts.mateThreat.moverForces : 0;
    const bothMateForMover = bestMate > 0 && (facts.kingSafety.isCheckmate || moverForcesAfter > 0 || playedMate > 0);
    const afterMateTotal = playedMate || (moverForcesAfter > 0 ? moverForcesAfter + 1 : 0);
    const L = r.label;
    let body = '', tip = '';

    if (L === 'book') {
      body = 'Known opening theory' + (opening ? ' (' + b(opening) + ')' : '') + '. Both sides are on well-tested ground.';
      tip = 'Fight for the center, develop your minor pieces, and castle early.';
    } else if (L === 'forced') {
      body = 'The only legal move on the board.' + (facts.kingSafety.isCheckmate ? ' It delivers checkmate!' : '');
      tip = 'When only one move is legal, play it and save your clock for the next choice.';
    } else if (L === 'brilliant') {
      const pl = playedLine || bestLine;
      const netSac = safeNetSacrifice(Chess, p.fen, pl);
      const offLoss = safeOfferedLoss(Chess, p.fen, q.fen);
      const off = Math.max(netSac, offLoss, hangRaw ? hangRaw.gain : 0, 2);
      const thenUci = pl && Array.isArray(pl.pv) && pl.pv[1] ? pl.pv[1] : null;
      const thenSan = thenUci ? sanOf(Chess, q.fen, thenUci) : null;
      const thenMove = thenUci ? moveOf(Chess, q.fen, thenUci) : null;
      const takes = Boolean(thenMove && thenMove.captured && thenMove.to === m.to);
      const sacLabel = sacrificeWords(off, m.piece, m.captured);
      const mateIn = pl && pl.mate != null && pl.mate > 0 ? pl.mate : (moverForcesAfter ? moverForcesAfter + 1 : 0);
      body = 'You offer ' + b(sacLabel) + ' on purpose. ';
      if (mateIn > 0) {
        body += takes
          ? 'If ' + opp + ' captures with ' + b(thenSan) + ', you force checkmate in ' + b(mateIn - 1 > 0 ? mateIn - 1 : 1) + '.'
          : 'You force checkmate in ' + b(mateIn) + '.';
      } else if (takes) {
        body += 'After ' + b(thenSan) + ', your attack and active pieces outweigh the material — still ' + b(evalWord(myWin)) + '.';
      } else if (thenSan) {
        body += opp + ' does best to decline with ' + b(thenSan) + ', leaving you ' + b(evalWord(myWin)) + '.';
      } else {
        body += 'The compensation holds, keeping you ' + b(evalWord(myWin)) + '.';
      }
      tip = 'A sacrifice works when threats, activity, or mate outweigh the material offered.';
    } else if (L === 'great') {
      const second = pLines[1];
      const gap = second && R && typeof R.lineWin === 'function' && Number.isFinite(r.wpBest) ? pct(r.wpBest - R.lineWin(second)) : null;
      const lead = myWin >= 60 ? 'The only move that keeps your edge' : 'The only move that holds this position';
      const detail = tacticPhrase(facts, 'your', 'the');
      body = lead + (gap ? ' (others drop ' + b(gap) + ')' : '') + '. ' + (detail ? capFirst(detail) + '.' : 'Every other move loses ground.');
      tip = 'In sharp spots, check every forcing move — checks, captures, and threats — first.';
    } else if (L === 'tricky') {
      const detail = tacticPhrase(facts, 'your', 'the');
      body = 'Sets a tough problem' + (replySan ? ': ' + opp + ' must find ' + b(replySan) : '') + '. ' + (detail ? capFirst(detail) + '.' : 'Most other replies slip.');
      tip = 'Moves that leave only one safe reply put maximum pressure on your opponent.';
    } else if (L === 'best' || L === 'excellent' || L === 'good') {
      if (bothMateForMover && !facts.kingSafety.isCheckmate && L !== 'best') {
        body = 'Still leads to a forced checkmate.' + (bestSan && bestSan !== m.san && afterMateTotal > bestMate ? ' ' + b(bestSan) + ' mated faster in ' + b(bestMate) + '.' : '');
        tip = 'Keep checking forcing sequences until the mate is sealed.';
      } else {
        const lead = L === 'best'
          ? 'The strongest move here.'
          : L === 'excellent'
            ? 'Almost as good as the best move.'
            : 'A solid move' + (bestSan && bestSan !== m.san ? ', though ' + b(bestSan) + ' edged ahead' : '') + '.';
        let detail = tacticPhrase(facts, 'your', 'the');
        if (!detail) {
          if (L === 'good' && bestSan && bestSan !== m.san) detail = tacticPhrase(bestFacts, 'your', 'the');
          if (detail && L === 'good' && bestSan !== m.san) {
            detail = b(bestSan) + ' ' + detail;
          } else if (!detail) {
            detail = myWin >= 70 ? 'keeps your advantage in hand' : myWin <= 30 ? 'makes ' + opp + ' work hard' : 'keeps the balance';
          }
        }
        body = lead + ' ' + (detail.startsWith('<b>') ? detail : capFirst(detail)) + '.';
        if (L === 'good' && lossPts >= 3) body += ' Costs about ' + lossPts + '% winning chances.';
        if (facts.kingSafety.isCheckmate) tip = 'Checkmate ends the game immediately — always scan forcing checks first.';
        else if (moverForcesAfter > 0 || bothMateForMover) tip = 'Keep checking forcing sequences until the mate is sealed.';
        else if (facts.fork) tip = 'Double attacks force the opponent to give up one of the two targets.';
        else if (facts.pin.length) tip = 'Pins freeze key defenders — pile up pressure along the line.';
        else if (facts.discovered.some((d) => d.isCheck)) tip = 'A discovered check wins a tempo while the moving piece attacks elsewhere.';
        else if (facts.castle) tip = 'Castling protects your king and connects your rooks.';
        else if (facts.passedPawn.some((pp) => pp.pushed || (pp.isNew && pp.notable))) tip = 'Passed pawns force defenders back — push them carefully with support.';
        else tip = myWin >= 70 ? 'Keep your pieces active and deny counterplay.' : 'Stay active and look for your opponent’s next threat.';
      }
    } else if (bothMateForMover) {
      body = 'Still leads to a forced checkmate.' + (bestSan && bestSan !== m.san && afterMateTotal > bestMate ? ' ' + b(bestSan) + ' mated faster in ' + b(bestMate) + '.' : '');
      tip = 'When you have multiple forced mates, pick the shortest one you can calculate cleanly.';
    } else {
      /* inaccuracy, mistake, miss, blunder */
      const lost = r.wpBest <= 10;
      const sev = lost
        ? 'Understandable in a tough spot.'
        : L === 'blunder'
          ? 'A serious blunder.'
          : L === 'mistake'
            ? 'This is a mistake.'
            : L === 'miss'
              ? 'A missed chance.'
              : 'A small slip.';

      let reason = '';
      const bestPhrase = bestSan ? tacticPhrase(bestFacts, 'your', 'the') : null;
      const replyPhrase = replySan ? tacticPhrase(replyFacts, oppPoss, 'your') : null;
      const bestIsTactical = bestFacts && (
        bestFacts.fork || bestFacts.pin.length || bestFacts.discovered.length ||
        bestFacts.passedPawn.some((pp) => pp.pushed) || myGainBest >= 2.5
      );
      const replyIsTactical = replyFacts && (
        replyFacts.fork || replyFacts.pin.length || replyFacts.discovered.length
      );

      if (bestMate && !bothMateForMover && !facts.kingSafety.isCheckmate && !moverForcesAfter) {
        reason = b(bestSan) + ' forced checkmate in ' + b(bestMate) + '.';
      } else if (againstMate && replySan) {
        reason = 'Allows ' + b(replySan) + ', forcing checkmate in ' + b(againstMate) + '.';
      } else if (L === 'miss' && bestSan && bestIsTactical) {
        reason = bestFacts.fork || bestFacts.pin.length || bestFacts.discovered.length
          ? 'After ' + opp + '’s slip, ' + b(bestSan) + ' ' + bestPhrase + '.'
          : 'You could win ' + gainWords(myGainBest) + ' with ' + b(bestSan) + '.';
      } else if (oppGain >= 2.5 && replyMove && replyMove.captured && replySan) {
        reason = 'Lets ' + opp + ' play ' + b(replySan) + ' and win ' + gainWords(oppGain, replyMove.captured, replyMove.piece) + '.';
      } else if (hang && hang.gain >= 2.5) {
        reason = hang.defended
          ? 'Puts your ' + NAME[hang.piece] + ' on ' + b(hang.square) + ' under attack by ' + art(NAME[hang.by]) + ' (' + b(hang.san) + '), losing ' + gainWords(hang.gain, hang.piece, hang.by) + '.'
          : 'Leaves your ' + NAME[hang.piece] + ' on ' + b(hang.square) + ' undefended (' + b(hang.san) + ').';
      } else if (replyIsTactical && replySan && replyPhrase) {
        reason = 'Allows ' + b(replySan) + ', which ' + replyPhrase + '.';
      } else if (myGainBest >= 2.5 && bestSan) {
        reason = b(bestSan) + ' won ' + words(myGainBest) + (bestPhrase ? ' — it ' + bestPhrase : '') + '.';
      } else if (bestIsTactical && bestSan && bestPhrase) {
        reason = b(bestSan) + ' was stronger: it ' + bestPhrase + '.';
      } else if (hang && hang.gain >= 1) {
        reason = hang.defended
          ? 'Lets ' + opp + ' play ' + b(hang.san) + ', winning ' + gainWords(hang.gain, hang.piece, hang.by) + '.'
          : 'Leaves your ' + NAME[hang.piece] + ' on ' + b(hang.square) + ' undefended (' + b(hang.san) + ').';
      } else if (facts.kingSafety.shieldExposed) {
        reason = 'Exposes the pawn shield in front of your king.' + (bestSan ? ' ' + b(bestSan) + ' was safer.' : '');
      } else if (L === 'miss' && bestSan) {
        reason = opp + '’s last move slipped, and ' + b(bestSan) + (bestPhrase ? ' ' + bestPhrase : ' was much stronger') + '.';
      } else if (bestSan) {
        reason = b(bestSan) + ' was stronger' + (bestPhrase ? ': it ' + bestPhrase : '') + '.';
        if (replySan && replyPhrase && !lost) reason += ' ' + opp + ' replies ' + b(replySan) + '.';
      }

      const ew0 = evalWord(r.wpBest), ew1 = evalWord(r.wpAfter);
      const swing = (lost || (againstMate > 0 && lossVal < 2))
        ? ''
        : (ew0 === ew1
            ? ' Still ' + b(ew1) + ', down ' + lossPts + '% winning chances.'
            : ' Drops from ' + b(ew0) + ' to ' + b(ew1) + '.');
      const missedNote = (!lost && prev && ['mistake', 'blunder', 'inaccuracy'].includes(prev.label) && L !== 'miss' && prev.color !== r.color)
        ? ' ' + opp + ' had just slipped.'
        : '';
      body = sev + (reason ? ' ' + reason : '') + swing + missedNote;

      if (lost) tip = 'In tough spots, protect your pieces and make your opponent find accurate moves.';
      else if (bestMate || againstMate) tip = 'Scan checks and king threats on both sides before every move.';
      else if (hang && hang.gain >= 1) tip = 'Before moving, check if any piece you move or leave behind is undefended.';
      else if (oppGain >= 2.5 || replyIsTactical) tip = 'Ask what your opponent threatens next — especially checks, forks, and pins.';
      else if (bestIsTactical) tip = 'Look for forcing moves — forks, pins, discovered attacks — before quiet ones.';
      else if (facts.kingSafety.shieldExposed) tip = 'Keep the pawns in front of your castled king intact unless you gain something concrete.';
      else tip = 'Compare two candidate moves before playing, especially in calm positions.';
    }

    const title = pickTitle(L, facts, hang, oppGain, bestMate, againstMate, bothMateForMover);
    return { title, body, tip, facts };
  }

  /* a few lines for the summary: where the game turned */
  function takeaways(Chess, game, results, summary, opening) {
    const out = [];
    if (!game || !Array.isArray(game.moves) || !Array.isArray(results)) return out;
    const n = results.length; if (!n) return out;
    let worst = -1, best = -1;
    results.forEach((r, i) => {
      if (!r) return;
      if (worst < 0 || (r.loss || 0) > (results[worst].loss || 0)) worst = i;
      if (['brilliant', 'great'].includes(r.label) && (best < 0 || r.wpAfter > results[best].wpAfter || r.label === 'brilliant')) best = i;
    });
    const mv = (i) => (Math.floor(i / 2) + 1) + (i % 2 ? '…' : '.') + game.moves[i].san;
    if (worst >= 0 && (results[worst].loss || 0) >= 8) {
      const w = why(Chess, game, results, worst, opening);
      out.push({ ply: worst + 1, label: results[worst].label, title: 'Biggest turning point: ' + mv(worst), text: w.body });
    }
    if (best >= 0) {
      const w = why(Chess, game, results, best, opening);
      out.push({ ply: best + 1, label: results[best].label, title: 'Best moment: ' + mv(best), text: w.body });
    }
    return out;
  }

  return { why, takeaways, describe, evalWord, analyzeTactics };
});
