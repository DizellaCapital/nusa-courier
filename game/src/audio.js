// Procedural audio: a WebAudio engine hum pitched by throttle and airspeed, wind
// noise that rises with speed, a ring chime and a landing thud. No audio assets.

export function createAudio() {
  let ctx = null;
  let master = null;
  let engineGain = null;
  let windGain = null;
  let engineLow = null;
  let oscA = null;
  let oscB = null;
  let noiseSource = null;
  let windFilter = null;
  let muted = false;

  function init() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ctx = new Ctx();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(ctx.destination);

    engineGain = ctx.createGain();
    engineGain.gain.value = 0.0;
    engineLow = ctx.createBiquadFilter();
    engineLow.type = 'lowpass';
    engineLow.frequency.value = 500;
    oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 52;
    oscB = ctx.createOscillator();
    oscB.type = 'square';
    oscB.frequency.value = 104;
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.5;
    oscA.connect(oscGain);
    oscB.connect(oscGain);
    oscGain.connect(engineLow);
    engineLow.connect(engineGain);
    engineGain.connect(master);
    oscA.start();
    oscB.start();

    // wind: a couple of seconds of noise through a bandpass
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    noiseSource = ctx.createBufferSource();
    noiseSource.buffer = buffer;
    noiseSource.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 600;
    windFilter.Q.value = 0.7;
    windGain = ctx.createGain();
    windGain.gain.value = 0.0;
    noiseSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    noiseSource.start();
  }

  function update(dt, state, airSpeed, onGround) {
    if (!ctx) return;
    const throttle = state.throttle;
    const enginePitch = 45 + throttle * 90 + Math.min(60, airSpeed * 1.1);
    oscA.frequency.setTargetAtTime(enginePitch, ctx.currentTime, 0.08);
    oscB.frequency.setTargetAtTime(enginePitch * 2, ctx.currentTime, 0.08);
    engineLow.frequency.setTargetAtTime(300 + throttle * 1600, ctx.currentTime, 0.1);
    engineGain.gain.setTargetAtTime(state.engineOut ? 0 : 0.05 + throttle * 0.09, ctx.currentTime, 0.15);
    const windTarget = onGround ? 0.012 + Math.min(0.08, airSpeed * 0.0016) : Math.min(0.16, 0.03 + airSpeed * 0.0022);
    windGain.gain.setTargetAtTime(windTarget, ctx.currentTime, 0.25);
    windFilter.frequency.setTargetAtTime(400 + Math.min(1400, airSpeed * 14), ctx.currentTime, 0.3);
  }

  function chime() {
    if (!ctx) return;
    const t = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18 / (i + 1), t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t);
      osc.stop(t + 1.5);
    });
  }

  function thud() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.35);
    gain.gain.setValueAtTime(0.5, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + 0.6);
  }

  function setMuted(value) {
    muted = value;
    if (master) master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.1);
  }

  function toggleMute() {
    setMuted(!muted);
    return muted;
  }

  return { init, update, chime, thud, setMuted, toggleMute, get muted() { return muted; } };
}