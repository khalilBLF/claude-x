# Radios: Zigbee, Z-Wave, Matter, Thread, Wi-Fi

> Read when: choosing a protocol for new devices, planning a mesh, fixing dropouts, adding Thread border routers or Matter controllers, or segmenting the network with VLANs. Verified: 2026-12-19 (Matter 1.5/1.6, HA 2026.12).

## 1. Choosing
| Need | Best fit | Why | Watch out |
|---|---|---|---|
| Cheap battery sensors, buttons, many bulbs | Zigbee (Z2M or ZHA) | Mature, huge device range, mains devices route | 2.4 GHz shared with Wi-Fi; vendor quirks |
| Reliable switches/locks in a big or thick-walled house | Z-Wave (Z-Wave JS UI) | Sub-GHz range, certified interop, Long Range variant | Region-specific frequency: buy for your region, check it is legal where you are |
| Multi-ecosystem (Apple/Google/Amazon/HA) | Matter (over Thread or Wi-Fi) | One device, several controllers (multi-admin) | Controllers lag the spec; features vary by controller |
| Battery devices without a proprietary hub | Thread (with Matter) | IPv6 mesh, low power, border routers from many vendors | Needs border routers and LAN IPv6/mDNS |
| Cameras, plugs with power metering, high bandwidth | Wi-Fi (ESPHome or local API) | Bandwidth, no extra radio | 2.4 GHz congestion, DHCP leases, cloud lock-in on stock firmware |
| DIY sensors | ESPHome on Wi-Fi; ESPHome Thread/BLE proxies where available | Full control, local | Your firmware, your maintenance |

Rule of thumb: keep the count of radio stacks small. Every extra stack is another coordinator to back up, update and debug.

## 2. Zigbee mesh planning
- Coordinator: a supported adapter (EmberZNet- or Z-Stack-based dongles are the common choices); flash recommended firmware for the adapter; keep a coordinator backup.
- Placement: USB 2.0 extension cable (0.5-1 m) to move the stick away from USB 3 ports, SSDs and metal cases; central location.
- Channel: Zigbee 11-26 sit inside 2.4 GHz; Wi-Fi channels 1/6/11 each overlap several. 15, 20, 25 are the usual low-overlap picks; choose after a Wi-Fi scan of your home. Changing channel later forces many devices to rejoin.
- Routers: mains-powered devices route, battery devices do not. Some bulbs are poor routers that drop children; smart plugs from established vendors make better routers.
- Pair in place (or re-pair after moving) so the device picks a nearby parent; end devices can stick to a far parent for hours.
- Groups and bindings for many lights at once avoid popcorn effect and traffic storms.

## 3. Z-Wave
- Z-Wave JS UI holds the controller and network keys (S0, S2 Unauthenticated/Authenticated/Access Control); back them up with the controller NVM backup.
- Include locks and garage doors with S2 Access Control; never S0 for new devices (more traffic, weaker).
- Long Range (where your region and controller support it) is a star topology, not a mesh.
- Controller firmware updates: take an NVM backup and read Z-Wave JS UI's notices and the firmware release notes first; a bad controller update can stall the whole network.
- Dead nodes slow the whole network: remove or replace failed nodes rather than leaving them.

## 4. Thread and Matter
**Thread basics.** IPv6 mesh on 802.15.4 (2.4 GHz). Border routers (BR) connect it to the LAN. Several vendors' BRs can share one Thread network if credentials are shared (HA's Thread integration can sync with Android/iOS credentials; Apple and Google keep their own unless shared). Two or more BRs on the same network avoid a single point of failure.

**Matter basics.** Application layer over IP (Thread, Wi-Fi, Ethernet). Commissioning by QR code or manual code, over BLE (or NFC since 1.6 on supporting devices). Each controller is a fabric; a device can belong to several fabrics (multi-admin). HA talks Matter through its Matter server (app on HA OS, separate container otherwise).

**Spec timeline.** 1.5 (Nov 2025): cameras, closures (HA 2026.12 maps Matter 1.5 closure devices to covers), soil sensors, energy features. 1.6 (June 2026): NFC-based commissioning, cross-ecosystem sharing, thermostat suggestions. Product support trails the spec by months; check the controller's support list, not the box.

**Network requirements that break Matter/Thread.**
- IPv6 must work on the LAN segment shared by HA, the BRs and Wi-Fi Matter devices (link-local plus the routes BRs advertise). Do not disable IPv6 on the HA host.
- mDNS (UDP 5353) must reach between controller and devices; across VLANs you need an mDNS reflector and routing, and still expect trouble. Simplest stable layout: HA, BRs and Matter devices on one VLAN.
- Wi-Fi multicast/broadcast filtering ("multicast enhancement", "client isolation") on access points breaks discovery.
- Docker: the Matter server container needs host networking for IPv6 and mDNS.

**Commissioning order.** Update the controller first. Commission into the primary controller, then share to others via the "share/turn on pairing mode" flow (temporary setup code), never by factory reset and re-pair (loses the first fabric).

## 5. Wi-Fi devices at scale
- DHCP reservations for every device; long leases; a stable DNS (local resolver).
- 2.4 GHz-only SSID for IoT if your APs band-steer badly; WPA2/WPA3 transition mode only if old devices need it.
- 50+ Wi-Fi devices on one consumer AP is where trouble starts; add APs (wired backhaul) rather than repeaters.
- Prefer local APIs or ESPHome/Tasmota-class firmware over cloud integrations; cloud-only devices fail when the vendor changes its API or shuts down (HA 2026.12 removed integrations whose clouds closed).

## 6. Diagnosing dropouts
| Symptom | First checks |
|---|---|
| Many Zigbee devices unavailable at once | Coordinator USB (power, extension), Z2M/ZHA logs, channel interference, recent Wi-Fi channel change |
| One device flaps | Its LQI/RSSI and parent; battery level; move a router closer; re-pair in place |
| Z-Wave commands slow | Dead nodes, S0 devices, routes; heal/rebuild routes for affected nodes only |
| Matter device "not responding" | BR online? IPv6 route on HA host (`ip -6 route`)? mDNS across VLAN? Controller still has the fabric? |
| Thread devices fine on phone, not in HA | Different Thread networks (credentials not shared); HA not on the BR's LAN segment |
| Wi-Fi device offline after router change | New subnet or DHCP; device has fixed IP or a cached broker/HA address |

## 7. Physical and electrical safety for installs
- Wall-box modules (relays/dimmers behind switches) carry mains: installation by a qualified electrician, power off at the breaker, verify dead with a tester, respect the module's rated load and neutral requirements, and the local wiring code.
- Dimmers only with dimmable loads of the right type (leading/trailing edge); LED drivers on the wrong dimmer flicker, buzz or overheat.
- Heaters and water heaters on smart plugs: compute the current (I = P / 230 V: 2000 W = 8.7 A, 3000 W = 13 A) and compare it with the plug's continuous rating on its datasheet, not the socket's 16 A marking; hours at full load heat the contacts. Large or permanent loads: a contactor rated for the load, driven by a low-current relay.
- Battery packs and UPS for hubs: keep the coordinator and router powered through outages (power cuts are common in Algeria), and set devices' power-on behaviour explicitly.

## Sources
- Matter 1.5 (CSA): https://csa-iot.org/newsroom/matter-1-5-introduces-cameras-closures-and-enhanced-energy-management-capabilities/
- Matter 1.6 (CSA): https://csa-iot.org/newsroom/matter-1-6-enables-more-intuitive-setup-multi-ecosystem-experiences-and-context-driven-control/
- HA 2026.12 release notes: https://www.home-assistant.io/blog/2026/12/02/release-202612/
