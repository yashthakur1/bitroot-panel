import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertCommand, assertRootDir, ValidationError } from '../validate';

test('root directory: empty means the repo root', () => {
  assert.equal(assertRootDir(undefined), '');
  assert.equal(assertRootDir(''), '');
});

test('root directory: normalises ./ and trailing slashes', () => {
  assert.equal(assertRootDir('apps/web'), 'apps/web');
  assert.equal(assertRootDir('./bitroot-v3/'), 'bitroot-v3');
});

test('root directory: refuses anything outside the repo or shell-active', () => {
  for (const bad of ['/etc', '../x', 'a/../b', 'a//b', 'a b', 'a;rm', '$(x)', 'a`b`']) {
    assert.throws(() => assertRootDir(bad), ValidationError, bad);
  }
});

test('commands: one line, bounded, empty means default', () => {
  assert.equal(assertCommand('', 'build command'), '');
  assert.equal(assertCommand('  npm run build:node  ', 'build command'), 'npm run build:node');
  assert.throws(() => assertCommand('a\nb', 'build command'), ValidationError);
  assert.throws(() => assertCommand('x'.repeat(301), 'build command'), ValidationError);
  assert.throws(() => assertCommand(42, 'build command'), ValidationError);
});
