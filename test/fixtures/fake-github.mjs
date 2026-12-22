// A stand-in for GitHub on this PC. repos: 'owner/name' -> { path: content }, changed by the tests as they go.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

export const blob = (data) => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
export async function fakeGitHub(repos) {
  const asked = [];
  const twist = {}; // path -> (req, res) => void, to misbehave
  const commitOf = (repo) => createHash('sha1').update(JSON.stringify(Object.entries(repos[repo]).map(([k, v]) => [k, blob(Buffer.from(v.data ?? v))]))).digest('hex');
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = decodeURIComponent(url.pathname);
    asked.push(path);
    for (const [part, act] of Object.entries(twist)) if (path.includes(part)) return act(req, res);
    const end = (status, body = '') => { res.writeHead(status); res.end(body); };
    const api = /^\/repos\/([^/]+\/[^/]+)\/(commits|contents)\/?(.*)$/.exec(path);
    const [, name, kind, rest] = api ?? [];
    if (api) {
      if (!repos[name]) return end(404);
      if (kind === 'commits') return ['HEAD', 'main'].includes(rest) ? end(200, commitOf(name)) : end(422);
      if (url.searchParams.get('ref') !== commitOf(name)) return end(404);
      const inside = rest ? `${rest}/` : '';
      const list = Object.entries(repos[name]).filter(([f]) => f.startsWith(inside));
      if (!list.length) return end(404);
      const names = new Map(list.map(([f, v]) => { const short = f.slice(inside.length); const data = Buffer.from(v.data ?? v); return short.includes('/') ? [short.split('/')[0], { type: 'dir', size: 0, sha: '' }] : [short, { type: v.type ?? 'file', size: v.size ?? data.length, sha: blob(data) }]; }));
      return end(200, JSON.stringify([...names].map(([n, x]) => ({ name: n, ...x }))));
    }
    const [owner, repo, commit, ...file] = path.slice(1).split('/');
    const found = repos[`${owner}/${repo}`]?.[file.join('/')];
    return found !== undefined && commit === commitOf(`${owner}/${repo}`) ? end(200, found.data ?? found) : end(404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, asked, twist, commitOf, close: () => { server.closeAllConnections(); server.close(); } };
}
