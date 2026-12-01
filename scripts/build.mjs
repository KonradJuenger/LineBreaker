import { build as bundle } from 'esbuild';
import { build as vite } from 'vite';
await bundle({ entryPoints: ['src/desktop/main.ts', 'src/desktop/preload.ts', 'src/desktop/worker.ts'], outdir: 'dist', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', packages: 'external', sourcemap: true });
await vite({ root: 'src/ui', base: './', build: { outDir: '../../dist/ui', emptyOutDir: false } });
