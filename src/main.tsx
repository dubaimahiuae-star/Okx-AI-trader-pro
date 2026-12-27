import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const rawFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  if (!init.method || init.method === 'GET') return rawFetch(input, init);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${localStorage.getItem('adminToken') ?? ''}`);
  const res = await rawFetch(input, { ...init, headers });
  if (res.status === 401) {
    const t = window.prompt('Admin token (then repeat the action)');
    if (t) localStorage.setItem('adminToken', t.trim());
  }
  return res;
};

createRoot(document.getElementById('root')!).render(<App />);
