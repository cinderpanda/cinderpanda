export function Switch({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange(v: boolean): void }) {
  return <label className="field"><span>{label}{note && <small>{note}</small>}</span><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>;
}
