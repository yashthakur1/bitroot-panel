// Publishing through the Traefik edge: which hostnames it covers, and the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wildcardPort, entrypointFor, edgeRouteFile } from '../routes';

const CONFIG = `tunnel: x
ingress:
  - hostname: panel.example.club
    service: http://127.0.0.1:3210
  - hostname: "*.example.club"
    service: http://127.0.0.1:8088
  - service: http_status:404
`;

const TRAEFIK = `entryPoints:
  web:
    address: ":80"
  sbx:
    address: "127.0.0.1:8088"

providers:
  file:
    directory: /dynamic
`;

test('a hostname in the wildcard zone reaches the edge port', () => {
  assert.equal(wildcardPort('studio.example.club', CONFIG), 8088);
});

test('other zones, the apex and a missing wildcard do not', () => {
  assert.equal(wildcardPort('studio.example.in', CONFIG), null);
  assert.equal(wildcardPort('example.club', CONFIG), null);
  assert.equal(wildcardPort('studio.example.club', CONFIG.replace(/^.*\*\.example\.club.*\n.*\n/m, '')), null);
});

test('the entrypoint on that port is found in traefik.yml', () => {
  assert.equal(entrypointFor(TRAEFIK, 8088), 'sbx');
  assert.equal(entrypointFor(TRAEFIK, 9999), null);
});

test('the route file sends exactly that host to the service, above the sandbox catch-all', () => {
  const f = edgeRouteFile({ entrypoint: 'sbx' }, 'studio.example.club', 'http://localhost:3000');
  assert.match(f, /entryPoints: \[sbx\]/);
  assert.match(f, /rule: "Host\(`studio\.example\.club`\)"/);
  assert.match(f, /priority: 100/);
  assert.match(f, /url: "http:\/\/localhost:3000"/);
});
