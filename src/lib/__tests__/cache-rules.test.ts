import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeCacheRules, type CacheRule } from '../cloudflare';

const OURS_DESC = 'BitPanel storage: cache published bucket objects at the edge';
const site: CacheRule = {
  description: 'bitroot.org: cache per origin Cache-Control (s-maxage)',
  expression: '(http.host eq "bitroot.org")',
  action: 'set_cache_settings',
  action_parameters: { cache: true },
  enabled: true,
};
const oldOurs = { ...site, description: OURS_DESC, expression: '(http.host in {"a.example"})' };
const newOurs = { ...site, description: OURS_DESC, expression: '(http.host in {"b.example"})' };

test("replaces only the panel's rule and keeps everyone else's", () => {
  const out = mergeCacheRules([site, oldOurs], newOurs);
  assert.deepEqual(out.map((r) => r.expression), [site.expression, newOurs.expression]);
});

test('removing our rule leaves other rules in place', () => {
  assert.deepEqual(mergeCacheRules([site, oldOurs], null).map((r) => r.description), [site.description]);
});

test('drops read-only fields Cloudflare returns but will not accept back', () => {
  const fromApi = { ...site, id: 'x', version: '3', last_updated: 'now', ref: 'y' } as CacheRule;
  assert.deepEqual(Object.keys(mergeCacheRules([fromApi], null)[0]).sort(), ['action', 'action_parameters', 'description', 'enabled', 'expression']);
});
