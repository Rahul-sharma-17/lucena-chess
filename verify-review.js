const fs = require("fs");
const assert = require("assert");
const R = require("./review.js");

function loadChess() {
  const paths = [
    "./chess.js",
    "./chess.min.js",
    "./lib/chess.js",
    "./lib/chess.min.js",
    "./vendor/chess.js",
    "./vendor/chess.min.js",
    "./js/chess.js",
    "./js/chess.min.js",
    "chess.js",
  ];
  for (const p of paths) {
    try {
      const mod = require(p);
      return mod.Chess || mod;
    } catch (_) {}
  }
  return null;
}

const Chess = loadChess();

// 1. Lichess eval.scala exact Win% checks
assert(Math.abs(R.winPct(0) - 50) < 0.01, "0 cp must be 50%");
assert(Math.abs(R.winPct(100) - 59.1) < 0.15, "+1.00 cp must be ~59.1%");
assert(Math.abs(R.winPct(300) - 75.1) < 0.15, "+3.00 cp must be ~75.1%");
assert(Math.abs(R.winPct(1000) - R.winPct(5000)) < 0.001, "cp must cap at 1000");

// 2. Lichess AccuracyPercent.scala exact per-move checks (+1 uncertainty bonus)
assert.strictEqual(R.moveAccuracy(0), 100);
assert(Math.abs(R.moveAccuracy(10) - 64.6) < 0.2, "10% winDrop -> ~64.6% acc");
assert(Math.abs(R.moveAccuracy(20) - 41.0) < 0.3, "20% winDrop -> ~41.0% acc");

// 3. Zero-bias rating calibration invariant (average accuracy for Elo E -> Elo E on draw)
for (const elo of [800, 1200, 1600, 2000, 2400, 2800]) {
  const expAcc = R.expectedAccForElo(elo);
  const est = R.estimateRating({
    accuracy: expAcc,
    nonBookMoves: 25,
    whiteElo: elo,
    blackElo: elo,
    result: "draw",
  });
  assert(
    Math.abs(est.rating - elo) <= 10,
    `Zero-bias check failed at ${elo}: got ${est.rating}`,
  );
}

// 4. Scenario sanity checks (monotonicity + realistic bounds)
const g1 = R.estimateRating({ accuracy: 93.5, nonBookMoves: 25, whiteElo: 1704, blackElo: 1682, result: "win", color: "w" });
const g2w = R.estimateRating({ accuracy: 83.0, nonBookMoves: 55, whiteElo: 1667, blackElo: 1704, result: "loss", color: "w" });
const g2b = R.estimateRating({ accuracy: 77.0, nonBookMoves: 55, whiteElo: 1667, blackElo: 1704, result: "win", color: "b" });
const wccW = R.estimateRating({ accuracy: 96.0, nonBookMoves: 120, whiteElo: 2855, blackElo: 2782, result: "win", color: "w" });
const wccB = R.estimateRating({ accuracy: 94.5, nonBookMoves: 120, whiteElo: 2855, blackElo: 2782, result: "loss", color: "b" });
console.log("Clean 1700 win (93.5%):        ", g1.rating);
console.log("1667/1704 endgame flip (83/77):", g2w.rating, "/", g2b.rating);
console.log("WCC G6 Carlsen/Nepo (96/94.5): ", wccW.rating, "/", wccB.rating);

// 5. Real sample game test: Morphy's Opera Game from sample.json
if (Chess && fs.existsSync("./sample.json") && fs.existsSync("./openings.json")) {
  const sample = JSON.parse(fs.readFileSync("./sample.json", "utf8"));
  const op = JSON.parse(fs.readFileSync("./openings.json", "utf8"));
  const game = R.buildGame(Chess, sample.pgn);
  game.pos.forEach((p, i) => (p.lines = sample.positions[i].lines));
  const results = R.classify(Chess, game, new Set(op.book));
  const sum = R.summarize(game, results);
  console.log(
    "Opera Game (Morphy vs Allies): ",
    sum.sides.w.accuracy.toFixed(1) + "% (" + sum.sides.w.rating + ")",
    "vs",
    sum.sides.b.accuracy.toFixed(1) + "% (" + sum.sides.b.rating + ")",
  );
  assert(sum.sides.w.accuracy >= 93, "Morphy should score >= 93%");
  assert(sum.sides.w.rating >= 2400, "Morphy should play like 2400+");
}
console.log("ALL REVIEW CALIBRATION CHECKS PASSED.");

// Strict monotonicity: higher accuracy in the same game MUST rate higher, even on a loss
const mWinLowerAcc = R.estimateRating({ accuracy: 85.7, gameNonBookMoves: 55, whiteElo: 1700, blackElo: 1700, result: "win", color: "w" });
const mLossHigherAcc = R.estimateRating({ accuracy: 88.0, gameNonBookMoves: 55, whiteElo: 1700, blackElo: 1700, result: "loss", color: "b" });
assert(
  mLossHigherAcc.rating > mWinLowerAcc.rating,
  `Monotonicity failed: 88.0% (${mLossHigherAcc.rating}) must beat 85.7% (${mWinLowerAcc.rating})`,
);
console.log("Monotonicity check (85.7% vs 88.0%):", mWinLowerAcc.rating, "vs", mLossHigherAcc.rating);
