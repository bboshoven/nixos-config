// Run in a fresh user/network namespace; see docs/ai-sandbox.md.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const rules = process.argv[2];
assert(rules, 'Pass the generated ai-sandbox-firewall.nft file');
assert.match(readFileSync('/proc/self/uid_map', 'utf8').trim(), /^0\s+[1-9]\d*\s+1$/,
  'Run with unshare -Urn, never in the host namespaces');
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const ip = (...args) => run('ip', args);
assert.deepEqual(JSON.parse(ip('-j', 'link', 'show')).map(link => link.ifname), ['lo']);
const children = [];
const launch = (command, args) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  return child;
};
const inNamespace = (pid, command, args) => run('nsenter', ['-t', String(pid), '-n', command, ...args]);
const namespace = async () => {
  const child = launch('unshare', ['-n', 'sleep', '300']);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (readlinkSync(`/proc/${child.pid}/ns/net`) !== readlinkSync('/proc/self/ns/net')) return child.pid;
    await delay(20);
  }
  throw new Error('Namespace creation timed out');
};
const listen = async (pid, bindings) => {
  const code = `
    const net = require('node:net');
    const bindings = ${JSON.stringify(bindings)};
    let remaining = bindings.length;
    for (const [host, port] of bindings) {
      net.createServer(socket => {
        socket.on('error', () => {});
        socket.end('ok');
      }).listen(port, host, () => {
        if (--remaining === 0) console.log('ready');
      });
    }
  `;
  const args = ['-e', code];
  const child = pid ? launch('nsenter', ['-t', String(pid), '-n', process.execPath, ...args])
    : launch(process.execPath, args);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Listener timed out')), 5000);
    child.stdout.once('data', () => { clearTimeout(timeout); resolve(); });
    child.once('exit', code => { clearTimeout(timeout); reject(new Error(`Listener exited: ${code}`)); });
  });
};
const probe = (pid, host, port, expected, localAddress) => {
  const code = `
    const socket = require('node:net').connect(${JSON.stringify({ host, port, localAddress })});
    let done = false;
    const finish = connected => {
      if (done) return;
      done = true;
      socket.destroy();
      process.exit(connected === ${expected} ? 0 : 1);
    };
    socket.setTimeout(800, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  `;
  if (pid) inNamespace(pid, process.execPath, ['-e', code]);
  else run(process.execPath, ['-e', code]);
  console.log(`PASS ${host}:${port} ${expected ? 'allowed' : 'blocked'}${localAddress ? ' (spoofed source)' : ''}`);
};

try {
  const guest = await namespace();
  const internet = await namespace();
  ip('link', 'set', 'lo', 'up');
  ip('addr', 'add', '10.4.0.100/32', 'dev', 'lo');
  ip('link', 'add', 'vm-ai', 'type', 'veth', 'peer', 'name', 'guest0');
  ip('link', 'set', 'guest0', 'netns', String(guest));
  ip('addr', 'add', '192.168.83.1/30', 'dev', 'vm-ai');
  ip('-6', 'addr', 'add', 'fd00::1/64', 'dev', 'vm-ai', 'nodad');
  ip('link', 'set', 'vm-ai', 'up');
  ip('link', 'add', 'wan0', 'type', 'veth', 'peer', 'name', 'internet0');
  ip('link', 'set', 'internet0', 'netns', String(internet));
  ip('addr', 'add', '203.0.113.1/24', 'dev', 'wan0');
  ip('link', 'set', 'wan0', 'up');
  for (const [pid, iface, address] of [[guest, 'guest0', '192.168.83.2/30'], [internet, 'internet0', '203.0.113.2/24']]) {
    inNamespace(pid, 'ip', ['link', 'set', 'lo', 'up']);
    inNamespace(pid, 'ip', ['addr', 'add', address, 'dev', iface]);
    inNamespace(pid, 'ip', ['link', 'set', iface, 'up']);
  }
  inNamespace(guest, 'ip', ['-6', 'addr', 'add', 'fd00::2/64', 'dev', 'guest0', 'nodad']);
  inNamespace(guest, 'ip', ['route', 'add', 'default', 'via', '192.168.83.1']);
  inNamespace(guest, 'ip', ['addr', 'add', '192.168.83.6/32', 'dev', 'guest0']);
  ip('route', 'add', '192.168.83.6/32', 'dev', 'vm-ai');
  inNamespace(internet, 'ip', ['route', 'add', 'default', 'via', '203.0.113.1']);
  for (const address of ['93.184.216.34', '10.1.0.10', '116.202.78.9', '10.4.0.101', '1.1.1.1']) {
    inNamespace(internet, 'ip', ['addr', 'add', `${address}/32`, 'dev', 'internet0']);
    ip('route', 'add', `${address}/32`, 'via', '203.0.113.2');
  }
  run('sysctl', ['-qw', 'net.ipv4.ip_forward=1']);
  await listen(null, [['0.0.0.0', 22], ['0.0.0.0', 443], ['::', 444]]);
  await listen(guest, [['0.0.0.0', 22]]);
  await listen(internet, [['93.184.216.34', 80], ['93.184.216.34', 443], ['93.184.216.34', 22],
    ['93.184.216.34', 53], ['10.1.0.10', 22], ['10.1.0.10', 443],
    ['116.202.78.9', 22], ['10.4.0.101', 22], ['1.1.1.1', 53]]);

  // Establish that the topology and listeners work before testing drops.
  probe(guest, '10.4.0.100', 443, true);
  probe(guest, '10.4.0.100', 22, true);
  probe(guest, '10.1.0.10', 22, true);
  probe(guest, '116.202.78.9', 22, true);
  probe(guest, '10.4.0.101', 22, true);
  probe(guest, '192.168.83.1', 443, true);
  probe(guest, 'fd00::1', 444, true);
  probe(internet, '192.168.83.2', 22, true);
  probe(guest, '93.184.216.34', 443, true, '192.168.83.6');
  run('nft', ['--check', '--file', rules]);
  run('nft', ['--file', rules]);
  run('nft', ['--file', rules]); // Reapplying the table must work atomically.

  probe(guest, '93.184.216.34', 80, true);
  probe(guest, '93.184.216.34', 443, true);
  probe(guest, '1.1.1.1', 53, true);
  probe(guest, '93.184.216.34', 22, false);
  probe(guest, '93.184.216.34', 53, false);
  probe(guest, '10.4.0.100', 443, false);
  probe(guest, '10.4.0.100', 22, true);
  probe(guest, '10.1.0.10', 22, true);
  probe(guest, '116.202.78.9', 22, true);
  probe(guest, '10.1.0.10', 443, false);
  probe(guest, '10.4.0.101', 22, false);
  probe(guest, '192.168.83.1', 22, false);
  probe(guest, '10.4.0.100', 22, false, '192.168.83.6');
  probe(guest, '10.1.0.10', 22, false, '192.168.83.6');
  probe(guest, '192.168.83.1', 443, false);
  probe(guest, '203.0.113.1', 443, false);
  probe(guest, 'fd00::1', 444, false);
  probe(null, '192.168.83.2', 22, true);
  probe(internet, '192.168.83.2', 22, false);
  probe(guest, '93.184.216.34', 443, false, '192.168.83.6');
  console.log('Sandbox network boundary checks passed.');
} finally {
  for (const child of children.reverse()) child.kill('SIGKILL');
}
