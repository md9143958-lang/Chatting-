import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, usePath } from './lib/router';
import { useApp } from './lib/app';
import { configured, env, supabase } from './lib/supabase';
import { authMessage, linkFailed } from './lib/errors';
import { dictionaries, uiNames, type UiLang } from './lib/i18n';

export const Logo = ({ size = 34 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#a855f7" /><stop offset="1" stopColor="#3b82f6" /></linearGradient></defs>
    <rect width="64" height="64" rx="18" fill="url(#g)" />
    <circle cx="25" cy="32" r="13" fill="none" stroke="#fff" strokeWidth="5" />
    <circle cx="39" cy="32" r="13" fill="none" stroke="#fff" strokeWidth="5" opacity=".65" />
  </svg>
);

export function Layout({ children }: { children: ReactNode }) {
  const { t, lang, setLang, profile } = useApp();
  const path = usePath();
  const [open, setOpen] = useState(false);
  const links: [string, string][] = [['/chat', t.chat], ['/voice', t.voice], ['/video', t.video], ['/safety', t.safety],
    ['/profile', t.profile], ['/settings', t.settings], ['/login', t.login]];
  if (profile?.role) links.push(['/admin', t.admin]);
  return (
    <div className="mx-auto max-w-[1100px] px-4 flex flex-col min-h-dvh pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <header className="flex flex-wrap items-center justify-between gap-2 py-3">
        <Link to="/" className="flex items-center gap-2 font-bold tracking-tight"><Logo /> <span>STRANGER <span className="text-violet-400">CONNECT</span></span></Link>
        <button className="btn lg:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>☰ <span className="sr-only">{t.menu}</span></button>
        <nav className={`${open ? 'flex' : 'hidden'} lg:flex w-full lg:w-auto flex-col lg:flex-row gap-1 lg:items-center`}>
          {links.map(([to, label]) => <Link key={to} to={to} onClick={() => setOpen(false)} className={`rounded-full px-3 py-2 text-sm ${path === to ? 'bg-white/15' : 'hover:bg-white/10'}`}>{label}</Link>)}
          <select aria-label={t.language} className="field lg:!w-auto text-sm" value={lang} onChange={(e) => setLang(e.target.value as UiLang)}>
            {Object.keys(dictionaries).map((l) => <option key={l} value={l}>{uiNames[l as UiLang]}</option>)}
          </select>
        </nav>
      </header>
      <main className="flex-1 py-4">{linkFailed && <p role="alert" className="glass p-3 mb-3 text-rose-200">{t.linkExpired}</p>}{children}</main>
      <footer className="border-t border-white/10 py-6 text-sm text-white/60 flex flex-wrap gap-4 justify-between">
        <span>© {new Date().getFullYear()} Stranger Connect. {t.rights}</span>
        <span className="flex gap-4"><Link to="/safety">{t.safety}</Link><Link to="/privacy">{t.privacy}</Link><Link to="/terms">{t.terms}</Link>
          {env.contact && <a href={`mailto:${env.contact}`}>{t.contact}</a>}</span>
      </footer>
    </div>
  );
}

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`glass p-5 rise ${className}`}>{children}</div>;

function Turnstile({ onToken }: { onToken: (t: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.onload = () => (window as any).turnstile.render(ref.current, { sitekey: env.turnstile, callback: onToken });
    document.head.appendChild(s);
    return () => s.remove();
  }, []);
  return <div ref={ref} />;
}

/** Guest sign-in + 18+ check in front of anything that talks to other people. */
export function Gate({ children }: { children: ReactNode }) {
  const { t, profile, booting, error, refresh, startGuest } = useApp();
  const [birth, setBirth] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [captcha, setCaptcha] = useState('');
  if (!configured) return <Card>{t.notConfigured}</Card>;
  if (booting) return <Card>{t.loading}</Card>;
  if (error) return <Card><p className="mb-3">{t.err_generic} <small className="opacity-60">{error}</small></p><button className="btn" onClick={refresh}>{t.retry}</button></Card>;
  if (profile?.suspended_until) return <Card>{t.suspended} {new Date(profile.suspended_until).toLocaleString()}.</Card>;
  if (profile?.age_confirmed_at) return <>{children}</>;
  async function submit(e: any) {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const cutoff = new Date(); cutoff.setFullYear(cutoff.getFullYear() - 18);
      if (new Date(birth) > cutoff) throw new Error('underage');
      await startGuest(captcha || undefined);
      const { error } = await supabase.rpc('confirm_age', { p_birth: birth });
      if (error) throw new Error(error.message);
      await refresh();
    } catch (x: any) { setMsg(x.message === 'underage' ? t.underage : authMessage(t, x)); }
    setBusy(false);
  }
  return (
    <Card className="max-w-md mx-auto">
      <form onSubmit={submit} className="space-y-3">
        <h1 className="text-2xl font-bold">{t.ageTitle}</h1><p className="text-white/70">{t.ageText}</p>
        <label className="block">{t.birth}<input className="field" type="date" required value={birth} onChange={(e) => setBirth(e.target.value)} /></label>
        <label className="flex gap-2 items-start"><input type="checkbox" required checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1" /><span>{t.agree} <Link to="/terms" className="underline">{t.terms}</Link></span></label>
        {env.turnstile && !profile && <Turnstile onToken={setCaptcha} />}
        {msg && <p role="alert" className="text-rose-300">{msg}</p>}
        <button className="btn primary w-full" disabled={busy || Boolean(env.turnstile && !profile && !captcha)}>{busy ? t.loading : t.enter}</button>
      </form>
    </Card>
  );
}
