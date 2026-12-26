import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../lib/app';
import { rpc } from '../lib/supabase';
import { flag } from '../lib/countries';
import { Card } from '../ui';

// The UI check is convenience only: every admin_* function verifies the role in the database.
export default function Admin() {
  const { profile, user } = useApp();
  const [tab, setTab] = useState<'overview' | 'reports' | 'users' | 'logs'>('overview');
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [hours, setHours] = useState(24);
  const [error, setError] = useState('');
  const staff = profile?.role && !user?.is_anonymous;
  const load = useCallback(async () => {
    setError('');
    try {
      const d = tab === 'overview' ? await rpc('admin_stats') : tab === 'reports' ? await rpc('admin_reports')
        : tab === 'users' ? await rpc('admin_users', { p_search: search }) : await rpc('admin_logs');
      setData({ tab, d });
    } catch (e: any) { setError(e.message); }
  }, [tab, search]);
  useEffect(() => { if (staff) load(); }, [staff, load]);
  if (!staff) return <Card>403: staff only. Sign in with an email account that has an admin or moderator role.</Card>;
  const act = async (fn: string, args: any) => { try { await rpc(fn, args); await load(); } catch (e: any) { setError(e.message); } };
  const d = data?.tab === tab ? data.d : null;
  const when = (s: string) => new Date(s).toLocaleString();
  const max = d && tab === 'overview' ? Math.max(1, ...d.daily.map((x: any) => x.text + x.voice + x.video)) : 1;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Admin dashboard</h1>
      <div className="flex flex-wrap gap-2">
        {(['overview', 'reports', 'users', ...(profile!.role === 'admin' ? ['logs'] : [])] as const).map((x: any) => <button key={x} className={`btn capitalize ${tab === x ? 'primary' : ''}`} onClick={() => setTab(x)}>{x}</button>)}
        <button className="btn" onClick={load}>Refresh</button>
      </div>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {!d && !error && <Card>Loading…</Card>}
      {d && tab === 'overview' && <>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[['Total users', d.total_users], ['Active users (2 min)', d.active_users], ['Active chats', d.active_chats], ['Waiting', d.waiting],
            ['Video matches', d.video_total], ['Video calls connected', d.video_connected], ['Avg video seconds', d.video_avg_seconds ?? '—'], ['Open reports', d.open_reports]]
            .map(([k, v]) => <Card key={k as string}><div className="text-3xl font-bold" data-testid={k as string}>{v}</div><div className="text-sm text-white/60">{k}</div></Card>)}
        </div>
        <Card><h2 className="font-semibold mb-2">Last 7 days (UTC)</h2>
          {d.daily.map((x: any) => <div key={x.day} className="flex items-center gap-2 text-xs py-1"><span className="w-20">{x.day}</span>
            <div className="flex-1"><div className="h-3 rounded bg-gradient-to-r from-violet-500 to-blue-500" style={{ width: `${(100 * (x.text + x.voice + x.video)) / max}%` }} /></div>
            <span>{x.text} text · {x.voice} voice · {x.video} video · {x.signups} new</span></div>)}
        </Card>
      </>}
      {d && (tab === 'reports' || tab === 'users') && <label className="block max-w-xs">Suspension length
        <select className="field" value={hours} onChange={(e) => setHours(+e.target.value)}><option value={24}>24 hours</option><option value={168}>7 days</option><option value={720}>30 days</option><option value={87600}>10 years</option></select></label>}
      {d && tab === 'reports' && (d.length ? d.map((r: any) => <Card key={r.id}>
        <p className="font-semibold">#{r.id} · {r.reason} · {r.status} · {when(r.created_at)}</p>
        <p className="text-xs break-all text-white/60">Reported: {r.reported ?? 'deleted account'}</p>
        {r.details && <p>{r.details}</p>}
        {r.evidence.length > 0 && <details><summary>Messages ({r.evidence.length})</summary>{r.evidence.map((e: any, i: number) => <p key={i} className="text-sm"><b>{e.from}:</b> {e.body}</p>)}</details>}
        {r.status === 'open' && <div className="flex gap-2 mt-2"><button className="btn danger" onClick={() => act('admin_resolve_report', { p_id: r.id, p_suspend_hours: hours })}>Suspend user</button>
          <button className="btn" onClick={() => act('admin_resolve_report', { p_id: r.id, p_suspend_hours: 0 })}>Dismiss</button></div>}
      </Card>) : <Card>No reports.</Card>)}
      {tab === 'users' && <input className="field" placeholder="Search by ID prefix" value={search} onChange={(e) => setSearch(e.target.value)} />}
      {d && tab === 'users' && d.map((u: any) => <Card key={u.id} className="!p-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs break-all">{flag(u.country)} {u.id}<br />seen {when(u.last_seen)}{u.suspended_until && ` · suspended until ${when(u.suspended_until)}`}</span>
        {u.suspended_until ? <button className="btn" onClick={() => act('admin_unsuspend', { p_user: u.id })}>Lift suspension</button>
          : u.id !== profile!.id && <button className="btn danger" onClick={() => confirm('Suspend this user?') && act('admin_suspend', { p_user: u.id, p_hours: hours, p_reason: 'moderator action' })}>Suspend</button>}
      </Card>)}
      {d && tab === 'logs' && <Card>{d.length ? d.map((l: any) => <p key={l.id} className="text-xs py-1 break-all">{when(l.created_at)} · <b>{l.action}</b> · target {l.target} · by {l.actor ?? 'system'} · {l.note}</p>) : 'No entries.'}</Card>}
    </div>
  );
}
