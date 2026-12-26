// Step-by-step setup, and tests that really use the connection.
import { language, m, t, tc } from '../i18n/index.ts';
import { Check, ExternalLink, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProviderStatus, RelayRequest, SetupTest, Target } from '../../shared/types.ts';
import { api, onEvent } from '../bridge.ts';
import { RelayCard } from '../Cards.tsx';
import { Needs, Steps, Trouble } from './GuideParts.tsx';
import type { Page } from './Settings.tsx';
import { CreateSkill, ProSkill, SubmitSkill } from './SkillGuides.tsx';

interface Site { id: string; name: string; url: string; account: string; signIn: string; more?: string; trouble?: [string, string][] }
// Only what the official pages say. Prices, limits and buttons change, so the website has the last word.
const SITES: Site[] = [
  {
    id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/', account: m('A free DeepSeek account'), signIn: m('Choose Sign up, then use your email or one of the other ways the page offers. DeepSeek may send a code to check your email.'),
    more: m('There are copycat sites with similar names. The real chat is at chat.deepseek.com. The DeepSeek Platform (platform.deepseek.com) sells API access, which you don\'t need.'),
    trouble: [[m('The website says it is busy'), m('Wait a little and send the message again in the same chat. Cinderpanda keeps waiting.')], [m('Sign-up wants a phone number you can\'t give'), m('Go back and try email or Google, if the page offers them.')]],
  },
  { id: 'qwen', name: 'Qwen', url: 'https://chat.qwen.ai/', account: m('A free account is best'), signIn: m('Use one of the ways the page offers. The site may let you try it as a guest first, with lower limits.') },
  { id: 'kimi', name: 'Kimi', url: 'https://www.kimi.com/', account: m('A free Kimi account'), signIn: m('Log in with your phone number or one of the other accounts the page offers.') },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app', account: m('A Google account'), signIn: m('Sign in with your Google account. Google sets an age limit that depends on your country, and accounts managed with Family Link can\'t use the website.') },
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/', account: m('A free account is best'), signIn: m('Sign up or log in with the ways the page offers. Uploads and other extras have their own limits on the free plan.') },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/', account: m('A free Claude account'), signIn: m('Continue with Google or with your email. Claude then checks a phone number that can get text messages. That step can\'t be skipped.') },
];

const LOCAL = [['ollama', 'Ollama'], ['lmstudio', 'LM Studio'], ['llamacpp', 'llama.cpp']] as const;
const EXTRA = [['roblox', 'Roblox Studio'], ['browser', m('Cinderpanda\'s browser')], ['pictures', m('Text in pictures')]] as const;
const SKILLS = [['skill', m('Create a skill')], ['pro', m('Make a professional skill')], ['submit', m('Submit a skill')]] as const;

interface Props { relays: RelayRequest[]; copied: string[]; first?: string; onUse(t: Target): void; onPage(p: Page): void; onClose(): void; onError(e: unknown): void }

export function Guides({ relays, copied, first, onUse, onPage, onClose, onError }: Props) {
  const [id, setId] = useState(first ?? 'start');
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
      <span>{t(name)}</span>
      {status(x) && <i className={`mark ${status(x)}`} title={status(x) === 'ok' ? t('The last test worked') : t('The last test failed')}>{status(x) === 'ok' ? <Check size={12} /> : <X size={12} />}</i>}
    </button>
  );
  const tester = (x: string, what: string, wait?: string) => <Tester test={tests[x]} busy={busy === x} what={what} wait={wait} onRun={() => { void test(x); }} disabled={!!busy} />;

  return (
    <div className="guides">
      <nav aria-label={t('Guides')}>
        {item(['start', m('Getting started')])}
        <h4>{t('Websites')}</h4>{SITES.map((s) => item([s.id, s.name]))}
        <h4>{t('On this PC')}</h4>{LOCAL.map(item)}
        <h4>{t('Tools')}</h4>{EXTRA.map(item)}
        <h4>{t('Your own skills')}</h4>{SKILLS.map(item)}
      </nav>
      <article key={id}>
        {id === 'skill' && <CreateSkill onConnections={() => onPage('connections')} onNext={() => setId('pro')} />}
        {id === 'pro' && <ProSkill onNext={() => setId('submit')} />}
        {id === 'submit' && <SubmitSkill />}
        {id === 'start' && (
          <>
            <h3>{t('Three ways to use Cinderpanda')}</h3>
            <div className="ways">
              <section><h4>{t('A model on this PC')}</h4><p>{t('Free, private, works without internet, and Cinderpanda does everything by itself. Models that fit a home PC are less clever than the big ones.')}</p><button onClick={() => setId('ollama')}>{t('Set up Ollama')}</button></section>
              <section><h4>{t('A website you already use')}</h4><p>{t('DeepSeek, Qwen, Kimi and others. Much smarter, and free with their normal accounts. You carry each message over with paste and copy.')}</p><button onClick={() => setId('deepseek')}>{t('Set up DeepSeek')}</button></section>
              <section><h4>{t('Your own API key')}</h4><p>{t('The large models of OpenAI, Anthropic, Google and others, without paste and copy. Most of them charge your account there for what you use.')}</p><button onClick={() => onPage('keys')}>{t('Add an API key')}</button></section>
            </div>
            <h3>{t('Good to know')}</h3>
            <ul className="plain">
              <li>{t('An API key is optional. Without one, nothing here costs money.')}</li>
              <li>{t('Cinderpanda never asks for a password. You sign in to websites only on the websites themselves.')}</li>
              <li>{t('You need no Firefox extension. If you still have the old "DeepSeek PowerShell bridge", Cinderpanda doesn\'t use it.')}</li>
              <li>{t('Cinderpanda doesn\'t type into the websites of this guide for you, because their terms don\'t allow that. That\'s why you paste and copy.')}</li>
              <li>{t('You can mix: start a task with one model and hand it to another in the middle.')}</li>
            </ul>
            <h3>{t('What is ready')}</h3>
            <ul className="ready">
              {providers.filter((p) => p.kind === 'local').map((p) => <li key={p.id}><i className={`mark ${p.ready ? 'ok' : ''}`}>{p.ready && <Check size={12} />}</i><b>{p.label}</b><span>{tc(p.detail)}</span></li>)}
              <li><i className={`mark ${worked.length ? 'ok' : ''}`}>{worked.length > 0 && <Check size={12} />}</i><b>{t('Websites')}</b><span>{worked.map((s) => s.name).join(', ') || t('None tested yet')}</span></li>
            </ul>
          </>
        )}

        {site && (
          <>
            <h3>{site.name}</h3>
            <Needs rows={[[t('Account'), t(site.account)], [t('API key'), t('Not needed')], [t('Browser extension'), t('Not needed')], [t('Your part'), t('Paste and copy for each message')]]} />
            <Steps>
              <li><p>{t('Open {0} in your own browser and sign in there. {1}', site.name, t(site.signIn))}</p><a className="button" href={site.url} target="_blank" rel="noreferrer">{t('Open {0}', new URL(site.url).host)}<ExternalLink size={14} /></a>{site.more && <p className="hint">{t(site.more)}</p>}</li>
              <li><p>{t('Run the connection test below. It is the same as a real chat, only shorter.')}</p></li>
              <li><p>{t('Choose {0} under "Websites" in the menu below the message box.', site.name)}</p><button onClick={() => { onUse({ provider: 'relay', model: site.id }); onClose(); }}>{t('Use {0} now', site.name)}</button></li>
              <li><p>{t('Write to Cinderpanda as usual. A card leads you through it: press "Copy and open {0}", paste the message there and send it. When the reply is finished, press the website\'s own copy button under it. Cinderpanda notices that and goes on.', site.name)}</p></li>
            </Steps>
            <h4>{t('Connection test')}</h4>
            {relay
              ? <><RelayCard relay={relay} copied={copied.includes(relay.code)} onError={onError} /><button className="quiet" onClick={() => { api('cancel', { taskId: relay.taskId }).catch(onError); }}>{t('Stop the test')}</button></>
              : <Tester test={tests[site.id]} busy={false} disabled={false} what={t('You carry one short message to {0} and its reply back. Cinderpanda checks that both arrived.', site.name)} onRun={() => { api('startRelayTest', { site: site.id }).catch(onError); }} />}
            <h4>{t('What works')}</h4>
            <p>{t('Chat, code, and all of Cinderpanda\'s tools: PowerShell, files, the browser and Roblox Studio. {0} decides, Cinderpanda does the work on this PC. Each time it needs a tool, you paste and copy once more.', site.name)}</p>
            <h4>{t('Limits')}</h4>
            <p>{t('{0} sets how much you can send, and that changes. Cinderpanda can\'t see how much is left. The model is the one chosen on the website. Pictures have to be pasted there by you. What you paste goes to {1} and follows its privacy rules.', site.name, site.name)}</p>
            <Trouble rows={[
              [t('Cinderpanda doesn\'t notice the reply'), t('Use the copy button of the whole reply, not of one code block. The last line has to be a code such as [cinderpanda:ab2cd:done]. If that line is missing, choose "Paste the reply by hand" on the card.')],
              [t('Cinderpanda says it is an older reply'), t('You copied the answer to an earlier message. Scroll down on the website and copy the newest one.')],
              [t('The website says the message is too long'), t('Choose "Start over in a new chat" on the card, or begin a new chat in Cinderpanda with less in it.')],
              [t('{0} doesn\'t use the tools', site.name), t('Some models forget the rules in long chats. "Start over in a new chat" sends them again.')],
              [t('You reached the limit'), t('Wait, or move the task to another model in the model menu. It goes on from where it is.')],
              ...(site.trouble ?? []).map(([q, a]): [string, string] => [t(q), t(a)]),
            ]} />
          </>
        )}

        {id === 'ollama' && (
          <>
            <h3>{t('Ollama')}</h3>
            <Needs rows={[[t('Account'), t('Not needed')], [t('API key'), t('Not needed')], [t('Program'), t('Ollama, free')], [t('Now'), provider ? tc(provider.detail) : t('Checking')]]} />
            <Steps>
              <li><p>{t('Download Ollama from its website and install it. It then runs quietly next to the clock.')}</p><a className="button" href="https://ollama.com/download" target="_blank" rel="noreferrer">{t('Open {0}', 'ollama.com')}<ExternalLink size={14} /></a></li>
              <li><p>{t('Choose a model that fits your graphics card. Cinderpanda shows which ones do, and downloads them for you.')}</p><button onClick={() => onPage('models')}>{t('Choose a model')}</button></li>
              <li><p>{t('Run the connection test below.')}</p></li>
            </Steps>
            <h4>{t('Connection test')}</h4>{tester('ollama', t('Asks your model for one word and times the reply.'), t('The first reply after a restart can take a minute or two, because the model has to be loaded.'))}
            <h4>{t('What works')}</h4><p>{t('Chat, Cinderpanda\'s tools if the model can use tools, and pictures if the model can see. Models shows both for each one.')}</p>
            <h4>{t('Limits')}</h4><p>{t('Speed and quality depend on your graphics card. Cinderpanda never uses Ollama\'s paid cloud models, even if Ollama lists them.')}</p>
            <Trouble rows={[[t('"Installed, but not running"'), t('Open Ollama from the Start menu.')], [t('Replies are very slow'), t('The model is too large for your graphics card. Choose one that Cinderpanda marks as a good fit.')], [t('It takes forever to start'), t('Close games and other programs that use the graphics card.')]]} />
          </>
        )}

        {id === 'lmstudio' && (
          <>
            <h3>{'LM Studio'}</h3>
            <Needs rows={[[t('Account'), t('Not needed')], [t('API key'), t('Not needed')], [t('Program'), 'LM Studio'], [t('Now'), provider ? tc(provider.detail) : t('Checking')]]} />
            <Steps>
              <li><p>{t('Install LM Studio and download a model in it.')}</p><a className="button" href="https://lmstudio.ai/" target="_blank" rel="noreferrer">{t('Open {0}', 'lmstudio.ai')}<ExternalLink size={14} /></a></li>
              <li><p>{t('Open the Developer tab and switch on "Start server". Leave the port at 1234, because Cinderpanda looks there.')}</p></li>
              <li><p>{t('Load the model. Cinderpanda lists it in the model menu under "On this PC".')}</p></li>
            </Steps>
            <h4>{t('Connection test')}</h4>{tester('lmstudio', t('Asks the loaded model for one word and times the reply.'))}
            <h4>{t('What works')}</h4><p>{t('Chat, and tools and pictures if the model can do that. Cinderpanda asks LM Studio which of these it can.')}</p>
            <h4>{t('Limits')}</h4><p>{t('Cinderpanda has been tested with a stand-in for LM Studio, not with the real program. If something is off, the test above shows the exact message.')}</p>
            <Trouble rows={[[t('Cinderpanda says it is not running'), t('The program can be open while its server is off. Check the switch in the Developer tab.')], [t('Long chats get cut off'), t('Load the model with a larger context length.')]]} />
          </>
        )}

        {id === 'llamacpp' && (
          <>
            <h3>{t('llama.cpp')}</h3>
            <Needs rows={[[t('Account'), t('Not needed')], [t('API key'), t('Not needed')], [t('Program'), 'llama-server'], [t('Now'), provider ? tc(provider.detail) : t('Checking')]]} />
            <p>{t('This one is for people who like the command line. Ollama is easier and uses the same kind of models.')}</p>
            <Steps>
              <li><p>{t('Get llama.cpp from its releases page, and a model as a .gguf file.')}</p><a className="button" href="https://github.com/ggml-org/llama.cpp/releases" target="_blank" rel="noreferrer">{t('Open the releases')}<ExternalLink size={14} /></a></li>
              <li><p>{t('Start the server with its tool support. Leave the port at 8080, because Cinderpanda looks there.')}</p><pre>llama-server -m model.gguf --jinja --port 8080</pre></li>
            </Steps>
            <h4>{t('Connection test')}</h4>{tester('llamacpp', t('Asks the model for one word and times the reply.'))}
            <h4>{t('Limits')}</h4><p>{t('Cinderpanda has been tested with a stand-in for this server, not with the real program.')}</p>
          </>
        )}

        {id === 'roblox' && (
          <>
            <h3>{t('Roblox Studio')}</h3>
            <Needs rows={[[t('Account'), t('Your Roblox account, in Studio')], [t('API key'), t('Not needed')], [t('Program'), t('Roblox Studio')], [t('Plugin'), t('Not needed, it is built in')]]} />
            <Steps>
              <li><p>{t('Open Roblox Studio and open a place.')}</p></li>
              <li><p>{t('In Studio, open the Assistant. Choose the "…" menu, then Manage MCP Servers, and switch on "Enable Studio as MCP server".')}</p><a className="button" href="https://create.roblox.com/docs/studio/mcp" target="_blank" rel="noreferrer">{t('Roblox\'s own guide')}<ExternalLink size={14} /></a></li>
              <li><p>{t('Check that Roblox Studio is switched on in Cinderpanda.')}</p><button onClick={() => onPage('connections')}>{t('Open Connections')}</button></li>
            </Steps>
            <h4>{t('Connection test')}</h4>{tester('roblox', t('Connects to Studio and asks it one real question. It changes nothing.'))}
            <h4>{t('What works')}</h4><p>{t('Reading scripts and objects, changing scripts, playtests, the Output window, and pictures of the Studio window. Mention Roblox Studio in a chat and Cinderpanda loads what it needs.')}</p>
            <h4>{t('Limits')}</h4><p>{t('Cinderpanda can do what Roblox\'s server offers, and nothing more. Ordinary building runs by itself after a safety check. Code that Cinderpanda can\'t check asks you every time.')}</p>
            <Trouble rows={[[t('"Studio has joined the MCP server" stays red'), t('Wait a few seconds after opening a place, then test again. If it stays, close all Studio windows and open the place again.')], [t('The switch is missing in Studio'), t('Restart Studio, so it can update itself.')]]} />
          </>
        )}

        {id === 'browser' && (
          <>
            <h3>{t('Cinderpanda\'s browser')}</h3>
            <Needs rows={[[t('Account'), t('Not needed')], [t('Extension'), t('Not needed')], [t('Program'), t('Built into Cinderpanda')], [t('Your Firefox'), t('Not touched')]]} />
            <Steps>
              <li><p>{t('Ask for something on the web, such as "Open the Roblox docs and find how tweens work". The panel opens beside the chat and you see Cinderpanda\'s cursor move.')}</p></li>
              <li><p>{t('You can open it yourself with the globe at the top, and click and type in it at any time.')}</p></li>
              <li><p>{t('If a site needs a login, sign in yourself in the panel. Cinderpanda never fills in passwords, codes or card numbers.')}</p></li>
            </Steps>
            <h4>{t('Connection test')}</h4>{tester('browser', t('Opens a test page that comes with Cinderpanda, clicks its button, checks the result and takes a screenshot.'))}
            <h4>{t('Limits')}</h4><p>{t('It keeps its own logins, apart from Firefox. It does not get past CAPTCHAs, does not download files, and does not control AI chat websites. Some sites turn away automated browsers. Small local models make more mistakes on large pages.')}</p>
            <Trouble rows={[[t('A click does nothing'), t('The page may still be loading. Ask Cinderpanda to read the page again.')], [t('A screenshot fails'), t('Cinderpanda\'s window must not be minimized.')], [t('You want to start fresh'), t('Permissions has a button that clears all logins and history of this browser.')]]} />
          </>
        )}

        {id === 'pictures' && (
          <>
            <h3>{t('Text in pictures')}</h3>
            <p>{t('Some models can see pictures. For all others, Cinderpanda reads the text in a picture with the text recognition built into Windows and hands over only that. The activity always says which of the two happened.')}</p>
            <Needs rows={[[t('Account'), t('Not needed')], [t('Where it runs'), t('On this PC')], [t('Languages'), data ? data.ocr.join(', ') || t('None installed') : t('Checking')], [t('Not possible'), t('Knowing what a picture looks like')]]} />
            <h4>{t('Test')}</h4>{tester('pictures', t('Takes a picture of a page with known words and checks that Windows finds them.'))}
            <h4>{t('Add a language')}</h4><p>{t('In Windows Settings, open Time and language, then Language and region. Add the language and keep "Optical character recognition" ticked.')}</p>
            <h4>{t('Really seeing pictures')}</h4><p>{t('Choose a model that can see under Models, or use a website that takes pictures.')}</p><button onClick={() => onPage('models')}>{t('Open Models')}</button>
          </>
        )}
      </article>
    </div>
  );
}

function Tester({ test, busy, disabled, what, wait, onRun }: { test?: SetupTest; busy: boolean; disabled: boolean; what: string; wait?: string; onRun(): void }) {
  return (
    <div className="tester">
      <p>{what}</p>
      <div className="row">
        <button className="primary" disabled={disabled} onClick={onRun}>{busy ? t('Testing') : test ? t('Test again') : t('Test connection')}</button>
        {busy ? <span className="hint">{wait ?? t('This takes a few seconds.')}</span>
          : test && <span className={`verdict ${test.ok ? 'ok' : 'bad'}`} role="status">{test.ok ? t('Works') : t('Doesn\'t work yet')}<small>{new Date(test.at).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' })}</small></span>}
      </div>
      {test && !busy && <ol className="checks">{test.checks.map((k) => <li key={k.label} className={k.ok ? 'ok' : 'bad'}><i>{k.ok ? <Check size={13} /> : <X size={13} />}</i><span>{k.ok ? tc(k.label) : t('Not yet: {0}', tc(k.label))}{k.help && <small>{tc(k.help)}</small>}</span></li>)}</ol>}
    </div>
  );
}
