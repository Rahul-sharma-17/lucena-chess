/* Local IndexedDB evaluation cache for Tempo.
   Stores Stockfish lines keyed by 4-field FEN (board, turn, castling, en passant).
   Only upgrades entries when a deeper search or higher MultiPV count is recorded. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.EvalCache = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DB_NAME = "tempo_eval_cache_v1";
  const STORE = "positions";
  const MAX_ENTRIES = 25000;
  const TRIM_BATCH = 2500;

  const mem = new Map();
  let dbPromise = null;
  let disabled = typeof indexedDB === "undefined";
  let writesSincePrune = 0;

  function posKey(fen) {
    if (!fen || typeof fen !== "string") return "";
    return fen.trim().split(/\s+/).slice(0, 4).join(" ");
  }

  function cloneLines(lines) {
    if (!Array.isArray(lines)) return [];
    return lines
      .filter((l) => l && (l.cp != null || l.mate != null) && Array.isArray(l.pv) && l.pv.length)
      .map((l) => {
        const out = { pv: l.pv.slice(0, 12) };
        if (l.mate != null) out.mate = l.mate;
        else out.cp = l.cp;
        if (l.depth != null) out.depth = l.depth;
        return out;
      });
  }

  function openDb() {
    if (disabled) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const store = db.createObjectStore(STORE, { keyPath: "key" });
            store.createIndex("ts", "ts", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          disabled = true;
          resolve(null);
        };
      } catch (e) {
        disabled = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

     function isBetter(incoming, existing) {
    if (!existing) return true;
    const inDepth = incoming.depth || 0;
    const exDepth = existing.depth || 0;
    const inLen = (incoming.lines && incoming.lines.length) || 0;
    const exLen = (existing.lines && existing.lines.length) || 0;
    const inNodes = incoming.nodes || 0;
    const exNodes = existing.nodes || 0;

    if (inLen > exLen && inNodes >= exNodes) return true;
    if (inLen >= exLen && inNodes > exNodes * 1.15) return true;
    if (inDepth > exDepth && inLen >= Math.min(2, exLen)) return true;
    if (inDepth === exDepth && inLen > exLen) return true;
    return false;
  }



  function satisfies(entry, opts) {
    if (!entry || !Array.isArray(entry.lines) || !entry.lines.length) return false;
    const o = opts || {};
    const minDepth = o.minDepth || 0;
    const minLines = o.minLines || 1;
    const minNodes = o.minNodes || 0;
    const depth = entry.depth || 0;

    if (depth < minDepth) return false;
    if (entry.lines.length < minLines) return false;
    // If cached depth strictly exceeds requested depth, accept regardless of node count
    if (minNodes && depth === minDepth && (entry.nodes || 0) < minNodes) return false;
    return true;
  }

  async function get(fen, opts) {
    const key = posKey(fen);
    if (!key) return null;

    const cached = mem.get(key);
    if (cached && satisfies(cached, opts)) {
      cached.ts = Date.now();
      return {
        key,
        depth: cached.depth,
        nodes: cached.nodes || 0,
        lines: cloneLines(cached.lines),
      };
    }

    const db = await openDb();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => {
          const row = req.result || null;
          if (row) mem.set(key, row);
          if (row && satisfies(row, opts)) {
            resolve({
              key,
              depth: row.depth,
              nodes: row.nodes || 0,
              lines: cloneLines(row.lines),
            });
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  async function getBatch(fens, opts) {
    const out = new Map();
    if (!Array.isArray(fens) || !fens.length) return out;

    const missingKeys = [];
    for (const fen of fens) {
      const key = posKey(fen);
      if (!key || out.has(key)) continue;
      const m = mem.get(key);
      if (m && satisfies(m, opts)) {
        out.set(key, {
          key,
          depth: m.depth,
          nodes: m.nodes || 0,
          lines: cloneLines(m.lines),
        });
      } else {
        missingKeys.push(key);
      }
    }

    if (!missingKeys.length) return out;
    const db = await openDb();
    if (!db) return out;

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, "readonly");
        const store = tx.objectStore(STORE);
        let pending = missingKeys.length;
        for (const key of missingKeys) {
          const req = store.get(key);
          req.onsuccess = () => {
            const row = req.result || null;
            if (row) {
              mem.set(key, row);
              if (satisfies(row, opts)) {
                out.set(key, {
                  key,
                  depth: row.depth,
                  nodes: row.nodes || 0,
                  lines: cloneLines(row.lines),
                });
              }
            }
            if (--pending === 0) resolve();
          };
          req.onerror = () => {
            if (--pending === 0) resolve();
          };
        }
      } catch (e) {
        resolve();
      }
    });

    return out;
  }

  async function put(fen, data) {
    const key = posKey(fen);
    const lines = cloneLines(data && data.lines);
    if (!key || !lines.length) return false;

    const depth =
      (data && Number.isFinite(data.depth) && data.depth) ||
      (lines[0] && lines[0].depth) ||
      0;
    const nodes = (data && Number.isFinite(data.nodes) && data.nodes) || 0;
    const incoming = { key, depth, nodes, lines, ts: Date.now() };

    const memRow = mem.get(key);
    if (memRow && !isBetter(incoming, memRow)) return false;

    const db = await openDb();
    if (!db) {
      mem.set(key, incoming);
      return true;
    }

    const saved = await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const getReq = store.get(key);
        getReq.onsuccess = () => {
          const existing = getReq.result || null;
          if (!isBetter(incoming, existing)) {
            if (existing) mem.set(key, existing);
            resolve(false);
            return;
          }
          store.put(incoming);
          mem.set(key, incoming);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        };
        getReq.onerror = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });

    if (saved) {
      writesSincePrune++;
      if (writesSincePrune >= 200) {
        writesSincePrune = 0;
        prune().catch(() => {});
      }
    }
    return saved;
  }

  async function putBatch(entries) {
    if (!Array.isArray(entries) || !entries.length) return 0;
    let count = 0;
    for (const item of entries) {
      if (item && item.fen && (await put(item.fen, item))) count++;
    }
    return count;
  }

  async function prune() {
    const db = await openDb();
    if (!db) return 0;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const countReq = store.count();
        countReq.onsuccess = () => {
          const total = countReq.result || 0;
          if (total <= MAX_ENTRIES) {
            resolve(0);
            return;
          }
          const toDelete = total - MAX_ENTRIES + TRIM_BATCH;
          let deleted = 0;
          const curReq = store.index("ts").openCursor();
          curReq.onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor || deleted >= toDelete) {
              resolve(deleted);
              return;
            }
            mem.delete(cursor.primaryKey);
            cursor.delete();
            deleted++;
            cursor.continue();
          };
          curReq.onerror = () => resolve(deleted);
        };
        countReq.onerror = () => resolve(0);
      } catch (e) {
        resolve(0);
      }
    });
  }

  async function stats() {
    const db = await openDb();
    if (!db) return { count: mem.size, persistent: false };
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).count();
        req.onsuccess = () => resolve({ count: req.result || 0, persistent: true });
        req.onerror = () => resolve({ count: mem.size, persistent: false });
      } catch (e) {
        resolve({ count: mem.size, persistent: false });
      }
    });
  }

  async function clear() {
    mem.clear();
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (e) {
        resolve();
      }
    });
  }

  return { posKey, get, getBatch, put, putBatch, prune, stats, clear };
});
