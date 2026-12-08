// The Ports page reads ss, ps, pm2 and docker output. These pin the parsing
// to real lines from an Ubuntu box, and pin what must never leave it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRows, exposureOf, parseDockerPorts, parseSs, pm2PidMap, splitLocal } from '../port-scan';

const SS = `udp UNCONN 0      0                               127.0.0.53%lo:53    0.0.0.0:*
udp UNCONN 0      0                                     0.0.0.0:41641 0.0.0.0:*
tcp LISTEN 0      511                                   0.0.0.0:3100  0.0.0.0:* users:(("nginx",pid=415658,fd=15),("nginx",pid=414447,fd=15))
tcp LISTEN 0      4096                                127.0.0.1:8090  0.0.0.0:* users:(("pocketbase",pid=414527,fd=14))
tcp LISTEN 0      511                                 127.0.0.1:20000 0.0.0.0:* users:(("node",pid=213204,fd=21))
tcp LISTEN 0      4096                                  0.0.0.0:22    0.0.0.0:*
tcp LISTEN 0      4096                100.114.117.60%tailscale0:8443  0.0.0.0:*
tcp LISTEN 0      511                                         *:3210        *:* users:(("next-server (v1",pid=414418,fd=21))
tcp LISTEN 0      4096   [fd7a:115c:a1e0::1a37:753d]%tailscale0:8443     [::]:*
tcp LISTEN 0      4096                                     [::]:22       [::]:*
tcp LISTEN 0      4096                                        *:443         *:*
tcp LISTEN 0      4096                                  0.0.0.0:8080  0.0.0.0:*`;

const PS = `  414418  414400
  414400  414300
  414300       1
  213204  213190
  213190       1`;

const APPS = [
  { name: 'bitroot-panel', pid: 414300, pm2_env: { env: { DATABASE_URL: 'postgres://u:secret@x/db' }, args: ['--token=abc'] } },
  { name: 'bitroot-preview', pid: 213190, pm2_env: {} },
];

const INGRESS = `ingress:
  - hostname: neevpanel.bitroot.club
    service: http://localhost:3210
  - hostname: rapsap-website.bitroot.club
    service: http://localhost:3100
  - service: http_status:404
`;

test('splits ss local addresses, including v6 and interface suffixes', () => {
  assert.deepEqual(splitLocal('127.0.0.53%lo:53'), { address: '127.0.0.53', port: 53, iface: 'lo' });
  assert.deepEqual(splitLocal('[fd7a:115c:a1e0::1a37:753d]%tailscale0:8443'), {
    address: '[fd7a:115c:a1e0::1a37:753d]',
    port: 8443,
    iface: 'tailscale0',
  });
  assert.deepEqual(splitLocal('*:443'), { address: '*', port: 443, iface: null });
  assert.equal(splitLocal('nonsense'), null);
});

test('reads process names and pids, and only those', () => {
  const l = parseSs(SS).find((x) => x.port === 3210)!;
  assert.deepEqual(l.procs, [{ name: 'next-server (v1', pid: 414418 }]);
  assert.equal(parseSs(SS).find((x) => x.port === 22)!.procs.length, 0);
});

test('classifies who can reach an address', () => {
  assert.equal(exposureOf('127.0.0.1', null), 'local');
  assert.equal(exposureOf('127.0.0.53', 'lo'), 'local');
  assert.equal(exposureOf('100.114.117.60', 'tailscale0'), 'tailnet');
  assert.equal(exposureOf('[fd7a:115c:a1e0::1]', null), 'tailnet');
  assert.equal(exposureOf('*', null), 'all');
  assert.equal(exposureOf('[::]', null), 'all');
  assert.equal(exposureOf('2.29.22.125', 'eth0'), 'address');
});

test('docker published ports, ranges included', () => {
  const m = parseDockerPorts('web|0.0.0.0:8080->80/tcp, :::8080->80/tcp\ndns|0.0.0.0:5300-5301->53/udp\nbare|');
  assert.equal(m.get('tcp/8080'), 'web');
  assert.equal(m.get('udp/5301'), 'dns');
  assert.equal(m.size, 3);
});

test('builds one row per port with its owner, reach and hostnames', () => {
  const rows = buildRows({
    ss: SS,
    ps: PS,
    pm2Apps: APPS,
    registry: { 3100: 'rapsap-website', 20000: '_bitroot-preview-app' },
    docker: 'web|0.0.0.0:8080->80/tcp',
    ingress: INGRESS,
  });
  const by = (proto: string, port: number) => rows.find((r) => r.proto === proto && r.port === port)!;

  // next-server is two hops below the process pm2 started.
  assert.equal(by('tcp', 3210).owner, 'bitroot-panel');
  assert.equal(by('tcp', 3210).ownerKind, 'pm2');
  assert.deepEqual(by('tcp', 3210).hostnames, ['neevpanel.bitroot.club']);

  // nginx is one app for many sites; the registry says which site.
  assert.equal(by('tcp', 3100).owner, 'rapsap-website');
  assert.equal(by('tcp', 20000).owner, 'bitroot-preview-app');

  assert.equal(by('tcp', 22).owner, 'SSH');
  assert.equal(by('tcp', 22).exposure, 'all');
  assert.deepEqual(by('tcp', 22).addresses, ['0.0.0.0', '[::]']);
  assert.equal(by('tcp', 8443).exposure, 'tailnet');
  assert.equal(by('tcp', 8080).owner, 'web');
  assert.equal(by('tcp', 443).owner, null);
  assert.equal(by('tcp', 8090).exposure, 'local');

  // Widest reach first.
  assert.equal(rows[0].exposure, 'all');
});

test('nothing from pm2 environments or arguments leaves the server', () => {
  assert.deepEqual([...pm2PidMap(APPS).values()], ['bitroot-panel', 'bitroot-preview']);
  const json = JSON.stringify(buildRows({ ss: SS, ps: PS, pm2Apps: APPS, registry: {}, docker: '', ingress: '' }));
  assert.ok(!json.includes('secret'));
  assert.ok(!json.includes('--token'));
});

test('quoted wildcard hostnames and tailscaled sockets', () => {
  const rows = buildRows({
    ss: SS,
    ps: PS,
    pm2Apps: APPS,
    registry: {},
    docker: '',
    ingress: `ingress:\n  - hostname: "*.bitroot.club"\n    service: http://localhost:8080\n`,
  });
  assert.deepEqual(rows.find((r) => r.port === 8080)!.hostnames, ['*.bitroot.club']);
  assert.equal(rows.find((r) => r.port === 8443)!.owner, 'Tailscale');
});
