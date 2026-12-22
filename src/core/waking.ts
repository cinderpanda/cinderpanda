// What to say while nothing has come from a model yet. Only what is known: a model on this PC is
// "starting" only when its program says that it is not in memory, and a model on the internet is
// never said to be loaded.
import type { Provider } from './providers/types.ts';

// ready: in memory. away: not in memory, so it has to be loaded first. off: its program does not
// answer. Undefined: the program doesn't say.
export type Presence = 'ready' | 'away' | 'off' | undefined;

const SLOW_MS = 8000; // before this, silence is normal and needs no explanation

export class Waking {
  private used = new Set<string>(); // models that have answered since Cinderpanda started
  private lost = new Set<string>(); // models whose last request broke off

  answered(target: string) { this.used.add(target); this.lost.delete(target); }
  failed(target: string) { this.lost.add(target); }

  // Undefined means: nothing special, the usual title is right.
  title(p: { kind: Provider['kind']; target: string; name: string; presence: Presence; waited: number }): string | undefined {
    const { kind, target, name, presence, waited } = p;
    if (kind === 'relay') return undefined;
    if (kind === 'local') {
      if (presence === 'away') return this.lost.has(target) ? 'Starting the model again after it stopped' : this.used.has(target) ? 'Waking up the model' : 'Starting the local model';
      return presence !== 'off' && waited >= SLOW_MS ? 'The model is reading the request' : undefined;
    }
    if (this.lost.has(target)) return `Reconnecting to ${name}`;
    if (waited < SLOW_MS) return undefined;
    return this.used.has(target) ? `Waiting for ${name}` : `Connecting to ${name}`;
  }

  // Keeps the title right until the model says something. Returns how to stop.
  watch(p: { provider: Provider; model: string; target: string; name: string; tell(title: string | undefined): void }, every = 1000): () => void {
    const { provider, model, target, name, tell } = p;
    const since = Date.now();
    let over = false;
    let said: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const presence = provider.kind === 'local' ? await provider.presence?.(model).catch(() => undefined) : undefined;
      if (over) return;
      const title = this.title({ kind: provider.kind, target, name, presence, waited: Date.now() - since });
      if (title !== said) tell(said = title);
      timer = setTimeout(look, every);
    };
    if (provider.kind !== 'relay') void look();
    return () => { over = true; clearTimeout(timer); };
  }
}
