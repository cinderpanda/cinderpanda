import { build } from 'esbuild';
import { build as viteBuild } from 'vite';

const common = { bundle: true, platform: 'node', target: 'node24', format: 'cjs', logLevel: 'warning' };
await Promise.all([
  build({ ...common, entryPoints: { main: 'src/main/main.ts', preload: 'src/main/preload.ts' }, outdir: 'dist', outExtension: { '.js': '.cjs' }, external: ['electron'] }),
  build({ ...common, entryPoints: { core: 'src/core/process.ts' }, outdir: 'dist', outExtension: { '.js': '.cjs' } }),
  viteBuild({ logLevel: 'warn' }),
]);
