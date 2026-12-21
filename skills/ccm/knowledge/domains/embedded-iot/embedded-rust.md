# Embedded Rust: esp-hal, Embassy, RTIC, probe-rs, defmt

> Read when: `Cargo.toml` with `esp-hal`, `esp-radio`, `embassy-*`, `rtic`, `cortex-m-rt`, `defmt`, `panic-probe`; `#![no_std]`/`#![no_main]`; `memory.x`; `.cargo/config.toml` with a `runner`; `rust-toolchain.toml` with `channel = "esp"`; async firmware; porting C firmware to Rust. Verified 2026-12-19.

## Stack map (verified 2026-12)
| Piece | State | Expert note |
|---|---|---|
| `esp-hal` | 1.3.0 (2026-12-08), MSRV Rust 1.100 | Stable API: `esp_hal::init` + config, GPIO, UART, I2C master, SPI master, RNG, `time` (`Instant`, `Duration`, `Rate`), `#[main]`. ADC, RMT, TWAI, Wi-Fi/BLE (`esp-radio`, formerly `esp-wifi`) need the `unstable` feature; LEDC is flagged for an overhaul. "Unstable" = API may break, not low quality |
| esp-hal chips | ESP32 (rev >= 3.0 only), S2, S3, C2, C3, C5, C6, C61, H2, H4, P4 (rev >= 3.0), S31 | Old ESP32 rev 1 boards from cheap stock are unsupported: read the chip revision (`espflash board-info`) before choosing Rust |
| Targets | Xtensa (ESP32/S2/S3) need the Espressif fork installed by `espup`; RISC-V chips use stock `rustup target add riscv32imc-unknown-none-elf` (C2/C3) or `riscv32imac-unknown-none-elf` (C5/C6/H2) | Commit `rust-toolchain.toml`; CI must install the same toolchain |
| New project | `cargo install esp-generate --locked`, then `esp-generate` (TUI picks chip, async, Wi-Fi, defmt) | For STM32/nRF/RP: start from the Embassy example for the exact chip |
| `embedded-hal` 1.0 | stable traits (blocking) + `embedded-hal-async` | Write drivers against the traits, never against one HAL |
| Embassy / defmt | Embassy pre-1.0 (`embassy-executor` 0.10.0, `embassy-time` 0.5.2 tags, Dec 2026): every minor can break. `defmt` is stable 1.x (1.2.0) | Pin via `Cargo.lock`; never mix crates.io and git Embassy crates (duplicate `links` errors) |
| `probe-rs` | 0.32.0 (2026-07-22) | `probe-rs run` as the cargo runner (flash + reset + RTT/defmt + panics). `cargo-embed` is being phased out. Probes: DAPLink, ST-Link, J-Link, FTDI, ESP32 built-in USB-JTAG, WLink, Black Magic |

## Pick the world first
| Need | Choose | Why |
|---|---|---|
| ESP chip, Matter/Zigbee stack, certified Wi-Fi features, existing IDF components | C/C++ ESP-IDF, or Rust `std` via `esp-idf-svc` (runs on IDF + FreeRTOS) | `no_std` esp-hal does not ship IDF's protocol stacks |
| ESP chip, lean firmware, GPIO/UART/SPI/I2C + simple Wi-Fi | `no_std` esp-hal + Embassy | small binary, no RTOS, async drivers |
| Hard real-time with priorities, proven no-deadlock | RTIC (stack resource policy: priorities fixed at compile time, locks are priority ceilings, deadlock-free by construction) | deterministic, tiny; less ergonomic for networking |
| Many concurrent I/O waits (radio + sensors + UI) | Embassy | `async` state machines instead of one stack per task |
| One sensor, one loop | bare `loop` + interrupts | the simplest thing works |
Do not mix `esp-idf-svc` and `esp-hal` in one firmware: they are different worlds with different drivers and allocators.

## Embassy rules that separate pros from tutorial code
1. Tasks are statically allocated and polled cooperatively: anything that runs long without `.await` stalls every task on that executor. Blocking delays only for well under a microsecond; otherwise `Timer::after(...).await` or `Ticker::every(...)`.
2. A task can run `pool_size` instances (default 1). Spawning a second instance fails (`SpawnError`): handle the `Result`, do not `unwrap()` it in production code.
3. Tasks cannot be generic and take `'static` data. Get `'static` buffers and shared objects from `static_cell::StaticCell` (init once at runtime), not `static mut` (denied in edition 2024).
4. Priorities: one thread executor = one priority. For a hard latency path use `InterruptExecutor` (one per priority level; two interrupt executors beat thread + interrupt for two levels). Manual ISRs still work (`bind_interrupts!`); keep them short and signal a task.
5. Sharing: `embassy_sync` `Mutex<CriticalSectionRawMutex, T>` when tasks on different executors or ISRs touch it; `ThreadModeRawMutex`/`NoopRawMutex` only when every user is in the same thread-mode executor (wrong choice = data race the compiler cannot see across interrupt priorities). Prefer one task owning a peripheral and others sending it requests through a `Channel` (bounded, `N` fixed): no lock held across `.await` on a shared bus.
6. Exactly one time driver must be linked (zero or two fail at link time). Libraries never pick a `tick-hz-*` feature; the application does (default 1 MHz; nRF/STM32 drivers default to 32768 Hz). Wrong tick rate = timers off by orders of magnitude.
7. Cancellation is real: `select`, `with_timeout`, dropping a task future stops it at an `.await`. Code after an `.await` may never run, so restore pins/flags with a drop guard. A DMA transfer future dropped mid-flight must stop the DMA before the buffer is reused: check the HAL's drop behaviour, and never `mem::forget` a DMA future or its buffer (the hardware keeps writing into memory you reuse).
8. Shared buses: use `embassy-embedded-hal` shared-bus wrappers (one device handle per chip select), never clone raw bus pointers.

## Memory, panics, build profile
- Stack overflow on Cortex-M silently corrupts `.bss`/`.data` because the stack grows down into them. Link with `flip-link` (stack placed at the start of RAM, overflow faults instead) and keep big buffers in `static`/`StaticCell`, not on the stack. Async tasks keep their locals inside the static task storage: a 4 KiB array in a task makes the task 4 KiB.
- Heap only when a crate needs it (radio stacks usually do): size it from measurement and log the high-water mark; no allocation in steady state, same as C.
- Panics: development `panic-probe` (prints via defmt/RTT and halts for the debugger); production a handler that stores the panic location in retained RAM (`.uninit` section) and resets, then reports it on next boot. A halted field device is a brick.
- Profiles: `[profile.release] opt-level = "s"` (or `"z"` when flash-bound), `lto = "fat"`, `codegen-units = 1`, `debug = 2` (symbols live in the ELF, not in flash; probe-rs and defmt need them). Unoptimised debug builds of embedded Rust are often too slow or too large: give dependencies `[profile.dev.package."*"] opt-level = "s"`.
- `#![deny(clippy::unwrap_used)]` in firmware crates outside tests: every `unwrap` is a reset path. Use `expect` with a reason only where failure is truly impossible.
- Integer overflow: release builds wrap silently. Use `checked_*`/`saturating_*` on sensor math and counters; `wrapping_sub` deliberately for tick deltas (same rule as `millis()` in C).

## defmt and logging
- defmt stores format strings in the ELF, sends indexes over RTT: logs cost a few bytes and microseconds instead of `printf` formatting. The host decodes with the exact ELF of the build (same rule as decoding a backtrace).
- Filter at compile time with `DEFMT_LOG=info` (or per crate); `trace` left on in release floods RTT and changes timing.
- Transport: `defmt-rtt` with a debug probe; on ESP chips `esp-println` can carry defmt to `espflash monitor`. RTT needs an attached probe; production devices need a UART or radio log path too.
- Never log secrets, Wi-Fi passwords or tokens, even at `debug`: the ELF and the RTT stream are easy to capture.

## Drivers that survive review
- Generic over `embedded_hal::i2c::I2c` (or the async trait), own the bus handle, return a typed error enum wrapping the bus error; no `unwrap` inside.
- Every bus wait has a timeout (`embassy_time::with_timeout`), because a stuck slave holding SDA low hangs the task forever.
- Register maps as typed bitfields (`bitfield-struct`, `modular-bitfield`, or hand-written `const` masks with tests) instead of magic numbers.
- Test drivers on the host with `embedded-hal-mock`: script the expected bus transactions, assert they all happened.

## Tests and verification
| Check | Command | Note |
|---|---|---|
| Firmware builds | `cargo build --release` (target from `.cargo/config.toml`) | PASS/FAIL |
| Lints | `cargo clippy --release -- -D warnings` | PASS/FAIL |
| Host logic tests | `cargo test -p <logic-crate> --target <host-triple>` | keep parsers, state machines, math in a `no_std` crate with no HAL dependency |
| Size | `cargo size --release -- -A` / `cargo bloat --release` (cargo-binutils, cargo-bloat) | flash and RAM vs `memory.x`/partition, 10%+ headroom |
| On-target tests | `embedded-test` crate run through `probe-rs run` | needs hardware: NOT_RUN(unavailable) in a sandbox |
| Flash + logs | `probe-rs run --chip <name> target/.../app` or `espflash flash --monitor` | user's bench only |

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `can't find crate for std` | a dependency has `std` in default features | `default-features = false`, enable only `no_std` features; check with `cargo tree -e features` |
| Xtensa target not found / `error: toolchain 'esp' is not installed` | stock rustup lacks Xtensa | `espup install`, source its export file, `channel = "esp"` in `rust-toolchain.toml` |
| Link error: `memory.x` not found, or two time drivers | missing linker script / two `embassy-time` drivers or tick features | add `memory.x` (or HAL's `memory-x` feature); exactly one driver and one tick rate |
| Duplicate `links = ...` errors | Embassy crates from crates.io and git together | all from one source and revision |
| All tasks freeze, no panic | a task loops without `.await` or busy-waits | `Timer::after`, `yield_now`, move CPU work to a lower-priority executor |
| Random corruption, no fault | stack overflow into `.bss` | `flip-link`, move buffers to statics, measure stack paint |
| Second spawn silently missing | `pool_size = 1`, error ignored | raise `pool_size`, handle `SpawnError` |
| RTT prints nothing after reset | probe not attached or attach races the boot | `probe-rs run` with `--connect-under-reset`; keep the probe attached |
| Wi-Fi example fails to compile on esp-hal 1.x | radio APIs need `unstable` and `esp-radio` | enable the feature, follow the esp-hal examples for that exact version |
| Timer fires 30x too slow/fast | library or app enabled the wrong `tick-hz-*` | only the app sets the tick rate, matching the driver |

## Porting C firmware to Rust (order)
1. Freeze behaviour: capture serial logs and bus traces (logic analyzer) of the C firmware as golden data.
2. Move pure logic first (protocol parsers, CRCs, state machines) into a `no_std` crate with host tests fed by the golden data; call it from C over FFI if needed (`../systems-programming/unsafe-ffi-interop.md`).
3. Port drivers behind `embedded-hal` traits, then the task structure; keep the same partition table and OTA scheme so devices in the field can update.
4. Compare power, flash and RAM with the C build before switching the fleet.

## Sources
- esp-hal 1.3.0 crate page (chips, stable vs unstable, MSRV): https://docs.rs/crate/esp-hal/latest
- Espressif, esp-hal 1.0 announcement (stable scope, `unstable`, esp-radio, esp-generate): https://developer.espressif.com/blog/2025/10/esp-hal-1/
- probe-rs 0.32.0 crate page (tools, probes): https://docs.rs/crate/probe-rs/latest
- Embassy book (executor, pool_size, interrupt executors, time driver, tick rates): https://embassy.dev/book/
