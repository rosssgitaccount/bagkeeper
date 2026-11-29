import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';
import { bootSync } from './sync';
import { getMeta, setMeta } from './db/db';

registerSW({ immediate: true });

async function requestPersistence() {
  try {
    if (!(await getMeta<number>('firstRunAt', 0))) await setMeta('firstRunAt', Date.now());
    if (await getMeta<boolean>('persistRequested', false)) return;
    await setMeta('persistRequested', true);
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    /* not supported */
  }
}

void requestPersistence();
void bootSync();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
