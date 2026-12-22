// Cinderpanda.exe is electron.exe with other version texts. A wrong guess must stop, not damage the program.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const script = '../scripts/brand.mjs';
const { describe, TEXTS } = (await import(script)) as { describe(program: Buffer, texts: Record<string, string | undefined>): Buffer; TEXTS: Record<string, string | undefined> };

const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const entry = (key: string, value: Buffer | string, inside: Buffer[] = []) => {
  const data = typeof value === 'string' ? Buffer.from(`${value}\0`, 'utf16le') : value;
  let b = Buffer.concat([Buffer.alloc(6), Buffer.from(`${key}\0`, 'utf16le')]);
  if (data.length) b = Buffer.concat([pad(b), data]);
  for (const x of inside) b = Buffer.concat([pad(b), x]);
  b.writeUInt16LE(b.length, 0); b.writeUInt16LE(typeof value === 'string' ? value.length + 1 : value.length, 2); b.writeUInt16LE(typeof value === 'string' ? 1 : 0, 4);
  return b;
};
const none = Buffer.alloc(0);
const OLD = { CompanyName: 'GitHub, Inc.', FileDescription: 'Electron', InternalName: 'electron.exe', LegalCopyright: 'Copyright', OriginalFilename: 'electron.exe', ProductName: 'Electron', SquirrelAwareVersion: '1' };
const block = (texts: Record<string, string>) => entry('VS_VERSION_INFO', Buffer.alloc(52, 7), [entry('StringFileInfo', none, [entry('040904b0', none, Object.entries(texts).map(([k, v]) => entry(k, v)))]), entry('VarFileInfo', none, [entry('Translation', Buffer.from([9, 4, 176, 4]))])]);
const program = (...parts: Buffer[]) => Buffer.concat([Buffer.from('MZ start'), ...parts, Buffer.from(' the end')]);

test('only the version texts change, and nothing else in the file moves', () => {
  const before = program(block(OLD));
  const copy = Buffer.from(before);
  const after = describe(before, TEXTS);
  assert.equal(after.length, before.length);
  assert.ok(before.equals(copy), 'the original is not touched');
  assert.equal(after.toString('latin1', after.length - 8), ' the end');
  const want = block({ CompanyName: 'GitHub, Inc.', FileDescription: 'Cinderpanda', InternalName: 'Cinderpanda.exe', LegalCopyright: 'Copyright', OriginalFilename: 'Cinderpanda.exe', ProductName: 'Cinderpanda' });
  assert.ok(after.subarray(8, 8 + want.length).equals(want), 'a clean block, with who made the program and the copyright as before');
  assert.ok(after.subarray(8 + want.length, -8).every((x) => x === 0));
});

test('a program that looks different from what is expected is left alone', () => {
  assert.throws(() => describe(program(), TEXTS), /0 times/);
  assert.throws(() => describe(program(block(OLD), block(OLD)), TEXTS), /2 times/);
  const { ProductName: _, ...less } = OLD;
  assert.throws(() => describe(program(block(less)), TEXTS), /ProductName was not found/);
  assert.throws(() => describe(program(block(OLD)), { FileDescription: 'A name that is much longer than the one before it' }), /longer/);
});
