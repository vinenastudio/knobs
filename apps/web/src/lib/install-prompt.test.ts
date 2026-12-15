import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { m } from '../paraglide/messages.js';

const root = resolve(import.meta.dirname, '../../../..');

/** The fenced block in a markdown file that holds the setup prompt. */
function promptIn(file: string) {
  const text = readFileSync(resolve(root, file), 'utf8');
  return /```\n(Read https:\/\/knobs\.dev\/llms-full\.txt[\s\S]*?)\n```/.exec(text)?.[1];
}

test('the message, the READMEs and the start reference hold the same install prompt', () => {
  expect(m.install_prompt().startsWith('Read https://knobs.dev/llms-full.txt')).toBe(true);
  expect(promptIn('README.md')).toBe(m.install_prompt());
  expect(promptIn('packages/devknobs/README.md')).toBe(m.install_prompt());
  expect(promptIn('apps/web/content/reference/start.md')).toBe(m.install_prompt());
});
