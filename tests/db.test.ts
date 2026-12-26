import { SQL, $ } from 'bun';
await $`sh tests/db.sh`;
const sql = new SQL('postgres://postgres@127.0.0.1:55432/postgres');
let pass = 0, fail = 0;
const ok = (c: unknown, name: string) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${name}`); };
const as = (uid: string | null, q: string, params: any[] = [], opts: { anonymous?: boolean; topic?: string } = {}) => sql.begin(async (tx: any) => {
  await tx.unsafe(`select set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)`,
    [uid ? JSON.stringify({ sub: uid, is_anonymous: opts.anonymous ?? true }) : '', opts.topic ?? '']);
  await tx.unsafe(`set local role ${uid ? 'authenticated' : 'anon'}`);
  return tx.unsafe(q, params);
});
const val = async (...a: Parameters<typeof as>) => { const r = await as(...a); const v = r[0]?.r; return typeof v === 'string' && /^[[{]/.test(v) ? JSON.parse(v) : v; };
const err = async (p: Promise<unknown>) => { try { await p; return ''; } catch (e: any) { return e.message as string; } };
async function user(adult = true) {
  const id = crypto.randomUUID();
  await sql`insert into auth.users values (${id})`;
  await as(id, 'select ensure_profile()');
  if (adult) await as(id, `select confirm_age('1995-05-05')`);
  return id;
}
const find = (u: string, mode = 'text') => val(u, 'select find_match($1) r', [mode]);
const leave = (u: string) => as(u, 'select leave_chat()');
const send = (u: string, s: string, b: string) => val(u, 'select send_message($1,$2) r', [s, b]);
const prefs = (u: string, p: object) => as(u, `select update_profile($1::text::jsonb)`, [JSON.stringify(p)]);
const reset = async () => { await sql`delete from active_members`; await sql`delete from match_queue`; await sql`update match_sessions set ended_at = now() - interval '2 hours' where ended_at is null`; };

await sql`update app_config set rematch_cooldown_seconds = 0`;
const kid = await user(false);
ok((await err(as(kid, `select confirm_age((current_date - interval '17 years')::date)`))).includes('underage'), 'under-18 rejected');
ok((await err(find(kid))).includes('age_required'), 'cannot match without age check');

const [a, b, c] = [await user(), await user(), await user()];
ok((await find(a)) === null, 'first user waits');
const mb = await find(b);
ok(mb?.session_id && mb.slot === 'b', 'second user is matched');
const ma = await find(a);
ok(ma.session_id === mb.session_id && ma.slot === 'a', 'both see the same session');
ok(!JSON.stringify(mb).includes(a), 'partner id is never returned');
ok((await find(c)) === null, 'busy users are not matched twice');
const s = mb.session_id;

ok((await send(a, s, 'হ্যালো 👋')).ok, 'message with Bangla and emoji accepted');
ok((await as(b, 'select * from messages')).length === 1, 'partner can read it');
ok((await as(c, 'select * from messages')).length === 0, 'outsider cannot read it (RLS)');
ok((await send(c, s, 'hi')).ok === false, 'outsider cannot send into the session');
ok((await send(a, s, 'visit http://x.example')).code === 'filtered', 'links filtered');
ok((await send(a, s, 'send nudes')).code === 'filtered', 'sexual terms filtered');
for (let i = 0; i < 10; i++) await send(b, s, 'msg ' + i);
ok((await send(b, s, 'one more')).code === 'spam', 'rate limit applies');

const join = (u: string) => as(u, `select app.can_join_topic(realtime.topic()) r`, [], { topic: 'session:' + s }).then((r: any) => r[0].r);
ok(await join(a) && !(await join(c)), 'realtime channel limited to participants');
ok(!(await err(as(a, `insert into realtime.messages(topic,extension) values ('x','broadcast')`, [], { topic: 'session:' + s }))), 'participant may broadcast');
ok((await err(as(c, `insert into realtime.messages(topic,extension) values ('x','broadcast')`, [], { topic: 'session:' + s }))) !== '', 'outsider broadcast refused');

for (const t of ['match_sessions', 'reports', 'blocks', 'moderation_logs', 'suspensions'])
  ok((await err(as(a, `select * from ${t}`))).includes('permission denied'), `no direct read of ${t}`);
ok((await err(as(a, `insert into user_roles values ('${a}','admin')`))).includes('permission denied'), 'cannot self-grant admin');
ok((await err(as(a, `update profiles set age_confirmed_at = now()`))).includes('permission denied'), 'cannot write profiles directly');
ok((await err(as(a, `select app.suspend('${b}', 1, 'x', null)`))).includes('permission denied'), 'internal helpers not callable');
ok((await err(as(null, `select find_match('text')`))).includes('permission denied'), 'signed-out callers refused');

await as(a, 'select block_partner($1)', [s]);
ok((await val(b, 'select heartbeat($1) r', [s])).active === false, 'block ends the session for partner');
ok(!(await join(a)), 'ended session channel is closed');
await reset();
await find(a); ok((await find(b)) === null, 'blocked pair never rematched');
ok((await find(c)) !== null, 'third user can still match');
await reset();

await prefs(a, { country: 'BD', want_country: 'JP', languages: ['bn'] });
await prefs(c, { country: 'US', languages: ['en'] });
await find(c); ok((await find(a)) === null, 'country filter respected');
await reset();
await prefs(a, { country: 'BD', languages: ['bn'], want_language: 'en' }); await prefs(c, { languages: ['bn'] });
await find(c); ok((await find(a)) === null, 'language filter respected');
await reset(); await prefs(a, {}); await prefs(c, {});
await find(a, 'voice'); ok((await find(c, 'video')) === null, 'modes are not mixed');
await reset();

await sql`update app_config set rematch_cooldown_seconds = 60`;
const [d, e] = [await user(), await user()];
await find(d); const de = await find(e); await leave(d);
await find(d); ok((await find(e)) === null, 'recent partner not immediately rematched');
await reset(); await sql`update app_config set rematch_cooldown_seconds = 0`;

await find(d); const s2 = (await find(e)).session_id;
await sql`update profiles set last_seen = now() - interval '2 minutes' where id = ${d}`;
ok((await val(e, 'select heartbeat($1) r', [s2])).active === false, 'vanished partner is cleaned up');

// race: many users matching at once
await reset();
const crowd = await Promise.all(Array.from({ length: 10 }, () => user()));
await Promise.all(crowd.map((u) => find(u)));
await Promise.all(crowd.map((u) => find(u)));
const [{ n, bad }] = await sql`select count(*)::int n, (select count(*)::int from match_sessions m where ended_at is null and (user_a = user_b or (select count(*) from active_members where session_id = m.id) <> 2)) bad from active_members`;
ok(n === 10 && bad === 0, `concurrent matching: 10 users, 5 clean pairs (members=${n})`);
await reset();

// reports and automatic hold
const target = await user();
for (let i = 0; i < 3; i++) {
  const r = await user();
  await find(target); const m = await find(r);
  if (i === 0) await send(target, m.session_id, 'rude words');
  await as(r, `select report_partner($1,'harassment','x')`, [m.session_id]);
}
ok((await err(find(target))).includes('suspended'), '3 distinct reporters place a hold');
ok((await sql`select evidence::text t from reports order by id limit 1`)[0].t.includes('rude words'), 'report keeps message evidence');

const spammer = await user(), victim = await user();
await find(spammer); const sv = (await find(victim)).session_id;
let last; for (let i = 0; i < 3; i++) last = await send(spammer, sv, 'www.bad.example ' + i);
ok(last.code === 'suspended', 'repeated violations suspend');
ok((await val(victim, 'select heartbeat($1) r', [sv])).active === false, 'violation terminates the session');
ok((await err(as(spammer, 'select delete_my_account()'))).includes('suspended'), 'suspended user cannot delete to evade');

// admin
const admin = await user(), mod = await user();
await sql`insert into user_roles values (${admin}, 'admin'), (${mod}, 'moderator')`;
const staff = { anonymous: false };
ok((await err(as(a, 'select admin_stats()', [], staff))).includes('forbidden'), 'normal user refused admin');
ok((await err(as(admin, 'select admin_stats()'))).includes('forbidden'), 'anonymous session refused admin');
const st = await val(admin, 'select admin_stats() r', [], staff);
const [{ u }] = await sql`select count(*)::int u from profiles`;
ok(st.total_users === u && st.daily.length === 7, 'stats come from real rows');
const reports = await val(mod, 'select admin_reports() r', [], staff);
await as(mod, 'select admin_resolve_report($1, 24)', [reports[0].id], staff);
await as(mod, 'select admin_resolve_report($1, 0)', [reports[1].id], staff);
ok((await val(admin, 'select admin_reports() r', [], staff)).filter((r: any) => r.status === 'open').length === 1, 'reports actioned and dismissed');
await as(mod, 'select admin_unsuspend($1)', [spammer], staff);
ok((await find(spammer)) === null, 'unsuspend restores access');
ok((await err(as(mod, `select admin_suspend($1, 24, 'x')`, [admin], staff))).includes('forbidden'), 'staff cannot be suspended');
ok((await err(as(mod, 'select admin_logs()', [], staff))).includes('forbidden'), 'logs are admin only');
ok((await val(admin, 'select admin_logs() r', [], staff)).length > 3, 'moderation actions are logged');
ok((await val(admin, 'select admin_users($1) r', [a.slice(0, 8)], staff))[0].id === a, 'user search');

await reset();
await sql`update match_sessions set ended_at = now() - interval '2 hours' where id = ${s}`;
await sql`select app.retention()`;
ok((await sql`select count(*)::int n from messages where session_id = ${s}`)[0].n === 0, 'old messages purged');
await as(c, 'select delete_my_account()');
ok((await sql`select count(*)::int n from profiles where id = ${c}`)[0].n === 0, 'account deletion works');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
