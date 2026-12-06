const assert = require('assert');
const N = require('./js/engine.js'), Cli = require('./js/cli.js');
const t = Cli.vlanLab();
const d = n => t.devices.find(x => x.name === n);
const ok = (a, b) => N.ping(t, d(a).id, b).ok;
const sess = {};
const run = (n, ...lines) => lines.map(l => Cli.exec(t, d(n), sess[n] ||= Cli.session(), l).out || '').join('\n');

// baseline: same VLAN across the trunk, and inter-VLAN through the router
assert(ok('PC1', 'PC3'), 'same vlan'); assert(ok('PC2', 'PC4')); assert(ok('PC1', 'PC2'), 'inter-vlan'); assert(ok('PC1', 'PC4'));
assert.strictEqual(N.ping(t, d('PC1').id, 'PC3').hops.length, 1);
assert.strictEqual(N.ping(t, d('PC1').id, 'PC4').hops.length, 2);

// abbreviations, modes, prompts
run('SW2', 'en', 'conf t', 'int f0/0');
assert.strictEqual(Cli.prompt(d('SW2'), sess.SW2), 'SW2(config-if)#');
const trunk = d('SW2').ifs.find(f => f.mode === 'trunk').name;
run('SW2', `int ${trunk}`, 'sw tr al vl remove 10');
assert(!ok('PC1', 'PC3'), 'vlan removed from trunk'); assert(ok('PC2', 'PC4'));
run('SW2', 'switchport trunk allowed vlan add 10'); assert(ok('PC1', 'PC3'));
run('SW2', 'switchport mode access'); assert(!ok('PC1', 'PC3'));
assert(N.diagnose(t).some(x => /mismatch/.test(x.msg)));
run('SW2', 'switchport mode trunk', 'switchport trunk native vlan 10');
assert(N.diagnose(t).some(x => /Native VLAN/.test(x.msg))); assert(!ok('PC1', 'PC3'));
run('SW2', 'no switchport trunk native vlan', 'shutdown'); assert(!ok('PC2', 'PC4'));
run('SW2', 'no shut'); assert(ok('PC2', 'PC4'));

// wrong access vlan, missing vlan
run('SW2', 'end', 'conf t', 'no vlan 20'); assert(!ok('PC2', 'PC4'));
run('SW2', 'vlan 20', 'name HR'); assert(ok('PC2', 'PC4'));

// verify output
assert(/SALES/.test(run('SW1', 'en', 'sh vlan br')));
assert(/10,20|10, ?20/.test(run('SW1', 'show interfaces trunk')));
assert(/encapsulation dot1q 10/.test(run('R1', 'en', 'sh run')));
assert(/Gi0\/\d\.20/.test(run('R1', 'sh ip int br')));
assert(/!!!!!/.test(run('R1', 'ping 192.168.10.11')));

// errors, help, completion
assert(/Invalid/.test(run('R1', 'bogus'))); assert(/Incomplete/.test(run('R1', 'show ip')));
assert(/running-config/.test(Cli.help(d('R1'), sess.R1, 'show ')));
assert.strictEqual(Cli.complete(d('R1'), sess.R1, 'conf'), 'configure ');
assert(/hostname/.test(run('R1', 'conf t', 'do show run')));
assert(/VLAN id/.test(run('SW1', 'conf t', 'vlan 9999')));

// range, spaced interface name, router subinterface shutdown
run('SW1', 'int range f0/10 - 12', 'sw acc vlan 30');
assert.strictEqual(d('SW1').ifs.filter(f => f.vlan === 30).length, 3);
run('R1', 'int g 0/0.20', 'shutdown'); assert(!ok('PC1', 'PC2')); run('R1', 'no shutdown'); assert(ok('PC1', 'PC2'));

// save and reload round trip
const before = Cli.runningConfig(d('SW1'));
run('SW1', 'end', 'wr', 'conf t', 'no vlan 10', 'end'); assert(!ok('PC1', 'PC2'));
run('SW1', 'reload'); assert.strictEqual(Cli.runningConfig(d('SW1')), before); assert(ok('PC1', 'PC2'));
const rBefore = Cli.runningConfig(d('R1'));
run('R1', 'end', 'wr', 'reload'); assert.strictEqual(Cli.runningConfig(d('R1')), rBefore); assert(ok('PC1', 'PC4'));
console.log('All CLI and VLAN tests passed');
