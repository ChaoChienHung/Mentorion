import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ToastProvider } from './components/FeedbackOverlay.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { startOffline } from './offline/mentorion.ts';
import { attachViewer } from './markdown-viewer/viewer.ts';
import { VIEWER_LABELS } from './utils/viewerLabels.ts';
import './markdown-viewer/style.css';
import './index.css';

// Before anything asks the backend: a device with offline use turned on answers from its own copy
startOffline();

// Enlarging figures and copying code, for Markdown shown anywhere in the app
attachViewer(document, {
  labels: VIEWER_LABELS,
  loadText: async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </AuthProvider>
  </StrictMode>,
);
