import React from 'react';
import ReactDOM from 'react-dom/client';
import { applyTheme, readStoredTheme } from './lib/theme';
import './i18n';
import './index.css';
import App from './App';

applyTheme(readStoredTheme());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
