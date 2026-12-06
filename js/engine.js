/* NetForge network engine: topology model + simplified IPv4 simulation. No DOM. */
(function (root) {
  const TYPES = {
    router:   { label: 'Router',       group: 'Network',  color: '#22d3ee', ports: 6,  pre: 'R',   l3: true,  port: 'Gi0/' },
    switch:   { label: 'Switch',       group: 'Network',  color: '#a78bfa', ports: 24, pre: 'SW',  l2: true,  port: 'Fa0/' },
    firewall: { label: 'Firewall',     group: 'Network',  color: '#fb7185', ports: 4,  pre: 'FW',  l3: true,  port: 'Eth' },
    ap:       { label: 'Access Point', group: 'Network',  color: '#2dd4bf', ports: 16, pre: 'AP',  l2: true,  port: 'Radio' },
    server:   { label: 'Server',       group: 'Devices',  color: '#34d399', ports: 1,  pre: 'SRV', host: true, port: 'Eth' },
    pc:       { label: 'PC',           group: 'Devices',  color: '#60a5fa', ports: 1,  pre: 'PC',  host: true, port: 'Eth' },
    laptop:   { label: 'Laptop',       group: 'Devices',  color: '#818cf8', ports: 1,  pre: 'LT',  host: true, port: 'Eth' },
    phone:    { label: 'Phone',        group: 'Devices',  color: '#f472b6', ports: 1,  pre: 'PH',  host: true, port: 'Wlan' },
    printer:  { label: 'Printer',      group: 'Devices',  color: '#fbbf24', ports: 1,  pre: 'PRN', host: true, port: 'Eth' },
    cloud:    { label: 'Cloud',        group: 'WAN',      color: '#93c5fd', ports: 12, pre: 'CLOUD', l2: true, port: 'Link' },
    internet: { label: 'Internet',     group: 'WAN',      color: '#f59e0b', ports: 8,  pre: 'ISP', l3: true,  port: 'Wan' }
  };
  const PUBLIC_IPS = ['8.8.8.8', '1.1.1.1'];
  const uid = () => Math.random().toString(36).slice(2, 9);

  const ip2n = s => {
    if (typeof s !== 'string' || !/^(\d{1,3}\.){3}\d{1,3}$/.test(s)) return null;
    const p = s.split('.').map(Number);
    return p.some(x => x > 255) ? null : ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
  };
  const n2ip = n => [24, 16, 8, 0].map(s => (n >>> s) & 255).join('.');
  const prefixOf = m => (ip2n(m) || 0).toString(2).split('1').length - 1;
  const sameNet = (a, b, m) => {
    const x = ip2n(a), y = ip2n(b), k = ip2n(m);
    return x !== null && y !== null && k !== null && ((x & k) >>> 0) === ((y & k) >>> 0);
  };

  function createDevice(topo, type, x, y) {
    const t = TYPES[type];
    let i = t.host || type === 'router' || type === 'switch' ? 1 : 1;
    while (topo.devices.some(d => d.name === t.pre + i)) i++;
    const d = {
      id: uid(), type, name: t.pre + i, x, y, on: true,
      ifs: Array.from({ length: t.ports }, (_, n) => ({
        name: t.port + (t.port === 'Eth' || t.port === 'Wlan' ? n : n), ip: '', mask: '255.255.255.0', up: true
      })),
      gateway: '', dhcpClient: false, dhcpServer: false, routes: [],
      autoRoute: !!t.l3, blockPing: false
    };
    if (type === 'switch') {
      d.vlans = { 1: 'default' };
      d.ifs.forEach(f => Object.assign(f, { mode: 'access', vlan: 1, native: 1, allowed: null }));
    }
    topo.devices.push(d);
    return d;
  }
  const dev = (topo, id) => topo.devices.find(d => d.id === id);
  const linkAt = (topo, d, p) => topo.links.find(l => (l.a.d === d && l.a.p === p) || (l.b.d === d && l.b.p === p));
  const freePort = (topo, d) => d.ifs.findIndex((f, p) => f.parent === undefined && !linkAt(topo, d.id, p));
  /* Subinterfaces live after the physical ports and borrow their parent's cable. */
  const phys = (d, p) => d.ifs[p].parent ?? p;
  const ifUp = (d, p) => d.ifs[p].up && d.ifs[phys(d, p)].up && (d.ifs[p].parent === undefined || !!d.ifs[p].tag);
  const allows = (f, v) => !f.allowed || f.allowed.includes(v);
  const other = (l, d) => (l.a.d === d ? l.b : l.a);

  function connect(topo, aId, bId, type) {
    const a = dev(topo, aId), b = dev(topo, bId);
    if (!a || !b || a === b) return { error: 'Pick two different devices' };
    const ap = freePort(topo, a), bp = freePort(topo, b);
    if (ap < 0 || bp < 0) return { error: `${ap < 0 ? a.name : b.name} has no free ports` };
    if (type === 'auto') {
      const wl = d => ['laptop', 'phone'].includes(d.type);
      type = (a.type === 'ap' && wl(b)) || (b.type === 'ap' && wl(a)) ? 'wireless'
        : ['cloud', 'internet'].some(t => a.type === t || b.type === t) ? 'fiber' : 'copper';
    }
    if (type === 'wireless' && a.type !== 'ap' && b.type !== 'ap') return { error: 'Wireless links need an Access Point' };
    const link = { id: uid(), a: { d: aId, p: ap }, b: { d: bId, p: bp }, type, up: true };
    topo.links.push(link);
    return { link };
  }

  const linkLive = (topo, l) => l.up && [l.a, l.b].every(e => {
    const d = dev(topo, e.d);
    return d && d.on && d.ifs[e.p].up;
  });

  /* Every L3/host interface in the same broadcast domain as (device, interface). tag: 802.1Q id or null. */
  function segment(topo, dId, port) {
    const src = dev(topo, dId), f0 = src.ifs[port];
    if (!ifUp(src, port)) return [];
    const found = [], seen = new Set();
    const queue = [[dId, phys(src, port), f0.parent !== undefined && !f0.native ? f0.tag : null, []]];
    while (queue.length) {
      const [id, p, tag, path] = queue.shift();
      const l = linkAt(topo, id, p);
      if (!l || !linkLive(topo, l)) continue;
      const end = other(l, id), d = dev(topo, end.d);
      const next = path.concat({ link: l.id, from: id, to: d.id });
      if (d.type === 'switch') {
        const inp = d.ifs[end.p];
        let vlan;
        if (inp.mode === 'trunk') { vlan = tag ?? inp.native; if (!allows(inp, vlan)) continue; }
        else if (tag === null) vlan = inp.vlan;
        else continue;
        if (!d.vlans[vlan] || seen.has(d.id + '/' + vlan)) continue;
        seen.add(d.id + '/' + vlan);
        d.ifs.forEach((o, q) => {
          if (q === end.p) return;
          if (o.mode === 'trunk') { if (allows(o, vlan)) queue.push([d.id, q, vlan === o.native ? null : vlan, next]); }
          else if (o.vlan === vlan) queue.push([d.id, q, null, next]);
        });
      } else if (TYPES[d.type].l2) {
        if (seen.has(d.id + '/' + tag)) continue;
        seen.add(d.id + '/' + tag);
        d.ifs.forEach((_, q) => { if (q !== end.p) queue.push([d.id, q, tag, next]); });
      } else {
        const i = d.ifs.findIndex((x, q) => phys(d, q) === end.p && ifUp(d, q) &&
          (tag === null ? q === end.p ? !d.ifs.some(s => s.parent === end.p && s.native) : !!x.native : x.parent !== undefined && !x.native && x.tag === tag));
        if (i >= 0 && !(d.id === dId && end.p === phys(src, port))) found.push({ dev: d, port: i, path: next });
      }
    }
    return found;
  }

  const addressed = d => d.ifs.map((f, p) => ({ f, p })).filter(x => ifUp(d, x.p) && ip2n(x.f.ip) !== null);
  const owns = (d, ip) => d.on && (addressed(d).some(x => x.f.ip === ip) || (d.type === 'internet' && PUBLIC_IPS.includes(ip)));
  const connectedPort = (topo, d, ip) => addressed(d).find(x => linkAt(topo, d.id, phys(d, x.p)) && sameNet(x.f.ip, ip, x.f.mask));

  /* Shortest path across L3 devices to one that owns, or is directly attached to, dst. */
  function dynamicHop(topo, start, dst) {
    const seen = new Set([start.id]), q = [[start, null]];
    while (q.length) {
      const [d, first] = q.shift();
      if (first && (owns(d, dst) || connectedPort(topo, d, dst))) return first;
      for (const { f, p } of addressed(d)) {
        for (const n of segment(topo, d.id, p)) {
          const nip = n.dev.ifs[n.port].ip;
          if (!TYPES[n.dev.type].l3 || seen.has(n.dev.id) || !sameNet(f.ip, nip, f.mask)) continue;
          seen.add(n.dev.id);
          q.push([n.dev, first || { port: p, via: nip }]);
        }
      }
    }
    return null;
  }

  function lookup(topo, d, dst) {
    const c = connectedPort(topo, d, dst);
    if (c) return { port: c.p, via: dst };
    const via = gw => { const p = connectedPort(topo, d, gw); return p ? { port: p.p, via: gw } : null; };
    if (TYPES[d.type].host) return d.gateway ? via(d.gateway) : null;
    const statics = d.routes.filter(r => sameNet(r.net, dst, r.mask)).sort((a, b) => prefixOf(b.mask) - prefixOf(a.mask));
    for (const r of statics) { const h = via(r.via); if (h) return h; }
    return d.autoRoute ? dynamicHop(topo, d, dst) : null;
  }

  /* One-way delivery. Returns hops (L3), steps (cable traversals) and why it failed. */
  function deliver(topo, src, dstIp, maxHops = 30) {
    const steps = [], hops = [];
    let cur = src, outPort = null;
    const fail = reason => ({ ok: false, reason, steps, hops, at: cur.id });
    if (!cur.on) return fail(`${cur.name} is powered off`);
    for (let ttl = 0; ttl <= maxHops; ttl++) {
      if (owns(cur, dstIp)) return { ok: true, steps, hops, dev: cur, outPort };
      if (cur !== src) {
        if (!TYPES[cur.type].l3) return fail(`${cur.name} does not forward packets`);
        if (cur.type === 'firewall' && cur.blockPing) return fail(`${cur.name} blocked ICMP`);
      }
      const r = lookup(topo, cur, dstIp);
      if (!r) return fail(`${cur.name}: no route to ${dstIp}` + (TYPES[cur.type].host && !cur.gateway ? ' (no default gateway)' : ''));
      const n = segment(topo, cur.id, r.port).find(s => owns(s.dev, r.via) && (s.dev.ifs[s.port].ip === r.via || s.dev.type === 'internet'));
      if (!n) return fail(`${cur.name}: ${r.via} did not answer ARP`);
      if (cur === src) outPort = r.port;
      steps.push(...n.path);
      cur = n.dev;
      hops.push({ id: cur.id, name: cur.name, ip: cur.ifs[n.port].ip });
    }
    return fail('TTL expired (routing loop)');
  }

  function resolveTarget(topo, target) {
    if (ip2n(target) !== null) return target;
    const d = topo.devices.find(x => x.name.toLowerCase() === String(target).toLowerCase());
    if (!d) return null;
    if (d.type === 'internet') return PUBLIC_IPS[0];
    const a = addressed(d)[0];
    return a ? a.f.ip : null;
  }

  function ping(topo, srcId, target) {
    const src = dev(topo, srcId), ip = resolveTarget(topo, target);
    if (!ip) return { ok: false, reason: `Cannot resolve "${target}" to an IP address`, steps: [], hops: [], back: [] };
    if (!addressed(src).length) return { ok: false, ip, reason: `${src.name} has no IP address`, steps: [], hops: [], back: [], at: src.id };
    const go = deliver(topo, src, ip);
    if (!go.ok) return { ...go, ip, back: [] };
    if (go.dev === src) return { ...go, ip, back: [] };
    // reply goes to the interface the request left from
    const ret = deliver(topo, go.dev, src.ifs[go.outPort].ip);
    return { ok: ret.ok, ip, hops: go.hops, steps: go.steps, back: ret.steps, at: ret.at,
      reason: ret.ok ? '' : 'Reply lost: ' + ret.reason, ms: Math.max(1, go.steps.length + ret.steps.length) };
  }

  /* Hand out leases to every DHCP client. */
  function runDhcp(topo) {
    const clients = topo.devices.filter(d => d.dhcpClient && TYPES[d.type].host);
    clients.forEach(c => { c.ifs[0].ip = ''; c.gateway = ''; });
    let n = 0;
    for (const c of clients) {
      if (!c.on || !linkAt(topo, c.id, 0)) continue;
      const offer = segment(topo, c.id, 0).find(s => s.dev.dhcpServer && ip2n(s.dev.ifs[s.port].ip) !== null);
      if (!offer) continue;
      const f = offer.dev.ifs[offer.port], mask = ip2n(f.mask), base = (ip2n(f.ip) & mask) >>> 0;
      const used = new Set(topo.devices.flatMap(d => d.ifs.map(i => i.ip)));
      for (let h = 100; h < Math.min(255, (~mask >>> 0)); h++) {
        const cand = n2ip(base + h);
        if (used.has(cand)) continue;
        c.ifs[0].ip = cand; c.ifs[0].mask = f.mask;
        c.gateway = TYPES[offer.dev.type].l3 ? f.ip : offer.dev.gateway;
        n++; break;
      }
    }
    return n;
  }

  /* One click addressing: a /24 per layer-2 segment, gateways set to the local router. */
  function autoAddress(topo) {
    topo.devices.forEach(d => { d.ifs.forEach(f => { f.ip = ''; f.mask = '255.255.255.0'; }); d.gateway = ''; });
    const done = new Set(), segs = [];
    for (const d of topo.devices) {
      if (TYPES[d.type].l2) continue;
      d.ifs.forEach((_, p) => {
        if (done.has(d.id + ':' + p) || !linkAt(topo, d.id, phys(d, p))) return;
        const members = [{ dev: d, port: p }, ...segment(topo, d.id, p)];
        members.forEach(m => done.add(m.dev.id + ':' + m.port));
        if (members.length > 1) segs.push(members);
      });
    }
    let lan = 1, wan = 0;
    for (const members of segs) {
      const hosts = members.filter(m => TYPES[m.dev.type].host);
      const net = hosts.length ? `192.168.${lan++}.` : `10.0.${wan++}.`;
      const routers = members.filter(m => TYPES[m.dev.type].l3)
        .sort((a, b) => (a.dev.type === 'internet') - (b.dev.type === 'internet'));
      let r = 1, h = 10;
      routers.forEach(m => { m.dev.ifs[m.port].ip = net + r++; });
      hosts.forEach(m => {
        m.dev.ifs[m.port].ip = net + h++;
        if (routers.length) m.dev.gateway = routers[0].dev.ifs[routers[0].port].ip;
      });
    }
    runDhcp(topo);
    return segs.length;
  }

  function diagnose(topo) {
    const out = [], ips = {};
    for (const d of topo.devices) {
      const add = (level, msg) => out.push({ level, msg, id: d.id });
      if (!d.on) add('warn', `${d.name} is powered off`);
      if (!topo.links.some(l => l.a.d === d.id || l.b.d === d.id)) add('warn', `${d.name} is not cabled`);
      else if (TYPES[d.type].host && !addressed(d).length) add('error', `${d.name} has no IP address`);
      for (const { f } of addressed(d)) (ips[f.ip] = ips[f.ip] || []).push(d);
      if (TYPES[d.type].host && d.gateway && addressed(d).length && !sameNet(d.gateway, addressed(d)[0].f.ip, addressed(d)[0].f.mask))
        add('error', `${d.name}: gateway is outside its subnet`);
    }
    for (const l of topo.links) {
      const [a, b] = [l.a, l.b].map(x => ({ d: dev(topo, x.d), f: dev(topo, x.d).ifs[x.p] }));
      if (a.d.type !== 'switch' || b.d.type !== 'switch') continue;
      const where = `${a.d.name} ${a.f.name} ↔ ${b.d.name} ${b.f.name}`;
      if (a.f.mode !== b.f.mode) out.push({ level: 'error', msg: `Trunk/access mismatch: ${where}`, id: a.d.id });
      else if (a.f.mode === 'trunk' && a.f.native !== b.f.native) out.push({ level: 'error', msg: `Native VLAN mismatch: ${where}`, id: a.d.id });
    }
    for (const [ip, ds] of Object.entries(ips))
      if (ds.length > 1) out.push({ level: 'error', msg: `Duplicate IP ${ip}: ${ds.map(d => d.name).join(', ')}`, id: ds[0].id });
    return out;
  }

  const api = { TYPES, PUBLIC_IPS, uid, ip2n, n2ip, prefixOf, createDevice, dev, connect, linkAt, other, linkLive, segment,
    addressed, phys, ping, lookup, resolveTarget, runDhcp, autoAddress, diagnose };
  if (typeof module !== 'undefined') module.exports = api; else root.Net = api;
})(this);
