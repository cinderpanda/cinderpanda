// Some models write their thinking into the reply itself, between marks such as <think> or
// Google's <thought>. This takes it out while the reply is still arriving, so it never ends up in
// the answer, in the chat's history or in the next request. The marks can be cut in two by the way
// replies are sent, and the last one is sometimes missing.
const TAGS = ['think', 'thinking', 'thought', 'reasoning'];
const OPEN = new RegExp(`^\\s*<(${TAGS.join('|')})>`, 'i');
const CLOSE_ALONE = /(^|\n)[ \t]*<\/(think|thinking|thought|reasoning)>\s*/i;
const couldOpen = (s: string) => { const x = s.trimStart().toLowerCase(); return !x || TAGS.some((t) => `<${t}>`.startsWith(x)); };

export class Thoughts {
  text = ''; // the answer so far
  thought = '';
  private held = '';
  private state: 'start' | 'in' | 'out' = 'start';
  private close = '';
  private seen = false;

  push(piece: string) {
    if (this.state === 'out') { this.add(piece); return; }
    this.held += piece;
    for (;;) {
      if (this.state === 'start') {
        const open = OPEN.exec(this.held);
        if (open) { this.state = 'in'; this.seen = true; this.close = `</${open[1].toLowerCase()}>`; this.held = this.held.slice(open[0].length); continue; }
        if (couldOpen(this.held)) return; // not clear yet
        this.state = 'out';
        const rest = this.held;
        this.held = '';
        this.add(this.seen && !this.text ? rest.trimStart() : rest);
        return;
      }
      const end = this.held.toLowerCase().indexOf(this.close);
      if (end >= 0) { this.thought += this.held.slice(0, end); this.held = this.held.slice(end + this.close.length); this.state = 'start'; continue; }
      const keep = Math.min(this.held.length, this.close.length - 1); // may be the beginning of the mark
      this.thought += this.held.slice(0, this.held.length - keep);
      this.held = this.held.slice(this.held.length - keep);
      return;
    }
  }
  // Some programs swallow the first mark, so a reply begins with thoughts and only the end shows it.
  private add(piece: string) {
    this.text += piece;
    if (this.seen || !piece.includes('>')) return;
    const end = CLOSE_ALONE.exec(this.text);
    if (!end || this.text.slice(0, end.index).includes('```')) return;
    this.seen = true;
    this.thought += this.text.slice(0, end.index);
    this.held = this.text.slice(end.index + end[0].length);
    this.text = '';
    this.state = 'start';
    if (this.held) this.push('');
  }
  end() {
    if (this.state === 'in') this.thought += this.held; else if (this.held.trim()) this.text += this.held;
    this.held = '';
  }
}
