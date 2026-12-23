/* Pure HTML5 Canvas HiDPI share-card renderer for Tempo.
 * Zero html2canvas dependency, zero external image tainting.
 * Exposes window.ShareCard with:
 *   - renderMoment(canvas, opts)  -> Promise<{ canvas, blob, filename }>
 *   - renderSummary(canvas, opts) -> Promise<{ canvas, blob, filename }>
 *   - copyBlob(blob)              -> Promise<{ ok: boolean, message: string }>
 *   - downloadBlob(blob, filename)
 */
(function (root) {
  'use strict';

  var FILES = 'abcdefgh';
  var FONT_DISPLAY = "'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif";
  var FONT_BODY = "'Inter', 'Segoe UI', system-ui, sans-serif";

  var PALETTE = {
    bg: '#161512',
    surface: '#21201D',
    surface2: '#2C2A26',
    coachBg: '#2B2926',
    border: 'rgba(255, 255, 255, 0.08)',
    borderStrong: 'rgba(255, 255, 255, 0.14)',
    text: '#F1F0EC',
    bodyText: '#DCDAD3',
    muted: '#9E9B93',
    dim: '#6E6B64',
    accent: '#81B64C',
    gold: '#F2B84B',
    ivory: '#E8E6DF',
    sqLight: '#e3e8ef',
    sqDark: '#6e86a4',
    hlMove: 'rgba(242, 184, 75, 0.52)',
    dexBg: '#1D1C19'
  };

  var DEFAULT_LABELS = {
    brilliant: { name: 'Brilliant', color: '#1ec8b0', glyph: '!!' },
    great: { name: 'Key move', color: '#5BA8F7', glyph: '!' },
    tricky: { name: 'Trap', color: '#a97be8', glyph: '!?' },
    best: { name: 'Best', color: '#81B64C', icon: 'best' },
    excellent: { name: 'Excellent', color: '#9cc65a', icon: 'excellent' },
    good: { name: 'Good', color: '#8fa479', icon: 'good' },
    book: { name: 'Opening', color: '#c49a6c', icon: 'book' },
    inaccuracy: { name: 'Inaccuracy', color: '#f4c430', glyph: '?!' },
    mistake: { name: 'Mistake', color: '#f29a2e', glyph: '?' },
    miss: { name: 'Missed chance', color: '#ff7b6b', icon: 'miss' },
    blunder: { name: 'Blunder', color: '#e5484d', glyph: '??' }
  };

  var DEFAULT_ORDER = [
    'brilliant', 'great', 'tricky', 'best', 'excellent',
    'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'
  ];

  var FLAG_HL = {
    brilliant: true,
    great: true,
    tricky: true,
    inaccuracy: true,
    mistake: true,
    miss: true,
    blunder: true
  };

  var DEX_RING = {
    normal: '#81B64C',
    brilliant: '#1ec8b0',
    inaccuracy: '#F4C430',
    blunder: '#E5484D'
  };

  var DEX_MOOD_TAG = {
    normal: 'Steady read',
    brilliant: 'Impressed',
    inaccuracy: 'Worth a look',
    blunder: 'Critical moment'
  };

  var pieceImageCache = new Map();
  var dexImageCache = new Map();

  /* ---------- general helpers ---------- */

  function getDimensions(format) {
    if (String(format || '').toLowerCase() === 'landscape') {
      return { width: 1200, height: 675, isLandscape: true };
    }
    return { width: 1080, height: 1080, isLandscape: false };
  }

  function normalizeDexState(state) {
    var key = String(state || 'normal').toLowerCase().trim();
    if (key === 'brilliant' || key === 'cheer') return 'brilliant';
    if (key === 'inaccuracy' || key === 'think') return 'inaccuracy';
    if (key === 'blunder' || key === 'worry' || key === 'shock') return 'blunder';
    return 'normal';
  }

  function sanitizeFilenamePart(value, fallback) {
    var cleaned = String(value == null ? '' : value)
      .replace(/<[^>]*>/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 48);
    return cleaned || fallback;
  }

  function decodeHtmlEntities(str) {
    return str
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
        var code = parseInt(hex, 16);
        return isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&#(\d+);/g, function (_, dec) {
        var code = parseInt(dec, 10);
        return isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&mdash;/gi, '—')
      .replace(/&ndash;/gi, '–')
      .replace(/&hellip;/gi, '…')
      .replace(/&middot;/gi, '·')
      .replace(/&rsquo;/gi, '’')
      .replace(/&lsquo;/gi, '‘')
      .replace(/&rdquo;/gi, '”')
      .replace(/&ldquo;/gi, '“');
  }

  function stripHtml(raw) {
    if (raw == null) return '';
    var text = String(raw)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|div|li|tr)>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]*>/g, '');
    return decodeHtmlEntities(text).replace(/\s+/g, ' ').trim();
  }

  function waitFontsReady(timeoutMs) {
    if (typeof document === 'undefined' || !document.fonts || !document.fonts.ready) {
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      var settled = false;
      function done() {
        if (!settled) {
          settled = true;
          resolve();
        }
      }
      var timer = setTimeout(done, timeoutMs || 300);
      Promise.resolve(document.fonts.ready).then(
        function () { clearTimeout(timer); done(); },
        function () { clearTimeout(timer); done(); }
      );
    });
  }

  function isSameOriginOrLocal(src) {
    if (!src) return false;
    if (/^data:image\//i.test(src) || /^blob:/i.test(src)) return true;
    if (typeof window === 'undefined' || !window.location) return false;
    try {
      var resolved = new URL(src, window.location.href);
      return resolved.origin === window.location.origin;
    } catch (e) {
      return false;
    }
  }

  function setFont(ctx, weight, size, family) {
    ctx.font = weight + ' ' + size + 'px ' + (family || FONT_BODY);
    if ('fontVariantNumeric' in ctx) {
      try { ctx.fontVariantNumeric = 'tabular-nums'; } catch (e) {}
    }
  }

  function formatPlayerLabel(name, elo, fallback, anonymize) {
    if (anonymize) return fallback;
    var cleanName = stripHtml(name) || fallback;
    var hasElo = elo !== undefined && elo !== null && String(elo).trim() !== '' && String(elo).trim() !== '?';
    return hasElo ? cleanName + ' (' + stripHtml(elo) + ')' : cleanName;
  }

  function formatOpening(opening) {
    if (!opening) return '';
    if (typeof opening === 'string') return stripHtml(opening);
    var eco = opening.eco ? stripHtml(opening.eco) : '';
    var name = opening.name ? stripHtml(opening.name) : '';
    if (eco && name) return eco + ' · ' + name;
    return eco || name;
  }

  function formatAccuracy(val) {
    if (val === null || val === undefined || val === '') return '—';
    if (typeof val === 'string') {
      var trimmed = val.trim();
      if (!trimmed) return '—';
      var parsed = parseFloat(trimmed);
      if (!isNaN(parsed) && /%$/.test(trimmed)) return parsed.toFixed(1) + '%';
      if (!isNaN(parsed) && /^\d+(\.\d+)?$/.test(trimmed)) return parsed.toFixed(1) + '%';
      return trimmed;
    }
    if (typeof val === 'number' && isFinite(val)) {
      return val.toFixed(1) + '%';
    }
    return '—';
  }

  function formatRating(val) {
    if (val === null || val === undefined || val === '') return '—';
    if (typeof val === 'number' && isFinite(val)) return String(Math.round(val));
    return stripHtml(val) || '—';
  }

  function getLabelMeta(label, overrideName, overrideColor) {
    var key = String(label || '').toLowerCase().trim();
    var base = DEFAULT_LABELS[key] || { name: key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Move', color: PALETTE.accent };
    return {
      key: key,
      name: overrideName ? stripHtml(overrideName) : base.name,
      color: overrideColor || base.color,
      glyph: base.glyph || null,
      icon: base.icon || null
    };
  }

  function hexToRgba(hex, alpha) {
    var clean = String(hex || '').replace('#', '').trim();
    if (clean.length === 3) {
      clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    }
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
      return 'rgba(129, 182, 76, ' + alpha + ')';
    }
    var r = parseInt(clean.slice(0, 2), 16);
    var g = parseInt(clean.slice(2, 4), 16);
    var b = parseInt(clean.slice(4, 6), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  /* ---------- shape & text helpers ---------- */

  function roundRectPath(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function fillRoundRect(ctx, x, y, w, h, r, fill) {
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function strokeRoundRect(ctx, x, y, w, h, r, stroke, lineWidth) {
    roundRectPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth || 1;
    ctx.stroke();
  }

  function truncateText(ctx, text, maxWidth) {
    var str = String(text || '');
    if (maxWidth <= 0) return '';
    if (ctx.measureText(str).width <= maxWidth) return str;
    var ellipsis = '…';
    if (ctx.measureText(ellipsis).width > maxWidth) return '';
    var lo = 0;
    var hi = str.length;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(str.slice(0, mid) + ellipsis).width <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return str.slice(0, lo).replace(/\s+$/, '') + ellipsis;
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    var clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean || maxWidth <= 0) return [];
    var words = clean.split(' ');
    var lines = [];
    var current = '';
    var i = 0;

    while (i < words.length) {
      var word = words[i];
      var candidate = current ? current + ' ' + word : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        i++;
      } else if (!current) {
        lines.push(truncateText(ctx, word, maxWidth));
        i++;
        if (maxLines && lines.length >= maxLines) break;
      } else {
        lines.push(current);
        current = '';
        if (maxLines && lines.length >= maxLines - 1) {
          var rest = words.slice(i).join(' ');
          lines.push(truncateText(ctx, rest, maxWidth));
          return lines;
        }
      }
    }

    if (current && (!maxLines || lines.length < maxLines)) {
      lines.push(current);
    }
    return lines;
  }

  function wrapLinesWithPrefix(ctx, prefix, prefixFont, bodyText, bodyFont, maxWidth, maxLines) {
    var clean = String(bodyText || '').replace(/\s+/g, ' ').trim();
    ctx.font = prefixFont;
    var prefixW = prefix ? ctx.measureText(prefix).width : 0;
    ctx.font = bodyFont;
    if (!clean) return prefix ? [{ prefix: prefix, text: '' }] : [];

    var words = clean.split(' ');
    var lines = [];
    var current = '';
    var i = 0;

    while (i < words.length) {
      var isFirst = lines.length === 0;
      var lineMax = isFirst ? Math.max(40, maxWidth - prefixW) : maxWidth;
      var word = words[i];
      var candidate = current ? current + ' ' + word : word;

      if (ctx.measureText(candidate).width <= lineMax) {
        current = candidate;
        i++;
      } else if (!current) {
        lines.push({
          prefix: isFirst ? prefix : '',
          text: truncateText(ctx, word, lineMax)
        });
        i++;
        if (maxLines && lines.length >= maxLines) return lines;
      } else {
        lines.push({
          prefix: isFirst ? prefix : '',
          text: current
        });
        current = '';
        if (maxLines && lines.length >= maxLines - 1) {
          var rest = words.slice(i).join(' ');
          lines.push({
            prefix: '',
            text: truncateText(ctx, rest, maxWidth)
          });
          return lines;
        }
      }
    }

    if (current && (!maxLines || lines.length < maxLines)) {
      lines.push({
        prefix: lines.length === 0 ? prefix : '',
        text: current
      });
    }
    return lines;
  }

  /* ---------- asset loading (pieces from #pieceSprite + Dex avatar) ---------- */

  function serializeSymbolInner(symbol) {
    if (typeof XMLSerializer !== 'undefined') {
      var serializer = new XMLSerializer();
      var parts = [];
      for (var i = 0; i < symbol.childNodes.length; i++) {
        parts.push(serializer.serializeToString(symbol.childNodes[i]));
      }
      return parts.join('');
    }
    return symbol.innerHTML || '';
  }

  function loadPieceImage(code) {
    if (!code || !/^[wb][KQRBNP]$/.test(code)) return Promise.resolve(null);
    if (pieceImageCache.has(code)) return pieceImageCache.get(code);

    var promise = new Promise(function (resolve) {
      if (typeof document === 'undefined' || typeof Image === 'undefined') {
        resolve(null);
        return;
      }
      var sprite = document.getElementById('pieceSprite');
      var sym = null;
      if (sprite && sprite.querySelector) {
        sym = sprite.querySelector('symbol#' + code);
      }
      if (!sym) {
        var el = document.getElementById(code);
        if (el && el.tagName && el.tagName.toLowerCase() === 'symbol') {
          sym = el;
        }
      }
      if (!sym) {
        pieceImageCache.delete(code);
        resolve(null);
        return;
      }

      var viewBox = sym.getAttribute('viewBox') || '0 0 45 45';
      var inner = serializeSymbolInner(sym);
      var svgStr = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + viewBox + '" width="256" height="256">' + inner + '</svg>';
      var dataUri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);

      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () {
        pieceImageCache.delete(code);
        resolve(null);
      };
      img.src = dataUri;
    });

    pieceImageCache.set(code, promise);
    return promise;
  }

  function loadPieceSet(codes) {
    var unique = [];
    var seen = Object.create(null);
    for (var i = 0; i < codes.length; i++) {
      var code = codes[i];
      if (code && !seen[code]) {
        seen[code] = true;
        unique.push(code);
      }
    }
    return Promise.all(unique.map(function (c) {
      return loadPieceImage(c).then(function (img) { return [c, img]; });
    })).then(function (pairs) {
      var map = Object.create(null);
      for (var j = 0; j < pairs.length; j++) {
        if (pairs[j][1]) map[pairs[j][0]] = pairs[j][1];
      }
      return map;
    });
  }

  function loadDexImage(src) {
    if (!src || !isSameOriginOrLocal(src) || typeof Image === 'undefined') {
      return Promise.resolve(null);
    }
    if (dexImageCache.has(src)) return dexImageCache.get(src);

    var promise = new Promise(function (resolve) {
      var img = new Image();
      var done = false;
      function finish(val) {
        if (!done) {
          done = true;
          clearTimeout(timer);
          if (!val) dexImageCache.delete(src);
          resolve(val);
        }
      }
      var timer = setTimeout(function () { finish(null); }, 1800);
      img.onload = function () { finish(img); };
      img.onerror = function () { finish(null); };
      img.src = src;
    });

    dexImageCache.set(src, promise);
    return promise;
  }

  /* ---------- chess helpers ---------- */

  function parseFenPieces(fen) {
    var map = Object.create(null);
    if (!fen || typeof fen !== 'string') return map;
    var rows = fen.trim().split(/\s+/)[0].split('/');
    for (var r = 0; r < rows.length && r < 8; r++) {
      var c = 0;
      var row = rows[r];
      for (var i = 0; i < row.length && c < 8; i++) {
        var ch = row[i];
        if (ch >= '1' && ch <= '8') {
          c += parseInt(ch, 10);
        } else if (/[pnbrqkPNBRQK]/.test(ch)) {
          var color = ch === ch.toUpperCase() ? 'w' : 'b';
          var sq = FILES[c] + (8 - r);
          map[sq] = color + ch.toUpperCase();
          c++;
        }
      }
    }
    return map;
  }

  function squareToXY(sq, flip) {
    if (!sq || sq.length < 2) return null;
    var f = FILES.indexOf(sq[0].toLowerCase());
    var rk = parseInt(sq[1], 10);
    if (f < 0 || !(rk >= 1 && rk <= 8)) return null;
    return {
      c: flip ? 7 - f : f,
      r: flip ? rk - 1 : 8 - rk
    };
  }

  /* ---------- canvas vector marks ---------- */

  function drawTempoKnight(ctx, x, y, size, color) {
    // Exact path from index.html header knight mark (viewBox 0 0 24 24)
    var scale = size / 24;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = color || PALETTE.accent;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(7, 20);
    ctx.lineTo(17, 20);
    ctx.moveTo(8, 20);
    ctx.bezierCurveTo(8, 17, 9, 15, 11, 13);
    ctx.bezierCurveTo(9, 13, 7, 11, 7, 8);
    ctx.lineTo(10, 5);
    ctx.lineTo(11, 2);
    ctx.lineTo(13, 3);
    ctx.lineTo(16, 6);
    ctx.bezierCurveTo(18, 8, 19, 10, 19, 13);
    ctx.bezierCurveTo(19, 16, 18, 18, 17, 20);
    ctx.stroke();
    ctx.restore();
  }

  function drawBadgeIcon(ctx, iconName, cx, cy, r) {
    ctx.save();
    ctx.translate(cx, cy);
    var s = r / 12;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#FFFFFF';

    if (iconName === 'best') {
      // 5-point star matching app.js ICONS.best
      ctx.beginPath();
      var pts = [
        [0, -9.5], [2.9, -3.3], [9.5, -2.5], [4.6, 2.1], [5.9, 8.8],
        [0, 5.6], [-5.9, 8.8], [-4.6, 2.1], [-9.5, -2.5], [-2.9, -3.3]
      ];
      ctx.moveTo(pts[0][0] * s * 0.72, pts[0][1] * s * 0.72);
      for (var i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0] * s * 0.72, pts[i][1] * s * 0.72);
      }
      ctx.closePath();
      ctx.fill();
    } else if (iconName === 'good') {
      ctx.scale(s * 0.72, s * 0.72);
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-6.5, 0.5);
      ctx.lineTo(-2, 5);
      ctx.lineTo(7, -4.5);
      ctx.stroke();
    } else if (iconName === 'miss') {
      ctx.scale(s * 0.68, s * 0.68);
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-5.5, -5.5);
      ctx.lineTo(5.5, 5.5);
      ctx.moveTo(5.5, -5.5);
      ctx.lineTo(-5.5, 5.5);
      ctx.stroke();
    } else if (iconName === 'book') {
      ctx.scale(s * 0.65, s * 0.65);
      ctx.beginPath();
      ctx.moveTo(-8.5, -6.5);
      ctx.quadraticCurveTo(-4, -7.5, 0, -5.3);
      ctx.quadraticCurveTo(4, -7.5, 8.5, -6.5);
      ctx.lineTo(8.5, 6);
      ctx.quadraticCurveTo(4, 5, 0, 7.2);
      ctx.quadraticCurveTo(-4, 5, -8.5, 6);
      ctx.closePath();
      ctx.fill();
    } else if (iconName === 'excellent') {
      // Crisp thumbs-up silhouette
      ctx.scale(s * 0.66, s * 0.66);
      ctx.fillRect(-8.5, -1.5, 3.8, 9.8);
      ctx.beginPath();
      ctx.moveTo(-3.2, 8.3);
      ctx.lineTo(-3.2, -1.2);
      ctx.lineTo(0.2, -8.0);
      ctx.quadraticCurveTo(2.4, -8.4, 2.3, -5.6);
      ctx.lineTo(1.7, -3.0);
      ctx.lineTo(6.6, -3.0);
      ctx.quadraticCurveTo(8.6, -3.0, 8.2, -0.8);
      ctx.lineTo(6.9, 6.2);
      ctx.quadraticCurveTo(6.5, 8.3, 4.4, 8.3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawClassificationBadge(ctx, cx, cy, radius, color, glyphOrText, iconName, withRing) {
    ctx.save();
    if (withRing) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 2;
    }
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = color || PALETTE.accent;
    ctx.fill();
    ctx.restore();

    if (withRing) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(22, 21, 18, 0.85)';
      ctx.lineWidth = Math.max(2, radius * 0.14);
      ctx.stroke();
      ctx.restore();
    }

    var text = glyphOrText != null ? stripHtml(glyphOrText) : '';
    var isKnownIcon = !text && iconName;
    if (text && DEFAULT_LABELS[text] && (text === 'best' || text === 'excellent' || text === 'good' || text === 'book' || text === 'miss')) {
      isKnownIcon = text;
      text = '';
    }

    if (isKnownIcon) {
      drawBadgeIcon(ctx, isKnownIcon, cx, cy, radius);
    } else if (text) {
      var fontSize = text.length >= 2 ? radius * 0.94 : radius * 1.15;
      ctx.save();
      setFont(ctx, 800, fontSize, FONT_DISPLAY);
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx, cy + fontSize * 0.04);
      ctx.restore();
    }
  }

  function drawDexAvatar(ctx, img, cx, cy, radius, dexState) {
    var ringColor = DEX_RING[dexState] || PALETTE.accent;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.dexBg;
    ctx.fill();
    ctx.clip();

    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      var iw = img.naturalWidth;
      var ih = img.naturalHeight;
      var d = radius * 2;
      var scale = Math.max(d / iw, d / ih);
      var sw = iw * scale;
      var sh = ih * scale;
      ctx.drawImage(img, cx - sw / 2, cy - sh / 2, sw, sh);
    } else {
      // Clean dark circular "DX" fallback badge
      ctx.fillStyle = PALETTE.dexBg;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      setFont(ctx, 800, Math.round(radius * 0.78), FONT_DISPLAY);
      ctx.fillStyle = ringColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('DX', cx, cy + radius * 0.05);
    }
    ctx.restore();

    // Mood-colored border ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = Math.max(3, Math.round(radius * 0.08));
    ctx.stroke();
    ctx.restore();
  }

  function drawArrow(ctx, boardX, boardY, boardSize, from, to, flip, color, opacity) {
    var a = squareToXY(from, flip);
    var b = squareToXY(to, flip);
    if (!a || !b || (a.c === b.c && a.r === b.r)) return;

    var unit = boardSize / 100;
    var x1 = boardX + (a.c + 0.5) * 12.5 * unit;
    var y1 = boardY + (a.r + 0.5) * 12.5 * unit;
    var x2 = boardX + (b.c + 0.5) * 12.5 * unit;
    var y2 = boardY + (b.r + 0.5) * 12.5 * unit;
    var dc = b.c - a.c;
    var dr = b.r - a.r;

    var head = 5.4 * unit;
    var halfW = 3.6 * unit;
    var shaftW = 3.3 * unit;

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = shaftW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    var isKnight = (Math.abs(dc) === 1 && Math.abs(dr) === 2) || (Math.abs(dc) === 2 && Math.abs(dr) === 1);
    var dx, dy, len, ux, uy, ex, ey, bx, by, px, py;

    if (isKnight) {
      var cx = Math.abs(dc) === 2 ? x2 : x1;
      var cy = Math.abs(dc) === 2 ? y1 : y2;
      dx = x2 - cx;
      dy = y2 - cy;
      len = Math.hypot(dx, dy) || 1;
      ux = dx / len;
      uy = dy / len;
      ex = x2 - ux * (head - 0.6 * unit);
      ey = y2 - uy * (head - 0.6 * unit);
      bx = x2 - ux * head;
      by = y2 - uy * head;
      px = -uy * halfW;
      py = ux * halfW;

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    } else {
      dx = x2 - x1;
      dy = y2 - y1;
      len = Math.hypot(dx, dy) || 1;
      ux = dx / len;
      uy = dy / len;
      ex = x2 - ux * (head - 0.6 * unit);
      ey = y2 - uy * (head - 0.6 * unit);
      bx = x2 - ux * head;
      by = y2 - uy * head;
      px = -uy * halfW;
      py = ux * halfW;

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(bx + px, by + py);
    ctx.lineTo(bx - px, by - py);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawBoard(ctx, x, y, size, opts, pieceImages) {
    var flip = !!opts.flip;
    var sqSize = size / 8;
    var radius = Math.round(size * 0.024);
    var lastMove = opts.lastMove && opts.lastMove.from && opts.lastMove.to ? opts.lastMove : null;
    var bestMove = opts.bestMove && opts.bestMove.from && opts.bestMove.to ? opts.bestMove : null;
    var labelMeta = getLabelMeta(opts.label, opts.labelName, opts.labelColor);

    // Subtle elevation shadow under board
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    fillRoundRect(ctx, x, y, size, size, radius, PALETTE.sqDark);
    ctx.restore();

    ctx.save();
    roundRectPath(ctx, x, y, size, size, radius);
    ctx.clip();

    // Squares + subtle coordinate labels
    var coordSize = Math.max(10, Math.round(sqSize * 0.17));
    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var f = flip ? 7 - c : c;
        var rk = flip ? r + 1 : 8 - r;
        var isDark = (f + rk) % 2 === 1;
        var sx = x + c * sqSize;
        var sy = y + r * sqSize;
        ctx.fillStyle = isDark ? PALETTE.sqDark : PALETTE.sqLight;
        ctx.fillRect(sx, sy, sqSize + 0.5, sqSize + 0.5);

        if (c === 0) {
          ctx.save();
          setFont(ctx, 700, coordSize, FONT_DISPLAY);
          ctx.fillStyle = isDark ? PALETTE.sqLight : PALETTE.sqDark;
          ctx.globalAlpha = 0.85;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(String(rk), sx + Math.max(3, sqSize * 0.055), sy + Math.max(2, sqSize * 0.04));
          ctx.restore();
        }
        if (r === 7) {
          ctx.save();
          setFont(ctx, 700, coordSize, FONT_DISPLAY);
          ctx.fillStyle = isDark ? PALETTE.sqLight : PALETTE.sqDark;
          ctx.globalAlpha = 0.85;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(FILES[f], sx + sqSize - Math.max(3, sqSize * 0.055), sy + sqSize - Math.max(2, sqSize * 0.04));
          ctx.restore();
        }
      }
    }

    // Last move highlight tint
    if (lastMove) {
      var flagged = !!FLAG_HL[labelMeta.key];
      var hlFill = flagged ? hexToRgba(labelMeta.color, 0.44) : PALETTE.hlMove;
      [lastMove.from, lastMove.to].forEach(function (sq) {
        var pos = squareToXY(sq, flip);
        if (!pos) return;
        ctx.fillStyle = hlFill;
        ctx.fillRect(x + pos.c * sqSize, y + pos.r * sqSize, sqSize, sqSize);
      });
    }

    // Arrows (played move + optional green best-move arrow, knight L-shape supported)
    if (lastMove) {
      drawArrow(ctx, x, y, size, lastMove.from, lastMove.to, flip, labelMeta.color, 0.58);
    }
    if (bestMove) {
      var sameMove = lastMove &&
        String(bestMove.from).toLowerCase() === String(lastMove.from).toLowerCase() &&
        String(bestMove.to).toLowerCase() === String(lastMove.to).toLowerCase();
      if (!sameMove) {
        drawArrow(ctx, x, y, size, bestMove.from, bestMove.to, flip, PALETTE.accent, 0.92);
      }
    }

    // Pieces (verbatim serialized symbols from #pieceSprite with subtle shadow)
    var pieces = parseFenPieces(opts.fen);
    var pad = sqSize * 0.03;
    var drawSize = sqSize - pad * 2;
    Object.keys(pieces).forEach(function (sq) {
      var code = pieces[sq];
      var img = pieceImages[code];
      var pos = squareToXY(sq, flip);
      if (!img || !pos) return;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2;
      ctx.drawImage(img, x + pos.c * sqSize + pad, y + pos.r * sqSize + pad, drawSize, drawSize);
      ctx.restore();
    });

    ctx.restore();

    // Subtle crisp border around board
    strokeRoundRect(ctx, x, y, size, size, radius, 'rgba(255, 255, 255, 0.12)', 1.5);

    // Circular classification badge at top-right of lastMove.to (outside clip so corner badge never cuts off)
    if (lastMove && (opts.label || opts.badgeGlyphOrText)) {
      var toPos = squareToXY(lastMove.to, flip);
      if (toPos) {
        var bRad = Math.max(13, sqSize * 0.22);
        var rawCx = x + (toPos.c + 1) * sqSize - bRad * 0.36;
        var rawCy = y + toPos.r * sqSize + bRad * 0.36;
        var clampedCx = Math.min(x + size - bRad * 0.55, Math.max(x + bRad * 0.55, rawCx));
        var clampedCy = Math.min(y + size - bRad * 0.55, Math.max(y + bRad * 0.55, rawCy));
        var glyph = opts.badgeGlyphOrText != null && stripHtml(opts.badgeGlyphOrText) !== ''
          ? opts.badgeGlyphOrText
          : (labelMeta.glyph || null);
        drawClassificationBadge(ctx, clampedCx, clampedCy, bRad, labelMeta.color, glyph, labelMeta.icon, true);
      }
    }
  }

  function drawCardFrame(ctx, W, H, isLandscape, tintHex) {
    // Warm charcoal background
    ctx.fillStyle = PALETTE.bg;
    ctx.fillRect(0, 0, W, H);

    // Very subtle radial ambient glow inside background
    if (tintHex) {
      var grad = ctx.createRadialGradient(W * 0.2, H * 0.12, 20, W * 0.2, H * 0.12, W * 0.75);
      grad.addColorStop(0, hexToRgba(tintHex, 0.09));
      grad.addColorStop(1, 'rgba(22, 21, 18, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }

    var pad = isLandscape ? 28 : 36;
    var rx = pad;
    var ry = pad;
    var rw = W - pad * 2;
    var rh = H - pad * 2;
    var rr = isLandscape ? 22 : 24;

    fillRoundRect(ctx, rx, ry, rw, rh, rr, PALETTE.surface);
    strokeRoundRect(ctx, rx, ry, rw, rh, rr, PALETTE.border, 1.5);

    return { x: rx, y: ry, w: rw, h: rh, r: rr };
  }

  function drawBottomBar(ctx, leftX, rightX, centerY, dividerY) {
    if (dividerY != null) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftX, dividerY);
      ctx.lineTo(rightX, dividerY);
      ctx.stroke();
      ctx.restore();
    }

    drawTempoKnight(ctx, leftX, centerY - 12, 24, PALETTE.accent);

    ctx.save();
    setFont(ctx, 700, 17, FONT_DISPLAY);
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Reviewed free on Lucena', leftX + 32, centerY + 1);
    ctx.restore();

    ctx.save();
    setFont(ctx, 500, 14, FONT_BODY);
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('Not affiliated with Chess.com or Lichess.', rightX, centerY + 1);
    ctx.restore();
  }

  function drawEvalChip(ctx, rightX, centerY, evalText) {
    var clean = stripHtml(evalText);
    if (!clean) return 0;

    var isPositive = clean.charAt(0) === '+' || clean === '1-0';
    var isNegative = clean.charAt(0) === '-' || clean === '0-1';

    ctx.save();
    setFont(ctx, 800, 20, FONT_DISPLAY);
    var tw = ctx.measureText(clean).width;
    var chipW = Math.max(82, tw + 34);
    var chipH = 38;
    var chipX = rightX - chipW;
    var chipY = centerY - chipH / 2;

    var bg = isPositive ? PALETTE.ivory : (isNegative ? '#141310' : PALETTE.surface2);
    var fg = isPositive ? '#161512' : PALETTE.text;
    var border = isPositive ? 'rgba(255,255,255,0.22)' : PALETTE.borderStrong;

    fillRoundRect(ctx, chipX, chipY, chipW, chipH, 10, bg);
    strokeRoundRect(ctx, chipX, chipY, chipW, chipH, 10, border, 1);

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(clean, chipX + chipW / 2, centerY + 1);
    ctx.restore();

    return chipW;
  }

  function drawKingEmblem(ctx, img, x, y, size, isWhite) {
    if (img) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1;
      ctx.drawImage(img, x, y, size, size);
      ctx.restore();
    } else {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, size * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = isWhite ? PALETTE.ivory : '#2C2A26';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPlayerHeaderInline(ctx, startX, maxRightX, centerY, whiteText, blackText, pieceImages) {
    var available = Math.max(120, maxRightX - startX);
    var vsW = 36;
    var perSide = Math.max(60, (available - vsW) / 2);
    var iconSize = 24;

    ctx.save();
    setFont(ctx, 600, 18, FONT_BODY);
    ctx.textBaseline = 'middle';

    // White player
    var wStr = truncateText(ctx, whiteText, perSide - iconSize - 8);
    drawKingEmblem(ctx, pieceImages.wK, startX, centerY - iconSize / 2, iconSize, true);
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'left';
    ctx.fillText(wStr, startX + iconSize + 7, centerY + 1);
    var wEnd = startX + iconSize + 7 + ctx.measureText(wStr).width;

    // Divider "vs"
    ctx.fillStyle = PALETTE.dim;
    ctx.textAlign = 'left';
    setFont(ctx, 500, 15, FONT_BODY);
    ctx.fillText('vs', wEnd + 10, centerY + 1);
    var bStart = wEnd + 36;

    // Black player
    setFont(ctx, 600, 18, FONT_BODY);
    var bMax = Math.max(40, maxRightX - bStart - iconSize - 7);
    var bStr = truncateText(ctx, blackText, bMax);
    drawKingEmblem(ctx, pieceImages.bK, bStart, centerY - iconSize / 2, iconSize, false);
    ctx.fillStyle = PALETTE.bodyText;
    ctx.fillText(bStr, bStart + iconSize + 7, centerY + 1);
    ctx.restore();
  }

  function drawEvalGraph(ctx, x, y, w, h, wins, markers) {
    var radius = 12;
    fillRoundRect(ctx, x, y, w, h, radius, PALETTE.surface2);

    ctx.save();
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.clip();

    var data = Array.isArray(wins) && wins.length >= 2 ? wins : [50, 50];
    var n = data.length;
    function gx(i) { return x + (i / Math.max(1, n - 1)) * w; }
    function gy(pct) {
      var clamped = Math.max(0, Math.min(100, Number(pct)));
      if (!isFinite(clamped)) clamped = 50;
      return y + h - (clamped / 100) * h;
    }

    // Ivory White advantage area
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    for (var i = 0; i < n; i++) {
      ctx.lineTo(gx(i), gy(data[i]));
    }
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fillStyle = PALETTE.ivory;
    ctx.fill();

    // Subtle top edge crispness on the ivory curve
    ctx.beginPath();
    for (var k = 0; k < n; k++) {
      if (k === 0) ctx.moveTo(gx(k), gy(data[k]));
      else ctx.lineTo(gx(k), gy(data[k]));
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Dashed 50% line
    ctx.save();
    ctx.strokeStyle = hexToRgba(PALETTE.accent, 0.65);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(x, y + h / 2);
    ctx.lineTo(x + w, y + h / 2);
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // Turning-point colored dots (drawn outside clip so edge markers stay round)
    if (Array.isArray(markers) && markers.length && n >= 2) {
      for (var m = 0; m < markers.length; m++) {
        var mk = markers[m];
        if (!mk) continue;
        var ply = Number(mk.ply);
        if (!isFinite(ply) || ply < 0 || ply >= n) continue;
        var mx = gx(ply);
        var my = gy(data[ply]);
        ctx.save();
        ctx.beginPath();
        ctx.arc(mx, my, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = mk.color || PALETTE.gold;
        ctx.fill();
        ctx.strokeStyle = PALETTE.bg;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    strokeRoundRect(ctx, x, y, w, h, radius, PALETTE.border, 1);
  }

  function canvasToPngBlob(canvas) {
    return new Promise(function (resolve, reject) {
      if (!canvas) {
        reject(new Error('No canvas provided'));
        return;
      }
      if (typeof canvas.toBlob === 'function') {
        try {
          canvas.toBlob(function (blob) {
            if (blob) {
              resolve(blob);
            } else {
              try {
                resolve(dataUrlToBlob(canvas.toDataURL('image/png')));
              } catch (err) {
                reject(err);
              }
            }
          }, 'image/png');
        } catch (err) {
          reject(err);
        }
      } else {
        try {
          resolve(dataUrlToBlob(canvas.toDataURL('image/png')));
        } catch (err2) {
          reject(err2);
        }
      }
    });
  }

  function dataUrlToBlob(dataUrl) {
    var parts = dataUrl.split(',');
    var mimeMatch = parts[0].match(/:(.*?);/);
    var mime = mimeMatch ? mimeMatch[1] : 'image/png';
    var binary = atob(parts[1]);
    var len = binary.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  /* ---------- public API: renderMoment ---------- */

  function renderMoment(canvas, opts) {
    opts = opts || {};
    var targetCanvas = canvas || (typeof document !== 'undefined' ? document.createElement('canvas') : null);
    if (!targetCanvas) return Promise.reject(new Error('Canvas is required'));

    var dims = getDimensions(opts.format);
    var W = dims.width;
    var H = dims.height;
    var isLandscape = dims.isLandscape;

    var dexState = normalizeDexState(opts.dexState);
    var dexSrc = opts.dexSrc || ('assets/dex/' + dexState + '.png');
    var labelMeta = getLabelMeta(opts.label, opts.labelName, opts.labelColor);
    var fenPieces = parseFenPieces(opts.fen);
    var neededCodes = ['wK', 'bK'];
    Object.keys(fenPieces).forEach(function (sq) { neededCodes.push(fenPieces[sq]); });

    return Promise.all([
      waitFontsReady(300),
      loadPieceSet(neededCodes),
      loadDexImage(dexSrc)
    ]).then(function (results) {
      var pieceImages = results[1];
      var dexImg = results[2];

      targetCanvas.width = W;
      targetCanvas.height = H;
      var ctx = targetCanvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      var card = drawCardFrame(ctx, W, H, isLandscape, labelMeta.color);
      var whiteText = formatPlayerLabel(opts.whiteName, opts.whiteElo, 'White', !!opts.anonymize);
      var blackText = formatPlayerLabel(opts.blackName, opts.blackElo, 'Black', !!opts.anonymize);
      var cleanSan = stripHtml(opts.san);
      var rawHeadline = opts.headline ? stripHtml(opts.headline) : '';
      var headline = rawHeadline || (cleanSan ? (cleanSan + ' — ' + labelMeta.name) : labelMeta.name);
      var ideaClean = stripHtml(opts.ideaText);
      var evalStr = stripHtml(opts.evalText);

      if (!isLandscape) {
        // SQUARE 1080x1080
        var innerX = card.x + 36;
        var innerRight = card.x + card.w - 36;
        var innerW = innerRight - innerX;

        // Top row: player names + eval chip
        var chipW = drawEvalChip(ctx, innerRight, 90, evalStr);
        var playerMaxRight = chipW > 0 ? innerRight - chipW - 18 : innerRight;
        drawPlayerHeaderInline(ctx, innerX, playerMaxRight, 90, whiteText, blackText, pieceImages);

        // Centered board: 584x584 (exact 73px squares)
        var boardSize = 584;
        var boardX = Math.round((W - boardSize) / 2);
        var boardY = 132;
        drawBoard(ctx, boardX, boardY, boardSize, opts, pieceImages);

        // Commentary card with Dex avatar + move headline + IDEA line
        var boxX = innerX;
        var boxY = 740;
        var boxW = innerW;
        var boxH = 208;
        fillRoundRect(ctx, boxX, boxY, boxW, boxH, 18, PALETTE.coachBg);
        strokeRoundRect(ctx, boxX, boxY, boxW, boxH, 18, PALETTE.border, 1);

        // Subtle mood accent bar on left edge of commentary card
        ctx.save();
        roundRectPath(ctx, boxX, boxY, boxW, boxH, 18);
        ctx.clip();
        ctx.fillStyle = DEX_RING[dexState] || labelMeta.color;
        ctx.fillRect(boxX, boxY, 5, boxH);
        ctx.restore();

        // Dex circular avatar
        var dexRad = 46;
        var dexCx = boxX + 28 + dexRad;
        var dexCy = boxY + Math.round(boxH / 2) - 8;
        drawDexAvatar(ctx, dexImg, dexCx, dexCy, dexRad, dexState);

        ctx.save();
        setFont(ctx, 700, 14, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.muted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('DEX', dexCx, dexCy + dexRad + 11);
        ctx.restore();

        // Text column inside commentary box
        var textX = dexCx + dexRad + 28;
        var textW = boxX + boxW - 28 - textX;

        // Move headline (auto-scale gently if long)
        var hlSize = 32;
        setFont(ctx, 800, hlSize, FONT_DISPLAY);
        var hlLines = wrapLines(ctx, headline, textW, 2);
        if (hlLines.length > 1 && ctx.measureText(headline).width > textW * 1.45) {
          hlSize = 27;
          setFont(ctx, 800, hlSize, FONT_DISPLAY);
          hlLines = wrapLines(ctx, headline, textW, 2);
        }

        ctx.save();
        setFont(ctx, 800, hlSize, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        var curY = boxY + 24;
        for (var hi = 0; hi < hlLines.length; hi++) {
          ctx.fillText(hlLines[hi], textX, curY);
          curY += hlSize + 6;
        }
        ctx.restore();

        // Subtle label pill accent rule
        curY += 4;
        ctx.save();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.fillRect(textX, curY, textW, 1);
        ctx.restore();
        curY += 14;

        // Wrapped IDEA: line
        if (ideaClean) {
          var maxIdeaLines = hlLines.length > 1 ? 2 : 3;
          var pFont = '800 19px ' + FONT_DISPLAY;
          var bFont = '400 20px ' + FONT_BODY;
          var ideaLines = wrapLinesWithPrefix(ctx, 'IDEA: ', pFont, ideaClean, bFont, textW, maxIdeaLines);
          var ideaLH = 28;
          ctx.save();
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          for (var ii = 0; ii < ideaLines.length; ii++) {
            var ln = ideaLines[ii];
            var lx = textX;
            if (ln.prefix) {
              ctx.font = pFont;
              ctx.fillStyle = labelMeta.color || PALETTE.accent;
              ctx.fillText(ln.prefix, lx, curY + 1);
              lx += ctx.measureText(ln.prefix).width;
            }
            ctx.font = bFont;
            ctx.fillStyle = PALETTE.bodyText;
            ctx.fillText(ln.text, lx, curY);
            curY += ideaLH;
          }
          ctx.restore();
        }

        // Bottom bar
        drawBottomBar(ctx, innerX, innerRight, 996, 968);
      } else {
        // LANDSCAPE 1200x675
        var lx = card.x + 32;
        var rx = card.x + card.w - 32;

        // Left board: 512x512 (exact 64px squares)
        var lBoardSize = 512;
        var lBoardX = lx;
        var lBoardY = 58;
        drawBoard(ctx, lBoardX, lBoardY, lBoardSize, opts, pieceImages);

        // Right column
        var colX = lBoardX + lBoardSize + 36;
        var colW = rx - colX;

        // Top row: stacked player headers on left, eval chip on right
        var evalChipW = drawEvalChip(ctx, rx, 84, evalStr);
        var namesMaxW = evalChipW > 0 ? colW - evalChipW - 18 : colW;

        ctx.save();
        setFont(ctx, 600, 17, FONT_BODY);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        drawKingEmblem(ctx, pieceImages.wK, colX, 60, 22, true);
        ctx.fillStyle = PALETTE.text;
        ctx.fillText(truncateText(ctx, whiteText, namesMaxW - 30), colX + 28, 72);

        drawKingEmblem(ctx, pieceImages.bK, colX, 90, 22, false);
        ctx.fillStyle = PALETTE.muted;
        ctx.fillText(truncateText(ctx, blackText, namesMaxW - 30), colX + 28, 102);
        ctx.restore();

        // Thin divider
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.fillRect(colX, 130, colW, 1);

        // Classification pill
        var pillY = 152;
        var pillGlyph = opts.badgeGlyphOrText != null && stripHtml(opts.badgeGlyphOrText) !== ''
          ? opts.badgeGlyphOrText
          : (labelMeta.glyph || null);
        var pillText = labelMeta.name.toUpperCase();
        ctx.save();
        setFont(ctx, 800, 13, FONT_DISPLAY);
        var pillTW = ctx.measureText(pillText).width;
        var pillW = pillTW + 48;
        var pillH = 32;
        fillRoundRect(ctx, colX, pillY, pillW, pillH, 99, hexToRgba(labelMeta.color, 0.16));
        strokeRoundRect(ctx, colX, pillY, pillW, pillH, 99, hexToRgba(labelMeta.color, 0.42), 1);
        drawClassificationBadge(ctx, colX + 16, pillY + pillH / 2, 11, labelMeta.color, pillGlyph, labelMeta.icon, false);
        ctx.fillStyle = labelMeta.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(pillText, colX + 34, pillY + pillH / 2 + 1);
        ctx.restore();

        // Bold move headline
        var lHlSize = 35;
        setFont(ctx, 800, lHlSize, FONT_DISPLAY);
        var lHlLines = wrapLines(ctx, headline, colW, 2);
        if (lHlLines.length > 1 && ctx.measureText(headline).width > colW * 1.45) {
          lHlSize = 30;
          setFont(ctx, 800, lHlSize, FONT_DISPLAY);
          lHlLines = wrapLines(ctx, headline, colW, 2);
        }

        var hlY = 200;
        ctx.save();
        setFont(ctx, 800, lHlSize, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (var lh = 0; lh < lHlLines.length; lh++) {
          ctx.fillText(lHlLines[lh], colX, hlY);
          hlY += lHlSize + 8;
        }
        ctx.restore();

        // Dex commentary card filling remaining column cleanly
        var dBoxY = Math.max(hlY + 18, 294);
        var dBoxH = (lBoardY + lBoardSize) - dBoxY;
        fillRoundRect(ctx, colX, dBoxY, colW, dBoxH, 18, PALETTE.coachBg);
        strokeRoundRect(ctx, colX, dBoxY, colW, dBoxH, 18, PALETTE.border, 1);

        ctx.save();
        roundRectPath(ctx, colX, dBoxY, colW, dBoxH, 18);
        ctx.clip();
        ctx.fillStyle = DEX_RING[dexState] || labelMeta.color;
        ctx.fillRect(colX, dBoxY, 5, dBoxH);
        ctx.restore();

        var dRad = 30;
        var dCx = colX + 26 + dRad;
        var dCy = dBoxY + 24 + dRad;
        drawDexAvatar(ctx, dexImg, dCx, dCy, dRad, dexState);

        ctx.save();
        setFont(ctx, 800, 19, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('Dex', dCx + dRad + 16, dBoxY + 30);
        setFont(ctx, 600, 14, FONT_BODY);
        ctx.fillStyle = DEX_RING[dexState] || PALETTE.muted;
        ctx.fillText(DEX_MOOD_TAG[dexState] || 'Review', dCx + dRad + 16, dBoxY + 56);
        ctx.restore();

        if (ideaClean) {
          var lIdeaY = dCy + dRad + 22;
          var lIdeaMaxH = dBoxY + dBoxH - 22 - lIdeaY;
          var lIdeaLH = 28;
          var lMaxLines = Math.max(2, Math.floor(lIdeaMaxH / lIdeaLH));
          var lpFont = '800 18px ' + FONT_DISPLAY;
          var lbFont = '400 19px ' + FONT_BODY;
          var lIdeaLines = wrapLinesWithPrefix(ctx, 'IDEA: ', lpFont, ideaClean, lbFont, colW - 52, lMaxLines);

          ctx.save();
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          for (var li = 0; li < lIdeaLines.length; li++) {
            var il = lIdeaLines[li];
            var ix = colX + 26;
            if (il.prefix) {
              ctx.font = lpFont;
              ctx.fillStyle = labelMeta.color || PALETTE.accent;
              ctx.fillText(il.prefix, ix, lIdeaY + 1);
              ix += ctx.measureText(il.prefix).width;
            }
            ctx.font = lbFont;
            ctx.fillStyle = PALETTE.bodyText;
            ctx.fillText(il.text, ix, lIdeaY);
            lIdeaY += lIdeaLH;
          }
          ctx.restore();
        }

        // Bottom bar
        drawBottomBar(ctx, lx, rx, 616, 591);
      }

      var safeSan = sanitizeFilenamePart(opts.san || opts.label, 'moment');
      var filename = 'lucena-review-' + safeSan + '.png';

      return canvasToPngBlob(targetCanvas).then(function (blob) {
        return { canvas: targetCanvas, blob: blob, filename: filename };
      });
    });
  }

  /* ---------- public API: renderSummary ---------- */

  function drawPlayerPrecisionCard(ctx, x, y, w, h, kingImg, isWhite, nameLabel, accText, ratingText) {
    fillRoundRect(ctx, x, y, w, h, 16, PALETTE.surface2);
    strokeRoundRect(ctx, x, y, w, h, 16, PALETTE.border, 1);

    // Subtle top stripe indicating side
    ctx.save();
    roundRectPath(ctx, x, y, w, h, 16);
    ctx.clip();
    ctx.fillStyle = isWhite ? PALETTE.ivory : '#52504A';
    ctx.fillRect(x, y, w, 4);
    ctx.restore();

    var px = x + 22;
    drawKingEmblem(ctx, kingImg, px, y + 18, 25, isWhite);

    ctx.save();
    setFont(ctx, 700, 19, FONT_DISPLAY);
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, nameLabel, w - 76), px + 33, y + 31);
    ctx.restore();

    ctx.save();
    setFont(ctx, 600, 12, FONT_DISPLAY);
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('PRECISION', px, y + 53);
    ctx.restore();

    var accFontSize = h >= 180 ? 52 : 46;
    ctx.save();
    setFont(ctx, 800, accFontSize, FONT_DISPLAY);
    ctx.fillStyle = isWhite ? PALETTE.text : '#E8E6DF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(accText, px, y + 69);
    ctx.restore();

    // "Plays like" pill
    var pillY = y + h - 42;
    var plLabel = 'Plays like ';
    ctx.save();
    setFont(ctx, 500, 14, FONT_BODY);
    var l1 = ctx.measureText(plLabel).width;
    setFont(ctx, 800, 15, FONT_DISPLAY);
    var l2 = ctx.measureText(ratingText).width;
    var pillW = Math.min(w - 44, l1 + l2 + 24);
    fillRoundRect(ctx, px, pillY, pillW, 28, 8, PALETTE.surface);
    strokeRoundRect(ctx, px, pillY, pillW, 28, 8, PALETTE.border, 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    setFont(ctx, 500, 14, FONT_BODY);
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(plLabel, px + 12, pillY + 15);
    setFont(ctx, 800, 15, FONT_DISPLAY);
    ctx.fillStyle = PALETTE.accent;
    ctx.fillText(ratingText, px + 12 + l1, pillY + 15);
    ctx.restore();
  }

  function drawCountsTable(ctx, x, y, w, h, counts, order) {
    fillRoundRect(ctx, x, y, w, h, 16, PALETTE.surface2);
    strokeRoundRect(ctx, x, y, w, h, 16, PALETTE.border, 1);

    var keys = Array.isArray(order) && order.length ? order : Object.keys(counts || {});
    var rows = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var entry = counts && counts[k];
      if (!entry && !DEFAULT_LABELS[k]) continue;
      var meta = getLabelMeta(k, entry && entry.name, entry && entry.color);
      rows.push({
        key: k,
        name: meta.name,
        color: meta.color,
        glyph: meta.glyph,
        icon: meta.icon,
        w: entry && isFinite(Number(entry.w)) ? Number(entry.w) : 0,
        b: entry && isFinite(Number(entry.b)) ? Number(entry.b) : 0
      });
    }

    var padX = 22;
    var headerH = 42;

    // Header row
    ctx.save();
    setFont(ctx, 700, 12, FONT_DISPLAY);
    ctx.fillStyle = PALETTE.muted;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('WHITE', x + padX, y + 23);
    ctx.textAlign = 'center';
    ctx.fillText('CLASSIFICATION', x + w / 2, y + 23);
    ctx.textAlign = 'right';
    ctx.fillText('BLACK', x + w - padX, y + 23);
    ctx.restore();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.fillRect(x + padX, y + headerH, w - padX * 2, 1);

    if (!rows.length) {
      ctx.save();
      setFont(ctx, 500, 15, FONT_BODY);
      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No move breakdown available', x + w / 2, y + h / 2 + 10);
      ctx.restore();
      return;
    }

    var bodyTop = y + headerH + 8;
    var bodyH = h - headerH - 18;
    var rowH = Math.min(36, Math.floor(bodyH / rows.length));
    var totalRowsH = rowH * rows.length;
    var startY = bodyTop + Math.floor((bodyH - totalRowsH) / 2);

    var badgeX = x + Math.round(w * 0.34);
    var labelX = badgeX + 20;
    var badgeRad = Math.max(9, Math.min(11, Math.floor(rowH * 0.31)));
    // On wide square table, pull badge + label neatly centered
    if (w >= 650) {
      badgeX = x + Math.round(w * 0.41);
      labelX = badgeX + 22;
    }

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var ry = startY + r * rowH;
      var cy = ry + rowH / 2;

      if (r % 2 === 1) {
        fillRoundRect(ctx, x + 12, ry + 1, w - 24, rowH - 2, 6, 'rgba(255, 255, 255, 0.025)');
      }

      // White count (left, tabular-nums style aligned)
      ctx.save();
      setFont(ctx, row.w > 0 ? 800 : 600, 16, FONT_DISPLAY);
      ctx.fillStyle = row.w > 0 ? row.color : PALETTE.dim;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(row.w), x + padX + 4, cy + 1);
      ctx.restore();

      // Badge + label name
      drawClassificationBadge(ctx, badgeX, cy, badgeRad, row.color, row.glyph, row.icon, false);

      ctx.save();
      setFont(ctx, 600, 15, FONT_BODY);
      ctx.fillStyle = (row.w > 0 || row.b > 0) ? PALETTE.text : PALETTE.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      var maxLblW = (x + w - padX - 48) - labelX;
      ctx.fillText(truncateText(ctx, row.name, maxLblW), labelX, cy + 1);
      ctx.restore();

      // Black count (right)
      ctx.save();
      setFont(ctx, row.b > 0 ? 800 : 600, 16, FONT_DISPLAY);
      ctx.fillStyle = row.b > 0 ? row.color : PALETTE.dim;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(row.b), x + w - padX - 4, cy + 1);
      ctx.restore();
    }
  }

  function renderSummary(canvas, opts) {
    opts = opts || {};
    var targetCanvas = canvas || (typeof document !== 'undefined' ? document.createElement('canvas') : null);
    if (!targetCanvas) return Promise.reject(new Error('Canvas is required'));

    var dims = getDimensions(opts.format);
    var W = dims.width;
    var H = dims.height;
    var isLandscape = dims.isLandscape;

    var dexState = normalizeDexState(opts.dexState);
    var dexSrc = opts.dexSrc || ('assets/dex/' + dexState + '.png');

    return Promise.all([
      waitFontsReady(300),
      loadPieceSet(['wK', 'bK']),
      loadDexImage(dexSrc)
    ]).then(function (results) {
      var pieceImages = results[1];
      var dexImg = results[2];

      targetCanvas.width = W;
      targetCanvas.height = H;
      var ctx = targetCanvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      var card = drawCardFrame(ctx, W, H, isLandscape, PALETTE.accent);
      var whiteText = formatPlayerLabel(opts.whiteName, opts.whiteElo, 'White', !!opts.anonymize);
      var blackText = formatPlayerLabel(opts.blackName, opts.blackElo, 'Black', !!opts.anonymize);
      var wAcc = formatAccuracy(opts.whiteAcc);
      var bAcc = formatAccuracy(opts.blackAcc);
      var wRating = formatRating(opts.whiteRating);
      var bRating = formatRating(opts.blackRating);
      var openingText = formatOpening(opts.opening);
      var counts = opts.counts || {};
      var order = Array.isArray(opts.order) && opts.order.length ? opts.order : DEFAULT_ORDER;

      if (!isLandscape) {
        // SQUARE 1080x1080
        var sx = card.x + 36;
        var sRight = card.x + card.w - 36;
        var sW = sRight - sx;

        // Top header with Dex mini avatar, title & opening line
        drawDexAvatar(ctx, dexImg, sx + 26, 94, 24, dexState);

        ctx.save();
        setFont(ctx, 800, 26, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = openingText ? 'top' : 'middle';
        ctx.fillText('Game Summary', sx + 66, openingText ? 68 : 94);
        if (openingText) {
          setFont(ctx, 600, 15, FONT_BODY);
          ctx.fillStyle = PALETTE.muted;
          ctx.fillText(truncateText(ctx, openingText, sW - 250), sx + 66, 101);
        }
        ctx.restore();

        // Top-right badge pill
        ctx.save();
        setFont(ctx, 700, 12, FONT_DISPLAY);
        var tagTxt = 'LUCENA REVIEW';
        var tagW = ctx.measureText(tagTxt).width + 26;
        fillRoundRect(ctx, sRight - tagW, 78, tagW, 30, 99, hexToRgba(PALETTE.accent, 0.14));
        strokeRoundRect(ctx, sRight - tagW, 78, tagW, 30, 99, hexToRgba(PALETTE.accent, 0.36), 1);
        ctx.fillStyle = PALETTE.accent;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagTxt, sRight - tagW / 2, 94);
        ctx.restore();

        // Player precision cards
        var gap = 24;
        var pCardW = Math.floor((sW - gap) / 2);
        var pCardH = 168;
        drawPlayerPrecisionCard(ctx, sx, 140, pCardW, pCardH, pieceImages.wK, true, whiteText, wAcc, wRating);
        drawPlayerPrecisionCard(ctx, sx + pCardW + gap, 140, pCardW, pCardH, pieceImages.bK, false, blackText, bAcc, bRating);

        // Evaluation graph card
        var gCardY = 330;
        var gCardH = 168;
        fillRoundRect(ctx, sx, gCardY, sW, gCardH, 16, PALETTE.surface2);
        strokeRoundRect(ctx, sx, gCardY, sW, gCardH, 16, PALETTE.border, 1);

        ctx.save();
        setFont(ctx, 700, 13, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('ADVANTAGE GRAPH', sx + 22, gCardY + 25);

        ctx.textAlign = 'right';
        setFont(ctx, 500, 12, FONT_BODY);
        ctx.fillText('White advantage  ·  Turning points', sRight - 22, gCardY + 25);
        ctx.restore();

        drawEvalGraph(ctx, sx + 20, gCardY + 44, sW - 40, 106, opts.wins, opts.markers);

        // Classification counts table
        drawCountsTable(ctx, sx, 520, sW, 428, counts, order);

        // Bottom bar
        drawBottomBar(ctx, sx, sRight, 996, 968);
      } else {
        // LANDSCAPE 1200x675
        var lx = card.x + 32;
        var rx = card.x + card.w - 32;
        var totalW = rx - lx;

        // Header strip
        drawDexAvatar(ctx, dexImg, lx + 23, 76, 22, dexState);

        ctx.save();
        setFont(ctx, 800, 26, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        var titleText = 'Game Summary';
        ctx.fillText(titleText, lx + 60, 77);
        var titleW = ctx.measureText(titleText).width;

        if (openingText) {
          var opX = lx + 60 + titleW + 18;
          setFont(ctx, 600, 14, FONT_BODY);
          var maxOpW = Math.max(120, rx - 180 - opX);
          var opStr = truncateText(ctx, openingText, maxOpW);
          var opPillW = ctx.measureText(opStr).width + 24;
          fillRoundRect(ctx, opX, 61, opPillW, 30, 8, PALETTE.surface2);
          strokeRoundRect(ctx, opX, 61, opPillW, 30, 8, PALETTE.border, 1);
          ctx.fillStyle = PALETTE.bodyText;
          ctx.textBaseline = 'middle';
          ctx.fillText(opStr, opX + 12, 77);
        }

        setFont(ctx, 700, 12, FONT_DISPLAY);
        var rTag = 'LUCENA REVIEW';
        var rTagW = ctx.measureText(rTag).width + 26;
        fillRoundRect(ctx, rx - rTagW, 61, rTagW, 30, 99, hexToRgba(PALETTE.accent, 0.14));
        strokeRoundRect(ctx, rx - rTagW, 61, rTagW, 30, 99, hexToRgba(PALETTE.accent, 0.36), 1);
        ctx.fillStyle = PALETTE.accent;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(rTag, rx - rTagW / 2, 77);
        ctx.restore();

        // Two-column body (y = 118..572, height 454)
        var leftColW = 596;
        var colGap = 28;
        var rightColX = lx + leftColW + colGap;
        var rightColW = totalW - leftColW - colGap;

        // Player Precision cards (left top)
        var lpGap = 20;
        var lpW = Math.floor((leftColW - lpGap) / 2);
        var lpH = 186;
        drawPlayerPrecisionCard(ctx, lx, 118, lpW, lpH, pieceImages.wK, true, whiteText, wAcc, wRating);
        drawPlayerPrecisionCard(ctx, lx + lpW + lpGap, 118, lpW, lpH, pieceImages.bK, false, blackText, bAcc, bRating);

        // Evaluation graph card (left bottom)
        var lgY = 324;
        var lgH = 248;
        fillRoundRect(ctx, lx, lgY, leftColW, lgH, 16, PALETTE.surface2);
        strokeRoundRect(ctx, lx, lgY, leftColW, lgH, 16, PALETTE.border, 1);

        ctx.save();
        setFont(ctx, 700, 12, FONT_DISPLAY);
        ctx.fillStyle = PALETTE.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('ADVANTAGE GRAPH', lx + 22, lgY + 25);

        ctx.textAlign = 'right';
        setFont(ctx, 500, 12, FONT_BODY);
        ctx.fillText('Ivory = White  ·  Dots = Key turns', lx + leftColW - 22, lgY + 25);
        ctx.restore();

        drawEvalGraph(ctx, lx + 20, lgY + 46, leftColW - 40, lgH - 68, opts.wins, opts.markers);

        // Classification counts table (right full column)
        drawCountsTable(ctx, rightColX, 118, rightColW, 454, counts, order);

        // Bottom bar
        drawBottomBar(ctx, lx, rx, 616, 591);
      }

      var rawTag = opts.anonymize
        ? (openingText || 'game')
        : (stripHtml(opts.whiteName) && stripHtml(opts.blackName)
            ? stripHtml(opts.whiteName) + '-vs-' + stripHtml(opts.blackName)
            : (openingText || 'game'));
      var safeTag = sanitizeFilenamePart(rawTag, 'game');
      var filename = 'lucena-summary-' + safeTag + '.png';

      return canvasToPngBlob(targetCanvas).then(function (blob) {
        return { canvas: targetCanvas, blob: blob, filename: filename };
      });
    });
  }

  /* ---------- public API: copyBlob & downloadBlob ---------- */

  function copyBlob(blob) {
    if (!blob) {
      return Promise.resolve({ ok: false, message: 'No image available to copy.' });
    }
    var nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav || !nav.clipboard || typeof nav.clipboard.write !== 'function' || typeof ClipboardItem === 'undefined') {
      return Promise.resolve({ ok: false, message: 'Clipboard copy is unavailable here — use Download PNG instead.' });
    }
    try {
      var item = new ClipboardItem({ 'image/png': blob });
      return Promise.resolve(nav.clipboard.write([item])).then(
        function () {
          return { ok: true, message: 'Image copied!' };
        },
        function () {
          return { ok: false, message: 'Clipboard permission denied — use Download PNG instead.' };
        }
      );
    } catch (err) {
      return Promise.resolve({ ok: false, message: 'Could not copy image — use Download PNG instead.' });
    }
  }

  function downloadBlob(blob, filename) {
    if (!blob || typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
      return false;
    }
    var safeName = String(filename || 'lucena-card.png').trim() || 'lucena-card.png';
    if (!/\.png$/i.test(safeName)) safeName += '.png';

    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (e) {}
    }, 1000);
    return true;
  }

  root.ShareCard = {
    renderMoment: renderMoment,
    renderSummary: renderSummary,
    copyBlob: copyBlob,
    downloadBlob: downloadBlob
  };
})(typeof window !== 'undefined' ? window : this);
