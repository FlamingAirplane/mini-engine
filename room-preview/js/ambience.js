// Quiet room sounds made in the browser (no audio files). Starts on the first tap or key press,
// follows the "Sound On / Muted" button and stops while the tab is hidden.
export function startAmbience() {
  let ctx, master, wind, hum, noise;
  const next = { bird: 0, tick: 0, drip: 0, blip: 0, chime: 0, cricket: 0 };

  function tone(type, from, to, at, length, volume) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(master);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  function loop(source, filterType, frequency) {
    const filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    filter.type = filterType;
    filter.frequency.value = frequency;
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(master);
    source.start();
    return gain.gain;
  }

  function begin() {
    if (ctx) { if (ctx.state === 'suspended' && !document.hidden) ctx.resume(); return; }
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    ctx = new Context();
    master = ctx.createGain();
    master.connect(ctx.destination);
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    wind = loop(noise, 'lowpass', 380);
    const fan = ctx.createOscillator();
    fan.type = 'sawtooth';
    fan.frequency.value = 92;
    hum = loop(fan, 'lowpass', 190);
    setInterval(update, 250);
  }

  function update() {
    const cam = window.roomPreview?.getCamera();
    if (!cam || ctx.state !== 'running') return;
    const state = window.__living ?? { on: {} };
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(window.roomPreview.isMuted() ? 0 : 1, now, 0.1);
    const outside = cam.z < -2.5 || cam.z > 4.5;
    const near = (x, z, range) => Math.max(0, 1 - Math.hypot(cam.x - x, cam.z - z) / range);
    wind.setTargetAtTime(outside ? 0.05 : 0.006, now, 0.6);
    hum.setTargetAtTime(state.pc ? near(4.84, -2.05, 3) * 0.035 : 0, now, 0.4);
    const due = (key, gap) => {
      if (now < next[key]) return false;
      next[key] = now + gap * (0.7 + Math.random() * 0.6);
      return true;
    };
    if (outside && !state.night && due('bird', 3.2)) {
      const base = 2200 + Math.random() * 1600;
      for (let i = 0; i < 2 + (Math.random() > 0.5); i++) tone('sine', base, base * 1.35, now + i * 0.13, 0.09, 0.035);
    }
    if (outside && state.night && due('cricket', 0.9)) for (let i = 0; i < 3; i++) tone('sine', 4300, 4250, now + i * 0.07, 0.035, 0.012);
    const clock = near(1.75, 2.6, 2.6);
    if (clock > 0 && now >= next.tick) { next.tick = now + 1; tone('square', 1500, 900, now, 0.018, 0.02 * clock); }
    const tap = near(5.4, 3.4, 2.6);
    if (tap > 0 && due('drip', state.on.sink || state.on.tub ? 0.08 : 1.4)) tone('sine', 1100 + Math.random() * 500, 480, now, 0.07, 0.07 * tap);
    const arcade = near(-4.9, -1.6, 3.2);
    if (arcade > 0 && due('blip', 1.1)) {
      const note = [330, 392, 494, 587, 659][Math.floor(Math.random() * 5)];
      tone('square', note, note * 1.01, now, 0.09, 0.018 * arcade);
    }
    const bells = near(2.35, 6.2, 4);
    if (bells > 0 && (state.ring > 0.3 ? due('chime', 0.5) : due('chime', 4))) {
      const note = [1318, 1568, 1760, 2093][Math.floor(Math.random() * 4)];
      tone('sine', note, note * 0.995, now, 1.1, 0.03 * bells);
    }
  }

  for (const event of ['pointerdown', 'keydown']) window.addEventListener(event, begin);
  document.addEventListener('visibilitychange', () => { if (ctx) document.hidden ? ctx.suspend() : ctx.resume(); });
}
