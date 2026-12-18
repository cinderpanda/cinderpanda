import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './fonts.ts';
import { applyRemembered } from './look.ts';
import './styles/base.css';
import './styles/companion.css';
import './styles/settings.css';
import './styles/panels.css';

applyRemembered();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
