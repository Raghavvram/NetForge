/* Menu bar: every feature of the app, grouped. */
(() => {
const N = window.NF, A = N.ACTS, bar = document.getElementById('menubar');
const act = (label, name, key = '', extra = {}) => ({ label, key, run: () => A[name](), ...extra });
const tool = (label, name, key) => ({ label, key, run: () => N.setTool(name), checked: () => N.state().tool === name });
const check = (label, name, key, on) => act(label, name, key, { checked: on });
const none = () => !N.state().selected;
const help = (title, rows) => () => N.modal(`<h2>${title}</h2><div class="list">${rows.map(([a, b]) => `<div class="field"><span>${a}</span><b>${b}</b></div>`).join('')}</div>`);

const MENUS = {
  File: () => [
    { label: 'New blank network', run: () => N.template('blank') },
    act('Templates…', 'templates'), ...N.templates().filter(([k]) => k !== 'blank').map(([k, n]) => ({ label: 'Template: ' + n, run: () => N.template(k) })), '-',
    act('Open file…', 'import'), act('Save as JSON', 'json'), { label: 'Rename project', run: N.rename }, '-',
    act('Export PNG image', 'png'), act('Export SVG image', 'svg'), act('Copy share link', 'share')
  ],
  Edit: () => [
    act('Undo', 'undo', 'Ctrl+Z', { off: () => !N.state().undo }), act('Redo', 'redo', 'Ctrl+Y', { off: () => !N.state().redo }), '-',
    { label: 'Copy', key: 'Ctrl+C', run: N.copy, off: none }, { label: 'Paste', key: 'Ctrl+V', run: N.paste, off: () => !N.state().clip },
    act('Duplicate', 'duplicate', 'Ctrl+D', { off: none }), act('Delete', 'delete', 'Del', { off: none }),
    { label: 'Select all devices', key: 'Ctrl+A', run: N.selectAll }
  ],
  View: () => [
    check('Device sidebar', 'sidebar', 'B', () => N.ui().lib), check('Minimap', 'minimap', '', () => N.ui().map),
    check('Grid', 'gridlines', '', () => N.ui().grid), check('Device labels', 'labels', '', () => N.ui().labels),
    check('Packet animation', 'animation', '', () => N.ui().anim), check('Isometric 3D', 'iso', 'I', () => N.state().iso), '-',
    act('Zoom in', 'zoomin'), act('Zoom out', 'zoomout'), act('Fit to screen', 'fit', 'F'), act('Light / dark theme', 'theme')
  ],
  Insert: () => [
    ...Object.entries(N.types).map(([k, t]) => ({ label: t.label, run: () => N.add(k) })), '-', tool('Zone', 'zone', 'Z')
  ],
  Network: () => [
    act('Auto IP', 'autoip'), act('Ping all hosts', 'pingall'), tool('Ping between two devices', 'ping', 'P'), act('Health check', 'health'), '-',
    ...['auto', 'copper', 'fiber', 'serial', 'wireless'].map(v => ({ label: 'Cable: ' + v, run: () => N.cable(v) }))
  ],
  Tools: () => [
    tool('Select', 'select', 'V'), tool('Pan', 'pan', 'H'), tool('Cable', 'cable', 'C'), '-',
    { label: 'Open terminal', run: () => N.tab('cli') }, { label: 'Show events', run: () => N.tab('log') },
    act('Maximize terminal', 'maxterm', 'T'), act('Larger terminal text', 'fontup'), act('Smaller terminal text', 'fontdown'),
    { label: 'Clear terminal and events', run: N.clearLog }, '-', act('Command palette', 'palette', 'Ctrl+K')
  ],
  Help: () => [
    { label: 'Keyboard shortcuts', run: help('Keyboard shortcuts', [['Select / Pan / Cable', 'V / H / C'], ['Ping / Zone', 'P / Z'], ['Sidebar / Terminal', 'B / T'], ['3D / Fit', 'I / F'], ['Undo / Redo', 'Ctrl+Z / Ctrl+Y'], ['Copy / Paste / Duplicate', 'Ctrl+C / V / D'], ['Command palette', 'Ctrl+K'], ['Box select', 'Shift+drag']]) },
    { label: 'Terminal commands', run: help('Terminal commands', [['Help / complete', '? / Tab'], ['Modes', 'enable, conf t, exit, end'], ['VLAN', 'vlan 10, name SALES'], ['Access port', 'switchport mode access, switchport access vlan 10'], ['Trunk', 'switchport mode trunk, switchport trunk allowed vlan 10,20'], ['Router-on-a-stick', 'int g0/0.10, encapsulation dot1q 10, ip address'], ['Verify', 'show vlan brief, show interfaces trunk, show run'], ['PCs', 'ipconfig, ip IP MASK GATEWAY, ping, tracert']]) },
    { label: 'Quick start', run: help('Quick start', [['1', 'Drag devices onto the canvas'], ['2', 'Press C and click two devices'], ['3', 'Click Auto IP'], ['4', 'Click Ping all']]) }
  ]
};

let pop = null, open = '';
function close() { pop?.remove(); pop = null; open = ''; bar.querySelectorAll('button').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-expanded', 'false'); }); }
function show(name, btn) {
  close(); open = name; btn.classList.add('active'); btn.setAttribute('aria-expanded', 'true');
  pop = document.createElement('div'); pop.className = 'menu'; pop.setAttribute('role', 'menu');
  for (const item of MENUS[name]()) {
    if (item === '-') { pop.append(document.createElement('hr')); continue; }
    const el = document.createElement('div');
    el.setAttribute('role', 'menuitem'); el.tabIndex = 0;
    el.innerHTML = `<i>${item.checked?.() ? '✓' : ''}</i><span>${item.label}</span><kbd>${item.key}</kbd>`;
    if (item.off?.()) { el.className = 'off'; el.setAttribute('aria-disabled', 'true'); }
    el.onclick = () => { if (el.className === 'off') return; close(); item.run(); };
    el.onkeydown = e => {
      const all = [...pop.querySelectorAll('[role=menuitem]')], i = all.indexOf(el);
      if (e.key === 'Enter' || e.key === ' ') el.click();
      else if (e.key === 'ArrowDown') all[(i + 1) % all.length].focus();
      else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length].focus();
      else if (e.key === 'Escape') { close(); btn.focus(); }
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    pop.append(el);
  }
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  pop.style.top = r.bottom + 8 + 'px';
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
}
for (const name of Object.keys(MENUS)) {
  const b = document.createElement('button');
  b.textContent = name; b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
  b.onclick = e => { e.stopPropagation(); open === name ? close() : show(name, b); if (e.detail === 0) pop?.querySelector('[role=menuitem]').focus(); };
  b.onpointerenter = () => { if (open && open !== name) show(name, b); };
  bar.append(b);
}
document.addEventListener('pointerdown', e => { if (pop && !pop.contains(e.target) && !bar.contains(e.target)) close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
addEventListener('resize', close);
})();
