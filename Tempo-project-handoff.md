# Tempo: project handoff for another AI

Paste this whole file into the new AI together with `chess-review-site.zip` (the full source). The code is the source of truth; this file explains the intent, the decisions and the open issues.

## 1. What the user wants

- User: r_sharma10 on chess.com, in India (IST). Uses both the Claude phone app and a computer.
- Goal: a **free website that works like chess.com Game Review**, so they can analyze their own games without paying for a subscription.
- It must have: all move labels (brilliant, great, best, excellent, good, book, inaccuracy, mistake, miss, blunder), a precision score per player, a play-strength estimate, a coach, an embedded Stockfish engine with best moves and lines, and a good-looking UI.
- It must **not feel like a clone**. The user asked to treat it as a real service. So it is called **Tempo**, and chess.com's names are replaced (see section 5).
- The board look was praised ("looks fantastic"). Keep it.
- The page must open on the "Analyze your game" page, never on a sample game. The + / new-review button must clear the old PGN.
- No Magnus Carlsen likeness. The assistant declined to draw or fetch a real person's face. The coach picker has six original cartoon coaches and a "Use my picture" tile where the user uploads their own image (stored only in the browser).

## 2. The app (what exists)

- Pure browser app. No server. Stockfish 19 (lite, single-thread WASM) runs in Web Workers. Chess rules from `chess.js` 0.13.4 (classic script).
- Delivered two ways:
  1. A multi-file Claude artifact (title "Tempo · free chess game coach").
  2. `chess-review-site.zip`, which the user can host on any static host (GitHub Pages, Netlify). Only the zip build can fetch games by chess.com username, because artifacts block outbound requests.
- Views: Landing/load page (paste PGN or chess.com username, depth choice), Summary (coach bubble, graph, both players' precision and play strength, move-label counts, phases), Review (board, coach explanation per move, move list, engine lines, graph), Free play (user moves pieces and the engine grades them).
- Analysis depth options: **Quick 14, Balanced 16 (default), Deep 20**. "Go deeper" keeps searching the current position (depth 24).
- **Parallel analysis:** one engine per CPU core minus one (max 8 on desktop, 4 on phones), sharing one list of positions. Helpers are terminated after the review.
- Review screen buttons: Best move, Key moves (steps only through big swings), Retry, Flip, Summary. Key moments are NOT shown on the Summary (the user asked for that to be removed).

## 3. Files (in the zip)

| File | Role |
|---|---|
| `index.html` | Page markup (generated from `index.src.html` plus `pieces.fragment`, which holds the SVG chess pieces) |
| `style.css` | Dark theme, desktop two-column review layout, mobile layout, gold primary button |
| `app.js` | All UI logic, state, engine use, parallel analysis, free play, coach picker |
| `review.js` | Scoring and labels: win%, classify, summarize, phases (global `ChessReview`) |
| `explain.js` | Coach wording for each move (global `Explain`) |
| `coaches.js` | Six cartoon coaches plus the custom-picture coach |
| `engine.js` | UCI wrapper around the Stockfish worker |
| `chess.js` | chess.js 0.13.4 |
| `openings.json` | Opening names and book positions |
| `sample.json` | Pre-analyzed Opera Game (not shown on start) |
| `stockfish/` | Stockfish 19 lite single-thread JS and WASM |

Dev note: `index.html` is produced by replacing the `<!--PIECES-->` marker in `index.src.html` with `pieces.fragment`. Edit the `.src.html`, then regenerate.

## 4. How labels and scores work (review.js)

- Win percentage from engine centipawns (Lichess formula): `winPct(cp) = 50 + 50*(2/(1+exp(-0.00368208*cp)) - 1)`.
- **Rating-aware:** for lower-rated players the curve is flattened, `k = 0.00368208 * clamp(0.7 + 0.3*(elo-800)/1700, 0.7, 1)`. Labels use this; precision uses the plain curve.
- Per-move precision: `103.1668*exp(-0.04354*(winBefore - winAfter)) - 3.1669`.
- Label thresholds (win% points lost vs the best move): best ≤0.3, excellent ≤2, good ≤5, inaccuracy ≤10, mistake ≤20, else blunder. These follow chess.com's published expected-points bands (0, 0.02, 0.05, 0.10, 0.20).
- **Missed chance** (internal key `miss`): a mistake or blunder right after the opponent erred, when the mover had a clear edge.
- **Key move** (internal `great`): top move with a ≥15 win% gap to the second line, not a recapture, not mate.
- **Trap** (internal `tricky`): rarely fires.
- **Opening** (internal `book`): position is in `openings.json`.
- **Brilliant** (the hard part, tuned on real chess.com examples). A move is brilliant when:
  - it is the best or near-best move (loss ≤2, or ≤5 when the position afterwards is ≥85% for the mover);
  - it gives up material: the largest of `netSacrifice` (PV-based), `offeredLoss` (one capture and recapture), `exposure` (the moved piece can be taken and not recaptured on that square) and `chainSac` (capture-only search up to 5 plies);
  - it is not a recapture and not a forced move (≥2 legal moves);
  - the mover is not worse afterwards (≥50%);
  - the position was not already completely winning (`wpBest <= winCap(elo)`, where the cap is 90 to 95 depending on rating), OR it is an exchange sacrifice (≥2 material given) that is the only decisive move: the engine's best line is decisive (mate for the mover, or ≥ +600 cp) and the second-best line is at least 50 cp worse or not decisive.
  - Needs sacrifice ≥3 in the normal case, ≥2 for the "only decisive move" case.
- Ground truth positions that must stay brilliant: 45.Rg3 and 60.Re5+ in r_sharma10 vs dimitrikajilashvili; 25...Qxd7 in kirail5 vs r_sharma10; 31...Rxb1 in ujjwal_b_2366 vs r_sharma10. Also correct: 11...Na4 and 17...Be6 in the Game of the Century, 13.Rxd7 and 16.Qb8+ in the Opera Game, 22.Qf6+ in the Immortal Game.
- **Game phases** (ported from Lichess's open-source `Divider.scala`): middlegame starts at the first position where ≤10 queens/rooks/bishops/knights remain in total, or either back rank has fewer than 4 pieces, or the "mixedness" score exceeds 150. Endgame starts once ≤6 of those pieces remain (searched only after the middlegame has started). Opening is never shorter than the last book move (a chess.com idea). A phase shows "—" if one side is ≥95% (or ≤5%) for at least 70% of its moves (chess.com does not grade phases that are completely one-sided; the 95/70 numbers are our own guess).
- Precision and "play strength" are our own versions. Chess.com's CAPS2 accuracy and Game Rating formulas are private and cannot be copied exactly.

## 5. Naming (to avoid looking like a clone)

Accuracy → **Precision**; Game rating → **Play strength**; Great → **Key move**; Tricky → **Trap**; Book → **Opening**; Miss → **Missed chance**. Internal label keys in code are unchanged (`great`, `tricky`, `book`, `miss`), only the displayed words changed. Primary colour is gold (`--accent: #f2b84b`).

## 6. The coach (explain.js)

`Explain.why(Chess, game, results, i, opening)` returns `{title, body, tip}` for one move. It is deterministic rules over the engine output (no AI model runs in the page). Rules the user supplied, which are applied:
- Only mention moves, evaluations and ideas that come from the analysis of that position.
- Never say "engine" or "Stockfish" in coach text.
- Say "best/top move" only for best or excellent moves; never contradict the label.
- If the position was already lost, do not scold; say "Understandable in a difficult position" and give a resilience tip.
- Concrete wording (loses a piece, leaves the knight hanging, misses a mate) over vague praise.
The user also pasted two system prompts for an LLM "commentary engine" and "brilliant analyzer" (JSON in and out). They are not wired in because the artifact has no AI access. They could be used later if the site gets a small backend that calls an LLM. The brilliant analyzer's B1 to B6 criteria were compared with our rules; we deliberately kept "unique winning move" as Key move, not brilliant.

## 7. Research summary (so the next AI need not repeat it)

- Chess.com: server-side Stockfish 18 with full NNUE; research says little gain past depth low 20s. Classifications use an "expected points" model that depends on the player's rating. Brilliant = good piece sacrifice that is best or near-best, the player is not worse afterwards, and was not already completely winning. Accuracy (CAPS2) and Game Rating are private. Free users get limited Game Review (about one a day); coach explanations need a paid tier.
- Lichess: everything is free and unlimited, thresholds 5/10/15 win% points, no brilliant/great labels, no plain-language coach. Divider (phases) is open source.
- Why Tempo is different from chess.com: private formulas, lighter engine and lower depth, approximate rating curve, different phase rule, our own names and wording. Labels are closest on obvious cases (best, mistake, blunder) and least reliable on brilliant, great and miss.
- Positioning: free and unlimited, private (runs in the browser), coach explanations free, free play with engine grading, custom coach picture.

## 8. Testing tools used (not in the zip)

- A Puppeteer suite ran the app at 1280x720, 1920x1080 and a phone size (81 checks, all passing at last run, using Quick depth).
- A Node harness ran Stockfish on a PGN and printed labels per move (`node analyze.js game.pgn depth out.json`).
- Test PGNs: the Opera Game, Immortal Game, Game of the Century, and the user's games listed above.
- Quirks: the test machine had 2 cores (so parallel speedup measured only 1.4x). Google Fonts are blocked in the test sandbox; this is harmless. The artifact could not be checked in the real viewer.

## 9. Known limits and open items

- Labels (especially brilliant, great, miss) will not match chess.com every time. The method that works: the user sends a PGN plus the move number and chess.com's label, and the rule is adjusted without breaking the ground-truth list in section 4.
- Brilliant rules were widened four times, so check for false positives after any change by re-running the famous games.
- Parallel analysis can change borderline labels slightly versus single-engine runs (separate hash tables).
- Depth 20 (Deep) is slow on phones; consider lowering it or limiting it to computers if the user complains.
- Not yet done: the user was asked for the PGN of their r_sharma10 vs RamTesla game (chess.com showed 90.3 vs 81.6 accuracy; White 1 brilliant, 1 great, 4 inaccuracies; Black 6 mistakes) to calibrate precision against chess.com's real numbers.
- Ideas not built: self-hosted LLM coach using the pasted prompts, "Deep analysis" extra-slow mode, a chess.com username fetch that works in the artifact (blocked by the sandbox).

## 10. User preferences to respect

- Short, direct answers; the user reads on a phone.
- Do not copy chess.com's wording or look; present Tempo as its own product.
- Never use a real person's face for the coach.
- Test everything and fix what feels wrong before saying it is done.
