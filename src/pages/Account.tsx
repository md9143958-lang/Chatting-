import { useEffect, useState } from 'react';
import { useApp } from '../lib/app';
import { rpc, supabase, configured } from '../lib/supabase';
import { countries, flag, languages, languageName, countryName } from '../lib/countries';
import { dictionaries, uiNames, type UiLang } from '../lib/i18n';
import { navigate } from '../lib/router';
import { authMessage } from '../lib/errors';
import { Card } from '../ui';

export function Preferences({ compact = false }: { compact?: boolean }) {
  const { t, lang, setLang, profile, refresh } = useApp();
  const [form, setForm] = useState(() => ({ country: profile?.country ?? '', languages: profile?.languages ?? [lang], want_country: profile?.want_country ?? '', want_language: profile?.want_language ?? '' }));
  const [state, setState] = useState('');
  const list = countries(lang);
  async function save(next: typeof form) {
    setForm(next); setState('');
    try { await rpc('update_profile', { p: { ...next, ui_lang: lang } }); await refresh(); setState(t.saved); }
    catch (e: any) { setState(`${t.err_generic} (${e.message})`); }
  }
  const select = (key: 'country' | 'want_country', label: string, empty: string) => (
    <label className="block">{label}
      <select className="field" data-testid={key} value={form[key]} onChange={(e) => save({ ...form, [key]: e.target.value })}>
        <option value="">{empty}</option>{list.map((c) => <option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}
      </select></label>
  );
  return (
    <div className="grid md:grid-cols-2 gap-3 text-left">
      {select('country', t.myCountry, t.none)}
      {select('want_country', t.wantCountry, t.any)}
      <label className="block">{t.wantLang}<select className="field" value={form.want_language} onChange={(e) => save({ ...form, want_language: e.target.value })}>
        <option value="">{t.any}</option>{languages.map((l) => <option key={l} value={l}>{languageName(l, lang)}</option>)}</select></label>
      <fieldset><legend>{t.myLangs}</legend><div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
        {languages.map((l) => { const on = form.languages.includes(l); return <button type="button" key={l} aria-pressed={on} className={`btn !py-1 !px-2 text-xs ${on ? 'primary' : ''}`}
          onClick={() => { const n = on ? form.languages.filter((x) => x !== l) : [...form.languages, l]; if (n.length >= 1 && n.length <= 8) save({ ...form, languages: n }); }}>{languageName(l, lang)}</button>; })}
      </div></fieldset>
      {!compact && <label className="block">{t.language}<select className="field" value={lang} onChange={(e) => { setLang(e.target.value as UiLang); rpc('update_profile', { p: { ...form, ui_lang: e.target.value } }).catch(() => {}); }}>
        {Object.keys(dictionaries).map((l) => <option key={l} value={l}>{uiNames[l as UiLang]}</option>)}</select></label>}
      <p role="status" className="text-sm text-emerald-300 md:col-span-2">{state}</p>
    </div>
  );
}

export function Login() {
  const { t, user, refresh } = useApp();
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  if (!configured) return <Card>{t.notConfigured}</Card>;
  const guest = user?.is_anonymous;
  async function run(upgrade: boolean) {
    setBusy(true); setMsg('');
    const emailRedirectTo = `${location.origin}/profile`;
    const { error } = upgrade ? await supabase.auth.updateUser({ email }, { emailRedirectTo })
      : await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo } });
    setMsg(error ? authMessage(t, error) : t.linkSent); setBusy(false);
  }
  return (
    <Card className="max-w-md mx-auto space-y-3">
      <h1 className="text-2xl font-bold">{t.login}</h1>
      {user && !guest ? <>
        <p>{t.signedAs} {user.email}</p>
        <button className="btn" onClick={async () => { await supabase.auth.signOut(); await refresh(); }}>{t.signOut}</button>
      </> : <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(false); }}>
        {guest && <p className="text-white/70">{t.guest}</p>}
        <label className="block">{t.email}<input className="field" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <button className="btn primary w-full" disabled={busy}>{t.sendLink}</button>
        {guest && <button type="button" className="btn w-full" disabled={busy || !email} onClick={() => run(true)}>{t.saveGuest}</button>}
        {msg && <p role="status">{msg}</p>}
      </form>}
    </Card>
  );
}

export function Profile() {
  const { t, lang, user, profile } = useApp();
  if (!profile) return null;
  return (
    <Card className="space-y-2">
      <h1 className="text-2xl font-bold">{t.profile}</h1>
      <p>{user?.is_anonymous ? t.guest : `${t.signedAs} ${user?.email}`}</p>
      <p>{t.yourId}: <code className="text-xs break-all">{profile.id}</code></p>
      <p>{t.joined}: {new Date(profile.created_at).toLocaleDateString(lang)}</p>
      <p>{t.myCountry}: {profile.country ? `${flag(profile.country)} ${countryName(profile.country, lang)}` : t.none}</p>
      <p>{t.myLangs}: {profile.languages.map((l) => languageName(l, lang)).join(', ')}</p>
      <div className="flex gap-2"><button className="btn primary" onClick={() => navigate('/settings')}>{t.settings}</button><button className="btn" onClick={() => navigate('/login')}>{t.login}</button></div>
    </Card>
  );
}

export function Settings() {
  const { t, lang, refresh } = useApp();
  const [blocks, setBlocks] = useState<{ at: string; country: string | null }[]>([]);
  const [error, setError] = useState('');
  const load = () => rpc('my_blocks').then(setBlocks).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  async function remove() {
    if (!confirm(t.delConfirm)) return;
    try { await rpc('delete_my_account'); await supabase.auth.signOut(); await refresh(); navigate('/'); }
    catch (e: any) { setError(e.message); }
  }
  return (
    <div className="space-y-4">
      <Card><h1 className="text-2xl font-bold mb-3">{t.settings}</h1><h2 className="font-semibold mb-2">{t.prefs}</h2><Preferences /></Card>
      <Card><h2 className="font-semibold mb-2">{t.blockedList}</h2>
        {!blocks.length && <p className="text-white/60">{t.noBlocks}</p>}
        {blocks.map((b) => <div key={b.at} className="flex justify-between items-center py-1"><span>{flag(b.country)} {t.stranger} · {new Date(b.at).toLocaleString(lang)}</span>
          <button className="btn" onClick={() => rpc('unblock', { p_at: b.at }).then(load).catch((e) => setError(e.message))}>{t.unblock}</button></div>)}
      </Card>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      <button className="btn danger" onClick={remove}>{t.del}</button>
    </div>
  );
}
