declare const Bun: any;
Bun.serve({ port: 4173, async fetch(r: Request) {
  const f = Bun.file('dist' + new URL(r.url).pathname);
  return new Response((await f.exists()) ? f : Bun.file('dist/index.html'));
} });
console.log('http://localhost:4173');
