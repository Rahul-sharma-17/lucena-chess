# Lucena

Browser-based chess game analyzer built with vanilla JS and Stockfish 19 WASM. Paste a PGN or pull recent games from Chess.com and Lichess.

## Running locally

Opening `index.html` directly won't enable multi-threaded Stockfish because `SharedArrayBuffer` requires COOP/COEP headers. Run the small local server instead:

```bash
node serve.js
```

Then open `http://localhost:5173`. If those headers aren't present, it falls back to single-threaded Stockfish.

To run the accuracy and rating math checks:

```bash
node verify-review.js
```

## Repo layout

Everything runs client-side with no build step or backend:

- `analyzer.js` - two-pass Stockfish 19 analysis (full scan first, then MultiPV 2 on turning points + Lichess 7-piece tablebase lookup)
- `review.js` - move classification, Lichess Win%/volatility accuracy, phase splits, and estimated game rating
- `evalCache.js` - IndexedDB cache for evaluated positions
- `mistakeDeck.js` - turns blunders and missed wins into a local puzzle queue using FSRS-6
- `playBot.js` - play out any position against a separate Stockfish worker (fixed presets or adaptive)
- `shareCard.js` - canvas renderer for PNG game summary / moment cards
- `serve.js` - local static server with COOP/COEP headers
- `_headers` - Cloudflare Pages header config for multi-threaded WASM

## Notes / limitations

- No accounts or cloud sync. Eval cache is in IndexedDB and your mistake deck/bot rating are in `localStorage`, so clearing browser site data wipes them.
- "Plays like" ratings are a rough accuracy-based estimate anchored to the game's Elo, not a real rating.
- Deploys directly to Cloudflare Pages as static files (blank build command, output directory `/`).

## Credits

Uses [Stockfish](https://stockfishchess.org/), [chess.js](https://github.com/jhlywa/chess.js), and the [Lichess Tablebase API](https://tablebase.lichess.ovh/). Not affiliated with Chess.com or Lichess.
=======
Chess game review (free, runs entirely in the browser)

Host it free:
1. Create a GitHub repository and upload every file in this folder (keep the stockfish folder).
2. Repository Settings > Pages > deploy from the main branch.
3. Open the link GitHub gives you. Loading games by Chess.com username works there.

Credits: Stockfish 19 (GPL-3.0, stockfish.js lite single-thread build), chess.js (BSD), Lichess chess-openings (CC0).
Win% and accuracy formulas are the open Lichess ones. Label thresholds follow Chess.com's public help page.
>>>>>>> 3797e12 (Rename README to Markdown and configure language stats)
