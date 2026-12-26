// Runs the edge function's handler with Deno and the database call mocked.
import { createHmac } from 'node:crypto';
let handler: any, active = true;
const vars: any = { TURN_URLS: 'turn:turn.example:3478', TURN_SECRET: 's3cret', ALLOWED_ORIGIN: 'https://x.example', SUPABASE_URL: 'http://sb', SUPABASE_ANON_KEY: 'k' };
(globalThis as any).Deno = { env: { get: (k: string) => vars[k] }, serve: (h: any) => (handler = h) };
(globalThis as any).fetch = async () => Response.json({ active, suspended: false });
await import('../supabase/functions/turn-credentials/index.ts');
const req = () => new Request('http://f', { method: 'POST', body: JSON.stringify({ session_id: 'abc' }) });
const ice = (await (await handler(req())).json()).iceServers[0];
const good = ice.credential === createHmac('sha1', 's3cret').update(ice.username).digest('base64');
active = false;
const denied = (await handler(req())).status === 403;
console.log(good ? 'PASS' : 'FAIL', 'coturn-compatible credential'); console.log(denied ? 'PASS' : 'FAIL', 'refused without a live session');
process.exit(good && denied ? 0 : 1);
