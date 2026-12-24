// Voice input: turns what the user says into text on this PC, with whisper.cpp. Nothing of it comes with the
// app. The user chooses a model in the marketplace, and the program and the model are downloaded then, each
// compared with the fingerprint written here. What was said goes to the program through memory, never through
// a file, and never leaves the PC. No model and no extension can reach any of this: only the window calls it.
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LONGEST, RATE, VOICE_LANGUAGES, VOICE_MODELS, type VoiceInfo, type VoiceModel } from '../shared/voice.ts';
import { unzip } from './docs/zip.ts';

interface Part { url: string; size: number; sha: string }
export interface VoiceParts { program: Part & { files: Record<string, string> }; exe: string; models: Record<VoiceModel, Part> } // files: fingerprints of the files that are kept

const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1';
// whisper.cpp b5907 (MIT) and OpenAI's Whisper models (MIT). To change one, download it, try it, and write its new fingerprint here.
export const PARTS: VoiceParts = {
  exe: 'whisper-cli.exe',
  program: {
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip', size: 9_168_428, sha: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
    files: {
      'whisper-cli.exe': '5d6dfed3346283b7deda6059540903c9fcffb438bdb9691dbbef8703215e74ab',
      'whisper.dll': '9b97c86cc0980bf630c673916b2ab7a3f8f591bc8ed59361210d21d111b61e79',
      'ggml.dll': '854b3c776bf7b5dfe12dc64206a81fece241582d49adff87346b934e1f006361',
      'ggml-base.dll': '8d39c07aa87336605b9f635a620dca54717a05ee469a0a8360a98548c13f79f0',
      'ggml-cpu-alderlake.dll': 'ad8f82b0844638d32ae3430164253c2959c6ced3df91dfe537bf4a4659a78192',
      'ggml-cpu-cannonlake.dll': 'ee77279108cabd969f343d59e1b276cd4865e253fd9a95ff2964a3ffc8deb1e1',
      'ggml-cpu-cascadelake.dll': '5fc36128c3fd4bdd9695a15a6fb107f0ddae8dfdfff5ebeb2c164cb86fab6c44',
      'ggml-cpu-haswell.dll': '4f73242546d21ac9d969d7f0b65b59425b6735f200a282217e4bcdb1241b7412',
      'ggml-cpu-icelake.dll': '0c81fb0c1eb667d16704db6769746452204765948e0acccf5a4ac0c24d48de87',
      'ggml-cpu-sandybridge.dll': '7359322839c10611644a5f4905ae2bf94727f0d75199f7952c0156bbc07428a4',
      'ggml-cpu-skylakex.dll': '1677c24c9dfc47e78af1a23151c39d7275198bc6195c6d3c6b303ab845527d48',
      'ggml-cpu-sse42.dll': '12750ca1f363f89aac65897eec07e263f529fd4935d0ee12922663c7904b95e2',
      'ggml-cpu-x64.dll': 'c693e520294a5c4c664676d32a5adbd4dd4afc737abd7f722299833d46807ad1',
    },
  },
  models: {
    base: { url: `${HF}/ggml-base-q5_1.bin`, size: 59_707_625, sha: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898' },
    small: { url: `${HF}/ggml-small-q5_1.bin`, size: 190_085_487, sha: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb' },
    large: { url: `${HF}/ggml-large-v3-turbo-q5_0.bin`, size: 574_041_195, sha: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
  },
};
const OFFLINE = 'The download stopped. Check your internet connection and try again.';
const IDLE = 30_000; // ms without a single byte before a download counts as stuck
const PATIENCE = 60_000; // ms for one sentence

export class Voice {
  private dir: string;
  private parts: VoiceParts;
  private loading?: AbortController;
  private checked = new Set<string>(); // files whose fingerprint was right since the app started
  private running = new Set<ChildProcess>();
  constructor(dataDir: string, parts: VoiceParts = PARTS) { this.dir = join(dataDir, 'voice'); this.parts = parts; }

  private get program() { return join(this.dir, 'program'); }
  private model(id: VoiceModel) { return join(this.dir, `${id}.bin`); }
  private has(id: VoiceModel) { try { return statSync(this.model(id)).size === this.parts.models[id].size; } catch { return false; } }

  info(): VoiceInfo {
    const program = Object.keys(this.parts.program.files).every((f) => existsSync(join(this.program, f)));
    const installed = VOICE_MODELS.map((m) => m.id).filter((id) => this.has(id));
    let disk = 0;
    if (existsSync(this.dir)) for (const f of readdirSync(this.dir, { recursive: true, withFileTypes: true })) if (f.isFile()) disk += statSync(join(f.parentPath, f.name)).size;
    return { program, installed, disk };
  }

  // Loads what is missing for this model. got: how many bytes of it are here.
  async install(id: VoiceModel, got: (bytes: number) => void): Promise<void> {
    if (!Object.hasOwn(this.parts.models, id)) throw new Error('Cinderpanda does not have this speech model.');
    if (this.loading) throw new Error('Another part of voice input is being downloaded. Wait until it is done.');
    const stop = this.loading = new AbortController();
    try {
      mkdirSync(this.dir, { recursive: true });
      const { program, models } = this.parts;
      const need = this.info().program ? 0 : program.size;
      const free = statfsSync(this.dir);
      if (free.bavail * free.bsize < need * 4 + models[id].size + 200e6) throw new Error('There is not enough space on this PC for it.');
      if (need) {
        const zip = join(this.dir, 'program.part');
        await this.fetch(program, zip, got, stop.signal);
        const files = unzip(readFileSync(zip));
        rmSync(this.program, { recursive: true, force: true });
        mkdirSync(this.program, { recursive: true });
        for (const [name, sha] of Object.entries(program.files)) { // only these, by their plain name, so nothing in the archive can choose a place
          const data = Object.entries(files).find(([f]) => f.split('/').at(-1) === name)?.[1];
          if (!data || createHash('sha256').update(data).digest('hex') !== sha) throw new Error('The download is not the file that was checked for Cinderpanda. Nothing was installed.');
          writeFileSync(join(this.program, name), data);
        }
        rmSync(zip, { force: true });
      }
      if (!this.has(id)) {
        const part = join(this.dir, `${id}.part`);
        await this.fetch(models[id], part, (n) => got(need + n), stop.signal);
        renameSync(part, this.model(id));
      }
      this.checked.clear();
    } finally {
      this.loading = undefined;
      for (const f of existsSync(this.dir) ? readdirSync(this.dir) : []) if (f.endsWith('.part')) rmSync(join(this.dir, f), { force: true });
    }
  }
  cancel() { this.loading?.abort(new Error('The download was cancelled.')); }

  private async fetch(part: Part, file: string, got: (bytes: number) => void, signal: AbortSignal) {
    const stuck = new AbortController();
    let timer = setTimeout(() => stuck.abort(), IDLE);
    const hash = createHash('sha256');
    let size = 0;
    try {
      const res = await fetch(part.url, { signal: AbortSignal.any([signal, stuck.signal]), headers: { 'user-agent': 'Cinderpanda' } });
      if (!res.ok || !res.body) { await res.body?.cancel().catch(() => {}); throw new Error(OFFLINE); }
      const count = new Transform({ transform(d: Buffer, _e, done) {
        clearTimeout(timer); timer = setTimeout(() => stuck.abort(), IDLE);
        size += d.length;
        if (size > part.size) return done(new Error('too large'));
        hash.update(d); got(size); done(null, d);
      } });
      await pipeline(Readable.fromWeb(res.body as any), count, createWriteStream(file), { signal });
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      if ((e as Error).message !== 'too large') throw new Error(OFFLINE);
    } finally { clearTimeout(timer); }
    if (size !== part.size || hash.digest('hex') !== part.sha) throw new Error('The download is not the file that was checked for Cinderpanda. Nothing was installed.');
  }

  // One model, or everything.
  remove(id?: VoiceModel) {
    if (this.loading) throw new Error('Another part of voice input is being downloaded. Wait until it is done.');
    this.stop();
    if (id && Object.hasOwn(this.parts.models, id)) rmSync(this.model(id), { force: true });
    if (!id || !this.info().installed.length) rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    this.checked.clear();
  }

  // Which language it is. The smallest model here does that, because it takes as long for a word as for a minute.
  async detect(audio: Uint8Array): Promise<{ language: string; sure: number } | undefined> {
    const id = this.info().installed[0];
    if (!id) return undefined;
    const { log } = await this.run(id, audio, ['-l', 'auto', '-dl']);
    const [, language, sure] = /auto-detected language: ([a-z]{2,3}) \(p = ([\d.]+)\)/.exec(log) ?? [];
    return language ? { language, sure: Number(sure) } : undefined;
  }

  async write(id: VoiceModel, audio: Uint8Array, language: string): Promise<string> {
    if (!(VOICE_LANGUAGES as readonly string[]).includes(language)) language = 'en';
    const seconds = audio.length / 2 / RATE;
    // Only as much time as was spoken, plus some room. The model would otherwise work through 30 seconds each time.
    const frames = Math.min(1500, Math.max(384, Math.ceil((seconds * 50 + 100) / 64) * 64));
    const { text } = await this.run(id, audio, ['-l', language, '-ac', String(frames), '-bs', '1', '-bo', '1', '-nf', '-sns', '-nt', '-np', '-otxt', '-of', '-']);
    return tidy(text);
  }

  private async run(id: VoiceModel, audio: Uint8Array, args: string[]): Promise<{ text: string; log: string }> {
    if (!(audio instanceof Uint8Array) || audio.length % 2 || audio.length < RATE / 5 || audio.length > (LONGEST + 2) * RATE * 2) throw new Error('This recording can\'t be used.');
    if (!this.has(id)) throw new Error('This speech model is not on this PC. Install it in the marketplace.');
    for (const [name, sha] of Object.entries(this.parts.program.files)) await this.check(join(this.program, name), sha);
    await this.check(this.model(id), this.parts.models[id].sha);
    const child = spawn(join(this.program, this.parts.exe), ['-m', this.model(id), '-t', String(Math.min(8, Math.max(2, Math.floor(availableParallelism() / 2)))), ...args, '-f', '-'],
      { cwd: this.program, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { SystemRoot: process.env.SystemRoot, PATH: '' } });
    this.running.add(child);
    const timer = setTimeout(() => child.kill(), PATIENCE);
    let text = ''; let log = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { text += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { if (log.length < 100_000) log += d; });
    child.stdin.on('error', () => {}); // it ended early, which the exit code tells
    child.stdin.end(Buffer.concat([header(audio.length), audio]));
    try {
      const code = await new Promise<number | null>((ok, no) => { child.once('error', no); child.once('close', ok); });
      if (code !== 0) throw new Error('The speech program stopped. Try again, or install voice input again.');
      return { text, log };
    } finally { clearTimeout(timer); this.running.delete(child); }
  }

  private async check(file: string, sha: string) {
    if (this.checked.has(file)) return;
    const hash = createHash('sha256');
    try { for await (const d of createReadStream(file)) hash.update(d as Buffer); } catch { throw new Error('A part of voice input is missing. Remove it in the marketplace and install it again.'); }
    if (hash.digest('hex') !== sha) throw new Error('A part of voice input was changed on this PC, so it does not run. Remove it in the marketplace and install it again.');
    this.checked.add(file);
  }

  stop() { for (const c of this.running) c.kill(); }
  close() { this.cancel(); this.stop(); }
}

// The start of a WAV file: 16 bits, one channel.
function header(bytes: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return h;
}

// Sounds are written as [music] or (laughs), and a model that loses the thread says the same sentence again and again.
export function tidy(text: string): string {
  const words = text.replace(/\s+/g, ' ').replace(/[[(*♪][^\])*♪]{0,60}[\])*♪]/g, ' ').replace(/ {2,}/g, ' ').trim();
  const sentences = words.match(/[^.!?。！？]+[.!?。！？]*\s*/g) ?? [];
  const kept = sentences.filter((s, i) => i < 2 || !(s.trim() === sentences[i - 1]!.trim() || s.trim() === sentences[i - 2]!.trim()));
  const out = kept.join('').trim();
  return /[\p{L}\p{N}]/u.test(out) ? out : '';
}
