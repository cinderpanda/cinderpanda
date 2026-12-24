// Hears where a sentence begins and ends, by loudness alone. It gets small pieces of sound, 16,000 samples a
// second, and keeps nothing but the sentence it is in.
import { LONGEST, RATE } from '../shared/voice.ts';

const BEFORE = 0.35; // seconds kept from before the first loud piece, so no word loses its start
const PAUSE = 0.9; // seconds of quiet that end a sentence
const START = 0.12; // seconds of sound that begin one. A click of the mouse is shorter
const LEAST = 0.25; // seconds of sound in all. Less is no word
const ENOUGH = 2; // seconds after which the language can be told

export class Ear {
  level = 0; // 0 to 1, for the bar
  talking = false;
  private noise = 0.004; // how loud the room is
  private parts: Float32Array[] = [];
  private seconds = 0;
  private loud = 0;
  private quiet = 0;
  private told = false;
  private onSentence: (audio: Uint8Array) => void;
  private onEnough: (audio: Uint8Array) => void;
  constructor(onSentence: (audio: Uint8Array) => void, onEnough: (audio: Uint8Array) => void) { this.onSentence = onSentence; this.onEnough = onEnough; }

  push(piece: Float32Array) {
    const time = piece.length / RATE;
    let sum = 0;
    for (const x of piece) sum += x * x;
    const rms = Math.sqrt(sum / piece.length);
    this.level = this.level * 0.7 + Math.min(1, rms * 8) * 0.3;
    const heard = rms > Math.max(0.01, this.noise * (this.talking ? 2.2 : 3));
    if (!heard) this.noise += (rms - this.noise) * 0.05; // the room, only while nobody speaks
    this.parts.push(piece.slice());
    this.seconds += time;
    if (!this.talking) {
      this.loud = heard ? this.loud + time : 0;
      while (this.seconds - this.parts[0]!.length / RATE > BEFORE + this.loud) this.seconds -= this.parts.shift()!.length / RATE;
      if (this.loud >= START) { this.talking = true; this.quiet = 0; this.told = false; }
      return;
    }
    if (heard) { this.loud += time; this.quiet = 0; } else this.quiet += time;
    if (!this.told && this.loud >= ENOUGH * 0.6 && this.seconds >= ENOUGH) { this.told = true; this.onEnough(this.sound()); }
    if (this.quiet >= PAUSE || this.seconds >= LONGEST) {
      const sound = this.loud >= LEAST ? this.sound() : undefined;
      this.reset();
      if (sound) this.onSentence(sound);
    }
  }

  reset() { this.parts = []; this.seconds = this.loud = this.quiet = this.level = 0; this.talking = false; }

  // As 16 bits, the way the speech program reads it. A quiet microphone is made louder.
  private sound(): Uint8Array {
    let peak = 0;
    for (const p of this.parts) for (const x of p) peak = Math.max(peak, Math.abs(x));
    const gain = Math.min(8, 0.85 / Math.max(peak, 0.001));
    const out = new Int16Array(this.parts.reduce((n, p) => n + p.length, 0));
    let i = 0;
    for (const p of this.parts) for (const x of p) out[i++] = Math.max(-1, Math.min(1, x * gain)) * 32767;
    return new Uint8Array(out.buffer);
  }
}
