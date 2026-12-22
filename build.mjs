import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import { brand } from './scripts/brand.mjs';

const common = { bundle: true, platform: 'node', target: 'node24', format: 'cjs', logLevel: 'warning' };
await Promise.all([
  build({ ...common, entryPoints: { main: 'src/main/main.ts', preload: 'src/main/preload.ts' }, outdir: 'dist', outExtension: { '.js': '.cjs' }, external: ['electron'] }),
  build({ ...common, define: { 'import.meta.dirname': '__dirname' }, entryPoints: { core: 'src/core/process.ts' }, outdir: 'dist', outExtension: { '.js': '.cjs' } }),
  // The thread for PDF files. pdfjs asks where it lies, so this one stays a module.
  // The browser's copies of the font code carry their letter tables inside. The others look for a file next to themselves.
  build({ ...common, format: 'esm', alias: { fontkit: './node_modules/fontkit/dist/browser/index.js', '#binary-trie': './node_modules/unicode-properties/binaryTrie.browser.js' }, entryPoints: { 'pdf-worker': 'src/core/docs/pdf-worker.ts' }, outdir: 'dist', outExtension: { '.js': '.mjs' }, banner: { js: "import { createRequire as nodeRequire } from 'node:module'; const require = nodeRequire(import.meta.url);" } }),
  viteBuild({ logLevel: 'warn' }),
  brand(),
]);
