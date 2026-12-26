import { Link } from '../lib/router';
import { useApp } from '../lib/app';
import { Card } from '../ui';

export default function Landing() {
  const { t } = useApp();
  const modes = [['/chat', '💬', t.textCard, t.textDesc], ['/voice', '🎙️', t.voiceCard, t.voiceDesc], ['/video', '🎥', t.videoCard, t.videoDesc]];
  return (
    <div className="space-y-14">
      <section className="text-center py-10 rise">
        <h1 className="text-4xl md:text-6xl font-extrabold leading-tight bg-gradient-to-r from-violet-300 via-white to-blue-300 bg-clip-text text-transparent">{t.heroTitle}</h1>
        <p className="mt-4 text-lg text-white/70 max-w-xl mx-auto">{t.heroSub}</p>
        <Link to="/chat" className="btn primary mt-7 text-lg">{t.start} →</Link>
      </section>
      <section className="grid md:grid-cols-3 gap-4">
        {modes.map(([to, icon, title, desc]) => <Link key={to} to={to}><Card className="h-full hover:-translate-y-1 transition"><div className="text-3xl">{icon}</div><h2 className="text-xl font-bold mt-2">{title}</h2><p className="text-white/70">{desc}</p></Card></Link>)}
      </section>
      <section><h2 className="text-2xl font-bold mb-4">{t.how}</h2>
        <ol className="grid md:grid-cols-4 gap-4">{t.steps.map((s, i) => <li key={s}><Card className="h-full"><b className="text-violet-300">{i + 1}</b><p>{s}</p></Card></li>)}</ol></section>
      <section><h2 className="text-2xl font-bold mb-4">{t.safeTitle}</h2>
        <Card><ul className="list-disc pl-5 space-y-2">{t.safePoints.map((s) => <li key={s}>{s}</li>)}</ul><Link to="/safety" className="btn mt-4">{t.safety}</Link></Card></section>
      <section><h2 className="text-2xl font-bold mb-4">{t.faq}</h2>
        <div className="space-y-2">{t.faqs.map(([q, a]) => <details key={q} className="glass p-4"><summary className="cursor-pointer font-semibold">{q}</summary><p className="mt-2 text-white/70">{a}</p></details>)}</div></section>
    </div>
  );
}
