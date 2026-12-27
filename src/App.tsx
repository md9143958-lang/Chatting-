import { useEffect } from 'react';
import { useApp } from './lib/app';
import { usePath, Link } from './lib/router';
import { Card, Gate, Layout } from './ui';
import Landing from './pages/Landing';
import Room from './pages/Room';
import Admin from './pages/Admin';
import { Login, Profile, Settings } from './pages/Account';

export default function App() {
  const path = usePath().replace(/\/+$/, '') || '/';
  const { t, booting } = useApp();
  const info = (title: string, body: string[]) => <Card><h1 className="text-2xl font-bold mb-3">{title}</h1><ul className="list-disc pl-5 space-y-2">{body.map((x) => <li key={x}>{x}</li>)}</ul></Card>;
  const pages: Record<string, [string, () => any]> = {
    '/': [t.heroTitle, () => <Landing />],
    '/chat': [t.textCard, () => <Room mode="text" />],
    '/login': [t.login, () => <Login />],
    '/profile': [t.profile, () => <Gate><Profile /></Gate>],
    '/settings': [t.settings, () => <Gate><Settings /></Gate>],
    '/safety': [t.safety, () => info(t.safety, t.safetyBody)],
    '/privacy': [t.privacy, () => info(t.privacy, t.privacyBody)],
    '/terms': [t.terms, () => info(t.terms, t.termsBody)],
    '/admin': [t.admin, () => (booting ? <Card>{t.loading}</Card> : <Admin />)],
  };
  // Calls are switched off: old /voice and /video links open the text chat.
  const page = pages[path === '/voice' || path === '/video' ? '/chat' : path];
  useEffect(() => { document.title = `${page?.[0] ?? t.notFound} · Stranger Connect`; }, [path, t]);
  return <Layout>{page ? page[1]() : <Card><p>{t.notFound}</p><Link to="/" className="btn mt-3">{t.home}</Link></Card>}</Layout>;
}
