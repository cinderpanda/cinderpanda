// Where API keys live. Windows encrypts them for this user account (DPAPI, through Electron's
// safeStorage), and only the main process can open them. The window can save or delete a key but has
// no way to read one. The core gets a single key at the moment it makes a request.
import { safeStorage } from 'electron';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';

const MAX_KEY = 4000;

export class Vault {
  private file: string;
  private busy: Promise<unknown> = Promise.resolve();
  constructor(file: string) { this.file = file; }

  private async all(): Promise<Record<string, string>> {
    let text: string;
    try { text = await readFile(this.file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw new Error('Cinderpanda could not open its key storage.'); }
    try { return Object.assign(Object.create(null), JSON.parse(text)); } catch { throw new Error('Cinderpanda\'s key storage is damaged. Delete the key in Settings, API keys, and enter it again.'); }
  }
  // One change at a time, written to the side first, so a crash can't leave half a file.
  private change(fn: (keys: Record<string, string>) => void): Promise<void> {
    const next = this.busy.then(async () => {
      const keys = await this.all().catch(async (e: Error) => {
        if (!e.message.includes('damaged')) throw e;
        await copyFile(this.file, `${this.file}.damaged`); // nothing is thrown away without a copy
        return {} as Record<string, string>;
      });
      fn(keys);
      await writeFile(`${this.file}.new`, JSON.stringify(keys), { encoding: 'utf8', mode: 0o600 });
      await rename(`${this.file}.new`, this.file);
    });
    this.busy = next.catch(() => {});
    return next;
  }

  async save(id: string, key: string): Promise<void> {
    if (!/^[\w-]{1,80}$/.test(id)) throw new Error('Not allowed');
    if (typeof key !== 'string' || !key || key.length > MAX_KEY || /[^\x21-\x7e]/.test(key)) throw new Error('That is not a key. A key has no spaces or special characters.');
    // Without the system's encryption a key would lie in a readable file, so it is not saved at all.
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows could not encrypt the key, so Cinderpanda did not save it.');
    const sealed = (await safeStorage.encryptStringAsync(key)).toString('base64');
    await this.change((keys) => { keys[id] = sealed; });
  }
  async open(id: string): Promise<string> {
    const sealed = (await this.all())[id];
    if (!sealed) throw new Error('There is no key for this connection. Add it in Settings, API keys.');
    try { return (await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64'))).result; } catch { throw new Error('Windows could not open this key. That happens when Cinderpanda\'s data was copied from another PC or account. Enter the key again in Settings, API keys.'); }
  }
  remove(id: string): Promise<void> { return this.change((keys) => { delete keys[id]; }); }
}
