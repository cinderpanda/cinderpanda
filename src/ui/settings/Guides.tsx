// Step-by-step setup, and tests that really use the connection.
import { Check, ExternalLink, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ProviderStatus, RelayRequest, SetupTest, Target } from '../../shared/types.ts';
import { api, onEvent } from '../bridge.ts';
import { RelayCard } from '../Cards.tsx';
import type { Page } from './Settings.tsx';

interface Site { id: string; name: string; url: string; account: string; signIn: string; more?: string; trouble?: [string, string][] }
// Only what the official pages say. Prices, limits and buttons change, so the website has the last word.
const SITES: Site[] = [
  {
    id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/', account: 'A free DeepSeek account', signIn: 'Choose Sign up, then use your email or one of the other ways the page offers. DeepSeek may send a code to check your email.',
    more: 'There are copycat sites with similar names. The real chat is at chat.deepseek.com. The DeepSeek Platform (platform.deepseek.com) sells API access, which you don\'t need.',
    trouble: [['The website says it is busy', 'Wait a little and send the message again in the same chat. Ember keeps waiting.'], ['Sign-up wants a phone number you can\'t give', 'Go back and try email or Google, if the page offers them.']],
  },
  { id: 'qwen', name: 'Qwen', url: 'https://chat.qwen.ai/', account: 'A free account is best', signIn: 'Use one of the ways the page offers. The site may let you try it as a guest first, with lower limits.' },
  { id: 'kimi', name: 'Kimi', url: 'https://www.kimi.com/', account: 'A free Kimi account', signIn: 'Log in with your phone number or one of the other accounts the page offers.' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app', account: 'A Google account', signIn: 'Sign in with your Google account. Google sets an age limit that depends on your country, and accounts managed with Family Link can\'t use the website.' },
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/', account: 'A free account is best', signIn: 'Sign up or log in with the ways the page offers. Uploads and other extras have their own limits on the free plan.' },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/', account: 'A free Claude account', signIn: 'Continue with Google or with your email. Claude then checks a phone number that can get text messages. That step can\'t be skipped.' },
];

const LOCAL = [['ollama', 'Ollama'], ['lmstudio', 'LM Studio'], ['llamacpp', 'llama.cpp']] as const;
const EXTRA = [['roblox', 'Roblox Studio'], ['browser', 'Ember\'s browser'], ['pictures', 'Text in pictures']] as const;

interface Props { relays: RelayRequest[]; copied: string[]; onUse(t: Target): void; onPage(p: Page): void; onClose(): void; onError(e: unknown): void }

export function Guides({ relays, copied, onUse, onPage, onClose, onError }: Props) {
  const [id, setId] = useState('start');
  const [data, setData] = useState<{ tests: Record<string, SetupTest>; ocr: string[] }>();
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    api('guides').then(setData).catch(onError);
    api('providers').then(setProviders).catch(onError);
    return onEvent((e) => { if (e.type === 'setup-test') setData((d) => (d ? { ...d, tests: { ...d.tests, [e.id]: e.test } } : d)); });
  }, [onError]);

  const tests = data?.tests ?? {};
  const status = (x: string) => (tests[x] ? (tests[x].ok ? 'ok' : 'bad') : '');
  const test = async (x: string) => {
    setBusy(x);
    try { await api('testSetup', { id: x }); } catch (e) { onError(e); } finally { setBusy(''); api('providers').then(setProviders).catch(onError); }
  };
  const relay = relays.find((r) => r.taskId.startsWith('test:') && r.siteId === id);
  const provider = providers.find((p) => p.id === id);
  const site = SITES.find((s) => s.id === id);
  const worked = SITES.filter((s) => status(s.id) === 'ok');
  const item = ([x, name]: readonly [string, string]) => (
    <button key={x} aria-current={id === x ? 'page' : undefined} onClick={() => setId(x)}>
      <span>{name}</span>
      {status(x) && <i className={`mark ${status(x)}`} title={status(x) === 'ok' ? 'The last test worked' : 'The last test failed'}>{status(x) === 'ok' ? <Check size={12} /> : <X size={12} />}</i>}
    </button>
  );
  const tester = (x: string, what: string, wait?: string) => <Tester test={tests[x]} busy={busy === x} what={what} wait={wait} onRun={() => { void test(x); }} disabled={!!busy} />;

  return (
    <div className="guides">
      <nav aria-label="Guides">
        {item(['start', 'Getting started'])}
        <h4>Websites</h4>{SITES.map((s) => item([s.id, s.name]))}
        <h4>On this PC</h4>{LOCAL.map(item)}
        <h4>Tools</h4>{EXTRA.map(item)}
      </nav>
      <article key={id}>
        {id === 'start' && (
          <>
            <h3>Two ways to use Ember</h3>
            <div className="ways">
              <section><h4>A model on this PC</h4><p>Free, private, works without internet, and Ember does everything by itself. Models that fit a home PC are less clever than the big ones.</p><button onClick={() => setId('ollama')}>Set up Ollama</button></section>
              <section><h4>A website you already use</h4><p>DeepSeek, Qwen, Kimi and others. Much smarter, and free with their normal accounts. You carry each message over with paste and copy.</p><button onClick={() => setId('deepseek')}>Set up DeepSeek</button></section>
            </div>
            <h3>Good to know</h3>
            <ul className="plain">
              <li>You never need an API key, and nothing here costs money.</li>
              <li>Ember never asks for a password. You sign in to websites only on the websites themselves.</li>
              <li>You need no Firefox extension. If you still have the old "DeepSeek PowerShell bridge", Ember doesn't use it.</li>
              <li>Ember doesn't type into AI websites for you, because their terms don't allow that. That's why you paste and copy.</li>
              <li>You can mix: start a task with one model and hand it to another in the middle.</li>
            </ul>
            <h3>What is ready</h3>
            <ul className="ready">
              {providers.filter((p) => p.kind === 'local').map((p) => <li key={p.id}><i className={`mark ${p.ready ? 'ok' : ''}`}>{p.ready && <Check size={12} />}</i><b>{p.label}</b><span>{p.detail}</span></li>)}
              <li><i className={`mark ${worked.length ? 'ok' : ''}`}>{worked.length > 0 && <Check size={12} />}</i><b>Websites</b><span>{worked.map((s) => s.name).join(', ') || 'None tested yet'}</span></li>
            </ul>
          </>
        )}

        {site && (
          <>
            <h3>{site.name}</h3>
            <Needs rows={[['Account', site.account], ['API key', 'Not needed'], ['Browser extension', 'Not needed'], ['Your part', 'Paste and copy for each message']]} />
            <Steps>
              <li><p>Open {site.name} in your own browser and sign in there. {site.signIn}</p><a className="button" href={site.url} target="_blank" rel="noreferrer">Open {new URL(site.url).host}<ExternalLink size={14} /></a>{site.more && <p className="hint">{site.more}</p>}</li>
              <li><p>Run the connection test below. It is the same as a real chat, only shorter.</p></li>
              <li><p>Choose {site.name} under "Websites" in the menu below the message box.</p><button onClick={() => { onUse({ provider: 'relay', model: site.id }); onClose(); }}>Use {site.name} now</button></li>
              <li><p>Write to Ember as usual. A card leads you through it: press <b>Copy and open {site.name}</b>, paste the message there and send it. When the reply is finished, press the website's own copy button under it. Ember notices that and goes on.</p></li>
            </Steps>
            <h4>Connection test</h4>
            {relay
              ? <><RelayCard relay={relay} copied={copied.includes(relay.code)} onError={onError} /><button className="quiet" onClick={() => { api('cancel', { taskId: relay.taskId }).catch(onError); }}>Stop the test</button></>
              : <Tester test={tests[site.id]} busy={false} disabled={false} what={`You carry one short message to ${site.name} and its reply back. Ember checks that both arrived.`} onRun={() => { api('startRelayTest', { site: site.id }).catch(onError); }} />}
            <h4>What works</h4>
            <p>Chat, code, and all of Ember's tools: PowerShell, files, the browser and Roblox Studio. {site.name} decides, Ember does the work on this PC. Each time it needs a tool, you paste and copy once more.</p>
            <h4>Limits</h4>
            <p>{site.name} sets how much you can send, and that changes. Ember can't see how much is left. The model is the one chosen on the website. Pictures have to be pasted there by you. What you paste goes to {site.name} and follows its privacy rules.</p>
            <Trouble rows={[
              ['Ember doesn\'t notice the reply', 'Use the copy button of the whole reply, not of one code block. The last line has to be a code such as [ember:ab2cd:done]. If that line is missing, choose "Paste the reply by hand" on the card.'],
              ['Ember says it is an older reply', 'You copied the answer to an earlier message. Scroll down on the website and copy the newest one.'],
              ['The website says the message is too long', 'Choose "Start over in a new chat" on the card, or begin a new chat in Ember with less in it.'],
              [`${site.name} doesn't use the tools`, 'Some models forget the rules in long chats. "Start over in a new chat" sends them again.'],
              ['You reached the limit', 'Wait, or move the task to another model in the model menu. It goes on from where it is.'],
              ...site.trouble ?? [],
            ]} />
          </>
        )}

        {id === 'ollama' && (
          <>
            <h3>Ollama</h3>
            <Needs rows={[['Account', 'Not needed'], ['API key', 'Not needed'], ['Program', 'Ollama, free'], ['Now', provider?.detail ?? 'Checking']]} />
            <Steps>
              <li><p>Download Ollama from its website and install it. It then runs quietly next to the clock.</p><a className="button" href="https://ollama.com/download" target="_blank" rel="noreferrer">Open ollama.com<ExternalLink size={14} /></a></li>
              <li><p>Choose a model that fits your graphics card. Ember shows which ones do, and downloads them for you.</p><button onClick={() => onPage('models')}>Choose a model</button></li>
              <li><p>Run the connection test below.</p></li>
            </Steps>
            <h4>Connection test</h4>{tester('ollama', 'Asks your model for one word and times the reply.', 'The first reply after a restart can take a minute or two, because the model has to be loaded.')}
            <h4>What works</h4><p>Chat, Ember's tools if the model can use tools, and pictures if the model can see. Models shows both for each one.</p>
            <h4>Limits</h4><p>Speed and quality depend on your graphics card. Ember never uses Ollama's paid cloud models, even if Ollama lists them.</p>
            <Trouble rows={[['"Installed, but not running"', 'Open Ollama from the Start menu.'], ['Replies are very slow', 'The model is too large for your graphics card. Choose one that Ember marks as a good fit.'], ['It takes forever to start', 'Close games and other programs that use the graphics card.']]} />
          </>
        )}

        {id === 'lmstudio' && (
          <>
            <h3>LM Studio</h3>
            <Needs rows={[['Account', 'Not needed'], ['API key', 'Not needed'], ['Program', 'LM Studio'], ['Now', provider?.detail ?? 'Checking']]} />
            <Steps>
              <li><p>Install LM Studio and download a model in it.</p><a className="button" href="https://lmstudio.ai/" target="_blank" rel="noreferrer">Open lmstudio.ai<ExternalLink size={14} /></a></li>
              <li><p>Open the Developer tab and switch on "Start server". Leave the port at 1234, because Ember looks there.</p></li>
              <li><p>Load the model. Ember lists it in the model menu under "On this PC".</p></li>
            </Steps>
            <h4>Connection test</h4>{tester('lmstudio', 'Asks the loaded model for one word and times the reply.')}
            <h4>What works</h4><p>Chat, and tools and pictures if the model can do that. Ember asks LM Studio which of these it can.</p>
            <h4>Limits</h4><p>Ember has been tested with a stand-in for LM Studio, not with the real program. If something is off, the test above shows the exact message.</p>
            <Trouble rows={[['Ember says it is not running', 'The program can be open while its server is off. Check the switch in the Developer tab.'], ['Long chats get cut off', 'Load the model with a larger context length.']]} />
          </>
        )}

        {id === 'llamacpp' && (
          <>
            <h3>llama.cpp</h3>
            <Needs rows={[['Account', 'Not needed'], ['API key', 'Not needed'], ['Program', 'llama-server'], ['Now', provider?.detail ?? 'Checking']]} />
            <p>This one is for people who like the command line. Ollama is easier and uses the same kind of models.</p>
            <Steps>
              <li><p>Get llama.cpp from its releases page, and a model as a .gguf file.</p><a className="button" href="https://github.com/ggml-org/llama.cpp/releases" target="_blank" rel="noreferrer">Open the releases<ExternalLink size={14} /></a></li>
              <li><p>Start the server with its tool support. Leave the port at 8080, because Ember looks there.</p><pre>llama-server -m model.gguf --jinja --port 8080</pre></li>
            </Steps>
            <h4>Connection test</h4>{tester('llamacpp', 'Asks the model for one word and times the reply.')}
            <h4>Limits</h4><p>Ember has been tested with a stand-in for this server, not with the real program.</p>
          </>
        )}

        {id === 'roblox' && (
          <>
            <h3>Roblox Studio</h3>
            <Needs rows={[['Account', 'Your Roblox account, in Studio'], ['API key', 'Not needed'], ['Program', 'Roblox Studio'], ['Plugin', 'Not needed, it is built in']]} />
            <Steps>
              <li><p>Open Roblox Studio and open a place.</p></li>
              <li><p>In Studio, open the Assistant. Choose the "…" menu, then Manage MCP Servers, and switch on "Enable Studio as MCP server".</p><a className="button" href="https://create.roblox.com/docs/studio/mcp" target="_blank" rel="noreferrer">Roblox's own guide<ExternalLink size={14} /></a></li>
              <li><p>Check that Roblox Studio is switched on in Ember.</p><button onClick={() => onPage('connections')}>Open Connections</button></li>
            </Steps>
            <h4>Connection test</h4>{tester('roblox', 'Connects to Studio and asks it one real question. It changes nothing.')}
            <h4>What works</h4><p>Reading scripts and objects, changing scripts, playtests, the Output window, and pictures of the Studio window. Mention Roblox Studio in a chat and Ember loads what it needs.</p>
            <h4>Limits</h4><p>Ember can do what Roblox's server offers, and nothing more. Running code asks you every time.</p>
            <Trouble rows={[['"Studio has joined the MCP server" stays red', 'Wait a few seconds after opening a place, then test again. If it stays, close all Studio windows and open the place again.'], ['The switch is missing in Studio', 'Restart Studio, so it can update itself.']]} />
          </>
        )}

        {id === 'browser' && (
          <>
            <h3>Ember's browser</h3>
            <Needs rows={[['Account', 'Not needed'], ['Extension', 'Not needed'], ['Program', 'Built into Ember'], ['Your Firefox', 'Not touched']]} />
            <Steps>
              <li><p>Ask for something on the web, such as "Open the Roblox docs and find how tweens work". The panel opens beside the chat and you see Ember's cursor move.</p></li>
              <li><p>You can open it yourself with the globe at the top, and click and type in it at any time.</p></li>
              <li><p>If a site needs a login, sign in yourself in the panel. Ember never fills in passwords, codes or card numbers.</p></li>
            </Steps>
            <h4>Connection test</h4>{tester('browser', 'Opens a test page that comes with Ember, clicks its button, checks the result and takes a screenshot.')}
            <h4>Limits</h4><p>It keeps its own logins, apart from Firefox. It does not get past CAPTCHAs, does not download files, and does not control AI chat websites. Some sites turn away automated browsers. Small local models make more mistakes on large pages.</p>
            <Trouble rows={[['A click does nothing', 'The page may still be loading. Ask Ember to read the page again.'], ['A screenshot fails', 'Ember\'s window must not be minimized.'], ['You want to start fresh', 'Permissions has a button that clears all logins and history of this browser.']]} />
          </>
        )}

        {id === 'pictures' && (
          <>
            <h3>Text in pictures</h3>
            <p>Some models can see pictures. For all others, Ember reads the text in a picture with the text recognition built into Windows and hands over only that. The activity always says which of the two happened.</p>
            <Needs rows={[['Account', 'Not needed'], ['Where it runs', 'On this PC'], ['Languages', data ? data.ocr.join(', ') || 'None installed' : 'Checking'], ['Not possible', 'Knowing what a picture looks like']]} />
            <h4>Test</h4>{tester('pictures', 'Takes a picture of a page with known words and checks that Windows finds them.')}
            <h4>Add a language</h4><p>In Windows Settings, open Time and language, then Language and region. Add the language and keep "Optical character recognition" ticked.</p>
            <h4>Really seeing pictures</h4><p>Choose a model that can see under Models, or use a website that takes pictures.</p><button onClick={() => onPage('models')}>Open Models</button>
          </>
        )}
      </article>
    </div>
  );
}

const Needs = ({ rows }: { rows: [string, string][] }) => <dl className="needs">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
const Steps = ({ children }: { children: ReactNode }) => <ol className="guide-steps">{children}</ol>;
const Trouble = ({ rows }: { rows: [string, string][] }) => <><h4>If something goes wrong</h4><div className="trouble">{rows.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></>;

function Tester({ test, busy, disabled, what, wait, onRun }: { test?: SetupTest; busy: boolean; disabled: boolean; what: string; wait?: string; onRun(): void }) {
  return (
    <div className="tester">
      <p>{what}</p>
      <div className="row">
        <button className="primary" disabled={disabled} onClick={onRun}>{busy ? 'Testing' : test ? 'Test again' : 'Test connection'}</button>
        {busy ? <span className="hint">{wait ?? 'This takes a few seconds.'}</span>
          : test && <span className={`verdict ${test.ok ? 'ok' : 'bad'}`} role="status">{test.ok ? 'Works' : 'Doesn\'t work yet'}<small>{new Date(test.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</small></span>}
      </div>
      {test && !busy && <ol className="checks">{test.checks.map((k) => <li key={k.label} className={k.ok ? 'ok' : 'bad'}><i>{k.ok ? <Check size={13} /> : <X size={13} />}</i><span>{k.ok ? k.label : `Not yet: ${k.label}`}{k.help && <small>{k.help}</small>}</span></li>)}</ol>}
    </div>
  );
}
