import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/app';
import { useRoom, type Mode } from '../lib/useRoom';
import { flag, countryName } from '../lib/countries';
import { Card, Gate, Logo } from '../ui';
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
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true); // follow new messages unless the reader scrolled up
  const [unseen, setUnseen] = useState(false);
  const [sending, setSending] = useState(false);
  const held = useRef<MediaStream | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const f = () => setOnline(navigator.onLine);
    addEventListener('online', f); addEventListener('offline', f);
    return () => { alive.current = false; held.current?.getTracks().forEach((x) => x.stop()); removeEventListener('online', f); removeEventListener('offline', f); };
  }, []);
  const toBottom = () => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; stick.current = true; setUnseen(false); };
  useEffect(() => {
    const last = room.messages[room.messages.length - 1];
    if (stick.current || (last && last.sender_slot === room.match?.slot)) toBottom(); else setUnseen(true);
  }, [room.messages.length]);
  useEffect(() => { if (stick.current) toBottom(); }, [room.typing, emoji]);
  useEffect(() => {
    setReveal(false); setReporting(false); setNeedTap(false); setDraft(''); setEmoji(false); setUnseen(false); stick.current = true;
    if (room.match) setNotice('');
  }, [room.match?.session_id]);
  // the composer grows with its text, up to a few lines
  useEffect(() => { const el = composer.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 128)}px`; }, [draft]);

  const inRoom = Boolean(room.match) && (room.phase === 'matched' || room.phase === 'ended');
  // Follow the visible area, which shrinks when the on-screen keyboard opens.
  useEffect(() => {
    if (!inRoom) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    const fit = () => {
      root.style.setProperty('--vvh', `${vv?.height ?? innerHeight}px`);
      root.style.setProperty('--vvt', `${vv?.offsetTop ?? 0}px`);
      if (stick.current) toBottom();
    };
    fit(); vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit); addEventListener('resize', fit);
    root.style.overflow = 'hidden';
    return () => {
      vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); removeEventListener('resize', fit);
      root.style.overflow = '';
    };
  }, [inRoom]);

  async function submit() {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    if (await room.send(body)) { setDraft((d) => (d.trim() === body ? '' : d)); setEmoji(false); }
    setSending(false);
  }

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

  const alerts = <>
    {errorText && <p role="alert" className="glass px-3 py-2 text-rose-200">{errorText}</p>}
    {notice && <p role="status" className="glass px-3 py-2 text-emerald-200">{notice}</p>}
  </>;
  const statusText = <span role="status" data-testid="status">{status}</span>;
  const localVideo = (
    <>
      <Media stream={stream} kind="video" muted className="w-full h-full object-cover -scale-x-100" />
      <span className="absolute top-1 left-1 glass px-2 text-xs">{t.you}</span>
    </>
  );

  // Lobby: preferences and searching, inside the normal site layout.
  if (!inRoom || !m) return (
    <div className="space-y-3 max-w-2xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{title}</h1>
        {status && <span className="glass px-3 py-1 text-sm">{statusText}</span>}
      </div>
      {alerts}
      {room.phase === 'idle' && <Card className="space-y-4"><Preferences compact /><button className="btn primary w-full" onClick={room.search}>{t.find}</button></Card>}
      {room.phase === 'searching' && <Card className="flex flex-col items-center gap-6 py-10"><div className="orbit" /><p>{t.searching}</p><button className="btn" onClick={room.cancel}>{t.cancel}</button></Card>}
      {mode === 'video' && room.phase === 'searching' && <div className="relative glass overflow-hidden aspect-video max-h-[40dvh] mx-auto" data-testid="local">{localVideo}</div>}
    </div>
  );

  const live = room.phase === 'matched';
  const country = m.partner_country ? countryName(m.partner_country, lang) : '';

  // Room: a full-screen messaging layout. On wide screens the actions move to a sidebar.
  return (
    <div className="room">
      <div className="room-frame">
        <div className="room-brand">
          <Link to="/" className="btn room-icon">← <span className="sr-only">{t.home}</span></Link>
          <span className="room-brandname"><Logo size={28} /> <b>STRANGER CONNECT</b></span>
        </div>

        <header className="room-head">
          <div className="room-avatar" aria-hidden="true">{flag(m.partner_country)}{live && room.here && <span className="room-dot" />}</div>
          <div className="min-w-0">
            <h1 className="font-bold truncate">{t.stranger}{country && ` · ${country}`}</h1>
            <p className="text-xs text-white/60 truncate">{statusText}{live && room.here && ` · ${t.online}`}</p>
          </div>
        </header>

        <nav className="room-actions">
          <button className="btn primary" onClick={() => { setNotice(''); room.next(); }}>{t.next}</button>
          {mode === 'text' && live && <button className="btn danger" onClick={room.end}>{t.end}</button>}
          <button className="btn" onClick={() => confirm(t.confirmBlock) && act(room.block, t.blocked)}>{t.block}</button>
          <button className="btn" aria-expanded={reporting} onClick={() => setReporting(!reporting)}>{t.report}</button>
          <p className="room-tip">{t.safetyBody[0]}</p>
        </nav>

        <div className="room-alerts">{alerts}</div>

        <main className="room-body">
          {mode === 'text' && (
            <div ref={scroller} className="room-messages" data-testid="messages" aria-live="polite"
              onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; if (stick.current) setUnseen(false); }}>
              <div className="room-thread">
                {room.messages.map((x, i) => {
                  const mine = x.sender_slot === m.slot;
                  const lastOfGroup = room.messages[i + 1]?.sender_slot !== x.sender_slot;
                  return (
                    <div key={x.id} className={`msg ${mine ? 'msg-mine' : ''} ${lastOfGroup ? 'msg-last' : ''}`}>
                      {!mine && <span className="msg-avatar" aria-hidden="true">{lastOfGroup && flag(m.partner_country)}</span>}
                      <div className="msg-bubble">
                        {x.body}<time>{new Date(x.created_at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}</time>
                      </div>
                    </div>
                  );
                })}
                {room.typing && <p className="text-sm text-white/60 animate-pulse pl-9">{t.typing}</p>}
              </div>
            </div>
          )}
          {mode === 'video' && (
            <div className="room-stage">
              {live && <>
                <div className="absolute inset-0 overflow-hidden" data-testid="remote">
                  <Media stream={room.remote} kind="video" muted={!reveal} className={`w-full h-full object-cover ${reveal ? '' : 'blur-2xl'}`} />
                  {room.remote && !reveal && <button className="btn absolute inset-0 m-auto w-fit h-fit" onClick={() => setReveal(true)}>{t.reveal}</button>}
                </div>
                <div className="room-pip" data-testid="local">{localVideo}</div>
              </>}
              {!live && <p className="m-auto text-white/60">{t.ended}</p>}
            </div>
          )}
          {mode === 'voice' && (
            <div className="room-stage flex-col items-center justify-center gap-4">
              <div className={`text-5xl w-28 h-28 grid place-items-center rounded-full bg-gradient-to-br from-violet-600 to-blue-600 ${room.link === 'connected' && live ? 'animate-pulse' : ''}`}>🎧</div>
              {live && <Media stream={room.remote} kind="audio" onBlocked={() => setNeedTap(true)} />}
              {live && needTap && <button className="btn" onClick={(e) => { (e.currentTarget.parentElement!.querySelector('audio') as HTMLAudioElement).play(); setNeedTap(false); }}>{t.tapAudio}</button>}
              {!live && <p className="text-white/60">{t.ended}</p>}
            </div>
          )}
          {unseen && <button className="btn primary room-jump" onClick={toBottom}>↓ {t.newMessages}</button>}
          {reporting && (
            <Card className="room-report"><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act(() => room.report(reason, details), t.reported); }}>
              <label className="block">{t.reason}<select className="field" value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(t.reasons).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="block">{t.details}<textarea className="field" maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)} /></label>
              <div className="flex gap-2"><button className="btn danger">{t.submit}</button><button type="button" className="btn" onClick={() => setReporting(false)}>{t.cancel}</button></div>
            </form></Card>
          )}
        </main>

        <footer className="room-foot">
          {mode === 'text' && <>
            {emoji && <div className="room-emoji">{EMOJI.map((e) => <button key={e} type="button" onPointerDown={(x) => x.preventDefault()} onClick={() => setDraft((d) => (d + e).slice(0, 1000))}>{e}</button>)}</div>}
            <form className="room-composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <button type="button" className="btn room-icon" disabled={!live} onPointerDown={(e) => e.preventDefault()} aria-label={t.emoji} aria-expanded={emoji} onClick={() => setEmoji(!emoji)}>😊</button>
              <textarea ref={composer} rows={1} className="field room-input" value={draft} maxLength={1000} disabled={!live} placeholder={t.type}
                onChange={(e) => { setDraft(e.target.value); room.sendTyping(); }}
                onKeyDown={(e) => {
                  // keyboard: Enter sends, Shift+Enter adds a line. Touch: Enter adds a line, the button sends.
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); submit(); }
                }} />
              <button className="btn primary room-send" onPointerDown={(e) => e.preventDefault()} disabled={!live || sending || !draft.trim()}>{t.send}</button>
            </form>
          </>}
          {mode !== 'text' && live && (
            <div className="room-controls">
              <button className="btn" aria-pressed={!mic} onClick={() => { toggle('audio', !mic); setMic(!mic); }}>{mic ? t.mute : t.unmute}</button>
              {mode === 'video' && <button className="btn" aria-pressed={!cam} onClick={() => { toggle('video', !cam); setCam(!cam); }}>{cam ? t.camOff : t.camOn}</button>}
              <button className="btn danger" onClick={room.end}>{t.endCall}</button>
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}
