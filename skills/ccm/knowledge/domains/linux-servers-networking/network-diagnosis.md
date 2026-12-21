# Network diagnosis

> Read when: "cannot connect", timeouts, works from one place but not another, DNS answers wrong, VPN up but no traffic, IPv6 oddities, slow transfers, NAT/port-forward/CGNAT questions, VLAN setup. Method first, then tools. Verified: 2026-12-18.

## 1. Method: walk the layers, one hypothesis at a time
Write down the exact failing command, from where, to where. Then check in order and stop at the first failure:

| Step | Question | Command (Linux) | Good looks like |
|---|---|---|---|
| 1 Link | Is the interface up with carrier? | `ip -br link`; `ethtool eth0` (speed/duplex) | `UP`, expected speed |
| 2 Address | Right IP/prefix on the right interface? | `ip -br addr` | IPv4 + IPv6 global address where expected |
| 3 Route | Which way does the packet leave? | `ip route get 1.1.1.1`, `ip -6 route get 2606:4700::1111` | Expected gateway and source IP |
| 4 Neighbour | Can we reach the gateway at L2? | `ip neigh`; `ping -c3 <gw>` | `REACHABLE`, replies |
| 5 Name | Does the name resolve to what we think? | `dig +short A host`, `dig +short AAAA host`, `resolvectl query host` | Same answers as the authoritative server |
| 6 Path | Where do packets stop? | `mtr -rwzbc 50 host` (add `-u` UDP / `-T -P 443` TCP) | Loss only at the last hop counts |
| 7 Port | Is anything listening and allowed? | server: `ss -tulpn`, `nft list ruleset`; client: `nc -vz host 443`, `curl -v` | `LISTEN` on the right address, SYN-ACK |
| 8 App | TLS/HTTP level | `curl -v --resolve host:443:<ip> https://host/`, `openssl s_client -connect host:443 -servername host` | Valid chain, expected status |

- "Works from my PC, not from the server" is almost always step 3 or 5 (different resolver, different route, IPv6 preferred on one side).
- Test both families explicitly (`curl -4`, `curl -6`); clients prefer IPv6 when an AAAA exists, so a broken IPv6 path looks like a random outage.
- Intermediate mtr hops showing loss while later hops do not is ICMP rate limiting, not a problem.

## 2. Packet capture
```bash
sudo tcpdump -ni any 'host 203.0.113.5 and tcp port 443'         # who talks to whom
sudo tcpdump -ni eth0 'tcp[tcpflags] & (tcp-syn|tcp-rst) != 0'   # SYNs and resets only
sudo tcpdump -ni wg0 -c 20                                       # is anything inside the tunnel?
sudo tcpdump -ni eth0 udp port 51820                             # are WireGuard packets arriving?
sudo tcpdump -ni any -w /tmp/cap.pcap 'port 53'                  # save for Wireshark
```
Reading it: SYN with no SYN-ACK = dropped on the way or by the server's firewall; SYN then RST = port closed (nothing listening); handshake ok but stall on large packets = MTU/PMTU problem.

## 3. Firewall tracing (nftables)
```bash
sudo nft list ruleset                       # the real state (ufw, Docker, libvirt all live here)
sudo nft add table inet trace
sudo nft add chain inet trace pre '{ type filter hook prerouting priority -350; }'
sudo nft add rule inet trace pre ip saddr 203.0.113.5 meta nftrace set 1
sudo nft monitor trace                      # shows each rule the packet hits
sudo nft delete table inet trace            # clean up
```
- Counters: add `counter` to a rule, then `nft list ruleset` shows packets/bytes per rule.
- Connection tracking: `conntrack -L | grep 203.0.113.5`; a full table (`nf_conntrack: table full` in `dmesg`) drops new connections: raise `net.netfilter.nf_conntrack_max` or find the flood.

## 4. DNS
- Ask the authority, then the resolver: `dig +trace host`, `dig @<ns-from-NS-record> host`, `dig @1.1.1.1 host`, `dig @127.0.0.53 host` (systemd-resolved stub).
- TTL in the answer counts down in caches; after a change, the old answer can live until the old TTL expires. NXDOMAIN is cached for the SOA negative TTL (last SOA field), so querying a name before creating it delays it.
- CNAME at the zone apex is not allowed; use the provider's ALIAS/flattening or A/AAAA records.
- Mail and verification records: `dig TXT host`, `dig MX domain`; SPF/DKIM/DMARC live in TXT.
- Split horizon: local DNS (router, Pi-hole, AdGuard Home) answering internal IPs for public names avoids hairpin NAT problems.
- `resolvectl status` shows per-interface DNS servers; VPN clients (Tailscale MagicDNS, WireGuard `DNS=`) change them.

## 5. NAT, port forwarding and CGNAT
- Inbound to a home server needs: public IPv4 on the router WAN, a forward rule, the server's firewall allow, the service listening on that LAN IP. Check each from outside (a VPS or phone on mobile data), never from inside the LAN.
- Router WAN IP in 100.64.0.0/10 or different from what `curl -4 ifconfig.me` shows = CGNAT: no port forwarding is possible. Options: IPv6 (if the ISP gives it and clients have it), a VPS with WireGuard/Tailscale forwarding, an outbound tunnel, or asking the ISP for a public IP.
- Hairpin NAT: from inside the LAN, the public name may not loop back through the router; fix with split DNS rather than router tricks.
- Double NAT (ISP box + your router): put the ISP box in bridge mode or DMZ your router.

## 6. MTU and PMTU
- Symptoms: SSH logs in but hangs on `ls` of a big directory, HTTPS handshakes stall, small pings work and large ones do not.
- Find the path MTU: `ping -M do -s 1472 host` (1472 + 28 = 1500); lower until it passes. `tracepath host` reports it.
- Overheads: PPPoE 8 bytes (1492), WireGuard 60 (IPv4 outer) or 80 (IPv6 outer), VXLAN 50, IPsec variable.
- Fixes: set the tunnel MTU (WireGuard 1412 on PPPoE, lower on 4G if needed) and/or clamp TCP MSS on the router: `tcp flags syn tcp option maxseg size set rt mtu` in the forward chain.
- Never drop all ICMP: IPv4 PMTU discovery needs "fragmentation needed" and IPv6 needs "packet too big".

## 7. WireGuard
```ini
# /etc/wireguard/wg0.conf on the server (keys: umask 077; wg genkey | tee priv | wg pubkey > pub)
[Interface]
Address = 10.8.0.1/24, fd00:8::1/64
ListenPort = 51820
PrivateKey = <server private key>
MTU = 1412
[Peer]
PublicKey = <client public key>
AllowedIPs = 10.8.0.2/32, fd00:8::2/128
```
```ini
# client
[Interface]
Address = 10.8.0.2/24, fd00:8::2/64
PrivateKey = <client private key>
DNS = 10.8.0.1
[Peer]
PublicKey = <server public key>
Endpoint = vpn.example.com:51820
AllowedIPs = 10.8.0.0/24, 192.168.20.0/24     # split tunnel; 0.0.0.0/0, ::/0 = full tunnel
PersistentKeepalive = 25                       # client behind NAT/CGNAT
```
- `wg show`: "latest handshake" within 2 minutes = crypto path fine; no handshake = UDP blocked, wrong endpoint, or wrong keys.
- Handshake but no traffic: `AllowedIPs` wrong on one side (it is both routing table and source filter), IP forwarding off on the gateway, or missing NAT/route back to the client subnet.
- Gateway to a LAN: `net.ipv4.ip_forward=1`, forward chain allows `wg0` <-> LAN, and either the LAN router has a route to 10.8.0.0/24 or masquerade: `oifname "eth0" ip saddr 10.8.0.0/24 masquerade` in a `nat` postrouting chain.

## 8. Tailscale
- `tailscale status` shows `direct` or `relay "<region>"` per peer; `tailscale ping <peer>` shows the path; `tailscale netcheck` reports UDP reachability and NAT type.
- Direct connections need outbound UDP from source port 41641 and UDP 3478 (STUN); control and DERP use TCP 443. Behind strict firewalls everything works through DERP, only slower.
- Subnet router: `tailscale up --advertise-routes=192.168.20.0/24` plus approval in the admin console; exit node: `--advertise-exit-node`.
- ACLs in the tailnet policy restrict who reaches which port; default allow-all is not what you want with family devices on the same tailnet.

## 9. VLANs and bridges on Linux
```bash
sudo ip link add link eno1 name eno1.20 type vlan id 20   # test by hand, then persist
sudo ip addr add 192.168.20.5/24 dev eno1.20 && sudo ip link set eno1.20 up
```
- Persist with systemd-networkd (`.netdev` Kind=vlan + `.network`) or Netplan `vlans:`; apply Netplan with `netplan try`.
- The switch port must be a trunk carrying the tag; access ports strip it. A wrong native VLAN is the classic "half the devices vanish" failure.
- Bridges for VMs: Proxmox `vmbr0` with `bridge-vlan-aware yes`; tag per guest NIC.

## 10. Throughput and latency
- `iperf3 -s` on one end, `iperf3 -c host -P 4 -t 20` and `-R` on the other; compare to the link rate. Single-stream low but parallel high = latency x window limit: BBR and larger buffers help.
- Wi-Fi in the path ruins every measurement: test wired first.
- `ss -ti dst host` shows RTT, cwnd and retransmits for live connections.
- Bufferbloat on a home line (latency jumps under upload): enable SQM/CAKE on the router with shaping slightly under the real line rate.

## 11. Docker and container networking quick facts
- `localhost` in a container is the container; use the service name on the Compose network.
- Published ports bypass host firewall rules (see `../devops-cloud/self-hosting.md`); bind to `127.0.0.1:` for proxy-only services.
- Container DNS issues: `docker exec <c> cat /etc/resolv.conf`; Docker's embedded DNS is 127.0.0.11 on user networks.

## Sources
- WireGuard quick start (keys, PersistentKeepalive 25): https://www.wireguard.com/quickstart/
- Tailscale firewall ports (UDP 41641, 3478, TCP 443): https://tailscale.com/docs/reference/faq/firewall-ports
- OpenSSH release notes: https://www.openssh.org/releasenotes.html
