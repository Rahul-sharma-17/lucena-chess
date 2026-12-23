const assert = require('assert');

// Shim browser `window` so your local browser-only chess.js loads in Node
global.window = global;
const chessMod = require('./chess.js');
const Chess = global.window.Chess || chessMod.Chess || chessMod;
const R = require('./review.js');

function testCase(name, fn) {
  try {
    fn();
    console.log('PASS:', name);
  } catch (err) {
    console.error('FAIL:', name, '\n ', err.message);
    process.exitCode = 1;
  }
}

function runSeq(startFen, sanMoves, linesPerPos) {
  const g = new Chess(startFen);
  const moves = [], pos = [];
  const snap = (idx) => {
    const legal = g.moves().length;
    return {
      fen: g.fen(), turn: g.turn(), legal, inCheck: g.in_check(),
      over: legal === 0 ? (g.in_check() ? 'mate' : 'draw') : null,
      lines: linesPerPos[idx] || [{ cp: 0, pv: [] }]
    };
  };
  pos.push(snap(0));
  sanMoves.forEach((san, i) => {
    const h = g.move(san);
    if (!h) throw new Error('Illegal move ' + san + ' at ' + g.fen());
    moves.push({
      san: h.san, uci: h.from + h.to + (h.promotion || ''),
      from: h.from, to: h.to, piece: h.piece, color: h.color,
      captured: h.captured, capture: /[ce]/.test(h.flags),
      promotion: h.promotion || null, flags: h.flags
    });
    pos.push(snap(i + 1));
  });
  return R.classify(Chess, { headers: {}, moves, pos }, null);
}

// 1. Your exact bug: R×N sac is Brilliant; King walking out of Knight fork MUST be Best
testCase('R×N sac is Brilliant; King walking out of Knight fork is Best', () => {
  const fen = '4k3/7p/r3n3/1N6/8/8/7P/4R1K1 w - - 0 1';
  const res = runSeq(fen, ['Rxe6+', 'Rxe6', 'Nc7+', 'Kf7', 'Nxe6'], [
    [{ cp: 180, pv: ['e1e6', 'a6e6', 'b5c7', 'e8f7', 'c7e6'] }, { cp: -50, pv: ['b5c7'] }],
    [{ cp: -180, pv: ['a6e6', 'b5c7'] }],
    [{ cp: 220, pv: ['b5c7', 'e8f7', 'c7e6'] }, { cp: -250, pv: ['g1f2'] }],
    [{ cp: -220, pv: ['e8f7', 'c7e6'] }, { cp: -230, pv: ['e8d7'] }],
    [{ cp: 220, pv: ['c7e6'] }],
    [{ cp: -220, pv: ['f7e6'] }]
  ]);
  assert.strictEqual(res[0].label, 'brilliant', 'Rxe6+ should be brilliant, got ' + res[0].label);
  assert.strictEqual(res[3].label, 'best', 'Kf7 King walk MUST be best, got ' + res[3].label);
});


// 2. Winning a Queen for a Rook is NOT a sacrifice
testCase('Rook taking defended Queen is NOT Brilliant', () => {
  const fen = '4k3/8/3p4/4q3/8/8/4R3/4K3 w - - 0 1';
  const res = runSeq(fen, ['Rxe5', 'dxe5'], [
    [{ cp: 350, pv: ['e2e5', 'd6e5'] }, { cp: -500, pv: ['e1d2'] }],
    [{ cp: -350, pv: ['d6e5'] }],
    [{ cp: 350, pv: ['e1e2'] }]
  ]);
  assert.notStrictEqual(res[0].label, 'brilliant', 'Rxe5 winning Q for R must not be brilliant');
});

// 3. Crushing-position rook blunder is NOT "Excellent"
testCase('Hanging a rook at +12 gets flagged as Inaccuracy/Mistake, not Excellent', () => {
  const fen = '4k3/8/8/8/8/8/4Q3/R3K3 w - - 0 1';
  const res = runSeq(fen, ['Ra8+'], [
    [{ cp: 1200, pv: ['e2e7'] }],
    [{ cp: -650, pv: ['e8d7'] }]
  ]);
  assert(['inaccuracy', 'mistake', 'blunder'].includes(res[0].label), 'Expected error label, got ' + res[0].label);
});

// 4. Slower forced mate (M3 -> M6) is never a Blunder
testCase('Slower forced mate is not a Blunder', () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const res = runSeq(fen, ['Re2'], [
    [{ mate: 3, pv: ['e1e8'] }],
    [{ mate: -6, pv: ['g8f8'] }]
  ]);
  assert.notStrictEqual(res[0].label, 'blunder', 'Slower mate must not be blunder');
  assert.notStrictEqual(res[0].label, 'mistake', 'Slower mate must not be mistake');
});
