// Connection tests for the setup guides. Each one really uses the connection: it gets a reply from
// the model, a step done in the browser, an answer from Studio. Looking at settings is not a test.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { applyDepth } from '../shared/thinking.ts';
import type { ImageRef, SetupTest } from '../shared/types.ts';
import type { Host } from './host.ts';
import type { Images } from './images.ts';
import type { RobloxStudio } from './mcp/roblox.ts';
import type { Provider } from './providers/types.ts';

type Check = SetupTest['checks'][number];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const result = (checks: Check[], good: string): SetupTest => {
  const bad = checks.find((c) => !c.ok);
  return { at: Date.now(), ok: !bad, summary: bad ? `${bad.label}: no` : good, checks };
};

export async function testLocal(provider: Provider, preferred?: string): Promise<SetupTest> {
  const checks: Check[] = [];
  const s = await provider.status();
  const cloud = provider.kind === 'cloud';
  const up = cloud || s.ready || /^Running/.test(s.detail);
  if (!cloud) checks.push({ label: `${s.label} answers on this PC`, ok: up, help: up ? undefined : s.help?.text ?? s.detail });
  if (!up) return result(checks, '');
  const model = s.models.find((m) => m.id === preferred) ?? s.models[0];
  checks.push({ label: 'It has a chat model', ok: !!model, help: model ? undefined : cloud ? 'Choose a model for the menu first.' : s.id === 'ollama' ? 'Download one under Settings, Models.' : `Load a model in ${s.label}.` });
  if (!model) return result(checks, '');
  const started = Date.now();
  try {
    const turn = await provider.turn({
      taskId: randomUUID(), conversationId: 'setup-test', model: model.id, round: 1, system: 'You are being tested. Do exactly what the user asks.', skills: [],
      messages: [{ seq: 1, entry: { role: 'user', content: 'Reply with the single word: ready' } }], tools: [], effort: applyDepth('none', model.efforts).effort,
    }, { signal: AbortSignal.timeout(240_000), onText() {}, onThinking() {}, onRelay() {} });
    if (cloud) checks.push({ label: `${s.label} accepts your key`, ok: true });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const said = turn.text.trim();
    checks.push({ label: said ? `${model.label} replied in ${seconds} seconds: "${said.slice(0, 80)}"` : `${model.label} gives a reply`, ok: !!said, help: said ? undefined : 'It ended without writing anything. Try another model.' });
    return result(checks, `${model.label} replied in ${seconds} seconds.`);
  } catch (e) {
    checks.push({ label: `${model.label} gives a reply`, ok: false, help: message(e) });
    return result(checks, '');
  }
}

export async function testRoblox(roblox: RobloxStudio): Promise<SetupTest> {
  const s = await roblox.status(true);
  const checks: Check[] = s.state === 'off' ? [{ label: 'Roblox Studio is switched on in Cinderpanda', ok: false, help: 'Switch it on under Settings, Connections.' }] : [...s.checks];
  const look = roblox.tools(s).find((t) => t.name === 'roblox_get_studio_state');
  if (look) {
    try {
      const out = await (await look.plan({})).run(AbortSignal.timeout(20_000), () => {});
      checks.push({ label: 'Studio answered a real question', ok: !!(typeof out === 'string' ? out : out.text) });
    } catch (e) { checks.push({ label: 'Studio answered a real question', ok: false, help: message(e) }); }
  }
  return result(checks, s.detail);
}

// Opens Cinderpanda's own test page, clicks its button and reads the result back.
export async function testBrowser(host: Host, page: string): Promise<SetupTest> {
  const checks: Check[] = [];
  const run = async (label: string, work: () => Promise<string | void>) => {
    try { const problem = await work(); checks.push({ label, ok: !problem, help: problem || undefined }); } catch (e) { checks.push({ label, ok: false, help: message(e) }); }
    return checks.at(-1)!.ok;
  };
  const url = pathToFileURL(page).href;
  const read = async () => (await host.browser('read', {})) as { lines: string[] };
  let ref = 0;
  const steps = [
    () => run('Opens a page', async () => { await host.browser('open', { url, tab: true }); }),
    () => run('Reads it', async () => { const line = (await read()).lines.find((l) => l.includes('button "Press me"')); ref = Number(/\[(\d+)\]/.exec(line ?? '')?.[1]); return ref ? undefined : 'The test page had no button.'; }),
    () => run('Clicks with the visible cursor', async () => { await host.browser('click', { ref, url }); return (await read()).lines.some((l) => l.includes('It works')) ? undefined : 'The click had no effect.'; }),
    () => run('Takes a screenshot', async () => { const s = (await host.browser('screenshot', {})) as { data: Uint8Array }; return s.data.length > 1000 ? undefined : 'The picture was empty.'; }),
  ];
  for (const step of steps) if (!(await step())) break;
  await host.browser('tabs', { go: 'close' }).catch(() => {});
  return result(checks, 'Opened a page, clicked a button and took a screenshot.');
}

// Takes a picture with known words in it and checks that the text reader finds them.
export async function testPictures(host: Host, images: Images, page: string): Promise<SetupTest> {
  const checks: Check[] = [];
  let image: ImageRef | undefined;
  try {
    await host.browser('open', { url: pathToFileURL(page).href, tab: true });
    image = await images.save('test', ((await host.browser('screenshot', {})) as { data: Uint8Array }).data);
    checks.push({ label: 'Made a test picture', ok: true });
    const text = await images.text(image);
    const found = /panda/i.test(text) && /4\s?718/.test(text);
    checks.push({ label: 'Windows read the text in it', ok: found, help: found ? undefined : `It only found: ${text.slice(0, 200) || 'nothing'}. In Windows Settings, Time and language, Language and region, add a language with "Optical character recognition".` });
  } catch (e) { checks.push({ label: image ? 'Windows read the text in it' : 'Made a test picture', ok: false, help: message(e) }); } finally {
    if (image) await images.remove([image]).catch(() => {});
    await host.browser('tabs', { go: 'close' }).catch(() => {});
  }
  return result(checks, 'Read the text in a test picture.');
}
