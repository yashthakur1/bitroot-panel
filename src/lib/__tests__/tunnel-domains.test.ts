// Custom domains through the tunnel: the ingress block in config.yml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withSiteBlock, recordName } from '../tunnel-domains';

const CONFIG = `tunnel: cdcd77c2-f1b7-4d48-8c60-03b450cae1be
credentials-file: /home/u/.cloudflared/cdcd77c2-f1b7-4d48-8c60-03b450cae1be.json

ingress:
  - hostname: panel.example.club
    service: http://127.0.0.1:3210
  - hostname: "*.example.club"
    service: http://127.0.0.1:8088

  - service: http_status:404
`;

test('a site block goes before the first wildcard rule, at its indent', () => {
  const out = withSiteBlock(CONFIG, 'shop', ['shop.example.in', 'www.shop.example.in'], 3702);
  const lines = out.split('\n');
  const w = lines.findIndex((l) => l.includes('"*.example.club"'));
  const b = lines.findIndex((l) => l.includes('# bitpanel-domains shop begin'));
  assert.ok(b > 0 && b < w, 'block before the wildcard');
  assert.equal(lines[b + 1], '  - hostname: shop.example.in');
  assert.equal(lines[b + 2], '    service: http://127.0.0.1:3702');
  assert.equal(lines[b + 3], '  - hostname: www.shop.example.in');
  assert.match(lines[b + 5], /# bitpanel-domains shop end/);
});

test('rewriting replaces the block and leaves every other line as it was', () => {
  const one = withSiteBlock(CONFIG, 'shop', ['shop.example.in'], 3702);
  const two = withSiteBlock(one, 'shop', ['shop.example.in'], 3702);
  assert.equal(two, one, 'same input, same file: no restart');
  const moved = withSiteBlock(one, 'shop', ['shop.example.in'], 3800);
  assert.equal(moved.split('3702').length, 1);
  assert.equal(moved.split('service: http://127.0.0.1:3800').length, 2);
  assert.equal(withSiteBlock(one, 'shop', [], 3702), CONFIG, 'no domains: back to the original');
});

test('two sites keep separate blocks', () => {
  const a = withSiteBlock(CONFIG, 'a', ['a.example.in'], 3001);
  const ab = withSiteBlock(a, 'b', ['b.example.in'], 3002);
  const back = withSiteBlock(ab, 'a', [], 3001);
  assert.ok(back.includes('b.example.in') && !back.includes('a.example.in'));
});

test('without a wildcard the block goes before the catch-all', () => {
  const plain = CONFIG.replace('  - hostname: "*.example.club"\n    service: http://127.0.0.1:8088\n', '');
  const out = withSiteBlock(plain, 's', ['s.example.in'], 3000).split('\n');
  assert.ok(out.findIndex((l) => l.includes('s.example.in')) < out.findIndex((l) => l.includes('http_status:404')));
});

test('a config with no catch-all is refused, not guessed at', () => {
  assert.throws(() => withSiteBlock('ingress:\n  - hostname: x.y\n    service: http://a\n', 's', ['s.example.in'], 1), /catch-all/);
});

test('record names are what a DNS dashboard asks for', () => {
  assert.equal(recordName('bitpanel.bitroot.in'), 'bitpanel');
  assert.equal(recordName('a.b.example.com'), 'a.b');
  assert.equal(recordName('example.com'), '@');
});

test('two sites syncing in turn leave the file unchanged: no restart loop', () => {
  // The bug: each sync moved its block to the wildcard, after the other site's,
  // so the order flipped every time and cloudflared restarted every 5 minutes.
  let c = withSiteBlock(CONFIG, 'a', ['a.example.in'], 3001);
  c = withSiteBlock(c, 'b', ['b.example.in', 'www.b.example.in'], 3002);
  const settled = c;
  for (let i = 0; i < 3; i++) {
    c = withSiteBlock(c, 'a', ['a.example.in'], 3001);
    assert.equal(c, settled, `round ${i}: site a moved`);
    c = withSiteBlock(c, 'b', ['b.example.in', 'www.b.example.in'], 3002);
    assert.equal(c, settled, `round ${i}: site b moved`);
  }
});

test('a changed block stays where it was', () => {
  let c = withSiteBlock(CONFIG, 'a', ['a.example.in'], 3001);
  c = withSiteBlock(c, 'b', ['b.example.in'], 3002);
  const order = (t: string) => [t.indexOf('bitpanel-domains a begin'), t.indexOf('bitpanel-domains b begin')];
  const before = order(c);
  c = withSiteBlock(c, 'a', ['a.example.in', 'www.a.example.in'], 3001);
  const after = order(c);
  assert.ok(before[0] < before[1] && after[0] < after[1], 'a still before b');
});

test('a block whose end marker was lost stops at the next comment, not at the end of the file', () => {
  let c = withSiteBlock(CONFIG, 'a', ['a.example.in'], 3001);
  c = withSiteBlock(c, 'b', ['b.example.in'], 3002);
  const lost = c.replace(/^.*bitpanel-domains a end.*\n/m, '');
  const again = withSiteBlock(lost, 'a', ['a.example.in'], 3001);
  assert.ok(again.includes('b.example.in'), "b's block survives");
  assert.ok(again.includes('http_status:404'), 'the catch-all survives');
  assert.ok(again.includes('*.example.club'), 'the wildcard survives');
  assert.equal(again.split('a.example.in').length, 2, 'a appears once');
});
