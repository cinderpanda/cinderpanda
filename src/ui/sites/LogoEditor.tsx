// Choosing a logo: an own picture, moved and sized in a square, or a placeholder. Nothing is saved
// here. Whoever shows this gets the finished picture.
import { ImageUp, Maximize, Minimize, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.ts';
import { Logo, Letters } from '../Logo.tsx';
import { Segments } from '../settings/Looks.tsx';
import { PLACEHOLDERS } from './brands.ts';

export type LogoChoice = { kind: 'letters' } | { kind: 'brand'; brand: string } | { kind: 'own'; data?: Uint8Array; url: string }; // without data: the one that is saved already
const SIZE = 256; // of the saved picture
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
const MOST = 15_000_000;

const bytes = (url: string) => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const read = (file: Blob) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('unreadable')); r.readAsDataURL(file); });

export function LogoPick({ name, value, onChange }: { name: string; value: LogoChoice; onChange(v: LogoChoice): void }) {
  const [from, setFrom] = useState<'own' | 'brand'>(value.kind === 'brand' ? 'brand' : 'own');
  const [image, setImage] = useState<HTMLImageElement>();
  const [place, setPlace] = useState({ zoom: 1, x: 0, y: 0 }); // x and y: where its middle is, away from the middle of the square
  const [problem, setProblem] = useState('');
  const [query, setQuery] = useState('');
  const [over, setOver] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number }>(undefined);

  // A vector picture without a size of its own is taken as a square.
  const w = image?.naturalWidth || SIZE;
  const h = image?.naturalHeight || SIZE;
  const fit = SIZE / Math.max(w, h); // all of it is in the square
  const fill = SIZE / Math.min(w, h) / fit; // the square is full

  const take = async (file?: File) => {
    if (!file) return;
    setProblem('');
    const type = TYPES[file.name.split('.').at(-1)!.toLowerCase()];
    if (!type) return setProblem(t('Choose a PNG, JPG, SVG or WebP picture.'));
    if (file.size > MOST) return setProblem(t('This picture is larger than 15 MB. Choose a smaller one.'));
    try {
      const img = new Image();
      // As an image, a vector picture can neither run anything nor load anything from the internet.
      img.src = await read(new Blob([file], { type }));
      await img.decode();
      setPlace({ zoom: 1, x: 0, y: 0 });
      setImage(img);
    } catch { setProblem(t('This picture could not be opened.')); }
  };
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !image) return;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.imageSmoothingQuality = 'high';
    const [dw, dh] = [w * fit * place.zoom, h * fit * place.zoom];
    ctx.drawImage(image, SIZE / 2 + place.x - dw / 2, SIZE / 2 + place.y - dh / 2, dw, dh);
    const timer = setTimeout(() => { const url = c.toDataURL('image/png'); onChange({ kind: 'own', url, data: bytes(url) }); }, 120);
    return () => clearTimeout(timer);
  }, [image, place]);
  const move = (dx: number, dy: number) => setPlace((p) => ({ ...p, x: Math.max(-SIZE, Math.min(SIZE, p.x + dx)), y: Math.max(-SIZE, Math.min(SIZE, p.y + dy)) }));

  const words = query.trim().toLowerCase();
  const brands = PLACEHOLDERS.filter(([, n]) => n.toLowerCase().includes(words));
  return (
    <div className="logo-pick">
      <Segments label={t('Logo')} value={from} options={[['own', t('Your own picture')], ['brand', t('A placeholder')]] as const} onChange={(v) => setFrom(v as 'own' | 'brand')} />
      {from === 'own' ? (
        <div className={`logo-own${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); void take(e.dataTransfer.files[0]); }}>
          <div className="logo-stage">
            {image ? (
              <canvas ref={canvas} width={SIZE} height={SIZE} tabIndex={0} role="img" aria-label={t('Preview of the logo. Drag it, or use the arrow keys, to move it')}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY }; }}
                onPointerMove={(e) => { const d = drag.current; if (!d) return; const s = SIZE / e.currentTarget.clientWidth; move((e.clientX - d.x) * s, (e.clientY - d.y) * s); drag.current = { x: e.clientX, y: e.clientY }; }}
                onPointerUp={() => { drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}
                onWheel={(e) => setPlace((p) => ({ ...p, zoom: Math.max(.2, Math.min(6, p.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))) }))}
                onKeyDown={(e) => { const by = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[e.key]; if (by) { e.preventDefault(); move(by[0]!, by[1]!); } }} />
            ) : value.kind === 'own' && value.url ? <img src={value.url} alt="" /> : <Letters name={name} size={96} />}
          </div>
          <div className="logo-tools">
            <button type="button" onClick={() => picker.current?.click()}><ImageUp size={15} />{image || value.kind === 'own' ? t('Choose another picture') : t('Choose a picture')}</button>
            <input ref={picker} type="file" hidden accept=".png,.jpg,.jpeg,.svg,.webp" aria-label={t('Picture for the logo')} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
            {image ? (
              <>
                <label className="slider"><span>{t('Size')}</span><input type="range" min={20} max={600} value={Math.round(place.zoom * 100)} style={{ '--at': `${(place.zoom * 100 - 20) / 5.8}%` } as React.CSSProperties} onChange={(e) => setPlace((p) => ({ ...p, zoom: +e.target.value / 100 }))} /><output>{Math.round(place.zoom * 100)} %</output></label>
                <div className="row"><button type="button" className="quiet" onClick={() => setPlace({ zoom: 1, x: 0, y: 0 })}><Minimize size={15} />{t('Show all of it')}</button><button type="button" className="quiet" onClick={() => setPlace({ zoom: fill, x: 0, y: 0 })}><Maximize size={15} />{t('Fill the square')}</button></div>
                <p className="hint">{t('Drag the picture to move it. What is see-through stays see-through.')}</p>
              </>
            ) : <p className="hint">{t('PNG, JPG, SVG or WebP. You can also drop it here.')}</p>}
            {value.kind !== 'letters' && <button type="button" className="link" onClick={() => { setImage(undefined); onChange({ kind: 'letters' }); }}>{t('Use the first letter instead')}</button>}
            {problem && <p className="problem" role="alert">{problem}</p>}
          </div>
        </div>
      ) : (
        <>
          <p className="hint">{t('Placeholders help you to tell websites apart. They belong to their companies and don\'t say who runs a website. You can put your own picture in their place at any time.')}</p>
          <label className="search"><Search size={15} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search logos')} /></label>
          <div className="brand-grid" role="radiogroup" aria-label={t('Placeholders')}>
            {brands.map(([id, label]) => <button type="button" key={id} role="radio" aria-checked={value.kind === 'brand' && value.brand === id} onClick={() => { setImage(undefined); onChange({ kind: 'brand', brand: id }); }}><Logo brand={id} name={label} size={30} /><span>{label}</span></button>)}
            {!brands.length && <p className="none">{t('No logo matches that.')}</p>}
          </div>
        </>
      )}
    </div>
  );
}
