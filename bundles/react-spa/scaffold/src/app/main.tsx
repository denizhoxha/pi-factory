import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// The entry of {{name}}: it mounts the app and does nothing else.
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
