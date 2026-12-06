(() => {
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const svg = $('#canvas'), world = $('#world');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24">${UI_ICONS[n]}</svg>`;
const devIcon = t => `<svg viewBox="0 0 48 48">${DEVICE_ICONS[t]}</svg>`;
const T = Net.TYPES, KEY = 'netforge.v1';
const store = { get() { try { return localStorage.getItem(KEY); } catch { return null; } }, set(v) { try { localStorage.setItem(KEY, v); } catch {} } };

let topo = blank(), sel = new Set(), tool = 'select', iso = false;
let view = { x: 0, y: 0, k: 1 };
let undoStack = [], redoStack = [], last = '';
let cableFrom = null, pingFrom = null, pointer = null, cliDev = null, clipboard = [];

function blank() { return { name: 'Untitled network', devices: [], links: [], zones: [] }; }

/* ---------- projection ---------- */
const C = Math.cos(Math.PI / 6), S = .5;
const proj = (x, y) => iso ? [(x - y) * C, (x + y) * S] : [x, y];
const unproj = (u, v) => iso ? [(u / C + v / S) / 2, (v / S - u / C) / 2] : [u, v];
const toScreen = (x, y) => { const [u, v] = proj(x, y); return [u * view.k + view.x, v * view.k + view.y]; };
const toWorld = (cx, cy) => unproj((cx - view.x) / view.k, (cy - view.y) / view.k);
const snap = v => Math.round(v / 20) * 20;

/* ---------- history & persistence ---------- */
function commit() {
  Net.runDhcp(topo);
  const now = JSON.stringify(topo);
  if (now !== last) { undoStack.push(last); if (undoStack.length > 80) undoStack.shift(); redoStack = []; last = now; store.set(now); }
  render();
}
function restore(from, to) {
  if (!from.length) return;
  to.push(last); last = from.pop(); topo = JSON.parse(last); store.set(last); sel.clear(); cableFrom = pingFrom = null; render();
}
function load(data, fit = true) {
  topo = clean(data); sel.clear(); cliDev = null; sessions.clear(); cableFrom = pingFrom = null; commit(); if (fit) fitView();
}
/* Imported files and share links are untrusted: rebuild every object from known fields only. */
function clean(d) {
  if (!d || !Array.isArray(d.devices) || !Array.isArray(d.links)) throw new Error('Not a NetForge file');
  const out = blank(), ids = new Map(), str = v => String(v ?? '').slice(0, 64), num = v => Number.isFinite(+v) ? +v : 0;
  out.name = str(d.name) || out.name;
  for (const s of d.devices.slice(0, 400)) {
    if (!Object.hasOwn(T, s.type)) continue;
    const n = Net.createDevice(out, s.type, num(s.x), num(s.y));
    ids.set(s.id, n.id);
    n.name = str(s.name) || n.name; n.on = s.on !== false; n.gateway = str(s.gateway);
    for (const k of ['dhcpClient', 'dhcpServer', 'autoRoute', 'blockPing']) n[k] = !!s[k];
    n.ifs.forEach((f, i) => { const g = s.ifs?.[i]; if (g) Object.assign(f, { ip: str(g.ip), mask: str(g.mask), up: g.up !== false }); });
    const vid = v => Number.isInteger(+v) && +v >= 1 && +v <= 4094 ? +v : 1;
    n.ifs.forEach((f, i) => {
      const g = s.ifs?.[i]; if (!g) return;
      if (g.desc) f.desc = str(g.desc);
      if (n.type === 'switch') Object.assign(f, { mode: g.mode === 'trunk' ? 'trunk' : 'access', vlan: vid(g.vlan), native: vid(g.native), allowed: Array.isArray(g.allowed) ? g.allowed.map(vid) : null });
    });
    if (n.type === 'switch') for (const [k, v] of Object.entries(s.vlans || {})) n.vlans[vid(k)] = str(v);
    if (T[n.type].l3) for (const g of (s.ifs || []).slice(n.ifs.length, 64)) {
      const p = g.parent;
      if (Number.isInteger(p) && p >= 0 && p < T[n.type].ports)
        n.ifs.push({ name: str(g.name), parent: p, tag: g.tag ? vid(g.tag) : null, native: !!g.native, ip: str(g.ip), mask: str(g.mask), up: g.up !== false });
    }
    if (s.startup) n.startup = String(s.startup).slice(0, 8000);
    n.routes = (s.routes || []).slice(0, 50).map(r => ({ net: str(r.net), mask: str(r.mask), via: str(r.via) }));
  }
  for (const l of d.links.slice(0, 1000)) {
    const a = ids.get(l.a?.d), b = ids.get(l.b?.d), type = ['copper', 'fiber', 'serial', 'wireless'].includes(l.type) ? l.type : 'copper';
    if (!a || !b || a === b) continue;
    const ok = (id, p) => Number.isInteger(p) && p >= 0 && p < T[Net.dev(out, id).type].ports && !Net.linkAt(out, id, p);
    if (ok(a, l.a.p) && ok(b, l.b.p)) out.links.push({ id: Net.uid(), a: { d: a, p: l.a.p }, b: { d: b, p: l.b.p }, type, up: l.up !== false });
  }
  out.zones = (d.zones || []).slice(0, 50).map(z => ({ id: Net.uid(), x: num(z.x), y: num(z.y), w: num(z.w), h: num(z.h), label: str(z.label),
    color: /^#[0-9a-f]{6}$/i.test(z.color) ? z.color : '#7c5cff' }));
  return out;
}

/* ---------- feedback ---------- */
function toast(msg, kind = '') {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; $('#toasts').append(t);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(() => t.remove(), 2800);
}
function log(msg, kind = '') {
  const d = document.createElement('div'); d.className = kind; d.textContent = msg; $('#log').append(d);
  while ($('#log').children.length > 200) $('#log').firstChild.remove();
  $('#log').scrollTop = 1e9;
}

/* ---------- rendering ---------- */
function renderTransform() {
  world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
  $('#zoomLabel').textContent = Math.round(view.k * 100) + '%';
  drawMinimap();
}
function drawGrid() {
  let p = '';
  for (let i = -3000; i <= 3000; i += 40) {
    const a = proj(i, -3000), b = proj(i, 3000), c = proj(-3000, i), d = proj(3000, i);
    p += `M${a}L${b}M${c}L${d}`;
  }
  $('#grid').innerHTML = `<path class="gridline" d="${p}"/>`;
}
function nodeSvg(d) {
  const t = T[d.type], [x, y] = proj(d.x, d.y), ip = Net.addressed(d)[0];
  const sub = d.type === 'internet' ? '8.8.8.8' : ip ? ip.f.ip + '/' + Net.prefixOf(ip.f.mask) : d.dhcpClient ? 'DHCP…' : '';
  const body = iso
    ? `<ellipse class="halo" cy="14" rx="52" ry="27"/>
       <path class="side" d="M-38 0 0 22 38 0v11L0 33-38 11z"/><path class="tile" d="M0-22 38 0 0 22-38 0z"/>
       <g transform="translate(-27 -47) scale(1.12)"><g class="ico" style="filter:drop-shadow(0 5px 4px rgba(0,0,0,.4))">${DEVICE_ICONS[d.type]}</g></g>`
    : `<circle class="halo" r="46"/><rect class="tile" x="-31" y="-31" width="62" height="62" rx="18"/>
       <g class="ico" transform="translate(-24 -24)">${DEVICE_ICONS[d.type]}</g>`;
  return `<g class="node ${sel.has(d.id) || cableFrom === d.id || pingFrom === d.id ? 'sel' : ''} ${d.on ? '' : 'off'}" data-id="${d.id}" style="--c:${t.color}" transform="translate(${x} ${y})">
    ${body}<text class="name" y="48">${esc(d.name)}</text><text class="ip" y="62">${esc(sub)}</text></g>`;
}
function linkPath(a, b, bend) {
  const p = proj(a.x, a.y), q = proj(b.x, b.y);
  const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], dx = q[0] - p[0], dy = q[1] - p[1], n = Math.hypot(dx, dy) || 1;
  const c = [m[0] - dy / n * bend, m[1] + dx / n * bend];
  return { p, q, c, d: `M${p}Q${c} ${q}` };
}
function bendOf(l) {
  const same = topo.links.filter(o => [o.a.d, o.b.d].sort().join() === [l.a.d, l.b.d].sort().join());
  return same.length > 1 ? (same.indexOf(l) - (same.length - 1) / 2) * 44 * (l.a.d < l.b.d ? 1 : -1) : 0;
}
const along = (g, t) => [0, 1].map(i => (1 - t) ** 2 * g.p[i] + 2 * (1 - t) * t * g.c[i] + t * t * g.q[i]);
function linkSvg(l) {
  const a = Net.dev(topo, l.a.d), b = Net.dev(topo, l.b.d), g = linkPath(a, b, bendOf(l));
  const dist = Math.hypot(g.q[0] - g.p[0], g.q[1] - g.p[1]) || 1, t = Math.min(.4, 50 / dist);
  const end = (dv, e, at) => { const [x, y] = along(g, at); return `<circle cx="${x}" cy="${y}" r="3.5"/><text class="port-label" x="${x}" y="${y - 8}">${esc(dv.ifs[e.p].name)}</text>`; };
  const trunk = [[a, l.a], [b, l.b]].some(([d, x]) => d.ifs[x.p].mode === 'trunk');
  return `<g class="link ${trunk ? 'trunk ' : ''}${l.type} ${Net.linkLive(topo, l) ? '' : 'down'} ${sel.has(l.id) ? 'sel' : ''}" data-id="${l.id}">
    <path class="hit" d="${g.d}"/><path class="wire" d="${g.d}"/>${l.type !== 'wireless' ? `<path class="flow" d="${g.d}"/>` : ''}
    ${end(a, l.a, t)}${end(b, l.b, 1 - t)}</g>`;
}
function zoneSvg(z) {
  const pts = [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]].map(p => proj(...p));
  const [tx, ty] = proj(z.x + 14, z.y + 22);
  return `<g class="zone ${sel.has(z.id) ? 'sel' : ''}" data-id="${z.id}" style="--c:${z.color}"><polygon points="${pts.join(' ')}"/><text x="${tx}" y="${ty}">${esc(z.label)}</text></g>`;
}
function drawCanvas() {
  $('#zones').innerHTML = topo.zones.map(zoneSvg).join('');
  $('#links').innerHTML = topo.links.map(linkSvg).join('');
  $('#nodes').innerHTML = [...topo.devices].sort((a, b) => proj(a.x, a.y)[1] - proj(b.x, b.y)[1]).map(nodeSvg).join('');
}
function render() {
  drawCanvas(); renderInspector(); renderTransform();
  $('#empty').hidden = topo.devices.length > 0;
  $('#stats').textContent = `${topo.devices.length} devices · ${topo.links.length} links`;
  if (document.activeElement !== $('#projectName')) $('#projectName').value = topo.name;
  svg.dataset.tool = tool;
  $('#prompt').textContent = promptText();
}
function drawMinimap() {
  const c = $('#minimap'), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  const pts = topo.devices.map(d => ({ p: proj(d.x, d.y), d }));
  const a = [-view.x / view.k, -view.y / view.k], b = [(innerWidth - view.x) / view.k, (innerHeight - view.y) / view.k];
  const xs = [a[0], b[0], ...pts.map(o => o.p[0])], ys = [a[1], b[1], ...pts.map(o => o.p[1])];
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const k = Math.min((c.width - 20) / (Math.max(...xs) - x0), (c.height - 20) / (Math.max(...ys) - y0));
  const m = p => [10 + (p[0] - x0) * k, 10 + (p[1] - y0) * k];
  c._map = { x0, y0, k };
  g.strokeStyle = '#7c8ac0'; g.globalAlpha = .6;
  for (const l of topo.links) {
    g.beginPath(); g.moveTo(...m(proj(Net.dev(topo, l.a.d).x, Net.dev(topo, l.a.d).y)));
    g.lineTo(...m(proj(Net.dev(topo, l.b.d).x, Net.dev(topo, l.b.d).y))); g.stroke();
  }
  g.globalAlpha = 1;
  for (const o of pts) { g.fillStyle = T[o.d.type].color; g.beginPath(); g.arc(...m(o.p), 6, 0, 7); g.fill(); }
  const q = m(a), r = m(b); g.strokeStyle = '#22d3ee'; g.lineWidth = 2; g.strokeRect(q[0], q[1], r[0] - q[0], r[1] - q[1]); g.lineWidth = 1;
}

/* ---------- inspector ---------- */
const field = (label, key, value, type = 'text') =>
  `<label class="field"><span>${label}</span><input type="${type}" data-key="${key}" ${type === 'checkbox' ? (value ? 'checked' : '') : `value="${esc(value)}"`}></label>`;
function renderInspector() {
  const box = $('#inspector'), id = [...sel][0];
  const d = Net.dev(topo, id), l = topo.links.find(x => x.id === id), z = topo.zones.find(x => x.id === id);
  box.hidden = !sel.size || (!d && !l && !z);
  if (box.hidden) return;
  const buttons = (extra = '') => `<div class="row">${extra}<button class="danger" data-act="delete">Delete</button></div>`;
  if (sel.size > 1) { box.innerHTML = `<b>${sel.size} items selected</b>${buttons('<button data-act="duplicate">Duplicate</button>')}`; return; }
  if (z) { box.innerHTML = `<h4>Zone</h4>${field('Label', 'label', z.label)}${field('Colour', 'color', z.color, 'color')}${buttons()}`; return; }
  if (l) {
    const a = Net.dev(topo, l.a.d), b = Net.dev(topo, l.b.d);
    box.innerHTML = `<h4>${l.type} link</h4><p>${esc(a.name)} ${esc(a.ifs[l.a.p].name)} ↔ ${esc(b.name)} ${esc(b.ifs[l.b.p].name)}</p>${field('Link up', 'up', l.up, 'checkbox')}${buttons()}`;
    return;
  }
  const t = T[d.type];
  let h = `<div class="head" style="--c:${t.color}">${devIcon(d.type)}<div><b>${esc(d.name)}</b><small>${t.label}</small></div></div>
    ${field('Name', 'name', d.name)}${field('Power', 'on', d.on, 'checkbox')}`;
  if (t.host) h += field('DHCP client', 'dhcpClient', d.dhcpClient, 'checkbox') + field('Gateway', 'gateway', d.gateway);
  if (d.type === 'server') h += field('DHCP server', 'dhcpServer', d.dhcpServer, 'checkbox');
  if (t.l3) h += field('Dynamic routing', 'autoRoute', d.autoRoute, 'checkbox') + field('DHCP server', 'dhcpServer', d.dhcpServer, 'checkbox');
  if (d.type === 'firewall') h += field('Block ping', 'blockPing', d.blockPing, 'checkbox');
  h += '<h4 style="margin-top:12px">Interfaces</h4>';
  const used = d.ifs.map((f, p) => ({ f, p, l: Net.linkAt(topo, d.id, p) })).map(x => ({ ...x, l: x.l || (x.f.parent !== undefined ? Net.linkAt(topo, d.id, x.f.parent) : null) })).filter(x => x.l || x.p === 0);
  for (const { f, p, l } of used) {
    const peer = l && Net.dev(topo, Net.other(l, d.id).d);
    h += `<div class="port"><b>${esc(f.name)}</b><small>${peer ? '→ ' + esc(peer.name) : 'not connected'}</small>
      ${d.type === 'switch' ? `<div class="field"><span>${f.mode === 'trunk' ? 'Trunk, native VLAN ' + f.native : 'Access VLAN ' + f.vlan}</span></div>` : ''}${t.l2 ? '' : field('IP', `if.${p}.ip`, f.ip) + field('Mask', `if.${p}.mask`, f.mask)}${field('Enabled', `if.${p}.up`, f.up, 'checkbox')}</div>`;
  }
  if (t.l3) h += `<h4>Static routes</h4>${d.routes.map((r, i) => `<div class="field"><span>${esc(r.net)}/${Net.prefixOf(r.mask)} via ${esc(r.via)}</span><button data-act="delroute" data-i="${i}" aria-label="Remove route">✕</button></div>`).join('') || '<small>None. Add with: ip route NET MASK NEXTHOP</small>'}`;
  box.innerHTML = h + buttons('<button data-act="terminal">Terminal</button><button data-act="pingfrom">Ping from</button><button data-act="duplicate">Copy</button>');
}
$('#inspector').addEventListener('change', e => {
  const key = e.target.dataset.key; if (!key) return;
  const id = [...sel][0], o = Net.dev(topo, id) || topo.links.find(x => x.id === id) || topo.zones.find(x => x.id === id);
  const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value.trim();
  const part = key.split('.');
  const isAddr = ['ip', 'mask', 'gateway'].includes(part.at(-1));
  if (isAddr && v && Net.ip2n(v) === null) { e.target.classList.add('invalid'); return toast('Not a valid IPv4 address', 'err'); }
  if (part[0] === 'if') o.ifs[+part[1]][part[2]] = v; else o[key] = v;
  commit();
});

/* ---------- editing ---------- */
function addDevice(type, x, y) {
  const d = Net.createDevice(topo, type, snap(x), snap(y));
  if (type === 'phone') d.dhcpClient = true;
  sel = new Set([d.id]); commit(); log(`Added ${d.name}`);
  return d;
}
function remove() {
  if (!sel.size) return;
  topo.devices = topo.devices.filter(d => !sel.has(d.id));
  topo.links = topo.links.filter(l => !sel.has(l.id) && Net.dev(topo, l.a.d) && Net.dev(topo, l.b.d));
  topo.zones = topo.zones.filter(z => !sel.has(z.id));
  sel.clear(); commit();
}
function paste(items) {
  const made = items.map(s => {
    const d = Net.createDevice(topo, s.type, s.x + 60, s.y + 60);
    Object.assign(d, { on: s.on, dhcpClient: s.dhcpClient, dhcpServer: false, autoRoute: s.autoRoute, blockPing: s.blockPing });
    return d.id;
  });
  if (made.length) { sel = new Set(made); commit(); }
}
const selectedDevices = () => topo.devices.filter(d => sel.has(d.id)).map(d => structuredClone(d));
function setTool(t) {
  tool = t; cableFrom = pingFrom = null;
  $$('[data-tool]', $('#tools')).forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  const h = { cable: 'Click the first device, then the second', ping: 'Click the source, then the destination', zone: 'Drag to draw a zone' }[t];
  $('#hint').hidden = !h; $('#hint').textContent = h || '';
  render();
}
function clickDevice(id) {
  const d = Net.dev(topo, id);
  if (tool === 'cable') {
    if (!cableFrom) { cableFrom = id; $('#hint').textContent = `${d.name} → pick the other end`; }
    else if (cableFrom !== id) {
      const r = Net.connect(topo, cableFrom, id, $('#cableType').value);
      if (r.error) toast(r.error, 'err'); else { log(`Cabled ${Net.dev(topo, cableFrom).name} ↔ ${d.name} (${r.link.type})`, 'ok'); }
      cableFrom = null; $('#hint').textContent = 'Click the first device, then the second'; commit(); return;
    }
    render();
  } else if (tool === 'ping') {
    if (!pingFrom) { pingFrom = id; $('#hint').textContent = `Ping from ${d.name} → pick destination`; render(); }
    else if (pingFrom !== id) { const from = pingFrom; pingFrom = null; $('#hint').textContent = 'Click the source, then the destination'; render(); doPing(from, d.name); }
  }
}

/* ---------- simulation ---------- */
function animate(steps, color) {
  return new Promise(done => {
    if (!steps.length || !ui.anim) return done();
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('class', 'packet'); dot.setAttribute('r', 7); dot.style.color = color; $('#packets').append(dot);
    const per = Math.max(140, Math.min(420, 2000 / steps.length)), start = performance.now();
    (function frame(now) {
      const f = Math.max(0, now - start) / per, i = Math.floor(f);
      const s = steps[i], l = s && topo.links.find(x => x.id === s.link);
      if (!l) { dot.remove(); return done(); }
      const g = linkPath(Net.dev(topo, l.a.d), Net.dev(topo, l.b.d), bendOf(l));
      const t = f - i, [x, y] = along(g, s.from === l.a.d ? t : 1 - t);
      dot.setAttribute('cx', x); dot.setAttribute('cy', y);
      requestAnimationFrame(frame);
    })(start);
  });
}
async function doPing(from, target) {
  const src = Net.dev(topo, from), r = Net.ping(topo, from, target);
  await animate(r.steps, '#22d3ee');
  await animate(r.back, '#34d399');
  const msg = r.ok ? `${src.name} → ${target}: reply from ${r.ip} (${r.hops.length || 0} hop${r.hops.length === 1 ? '' : 's'})` : `${src.name} → ${target}: ${r.reason}`;
  log(msg, r.ok ? 'ok' : 'err'); toast(r.ok ? 'Ping successful' : r.reason, r.ok ? 'ok' : 'err');
  return r;
}
function pingAll() {
  const hosts = topo.devices.filter(d => T[d.type].host);
  if (hosts.length < 2) return toast('Add at least two hosts first', 'err');
  const fails = []; let ok = 0, total = 0, shown = 0;
  for (const a of hosts) for (const b of hosts) {
    if (a === b) continue;
    total++; const r = Net.ping(topo, a.id, b.name);
    if (r.ok) { ok++; if (shown < 6) { shown++; setTimeout(() => animate(r.steps, T[a.type].color), shown * 160); } }
    else fails.push(`${a.name} → ${b.name}: ${r.reason}`);
  }
  fails.slice(0, 10).forEach(f => log(f, 'err'));
  log(`Ping all: ${ok}/${total} succeeded`, fails.length ? 'warn' : 'ok'); toast(`${ok}/${total} pings succeeded`, fails.length ? 'err' : 'ok');
}

/* ---------- terminal ---------- */
function print(s) { $('#cliOut').append(s + '\n'); $('#cli').scrollTop = 1e9; }
function showTab(t) {
  $$('.tabs [data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  $('#log').hidden = t !== 'log'; $('#cli').hidden = t !== 'cli'; $('#console').classList.remove('collapsed');
}
const sessions = new Map();
const session = id => { if (!sessions.has(id)) sessions.set(id, Cli.session()); return sessions.get(id); };
const promptText = () => { const d = cliDev && Net.dev(topo, cliDev); return d ? Cli.prompt(d, session(d.id)) : '>'; };
function openCli(id) {
  cliDev = id; showTab('cli'); const d = Net.dev(topo, id);
  print(`--- ${d.name} console (type ? for commands) ---`); render(); $('#cliIn').focus();
}
function run(line) {
  const a = line.trim().split(/\s+/);
  print(`${promptText()} ${line}`);
  if (a[0] === 'clear') return void ($('#cliOut').textContent = '');
  if (a[0] === 'use') {
    const x = topo.devices.find(v => v.name.toLowerCase() === (a[1] || '').toLowerCase());
    if (!x) return print('% No such device');
    cliDev = x.id; return render();
  }
  const d = cliDev && Net.dev(topo, cliDev);
  if (!d) return print('Pick a device first: use NAME');
  const r = Cli.exec(topo, d, session(d.id), line);
  if (r.out) print(r.out);
  if (r.ping) animate(r.ping.steps, '#22d3ee').then(() => animate(r.ping.back, '#34d399'));
  if (r.changed) commit(); else render();
}
const hist = []; let hi = 0;
$('#cliIn').addEventListener('keydown', e => {
  const el = e.target, d = cliDev && Net.dev(topo, cliDev);
  if (e.key === 'Enter') { const v = el.value; el.value = ''; if (v.trim()) hist.push(v); hi = hist.length; run(v); }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); hi = Math.max(0, Math.min(hist.length, hi + (e.key === 'ArrowUp' ? -1 : 1))); el.value = hist[hi] || ''; }
  else if (d && e.key === 'Tab' && el.value) { e.preventDefault(); el.value = Cli.complete(d, session(d.id), el.value); }
  else if (d && e.key === '?') { e.preventDefault(); print(`${promptText()} ${el.value}?\n${Cli.help(d, session(d.id), el.value)}`); }
  else if (d && e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); el.value = ''; run('end'); }
});

/* ---------- view ---------- */
function zoom(f, cx = innerWidth / 2, cy = innerHeight / 2) {
  const k = Math.max(.25, Math.min(2.5, view.k * f)), r = k / view.k;
  view = { k, x: cx - (cx - view.x) * r, y: cy - (cy - view.y) * r }; renderTransform();
}
function fitView() {
  if (!topo.devices.length) { view = { x: innerWidth / 2, y: innerHeight / 2, k: 1 }; return renderTransform(); }
  const pts = topo.devices.map(d => proj(d.x, d.y));
  topo.zones.forEach(z => [[z.x, z.y], [z.x + z.w, z.y + z.h], [z.x + z.w, z.y], [z.x, z.y + z.h]].forEach(p => pts.push(proj(...p))));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs) - 60, x1 = Math.max(...xs) + 60, y0 = Math.min(...ys) - 60, y1 = Math.max(...ys) + 80;
  const wide = innerWidth > 1000, con = $('#console');
  const L = wide && !document.body.classList.contains('nolib') ? 212 : 12;
  const R = wide && !con.classList.contains('collapsed') && !con.classList.contains('max') ? con.offsetWidth + 24 : 12;
  const Tp = wide ? 78 : 260, B = wide ? 90 : 170;
  const w = Math.max(200, innerWidth - L - R), h = Math.max(200, innerHeight - Tp - B);
  const k = Math.max(.25, Math.min(1.25, w / (x1 - x0), h / (y1 - y0)));
  view = { k, x: L + w / 2 - (x0 + x1) / 2 * k, y: Tp + h / 2 - (y0 + y1) / 2 * k };
  renderTransform();
}

/* ---------- pointer ---------- */
let space = false;
const pointers = new Map(); let pinch = 0, lastPress = {};
svg.addEventListener('pointerdown', e => {
  document.activeElement?.blur();
  pointers.set(e.pointerId, [e.clientX, e.clientY]); svg.setPointerCapture(e.pointerId);
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); pointer = null; return; }
  const hit = e.target.closest('[data-id]'), id = hit?.dataset.id, w = toWorld(e.clientX, e.clientY);
  const base = { x: e.clientX, y: e.clientY, w, moved: false };
  if (tool === 'pan' || space || e.button === 1) pointer = { ...base, mode: 'pan', v: { ...view } };
  else if (e.button !== 0) return;
  else if (tool === 'zone') pointer = { ...base, mode: 'zone' };
  else if (id && Net.dev(topo, id) && (tool === 'cable' || tool === 'ping')) clickDevice(id);
  else if (id) {
    const dv = Net.dev(topo, id), twice = lastPress.id === id && e.timeStamp - lastPress.t < 400;
    lastPress = { id, t: e.timeStamp };
    if (twice && dv && !['ap', 'cloud'].includes(dv.type)) { e.preventDefault(); sel = new Set([id]); setTimeout(() => openCli(id)); return; }
    if (e.shiftKey) sel.has(id) ? sel.delete(id) : sel.add(id); else if (!sel.has(id)) sel = new Set([id]);
    const items = [...topo.devices, ...topo.zones].filter(o => sel.has(o.id));
    pointer = { ...base, mode: 'drag', items: items.map(o => ({ o, x: o.x, y: o.y })) };
    render();
  } else if (e.shiftKey) pointer = { ...base, mode: 'marquee' };
  else pointer = { ...base, mode: 'pan', v: { ...view }, clear: true };
});
svg.addEventListener('pointermove', e => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) zoom(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    pinch = d; return;
  }
  const p = pointer; if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  if (Math.hypot(dx, dy) > 3) p.moved = true;
  if (!p.moved) return;
  if (p.mode === 'pan') { view.x = p.v.x + dx; view.y = p.v.y + dy; renderTransform(); }
  if (p.mode === 'drag') {
    const w = toWorld(e.clientX, e.clientY);
    p.items.forEach(it => { it.o.x = snap(it.x + w[0] - p.w[0]); it.o.y = snap(it.y + w[1] - p.w[1]); });
    drawCanvas(); drawMinimap();
  }
  if (p.mode === 'marquee' || p.mode === 'zone') {
    const m = $('#marquee'); m.removeAttribute('hidden');
    m.setAttribute('x', Math.min(p.x, e.clientX)); m.setAttribute('y', Math.min(p.y, e.clientY));
    m.setAttribute('width', Math.abs(dx)); m.setAttribute('height', Math.abs(dy));
  }
});
function up(e) {
  pointers.delete(e.pointerId); pinch = 0;
  const p = pointer; pointer = null; $('#marquee').setAttribute('hidden', '');
  if (!p) return;
  if (p.mode === 'pan' && p.clear && !p.moved) { sel.clear(); render(); }
  if (p.mode === 'drag' && p.moved) commit();
  if (p.mode === 'marquee') {
    const [x0, x1] = [p.x, e.clientX].sort((a, b) => a - b), [y0, y1] = [p.y, e.clientY].sort((a, b) => a - b);
    sel = new Set(topo.devices.filter(d => { const [x, y] = toScreen(d.x, d.y); return x >= x0 && x <= x1 && y >= y0 && y <= y1; }).map(d => d.id));
    render();
  }
  if (p.mode === 'zone' && p.moved) {
    const w = toWorld(e.clientX, e.clientY), colors = ['#7c5cff', '#22d3ee', '#34d399', '#f59e0b', '#ec4899'];
    const z = { id: Net.uid(), x: snap(Math.min(w[0], p.w[0])), y: snap(Math.min(w[1], p.w[1])), w: snap(Math.abs(w[0] - p.w[0])), h: snap(Math.abs(w[1] - p.w[1])),
      label: 'Zone ' + (topo.zones.length + 1), color: colors[topo.zones.length % 5] };
    topo.zones.push(z); setTool('select'); sel = new Set([z.id]); commit();
  }
}
svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
svg.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0014), e.clientX, e.clientY); }, { passive: false });
$('#minimap').addEventListener('pointerdown', e => {
  const c = e.currentTarget, r = c.getBoundingClientRect(), m = c._map;
  const u = ((e.clientX - r.left) * c.width / r.width - 10) / m.k + m.x0, v = ((e.clientY - r.top) * c.height / r.height - 10) / m.k + m.y0;
  view.x = innerWidth / 2 - u * view.k; view.y = innerHeight / 2 - v * view.k; renderTransform();
});

/* ---------- library (drag or tap) ---------- */
for (const g of ['Network', 'Devices', 'WAN']) {
  $('#devices').insertAdjacentHTML('beforeend', `<h4>${g}</h4><div class="grid2">${Object.entries(T).filter(([, t]) => t.group === g)
    .map(([k, t]) => `<button class="chip" data-type="${k}" style="--c:${t.color}">${devIcon(k)}${t.label}</button>`).join('')}</div>`);
}
function centerSpot() {
  const [x, y] = toWorld(innerWidth / 2, innerHeight / 2); let n = 0;
  while (topo.devices.some(d => Math.hypot(d.x - snap(x + (n % 4) * 100), d.y - snap(y + Math.floor(n / 4) * 100)) < 60)) n++;
  return [x + (n % 4) * 100, y + Math.floor(n / 4) * 100];
}
$$('.chip').forEach(chip => {
  let ghost = null, start = null;
  chip.addEventListener('pointerdown', e => { start = [e.clientX, e.clientY]; chip.setPointerCapture(e.pointerId); });
  chip.addEventListener('pointermove', e => {
    if (!start || (!ghost && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 6)) return;
    if (!ghost) { ghost = document.createElement('div'); ghost.id = 'ghost'; ghost.style.cssText = chip.style.cssText; ghost.innerHTML = devIcon(chip.dataset.type); document.body.append(ghost); }
    ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
  });
  chip.addEventListener('pointerup', e => {
    if (ghost && document.elementFromPoint(e.clientX, e.clientY)?.closest('#canvas')) addDevice(chip.dataset.type, ...toWorld(e.clientX, e.clientY));
    ghost?.remove(); ghost = start = null;
  });
  chip.addEventListener('pointercancel', () => { ghost?.remove(); ghost = start = null; });
  chip.addEventListener('click', e => { // tap or keyboard
    if (e.detail === 0 || (chip._down && Math.hypot(e.clientX - chip._down[0], e.clientY - chip._down[1]) < 6)) addDevice(chip.dataset.type, ...centerSpot());
  });
  chip.addEventListener('pointerdown', e => { chip._down = [e.clientX, e.clientY]; });
});

/* ---------- templates ---------- */
function build(name, nodes, links, zones = []) {
  const t = blank(); t.name = name; const ids = {};
  for (const [key, type, x, y] of nodes) { const d = Net.createDevice(t, type, x, y); ids[key] = d.id; if (type === 'phone') d.dhcpClient = true; }
  links.forEach(([a, b]) => Net.connect(t, ids[a], ids[b], 'auto'));
  t.zones = zones.map(([label, color, x, y, w, h]) => ({ id: Net.uid(), label, color, x, y, w, h }));
  Net.autoAddress(t);
  for (const d of t.devices.filter(d => d.type === 'phone')) {
    const s = Net.segment(t, d.id, 0).find(v => T[v.dev.type].l3); if (s) s.dev.dhcpServer = true;
  }
  Net.runDhcp(t);
  return t;
}
const TEMPLATES = {
  home: ['Home network', 'Wi-Fi, a PC, a printer and the internet', () => build('Home network',
    [['net', 'internet', 0, -260], ['r', 'router', 0, -100], ['sw', 'switch', -140, 60], ['ap', 'ap', 180, 60], ['pc', 'pc', -260, 220], ['prn', 'printer', -80, 220], ['lt', 'laptop', 120, 220], ['ph', 'phone', 280, 220]],
    [['net', 'r'], ['r', 'sw'], ['r', 'ap'], ['sw', 'pc'], ['sw', 'prn'], ['ap', 'lt'], ['ap', 'ph']], [['Home', '#7c5cff', -340, 0, 700, 300]])],
  office: ['Branch office', 'Two LANs, a firewall and a server farm', () => build('Branch office',
    [['net', 'internet', 0, -340], ['fw', 'firewall', 0, -200], ['r', 'router', 0, -60], ['s1', 'switch', -240, 80], ['s2', 'switch', 240, 80], ['a', 'pc', -360, 240], ['b', 'pc', -240, 240], ['c', 'laptop', -120, 240], ['w', 'server', 160, 240], ['db', 'server', 320, 240]],
    [['net', 'fw'], ['fw', 'r'], ['r', 's1'], ['r', 's2'], ['s1', 'a'], ['s1', 'b'], ['s1', 'c'], ['s2', 'w'], ['s2', 'db']],
    [['Staff LAN', '#22d3ee', -420, 30, 360, 280], ['Server farm', '#34d399', 100, 30, 300, 280]])],
  wan: ['Multi-site WAN', 'Three sites joined by routers and a cloud', () => build('Multi-site WAN',
    [['c', 'cloud', 0, 0], ['r1', 'router', -240, -80], ['r2', 'router', 240, -80], ['r3', 'router', 0, 180], ['s1', 'switch', -380, 60], ['s2', 'switch', 380, 60], ['a', 'pc', -460, 200], ['b', 'laptop', -300, 200], ['d', 'pc', 300, 200], ['e', 'server', 460, 200], ['f', 'pc', 0, 340]],
    [['r1', 'c'], ['r2', 'c'], ['r3', 'c'], ['r1', 's1'], ['r2', 's2'], ['s1', 'a'], ['s1', 'b'], ['s2', 'd'], ['s2', 'e'], ['r3', 'f']])],
  vlan: ['VLAN lab', 'Two VLANs, a trunk and router-on-a-stick', () => Cli.vlanLab()],
  blank: ['Blank canvas', 'Start from nothing', blank]
};

/* ---------- modal, export, commands ---------- */
const modal = $('#modal'), box = $('#modal .box');
function openModal(html) { box.innerHTML = html; modal.hidden = false; box.querySelector('input,button')?.focus(); }
const closeModal = () => { modal.hidden = true; };
modal.addEventListener('pointerdown', e => { if (e.target === modal) closeModal(); });
function templates() {
  openModal(`<h2>Start from a template</h2><div class="cards">${Object.entries(TEMPLATES).map(([k, [n, s]]) => `<button data-template="${k}"><b>${n}</b><small>${s}</small></button>`).join('')}</div><p style="margin-top:10px;color:var(--muted)">Replaces the current canvas. Undo brings it back.</p>`);
}
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
const fileName = ext => (topo.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'network') + '.' + ext;
function snapshotSvg() {
  const bb = world.getBBox.call($('#nodes')), z = $('#zones').getBBox();
  const xs = [bb.x, bb.x + bb.width], ys = [bb.y, bb.y + bb.height];
  if (z.width) { xs.push(z.x, z.x + z.width); ys.push(z.y, z.y + z.height); }
  const x = Math.min(...xs) - 40, y = Math.min(...ys) - 40, w = Math.max(...xs) + 40 - x, h = Math.max(...ys) + 40 - y;
  const live = [...world.querySelectorAll('#zones *,#links *,#nodes *')];
  const copy = world.cloneNode(true); copy.removeAttribute('transform');
  copy.querySelector('#grid').remove(); copy.querySelector('#packets').remove();
  const props = ['paint-order', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor'];
  [...copy.querySelectorAll('#zones *,#links *,#nodes *')].forEach((el, i) => {
    const cs = getComputedStyle(live[i]); el.setAttribute('style', props.map(p => `${p}:${cs.getPropertyValue(p)}`).join(';'));
  });
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg');
  return { w, h, text: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}"/>${new XMLSerializer().serializeToString(copy)}</svg>` };
}
function exportImage(png) {
  if (!topo.devices.length) return toast('Nothing to export yet', 'err');
  const s = snapshotSvg();
  if (!png) return download(fileName('svg'), new Blob([s.text], { type: 'image/svg+xml' }));
  const img = new Image();
  img.onload = () => { const c = document.createElement('canvas'); c.width = s.w * 2; c.height = s.h * 2; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); c.toBlob(b => download(fileName('png'), b)); };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.text);
}
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_');
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
async function share() {
  const url = location.href.split('#')[0] + '#n=' + b64(JSON.stringify(topo));
  try { await navigator.clipboard.writeText(url); toast('Share link copied', 'ok'); }
  catch { openModal('<h2>Share link</h2><input id="search" readonly>'); $('#search').value = url; $('#search').select(); }
}
$('#file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { load(JSON.parse(await f.text())); toast('Imported', 'ok'); } catch { toast('That file is not a valid NetForge network', 'err'); }
});
const ACTS = {
  undo: () => restore(undoStack, redoStack), redo: () => restore(redoStack, undoStack), delete: remove,
  duplicate: () => paste(selectedDevices()),
  autoip: () => { if (!topo.links.length) return toast('Cable some devices first', 'err'); const n = Net.autoAddress(topo); commit(); log(`Auto IP configured ${n} network segment(s)`, 'ok'); toast('Addresses assigned', 'ok'); },
  pingall: pingAll,
  health: () => {
    const f = Net.diagnose(topo);
    openModal(`<h2>${f.length ? f.length + ' finding(s)' : 'All clear ✓'}</h2><div class="list">${f.map(x => `<button data-focus="${x.id}"><span>${x.level === 'error' ? '🔴' : '🟡'} ${esc(x.msg)}</span></button>`).join('') || '<p>No problems found.</p>'}</div>`);
  },
  templates, share,
  export: () => openModal('<h2>Export / Import</h2><div class="cards"><button data-act="png"><b>PNG image</b><small>2× resolution</small></button><button data-act="svg"><b>SVG image</b><small>Vector</small></button><button data-act="json"><b>Save file</b><small>.json project</small></button><button data-act="import"><b>Open file</b><small>Load .json</small></button></div>'),
  png: () => { closeModal(); exportImage(true); }, svg: () => { closeModal(); exportImage(false); },
  json: () => { closeModal(); download(fileName('json'), new Blob([JSON.stringify(topo, null, 2)], { type: 'application/json' })); },
  import: () => { closeModal(); $('#file').click(); },
  theme: () => { const r = document.documentElement; r.dataset.theme = r.dataset.theme === 'dark' ? 'light' : 'dark'; render(); },
  palette: commandPalette,
  zoomin: () => zoom(1.2), zoomout: () => zoom(1 / 1.2), fit: fitView,
  iso: () => { iso = !iso; $('[data-act=iso]').classList.toggle('active', iso); drawGrid(); render(); fitView(); },
  collapse: () => $('#console').classList.toggle('collapsed'),
  terminal: () => { const d = Net.dev(topo, [...sel][0]); if (d) openCli(d.id); },
  pingfrom: () => { const id = [...sel][0]; setTool('ping'); clickDevice(id); }
};
function commandPalette() {
  const items = [
    ...Object.entries(T).map(([k, t]) => ['Add ' + t.label, 'device', () => addDevice(k, ...centerSpot())]),
    ...Object.values(TEMPLATES).map(([n, , f]) => ['Template: ' + n, 'template', () => load(f())]),
    ['Auto IP', 'action', ACTS.autoip], ['Ping all hosts', 'action', pingAll], ['Network health check', 'action', ACTS.health],
    ['Toggle 3D view', 'I', ACTS.iso], ['Toggle theme', 'action', ACTS.theme], ['Fit to screen', 'F', fitView], ['Export / Import', 'action', ACTS.export], ['Copy share link', 'action', share],
    ...topo.devices.map(d => ['Go to ' + d.name, 'find', () => focusOn(d.id)])
  ];
  openModal('<input id="search" placeholder="Type a command or device name…" autocomplete="off"><div class="list"></div>');
  let shown = [], at = 0;
  const input = $('#search'), list = $('.list', box);
  const draw = () => {
    shown = items.filter(i => i[0].toLowerCase().includes(input.value.toLowerCase())); at = Math.max(0, Math.min(at, shown.length - 1));
    list.innerHTML = shown.map((i, n) => `<button class="${n === at ? 'sel' : ''}" data-n="${n}"><span>${esc(i[0])}</span><small>${i[1]}</small></button>`).join('');
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  const go = n => { closeModal(); shown[n]?.[2](); };
  input.oninput = () => { at = 0; draw(); };
  input.onkeydown = e => { if (e.key === 'ArrowDown') at++; else if (e.key === 'ArrowUp') at--; else if (e.key === 'Enter') return go(at); else return; e.preventDefault(); draw(); };
  list.onclick = e => { const b = e.target.closest('[data-n]'); if (b) { e.stopPropagation(); go(+b.dataset.n); } };
  draw();
}
function focusOn(id) {
  const d = Net.dev(topo, id); if (!d) return;
  const [u, v] = proj(d.x, d.y); view.x = innerWidth / 2 - u * view.k; view.y = innerHeight / 2 - v * view.k; sel = new Set([id]); render();
}

document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const { act, tool: t, tab, template, focus } = b.dataset;
  if (act === 'delroute') { Net.dev(topo, [...sel][0]).routes.splice(+b.dataset.i, 1); commit(); }
  else if (act) ACTS[act]?.();
  if (t) setTool(t);
  if (tab) { showTab(tab); if (tab === 'cli') { if (!$('#cliOut').textContent) print('Double-click a device, or type: use NAME. Then ? for commands.'); $('#cliIn').focus(); } }
  if (template) { closeModal(); load(TEMPLATES[template][2]()); log(`Loaded template: ${TEMPLATES[template][0]}`, 'ok'); }
  if (focus) { closeModal(); focusOn(focus); }
});
$('#projectName').addEventListener('change', e => { topo.name = e.target.value.trim() || 'Untitled network'; commit(); });
document.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (k === 'escape') { closeModal(); document.activeElement?.blur(); sel.clear(); setTool('select'); return; }
  if (mod && k === 'k') { e.preventDefault(); return commandPalette(); }
  if (e.target.matches('input,select') || !modal.hidden) return;
  if (!mod && k === 'b') return ACTS.sidebar();
  if (!mod && k === 't') { e.preventDefault(); return ACTS.maxterm(); }
  if (mod) {
    if (k === 'z') { e.preventDefault(); e.shiftKey ? ACTS.redo() : ACTS.undo(); }
    if (k === 'y') { e.preventDefault(); ACTS.redo(); }
    if (k === 'c') clipboard = selectedDevices();
    if (k === 'v') paste(clipboard);
    if (k === 'd') { e.preventDefault(); ACTS.duplicate(); }
    if (k === 'a') { e.preventDefault(); sel = new Set(topo.devices.map(d => d.id)); render(); }
    return;
  }
  if (k === ' ' && !e.target.matches('button')) { e.preventDefault(); space = true; }
  if (k === 'delete' || k === 'backspace') remove();
  const t = { v: 'select', h: 'pan', c: 'cable', p: 'ping', z: 'zone' }[k]; if (t) setTool(t);
  if (k === 'f') fitView();
  if (k === 'i') ACTS.iso();
});
document.addEventListener('keyup', e => { if (e.key === ' ') space = false; });
addEventListener('resize', renderTransform);

/* ---------- layout preferences ---------- */
const PREF = 'netforge.ui';
let ui = { lib: true, font: 14, w: 0, h: 0, map: true, grid: true, labels: true, anim: true };
try { Object.assign(ui, JSON.parse(localStorage.getItem(PREF))); } catch {}
function applyUi() {
  const b = document.body, root = document.documentElement.style;
  b.classList.toggle('nolib', !ui.lib); b.classList.toggle('nomap', !ui.map);
  b.classList.toggle('nogrid', !ui.grid); b.classList.toggle('nolabels', !ui.labels);
  root.setProperty('--term-font', ui.font + 'px');
  if (ui.w) root.setProperty('--cw', ui.w + 'px');
  if (ui.h) root.setProperty('--ch', ui.h + 'px');
  try { localStorage.setItem(PREF, JSON.stringify(ui)); } catch {}
}
const flip = k => { ui[k] = !ui[k]; applyUi(); };
const font = n => { ui.font = Math.max(11, Math.min(22, ui.font + n)); applyUi(); };
Object.assign(ACTS, {
  sidebar: () => flip('lib'), minimap: () => flip('map'), gridlines: () => flip('grid'), labels: () => flip('labels'), animation: () => flip('anim'),
  fontup: () => font(1), fontdown: () => font(-1),
  maxterm: () => { const c = $('#console'); c.classList.remove('collapsed'); c.classList.toggle('max'); if (!$('#cli').hidden) $('#cliIn').focus(); }
});
const syncCollapse = () => document.body.classList.toggle('termmin', $('#console').classList.contains('collapsed'));
new MutationObserver(syncCollapse).observe($('#console'), { attributeFilter: ['class'] });
ACTS.collapse = () => { $('#console').classList.remove('max'); $('#console').classList.toggle('collapsed'); };
$('#resizer').addEventListener('pointerdown', e => {
  const el = e.currentTarget, c = $('#console').getBoundingClientRect();
  el.setPointerCapture(e.pointerId);
  el.onpointermove = m => {
    ui.w = Math.round(Math.max(380, Math.min(innerWidth - 230, c.right - m.clientX)));
    ui.h = Math.round(Math.max(200, Math.min(innerHeight - 160, c.bottom - m.clientY)));
    applyUi();
  };
  el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
});

/* ---------- boot ---------- */
$$('[data-icon]').forEach(b => b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon)));
$$('[data-tip]').forEach(b => { b.title = b.dataset.tip; b.setAttribute('aria-label', b.dataset.tip); });
if (innerWidth <= 1000) $('#console').classList.add('collapsed');
drawGrid();
applyUi(); syncCollapse();
let boot = null;
try { if (location.hash.startsWith('#n=')) boot = clean(JSON.parse(unb64(location.hash.slice(3)))); } catch { toast('Share link is damaged', 'err'); }
if (boot) history.replaceState(null, '', location.pathname);
if (!boot) try { boot = clean(JSON.parse(store.get())); } catch {}
topo = boot || TEMPLATES.office[2]();
last = JSON.stringify(topo);
render(); fitView();
log('Welcome to NetForge. Press Ctrl+K for commands.');
window.NF = {
  ACTS, ui: () => ui, setTool, types: T, icon,
  state: () => ({ tool, iso, selected: sel.size, undo: undoStack.length, redo: redoStack.length, clip: clipboard.length }),
  add: type => addDevice(type, ...centerSpot()),
  template: key => { load(TEMPLATES[key][2]()); log(`Loaded template: ${TEMPLATES[key][0]}`, 'ok'); },
  templates: () => Object.entries(TEMPLATES).map(([k, v]) => [k, v[0]]),
  copy: () => { clipboard = selectedDevices(); }, paste: () => paste(clipboard),
  selectAll: () => { sel = new Set(topo.devices.map(d => d.id)); render(); },
  cable: v => { $('#cableType').value = v; setTool('cable'); },
  tab: t => { showTab(t); if (t === 'cli') $('#cliIn').focus(); },
  clearLog: () => { $('#log').textContent = ''; $('#cliOut').textContent = ''; },
  rename: () => { $('#projectName').offsetParent ? $('#projectName').select() : toast('Widen the window to rename', 'err'); },
  modal: openModal
};
})();
