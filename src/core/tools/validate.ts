import { ToolError, type Args, type ToolSpec } from './types.ts';

// Checks a model's arguments against the tool's schema. Anything may arrive as text.
export function validateArgs(tool: ToolSpec, raw: Record<string, unknown>): Args {
  const out: Args = {};
  const unknown = Object.keys(raw).filter((k) => !Object.hasOwn(tool.params, k));
  if (unknown.length) {
    throw new ToolError(`Unknown argument: ${unknown.join(', ')}. ${tool.name} accepts: ${Object.keys(tool.params).join(', ') || 'no arguments'}.`);
  }
  for (const [name, spec] of Object.entries(tool.params)) {
    let v = raw[name];
    if (v === undefined || v === null || (v === '' && spec.required && name !== 'content' && name !== 'replace')) {
      if (spec.required) throw new ToolError(`Missing argument: ${name} (${spec.description})`);
      continue;
    }
    if (spec.type === 'integer' || spec.type === 'number') {
      const n = typeof v === 'string' && v.trim() ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new ToolError(`${name} must be a number.`);
      if (spec.type === 'integer' && !Number.isInteger(n)) throw new ToolError(`${name} must be a whole number.`);
      v = n;
    } else if (spec.type === 'array' || spec.type === 'object') {
      if (typeof v === 'string') { v = readJson(v, name); }
      if (spec.type === 'array' ? !Array.isArray(v) : typeof v !== 'object' || v === null || Array.isArray(v)) throw new ToolError(`${name} must be a JSON ${spec.type}.`);
    } else if (spec.type === 'boolean') {
      if (typeof v === 'string' && /^(true|false)$/i.test(v.trim())) v = v.trim().toLowerCase() === 'true';
      if (typeof v !== 'boolean') throw new ToolError(`${name} must be true or false.`);
    } else if (typeof v !== 'string') {
      throw new ToolError(`${name} must be text.`);
    }
    out[name] = v;
  }
  return out;
}

// Small models send lists as text and forget a quote or put a real line break into a word. Only these two
// slips are mended. What comes out goes through the same checks as everything else.
function readJson(text: string, name: string): unknown {
  try { return JSON.parse(text); } catch (e) {
    try { return JSON.parse(mendJson(text)); } catch { throw new ToolError(`${name} must be valid JSON. ${(e as Error).message}`.slice(0, 300)); }
  }
}
export function mendJson(text: string): string {
  const quoted = text.replace(/([{,]\s*"\w+"\s*:\s*)(?!["{[\d\s-]|true\b|false\b|null\b)(?=[^"]*"\s*[,}])/g, '$1"');
  let inside = false;
  let out = '';
  for (let i = 0; i < quoted.length; i++) {
    const c = quoted[i]!;
    if (inside && c === '\\') { out += c + (quoted[++i] ?? ''); continue; }
    if (c === '"') inside = !inside;
    out += inside && c < ' ' ? (c === '\n' ? '\\n' : c === '\t' ? '\\t' : '') : c;
  }
  return out;
}
