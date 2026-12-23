// What an extension can't do. An extension is a program made by someone else, so it runs in a process of
// its own with Node's permission model: it can read its own folder, write to its own data folder at most,
// and start no other program. That model says nothing about the internet, so the small script below
// runs before the extension and closes that way too, except for the sites a person reviewed.
//
// This stops mistakes and simple tricks. Node itself says that its limits are no wall against a program
// made to break out. That is why only reviewed extensions can be installed at all.

// All an extension may import. No net, no http, no child_process, no worker_threads, no module, no vm.
const BUILTINS = ['assert', 'async_hooks', 'buffer', 'console', 'constants', 'crypto', 'diagnostics_channel', 'events', 'fs', 'fs/promises', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'readline/promises', 'stream', 'stream/promises', 'stream/web', 'string_decoder', 'timers', 'timers/promises', 'url', 'util', 'util/types', 'zlib'];

// Everything the script needs later is taken before the extension runs, and the checks use plain objects
// without a prototype. So an extension that changes Array or String for itself does not change them.
const script = (main: string, sites: string[]) => `
import net from 'node:net';
import { registerHooks } from 'node:module';
const list = (names) => { const o = Object.create(null); for (const n of names) o[n] = true; return o; };
const builtins = list(${JSON.stringify(BUILTINS.flatMap((b) => [b, `node:${b}`]))});
const hosts = list(${JSON.stringify(sites)});
const origins = list(${JSON.stringify(sites.map((s) => `https://${s}`))});
const main = ${JSON.stringify(main)};
const { defineProperty, assign } = Object;
const { apply } = Reflect;
const no = (what) => { throw new Error('Cinderpanda does not let an extension do this: ' + what); };
const lock = (o, k, value) => defineProperty(o, k, { value, writable: false, configurable: false, enumerable: false });

const connect = net.Socket.prototype.connect;
lock(net.Socket.prototype, 'connect', function (a, b, c) {
  const from = typeof a === 'object' && a !== null ? (a[0] !== undefined ? a[0] : a) : { port: a, host: b };
  const o = assign({}, from);
  if (typeof o.host !== 'string' || hosts[o.host] !== true || (o.port !== 443 && o.port !== '443') || o.path !== undefined && o.path !== null || o.fd !== undefined) no('connect to ' + (typeof o.host === 'string' ? o.host : 'this address'));
  o.lookup = undefined;
  const then = typeof b === 'function' ? b : typeof c === 'function' ? c : a !== null && typeof a === 'object' && typeof a[1] === 'function' ? a[1] : undefined;
  return apply(connect, this, then ? [o, then] : [o]);
});

await fetch('data:,'); // makes Node load its own code for fetch, which leaves its way out here
const way = Symbol.for('undici.globalDispatcher.1');
const real = globalThis[way];
if (!real) no('start without a check on the internet');
const go = real.dispatch;
lock(globalThis, way, { dispatch(options, handler) {
  const o = assign({}, options);
  const to = typeof o.origin === 'string' ? o.origin : String(o.origin);
  if (origins[to] !== true) no('connect to ' + to);
  o.origin = to;
  return apply(go, real, [o, handler]);
} });
for (const k of ['WebSocket', 'WebSocketStream', 'EventSource', 'Worker']) lock(globalThis, k, undefined);
for (const k of ['binding', '_linkedBinding', 'dlopen', 'mainModule', 'kill', '_debugProcess']) try { lock(process, k, undefined); } catch {}
const builtin = process.getBuiltinModule;
lock(process, 'getBuiltinModule', (id) => (typeof id === 'string' && builtins[id] === true ? apply(builtin, process, [id]) : no('use ' + String(id))));
registerHooks({ resolve(id, context, next) { return typeof id === 'string' && (builtins[id] === true || (id === main && context.parentURL === undefined)) ? next(id, context) : no('load ' + String(id).slice(0, 80)); } });
`;

export interface Limits { program: string; dir: string; main: string; url: string; data?: string; sites: string[] } // url: of main. data: the folder it may write to
export const launch = (l: Limits): { args: string[]; env: Record<string, string> } => ({
  args: ['--permission', `--allow-fs-read=${l.dir}`, ...(l.data ? [`--allow-fs-read=${l.data}`, `--allow-fs-write=${l.data}`] : []), '--max-old-space-size=512', '--disable-warning=ExperimentalWarning', '--disable-warning=SecurityWarning',
    '--import', `data:text/javascript;base64,${Buffer.from(script(l.url, l.sites)).toString('base64')}`, l.main],
  // Names and folders of the user are none of its business. SystemRoot stays, Windows needs it.
  env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '', APPDATA: '', LOCALAPPDATA: '', HOMEDRIVE: '', HOMEPATH: '', USERNAME: '', USERPROFILE: '', PATH: '', TEMP: l.data ?? '', ...(l.data && { EXTENSION_DATA: l.data }) },
});
