(() => {
  'use strict';

  const STORAGE_KEY = 'tempoMuted';
  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let mutedFallback = false;
  let unlockBound = false;

  function getStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage;
      }
    } catch (_) {
      // Storage blocked (privacy mode / sandboxed iframe)
    }
    return null;
  }

  function isMuted() {
    const store = getStorage();
    if (store) {
      try {
        const raw = store.getItem(STORAGE_KEY);
        if (raw === null) return false;
        return raw === 'true' || raw === '1';
      } catch (_) {
        // Fall through to in-memory value
      }
    }
    return mutedFallback;
  }

  function setMuted(value) {
    const next = Boolean(value);
    mutedFallback = next;
    const store = getStorage();
    if (store) {
      try {
        store.setItem(STORAGE_KEY, next ? 'true' : 'false');
      } catch (_) {
        // Ignore quota / security errors
      }
    }
    return next;
  }

  function detachUnlock() {
    if (!unlockBound || typeof document === 'undefined' || !document.removeEventListener) return;
    unlockBound = false;
    try {
      document.removeEventListener('pointerdown', onFirstGesture, true);
      document.removeEventListener('keydown', onFirstGesture, true);
    } catch (_) {}
  }

  function getContext() {
    try {
      const AC =
        typeof window !== 'undefined' &&
        (window.AudioContext || window.webkitAudioContext);
      if (!AC) return null;

      if (!ctx || ctx.state === 'closed') {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.85;
        master.connect(ctx.destination);
        noiseBuffer = null;
      }

      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }

      if (ctx.state === 'running') {
        detachUnlock();
      }
      return ctx;
    } catch (_) {
      return null;
    }
  }

  function onFirstGesture() {
    if (isMuted()) return;
    const ac = getContext();
    if (ac && ac.state === 'running') {
      detachUnlock();
    }
  }

  function attachUnlock() {
    if (unlockBound || typeof document === 'undefined' || !document.addEventListener) return;
    unlockBound = true;
    try {
      document.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
      document.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
    } catch (_) {
      unlockBound = false;
    }
  }

  function getNoiseBuffer(ac) {
    if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) {
      return noiseBuffer;
    }
    const len = Math.max(1, Math.floor(ac.sampleRate * 0.14));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buf;
    return buf;
  }

  function tone(ac, dest, opts) {
    const {
      type = 'sine',
      startFreq,
      endFreq = startFreq,
      startTime,
      attack = 0.003,
      duration,
      freqRampTime = duration * 0.65,
      gain = 0.25,
    } = opts;

    const osc = ac.createOscillator();
    const env = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, endFreq),
        startTime + Math.max(0.004, freqRampTime)
      );
    }

    const peak = Math.max(0.001, gain);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + Math.max(0.001, attack));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(0.008, duration));

    osc.connect(env);
    env.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  function noiseBurst(ac, dest, opts) {
    const {
      startTime,
      duration = 0.028,
      filterType = 'bandpass',
      freq = 1100,
      q = 2.0,
      gain = 0.18,
    } = opts;

    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);

    const filter = ac.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, startTime);
    filter.Q.setValueAtTime(q, startTime);

    const env = ac.createGain();
    const peak = Math.max(0.001, gain);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(0.008, duration));

    src.connect(filter);
    filter.connect(env);
    env.connect(dest);
    src.start(startTime, Math.random() * 0.06, duration + 0.015);
    src.stop(startTime + duration + 0.02);
  }

  function woodThock(ac, dest, t, pitchScale = 1, gainScale = 1) {
    const jitter = 0.97 + Math.random() * 0.06;
    const p = pitchScale * jitter;

    // Warm weighted body thump
    tone(ac, dest, {
      type: 'triangle',
      startFreq: 190 * p,
      endFreq: 86 * p,
      startTime: t,
      attack: 0.0025,
      freqRampTime: 0.045,
      duration: 0.088,
      gain: 0.36 * gainScale,
    });

    // Hollow wooden knock resonance
    tone(ac, dest, {
      type: 'sine',
      startFreq: 335 * p,
      endFreq: 210 * p,
      startTime: t,
      attack: 0.002,
      freqRampTime: 0.028,
      duration: 0.052,
      gain: 0.17 * gainScale,
    });

    // Brief tactile contact transient
    noiseBurst(ac, dest, {
      startTime: t,
      duration: 0.024,
      filterType: 'bandpass',
      freq: 980 * p,
      q: 2.2,
      gain: 0.15 * gainScale,
    });
  }

  function trigger(kind, volumeScale = 1) {
    if (isMuted()) return;
    const ac = getContext();
    if (!ac || !master) return;

    const t = ac.currentTime + 0.004;
    const v = volumeScale;

    switch (kind) {
      case 'move': {
        woodThock(ac, master, t, 1.0, v);
        break;
      }

      case 'capture': {
        const j = 0.97 + Math.random() * 0.06;

        // Solid low impact
        tone(ac, master, {
          type: 'sine',
          startFreq: 235 * j,
          endFreq: 74 * j,
          startTime: t,
          attack: 0.002,
          freqRampTime: 0.055,
          duration: 0.108,
          gain: 0.42 * v,
        });

        // Sharper woody snap / rim clack
        tone(ac, master, {
          type: 'triangle',
          startFreq: 640 * j,
          endFreq: 280 * j,
          startTime: t,
          attack: 0.0015,
          freqRampTime: 0.024,
          duration: 0.045,
          gain: 0.22 * v,
        });

        noiseBurst(ac, master, {
          startTime: t,
          duration: 0.036,
          filterType: 'bandpass',
          freq: 1700 * j,
          q: 1.75,
          gain: 0.30 * v,
        });

        // Subtle secondary piece-contact settle
        noiseBurst(ac, master, {
          startTime: t + 0.022,
          duration: 0.018,
          filterType: 'bandpass',
          freq: 1220 * j,
          q: 2.5,
          gain: 0.10 * v,
        });
        break;
      }

      case 'castle': {
        // King then rook: crisp double-thock
        woodThock(ac, master, t, 0.96, 0.95 * v);
        woodThock(ac, master, t + 0.095, 1.15, 0.78 * v);
        break;
      }

      case 'check': {
        // Tactile landing + bright crisp ping-chime
        woodThock(ac, master, t, 1.04, 0.55 * v);

        const pingAt = t + 0.012;
        tone(ac, master, {
          type: 'sine',
          startFreq: 880, // A5
          startTime: pingAt,
          attack: 0.004,
          duration: 0.28,
          gain: 0.20 * v,
        });
        tone(ac, master, {
          type: 'sine',
          startFreq: 1318.51, // E6
          startTime: pingAt,
          attack: 0.004,
          duration: 0.17,
          gain: 0.09 * v,
        });
        break;
      }

      case 'promote': {
        // Grounded thock + ascending 2-note chime (D5 -> A5)
        woodThock(ac, master, t, 1.08, 0.45 * v);

        tone(ac, master, {
          type: 'sine',
          startFreq: 587.33, // D5
          startTime: t + 0.01,
          attack: 0.005,
          duration: 0.21,
          gain: 0.19 * v,
        });
        tone(ac, master, {
          type: 'triangle',
          startFreq: 1174.66, // D6 subtle shimmer
          startTime: t + 0.01,
          attack: 0.004,
          duration: 0.11,
          gain: 0.05 * v,
        });

        tone(ac, master, {
          type: 'sine',
          startFreq: 880, // A5
          startTime: t + 0.115,
          attack: 0.005,
          duration: 0.30,
          gain: 0.23 * v,
        });
        tone(ac, master, {
          type: 'triangle',
          startFreq: 1760, // A6 subtle shimmer
          startTime: t + 0.115,
          attack: 0.004,
          duration: 0.15,
          gain: 0.055 * v,
        });
        break;
      }

      case 'end': {
        // Subtle warm softly-rolled major chord (C4 - E4 - G4 - C5)
        const filter = ac.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1450, t);
        filter.Q.setValueAtTime(0.7, t);
        filter.connect(master);

        const notes = [
          { freq: 261.63, delay: 0.0, duration: 0.78, gain: 0.14 },
          { freq: 329.63, delay: 0.022, duration: 0.74, gain: 0.12 },
          { freq: 392.0, delay: 0.044, duration: 0.70, gain: 0.11 },
          { freq: 523.25, delay: 0.066, duration: 0.62, gain: 0.07 },
        ];

        for (let i = 0; i < notes.length; i++) {
          const n = notes[i];
          tone(ac, filter, {
            type: i === 0 ? 'triangle' : 'sine',
            startFreq: n.freq,
            startTime: t + n.delay,
            attack: 0.026,
            duration: n.duration,
            gain: n.gain * v,
          });
        }
        break;
      }

      default:
        break;
    }
  }

  function play(kind) {
    try {
      trigger(kind, 1);
    } catch (_) {
      // Fail silently if audio is blocked or unavailable
    }
  }

  function toggle() {
    const next = setMuted(!isMuted());
    if (!next) {
      try {
        trigger('move', 0.52);
      } catch (_) {
        // Fail silently
      }
    }
    return next;
  }

  attachUnlock();

  if (typeof window !== 'undefined') {
    window.TempoSound = {
      play,
      isMuted,
      setMuted,
      toggle,
    };
  }
})();
