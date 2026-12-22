// Building blocks of the guide pages.
import type { ReactNode } from 'react';
import { t } from '../i18n/index.ts';

// long: one row each, for whole sentences.
export const Needs = ({ rows, long }: { rows: [string, string][]; long?: boolean }) => <dl className={long ? 'needs long' : 'needs'}>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
export const Steps = ({ children }: { children: ReactNode }) => <ol className="guide-steps">{children}</ol>;
export const Trouble = ({ rows }: { rows: [string, string][] }) => <><h4>{t('If something goes wrong')}</h4><div className="trouble">{rows.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></>;
