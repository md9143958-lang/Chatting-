import type { Dict } from './i18n';

/** Plain-language text for the Supabase Auth errors people can actually hit. */
export function authMessage(t: Dict, e: any): string {
  if (e?.code === 'anonymous_provider_disabled') return t.guestOff;
  if (e?.code === 'over_email_send_rate_limit' || e?.code === 'over_request_rate_limit') return t.mailLimit;
  return `${t.err_generic} (${e?.message ?? e})`;
}

// Read at load time: a failed email link comes back with the error in the URL fragment.
export const linkFailed = new URLSearchParams(location.hash.slice(1)).get('error_code') === 'otp_expired';
