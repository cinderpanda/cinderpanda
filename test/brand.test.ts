// Ember.exe is electron.exe with another description. A wrong guess must stop, not damage the program.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const script = '../scripts/brand.mjs';
const { describe } = (await import(script)) as { describe(program: Buffer, from: string, to: string, field?: string): Buffer };

const entry = (key: string, value: string) => {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(value.length + 1, 2);
  head.writeUInt16LE(1, 4);
  return Buffer.concat([head, Buffer.from(`${key}\0`, 'utf16le'), Buffer.alloc(2), Buffer.from(`${value}\0`, 'utf16le'), Buffer.alloc(2)]);
};
const program = (...parts: Buffer[]) => Buffer.concat([Buffer.from('MZ start '), ...parts, Buffer.from(' the end')]);

test('only the description changes, and nothing in the file moves', () => {
  const before = program(entry('FileDescription', 'Electron'), entry('ProductVersions', 'Electron'));
  const after = describe(before, 'Electron', 'Ember');
  assert.equal(after.length, before.length);
  const at = after.indexOf(Buffer.from('FileDescription\0', 'utf16le'));
  assert.equal(after.readUInt16LE(at - 4), 6, 'the length counts the new name');
  assert.equal(after.toString('utf16le', at + 34, at + 34 + 18), 'Ember\0\0\0\0');
  assert.deepEqual(after.subarray(at + 34 + 18), before.subarray(at + 34 + 18), 'what follows is the same');
  const both = describe(program(entry('FileDescription', 'Electron'), entry('ProductName', 'Electron')), 'Electron', 'Ember', 'ProductName');
  assert.ok(both.includes(Buffer.from('ProductName\0\0Ember\0', 'utf16le')) && both.includes(Buffer.from('FileDescription\0\0Electron\0', 'utf16le')), 'the product name in the same way, and only that');
  assert.ok(before.includes(Buffer.from('FileDescription\0\0Electron', 'utf16le')), 'the original is not touched');
});

test('a program that looks different from what is expected is left alone', () => {
  assert.throws(() => describe(program(), 'Electron', 'Ember'), /0 times/);
  assert.throws(() => describe(program(entry('FileDescription', 'Other')), 'Electron', 'Ember'), /0 times/);
  assert.throws(() => describe(program(entry('FileDescription', 'Electron'), entry('FileDescription', 'Electron')), 'Electron', 'Ember'), /2 times/);
  assert.throws(() => describe(program(entry('FileDescription', 'Electron')), 'Electron', 'Something longer'), /longer/);
});
