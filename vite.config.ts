import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** After the build: list every file in the service worker so the whole app works offline. */
const offline = (): Plugin => ({
  name: 'offline', apply: 'build',
  closeBundle() {
    const walk = (d: string): string[] => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]);
    const files = walk('dist').filter(f => !/(sw\.js|_headers|index\.html|\.woff)$/.test(f) && !/cyrillic|greek|vietnamese/.test(f));
    const hash = createHash('sha256'); for (const f of [...files, 'dist/index.html', 'public/sw.js']) hash.update(readFileSync(f));
    const urls = ['/', ...files.map(f => '/' + relative('dist', f).replaceAll('\\', '/'))];
    writeFileSync('dist/sw.js', readFileSync('public/sw.js', 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 10)).replace('__FILES__', JSON.stringify(urls)));
    const inline = readFileSync('dist/index.html', 'utf8').match(/<script>([\s\S]*?)<\/script>/)![1];
    writeFileSync('dist/_headers', readFileSync('public/_headers', 'utf8').replace('__INLINE__', createHash('sha256').update(inline).digest('base64')));
  },
});
export default defineConfig({ plugins: [preact(), offline()], build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 } });
