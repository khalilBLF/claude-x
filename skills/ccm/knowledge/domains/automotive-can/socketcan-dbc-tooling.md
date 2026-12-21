# SocketCAN, python-can and DBC tooling

> Read when: setting up CAN interfaces on Linux, writing SocketCAN code in C or Python, logging and replaying traffic, modelling or fixing DBC files, or reverse-engineering signals from captures. Verified: 2026-12-21 (python-can 4.7.0, cantools 46.0.0).

## 1. Interfaces
```bash
ip -details -statistics link show can0        # state, bitrate, sample point, error counters, bus-off count
sudo ip link set can0 down
sudo ip link set can0 type can bitrate 500000 sample-point 0.875 restart-ms 100
sudo ip link set can0 up
sudo ip link set can0 type can bitrate 500000 dbitrate 2000000 fd on   # CAN FD; both sides must agree
sudo modprobe vcan && sudo ip link add dev vcan0 type vcan && sudo ip link set vcan0 up
sudo ip link set can0 txqueuelen 1000          # bursts without ENOBUFS
```
- Bit timing must be set before `up` on real hardware; auto-calculation needs `CONFIG_CAN_CALC_BITTIMING`, otherwise pass `tq`/`prop-seg`/`phase-seg1`/`phase-seg2`/`sjw`.
- `restart-ms` is off by default: without it a bus-off interface stays down until `ip link set can0 type can restart`.
- `listen-only on`: the controller neither ACKs nor sends; on a bus where you are the only other node, frames go unacknowledged and the sender retransmits, so use it to observe a live vehicle, not on a two-node bench.
- SLCAN serial adapters: `slcand -o -s6 -t hw -S 3000000 /dev/ttyACM0 can0` (s6 = 500k) then `ip link set can0 up`.
- systemd-networkd can own CAN links (`[CAN] BitRate=500K`, `RestartSec=100ms` in a `.network` file) so settings persist across reboots.

## 2. can-utils recipes
| Task | Command |
|---|---|
| Live view with absolute timestamps | `candump -tA can0` |
| Log to file (replayable) | `candump -l can0` (writes `candump-<date>.log`) |
| Only some ids | `candump can0,7E8:7F8` (id:mask) |
| Error frames too | `candump -e can0,0~0,#FFFFFFFF` |
| Send one frame | `cansend vcan0 7DF#02010C` ; 29-bit: `cansend vcan0 18DB33F1#02010C` ; FD: `cansend can0 123##1.11223344` |
| Changing bytes live | `cansniffer -c can0` |
| Bus load | `canbusload can0@500000` |
| Replay | `canplayer -I file.log` (optionally `vcan0=can0` to remap) |
| Generate test traffic | `cangen vcan0 -g 10 -I 7E0 -L 8` |
| ISO-TP tools | `isotpsend`, `isotprecv`, `isotpdump`, `isotpsniffer` |

## 3. SocketCAN in C (essentials)
```c
int s = socket(PF_CAN, SOCK_RAW, CAN_RAW);
struct ifreq ifr; strncpy(ifr.ifr_name, "can0", IFNAMSIZ - 1); ioctl(s, SIOCGIFINDEX, &ifr);
struct sockaddr_can addr = { .can_family = AF_CAN, .can_ifindex = ifr.ifr_ifindex };
bind(s, (struct sockaddr *)&addr, sizeof addr);
struct can_filter f[1] = { { .can_id = 0x7E8, .can_mask = 0x7F8 } };
setsockopt(s, SOL_CAN_RAW, CAN_RAW_FILTER, f, sizeof f);
can_err_mask_t em = CAN_ERR_MASK; setsockopt(s, SOL_CAN_RAW, CAN_RAW_ERR_FILTER, &em, sizeof em);
int fd_on = 1; setsockopt(s, SOL_CAN_RAW, CAN_RAW_FD_FRAMES, &fd_on, sizeof fd_on);
struct canfd_frame fr; ssize_t n = read(s, &fr, sizeof fr);   // n == CAN_MTU (classic) or CANFD_MTU (FD)
```
- Filters match when `received_id & mask == can_id & mask`; multiple filters are ORed (`CAN_RAW_JOIN_FILTERS` makes them AND); `CAN_INV_FILTER` inverts.
- Error frames are off by default; enable them to see bus-off, error-passive and controller problems in your app.
- Own frames: loopback to other sockets is on by default; `CAN_RAW_RECV_OWN_MSGS` (off by default) delivers your own frames back to you.
- The classic frame's length field is `len`; `can_dlc` is the deprecated, misleading name (it always held the byte count, not the DLC). `len8_dlc` carries a raw DLC 9-15 when `len` is 8 (Classical CAN devices only; probe `socketcan-can-dlc-field`).
- Set `CAN_EFF_FLAG` in `can_id` for 29-bit ids, `CAN_RTR_FLAG` for remote frames (rare in modern networks).
- Use the broadcast manager (`CAN_BCM`) for cyclic sends and change detection in the kernel instead of userspace timers.

## 4. python-can 4.x
- `can.Bus(interface='socketcan', channel='can0')`; `interface=` replaced `bustype=` (deprecated alias since 4.2.0, removed in 5.0.0). Use it as a context manager or call `bus.shutdown()`.
- `Message(arbitration_id, data, is_extended_id=True, is_fd=False, bitrate_switch=False)`: the default id type is extended; pass `is_extended_id=False` for 11-bit ids.
- `bus.recv(timeout)` returns `None` on timeout; without a timeout it blocks forever.
- `bus.send(msg, timeout)` raises `can.CanOperationError` when the queue is full or the bus is off: catch it and back off.
- `bus.send_periodic(msg, period)` uses the kernel broadcast manager on SocketCAN for stable cycles; keep the returned task and `stop()` it.
- `can.Notifier(bus, [can.Printer(), can.Logger('run.blf')])` handles reception in a thread; write listeners that do little work. 4.7: `Notifier.listeners` is a set (use `add_listener()`/`remove_listener()`), and a listener's exception goes only to its own `on_error()` while the others keep receiving.
- 4.7 `listen_only=True` (and `--listen-only` on `can.logger`/`can.viewer`) opens PCAN, Kvaser, Vector, slcan, CANtact, NI-XNET, Systec, seeed and virtual buses without ACKs or error frames; SocketCAN raises `CanInterfaceNotImplementedError`, so set `listen-only on` with `ip link`. `can.BusLoadListener` measures load over a sliding window; `can.player --loop` replays a log repeatedly.
- `can.LogReader(path)` / `can.Logger(path)` pick formats by extension: `.asc`, `.blf`, `.csv`, `.log` (candump), `.mf4` (with extra), `.trc`.
- `can.interface='virtual'` gives an in-process bus for unit tests without root or vcan.
- Python 3.11+ required by 4.7.0; LGPL-3.0 licensed (fine to import from proprietary code; modifications to python-can itself must be shared).

## 5. DBC modelling with cantools
- Byte order: `@1` = little-endian (Intel), `@0` = big-endian (Motorola). Motorola start bits count differently (MSB-based); most "signal is garbage" bugs are a wrong byte order or start bit.
- Signedness `+`/`-`, scale and offset: physical = raw * scale + offset. Min/max in the DBC are documentation, not enforcement, unless you check them.
- Multiplexing: a multiplexer signal selects which signal group is present; cantools 45.4 selects multiplexed signals by raw multiplexer value; pass `allow_unknown_mux=True` (45.3+) to decode frames with undefined mux values.
- Value tables (`VAL_`) become choices; `decode_choices=False` returns numbers for maths.
- CAN FD: messages up to 64 bytes and the bus FD flag; cantools 45.2+ loads/dumps `Bus.fd_baudrate` in DBC.
- Loaders now raise only `ParseError` for files they cannot load (45.3): catch that, not generic exceptions.
- Generated C (`python -m cantools generate_c_source vehicle.dbc`): 45.4 saturates out-of-range values in encode functions; `--use-float` declares double signals as double.
- Keep the DBC in git with a changelog; record its provenance (OEM, community, reverse-engineered) and confidence per signal.

```python
db = cantools.database.load_file('vehicle.dbc', strict=True)   # strict catches overlapping signals
msg = db.get_message_by_name('EngineData')
frame = msg.encode({'EngineSpeed': 2500, 'CoolantTemp': 90})    # validates ranges by default
```

## 6. Reverse-engineering a signal (on captures, not on a moving car)
1. Record idle (`candump -l`) for 30 s with nothing changing.
2. Record again while changing exactly one thing (press brake, turn wheel slowly, change gear while parked).
3. Diff id sets and byte changes (`cansniffer`, or a script grouping frames by id and counting distinct values per byte).
4. Hypothesise: bit flags (brake, doors), counters (rolling 4-bit values), checksums (last byte changes every frame), scaled values (wheel angle).
5. Confirm with a second action and known physical values (speed from GPS, RPM from the OBD PID).
6. Write the DBC entry, add a test with the recorded frames, mark confidence.
Counters and checksums (often CRC8 variants per OEM) protect frames: never inject frames that copy them without understanding; the ECU will reject or flag them.

## 7. Embedded side quick facts
- ESP32 has a CAN 2.0 controller (TWAI) needing an external transceiver (SN65HVD230 3.3 V class); classic CAN only on most variants.
- STM32 bxCAN/FDCAN and MCP2515 (SPI) are common; MCP2515 at high bus load drops frames without careful interrupt handling.
- Transceivers: 3.3 V vs 5 V logic, standby pins, and split termination for EMC on custom boards (`../electronics-pcb/MODULE.md`).

## Sources
- Linux SocketCAN: https://docs.kernel.org/networking/can.html
- python-can: https://pypi.org/project/python-can/ ; 4.7.0 changelog and listen-only mode: https://github.com/hardbyte/python-can/blob/v4.7.0/doc/changelog.rst , https://github.com/hardbyte/python-can/blob/v4.7.0/doc/bus.rst
- cantools changelog: https://data.safetycli.com/changelogs/cantools ; releases: https://www.piwheels.org/project/cantools
