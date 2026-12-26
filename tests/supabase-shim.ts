// TESTING ONLY: a tiny stand-in for @supabase/supabase-js that talks to tests/server.ts.
const KEY = 'test-session';
const session = () => JSON.parse(localStorage.getItem(KEY) || 'null');
const call = async (path: string, body: object) => (await fetch(path, { method: 'POST', body: JSON.stringify({ ...body, session: session() }) })).json();
export function createClient() {
  const listeners: (() => void)[] = [];
  const set = (s: any) => { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); listeners.forEach((f) => f()); };
  return {
    auth: {
      getSession: async () => { const s = session(); return { data: { session: s && { user: s } } }; },
      signInAnonymously: async () => { const r = await call('/signup', {}); set(r); return { error: null }; },
      signInWithOtp: async () => ({ error: null }), updateUser: async () => ({ error: null }),
      signOut: async () => set(null),
      onAuthStateChange: (f: () => void) => { listeners.push(f); return { data: { subscription: { unsubscribe() {} } } }; },
    },
    rpc: (fn: string, args: object = {}) => call('/rpc', { fn, args }),
    from: () => ({ select: () => ({ eq: (_: string, id: string) => ({ order: () => call('/messages', { id }) }) }) }),
    functions: { invoke: async () => ({ data: { iceServers: [] } }) },
    realtime: { setAuth: async () => {} },
    removeChannel: (c: any) => c.close(),
    channel(topic: string, opts: any) {
      let ws: WebSocket, state: any = {};
      const on: any[] = [];
      const ch = {
        on(type: string, f: any, cb: any) { on.push({ type, event: f.event, cb }); return ch; },
        subscribe(cb: (s: string) => void) {
          ws = new WebSocket(`ws://${location.host}/ws`);
          ws.onopen = () => ws.send(JSON.stringify({ t: 'join', topic, key: opts.config.presence.key, session: session() }));
          ws.onmessage = (e) => {
            const m = JSON.parse(e.data);
            if (m.t === 'joined') return cb('SUBSCRIBED');
            if (m.t === 'denied') return cb('CHANNEL_ERROR');
            if (m.t === 'presence') state = m.state;
            on.filter((h) => h.type === m.t && (m.t === 'presence' || m.t === 'postgres_changes' || h.event === m.event)).forEach((h) => h.cb({ payload: m.payload }));
          };
          return ch;
        },
        send(m: any) { ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'broadcast', event: m.event, payload: m.payload })); },
        track() { ws.send(JSON.stringify({ t: 'track' })); },
        presenceState: () => state,
        close() { ws?.close(); },
      };
      return ch;
    },
  };
}
