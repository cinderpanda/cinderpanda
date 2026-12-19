// A failure in plain words that the user and the model can act on.
export class DocError extends Error {}
export type Cell = string | number | boolean | null;
export interface Sheet { name: string; rows: Cell[][] }
export interface Change { find: string; replace: string; every?: boolean }

export const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);
export const count = (text: string, find: string) => (find ? text.split(find).length - 1 : 0);
export function checkCount(n: number, c: Change) {
  if (!c.find) throw new DocError('Say which text to replace.');
  if (!n) throw new DocError(`"${short(c.find)}" is not in the document. Read it and copy the text exactly. Nothing was changed.`);
  if (n > 1 && !c.every) throw new DocError(`"${short(c.find)}" is in there ${n} times. Use more of the text around it, or set every to true. Nothing was changed.`);
}
