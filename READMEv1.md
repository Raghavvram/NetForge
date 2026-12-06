# NetForge

**A visual network playground for CCNA practice, right in your browser.**

Drag devices onto a canvas, cable them, configure them, then watch packets move.

![VLAN lab with an IOS-style terminal](docs/vlan-lab.png)

> **Disclaimer:** NetForge is a simulation built with JavaScript logic. It is **not** real network equipment, does not run Cisco IOS, and is not an emulator. Behaviour and command output are simplified and may differ from real devices. Verify what you learn against official Cisco documentation or real lab gear. NetForge is an independent project, not affiliated with or endorsed by Cisco. Cisco, CCNA, IOS and Packet Tracer are trademarks of Cisco.

## Why this project

CCNA topics are easier to understand when you can **see** them:

- Which devices share a VLAN, and which link is the trunk
- The path a ping takes, and the reply coming back
- Why a ping fails: wrong VLAN, missing gateway, no route, port shut down

The idea is a simple loop: **build, configure, ping, break, fix.** It is meant to build intuition alongside your course, books and lab practice. It does not cover the whole CCNA syllabus yet.

![Isometric 3D view](docs/isometric.png)

## Features

### Canvas and interface
- Router, switch, firewall, access point, server, PC, laptop, phone, printer, cloud and internet
- Copper, fiber, serial and wireless links, with port names and status lights; trunks highlighted
- 2D and isometric 3D views, dark and light themes
- Menu bar, command palette (Ctrl+K), keyboard shortcuts
- Collapsible sidebar; resizable, maximizable terminal with adjustable text size
- Zones, minimap, undo/redo, copy/paste, box select

### Simulation
- IPv4 addressing and subnet masks
- VLANs, access ports, 802.1Q trunks, allowed VLAN lists, native VLAN
- Inter-VLAN routing with router-on-a-stick
- Static routes, plus an optional shortest-path auto-routing helper
- Basic DHCP, and a firewall option to block ping
- Animated ping, ping all, traceroute
- Health check: uncabled or powered-off devices, missing or duplicate IPs, gateway outside the subnet, trunk and native VLAN mismatches
- One-click Auto IP (this replaces the existing addresses)

### IOS-style CLI
Modes (user, privileged, global, interface, subinterface, VLAN), abbreviations, `?` help, Tab completion, Ctrl+Z.

| Task | Commands |
|---|---|
| Move around | `enable`, `configure terminal`, `exit`, `end`, `do ...` |
| Device and ports | `hostname`, `interface`, `interface range`, `description`, `shutdown`, `no shutdown` |
| VLANs | `vlan 10`, `name SALES`, `switchport mode access`, `switchport access vlan 10` |
| Trunks | `switchport mode trunk`, `switchport trunk allowed vlan 10,20` (`add`, `remove`), `switchport trunk native vlan 99` |
| Routing | `ip address`, `encapsulation dot1q 10`, `ip route`, `no auto-routing` (simulator only) |
| Verify | `show running-config`, `show vlan brief`, `show interfaces trunk`, `show interfaces status`, `show ip interface brief`, `show ip route`, `ping`, `traceroute` |
| Save | `write memory`, `copy running-config startup-config`, `reload` |

PCs and servers use `ipconfig`, `ip ADDRESS MASK GATEWAY`, `ip dhcp`, `ping`, `tracert`.

### Save and share
Autosave in your browser, share links, PNG / SVG / JSON export, JSON import. Templates: home network, branch office, multi-site WAN, VLAN lab.

## Try your first lab
1. **File → Template: VLAN lab**, then **Ping all**. Everything should succeed.
2. Double-click **SW2** and break the trunk:
   ```
   enable
   configure terminal
   interface f0/0
   switchport trunk allowed vlan remove 10
   end
   show interfaces trunk
   ```
3. **Ping all** again and work out why some pings fail.
4. Fix it: `configure terminal`, `interface f0/0`, `switchport trunk allowed vlan add 10`.

## What NetForge offers compared with Cisco Packet Tracer
These are differences in convenience and presentation, not in depth.

- Runs from a web page: nothing to install and no account
- Isometric 3D view and a modern interface with light and dark themes
- Share a topology as a link
- Command palette
- One-click Auto IP and a one-click health check
- Export diagrams as PNG or SVG
- Open source code you can read and change

## What it does not have compared with Cisco Packet Tracer
Packet Tracer is far more capable. This list covers the main gaps and is not exhaustive.

- Spanning tree, EtherChannel, DTP, VTP, voice VLANs, port security
- Switch management IP (SVI), Layer 3 switching
- OSPF or any real routing protocol (auto-routing is only a shortest-path calculation)
- ACLs, NAT/PAT, DNS, NTP, SNMP, syslog, IOS DHCP pools
- IPv6
- Real wireless configuration or wireless LAN controllers
- Step-by-step packet inspection (headers, ARP, MAC tables)
- Hardware modules, physical view, IoT devices
- Application services such as web and email
- Graded activities, activity authoring, multi-user labs
- Opening Packet Tracer files

Other simplifications: switch ports start at `Fa0/0`, router interfaces are up by default, and you cannot ping from a switch.

## What this project is not trying to be
**NetForge is not trying to be another Cisco Packet Tracer**, or to replace it. Use Packet Tracer or real equipment for serious lab work. NetForge aims to be a quick, visual, friendly place to understand an idea and practise it.

## Future scope
A wishlist for a better CCNA practice playground. **None of these are built yet.** The exam changes to 200-301 v2.0 on 3 February 2027, so check [Cisco's official v2.0 exam topics](https://learningnetwork.cisco.com/s/ccna-v2-exam-topics) when planning.

### Learning experience
- [ ] Troubleshooting challenges with scoring
- [ ] Guided labs with automatic grading
- [ ] Step-by-step packet inspector with Ethernet and IP headers and ARP
- [ ] Subnetting and VLSM trainer
- [ ] Quizzes and flashcards by exam domain (original questions, no exam dumps)
- [ ] Progress map, weak-area tracking, daily puzzle
- [ ] Timed mock practice
- [ ] Lab builder for teachers, with shareable challenges

### Switching and wireless
- [ ] MAC address table
- [ ] Spanning tree (Rapid PVST+), PortFast, BPDU guard
- [ ] EtherChannel with LACP
- [ ] CDP and LLDP
- [ ] Voice VLAN, PoE
- [ ] SVIs and Layer 3 switching
- [ ] Wireless basics

### Routing
- [ ] Full routing table with longest-prefix match, administrative distance and metrics
- [ ] Default and floating static routes
- [ ] OSPFv2 and OSPFv3
- [ ] First hop redundancy (HSRP concepts, VRRP)
- [ ] IPv6 addressing and routing

### Services and security
- [ ] DHCP pools and relay, DNS, NTP, syslog, SNMP
- [ ] NAT and PAT
- [ ] Standard and extended ACLs
- [ ] SSH, local users, passwords, TACACS+ and RADIUS concepts
- [ ] Port security, DHCP snooping, dynamic ARP inspection, storm control, RA guard

### Automation and AI
- [ ] Ansible and infrastructure-as-code lessons
- [ ] Controller-based networking lessons
- [ ] AI prompting and agentic AI lessons for network operations

### Platform
- [ ] Better phone and tablet layout
- [ ] Offline install (PWA)
- [ ] Accessibility improvements
- [ ] More CLI commands and `show` output filters

## Run locally
Open `index.html`, or run `python3 -m http.server`.

## Publish on GitHub Pages
**Settings → Pages → Deploy from a branch → `main`, `/ (root)`.** Or set the source to **GitHub Actions** to use the included workflow, which runs the tests first.

## Tests
```
node test.js && node test-cli.js
```

## Built with
Plain HTML, CSS and JavaScript, with no build step. Fonts load from Google Fonts.

The isometric style is inspired by [FossFLOW](https://github.com/stan-smith/FossFLOW). No FossFLOW code or assets are used.
