// Turns Chromium's accessibility tree into a short text a model can read. It is what a screen
// reader would get, so hidden things stay out and buttons have the names people see.
// Everything that can be used gets a number: [12] button "Save".

interface AxNode { nodeId: string; ignored?: boolean; role?: { value: string }; name?: { value: string }; value?: { value: unknown }; childIds?: string[]; backendDOMNodeId?: number; properties?: { name: string; value: { value: unknown } }[] }

const USABLE = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'listbox', 'treeitem', 'ColorWell', 'Date', 'DateTime', 'InputTime', 'DisclosureTriangle', 'PopUpButton']);
const NAMES: Record<string, string> = { textbox: 'text field', searchbox: 'search field', combobox: 'list', PopUpButton: 'button', DisclosureTriangle: 'fold-out' };
const BLOCKS = new Set(['paragraph', 'listitem', 'row', 'LayoutTableRow', 'article', 'section', 'region', 'main', 'navigation', 'banner', 'contentinfo', 'form', 'dialog', 'alertdialog', 'alert', 'status', 'generic', 'list', 'table', 'figure', 'blockquote', 'term', 'definition', 'group', 'search', 'complementary', 'code', 'RootWebArea']);
const LANDMARKS: Record<string, string> = { navigation: 'Navigation', dialog: 'Dialog', alertdialog: 'Dialog', alert: 'Alert', search: 'Search', contentinfo: 'Footer', form: 'Form' };
const flat = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim();

export function outline(nodes: AxNode[]): { lines: string[]; refs: number[] } {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const lines: string[] = [];
  const refs: number[] = [];
  let line: string[] = [];
  const flush = () => { const t = line.join(' ').replace(/ ([.,:;!?)])/g, '$1').trim(); line = []; if (t && t !== lines.at(-1)) lines.push(t); };
  const prop = (n: AxNode, name: string) => n.properties?.find((p) => p.name === name)?.value.value;

  const walk = (id: string, depth: number) => {
    const n = byId.get(id);
    if (!n || depth > 400) return;
    const role = n.role?.value ?? '';
    const name = flat(n.name?.value);
    const inside = () => { for (const c of n.childIds ?? []) walk(c, depth + 1); };
    if (n.ignored) return inside();

    if (USABLE.has(role) && n.backendDOMNodeId && !(role === 'option' && !name)) {
      const marks = [
        prop(n, 'disabled') && 'disabled', prop(n, 'checked') === 'true' || prop(n, 'checked') === true ? 'checked' : '', prop(n, 'selected') && 'selected',
        prop(n, 'expanded') === true && 'open', prop(n, 'required') && 'required', prop(n, 'invalid') && prop(n, 'invalid') !== 'false' && 'not valid', prop(n, 'focused') && 'focused',
      ].filter(Boolean).join(', ');
      const value = flat(n.value?.value);
      refs.push(n.backendDOMNodeId);
      line.push(`[${n.backendDOMNodeId}] ${NAMES[role] ?? role}${name ? ` "${name.slice(0, 160)}"` : ''}${value && value !== name ? ` = "${value.slice(0, 160)}"` : ''}${marks ? ` (${marks})` : ''}`);
      // A list shows its choices, everything else is described by its name.
      if (role === 'combobox' || role === 'listbox') { const picks = options(n); if (picks.length) line.push(`choices: ${picks.slice(0, 25).join(', ')}${picks.length > 25 ? ', …' : ''}`); }
      if (role !== 'link') flush();
      return;
    }
    if (role === 'StaticText') { if (name) line.push(name); return; }
    if (role === 'heading') { flush(); line.push(`${'#'.repeat(Math.min(6, Number(prop(n, 'level')) || 2))} ${name}`); flush(); for (const c of n.childIds ?? []) if (has(c)) walk(c, depth + 1); return flush(); }
    if (role === 'image' || role === 'img') { if (name) line.push(`(picture: ${name.slice(0, 120)})`); return; }
    if (role === 'LineBreak') return flush();
    if (/^(cell|gridcell|columnheader|rowheader|LayoutTableCell)$/.test(role)) { if (line.length) line.push('|'); return inside(); }
    if (/^(InlineTextBox|ListMarker)$/.test(role)) return;
    if (BLOCKS.has(role)) { flush(); if (LANDMARKS[role]) { line.push(`-- ${LANDMARKS[role]}${name ? `: ${name}` : ''} --`); flush(); } inside(); return flush(); }
    inside();
  };
  // Links inside headings are still worth a number.
  const has = (id: string): boolean => { const n = byId.get(id); return !!n && (USABLE.has(n.role?.value ?? '') || (n.childIds ?? []).some(has)); };
  const options = (n: AxNode): string[] => (n.childIds ?? []).flatMap((c) => { const x = byId.get(c); return !x ? [] : x.role?.value === 'option' || x.role?.value === 'MenuListOption' ? [flat(x.name?.value)] : options(x); });

  if (nodes[0]) walk(nodes[0].nodeId, 0);
  flush();
  return { lines, refs };
}
