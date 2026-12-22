// A core whose user has accepted the terms, as every test needs it that is about something else.
import { createCore as create, type CoreOptions } from '../src/core/core.ts';
import { TERMS } from '../src/shared/terms.ts';

export function createCore(options: CoreOptions) {
  const core = create(options);
  core.store.saveTerms({ accepted: { updated: TERMS.updated, at: 1 } });
  return core;
}
