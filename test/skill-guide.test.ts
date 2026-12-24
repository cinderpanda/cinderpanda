// What the guide about own skills promises has to be what Cinderpanda does.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspect } from '../src/core/market.ts';
import { parseSkill, Skills } from '../src/core/skills.ts';
import { CODE_FILES, EXAMPLE_MESSAGE, EXAMPLE_NAME, EXAMPLE_SKILL, MAX_SKILL_TEXT, PRO_MESSAGE, PRO_NAME, PRO_SKILL, SKILL_CONNECTIONS } from '../src/shared/skills.ts';
import { tempDir } from './helpers.ts';

const said = (content: string) => [{ role: 'user' as const, content }];

test('the example works the way the guide says: off, read, on, loaded by its words, off after a change', () => {
  const own = tempDir();
  const trusted: Record<string, string> = {};
  const skills = new Skills('skills', own, () => trusted);
  const file = join(own, EXAMPLE_NAME, 'SKILL.md');
  mkdirSync(join(own, EXAMPLE_NAME));
  writeFileSync(file, EXAMPLE_SKILL.replace(/\n/g, '\r\n')); // as Notepad saves it
  const mine = () => skills.all().find((s) => s.name === EXAMPLE_NAME)!;
  const loaded = (text: string) => skills.active(said(text)).some((s) => s.name === EXAMPLE_NAME);
  assert.deepEqual([mine().on, loaded(EXAMPLE_MESSAGE)], [false, false]);
  trusted[EXAMPLE_NAME] = mine().mark;
  assert.deepEqual([mine().on, loaded(EXAMPLE_MESSAGE), loaded('What is the weather like?')], [true, true, false]);
  writeFileSync(file, `${EXAMPLE_SKILL}One more rule.`);
  assert.deepEqual([mine().on, loaded(EXAMPLE_MESSAGE)], [false, false]);
  writeFileSync(join(own, EXAMPLE_NAME, 'SKILL.md.txt'), EXAMPLE_SKILL);
  assert.equal(skills.all().filter((s) => s.name === EXAMPLE_NAME).length, 1, 'SKILL.md.txt is no skill');
});

test('the professional example loads by its message only, and is ready to be submitted', () => {
  const own = tempDir();
  mkdirSync(join(own, PRO_NAME));
  writeFileSync(join(own, PRO_NAME, 'SKILL.md'), PRO_SKILL);
  const mark = new Skills('skills', own).all().find((s) => s.name === PRO_NAME)!.mark;
  const skills = new Skills('skills', own, () => ({ [PRO_NAME]: mark }));
  const loaded = (text: string) => skills.active(said(text)).some((s) => s.name === PRO_NAME);
  assert.deepEqual([loaded(PRO_MESSAGE), loaded('There is a bug on my window'), loaded('Write a report about bees')], [true, false, false]);
  for (const part of ['## Goal', '## Steps', '## Format', '## Rules', '## Example']) assert.ok(PRO_SKILL.includes(part), part);
  const files = new Map([['SKILL.md', PRO_SKILL], ['README.md', 'Writes bug reports.'], ['LICENSE', 'MIT']].map(([n, x]) => [n!, Buffer.from(x!)]));
  assert.deepEqual(inspect(files, new Set()).problems, []);
});

test('the files of Cinderpanda that the guide names exist', () => { for (const f of CODE_FILES) assert.ok(existsSync(f), f); });

test('fields, limits and tool groups are the ones in the guide', () => {
  const change = (from: string, to: string) => parseSkill(EXAMPLE_SKILL.replace(from, to), true);
  assert.ok(parseSkill(`\ufeff${EXAMPLE_SKILL}`, true), 'the mark some editors put at the start does no harm');
  assert.ok(change('triggers:', 'version: 1.0.0\nauthor: Your name\nlicense: MIT\ntriggers:'), 'the lines for a submission do no harm');
  assert.equal(change(`name: ${EXAMPLE_NAME}`, 'name: Meeting Notes'), undefined);
  assert.ok(change(`name: ${EXAMPLE_NAME}`, `name: ${'a'.repeat(64)}`));
  assert.equal(change(`name: ${EXAMPLE_NAME}`, `name: ${'a'.repeat(65)}`), undefined);
  assert.equal(change('description: ', 'about: '), undefined);
  assert.equal(parseSkill(`Hello\n${EXAMPLE_SKILL}`, true), undefined, 'the first line has to be three hyphens');
  assert.ok(change('\ntriggers: meeting notes, minutes', ''), 'triggers are optional');
  assert.equal(parseSkill(EXAMPLE_SKILL + 'x'.repeat(MAX_SKILL_TEXT), true)!.text.length, MAX_SKILL_TEXT);
  const used = new Set(readdirSync('skills').map((d) => join('skills', d, 'SKILL.md')).map((f) => /^connection: (.+)$/m.exec(readFileSync(f, 'utf8'))?.[1]?.trim()));
  assert.deepEqual([...used, 'remote-control', 'pawsteps'].filter(Boolean).sort(), [...SKILL_CONNECTIONS], 'these two have repositories of their own');
});
