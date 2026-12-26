/* Coach explanations: turns verified board state and search lines into concise, accurate chess coaching.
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
  const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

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
    try { return new Chess(fen).board(); } catch (e) { return null; }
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

  /* ---------- material & eval phrasing ---------- */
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
  function evalWord(e) {
    if (e == null) return 'unclear';
    if (e >= 90) return 'winning';
    if (e >= 70) return 'clearly better';
    if (e >= 58) return 'slightly better';
    if (e >= 42) return 'equal';
    if (e >= 30) return 'slightly worse';
    if (e >= 10) return 'clearly worse';
    return 'losing';
  }
  function materialDiffFor(board, color) {
    let diff = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p || p.type === 'k') continue;
        diff += (p.color === color ? 1 : -1) * VAL[p.type];
      }
    }
    return diff;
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
    if (t === 'k') return Math.abs(dr) <= 1 && Math.abs(dc) <= 1;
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
        if (p && p.color === byColor && pieceAttacksSq(board, r, c, p, trc.r, trc.c)) return true;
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
        if (p && p.color === byColor && pieceAttacksSq(board, r, c, p, trc.r, trc.c)) {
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

  function absPinRay(board, pr, pc, color) {
    const king = findKing(board, color);
    if (!king) return null;
    const dr = pr - king.r, dc = pc - king.c;
    if (dr === 0 && dc === 0) return null;
    const isOrth = dr === 0 || dc === 0;
    const isDiag = Math.abs(dr) === Math.abs(dc);
    if (!isOrth && !isDiag) return null;
    const sr = dr === 0 ? 0 : (dr > 0 ? 1 : -1);
    const sc = dc === 0 ? 0 : (dc > 0 ? 1 : -1);
    let r = king.r + sr, c = king.c + sc;
    while (r !== pr || c !== pc) {
      if (at(board, r, c)) return null;
      r += sr; c += sc;
    }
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

  function isDefendedOnBoard(board, targetSq, defColor, attackerFromSq) {
    const trc = sqToRC(targetSq);
    if (!trc) return false;
    const atkColor = oppOf(defColor);
    const arc = attackerFromSq ? sqToRC(attackerFromSq) : null;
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
          if ((sr === pin[0] && sc === pin[1]) || (sr === -pin[0] && sc === -pin[1])) return true;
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

  function isDefendedByPawn(board, r, c, color) {
    const pr = color === 'w' ? r + 1 : r - 1;
    for (const dc of [-1, 1]) {
      const p = at(board, pr, c + dc);
      if (p && p.color === color && p.type === 'p') return true;
    }
    return false;
  }

  function isKnightOutpost(board, r, c, color) {
    const rank = 8 - r;
    const inZone = c >= 2 && c <= 5 && (color === 'w' ? (rank >= 4 && rank <= 6) : (rank >= 3 && rank <= 5));
    if (!inZone || !isDefendedByPawn(board, r, c, color)) return false;
    const opp = oppOf(color);
    const startR = color === 'w' ? 0 : r + 1;
    const endR = color === 'w' ? r - 1 : 7;
    for (let rr = startR; rr <= endR; rr++) {
      for (const dc of [-1, 1]) {
        const p = at(board, rr, c + dc);
        if (p && p.color === opp && p.type === 'p') return false;
      }
    }
    return true;
  }

  /* Strict pin detection: skips bogus pawn-to-rook "pins" and defended high-value pinners */
  function findPinsFromSquare(board, pinnerSq, mover, beforeBoard) {
    const rc = sqToRC(pinnerSq);
    if (!rc) return [];
    const pinner = at(board, rc.r, rc.c);
    if (!pinner || pinner.color !== mover || !'brq'.includes(pinner.type)) return [];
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
            const isAbs = second.type === 'k' && (
              first.type !== 'p' ||
              attacksFromSquare(board, firstSq, first).length > 0 ||
              attackersGeo(board, firstSq, mover).length >= 2
            );
            const isRel =
              (second.type === 'q' || second.type === 'r') &&
              first.type !== 'p' &&
              VAL[second.type] > VAL[first.type] &&
              (VAL[pinner.type] < VAL[second.type] || !isDefendedOnBoard(board, secondSq, opp, pinnerSq));
            if (isAbs || isRel) {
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
      let fr = vrc.r + dr, fc = vrc.c + dc;
      while (fr >= 0 && fr < 8 && fc >= 0 && fc < 8) {
        const p = afterBoard[fr][fc];
        if (p) {
          if (p.color === opp) {
            const targetSq = rcToSq(fr, fc);
            const isCheck = p.type === 'k';
            const defended = isCheck ? false : isDefendedOnBoard(afterBoard, targetSq, opp, sliderSq);
            const isValuable = 'nbrq'.includes(p.type) && (
              p.type === 'q' || VAL[p.type] > VAL[slider.type] || !defended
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
        const p = at(board, r, king.c + dc);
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

  function filePawnCounts(board, col, mover) {
    let own = 0, opp = 0;
    for (let r = 0; r < 8; r++) {
      const p = board[r][cIndex(col)];
      if (p && p.type === 'p') {
        if (p.color === mover) own++; else opp++;
      }
    }
    return { own, opp };
  }
  function cIndex(col) { return col; }

  function detectConnectedRooks(beforeBoard, afterBoard, fromRC, mover) {
    const backRow = mover === 'w' ? 7 : 0;
    if (fromRC.r !== backRow) return false;
    const rooks = [];
    for (let c = 0; c < 8; c++) {
      const p = afterBoard[backRow][c];
      if (p && p.color === mover && p.type === 'r') rooks.push(c);
    }
    if (rooks.length < 2) return false;
    const c1 = rooks[0], c2 = rooks[rooks.length - 1];
    if (fromRC.c <= c1 || fromRC.c >= c2) return false;
    for (let c = c1 + 1; c < c2; c++) {
      if (afterBoard[backRow][c]) return false;
    }
    return true;
  }

  function detectDefendedThreat(beforeBoard, afterBoard, mv, movedPiece, mover) {
    const opp = oppOf(mover);
    const toRC = sqToRC(mv.to);
    if (!toRC) return null;
    let best = null;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = rcToSq(r, c);
        if (sq === mv.to || sq === mv.from) continue;
        const p = afterBoard[r][c];
        if (!p || p.color !== mover || p.type === 'k') continue;
        if (!pieceAttacksSq(afterBoard, toRC.r, toRC.c, movedPiece, r, c)) continue;
        const bp = beforeBoard[r][c];
        if (!bp || bp.color !== mover || bp.type !== p.type) continue;
        const atks = attackersGeo(beforeBoard, sq, opp);
        if (!atks.length) continue;
        const wasDef = isDefendedOnBoard(beforeBoard, sq, mover, null);
        const minAtk = Math.min(...atks.map((a) => (a.piece === 'k' ? 0 : VAL[a.piece])));
        const defCountBefore = attackersGeo(beforeBoard, sq, mover).length;
        if (!wasDef || minAtk < VAL[p.type] || atks.length > defCountBefore) {
          if (!best || VAL[p.type] > VAL[best.piece]) {
            best = { piece: p.type, square: sq };
          }
        }
      }
    }
    return best;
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
      promote: null,
      wasInCheck: false,
      defends: null,
      matDiff: 0,
      isEndgame: false,
      positional: {}
    };
  }

  /* ---------- board-state tactical + positional analyzer ---------- */
  function analyzeTactics(Chess, beforeFen, afterFen, move, bestPv, replyPv) {
    const out = emptyFacts();
    if (!Chess || !beforeFen) return out;
    let beforeChess, afterChess, mv, wasInCheck = false;
    try {
      beforeChess = new Chess(beforeFen);
      wasInCheck = beforeChess.in_check();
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

    const movedPiece = at(afterBoard, toRC.r, toRC.c);
    if (!movedPiece || movedPiece.color !== mover) return out;

    out.wasInCheck = wasInCheck;
    out.matDiff = materialDiffFor(beforeBoard, mover);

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
      const capWasDefended = isDefendedOnBoard(beforeBoard, capSq, opp, mv.from);
      out.capture = { piece: mv.captured, square: capSq, wasDefended: capWasDefended };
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

    // 3. Escape
    if (!mv.captured && mv.piece !== 'k' && !wasInCheck) {
      const threats = attackersGeo(beforeBoard, mv.from, opp);
      if (threats.length) {
        const minAtk = Math.min(...threats.map((a) => (a.piece === 'k' ? 0 : VAL[a.piece])));
        const wasDef = isDefendedOnBoard(beforeBoard, mv.from, mover, null);
        if (minAtk < VAL[mv.piece] || (!wasDef && VAL[mv.piece] >= 3)) {
          out.escape = true;
        }
      }
    }

    // 4. Hanging pieces belonging to mover in afterFen
    if (!afterChess.in_checkmate()) {
      const bySquare = new Map();
      let legalCaps = [];
      try { legalCaps = afterChess.moves({ verbose: true }).filter((x) => x.captured); } catch (e) { legalCaps = []; }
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
          defended = h.moves({ verbose: true }).some((r) => r.to === cap.to && r.captured);
        } catch (e) { continue; }

        const victimVal = VAL[cap.captured];
        const atkVal = cap.piece === 'k' ? 0 : VAL[cap.piece];
        const gain = !defended ? victimVal : (atkVal < victimVal ? victimVal - atkVal : 0);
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

    // 5. Attacks & Fork
    const activeSquares = [mv.to];
    let rookTo = null;
    if (out.castle === 'kingside') rookTo = mover === 'w' ? 'f1' : 'f8';
    else if (out.castle === 'queenside') rookTo = mover === 'w' ? 'd1' : 'd8';
    if (rookTo) activeSquares.push(rookTo);

    const movedHits = attacksFromSquare(afterBoard, mv.to, movedPiece).map((h) => ({
      piece: h.piece,
      square: h.square,
      defended: h.piece === 'k' ? false : isDefendedOnBoard(afterBoard, h.square, opp, mv.to)
    }));
    const qualTargets = movedHits.filter((h) => {
      if (h.piece === 'k') return true;
      if (movedPiece.type === 'k') return !h.defended;
      return VAL[h.piece] > VAL[movedPiece.type] || !h.defended;
    }).sort((a, b2) => (TARGET_RANK[b2.piece] - TARGET_RANK[a.piece]) || (Number(a.defended) - Number(b2.defended)));
    out.attacks = qualTargets;
    const movedIsHung = out.hanging.some((h) => h.wasMoved && h.gain >= 2);
    if (!movedIsHung && qualTargets.length >= 2 && qualTargets.some((t) => t.piece !== 'p')) {
      out.fork = { by: movedPiece.type, bySquare: mv.to, targets: qualTargets };
    }

    // 6. Pins
    const pins = [];
    for (const sq of activeSquares) {
      for (const pn of findPinsFromSquare(afterBoard, sq, mover, beforeBoard)) pins.push(pn);
    }
    pins.sort((a, b2) => (Number(b2.absolute) - Number(a.absolute)) || (TARGET_RANK[b2.target] - TARGET_RANK[a.target]));
    out.pin = pins;

    // 7. Discovered attack / check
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
        if (shieldPawnCount(afterBoard, myAfterKing, mover) < shieldPawnCount(beforeBoard, myBeforeKing, mover)) {
          shieldExposed = true;
        }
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

    // 9. Endgame check & passed pawns
    let nonPawnMinorMajor = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = afterBoard[r][c];
        if (p && 'qrbn'.includes(p.type)) nonPawnMinorMajor++;
      }
    }
    const isEndgame = nonPawnMinorMajor <= 6;
    out.isEndgame = isEndgame;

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
        passers.push({ square: sq, rank, file: FILES[c], color: mover, advanced, pushed, isNew, notable });
      }
    }
    passers.sort((a, b2) =>
      (Number(b2.pushed) - Number(a.pushed)) ||
      (Number(b2.isNew) - Number(a.isNew)) ||
      ((mover === 'w' ? b2.rank : 9 - b2.rank) - (mover === 'w' ? a.rank : 9 - a.rank))
    );
    out.passedPawn = passers;

    // 10. Defending a threatened piece
    if (!mv.captured && !wasInCheck) {
      out.defends = detectDefendedThreat(beforeBoard, afterBoard, mv, movedPiece, mover);
    }

    // 11. Positional motifs (strictly verified from board state)
    const pos = {};
    if (movedPiece.type === 'r' && !out.castle) {
      const rank = 8 - toRC.r;
      if ((mover === 'w' ? rank === 7 : rank === 2) && fromRC.r !== toRC.r) pos.seventhRank = true;
      if (fromRC.c !== toRC.c) {
        const fc = filePawnCounts(afterBoard, toRC.c, mover);
        if (fc.own === 0 && fc.opp === 0) pos.openFile = FILES[toRC.c];
        else if (fc.own === 0 && fc.opp > 0) pos.halfOpenFile = FILES[toRC.c];
      }
    }
    if (movedPiece.type === 'n' && !mv.captured && isKnightOutpost(afterBoard, toRC.r, toRC.c, mover)) {
      pos.outpost = mv.to;
    }
    if (movedPiece.type === 'b' && !mv.captured && mv.from[1] === back) {
      const fianSq = mover === 'w' ? ['b2', 'g2'] : ['b7', 'g7'];
      if (fianSq.includes(mv.to)) pos.fianchetto = mv.to;
    }
    if (movedPiece.type !== 'r' && !out.castle && detectConnectedRooks(beforeBoard, afterBoard, fromRC, mover)) {
      pos.connectsRooks = true;
    }
    if (movedPiece.type === 'p' && !mv.captured) {
      // Pawn kicking an enemy piece
      const kicked = movedHits.find((h) => 'nbrq'.includes(h.piece));
      if (kicked) pos.kicks = { piece: kicked.piece, square: kicked.square };
      // Pawn challenging a center pawn
      const centerHit = movedHits.find((h) => h.piece === 'p' && 'cdef'.includes(h.square[0]) && '45'.includes(h.square[1]));
      if (centerHit) pos.pawnBreak = { square: mv.to, targetSquare: centerHit.square };
      // Pawn reinforcing a friendly center pawn
      const dir = mover === 'w' ? -1 : 1;
      for (const dc of [-1, 1]) {
        const ar = toRC.r + dir, ac = toRC.c + dc;
        const ally = at(afterBoard, ar, ac);
        const asq = rcToSq(ar, ac);
        if (ally && ally.color === mover && ally.type === 'p' && asq && 'de'.includes(asq[0]) && '45'.includes(asq[1])) {
          pos.reinforces = asq;
        }
      }
      // Luft for castled king
      if (myAfterKing && !pos.kicks && !pos.pawnBreak) {
        const backRow = mover === 'w' ? 7 : 0;
        const startPawnRow = mover === 'w' ? 6 : 1;
        const oneStep = Math.abs(toRC.r - fromRC.r) === 1;
        const sameWing = Math.abs(toRC.c - myAfterKing.c) <= 1;
        if (myAfterKing.r === backRow && (myAfterKing.c <= 2 || myAfterKing.c >= 5) && fromRC.r === startPawnRow && oneStep && sameWing) {
          pos.luft = true;
        }
      }
    }
    if (isEndgame && movedPiece.type === 'k' && !out.castle && !wasInCheck) {
      const dBefore = Math.hypot(fromRC.r - 3.5, fromRC.c - 3.5);
      const dAfter = Math.hypot(toRC.r - 3.5, toRC.c - 3.5);
      if (dAfter < dBefore - 0.3) pos.kingCentralize = true;
    }
    if (mv.captured && fromRC.c !== toRC.c && mv.piece === 'p') {
      const fc = filePawnCounts(afterBoard, fromRC.c, mover);
      if (fc.own === 0) pos.openedFile = FILES[fromRC.c];
    }
    out.positional = pos;

    // 12. PV material gain & forced mate threats
    const bestLine = normalizeLine(bestPv);
    const replyLine = normalizeLine(replyPv);
    out.pvGain = {
      best: bestLine ? -safeNetSacrifice(Chess, beforeFen, bestLine) : 0,
      against: replyLine ? -safeNetSacrifice(Chess, afterFen, replyLine) : 0
    };

    const forMover = bestLine && bestLine.mate != null && bestLine.mate > 0 ? bestLine.mate : 0;
    const againstMover = replyLine && replyLine.mate != null && replyLine.mate > 0 ? replyLine.mate : 0;
    const moverForces = replyLine && replyLine.mate != null && replyLine.mate < 0 ? Math.abs(replyLine.mate) : 0;
    if (isCheckmate || forMover > 0 || againstMover > 0 || moverForces > 0) {
      out.mateThreat = {
        kind: isCheckmate ? 'checkmate' : againstMover > 0 ? 'against' : moverForces > 0 ? 'forces' : 'for',
        forMover,
        againstMover,
        moverForces,
        bestMateSan: forMover && bestLine && bestLine.pv && bestLine.pv[0] ? sanOf(Chess, beforeFen, bestLine.pv[0]) : null,
        againstMateSan: againstMover && replyLine && replyLine.pv && replyLine.pv[0] ? sanOf(Chess, afterFen, replyLine.pv[0]) : null
      };
    }

    return out;
  }

  /* ---------- concise, human-sounding tactical & positional phrasing ---------- */
  function tacticPhrase(t, actorPoss, victimPoss, ctx) {
    if (!t || !t.move) return null;
    const m = t.move;
    const pos = t.positional || {};
    const own = actorPoss === 'your' ? 'your ' : actorPoss;
    const vic = victimPoss === 'your' ? 'your ' : victimPoss === 'the' ? 'the ' : victimPoss;
    const prevMove = ctx && ctx.prevMove ? ctx.prevMove : null;
    const isRecapture = Boolean(prevMove && m.captured && prevMove.to === m.to && prevMove.captured);

    if (t.kingSafety.isCheckmate) return 'delivers checkmate';
    if (t.mateThreat && t.mateThreat.moverForces > 0) {
      return t.mateThreat.moverForces === 1
        ? 'sets up unstoppable checkmate next move'
        : 'forces checkmate in ' + b(t.mateThreat.moverForces) + ' moves';
    }
    if (t.discovered.length && t.discovered[0].isCheck) {
      const d = t.discovered[0];
      if (t.kingSafety.doubleCheck) return 'delivers double check with ' + own + NAME[d.by] + ' on ' + b(d.bySquare);
      return 'uncovers a check from ' + own + NAME[d.by] + ' on ' + b(d.bySquare);
    }
    if (t.fork) {
      const t0 = t.fork.targets[0], t1 = t.fork.targets[1];
      if (t0.piece === 'k') {
        return 'checks ' + vic + 'king and attacks ' + vic + NAME[t1.piece] + ' on ' + b(t1.square);
      }
      return 'forks ' + vic + NAME[t0.piece] + ' on ' + b(t0.square) + ' and ' + vic + NAME[t1.piece] + ' on ' + b(t1.square);
    }
    if (t.pin.length) {
      const pn = t.pin[0];
      return 'pins ' + vic + NAME[pn.pinned] + ' on ' + b(pn.pinnedSquare) + ' to ' + vic + NAME[pn.target] + ' on ' + b(pn.targetSquare);
    }
    if (t.discovered.length) {
      const d = t.discovered[0];
      return 'unleashes a discovered attack on ' + vic + NAME[d.target] + ' on ' + b(d.targetSquare);
    }
    if (t.promote) return 'promotes to ' + art(NAME[t.promote]);
    if (t.castle) return 'tucks ' + own + 'king to safety and activates the rook';

    // Escaping or blocking check
    if (t.wasInCheck) {
      if (m.piece === 'k') return 'steps ' + own + 'king out of check';
      if (m.captured) return 'eliminates the checking ' + NAME[m.captured] + ' on ' + b(m.to);
      return 'blocks the check on ' + b(m.to);
    }

    // Meaningful capture phrasing (skip robotic "takes the X on Y")
    if (t.capture) {
      if (isRecapture) {
        if (pos.openedFile) return 'recaptures and opens the ' + b(pos.openedFile + '-file');
        return 'recaptures on ' + b(m.to) + (t.matDiff >= 2 ? ' and keeps the material lead' : '');
      }
      if (!t.capture.wasDefended && VAL[t.capture.piece] >= 1) {
        return 'wins the undefended ' + NAME[t.capture.piece] + ' on ' + b(t.capture.square);
      }
      if (VAL[t.capture.piece] > VAL[m.origPiece]) {
        return 'wins ' + gainWords(VAL[t.capture.piece] - VAL[m.origPiece], t.capture.piece, m.origPiece) + ' on ' + b(t.capture.square);
      }
      if (m.origPiece === 'q' && t.capture.piece === 'q') {
        return t.matDiff >= 2 ? 'trades queens to simplify the extra material' : 'forces a queen trade on ' + b(m.to);
      }
      if (VAL[t.capture.piece] === VAL[m.origPiece] && t.matDiff >= 2) {
        return 'trades off ' + NAME[t.capture.piece] + 's to simplify your material edge';
      }
      if (pos.openedFile) return 'captures on ' + b(m.to) + ' and opens the ' + b(pos.openedFile + '-file');
      if (t.passedPawn.some((pp) => pp.isNew && pp.notable)) {
        return 'captures on ' + b(m.to) + ' and creates a passed pawn';
      }
      return 'trades on ' + b(m.to);
    }

    // Passed pawn push
    if (t.passedPawn.length && t.passedPawn[0].pushed) {
      return 'pushes the passed pawn to ' + b(t.passedPawn[0].square);
    }

    // Check
    if (t.kingSafety.isCheck) return 'gives check and seizes the initiative';

    // Rook invasions & open files
    if (pos.seventhRank) return 'invades the 7th rank with ' + own + 'rook';
    if (pos.openFile) return 'claims the open ' + b(pos.openFile + '-file');
    if (pos.halfOpenFile) return 'lines up the rook on the half-open ' + b(pos.halfOpenFile + '-file');

    // Outpost & fianchetto
    if (pos.outpost) return 'plants ' + own + 'knight on a strong outpost on ' + b(pos.outpost);
    if (pos.fianchetto) return 'fianchettoes the bishop onto the long diagonal';

    // Defending a threatened piece (optionally while developing)
    if (t.defends) {
      return (t.develop ? 'develops the ' + NAME[m.piece] + ' and ' : '') +
        'defends ' + own + NAME[t.defends.piece] + ' on ' + b(t.defends.square);
    }

    // Kicking an enemy piece or central pawn break
    if (pos.kicks) return 'drives back ' + vic + NAME[pos.kicks.piece] + ' on ' + b(pos.kicks.square);
    if (pos.pawnBreak) return 'challenges the center against ' + b(pos.pawnBreak.targetSquare);

    // Attacking a high-value or loose piece
    const bigAttack = t.attacks.find((a) => a.piece !== 'p');
    if (bigAttack) return 'puts pressure on ' + vic + NAME[bigAttack.piece] + ' on ' + b(bigAttack.square);

    // Escape from threat
    if (t.escape) return 'moves the ' + NAME[m.origPiece] + ' to safety';

    // Reinforcing center pawn, connecting rooks, endgame king, luft
    if (pos.reinforces) return 'reinforces the ' + b(pos.reinforces) + ' pawn';
    if (pos.connectsRooks) return 'develops the ' + NAME[m.piece] + ' and connects the rooks';
    if (pos.kingCentralize) return 'activates the king toward the center for the endgame';
    if (pos.luft) return 'gives ' + own + 'king breathing room';

    // Standard development / center
    if (t.develop) return 'develops the ' + NAME[m.piece] + ' toward active squares';
    if (t.center) return 'fights for central control';

    if (t.attacks.length) {
      const a = t.attacks[0];
      return 'targets the loose ' + NAME[a.piece] + ' on ' + b(a.square);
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

  /* ---------- concise coach wording (1-2 sharp sentences, zero boilerplate) ---------- */
  function why(Chess, game, results, i, opening) {
    if (!game || !Array.isArray(game.moves) || !Array.isArray(game.pos) || !Array.isArray(results)) {
      return { title: null, body: '', tip: '', facts: emptyFacts() };
    }
    const m = game.moves[i], p = game.pos[i], q = game.pos[i + 1], r = results[i];
    if (!m || !p || !q || !r) {
      return { title: null, body: '', tip: '', facts: emptyFacts() };
    }
    const prevMove = i > 0 ? game.moves[i - 1] : null;
    const pLines = Array.isArray(p.lines) ? p.lines : [];
    const qLines = Array.isArray(q.lines) ? q.lines : [];
    const opp = SIDE[oppOf(m.color)];
    const oppPoss = opp + "'s ";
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
    const ctx = { prevMove };
    const L = r.label;
    let body = '';

    if (L === 'book') {
      const detail = tacticPhrase(facts, 'your', 'the', ctx);
      if (opening) {
        body = b(opening) + (detail ? ' — ' + detail + '.' : ' theory.');
      } else {
        body = detail ? 'Opening theory — ' + detail + '.' : 'Standard opening theory.';
      }
    } else if (L === 'forced') {
      body = facts.kingSafety.isCheckmate ? 'The only legal move — and it delivers checkmate.' : 'The only legal move on the board.';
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
      if (mateIn > 0) {
        const rem = mateIn - 1 > 0 ? mateIn - 1 : 1;
        body = takes && thenSan
          ? 'Sacrifices ' + b(sacLabel) + ' — if ' + opp + ' takes with ' + b(thenSan) + ', you force mate in ' + b(rem) + '.'
          : 'Sacrifices ' + b(sacLabel) + ' to force checkmate in ' + b(mateIn) + '.';
      } else if (takes && thenSan) {
        body = 'Sacrifices ' + b(sacLabel) + ' — after ' + b(thenSan) + ', your attack and piece activity leave you ' + b(evalWord(myWin)) + '.';
      } else if (thenSan) {
        body = 'Sacrifices ' + b(sacLabel) + ' — ' + opp + ' does best to decline with ' + b(thenSan) + ', leaving you ' + b(evalWord(myWin)) + '.';
      } else {
        body = 'Sacrifices ' + b(sacLabel) + ' for decisive initiative, staying ' + b(evalWord(myWin)) + '.';
      }
    } else if (L === 'great') {
      const detail = tacticPhrase(facts, 'your', 'the', ctx);
      const lead = myWin >= 60 ? 'The only move that keeps your edge' : 'The only move that holds the position';
      body = detail ? lead + ' — ' + detail + '.' : lead + '; every other move loses ground.';
    } else if (L === 'tricky') {
      const detail = tacticPhrase(facts, 'your', 'the', ctx);
      body = 'Sets a sharp trap' + (replySan ? ' — ' + opp + ' has to find ' + b(replySan) : '') + '.' +
        (detail ? ' ' + capFirst(detail) + '.' : '');
    } else if (L === 'best' || L === 'excellent' || L === 'good') {
      if (bothMateForMover && !facts.kingSafety.isCheckmate && L !== 'best') {
        body = 'Still forces checkmate' +
          (bestSan && bestSan !== m.san && afterMateTotal > bestMate ? ', though ' + b(bestSan) + ' mated faster in ' + b(bestMate) : '') + '.';
      } else {
        const ownDetail = tacticPhrase(facts, 'your', 'the', ctx);
        const altDetail = (L === 'good' && bestSan && bestSan !== m.san) ? tacticPhrase(bestFacts, 'your', 'the', ctx) : null;
        if (L === 'good' && bestSan && bestSan !== m.san) {
          if (ownDetail) {
            body = capFirst(ownDetail) + ', though ' + b(bestSan) + ' was slightly stronger' +
              (altDetail && altDetail !== ownDetail ? ' (' + altDetail + ')' : '') + '.';
          } else if (altDetail) {
            body = 'Playable, though ' + b(bestSan) + ' was stronger — it ' + altDetail + '.';
          } else {
            body = 'Solid move, though ' + b(bestSan) + ' kept a slightly tighter grip.';
          }
        } else if (ownDetail) {
          body = capFirst(ownDetail) + '.';
        } else {
          body = myWin >= 75
            ? 'Keeps full control and shuts down ' + opp + '’s counterplay.'
            : myWin <= 25
              ? 'Puts up the toughest resistance available.'
              : 'Improves piece coordination and keeps the position balanced.';
        }
      }
    } else if (bothMateForMover) {
      body = 'Still forces checkmate' +
        (bestSan && bestSan !== m.san && afterMateTotal > bestMate ? ', though ' + b(bestSan) + ' mated faster in ' + b(bestMate) : '') + '.';
    } else {
      /* inaccuracy, mistake, miss, blunder */
      const lost = r.wpBest <= 10;
      const bestPhrase = bestSan ? tacticPhrase(bestFacts, 'your', 'the', ctx) : null;
      const replyPhrase = replySan ? tacticPhrase(replyFacts, oppPoss, 'your', { prevMove: m }) : null;
      const bestIsTactical = Boolean(bestFacts && (
        bestFacts.fork || bestFacts.pin.length || bestFacts.discovered.length ||
        bestFacts.passedPawn.some((pp) => pp.pushed) || myGainBest >= 2.5
      ));
      const replyIsTactical = Boolean(replyFacts && (
        replyFacts.fork || replyFacts.pin.length || replyFacts.discovered.length
      ));

      const altFollow = (!lost && bestSan && bestSan !== m.san)
        ? (' ' + b(bestSan) + (bestPhrase ? ' ' + bestPhrase : ' was stronger') + '.')
        : '';

      if (bestMate && !bothMateForMover && !facts.kingSafety.isCheckmate && !moverForcesAfter) {
        body = bestMate === 1
          ? 'Missed checkmate in one with ' + b(bestSan) + '.'
          : 'Missed forced checkmate in ' + b(bestMate) + ' starting with ' + b(bestSan) + '.';
      } else if (againstMate && replySan) {
        body = againstMate === 1
          ? 'Walks into checkmate with ' + b(replySan) + '.'
          : 'Allows ' + b(replySan) + ', forcing checkmate in ' + b(againstMate) + '.';
        if (!lost && bestSan && bestSan !== m.san) body += ' ' + b(bestSan) + ' kept the king alive.';
      } else if (L === 'miss' && bestSan && bestIsTactical) {
        body = (bestFacts.fork || bestFacts.pin.length || bestFacts.discovered.length)
          ? 'Missed ' + b(bestSan) + ', which ' + bestPhrase + '.'
          : 'Missed ' + b(bestSan) + ', winning ' + gainWords(myGainBest) + '.';
      } else if (oppGain >= 2.5 && replyMove && replyMove.captured && replySan) {
        body = replyMove.to === m.to
          ? 'Drops the ' + NAME[replyMove.captured] + ' on ' + b(m.to) + ' to ' + b(replySan) + '.'
          : 'Allows ' + b(replySan) + ', winning ' + gainWords(oppGain, replyMove.captured, replyMove.piece) + '.';
        if (!lost && bestSan && bestSan !== m.san) body += ' ' + b(bestSan) + ' was safer.';
      } else if (hang && hang.gain >= 2.5) {
        body = hang.defended
          ? 'Drops ' + gainWords(hang.gain, hang.piece, hang.by) + ' after ' + b(hang.san) + '.'
          : 'Leaves the ' + NAME[hang.piece] + ' on ' + b(hang.square) + ' hanging to ' + b(hang.san) + '.';
        if (!lost && bestSan && bestSan !== m.san) body += ' ' + b(bestSan) + ' kept everything safe.';
      } else if (replyIsTactical && replySan && replyPhrase) {
        body = 'Allows ' + b(replySan) + ', which ' + replyPhrase + '.';
        if (!lost && bestSan && bestSan !== m.san) body += ' ' + b(bestSan) + ' prevented it.';
      } else if (oppGain >= 2.5 && replySan) {
        body = 'Allows ' + b(replySan) + ', winning ' + words(oppGain) + ' in the follow-up.';
        if (!lost && bestSan && bestSan !== m.san) body += ' ' + b(bestSan) + ' avoided the tactic.';
      } else if (myGainBest >= 2.5 && bestSan) {
        body = b(bestSan) + ' won ' + words(myGainBest) + (bestPhrase ? ' (' + bestPhrase + ')' : '') + '.';
      } else if (bestIsTactical && bestSan && bestPhrase) {
        body = b(bestSan) + ' was much stronger — it ' + bestPhrase + '.';
      } else if (hang && hang.gain >= 1) {
        body = 'Drops the ' + NAME[hang.piece] + ' on ' + b(hang.square) + ' to ' + b(hang.san) + '.' + altFollow;
      } else if (facts.kingSafety.shieldExposed) {
        body = 'Weakens the pawns shielding your king' + (replySan ? ', inviting ' + b(replySan) : '') + '.' +
          (!lost && bestSan && bestSan !== m.san ? ' ' + b(bestSan) + ' was safer.' : '');
      } else if (facts.kingSafety.lostCastlingRight) {
        body = 'Gives up castling rights unnecessarily.' + altFollow;
      } else if (L === 'miss' && bestSan) {
        body = 'Missed a chance to punish ' + opp + '’s slip — ' + b(bestSan) + (bestPhrase ? ' ' + bestPhrase : ' was much stronger') + '.';
      } else if (lost) {
        body = 'Tough position — ' + (bestSan ? b(bestSan) + ' offered the best chance to resist.' : 'few good options remain.');
      } else if (bestSan && bestPhrase) {
        body = b(bestSan) + ' was stronger — it ' + bestPhrase + '.';
      } else if (replySan && replyPhrase) {
        body = 'Lets ' + opp + ' play ' + b(replySan) + ', which ' + replyPhrase + '.' +
          (bestSan && bestSan !== m.san ? ' ' + b(bestSan) + ' was more accurate.' : '');
      } else if (bestSan) {
        const ew0 = evalWord(r.wpBest), ew1 = evalWord(r.wpAfter);
        body = b(bestSan) + ' was more accurate' +
          (ew0 !== ew1 ? ', keeping the game ' + b(ew0) + ' instead of ' + b(ew1) : '') + '.';
      } else {
        body = 'Loses some of your control over the position.';
      }
    }

    const title = pickTitle(L, facts, hang, oppGain, bestMate, againstMate, bothMateForMover);
    return { title, body, tip: '', facts };
  }

  /* Summary turning points */
  function takeaways(Chess, game, results, summary, opening) {
    const out = [];
    if (!game || !Array.isArray(game.moves) || !Array.isArray(results)) return out;
    if (!results.length) return out;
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
