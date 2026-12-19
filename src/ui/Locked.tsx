// A model the user's key can't use: why, and what can be done about it. Nothing is sent to it.
import { KeyRound, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { Target } from '../shared/types.ts';
import { api } from './bridge.ts';
import { t, tc } from './i18n/index.ts';

export function Locked({ target, lock, onKeys }: { target: Target; lock: string; onKeys?(): void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const check = async () => {
    setBusy(true); setResult('');
    try {
      const c = await api('checkCloudModel', { id: target.provider, model: target.model });
      if (c.models.find((x) => x.id === target.model)?.access?.open === false) setResult('Asked again just now. The answer is still the same.');
    } catch (e) { setResult((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="locked" role="status">
      <p>{tc(lock)}</p>
      {result && <p className="hint">{tc(result)}</p>}
      <div className="row">
        <button type="button" disabled={busy} onClick={() => { void check(); }}><RefreshCw size={14} className={busy ? 'spin' : ''} />{t('Check again')}</button>
        {onKeys && <button type="button" className="quiet" onClick={onKeys}><KeyRound size={14} />{t('API keys')}</button>}
      </div>
    </div>
  );
}
