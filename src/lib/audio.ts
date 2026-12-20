/**
 * Background audio helpers.
 *
 * The default track is generated with an OfflineAudioContext, so the app needs
 * no bundled audio file. Users can replace it with their own audio upload.
 */

const SAMPLE_RATE = 44100;

const midiToFreq = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

// Cmaj7 → Am7 → Fmaj7 → G, played twice over 30 seconds.
const CHORDS = [
  [48, 55, 59, 64],
  [45, 52, 55, 60],
  [41, 48, 52, 57],
  [43, 50, 55, 59],
];

/** Renders a gentle ambient piano-pad loop of the given length. */
export async function createDefaultTrack(seconds: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(SAMPLE_RATE * seconds), SAMPLE_RATE);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.8, 1.5);
  master.gain.setValueAtTime(0.8, seconds - 2.5);
  master.gain.linearRampToValueAtTime(0, seconds);
  master.connect(ctx.destination);

  // Simple echo for some space
  const delay = ctx.createDelay(2);
  delay.delayTime.value = 0.42;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.35;
  const wet = ctx.createGain();
  wet.gain.value = 0.3;
  delay.connect(feedback).connect(delay);
  delay.connect(wet).connect(master);

  const padFilter = ctx.createBiquadFilter();
  padFilter.type = "lowpass";
  padFilter.frequency.value = 1400;
  padFilter.connect(master);

  const chordLength = seconds / (CHORDS.length * 2);
  const steps = 8;
  const stepLength = chordLength / steps;

  for (let i = 0; i < CHORDS.length * 2; i++) {
    const chord = CHORDS[i % CHORDS.length];
    const start = i * chordLength;

    // Pad: soft sustained chord
    for (const note of chord) {
      for (const detune of [-6, 6]) {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.value = midiToFreq(note);
        osc.detune.value = detune;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0, start);
        env.gain.linearRampToValueAtTime(0.035, start + 0.8);
        env.gain.setValueAtTime(0.035, start + chordLength - 0.4);
        env.gain.linearRampToValueAtTime(0, start + chordLength + 0.6);
        osc.connect(env).connect(padFilter);
        osc.start(start);
        osc.stop(start + chordLength + 0.7);
      }
    }

    // Arpeggio: plucked bell-like notes an octave up
    const arp = [0, 1, 2, 3, 2, 1, 3, 2];
    for (let s = 0; s < steps; s++) {
      const t = start + s * stepLength;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = midiToFreq(chord[arp[s]] + 12);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.12, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
      osc.connect(env);
      env.connect(master);
      env.connect(delay);
      osc.start(t);
      osc.stop(t + 1.25);
    }
  }

  return ctx.startRendering();
}

export async function decodeAudioFile(ctx: BaseAudioContext, file: File) {
  const data = await file.arrayBuffer();
  return ctx.decodeAudioData(data);
}
