// Production build: esbuild + Tailwind. Usage: node scripts/build.mjs
import * as esbuild from 'esbuild';
import { compile } from 'tailwindcss';
import { readFileSync, writeFileSync, readdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const env = { ...process.env };
if (existsSync('.env')) for (const line of readFileSync('.env', 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !env[m[1]]) env[m[1]] = m[2];
}
const out = env.OUT_DIR || 'dist';
rmSync(out, { recursive: true, force: true });
cpSync('public', out, { recursive: true });

const names = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_STUN_URLS', 'VITE_TURNSTILE_SITE_KEY', 'VITE_CONTACT_EMAIL'];
await esbuild.build({
  entryPoints: ['src/main.tsx'], bundle: true, minify: true, format: 'esm', jsx: 'automatic', outfile: join(out, 'app.js'),
  define: { 'process.env.NODE_ENV': '"production"', ...Object.fromEntries(names.map((n) => [`process.env.${n}`, JSON.stringify(env[n] ?? '')])) },
  alias: env.SUPABASE_ALIAS ? { '@supabase/supabase-js': resolve(env.SUPABASE_ALIAS) } : {},
  logLevel: 'warning',
});

const require = createRequire(import.meta.url);
const sources = readdirSync('src', { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join('src', f), 'utf8')).join('\n');
const candidates = [...new Set(sources.split(/[\s"'`{}<>=;,]+/))];
const tw = await compile(readFileSync('src/styles.css', 'utf8'), {
  base: resolve('src'),
  loadStylesheet: async (id, base) => {
    const path = id === 'tailwindcss' ? require.resolve('tailwindcss/index.css') : resolve(base, id);
    return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
  },
});
const css = await esbuild.transform(tw.build(candidates), { loader: 'css', minify: true });
writeFileSync(join(out, 'app.css'), css.code);

const site = (env.SITE_URL || 'http://localhost:4173').replace(/\/$/, '');
writeFileSync(join(out, 'index.html'), readFileSync('public/index.html', 'utf8').replaceAll('%SITE_URL%', site));
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nDisallow: /admin\nDisallow: /profile\nDisallow: /settings\nSitemap: ${site}/sitemap.xml\n`);
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/chat', '/voice', '/video', '/safety', '/privacy', '/terms'].map((p) => `<url><loc>${site}${p}</loc></url>`).join('')}</urlset>\n`);
console.log(`built ${out}/`);
