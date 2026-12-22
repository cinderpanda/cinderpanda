// What comes before the app: the terms, at the first start and again whenever they change. The app itself
// isn't even there before they are accepted the first time, and the core refuses to work until then.
import { useCallback, useEffect, useState } from 'react';
import type { TermsState } from '../shared/terms.ts';
import { App } from './App.tsx';
import { api, onEvent } from './bridge.ts';
import { resolveLanguage, setLanguage } from './i18n/index.ts';
import { applyLook } from './look.ts';
import { AskTerms } from './Terms.tsx';

export function Start() {
  const [state, setState] = useState<TermsState>();
  const [error, setError] = useState('');
  const look = useCallback(async () => {
    const now = await api('terms');
    if (now.due) { // the app may not be there yet to set these
      const { settings } = await api('bootstrap');
      applyLook(settings, settings.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : settings.theme === 'dark');
      await setLanguage(resolveLanguage(settings.language));
    }
    setState(now);
  }, []);
  useEffect(() => {
    const again = () => { look().catch((e) => setError(e instanceof Error ? e.message : String(e))); };
    again();
    return onEvent((e) => { if (e.type === 'terms' || e.type === 'core-restarted') again(); });
  }, [look]);
  if (!state) return error ? <p className="terms-error">{error}</p> : null;
  // Newer terms can arrive while the app is open. It stays there underneath, so nothing typed is lost.
  return <>{state.accepted && <App />}{state.due && <AskTerms key={state.terms.updated} state={state} onDone={setState} />}</>;
}
