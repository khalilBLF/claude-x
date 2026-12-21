# Fault triage, debug probes and field crash reporting

> Read when: HardFault/BusFault/UsageFault on Cortex-M, Guru Meditation with no obvious cause, "random resets in the field", decoding a crash someone pasted, choosing or wiring a debug probe (SWD/JTAG, ST-Link, J-Link, probe-rs, OpenOCD), core dumps, memory corruption hunts, reset-reason logging, crash loops, timing bugs that vanish under the debugger. Verified 2026-12-19.

## First rule: get the evidence before touching code
1. The exact ELF of the build that crashed (same commit, same flags). A backtrace decoded against another build points at the wrong lines with full confidence.
2. The reset reason and the boot count since the last clean boot (see "Field crash reporting").
3. The full fault record: registers, fault status registers, stack dump, task list. Not a screenshot of the last 3 lines.
4. What changed: firmware version, power source, wiring, temperature, uptime at crash. Crashes clustered at one uptime are leaks or counters; clustered at one time of day are the environment.

## Cortex-M fault decoding (ARMv7-M/ARMv8-M Mainline: M3/M4/M7/M33/M55)
Read these registers in the fault handler (or with the debugger halted in it):
| Register | Address | Read it for |
|---|---|---|
| CFSR = MMFSR (byte) + BFSR (byte) + UFSR (halfword) | `0xE000ED28` | which fault, the precise cause bits |
| HFSR | `0xE000ED2C` | `FORCED` (bit 30): a configurable fault escalated to HardFault (enable MemManage/Bus/Usage faults in `SHCSR` to get the real handler); `VECTTBL` (bit 1): bad vector table fetch |
| MMFAR | `0xE000ED34` | faulting data address, valid only if `MMARVALID` (MMFSR bit 7) |
| BFAR | `0xE000ED38` | faulting bus address, valid only if `BFARVALID` (BFSR bit 7) |

Cause bits that decide the next move:
| Bit | Meaning | Usual root cause |
|---|---|---|
| `DACCVIOL` + `MMARVALID` | MPU blocked a data access at MMFAR | null/stale pointer (address near 0), stack guard region hit |
| `IACCVIOL` | instruction fetch from a forbidden region | jump through a corrupted function pointer, executing from RAM/XN region |
| `PRECISERR` + `BFARVALID` | bus error at BFAR caused by the stacked PC instruction | peripheral clock off, address outside any memory, unmapped peripheral |
| `IMPRECISERR` | bus error from an earlier buffered write; stacked PC is NOT the culprit | write to a disabled peripheral or bad address a few instructions earlier. While debugging on M3/M4 set `ACTLR.DISDEFWBUF` (disable write buffering) to make it precise, then remove it |
| `STKERR`/`MSTKERR` | stacking failed on exception entry | stack overflow: the frame could not be pushed |
| `UNDEFINSTR` | undefined instruction | corrupted code pointer, wrong core flags (e.g. FPU code on a core without FPU) |
| `INVSTATE` | executing with the Thumb bit clear | branch to an even address: function pointer built from data, missing `|1` |
| `INVPC` | bad `EXC_RETURN` | stack corrupted inside an ISR, wrong RTOS port |
| `NOCP` | coprocessor (FPU) access while disabled | FPU used before `CPACR` enables it, or in a task/ISR the RTOS does not save FPU context for |
| `UNALIGNED` / `DIVBYZERO` | only trap if enabled in `CCR` | enable both in debug builds to catch packed-struct casts and integer division by zero |
| `STKOF` (UFSR bit 4, ARMv8-M) | stack limit register (`PSPLIM`/`MSPLIM`) hit | stack overflow, caught precisely: set the limits per task on M33/M55 |

Exception frame on the active stack: `R0, R1, R2, R3, R12, LR, PC, xPSR` (plus FPU registers in the extended frame). The stacked `PC` is the faulting instruction for precise faults; the stacked `LR` is its caller. Which stack: `EXC_RETURN` (the `LR` value in the handler) bit 2 set = process stack (PSP, RTOS tasks), clear = main stack (MSP). Common values: `0xFFFFFFFD` thread/PSP, `0xFFFFFFF9` thread/MSP, `0xFFFFFFF1` handler/MSP; `0xFFFFFFED`/`E9`/`E1` are the same with an FPU frame.
Then: `arm-none-eabi-addr2line -e app.elf -f -C -i <PC> <LR>`.
Cortex-M0/M0+ (ARMv6-M) have no CFSR, MMFAR or BFAR: every fault is a HardFault. Decode from the stacked PC and the instruction there, and add a stack canary per task because there is no precise overflow bit.

## ESP32 crash records
- Guru Meditation names the exception (`LoadProhibited`, `StoreProhibited`, `InstrFetchProhibited`, `IllegalInstruction`, `IntegerDivideByZero`, `Unhandled debug exception` for a stack canary watchpoint). `EXCVADDR` = faulting address; near 0 = null pointer. With comprehensive heap poisoning, `0xcececece` = uninitialised (fresh malloc or stack from heap: use `calloc`), `0xfefefefe` = use after free; `CORRUPT HEAP ... Expected 0xbaad5678` = overrun of the tail canary.
- Backtrace lines `0x400d1234:0x3ffb5f70` are PC:SP pairs; the monitor (`idf.py monitor`, `pio device monitor -f esp32_exception_decoder`) decodes them only against the matching ELF. A `|<-CORRUPTED` tail means the stack itself is damaged: suspect overflow or a buffer write before the crash point.
- Core dumps (ESP-IDF 6.1): ELF format with SHA256. Destination flash (partition `data, coredump`; default tables include one) or UART (Base64). `idf.py coredump-info` prints registers, call stack and every task; `idf.py coredump-debug` opens GDB on it; `-c <file>` analyses a saved dump. With flash encryption, set the partition `encrypted` and read the dump through the device. Size per the docs: `20 + max_tasks x (12 + TCB size + max task stack)` bytes; `CONFIG_ESP_COREDUMP_CAPTURE_DRAM` adds `.bss`/`.data`/heap (bigger, but shows globals).
- Production pattern: dump to flash, on next boot read and upload it (or a summary: PC, LR, backtrace, version) through the normal telemetry channel, then erase. Without this, field crashes are invisible.

## Debug probes and sessions
| Need | Tool | Notes |
|---|---|---|
| Any Cortex-M/RISC-V, Rust or C | probe-rs (`probe-rs run`, `probe-rs gdb`, `probe-rs attach`) | RTT and defmt built in; supports ST-Link, J-Link, DAPLink, FTDI, ESP32 USB-JTAG |
| Vendor flows, exotic targets | OpenOCD + `arm-none-eabi-gdb` / `gdb-multiarch`; pyOCD | `monitor reset halt`, `load`, `bt`, `info registers`, `x/16xw $sp` |
| ESP32-C3/C6/S3 | built-in USB-Serial-JTAG: `idf.py openocd` + `idf.py gdb`, or probe-rs | classic ESP32 needs an external JTAG adapter (ESP-Prog) |
| Fast printf without UART | SEGGER RTT (memory ring buffer read by the probe) or SWO/ITM | RTT costs microseconds; a 115200 UART costs ~87 us per byte |
SWD wiring: SWDIO, SWCLK, GND, VTref (target voltage reference), and NRST when the firmware disables the debug pins or sleeps deeply ("connect under reset"). Keep the cable under ~20 cm; drop the SWD clock (1-4 MHz) on long or noisy wires.

Memory-corruption hunt: set a hardware data watchpoint on the variable that gets clobbered (`watch *(uint32_t*)0x2000_1234` in GDB): the core halts on the instruction that writes it. The DWT comparator count is implementation-defined (commonly 4 on M3/M4/M7, at most 2 on M0+; read `DWT_CTRL.NUMCOMP`). ESP32 has 2 hardware watchpoints and 2 hardware breakpoints; `CONFIG_FREERTOS_WATCHPOINT_END_OF_STACK` (off by default) takes the second watchpoint for its end-of-stack guard.

## Bugs the debugger hides
- Halting changes timing: watchdogs fire, peripherals overrun, radio links drop. Freeze watchdogs while halted (STM32 `DBGMCU` freeze bits, `DBG_*_STOP` on others) only in debug sessions.
- With a probe attached, sleep modes keep debug clocks alive (STM32 `DBGMCU` `DBG_SLEEP/STOP/STANDBY`), so current and wake behaviour differ. Measure power and test sleep with the probe disconnected and debug-in-sleep bits cleared.
- Optimisation-dependent bugs: reproduce on the release build with symbols (`-O2 -g`, Rust `debug = 2`), not on `-O0`.
- Timing proof: toggle a spare GPIO at the start/end of the ISR or task and measure on a logic analyzer (sigrok/PulseView); serial logs shift the timing they try to measure.

## Field crash reporting (design it before the first deployment)
1. Reset reason every boot: ESP-IDF `esp_reset_reason()` (`ESP_RST_PANIC`, `ESP_RST_INT_WDT`, `ESP_RST_TASK_WDT`, `ESP_RST_BROWNOUT`, ...); STM32 `RCC->CSR` flags (clear them after reading); nRF `RESETREAS`. Report it with the firmware version.
2. Breadcrumbs in retained RAM (no-init section, `RTC_NOINIT_ATTR` on ESP32): last state-machine state, last command, uptime, free-heap low-water mark, guarded by a magic word + CRC. Written cheaply during run, read and cleared at boot.
3. Crash-loop guard: count boots without a "healthy for N minutes" mark; after 3-5, enter safe mode (radio + OTA only, peripherals off) and, with OTA rollback enabled, let the bootloader return to the previous image.
4. Heartbeat metrics every hour: uptime, reset count, min free heap, largest free block, Wi-Fi reconnects, max loop time. Trends find leaks weeks before the crash.
5. Brownout and watchdog resets are hardware or design signals, not "random": correlate with supply, temperature and radio activity before changing code.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| HardFault, `FORCED` set | enable configurable faults in `SHCSR` | read CFSR cause bits | stacked PC/LR through addr2line |
| `IMPRECISERR` | `DISDEFWBUF` to make it precise | peripheral clocks enabled before access | DMA writing to a freed buffer |
| Crash moves when you add a print | stack overflow (high-water marks) | uninitialised variable | race with an ISR |
| Reset with no log | brownout (supply under radio TX) | interrupt watchdog (ISR too long, IRAM rule) | crash loop before logging starts |
| Fine on bench, fails in field | power and cable length | temperature, humidity, condensation | network conditions: long timeouts, reconnect storms |
| Works only with the probe attached | debug clocks keep peripherals awake | NRST/BOOT pin levels set by the probe | timing changed by the halt |

## Sources
- SEGGER knowledge base, Cortex-M fault (register addresses, bits, stack frame; facts only): https://kb.segger.com/Cortex-M_Fault
- ESP-IDF v6.1 core dump guide: https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-guides/core_dump.html
- probe-rs crate page (tools and probes): https://docs.rs/crate/probe-rs/latest
- ESP-IDF heap poisoning patterns: https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-reference/system/heap_debug.html
- ESP32 breakpoints/watchpoints: https://docs.espressif.com/projects/esp-idf/en/latest/esp32/api-guides/jtag-debugging/tips-and-quirks.html
