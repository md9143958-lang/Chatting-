import { createRoot } from 'react-dom/client';
import { Component, type ReactNode } from 'react';
import { AppProvider } from './lib/app';
import App from './App';

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p style={{ padding: 24 }}>Something went wrong. <a href="/">Reload</a></p> : this.props.children; }
}
createRoot(document.getElementById('root')!).render(<Boundary><AppProvider><App /></AppProvider></Boundary>);
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
