// Issues short-lived TURN credentials (coturn "use-auth-secret") to people in a live call.
// Secrets: TURN_URLS (comma separated), TURN_SECRET, ALLOWED_ORIGIN. SUPABASE_URL/ANON_KEY are provided.
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

export async function hmac(secret: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
  return btoa(String.fromCharCode(...sig));
}

Deno.serve(async (req) => {
  const headers = {
    'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Content-Type': 'application/json',
  };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { headers });

  const { session_id } = await req.json().catch(() => ({}));
  if (typeof session_id !== 'string') return reply(400, { error: 'session_id required' });
  // heartbeat runs as the caller, so it verifies both the login and the live match
  const check = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/heartbeat`, {
    method: 'POST',
    headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: req.headers.get('Authorization') ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_session: session_id }),
  });
  const state = check.ok ? await check.json() : null;
  if (!state?.active || state.suspended) return reply(403, { error: 'no active session' });

  const urls = (Deno.env.get('TURN_URLS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const secret = Deno.env.get('TURN_SECRET');
  if (!urls.length || !secret) return reply(200, { iceServers: [] });
  const username = `${Math.floor(Date.now() / 1000) + 3600}:${session_id}`;
  return reply(200, { iceServers: [{ urls, username, credential: await hmac(secret, username) }] });
});
