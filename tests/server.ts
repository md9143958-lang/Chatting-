// TESTING ONLY: serves the built app and runs its calls on real PostgreSQL under RLS.
import { SQL } from 'bun';
const sql = new SQL('postgres://postgres@127.0.0.1:55432/postgres');
const as = (s: any, q: string, p: any[] = [], topic = '') => sql.begin(async (tx: any) => {
  await tx.unsafe(`select set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)`, [s ? JSON.stringify({ sub: s.id, is_anonymous: s.is_anonymous }) : '', topic]);
  await tx.unsafe(`set local role ${s ? 'authenticated' : 'anon'}`);
  return tx.unsafe(q, p);
});
const topics = new Map<string, Set<any>>();
const out = (ws: any, m: object) => ws.send(JSON.stringify(m));
const presence = (topic: string) => {
  const set = topics.get(topic) ?? new Set();
  const state = Object.fromEntries([...set].filter((w: any) => w.data.tracked).map((w: any) => [w.data.key, [{}]]));
  set.forEach((w) => out(w, { t: 'presence', state }));
};
Bun.serve({
  port: 4173,
  async fetch(req, server) {
    const { pathname } = new URL(req.url);
    if (pathname === '/ws') return server.upgrade(req, { data: {} }) ? undefined : new Response('no', { status: 400 });
    if (req.method === 'POST') {
      const b: any = await req.json();
      if (pathname === '/signup') { const id = crypto.randomUUID(); await sql`insert into auth.users values (${id})`; return Response.json({ id, is_anonymous: true }); }
      try {
        if (pathname === '/messages') {
          const data = await as(b.session, 'select id::int id, sender_slot, body, created_at from messages where session_id = $1 order by id', [b.id]);
          return Response.json({ data, error: null });
        }
        if (!/^[a-z_]+$/.test(b.fn)) throw new Error('bad fn');
        const keys = Object.keys(b.args);
        const params = keys.map((k) => (k === 'p' ? JSON.stringify(b.args[k]) : b.args[k]));
        const rows = await as(b.session, `select public.${b.fn}(${keys.map((k, i) => `${k} => $${i + 1}${k === 'p' ? '::text::jsonb' : ''}`).join(',')}) as r`, params);
        let data = rows[0].r;
        if (typeof data === 'string' && /^[[{]/.test(data)) data = JSON.parse(data);
        if (b.fn === 'send_message' && data?.ok) topics.get('session:' + b.args.p_session)?.forEach((w) => out(w, { t: 'postgres_changes' }));
        return Response.json({ data, error: null });
      } catch (e: any) { return Response.json({ data: null, error: { message: e.message } }); }
    }
    const f = Bun.file('dist-test' + pathname);
    return new Response(pathname !== '/' && (await f.exists()) ? f : Bun.file('dist-test/index.html'));
  },
  websocket: {
    async message(ws: any, raw: any) {
      const m = JSON.parse(raw);
      if (m.t === 'join') {
        const [{ r }] = await as(m.session, 'select app.can_join_topic(realtime.topic()) r', [], m.topic);
        if (!r) return out(ws, { t: 'denied' });
        ws.data = { topic: m.topic, key: m.key };
        (topics.get(m.topic) ?? topics.set(m.topic, new Set()).get(m.topic))!.add(ws);
        out(ws, { t: 'joined' }); presence(m.topic);
      } else if (m.t === 'track') { ws.data.tracked = true; presence(ws.data.topic); }
      else if (m.t === 'broadcast') topics.get(ws.data.topic)?.forEach((w) => w !== ws && out(w, m));
    },
    close(ws: any) { if (ws.data.topic) { topics.get(ws.data.topic)?.delete(ws); presence(ws.data.topic); } },
  },
});
console.log('test server on http://localhost:4173');
