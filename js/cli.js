/* IOS-style command line (a practice subset, not Cisco IOS). No DOM. */
(function (root) {
const Net = typeof require === 'function' ? require('./engine.js') : root.Net;
const session = () => ({ mode: 'user', ifs: [], vlan: null });
const SUFFIX = { user: '>', priv: '#', config: '(config)#', if: '(config-if)#', vlan: '(config-vlan)#' };
const isIos = d => d.type === 'switch' || !!Net.TYPES[d.type].l3;
const prompt = (d, s) => isIos(d) ? d.name + (s.mode === 'if' && d.ifs[s.ifs[0]]?.parent !== undefined ? '(config-subif)#' : SUFFIX[s.mode]) : d.name + '>';
const isIp = v => Net.ip2n(v) !== null;
const isMask = v => isIp(v) && /^1*0*$/.test(Net.ip2n(v).toString(2).padStart(32, '0'));
const vlanId = v => { if (!/^\d+$/.test(v) || +v < 1 || +v > 4094) throw '% VLAN id must be 1-4094'; return +v; };
function vlanList(v) {
  const out = new Set();
  for (const part of v.split(',')) {
    const [a, b = a] = part.split('-');
    for (let i = vlanId(a); i <= vlanId(b); i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}
const ranges = list => list.reduce((r, v) => { const l = r.at(-1); if (l && v === l[1] + 1) l[1] = v; else r.push([v, v]); return r; }, [])
  .map(([a, b]) => a === b ? a : `${a}-${b}`).join(',') || 'none';
const LONG = { switch: 'FastEthernet', router: 'GigabitEthernet' };

/* "g0/0.10", "GigabitEthernet0/0", "f0/1" -> { port, sub } */
function parseIf(d, text) {
  const m = /^([a-z]+)((?:\d+\/)?\d+)(?:\.(\d+))?$/i.exec(text);
  if (!m) return null;
  const word = m[1].toLowerCase(), num = m[2];
  const port = d.ifs.findIndex(f => {
    if (f.parent !== undefined) return false;
    const [, short, n] = /^([a-z]+)((?:\d+\/)?\d+)$/i.exec(f.name);
    const full = { Gi: 'gigabitethernet', Fa: 'fastethernet' }[short] || short.toLowerCase();
    return n === num && full.startsWith(word);
  });
  return port < 0 ? null : { port, sub: m[3] ? +m[3] : null };
}
function selectIf(d, s, text) {
  const r = parseIf(d, text);
  if (!r) throw '% Invalid interface';
  let p = r.port;
  if (r.sub !== null) {
    if (!Net.TYPES[d.type].l3) throw '% Subinterfaces need a router';
    const name = `${d.ifs[p].name}.${r.sub}`;
    let i = d.ifs.findIndex(f => f.name === name);
    if (i < 0) i = d.ifs.push({ name, parent: p, tag: null, native: false, ip: '', mask: '255.255.255.0', up: true }) - 1;
    p = i;
  }
  s.mode = 'if'; s.ifs = [p];
}

function runningConfig(d) {
  const out = [`hostname ${d.name}`, '!'];
  if (d.type === 'switch') for (const [id, name] of Object.entries(d.vlans)) if (+id !== 1) out.push(`vlan ${id}`, ` name ${name}`, '!');
  const order = d.ifs.map((f, i) => i).sort((a, b) => Net.phys(d, a) - Net.phys(d, b) || a - b);
  for (const i of order) {
    const f = d.ifs[i];
    out.push(`interface ${f.name}`);
    if (f.desc) out.push(` description ${f.desc}`);
    if (f.parent !== undefined && f.tag) out.push(` encapsulation dot1q ${f.tag}${f.native ? ' native' : ''}`);
    if (d.type === 'switch') {
      if (f.vlan !== 1) out.push(` switchport access vlan ${f.vlan}`);
      if (f.native !== 1) out.push(` switchport trunk native vlan ${f.native}`);
      if (f.allowed) out.push(` switchport trunk allowed vlan ${ranges(f.allowed)}`);
      out.push(` switchport mode ${f.mode}`);
    } else if (f.ip) out.push(` ip address ${f.ip} ${f.mask}`);
    if (!f.up) out.push(' shutdown');
    out.push('!');
  }
  d.routes.forEach(r => out.push(`ip route ${r.net} ${r.mask} ${r.via}`));
  out.push('end');
  return out.join('\n');
}

const table = rows => {
  const w = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i]).length)) + 2);
  return rows.map(r => r.map((c, i) => String(c).padEnd(w[i])).join('').trimEnd()).join('\n');
};
const status = (t, d, i) => {
  const f = d.ifs[i], p = Net.phys(d, i), l = Net.linkAt(t, d.id, p);
  if (!f.up || !d.ifs[p].up) return ['administratively down', 'down'];
  return l && Net.linkLive(t, l) ? ['up', 'up'] : ['down', 'down'];
};
const show = {
  brief: (t, d) => table([['Interface', 'IP-Address', 'Status', 'Protocol'],
    ...d.ifs.map((f, i) => [f.name, f.ip || 'unassigned', ...status(t, d, i)])]),
  route: (t, d) => {
    const rows = Net.addressed(d).map(({ f }) => `C    ${Net.n2ip((Net.ip2n(f.ip) & Net.ip2n(f.mask)) >>> 0)}/${Net.prefixOf(f.mask)} is directly connected, ${f.name}`);
    d.routes.forEach(r => rows.push(`S    ${r.net}/${Net.prefixOf(r.mask)} [1/0] via ${r.via}`));
    rows.push(d.autoRoute ? '(Simulator auto-routing is ON. Use "no auto-routing" to practise static routes.)' : '(Auto-routing off)');
    return 'Codes: C - connected, S - static\n' + rows.join('\n');
  },
  vlan: (t, d) => table([['VLAN', 'Name', 'Status', 'Ports'], ...Object.entries(d.vlans).map(([id, name]) =>
    [id, name, 'active', d.ifs.filter(f => f.mode === 'access' && f.vlan === +id).map(f => f.name).join(', ')])]),
  trunk: (t, d) => {
    const up = d.ifs.map((f, i) => ({ f, i })).filter(x => x.f.mode === 'trunk' && status(t, d, x.i)[1] === 'up');
    if (!up.length) return 'No operational trunk ports';
    const active = Object.keys(d.vlans).map(Number);
    return table([['Port', 'Mode', 'Encapsulation', 'Status', 'Native vlan'], ...up.map(x => [x.f.name, 'on', '802.1q', 'trunking', x.f.native])]) +
      '\n\n' + table([['Port', 'Vlans allowed'], ...up.map(x => [x.f.name, x.f.allowed ? ranges(x.f.allowed) : '1-4094'])]) +
      '\n\n' + table([['Port', 'Vlans allowed and active'], ...up.map(x => [x.f.name, ranges(active.filter(v => !x.f.allowed || x.f.allowed.includes(v)))])]);
  },
  ifstatus: (t, d) => table([['Port', 'Name', 'Status', 'Vlan'], ...d.ifs.map((f, i) =>
    [f.name, f.desc || '', !f.up ? 'disabled' : status(t, d, i)[1] === 'up' ? 'connected' : 'notconnect', f.mode === 'trunk' ? 'trunk' : f.vlan])])
};

function doPing(t, d, target, trace) {
  if (d.type === 'switch') throw '% This simulated switch has no management IP. Ping from a PC or router.';
  const r = Net.ping(t, d.id, target);
  if (trace) return { ping: r, out: [`Tracing the route to ${target}`, ...r.hops.map((h, i) => `  ${i + 1}  ${h.ip || '*'}  ${h.name}`), r.ok ? 'Trace complete.' : r.reason].join('\n') };
  return { ping: r, out: `Sending 5 ICMP echos to ${target}:\n${r.ok ? '!!!!!\nSuccess rate is 100 percent (5/5)' : '.....\nSuccess rate is 0 percent (0/5)\n' + r.reason}` };
}

/* Command table: [modes, syntax, handler, device filter]. <x> takes one word, <...> takes the rest. */
const EXEC = 'user priv', SW = d => d.type === 'switch', L3 = d => !!Net.TYPES[d.type].l3;
const C = [];
const cmd = (modes, syntax, run, only) => C.push({ modes: modes.split(' '), words: syntax.split(' '), run, only });
const each = (c, fn) => { c.s.ifs.forEach(i => fn(c.d.ifs[i], i)); return { changed: true }; };

cmd('user', 'enable', c => { c.s.mode = 'priv'; });
cmd('priv', 'disable', c => { c.s.mode = 'user'; });
cmd('priv', 'configure terminal', c => { c.s.mode = 'config'; return { out: 'Enter configuration commands, one per line. End with CNTL/Z.' }; });
cmd(EXEC, 'ping <target>', (c, a) => doPing(c.t, c.d, a[0]));
cmd(EXEC, 'traceroute <target>', (c, a) => doPing(c.t, c.d, a[0], true));
cmd(EXEC, 'show version', c => ({ out: `NetForge practice OS (simulated), device ${c.d.name}` }));
cmd(EXEC, 'show ip interface brief', c => ({ out: show.brief(c.t, c.d) }));
cmd(EXEC, 'show ip route', c => ({ out: show.route(c.t, c.d) }), L3);
cmd(EXEC, 'show vlan brief', c => ({ out: show.vlan(c.t, c.d) }), SW);
cmd(EXEC, 'show interfaces trunk', c => ({ out: show.trunk(c.t, c.d) }), SW);
cmd(EXEC, 'show interfaces status', c => ({ out: show.ifstatus(c.t, c.d) }), SW);
cmd('priv', 'show running-config', c => ({ out: runningConfig(c.d) }));
cmd('priv', 'show startup-config', c => ({ out: c.d.startup || 'startup-config is not present' }));
const save = c => { c.d.startup = runningConfig(c.d); return { out: 'Building configuration...\n[OK]', changed: true }; };
cmd('priv', 'write memory', save);
cmd('priv', 'write', save);
cmd('priv', 'copy running-config startup-config', save);
cmd('priv', 'reload', c => {
  const d = c.d, config = d.startup, ports = Net.TYPES[d.type].ports;
  d.ifs.length = ports; d.routes = [];
  d.ifs.forEach(f => { Object.assign(f, { ip: '', mask: '255.255.255.0', up: true }); delete f.desc; if (SW(d)) Object.assign(f, { mode: 'access', vlan: 1, native: 1, allowed: null }); });
  if (SW(d)) d.vlans = { 1: 'default' };
  const s = { mode: 'config', ifs: [], vlan: null };
  (config || '').split('\n').forEach(line => { if (!['!', 'end', ''].includes(line.trim())) exec(c.t, d, s, line.trim()); });
  Object.assign(c.s, session());
  return { out: config ? 'Reloaded from startup-config' : 'Reloaded with an empty configuration', changed: true };
});

cmd('config', 'hostname <name>', (c, a) => {
  if (!/^[a-z][\w-]{0,31}$/i.test(a[0])) throw '% Invalid hostname';
  if (c.t.devices.some(x => x !== c.d && x.name.toLowerCase() === a[0].toLowerCase())) throw '% Name already used on this canvas';
  c.d.name = a[0]; return { changed: true };
});
cmd('config if vlan', 'interface <if>', (c, a) => { selectIf(c.d, c.s, a[0]); return { changed: true }; });
cmd('config if', 'interface range <...>', (c, a) => {
  const ids = [];
  for (const part of a[0].replace(/\s+/g, '').split(',')) {
    const [from, to] = part.split('-'), first = parseIf(c.d, from);
    const last = to === undefined ? null : /^\d+$/.test(to) ? parseIf(c.d, from.replace(/\d+$/, to)) : parseIf(c.d, to);
    if (!first || (to !== undefined && (!last || last.port < first.port))) throw '% Invalid interface range';
    for (let p = first.port; p <= (last || first).port; p++) ids.push(p);
  }
  c.s.mode = 'if'; c.s.ifs = ids;
});
cmd('config vlan if', 'vlan <id>', (c, a) => { const id = vlanId(a[0]); c.d.vlans[id] ||= 'VLAN' + String(id).padStart(4, '0'); c.s.mode = 'vlan'; c.s.vlan = id; return { changed: true }; }, SW);
cmd('config', 'no vlan <id>', (c, a) => { const id = vlanId(a[0]); if (id === 1) throw '% Default VLAN 1 may not be deleted'; delete c.d.vlans[id]; return { changed: true }; }, SW);
cmd('vlan', 'name <name>', (c, a) => { c.d.vlans[c.s.vlan] = a[0].slice(0, 32); return { changed: true }; }, SW);
const route = a => { if (!isIp(a[0]) || !isMask(a[1]) || !isIp(a[2])) throw '% Usage: ip route NETWORK MASK NEXT-HOP'; return { net: a[0], mask: a[1], via: a[2] }; };
cmd('config', 'ip route <network> <mask> <next-hop>', (c, a) => { const r = route(a); if (!c.d.routes.some(x => x.net === r.net && x.mask === r.mask && x.via === r.via)) c.d.routes.push(r); return { changed: true }; }, L3);
cmd('config', 'no ip route <network> <mask> <next-hop>', (c, a) => { const r = route(a); c.d.routes = c.d.routes.filter(x => !(x.net === r.net && x.mask === r.mask && x.via === r.via)); return { changed: true }; }, L3);
cmd('config', 'auto-routing', c => { c.d.autoRoute = true; return { changed: true }; }, L3);
cmd('config', 'no auto-routing', c => { c.d.autoRoute = false; return { changed: true }; }, L3);

cmd('if', 'shutdown', c => each(c, f => { f.up = false; }));
cmd('if', 'no shutdown', c => each(c, f => { f.up = true; }));
cmd('if', 'description <...>', (c, a) => each(c, f => { f.desc = a[0].slice(0, 64); }));
cmd('if', 'no description', c => each(c, f => { delete f.desc; }));
cmd('if', 'ip address <address> <mask>', (c, a) => {
  if (!isIp(a[0]) || !isMask(a[1])) throw '% Invalid address or mask';
  if (c.s.ifs.length > 1) throw '% Not allowed on a range';
  const f = c.d.ifs[c.s.ifs[0]];
  if (f.parent !== undefined && !f.tag) throw '% Configure "encapsulation dot1q <vlan>" first';
  return each(c, x => { x.ip = a[0]; x.mask = a[1]; });
}, L3);
cmd('if', 'no ip address', c => each(c, f => { f.ip = ''; }), L3);
const encap = native => (c, a) => {
  const id = vlanId(a[0]);
  if (c.s.ifs.some(i => c.d.ifs[i].parent === undefined)) throw '% Only valid on a subinterface';
  return each(c, f => { f.tag = id; f.native = native; });
};
cmd('if', 'encapsulation dot1q <vlan>', encap(false), L3);
cmd('if', 'encapsulation dot1q <vlan> native', encap(true), L3);
cmd('if', 'switchport mode access', c => each(c, f => { f.mode = 'access'; }), SW);
cmd('if', 'switchport mode trunk', c => each(c, f => { f.mode = 'trunk'; }), SW);
cmd('if', 'switchport access vlan <id>', (c, a) => {
  const id = vlanId(a[0]), created = !c.d.vlans[id];
  if (created) c.d.vlans[id] = 'VLAN' + String(id).padStart(4, '0');
  return { ...each(c, f => { f.vlan = id; }), out: created ? `% Access VLAN does not exist. Creating vlan ${id}` : '' };
}, SW);
cmd('if', 'no switchport access vlan', c => each(c, f => { f.vlan = 1; }), SW);
cmd('if', 'switchport trunk native vlan <id>', (c, a) => { const id = vlanId(a[0]); return each(c, f => { f.native = id; }); }, SW);
cmd('if', 'no switchport trunk native vlan', c => each(c, f => { f.native = 1; }), SW);
cmd('if', 'switchport trunk allowed vlan <list>', (c, a) => { const l = vlanList(a[0]); return each(c, f => { f.allowed = [...l]; }); }, SW);
cmd('if', 'switchport trunk allowed vlan add <list>', (c, a) => { const l = vlanList(a[0]); return each(c, f => { if (f.allowed) f.allowed = [...new Set([...f.allowed, ...l])].sort((x, y) => x - y); }); }, SW);
cmd('if', 'switchport trunk allowed vlan remove <list>', (c, a) => {
  const l = vlanList(a[0]);
  return each(c, f => { f.allowed = (f.allowed || Array.from({ length: 4094 }, (_, i) => i + 1)).filter(v => !l.includes(v)); });
}, SW);
cmd('if', 'no switchport trunk allowed vlan', c => each(c, f => { f.allowed = null; }), SW);

cmd('config if vlan', 'exit', c => { c.s.mode = c.s.mode === 'config' ? 'priv' : 'config'; });
cmd('priv user', 'exit', c => { c.s.mode = 'user'; });
cmd('config if vlan', 'end', c => { c.s.mode = 'priv'; });

const available = (d, mode) => C.filter(c => c.modes.includes(mode) && (!c.only || c.only(d)));
/* Join "gi 0/0" into "gi0/0" after the word "interface". */
const tokens = line => line.trim().replace(/^((?:do\s+)?int\w*\s+(?!ran)[a-z]+)\s+(?=\d)/i, '$1').split(/\s+/).filter(Boolean);
const isParam = w => w.startsWith('<');
const starts = (word, typed) => word.startsWith(typed.toLowerCase());
/* "do ..." runs an exec command from a config mode. */
function context(d, s, t) {
  const cfg = !['user', 'priv'].includes(s.mode);
  return cfg && t[0]?.toLowerCase() === 'do' ? { list: available(d, 'priv'), t: t.slice(1) } : { list: available(d, s.mode), t };
}
/* Candidates whose leading words accept the typed words, preferring keywords over parameters. */
function narrow(list, t) {
  let pool = list;
  for (let i = 0; i < t.length; i++) {
    const rest = c => c.words[i] === '<...>' || (i >= c.words.length && c.words.at(-1) === '<...>');
    const keys = pool.filter(c => c.words[i] && !isParam(c.words[i]) && starts(c.words[i], t[i]));
    const exact = keys.filter(c => c.words[i] === t[i].toLowerCase());
    pool = exact.length ? exact : keys.length ? keys : pool.filter(c => rest(c) || (c.words[i] && isParam(c.words[i])));
  }
  return pool;
}
function iosExec(topo, d, s, line) {
  const ctx = context(d, s, tokens(line)), t = ctx.t;
  if (!t.length) return {};
  const pool = narrow(ctx.list, t);
  if (!pool.length) return { out: "% Invalid input detected (type ? to see what is allowed here)" };
  const full = pool.filter(c => c.words.length === t.length || (c.words.at(-1) === '<...>' && t.length >= c.words.length));
  if (!full.length) return { out: new Set(pool.map(c => c.words[t.length - 1])).size > 1 ? `% Ambiguous command: "${line.trim()}"` : '% Incomplete command.' };
  if (full.length > 1) return { out: `% Ambiguous command: "${line.trim()}"` };
  const c = full[0], args = [];
  c.words.forEach((w, i) => { if (isParam(w)) args.push(w === '<...>' ? t.slice(i).join(' ') : t[i]); });
  try { return c.run({ t: topo, d, s }, args) || {}; }
  catch (err) { if (typeof err !== 'string') throw err; return { out: err }; }
}

const HOST_HELP = 'ipconfig                 show address\nip ADDRESS MASK [GW]     set a static address\nip dhcp                  use DHCP\nping TARGET\ntracert TARGET';
function hostExec(topo, d, line) {
  const a = line.trim().split(/\s+/), k = a[0].toLowerCase();
  if (!k) return {};
  if (k === 'help' || k === '?') return { out: HOST_HELP };
  if (k === 'ipconfig') return { out: `IPv4 Address . . : ${d.ifs[0].ip || 'none'}\nSubnet Mask  . . : ${d.ifs[0].ip ? d.ifs[0].mask : 'none'}\nDefault Gateway  : ${d.gateway || 'none'}` };
  if (k === 'ping' && a[1]) return doPing(topo, d, a[1]);
  if ((k === 'tracert' || k === 'traceroute') && a[1]) return doPing(topo, d, a[1], true);
  if (k === 'ip' && a[1] === 'dhcp') { d.dhcpClient = true; return { out: 'DHCP enabled', changed: true }; }
  if (k === 'ip' && isIp(a[1]) && isMask(a[2]) && (!a[3] || isIp(a[3]))) {
    d.dhcpClient = false; Object.assign(d.ifs[0], { ip: a[1], mask: a[2] }); d.gateway = a[3] || ''; return { out: 'OK', changed: true };
  }
  return { out: 'Unknown command. Type help' };
}
function exec(topo, d, s, line) {
  if (!d.on) return { out: `% ${d.name} is powered off` };
  if (isIos(d)) return iosExec(topo, d, s, line);
  if (Net.TYPES[d.type].host) return hostExec(topo, d, line);
  return { out: 'This device has no command line' };
}
function help(d, s, line) {
  if (!isIos(d)) return HOST_HELP;
  const partial = line && !/\s$/.test(line), ctx = context(d, s, tokens(line)), done = partial ? ctx.t.slice(0, -1) : ctx.t;
  const word = partial ? ctx.t.at(-1) || '' : '';
  const next = new Set(narrow(ctx.list, done).map(c => c.words[done.length] || '<cr>').filter(w => !word || starts(w, word)));
  return next.size ? [...next].sort().map(w => '  ' + w).join('\n') : '% Unrecognized command';
}
function complete(d, s, line) {
  if (!isIos(d) || /\s$/.test(line)) return line;
  const ctx = context(d, s, tokens(line)), done = ctx.t.slice(0, -1), word = ctx.t.at(-1);
  if (!word) return line;
  const next = [...new Set(narrow(ctx.list, done).map(c => c.words[done.length]).filter(w => w && !isParam(w) && starts(w, word)))];
  return next.length === 1 ? line.slice(0, line.length - word.length) + next[0] + ' ' : line;
}

/* A working two-VLAN topology to practise on and break. */
function vlanLab() {
  const t = { name: 'VLAN lab', devices: [], links: [], zones: [] };
  const add = (type, x, y) => Net.createDevice(t, type, x, y);
  const r = add('router', -200, -180), a = add('switch', -200, 0), b = add('switch', 200, 0);
  const pcs = [[-340, 180], [-100, 180], [100, 180], [340, 180]].map(p => add('pc', ...p));
  const wire = (x, y) => Net.connect(t, x.id, y.id, 'copper').link;
  const up = wire(a, r), mid = wire(a, b);
  const access = [wire(a, pcs[0]), wire(a, pcs[1]), wire(b, pcs[2]), wire(b, pcs[3])];
  r.autoRoute = false;
  const run = (d, lines) => { const s = { mode: 'config', ifs: [], vlan: null }; lines.forEach(l => exec(t, d, s, l)); };
  for (const sw of [a, b]) {
    run(sw, ['vlan 10', 'name SALES', 'vlan 20', 'name HR']);
    access.forEach((l, i) => { if (l.a.d === sw.id) run(sw, [`interface ${sw.ifs[l.a.p].name}`, 'switchport mode access', `switchport access vlan ${i % 2 ? 20 : 10}`]); });
  }
  const trunk = (sw, p) => run(sw, [`interface ${sw.ifs[p].name}`, 'switchport mode trunk', 'switchport trunk allowed vlan 10,20']);
  trunk(a, up.a.p); trunk(a, mid.a.p); trunk(b, mid.b.p);
  const g = r.ifs[up.b.p].name;
  run(r, [10, 20].flatMap(v => [`interface ${g}.${v}`, `encapsulation dot1q ${v}`, `ip address 192.168.${v}.1 255.255.255.0`]));
  pcs.forEach((p, i) => { const v = i % 2 ? 20 : 10; Object.assign(p.ifs[0], { ip: `192.168.${v}.${11 + i}` }); p.gateway = `192.168.${v}.1`; });
  t.zones = [{ id: Net.uid(), label: 'Switch A side', color: '#22d3ee', x: -420, y: -60, w: 400, h: 320 }, { id: Net.uid(), label: 'Switch B side', color: '#a78bfa', x: 20, y: -60, w: 400, h: 320 }];
  return t;
}

const api = { session, prompt, exec, help, complete, runningConfig, vlanLab };
if (typeof module !== 'undefined') module.exports = api; else root.Cli = api;
})(this);
