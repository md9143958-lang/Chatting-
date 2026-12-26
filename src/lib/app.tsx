import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase, rpc, configured } from './supabase';
import { dictionaries, type Dict, type UiLang } from './i18n';

export type Profile = {
  id: string; country: string | null; languages: string[]; want_country: string | null; want_language: string | null;
  ui_lang: UiLang; age_confirmed_at: string | null; created_at: string; suspended_until: string | null; role: 'admin' | 'moderator' | null;
};
type Ctx = {
  t: Dict; lang: UiLang; setLang: (l: UiLang) => void;
  user: any; profile: Profile | null; booting: boolean; error: string;
  refresh: () => Promise<void>; startGuest: (captchaToken?: string) => Promise<void>;
};
const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setL] = useState<UiLang>(() => {
    const s = store.get('lang') ?? navigator.language.slice(0, 2);
    return s in dictionaries ? (s as UiLang) : 'en';
  });
  const [user, setUser] = useState<any>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [booting, setBooting] = useState(configured);
  const [error, setError] = useState('');
  const setLang = (l: UiLang) => { setL(l); store.set('lang', l); document.documentElement.lang = l; };

  const refresh = useCallback(async () => {
    if (!configured) return;
    try {
      const { data } = await supabase.auth.getSession();
      setUser(data.session?.user ?? null);
      setProfile(data.session ? await rpc<Profile>('ensure_profile') : null);
      setError('');
    } catch (e: any) { setError(e.message); }
    setBooting(false);
  }, []);

  const startGuest = async (captchaToken?: string) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      const { error } = await supabase.auth.signInAnonymously({ options: { captchaToken } });
      if (error) throw error;
    }
    await refresh();
  };

  useEffect(() => {
    document.documentElement.lang = lang;
    if (!configured) return;
    refresh();
    // defer: calling Supabase inside this callback can deadlock the auth client
    const { data } = supabase.auth.onAuthStateChange(() => setTimeout(refresh, 0));
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  return <C.Provider value={{ t: dictionaries[lang], lang, setLang, user, profile, booting, error, refresh, startGuest }}>{children}</C.Provider>;
}
