import { useEffect, useState, type ReactNode } from 'react';
export function navigate(to: string) { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')); scrollTo(0, 0); }
export function usePath() {
  const [p, set] = useState(location.pathname);
  useEffect(() => { const f = () => set(location.pathname); addEventListener('popstate', f); return () => removeEventListener('popstate', f); }, []);
  return p;
}
export function Link({ to, className, children, onClick }: { to: string; className?: string; children: ReactNode; onClick?: () => void }) {
  return <a href={to} className={className} onClick={(e) => {
    if (e.metaKey || e.ctrlKey || e.button) return;
    e.preventDefault(); onClick?.(); navigate(to);
  }}>{children}</a>;
}
