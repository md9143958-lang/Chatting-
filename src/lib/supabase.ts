import { createClient } from '@supabase/supabase-js';

declare const process: { env: Record<string, string> }; // replaced at build time
export const env = {
  url: process.env.VITE_SUPABASE_URL,
  key: process.env.VITE_SUPABASE_ANON_KEY,
  stun: process.env.VITE_STUN_URLS,
  turnstile: process.env.VITE_TURNSTILE_SITE_KEY,
  contact: process.env.VITE_CONTACT_EMAIL,
};
export const configured = Boolean(env.url && env.key);
export const supabase = configured ? createClient(env.url, env.key) : (null as any);

export async function rpc<T = any>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
