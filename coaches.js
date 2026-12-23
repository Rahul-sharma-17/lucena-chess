/* Coaches: original cartoon characters drawn in SVG + Dex portrait coach (no real people, no copied artwork).
   Coaches.face(mood, id) and CoachAvatar.render(state, id) return <svg> strings.
   States: normal, brilliant, inaccuracy, blunder. Classic moods: cheer, smile, think, worry, shock. */
(function (root) {
  let seq = 0;
  function uid(prefix) { return 'tc-' + prefix + '-' + (++seq); }
  function escAttr(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;'); }

  const DEX_IMAGES = {
    normal: 'assets/dex/normal.png',
    brilliant: 'assets/dex/brilliant.png',
    inaccuracy: 'assets/dex/inaccuracy.png',
    blunder: 'assets/dex/blunder.png'
  };

  const LIST = [
    {
      id: 'dex', name: 'Dex', tag: 'Cool and sharp',
      images: {
        normal: DEX_IMAGES.normal,
        smile: DEX_IMAGES.normal,
        brilliant: DEX_IMAGES.brilliant,
        cheer: DEX_IMAGES.brilliant,
        inaccuracy: DEX_IMAGES.inaccuracy,
        think: DEX_IMAGES.inaccuracy,
        blunder: DEX_IMAGES.blunder,
        worry: DEX_IMAGES.blunder,
        shock: DEX_IMAGES.blunder
      },
      fallbackInitials: 'DX',
      bg: '#1D1C19',
      hi: 'Hey, I’m Dex. Let’s review.'
    },
    {
      id: 'sage', name: 'Sage', tag: 'Calm and wise',
      skin: '#DBA680', shade: '#B67F5A', blush: '#E5806E',
      hair: '#C7CCD4', hairHi: '#E6E9EF', beardColor: '#AEB5C0', brow: '#8A919E', style: 'short',
      beard: true, glasses: 'round', shirt: '#344463', trim: '#51668E', bg: '#343247', bgEdge: '#201F2B',
      hi: 'Hello, I’m Sage. Let’s go through it together.'
    },
    {
      id: 'ruby', name: 'Ruby', tag: 'Sharp and fun',
      skin: '#F2C6A6', shade: '#CF9672', blush: '#F07878',
      hair: '#A63D1E', hairHi: '#D46236', hairDark: '#732612', brow: '#8C3218', style: 'long',
      shirt: '#BC4264', trim: '#DC6586', bg: '#472B36', bgEdge: '#261A1F',
      earring: '#F6D38A', hi: 'Hey, Ruby here. Let’s find the sparkly moves.'
    },
    {
      id: 'max', name: 'Max', tag: 'Big energy',
      skin: '#AA724B', shade: '#825030', blush: '#D46E5A',
      hair: '#1B1615', hairHi: '#342B28', beardColor: '#1B1615', brow: '#1B1615', style: 'bald',
      beard: true, shirt: '#3554AD', trim: '#5273D1', bg: '#28344E', bgEdge: '#1A202E',
      hi: 'Max here. Ready to break this game down?'
    },
    {
      id: 'pip', name: 'Pip', tag: 'Quick and cheeky',
      skin: '#F2CAA8', shade: '#CE9872', blush: '#F27D6D',
      hair: '#DBA034', hairHi: '#F0BE5C', brow: '#9F6D1F', style: 'cap',
      cap: '#D8433A', capDark: '#A82B23', shirt: '#D97B32', trim: '#EE9B54', bg: '#453224', bgEdge: '#261D17',
      hi: 'Pip here! Let’s hunt for blunders.'
    },
    {
      id: 'kai', name: 'Kai', tag: 'Chill strategist',
      skin: '#734832', shade: '#52301F', blush: '#B85A4A',
      hair: '#1B1918', hairHi: '#36312E', brow: '#171414', style: 'curly',
      glasses: 'rect', shirt: '#6F53BA', trim: '#9278D6', bg: '#302B4B', bgEdge: '#1D1A2B',
      hi: 'Kai here. Let’s look at the plan behind each move.'
    }
  ];

  const RING = {
    normal: '#81B64C',
    smile: '#81B64C',
    brilliant: '#1ec8b0',
    cheer: '#1ec8b0',
    inaccuracy: '#F4C430',
    think: '#F4C430',
    worry: '#F29A2E',
    blunder: '#E5484D',
    shock: '#E5484D'
  };

  const MOOD_LABEL = {
    normal: 'calm',
    smile: 'smiling',
    brilliant: 'impressed',
    cheer: 'cheering',
    inaccuracy: 'thinking',
    think: 'thinking',
    worry: 'worried',
    blunder: 'shocked',
    shock: 'shocked'
  };

  const STATE_TO_MOOD = {
    normal: 'smile',
    smile: 'smile',
    brilliant: 'cheer',
    cheer: 'cheer',
    inaccuracy: 'think',
    think: 'think',
    worry: 'worry',
    blunder: 'shock',
    shock: 'shock'
  };

  function stateForLabel(label) {
    const key = String(label == null ? '' : label).toLowerCase().trim();
    if (key === 'brilliant' || key === 'great' || key === 'best') return 'brilliant';
    if (key === 'inaccuracy' || key === 'tricky' || key === 'dubious') return 'inaccuracy';
    if (key === 'mistake' || key === 'miss' || key === 'blunder') return 'blunder';
    return 'normal';
  }

  function hairBack(c) {
    if (c.style === 'long') {
      return '<path d="M22 57 C19 25 36 12 60 12 C84 12 101 25 98 57 C100 76 105 94 111 112 L9 112 C15 94 20 76 22 57 Z" fill="' + c.hairDark + '"/>' +
        '<path d="M25 58 C23 30 38 17 60 17 C82 17 97 30 95 58 C96 72 99 86 102 98 L18 98 C21 86 24 72 25 58 Z" fill="' + c.hair + '" opacity=".85"/>';
    }
    if (c.style === 'side') {
      return '<path d="M24 56 C22 25 38 12 60 12 C82 12 97 25 96 56 C97 68 95 79 90 86 L30 86 C25 79 23 68 24 56 Z" fill="' + c.hair + '"/>' +
        '<path d="M24 62 C21 71 21 80 26 86 L34 81 L32 62 Z" fill="' + c.hair + '"/>' +
        '<path d="M96 62 C99 71 99 80 94 86 L86 81 L88 62 Z" fill="' + c.hair + '"/>';
    }
    if (c.style === 'curly') {
      const puffs = [
        [30, 39, 13], [39, 25, 14.5], [53, 18, 15], [68, 18.5, 14.5], [81, 26, 14],
        [90, 40, 12.5], [26, 51, 9.5], [94, 51, 9.5]
      ];
      return puffs.map((p) => '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + p[2] + '" fill="' + c.hair + '"/>').join('') +
        '<path d="M35 23 C42 15 51 15 56 19" fill="none" stroke="' + c.hairHi + '" stroke-width="2.5" stroke-linecap="round" opacity=".55"/>' +
        '<path d="M62 15 C71 13 79 18 82 24" fill="none" stroke="' + c.hairHi + '" stroke-width="2.5" stroke-linecap="round" opacity=".5"/>';
    }
    return '';
  }

  function hairFront(c) {
    const h = c.hair, hi = c.hairHi || '#ffffff33';
    switch (c.style) {
      case 'short':
        return '<path d="M27 50 C25 27 40 13 60 13 C81 13 95 27 93 50 C90.5 39 87 32 82 28 C71 23 49 23 38 28 C33 32 29.5 39 27 50 Z" fill="' + h + '"/>' +
          '<path d="M37 22 C48 16 64 15 79 21" fill="none" stroke="' + hi + '" stroke-width="3" stroke-linecap="round" opacity=".62"/>' +
          '<path d="M46 18 C55 16 63 16.5 71 19" fill="none" stroke="' + hi + '" stroke-width="1.8" stroke-linecap="round" opacity=".55"/>';
      case 'side':
        return '<path d="M26 51 C24 26 40 12 61 12 C81 12 95 26 94 51 C91.5 39 87.5 31 82 26.5 C71 20 55 19 41 25 C34 29 29 38 26 51 Z" fill="' + h + '"/>' +
          '<path d="M31 35 C42 23 64 17 82 23 C78 27.5 64 29.5 47 29.5 C39 29.5 34 31.5 31 35 Z" fill="' + h + '"/>' +
          '<path d="M35 23 C48 15 66 15 79 20" fill="none" stroke="' + hi + '" stroke-width="3.2" stroke-linecap="round" opacity=".78"/>' +
          '<path d="M45 26.5 C56 24 66 23.5 74 24" fill="none" stroke="' + hi + '" stroke-width="1.7" stroke-linecap="round" opacity=".52"/>';
      case 'long':
        return '<path d="M27 53 C25 28 40 13 60 13 C80 13 95 28 93 53 C89 37 81 27 65 25 C50 24 34 32 27 53 Z" fill="' + h + '"/>' +
          '<path d="M35 25 C46 17 63 16 78 22" fill="none" stroke="' + hi + '" stroke-width="3" stroke-linecap="round" opacity=".72"/>' +
          '<path d="M29 44 C26 55 24 67 21 80" fill="none" stroke="' + hi + '" stroke-width="2" stroke-linecap="round" opacity=".32"/>' +
          '<path d="M91 44 C94 55 96 67 99 80" fill="none" stroke="' + hi + '" stroke-width="2" stroke-linecap="round" opacity=".28"/>';
      case 'curly':
        return '<path d="M29 45 C30 30 44 21 60 21 C76 21 90 30 91 45 C86 32 76 26.5 60 26.5 C44 26.5 34 32 29 45 Z" fill="' + h + '"/>' +
          '<circle cx="42" cy="25.5" r="4.6" fill="' + h + '"/>' +
          '<circle cx="53.5" cy="22.5" r="5" fill="' + h + '"/>' +
          '<circle cx="66.5" cy="22.5" r="5" fill="' + h + '"/>' +
          '<circle cx="78" cy="25.5" r="4.6" fill="' + h + '"/>' +
          '<path d="M39 23.5 C42 20.5 45 21.5 47 23.5" fill="none" stroke="' + hi + '" stroke-width="1.6" stroke-linecap="round" opacity=".65"/>' +
          '<path d="M59 20 C63 18 67 19 69 22" fill="none" stroke="' + hi + '" stroke-width="1.6" stroke-linecap="round" opacity=".6"/>';
      case 'cap':
        return '<path d="M27 42 C25 48 25 53 28 57 L32 44 Z" fill="' + c.hair + '"/>' +
          '<path d="M93 42 C95 48 95 53 92 57 L88 44 Z" fill="' + c.hair + '"/>' +
          '<path d="M29 30 C34 30 35.5 35.5 31.5 39.5 L27 42 Z" fill="' + c.hairHi + '"/>' +
          '<path d="M25 26 C25 12 40 7 60 7 C80 7 95 12 95 26 Z" fill="' + c.cap + '"/>' +
          '<path d="M60 7 C78 7 95 12 95 26 L76 26 C75 16 68 9 60 7 Z" fill="' + c.capDark + '" opacity=".45"/>' +
          '<circle cx="60" cy="7.5" r="2.5" fill="' + c.capDark + '"/>' +
          '<path d="M54 16 L60 12.5 L66 16 L64 21.5 L56 21.5 Z" fill="#FFFFFF" opacity=".18"/>' +
          '<path d="M21 26 Q60 19.5 99 26 Q60 30.8 21 26 Z" fill="' + c.cap + '"/>' +
          '<path d="M23 27 Q60 22 97 27 Q60 30.8 23 27 Z" fill="#6F1B15" opacity=".48"/>' +
          '<path d="M31 20.5 C37 13 47 10 56 10" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" opacity=".24"/>';
      default:
        return '<ellipse cx="49" cy="29" rx="11" ry="4.5" fill="#FFFFFF" opacity=".16" transform="rotate(-14 49 29)"/>' +
          '<circle cx="43" cy="27" r="2.2" fill="#FFFFFF" opacity=".2"/>';
    }
  }

  function beardMarkup(c) {
    if (!c.beard) return '';
    const bc = c.beardColor || c.hair;
    return '<path d="M29.5 57 C28.5 75 40.5 89 60 89 C79.5 89 91.5 75 90.5 57 C88 64 84 68 80 70 C79 75 76 79 71.5 81 C68 82.6 64 83.2 60 83.2 C56 83.2 52 82.6 48.5 81 C44 79 41 75 40 70 C36 68 32 64 29.5 57 Z" fill="' + bc + '"/>' +
      '<ellipse cx="60" cy="73.5" rx="15" ry="9.2" fill="' + c.skin + '"/>' +
      '<path d="M48 66.8 C52 64.6 56.5 64.6 60 66.2 C63.5 64.6 68 64.6 72 66.8 C69 68 64.5 67.4 60 66.6 C55.5 67.4 51 68 48 66.8 Z" fill="' + bc + '" opacity=".92"/>';
  }

  function bodyMarkup(c) {
    const collar = c.trim || '#FFFFFF';
    const neckShadow = '<path d="M50 79 C53 84.5 67 84.5 70 79 L70 88 C65 91.5 55 91.5 50 88 Z" fill="' + c.shade + '" opacity=".42"/>';
    const shirt = '<path d="M8 122 C11 100 31 92 60 92 C89 92 109 100 112 122 Z" fill="' + c.shirt + '"/>' +
      '<path d="M60 92 C89 92 109 100 112 122 L60 122 Z" fill="#000000" opacity=".12"/>' +
      '<path d="M18 110 C25 99 39 94 53 93" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" opacity=".14"/>';
    let detail = '';
    if (c.id === 'max') {
      detail = '<path d="M45 93 L60 107 L75 93" fill="none" stroke="#E9ECF2" stroke-width="3" stroke-linejoin="round" opacity=".88"/>' +
        '<path d="M49 93 Q60 102 71 93" fill="#233775" opacity=".75"/>';
    } else if (c.id === 'pip') {
      detail = '<path d="M43 93 Q60 104 77 93 L74 99 Q60 108 46 99 Z" fill="' + collar + '"/>' +
        '<path d="M50 103 L49 119 M70 103 L71 119" stroke="#F8F3EC" stroke-width="2.2" stroke-linecap="round" opacity=".88"/>';
    } else if (c.id === 'sage') {
      detail = '<path d="M46 92 L60 108 L74 92 Z" fill="#EAE7DF"/>' +
        '<path d="M42 93 L58 116 L51 116 L36 96 Z" fill="' + collar + '" opacity=".85"/>' +
        '<path d="M78 93 L62 116 L69 116 L84 96 Z" fill="' + collar + '" opacity=".7"/>';
    } else {
      detail = '<path d="M47 92 L60 104 L73 92 Z" fill="#EFECE6" opacity=".92"/>' +
        '<path d="M44 93 L60 109 L76 93" fill="none" stroke="' + collar + '" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>';
    }
    return shirt + detail +
      '<rect x="50.5" y="79" width="19" height="17" rx="8" fill="' + c.skin + '"/>' +
      neckShadow;
  }

  function eyesMarkup(mood, c) {
    const lx = 46, rx = 74, ey = 53;
    const lash = c.id === 'ruby' ? '#241B1E' : '#1B1818';
    const lw = c.id === 'ruby' ? 2.4 : 1.7;

    if (mood === 'cheer') {
      const one = (x) =>
        '<ellipse cx="' + x + '" cy="' + (ey - 0.4) + '" rx="6.4" ry="6.2" fill="#FFFFFF"/>' +
        '<circle cx="' + x + '" cy="' + (ey - 0.9) + '" r="3.9" fill="#1E1A22"/>' +
        '<circle cx="' + (x - 1.3) + '" cy="' + (ey - 2.2) + '" r="1.55" fill="#FFFFFF"/>' +
        '<circle cx="' + (x + 1.5) + '" cy="' + (ey + 0.6) + '" r="0.72" fill="#FFF4B8"/>' +
        '<path d="M' + (x - 6.7) + ' ' + (ey + 5.1) + ' Q' + x + ' ' + (ey + 2.2) + ' ' + (x + 6.7) + ' ' + (ey + 5.1) + ' L' + (x + 6.7) + ' ' + (ey + 7.5) + ' L' + (x - 6.7) + ' ' + (ey + 7.5) + ' Z" fill="' + c.skin + '"/>' +
        '<path d="M' + (x - 5.9) + ' ' + (ey - 2.2) + ' Q' + x + ' ' + (ey - 7.6) + ' ' + (x + 5.9) + ' ' + (ey - 2.2) + '" fill="none" stroke="' + lash + '" stroke-width="' + lw + '" stroke-linecap="round"/>';
      return one(lx) + one(rx);
    }

    if (mood === 'shock') {
      const one = (x) =>
        '<ellipse cx="' + x + '" cy="' + ey + '" rx="7.2" ry="8.0" fill="#FFFFFF" stroke="#1E191B" stroke-width="1"/>' +
        '<circle cx="' + x + '" cy="' + ey + '" r="2.1" fill="#1B1820"/>' +
        '<circle cx="' + (x - 0.8) + '" cy="' + (ey - 0.9) + '" r="0.85" fill="#FFFFFF"/>';
      return one(lx) + one(rx);
    }

    if (mood === 'think') {
      const one = (x) =>
        '<ellipse cx="' + x + '" cy="' + (ey + 0.3) + '" rx="6.1" ry="5.5" fill="#FFFFFF"/>' +
        '<circle cx="' + (x - 2.1) + '" cy="' + (ey - 1.3) + '" r="3.2" fill="#1E1A22"/>' +
        '<circle cx="' + (x - 3.1) + '" cy="' + (ey - 2.3) + '" r="1.15" fill="#FFFFFF"/>' +
        '<path d="M' + (x - 6.5) + ' ' + (ey - 6.2) + ' L' + (x + 6.5) + ' ' + (ey - 6.2) + ' L' + (x + 6.5) + ' ' + (ey - 2.4) + ' Q' + x + ' ' + (ey - 3.6) + ' ' + (x - 6.5) + ' ' + (ey - 2.4) + ' Z" fill="' + c.skin + '"/>' +
        '<path d="M' + (x - 5.9) + ' ' + (ey - 2.3) + ' Q' + x + ' ' + (ey - 3.6) + ' ' + (x + 5.9) + ' ' + (ey - 2.3) + '" fill="none" stroke="' + lash + '" stroke-width="' + (lw * 0.92) + '" stroke-linecap="round"/>';
      return one(lx) + one(rx);
    }

    if (mood === 'worry') {
      const one = (x, dir) => {
        const yL = dir < 0 ? ey + 0.8 : ey - 2.1;
        const yR = dir < 0 ? ey - 2.1 : ey + 0.8;
        return '<ellipse cx="' + x + '" cy="' + (ey + 1.0) + '" rx="5.8" ry="3.8" fill="#FFFFFF"/>' +
          '<circle cx="' + (x + dir * 0.4) + '" cy="' + (ey + 1.0) + '" r="2.45" fill="#1E1A22"/>' +
          '<circle cx="' + (x + dir * 0.4 - 0.8) + '" cy="' + (ey + 0.1) + '" r="0.9" fill="#FFFFFF"/>' +
          '<path d="M' + (x - 6.4) + ' ' + (ey - 5.0) + ' L' + (x + 6.4) + ' ' + (ey - 5.0) + ' L' + (x + 6.4) + ' ' + yR + ' Q' + x + ' ' + (ey - 2.8) + ' ' + (x - 6.4) + ' ' + yL + ' Z" fill="' + c.skin + '"/>' +
          '<path d="M' + (x - 6.1) + ' ' + yL + ' Q' + x + ' ' + (ey - 2.8) + ' ' + (x + 6.1) + ' ' + yR + '" fill="none" stroke="' + lash + '" stroke-width="' + lw + '" stroke-linecap="round"/>' +
          '<path d="M' + (x - 4.4) + ' ' + (ey + 5.4) + ' Q' + x + ' ' + (ey + 3.9) + ' ' + (x + 4.4) + ' ' + (ey + 5.4) + '" fill="none" stroke="' + c.shade + '" stroke-width="1.3" stroke-linecap="round" opacity=".55"/>';
      };
      return one(lx, -1) + one(rx, 1);
    }

    // default: smile
    const one = (x) =>
      '<ellipse cx="' + x + '" cy="' + ey + '" rx="6.1" ry="6.0" fill="#FFFFFF"/>' +
      '<circle cx="' + x + '" cy="' + (ey + 0.2) + '" r="3.5" fill="#1E1A22"/>' +
      '<circle cx="' + (x - 1.3) + '" cy="' + (ey - 1.2) + '" r="1.35" fill="#FFFFFF"/>' +
      '<circle cx="' + (x + 1.4) + '" cy="' + (ey + 1.4) + '" r="0.6" fill="#FFFFFF" opacity=".85"/>' +
      '<path d="M' + (x - 5.8) + ' ' + (ey - 2.2) + ' Q' + x + ' ' + (ey - 7.1) + ' ' + (x + 5.8) + ' ' + (ey - 2.2) + '" fill="none" stroke="' + lash + '" stroke-width="' + lw + '" stroke-linecap="round"/>';
    return one(lx) + one(rx);
  }

  function browsMarkup(mood, c) {
    const col = c.brow || c.hair;
    const sw = c.id === 'max' ? 4.0 : 3.4;
    let bl, br, extra = '';
    switch (mood) {
      case 'cheer':
        bl = 'M37.5 41.2 Q45.5 34.5 53.5 39.2';
        br = 'M66.5 39.2 Q74.5 34.5 82.5 41.2';
        break;
      case 'think':
        bl = 'M38 44.2 Q45.5 43.2 53 44.8';
        br = 'M66.5 40.6 Q74.5 33.4 82.5 39.2';
        break;
      case 'worry':
        bl = 'M37.5 46.6 Q45 45.2 53.2 39.8';
        br = 'M66.8 39.8 Q75 45.2 82.5 46.6';
        extra = '<path d="M58.4 42.2 Q58.8 44.6 58.2 46.8 M61.6 42.2 Q61.2 44.6 61.8 46.8" fill="none" stroke="' + c.shade + '" stroke-width="1.3" stroke-linecap="round" opacity=".5"/>';
        break;
      case 'shock':
        bl = 'M37.2 38.6 Q45.5 31.2 53.5 36.2';
        br = 'M66.5 36.2 Q74.5 31.2 82.8 38.6';
        break;
      default:
        bl = 'M38 43.6 Q45.8 39.4 53 42.2';
        br = 'M67 42.2 Q74.2 39.4 82 43.6';
    }
    return '<path d="' + bl + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round"/>' +
      '<path d="' + br + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round"/>' +
      extra;
  }

  function mouthMarkup(mood, c) {
    switch (mood) {
      case 'cheer':
        return '<path d="M46.5 68.5 Q60 71.2 73.5 68.5 Q72.2 82.8 60 82.8 Q47.8 82.8 46.5 68.5 Z" fill="#6F222C" stroke="#53171F" stroke-width="1.2" stroke-linejoin="round"/>' +
          '<path d="M48.2 69.5 Q60 71.8 71.8 69.5 L71 73.1 Q60 75 49 73.1 Z" fill="#FFFFFF"/>' +
          '<path d="M52.8 79.9 Q60 74.8 67.2 79.9 Q64 82.3 60 82.3 Q56 82.3 52.8 79.9 Z" fill="#E86A78"/>' +
          '<path d="M44.8 67.6 Q45.8 69 47.1 68.5 M75.2 67.6 Q74.2 69 72.9 68.5" fill="none" stroke="' + c.shade + '" stroke-width="1.3" stroke-linecap="round" opacity=".55"/>';
      case 'think':
        return '<path d="M52 73.6 Q59.5 70.6 67.5 71.4" fill="none" stroke="#6E262E" stroke-width="3.2" stroke-linecap="round"/>' +
          '<path d="M67.2 70.1 L68.9 72.3" fill="none" stroke="#6E262E" stroke-width="1.9" stroke-linecap="round" opacity=".85"/>';
      case 'worry':
        return '<path d="M48.2 75.4 C51.4 70.4 55.2 70.8 58 73.9 C60.8 76.9 63.8 70.4 67 72.2 C68.8 73.2 70.2 74.2 71.8 73.4" fill="none" stroke="#6D242C" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>' +
          '<path d="M46.8 73.2 Q45.4 75.3 46.8 77.2 M73.2 71.8 Q74.5 73.9 73 75.8" fill="none" stroke="' + c.shade + '" stroke-width="1.3" stroke-linecap="round" opacity=".55"/>';
      case 'shock':
        return '<ellipse cx="60" cy="74.6" rx="6.2" ry="8.4" fill="#631E28" stroke="#47131B" stroke-width="1.2"/>' +
          '<path d="M56.1 68.1 Q60 66.8 63.9 68.1 L63.1 70.1 Q60 69.1 56.9 70.1 Z" fill="#FBF8F3"/>' +
          '<path d="M55.4 79.4 Q60 75.8 64.6 79.4 Q62.5 82.4 60 82.4 Q57.5 82.4 55.4 79.4 Z" fill="#E06270"/>';
      default:
        return '<path d="M49 71.2 Q60 80.2 71 71.2" fill="none" stroke="#752931" stroke-width="3.2" stroke-linecap="round"/>' +
          '<path d="M47.4 70.3 Q48 71.5 49.4 71.3 M72.6 70.3 Q72 71.5 70.6 71.3" fill="none" stroke="' + c.shade + '" stroke-width="1.3" stroke-linecap="round" opacity=".5"/>' +
          '<path d="M56 77.7 Q60 79.3 64 77.7" fill="none" stroke="' + c.shade + '" stroke-width="1.4" stroke-linecap="round" opacity=".32"/>';
    }
  }

  function glassesMarkup(c) {
    if (!c.glasses) return '';
    if (c.glasses === 'round') {
      return '<g fill="none" stroke="#262A36" stroke-width="2.4">' +
        '<circle cx="46" cy="53" r="10.8"/>' +
        '<circle cx="74" cy="53" r="10.8"/>' +
        '<path d="M56.8 52 Q60 49.5 63.2 52"/>' +
        '<path d="M35.2 52 L29 50.5 M84.8 52 L91 50.5" stroke-width="2"/>' +
        '</g>' +
        '<path d="M39.5 47.2 L43.5 45.2 M67.5 47.2 L71.5 45.2" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" opacity=".35"/>';
    }
    return '<g fill="none" stroke="#1E1C22" stroke-width="2.5" stroke-linejoin="round">' +
      '<rect x="35" y="43.5" width="22" height="19" rx="5.5"/>' +
      '<rect x="63" y="43.5" width="22" height="19" rx="5.5"/>' +
      '<path d="M57 51.5 Q60 49.6 63 51.5"/>' +
      '<path d="M35 50.5 L29 49.5 M85 50.5 L91 49.5" stroke-width="2"/>' +
      '</g>' +
      '<path d="M38.5 47.5 L42.5 45.8 M66.5 47.5 L70.5 45.8" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round" opacity=".28"/>';
  }

  function sweatDrop(x, y, scale) {
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' +
      '<path d="M0 -8 C4.5 -1 6 3 6 5.5 A6 6 0 0 1 -6 5.5 C-6 3 -4.5 -1 0 -8 Z" fill="#6CC8F5" stroke="#2D83B8" stroke-width="1"/>' +
      '<path d="M-2.2 2.4 C-2.8 4.4 -2.2 6.4 -0.6 7.4" fill="none" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round" opacity=".82"/>' +
      '</g>';
  }

  function accentsMarkup(mood) {
    if (mood === 'cheer') {
      return '<path d="M98 18 L99.9 23.1 L105 25 L99.9 26.9 L98 32 L96.1 26.9 L91 25 L96.1 23.1 Z" fill="#9AE66E"/>' +
        '<path d="M21 25 L22.2 28.2 L25.4 29.4 L22.2 30.6 L21 33.8 L19.8 30.6 L16.6 29.4 L19.8 28.2 Z" fill="#5AE5CF" opacity=".9"/>' +
        '<circle cx="104" cy="36" r="1.8" fill="#FFF3B8" opacity=".85"/>';
    }
    if (mood === 'think') {
      return '<circle cx="94.5" cy="31" r="2.3" fill="#F4C430" opacity=".72"/>' +
        '<circle cx="100.5" cy="23.5" r="3.4" fill="#F4C430" opacity=".85"/>';
    }
    if (mood === 'worry') {
      return sweatDrop(90, 44, 0.92);
    }
    if (mood === 'shock') {
      return sweatDrop(91.5, 39, 1.0) +
        '<path d="M18 29 L24 32 M22 21 L27 26" stroke="#FF8A8E" stroke-width="2.6" stroke-linecap="round" opacity=".85"/>';
    }
    return '';
  }

  function fallbackPortrait(ring, initials) {
    const label = initials
      ? '<text x="60" y="60" text-anchor="middle" dominant-baseline="central" font-family="Plus Jakarta Sans,Inter,Segoe UI,system-ui,sans-serif" font-size="19" font-weight="800" letter-spacing="1" fill="#F1F0EC">' + escAttr(initials) + '</text>'
      : '';
    return '<circle cx="60" cy="60" r="56" fill="#1D1C19"/>' +
      '<circle cx="60" cy="46" r="44" fill="#2C2A26" opacity=".9"/>' +
      '<path d="M12 122 C16 95 34 85 60 85 C86 85 104 95 108 122 Z" fill="#2E2B26"/>' +
      '<path d="M44 86 L60 102 L76 86" fill="none" stroke="' + ring + '" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round" opacity=".55"/>' +
      '<rect x="51" y="72" width="18" height="16" rx="7" fill="#35322C"/>' +
      '<circle cx="60" cy="56" r="22" fill="#3C3933" stroke="#4C4840" stroke-width="1.2"/>' +
      label;
  }

  function imageFace(src, mood, name, bg, initials) {
    const rawKey = String(mood == null ? '' : mood).toLowerCase().trim();
    const moodKey = MOOD_LABEL[rawKey] ? rawKey : 'normal';
    const clipId = uid('cc');
    const ring = RING[moodKey] || '#81B64C';
    const ringOp = moodKey === 'brilliant' || moodKey === 'cheer' || moodKey === 'blunder' || moodKey === 'shock'
      ? '.95'
      : (moodKey === 'worry' ? '.85' : (moodKey === 'inaccuracy' || moodKey === 'think' ? '.85' : '.62'));
    return '<svg viewBox="0 0 120 120" role="img" aria-label="' + escAttr(name) + ' looks ' + MOOD_LABEL[moodKey] + '">' +
      '<defs><clipPath id="' + clipId + '"><circle cx="60" cy="60" r="56"/></clipPath></defs>' +
      '<circle cx="60" cy="60" r="60" fill="' + (bg || '#2C2A26') + '"/>' +
      '<g clip-path="url(#' + clipId + ')">' +
      fallbackPortrait(ring, initials) +
      '<image href="' + escAttr(src) + '" x="4" y="4" width="112" height="112" preserveAspectRatio="xMidYMid slice" onerror="window.CoachAvatar &amp;&amp; window.CoachAvatar.onImgError(this)"/>' +
      '</g>' +
      '<circle cx="60" cy="60" r="56" fill="none" stroke="rgba(0,0,0,0.28)" stroke-width="1.5"/>' +
      '<circle cx="60" cy="60" r="58" fill="none" stroke="' + ring + '" stroke-width="3.2" opacity="' + ringOp + '"/>' +
      '</svg>';
  }

  function onImgError(el) {
    if (!el) return;
    if (el.parentNode) el.parentNode.removeChild(el);
    else el.setAttribute('opacity', '0');
  }

  function customFace(mood) {
    return imageFace(root.Coaches.custom, mood, 'Your coach', '#2C2A26', '');
  }

  function face(mood, id) {
    if (id === 'custom' && root.Coaches.custom) return customFace(mood);
    const c = LIST.find((x) => x.id === id) || LIST[0];
    const rawKey = String(mood == null ? '' : mood).toLowerCase().trim();
    const stateKey = MOOD_LABEL[rawKey] ? rawKey : 'normal';
    if (c.images) {
      return imageFace(c.images[stateKey] || c.images.normal, stateKey, c.name, c.bg, c.fallbackInitials || '');
    }
    const moodKey = STATE_TO_MOOD[stateKey] || 'smile';
    const bgId = uid('bg');
    const clipId = uid('cl');
    const ring = RING[moodKey] || '#81B64C';
    const ringOp = moodKey === 'cheer' ? '.95' : (moodKey === 'shock' ? '.9' : (moodKey === 'worry' ? '.8' : (moodKey === 'think' ? '.72' : '.48')));
    const blushOp = moodKey === 'cheer' ? '.36' : (moodKey === 'worry' || moodKey === 'shock' ? '.10' : '.22');
    const glowBg = moodKey === 'cheer' ? '#365836' : (moodKey === 'shock' ? '#492528' : c.bg);

    let g = '';
    g += hairBack(c);
    // Ears
    g += '<ellipse cx="29" cy="56" rx="5.2" ry="8.2" fill="' + c.skin + '"/>' +
      '<path d="M29 51.5 Q26.5 56 29 60.5" fill="none" stroke="' + c.shade + '" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>' +
      '<ellipse cx="91" cy="56" rx="5.2" ry="8.2" fill="' + c.skin + '"/>' +
      '<path d="M91 51.5 Q93.5 56 91 60.5" fill="none" stroke="' + c.shade + '" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>';
    if (c.earring) {
      g += '<circle cx="28.5" cy="63.5" r="2.2" fill="' + c.earring + '"/>' +
        '<circle cx="91.5" cy="63.5" r="2.2" fill="' + c.earring + '"/>';
    }
    // Head silhouette with subtle sculptural shading
    g += '<path d="M60 22 C80 22 91 35 91 55 C91 72 79 86.5 60 86.5 C41 86.5 29 72 29 55 C29 35 40 22 60 22 Z" fill="' + c.skin + '"/>' +
      '<path d="M60 22 C80 22 91 35 91 55 C91 72 79 86.5 60 86.5 C74 83.5 84.5 70 84.5 55 C84.5 39 75.5 26 60 22 Z" fill="' + c.shade + '" opacity=".16"/>' +
      '<ellipse cx="44" cy="40" rx="8" ry="4.5" fill="#FFFFFF" opacity=".08" transform="rotate(-22 44 40)"/>';
    g += beardMarkup(c);
    g += hairFront(c);
    // Cheeks
    g += '<ellipse cx="40" cy="64" rx="6.8" ry="3.8" fill="' + c.blush + '" opacity="' + blushOp + '"/>' +
      '<ellipse cx="80" cy="64" rx="6.8" ry="3.8" fill="' + c.blush + '" opacity="' + blushOp + '"/>';
    // Features
    g += eyesMarkup(moodKey, c);
    g += browsMarkup(moodKey, c);
    g += '<path d="M59.4 57.5 Q56.5 62.6 59.8 63.6 Q61.8 63.8 62.6 62.3" fill="none" stroke="' + c.shade + '" stroke-width="2.1" stroke-linecap="round" opacity=".62"/>';
    g += mouthMarkup(moodKey, c);
    g += glassesMarkup(c);

    return '<svg viewBox="0 0 120 120" role="img" aria-label="' + c.name + ' looks ' + MOOD_LABEL[moodKey] + '">' +
      '<defs>' +
      '<radialGradient id="' + bgId + '" cx="45%" cy="35%" r="72%">' +
      '<stop offset="0%" stop-color="' + glowBg + '"/>' +
      '<stop offset="100%" stop-color="' + c.bgEdge + '"/>' +
      '</radialGradient>' +
      '<clipPath id="' + clipId + '"><circle cx="60" cy="60" r="57.5"/></clipPath>' +
      '</defs>' +
      '<circle cx="60" cy="60" r="59.5" fill="url(#' + bgId + ')"/>' +
      '<g clip-path="url(#' + clipId + ')">' +
      bodyMarkup(c) +
      g +
      accentsMarkup(moodKey) +
      '</g>' +
      '<circle cx="60" cy="60" r="58.2" fill="none" stroke="' + ring + '" stroke-width="2.6" opacity="' + ringOp + '"/>' +
      '</svg>';
  }

  root.Coaches = {
    list: LIST,
    face: face,
    custom: null,
    setCustom: function (u) { root.Coaches.custom = u; },
    get: function (id) {
      if (id === 'custom' && root.Coaches.custom) {
        return { id: 'custom', name: 'My coach', tag: 'Your own picture', hi: 'Let’s go through your game together.' };
      }
      return LIST.find((x) => x.id === id) || LIST[0];
    }
  };

  root.CoachAvatar = {
    states: ['normal', 'brilliant', 'inaccuracy', 'blunder'],
    images: DEX_IMAGES,
    stateForLabel: stateForLabel,
    render: function (state, coachId) {
      return face(state, coachId);
    },
    onImgError: onImgError
  };
})(window);
