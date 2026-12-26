import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/app';
import { useRoom, type Mode } from '../lib/useRoom';
import { flag, countryName, languageName } from '../lib/countries';
import { Card, Gate } from '../ui';
import { Preferences } from './Account';
import { Link } from '../lib/router';

const EMOJI = ['😀', '😂', '😊', '😍', '😎', '🤔', '😢', '😮', '👍', '👋', '🙏', '🎉', '❤️', '🔥', '✨', '🌍'];

function Media({ stream, kind, muted, className, onBlocked }: { stream: MediaStream | null; kind: 'audio' | 'video'; muted?: boolean; className?: string; onBlocked?: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { const el = ref.current; if (!el) return; el.srcObject = stream; if (stream) el.play().catch(() => onBlocked?.()); }, [stream]);
  const Tag = kind as 'video';
  return <Tag ref={ref} autoPlay playsInline muted={muted} className={className} />;
}

export default function RoomPage({ mode }: { mode: Mode }) {
  return <Gate><Room key={mode} mode={mode} /></Gate>;
}

function Room({ mode }: { mode: Mode }) {
  const { t, lang } = useApp();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [denied, setDenied] = useState(false);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [reveal, setReveal] = useState(false);
  const [needTap, setNeedTap] = useState(false);
  const [draft, setDraft] = useState('');
  const [emoji, setEmoji] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('harassment');
  const [details, setDetails] = useState('');
  const [notice, setNotice] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const room = useRoom(mode, stream);
  const bottom = useRef<HTMLDivElement>(null);
  const held = useRef<MediaStream | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const f = () => setOnline(navigator.onLine);
    addEventListener('online', f); addEventListener('offline', f);
    return () => { alive.current = false; held.current?.getTracks().forEach((x) => x.stop()); removeEventListener('online', f); removeEventListener('offline', f); };
  }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }); }, [room.messages.length, room.typing]);
  useEffect(() => { setReveal(false); setReporting(false); setNeedTap(false); if (room.match) setNotice(''); }, [room.match?.session_id]);

  const fullChat = mode === 'text' && Boolean(room.match) && (room.phase === 'matched' || room.phase === 'ended');
  // Follow the visible area, which shrinks when the on-screen keyboard opens.
  useEffect(() => {
    if (!fullChat) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    const fit = () => {
      root.style.setProperty('--vvh', `${vv?.height ?? innerHeight}px`);
      root.style.setProperty('--vvt', `${vv?.offsetTop ?? 0}px`);
      bottom.current?.scrollIntoView({ block: 'nearest' });
    };
    fit(); vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit); addEventListener('resize', fit);
    root.style.overflow = 'hidden';
    return () => {
      vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); removeEventListener('resize', fit);
      root.style.overflow = '';
    };
  }, [fullChat]);

  async function allow() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: mode === 'video' ? { facingMode: 'user', width: { ideal: 640 } } : false });
      if (!alive.current) return s.getTracks().forEach((x) => x.stop());
      held.current = s; setStream(s); setDenied(false);
    } catch { setDenied(true); }
  }
  const toggle = (kind: 'audio' | 'video', on: boolean) => stream?.getTracks().filter((x) => x.kind === kind).forEach((x) => (x.enabled = on));
  const errorText = room.error && ((t as any)[`err_${room.error}`] ?? (room.error === 'ended' ? t.ended : `${t.err_generic} (${room.error})`));
  const title = { text: t.textCard, voice: t.voiceCard, video: t.videoCard }[mode];

  if (mode !== 'text' && !stream) return (
    <Card className="max-w-md mx-auto text-center space-y-4">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p>{mode === 'video' ? t.permVideo : t.permVoice}</p>
      {denied && <p role="alert" className="text-rose-300">{t.denied}</p>}
      <button className="btn primary" onClick={allow}>{t.allow}</button>
    </Card>
  );

  const m = room.match;
  const status = !online ? t.offline : room.phase === 'searching' ? t.searching : room.phase === 'ended' ? t.ended
    : room.phase === 'matched' ? { connecting: t.connecting, connected: t.connected, reconnecting: t.reconnecting, failed: t.failed }[room.link] : '';

  async function act(fn: () => Promise<void>, ok: string) {
    try { await fn(); setNotice(ok); setReporting(false); } catch (e: any) { room.setError(e.message); }
  }

  return (
    <div className={`space-y-3 ${fullChat ? 'chat-full' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <Link to="/" className="chat-close btn !py-1 !px-3">← <span className="sr-only">{t.home}</span></Link>
        <h1 className="text-xl font-bold mr-auto">{title}</h1>
        <span role="status" data-testid="status" className="glass px-3 py-1 text-sm">{status || '—'}</span>
      </div>
      {errorText && <p role="alert" className="glass p-3 text-rose-200">{errorText}</p>}
      {notice && <p role="status" className="glass p-3 text-emerald-200">{notice}</p>}

      {room.phase === 'idle' && <Card className="space-y-4"><Preferences compact /><button className="btn primary w-full" onClick={room.search}>{t.find}</button></Card>}
      {room.phase === 'searching' && <Card className="flex flex-col items-center gap-6 py-10"><div className="orbit" /><p>{t.searching}</p><button className="btn" onClick={room.cancel}>{t.cancel}</button></Card>}

      {m && room.phase !== 'searching' && room.phase !== 'idle' && (
        <p className="chat-partner text-sm text-white/70 truncate">{flag(m.partner_country)} {t.stranger}{m.partner_country ? ` · ${countryName(m.partner_country, lang)}` : ''} · {m.partner_languages?.map((l) => languageName(l, lang)).join(', ')}{room.here && ` · ${t.online}`}</p>
      )}

      {mode === 'video' && (room.phase === 'matched' || room.phase === 'searching') && (
        <div className="grid md:grid-cols-2 gap-3">
          <div className="relative glass overflow-hidden aspect-[3/4] md:aspect-video" data-testid="remote">
            <Media stream={room.remote} kind="video" muted={!reveal} className={`w-full h-full object-cover ${reveal ? '' : 'blur-2xl'}`} />
            {room.remote && !reveal && <button className="btn absolute inset-0 m-auto w-fit h-fit" onClick={() => setReveal(true)}>{t.reveal}</button>}
            <span className="absolute top-2 left-2 glass px-2 text-xs">{t.stranger}</span>
          </div>
          <div className="relative glass overflow-hidden aspect-video" data-testid="local">
            <Media stream={stream} kind="video" muted className="w-full h-full object-cover -scale-x-100" />
            <span className="absolute top-2 left-2 glass px-2 text-xs">{t.you}</span>
          </div>
        </div>
      )}
      {mode === 'voice' && room.phase === 'matched' && (
        <Card className="text-center py-10">
          <div className={`mx-auto text-5xl w-28 h-28 grid place-items-center rounded-full bg-gradient-to-br from-violet-600 to-blue-600 ${room.link === 'connected' ? 'animate-pulse' : ''}`}>🎧</div>
          <Media stream={room.remote} kind="audio" onBlocked={() => setNeedTap(true)} />
          {needTap && <button className="btn mt-4" onClick={(e) => { (e.currentTarget.parentElement!.querySelector('audio') as HTMLAudioElement).play(); setNeedTap(false); }}>{t.tapAudio}</button>}
        </Card>
      )}

      {mode === 'text' && m && (room.phase === 'matched' || room.phase === 'ended') && (
        <Card className="chat-card !p-2">
          <div className="chat-msgs h-[50dvh] overflow-y-auto space-y-2" data-testid="messages" aria-live="polite">
            {room.messages.map((x) => (
              <div key={x.id} className={`flex ${x.sender_slot === m.slot ? 'justify-end' : ''}`}>
                <div className={`max-w-[80%] rounded-2xl px-3 py-2 break-words whitespace-pre-wrap ${x.sender_slot === m.slot ? 'bg-gradient-to-r from-violet-600 to-blue-600' : 'bg-white/10'}`}>
                  {x.body}<time className="block text-[10px] opacity-60 text-right">{new Date(x.created_at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}</time>
                </div>
              </div>
            ))}
            {room.typing && <p className="text-sm text-white/60 animate-pulse">{t.typing}</p>}
            <div ref={bottom} />
          </div>
          {emoji && <div className="chat-emoji flex flex-wrap gap-1 py-2">{EMOJI.map((e) => <button key={e} type="button" className="text-2xl p-1" onClick={() => setDraft((d) => d + e)}>{e}</button>)}</div>}
          <form className="flex gap-2 pt-2" onSubmit={async (e) => { e.preventDefault(); const b = draft.trim(); if (b && await room.send(b)) { setDraft(''); setEmoji(false); } }}>
            <button type="button" className="btn !px-3" onPointerDown={(e) => e.preventDefault()} aria-label={t.emoji} onClick={() => setEmoji(!emoji)}>😊</button>
            <input className="field !w-auto flex-1 min-w-0" enterKeyHint="send" autoComplete="off" value={draft} maxLength={1000} disabled={room.phase !== 'matched'} placeholder={t.type} onChange={(e) => { setDraft(e.target.value); room.sendTyping(); }} />
            <button className="btn primary !px-4" onPointerDown={(e) => e.preventDefault()} disabled={room.phase !== 'matched' || !draft.trim()}>{t.send}</button>
          </form>
        </Card>
      )}

      <div className="chat-actions flex flex-wrap gap-2 justify-center">
        {stream && room.phase === 'matched' && <button className="btn" aria-pressed={!mic} onClick={() => { toggle('audio', !mic); setMic(!mic); }}>{mic ? t.mute : t.unmute}</button>}
        {mode === 'video' && room.phase === 'matched' && <button className="btn" aria-pressed={!cam} onClick={() => { toggle('video', !cam); setCam(!cam); }}>{cam ? t.camOff : t.camOn}</button>}
        {(room.phase === 'matched' || room.phase === 'ended') && <button className="btn primary" onClick={() => { setNotice(''); room.next(); }}>{t.next}</button>}
        {room.phase === 'matched' && <button className="btn danger" onClick={room.end}>{mode === 'text' ? t.end : t.endCall}</button>}
        {m && (room.phase === 'matched' || room.phase === 'ended') && <>
          <button className="btn" onClick={() => confirm(t.confirmBlock) && act(room.block, t.blocked)}>{t.block}</button>
          <button className="btn" onClick={() => setReporting(!reporting)}>{t.report}</button>
        </>}
      </div>

      {reporting && (
        <Card className="chat-report"><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act(() => room.report(reason, details), t.reported); }}>
          <label className="block">{t.reason}<select className="field" value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(t.reasons).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="block">{t.details}<textarea className="field" maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)} /></label>
          <div className="flex gap-2"><button className="btn danger">{t.submit}</button><button type="button" className="btn" onClick={() => setReporting(false)}>{t.cancel}</button></div>
        </form></Card>
      )}
    </div>
  );
}
