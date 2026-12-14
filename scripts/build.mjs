// Bundles the page script and the preload with esbuild.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/renderer/app.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome130',
  outfile: 'public/app.js',
  logLevel: 'info',
});

await build({
  entryPoints: ['src/preload.cjs'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['electron'],
  outfile: 'dist/preload.cjs',
  logLevel: 'info',
});
