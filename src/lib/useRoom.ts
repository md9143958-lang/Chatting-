import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, rpc } from './supabase';
import { createPeer, iceServers, type Signal } from './webrtc';

export type Mode = 'text' | 'voice' | 'video';
export type Match = { session_id: string; slot: 'a' | 'b'; partner_country: string | null; partner_languages: string[] };
export type Msg = { id: number; sender_slot: 'a' | 'b'; body: string; created_at: string };
export type Phase = 'idle' | 'searching' | 'matched' | 'ended';
export type Link = 'connecting' | 'connected' | 'reconnecting' | 'failed';

export function useRoom(mode: Mode, stream: MediaStream | null) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [match, setMatch] = useState<Match | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [link, setLink] = useState<Link>('connecting');
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [typing, setTyping] = useState(false);
  const [here, setHere] = useState(false);
  const [error, setError] = useState('');
  const gen = useRef(0);                         // cancels stale async work
  const cleanup = useRef<() => void>(() => {});
  const channel = useRef<any>(null);
  const lastTyping = useRef(0);

  const teardown = useCallback(() => {
    gen.current++; cleanup.current(); cleanup.current = () => {}; channel.current = null;
    setRemote(null); setTyping(false); setHere(false);
  }, []);

  const finish = useCallback(() => { teardown(); setPhase('ended'); }, [teardown]);

  async function connect(m: Match, id: number) {
    const timers: number[] = [];
    let peer: ReturnType<typeof createPeer> | null = null;
    let typingTimer = 0;
    setMatch(m); setMessages([]); setLink('connecting'); setPhase('matched');
    const ice = mode === 'text' ? [] : await iceServers(m.session_id);
    await supabase.realtime.setAuth();
    if (id !== gen.current) return;

    const ch = supabase.channel(`session:${m.session_id}`, { config: { private: true, presence: { key: m.slot } } });
    channel.current = ch;
    const load = async () => {
      const { data } = await supabase.from('messages').select('id,sender_slot,body,created_at').eq('session_id', m.session_id).order('id');
      if (data && id === gen.current) setMessages(data);
    };
    cleanup.current = () => { timers.forEach(clearInterval); clearTimeout(typingTimer); peer?.close(); supabase.removeChannel(ch); };

    if (stream) {
      peer = createPeer({
        slot: m.slot, stream, ice,
        send: (s: Signal) => ch.send({ type: 'broadcast', event: 'signal', payload: s }),
        onRemote: setRemote,
        onState: (s) => {
          if (s === 'connected') { setLink('connected'); rpc('mark_connected', { p_session: m.session_id }).catch(() => {}); }
          else if (s === 'disconnected') setLink('reconnecting');
          else if (s === 'failed') setLink('failed');
        },
      });
    }
    ch.on('broadcast', { event: 'signal' }, ({ payload }: any) => peer?.signal(payload))
      .on('broadcast', { event: 'typing' }, () => { setTyping(true); clearTimeout(typingTimer); typingTimer = window.setTimeout(() => setTyping(false), 2000); })
      .on('presence', { event: 'sync' }, () => setHere(Object.keys(ch.presenceState()).some((k) => k !== m.slot)));
    if (mode === 'text') {
      ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `session_id=eq.${m.session_id}` },
        () => { setTyping(false); load(); });
      timers.push(window.setInterval(load, 5000)); // safety net if a realtime event is missed
    }
    ch.subscribe((status: string) => {
      if (id !== gen.current) return;
      if (status === 'SUBSCRIBED') {
        ch.track({ at: Date.now() });
        if (mode === 'text') { setLink('connected'); rpc('mark_connected', { p_session: m.session_id }).catch(() => {}); load(); }
        else peer?.start();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setLink('reconnecting');
    });
    timers.push(window.setInterval(async () => {
      try {
        const s = await rpc('heartbeat', { p_session: m.session_id });
        if (id === gen.current && !s.active) finish();
      } catch { /* offline: try again next tick */ }
    }, 3000));
  }

  async function search() {
    teardown();
    const id = gen.current;
    setError(''); setMatch(null); setMessages([]); setPhase('searching');
    try { await rpc('leave_chat'); } catch { /* find_match reports errors */ }
    if (id !== gen.current) return;
    const poll = async () => {
      try {
        const m = await rpc<Match | null>('find_match', { p_mode: mode });
        if (id !== gen.current) { if (m) rpc('leave_chat').catch(() => {}); return; }
        if (m) await connect(m, id);
        else { const t = window.setTimeout(poll, 1500); cleanup.current = () => clearTimeout(t); }
      } catch (e: any) { if (id === gen.current) { setError(e.message); setPhase('idle'); } }
    };
    await poll();
  }

  const stop = async (to: Phase) => {
    teardown(); setPhase(to);
    try { await rpc('leave_chat'); } catch (e: any) { setError(e.message); }
  };

  useEffect(() => () => { teardown(); rpc('leave_chat').catch(() => {}); }, [mode, teardown]);

  return {
    phase, match, messages, link, remote, typing, here, error, setError,
    search,
    next: async () => { await stop('searching'); await search(); },
    end: () => stop('ended'),
    cancel: () => stop('idle'),
    async send(body: string) {
      if (!match) return false;
      try {
        const r = await rpc('send_message', { p_session: match.session_id, p_body: body });
        if (!r.ok) { setError(r.code); if (r.code === 'suspended' || r.code === 'ended') finish(); return false; }
        setError('');
        const { data } = await supabase.from('messages').select('id,sender_slot,body,created_at').eq('session_id', match.session_id).order('id');
        if (data) setMessages(data);
        return true;
      } catch (e: any) { setError(e.message); return false; }
    },
    sendTyping() {
      if (Date.now() - lastTyping.current < 1200) return;
      lastTyping.current = Date.now();
      channel.current?.send({ type: 'broadcast', event: 'typing', payload: {} });
    },
    async block() { if (!match) return; await rpc('block_partner', { p_session: match.session_id }); finish(); },
    async report(reason: string, details: string) {
      if (!match) return;
      await rpc('report_partner', { p_session: match.session_id, p_reason: reason, p_details: details }); finish();
    },
  };
}
