// Cinderpanda's cursor, drawn over the page it is working in.
//
// This runs in its own script world inside the page: it shares the page's picture, but the page's
// own scripts can't call it, change it or read from it. It shows real input that was sent to the
// page at the same spot; it never replaces that input.
const source = function (this: any) {
  const g = globalThis as any;
  if (g.__cinderpanda) return;
  const svg = 'http://www.w3.org/2000/svg';
  const ORANGE = '#e8601c', INK = '#3e2723';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const style = (el: any, rules: Record<string, string>) => { for (const [k, v] of Object.entries(rules)) el.style.setProperty(k, v, 'important'); };
  let layer: any;
  let arrow: any;
  let scale = 1;

  const ready = () => {
    if (!layer) {
      layer = document.createElement('div');
      layer.setAttribute('popover', 'manual');
      layer.setAttribute('aria-hidden', 'true');
      style(layer, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', 'max-width': 'none', 'max-height': 'none', margin: '0', padding: '0', border: '0', background: 'none', 'pointer-events': 'none', overflow: 'hidden', 'z-index': '2147483647', display: 'block' });
      const root = layer.attachShadow({ mode: 'closed' });
      layer.inside = root;
      arrow = document.createElementNS(svg, 'svg');
      arrow.setAttribute('viewBox', '1.9 1.4 24 24'); // begins at the tip, so the tip is exactly where the click goes
      style(arrow, { position: 'absolute', left: '0', top: '0', width: '26px', height: '26px', 'transform-origin': '0 0', overflow: 'visible', filter: 'drop-shadow(0 2px 3px rgb(0 0 0 / .45))', opacity: '0' });
      for (const [fill, stroke, width] of [['none', '#fff8e7', '3.4'], [ORANGE, INK, '1.7']] as const) {
        const path = document.createElementNS(svg, 'path');
        path.setAttribute('d', 'M2.7 2.2C2.6 7.6 2.6 13 2.8 18.4L6.9 14.9C7.9 17.1 8.9 19.3 9.9 21.4L13.2 19.9C12.3 17.8 11.3 15.7 10.4 13.5L16 13.1C11.7 9.4 7.3 5.7 2.7 2.2Z');
        path.setAttribute('fill', fill); path.setAttribute('stroke', stroke); path.setAttribute('stroke-width', width); path.setAttribute('stroke-linejoin', 'round');
        arrow.append(path);
      }
      root.append(arrow);
    }
    if (!layer.isConnected) document.documentElement.append(layer);
    // Shown again each time, so it stays above dialogs the page opened meanwhile.
    try { if (layer.matches(':popover-open')) layer.hidePopover(); layer.showPopover(); } catch { /* old page modes still show it through z-index */ }
  };
  const ring = (x: number, y: number) => {
    const r = document.createElement('div');
    const size = 34 * scale;
    style(r, { position: 'absolute', left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px`, 'border-radius': '50%', border: `${2.4 * scale}px solid ${ORANGE}`, 'box-sizing': 'border-box', 'box-shadow': `0 0 0 ${1.2 * scale}px ${INK}, inset 0 0 0 ${1.2 * scale}px ${INK}` });
    layer.inside.append(r);
    r.animate([{ transform: 'scale(.25)', opacity: 1 }, { transform: 'scale(1.25)', opacity: 0 }], { duration: calm ? 1 : 520, easing: 'ease-out' }).finished.finally(() => r.remove());
  };

  g.__cinderpanda = {
    place(x: number, y: number, zoom: number) { scale = 1 / zoom; ready(); style(arrow, { opacity: '1', transform: `translate(${x}px, ${y}px) scale(${scale})` }); },
    async move(fx: number, fy: number, x: number, y: number, zoom: number, ms: number) {
      scale = 1 / zoom;
      ready();
      const at = (a: number, b: number) => `translate(${a}px, ${b}px) scale(${scale})`;
      style(arrow, { opacity: '1' });
      if (!calm) await arrow.animate([{ transform: at(fx, fy) }, { transform: at(x, y) }], { duration: ms, easing: 'cubic-bezier(.3,.05,.2,1)' }).finished.catch(() => {});
      style(arrow, { transform: at(x, y) });
    },
    click(x: number, y: number) { ready(); ring(x, y); },
    outline(x: number, y: number, w: number, h: number, ms: number) {
      ready();
      const b = document.createElement('div');
      const gap = 4 * scale;
      style(b, { position: 'absolute', left: `${x - gap}px`, top: `${y - gap}px`, width: `${w + gap * 2}px`, height: `${h + gap * 2}px`, 'box-sizing': 'border-box', border: `${2.5 * scale}px solid ${ORANGE}`, 'border-radius': `${6 * scale}px`, 'box-shadow': `0 0 0 ${4 * scale}px rgb(232 96 28 / .22)` });
      layer.inside.append(b);
      b.animate([{ opacity: 0 }, { opacity: 1, offset: .12 }, { opacity: 1, offset: .75 }, { opacity: 0 }], { duration: ms }).finished.finally(() => b.remove());
    },
    // Screenshots show the page alone.
    hide() { if (layer) style(layer, { visibility: 'hidden' }); },
    show() { if (layer) style(layer, { visibility: 'visible' }); },
  };

  // A click Cinderpanda makes could trigger a page's own "copy" code. Unless the user allowed that, the
  // copy is stopped here, before the page's code can fill the clipboard.
  g.__cinderpandaQuiet = 0;
  for (const type of ['copy', 'cut']) {
    addEventListener(type, (e) => { if (Date.now() < g.__cinderpandaQuiet) { e.preventDefault(); e.stopImmediatePropagation(); g.__cinderpandaCopied = true; } }, true);
  }
};

export const CURSOR = `(${source.toString()})()`;
