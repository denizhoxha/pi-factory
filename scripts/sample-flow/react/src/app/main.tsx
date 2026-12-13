import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// The entry of shop: it mounts the app and does nothing else.
const you = document.getElementById('you');
if (you) {
  createRoot(you).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
