# Interrupts, tasks and shared data (FreeRTOS / ESP-IDF SMP / Arduino)

> Read when: an ISR and the main loop or a task share a variable; choosing queue vs notification vs mutex vs critical section; random hangs, corrupted counters, watchdog resets, priority problems; dual-core ESP32 races; esp_timer or software timer callbacks; DMA buffers.

The bugs here pass every bench test and fail in the field once a week. Decide the sharing mechanism before writing the ISR.

## Pick the primitive
| Need | Use | Not |
|---|---|---|
| ISR wakes one task ("data ready", edge seen) | direct task notification (`vTaskNotifyGiveFromISR` / `ulTaskNotifyTake`): fastest, no object | a binary semaphore polled in a loop |
| Stream of items from ISR or task | queue (`xQueueSendFromISR`), stream/message buffer for bytes | a global array + flag |
| Several tasks touch one struct or peripheral (I2C bus, SD card) | mutex (`xSemaphoreCreateMutex`), recursive mutex if a holder re-enters | binary semaphore (no priority inheritance) |
| Tiny shared counter/flag between ISR and task, a few instructions | critical section (ESP-IDF: `taskENTER_CRITICAL(&mux)` / `_ISR` variant) | a mutex (cannot be taken in an ISR) |
| Wait for several conditions | event group bits | several flags checked in a busy loop |
| Periodic work | a task blocking on `vTaskDelayUntil` (drift-free), or esp_timer for us-level timing | `delay()` in a loop with work inside |

## volatile: what it does and does not do
- It forces every access to really load/store, so the compiler cannot cache an ISR-written flag in a register and spin forever. Every variable written in an ISR and read elsewhere (or the reverse) in a superloop must be `volatile`.
- It does NOT make access atomic, does NOT make read-modify-write safe, and does NOT order accesses between two cores. `count++` in both an ISR and `loop()` loses increments even when `count` is volatile.
- Word size decides atomicity of a plain load/store: on 8-bit AVR a 16- or 32-bit variable (`millis` copies, counters, `unsigned long`) is read in several instructions and can tear mid-read. On 32-bit MCUs an aligned 32-bit load or store is single-instruction, but 64-bit values (e.g. `esp_timer_get_time()` timestamps) are not.
- Superloop pattern: ISR sets fields; `loop()` copies them out with interrupts briefly off, then works on the copy:
```cpp
volatile uint32_t pulses;           // written in ISR
void IRAM_ATTR onPulse() { pulses++; }   // ISR is the only writer
void loop() {
  noInterrupts(); uint32_t n = pulses; pulses = 0; interrupts();   // AVR: or ATOMIC_BLOCK(ATOMIC_RESTORESTATE)
  report(n);
}
```
On ESP32 do not rely on `noInterrupts()` (masking, where the core implements it, is per core and is not mutual exclusion on SMP): use a `portMUX_TYPE` spinlock (`portENTER_CRITICAL_ISR` in the ISR, `portENTER_CRITICAL` in the task) or `std::atomic<uint32_t>`.
- C11 `_Atomic` / C++ `std::atomic` are the portable answer on Cortex-M3/M4/M7 and Xtensa/RISC-V ESP chips. Cortex-M0/M0+ (RP2040) has no exclusive-access instructions: check what your SDK provides before relying on atomics there, otherwise use its hardware spinlocks or `critical_section` API (`rp2040-stm32.md`).

## Critical sections on ESP-IDF (SMP FreeRTOS)
- Signature takes a spinlock: `static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED; taskENTER_CRITICAL(&mux); ... taskEXIT_CRITICAL(&mux);` In ISRs use the `_ISR` variants with the same lock.
- Entering disables interrupts on the calling core (up to `configMAX_SYSCALL_INTERRUPT_PRIORITY`) and spins on the lock; the other core may spin until you exit. Disabling interrupts alone is not mutual exclusion on SMP.
- Inside: a few loads/stores only. No FreeRTOS API calls, no blocking or yielding, no logging, no flash access. A long section trips the interrupt watchdog.
- Nesting with different spinlocks in different orders deadlocks both cores.
- `vTaskSuspendAll()` stops scheduling on the calling core only and is not a way to get mutual exclusion on SMP.

## Priority inversion and task priorities
- FreeRTOS mutexes implement priority inheritance: a low-priority holder is boosted while a high-priority task waits. Binary semaphores do not, so a medium task can starve the high one indefinitely. Use a mutex for ownership, a semaphore or notification for signalling.
- Mutexes are never taken or given from an ISR.
- Hold a mutex for the shortest span; never block on a queue, `vTaskDelay`, or network I/O while holding it.
- A task at high priority that never blocks starves the idle task: the task watchdog fires on the idle task, not on the culprit. Every task must block (queue, notification, delay) in its main loop.
- Give real-time I/O handling high priority with tiny bodies; keep slow work (JSON, TLS, logging, flash writes) in low-priority tasks fed by queues. On dual-core ESP32, the radio stack runs pinned tasks: keep tight application loops off that core or below its priority.

## Queues and buffers
- Depth = worst-case burst rate x worst consumer latency, plus margin. Measure the minimum free space under load (`uxQueueSpacesAvailable`) and log it.
- In an ISR, `xQueueSendFromISR` fails when full: count the drops and expose the counter; silent drops look like sensor glitches.
- A producer task that must keep its timing sends with a zero or bounded timeout, never `portMAX_DELAY`.
- Queue items are copied: queue small structs or pointers to buffers from a fixed pool, never pointers to stack variables of a task that moves on.

## Timer callbacks
- esp_timer default dispatch runs callbacks one at a time in a single high-priority esp_timer task: keep them short, never block or yield; one slow callback delays every other timer. Hand work to a task via queue/notification.
- `ESP_TIMER_ISR` dispatch runs callbacks in the interrupt: IRAM rules apply, no `printf` (use `ESP_DRAM_LOG*`), signal with `esp_timer_isr_dispatch_need_yield()` instead of `portYIELD_FROM_ISR()`.
- Periodic esp_timer below about 50 us (ESP32 at 240 MHz, task dispatch) is not realistic; use a hardware peripheral (RMT, LEDC, MCPWM, timer group) or PIO on RP2040.
- FreeRTOS software timer callbacks run in the timer service task with the same no-blocking rule; a blocked callback stalls all software timers.

## Watchdog strategy (ESP-IDF)
- The task watchdog (TWDT) watches only the per-core idle tasks by default; your tasks are not watched until they call `esp_task_wdt_add(NULL)` and then `esp_task_wdt_reset()` after real progress.
- Defaults: timeout 5 s, action = warning with backtrace, not a reset (`CONFIG_ESP_TASK_WDT_PANIC=n`): set it to `y` for products so a stuck device recovers. Interrupt watchdog: 300 ms (800 ms with PSRAM). Timeout: `CONFIG_ESP_TASK_WDT_TIMEOUT_S` or `esp_task_wdt_reconfigure()` with an `esp_task_wdt_config_t` (`timeout_ms`, `idle_core_mask`, `trigger_panic`).
- Watch code paths, not just tasks: `esp_task_wdt_add_user("mqtt")` + `esp_task_wdt_reset_user(h)` where the path proves progress (message published, sensor read OK).
- The interrupt watchdog (IWDT) catches ISRs and critical sections that hold a core too long; fix the section, never raise the timeout to hide it.
- A feeder that resets the watchdog from a timer, the idle hook or a helper task defeats it: the device hangs forever while "healthy".
- Keep the boot-time reset reason (`esp_reset_reason()`) and a crash counter in RTC memory or NVS; report them so field watchdog resets are visible.

## Task lifecycle
- A task function never returns: end with `vTaskDelete(NULL)` after freeing what it allocated (deletion does not free your buffers).
- Do not delete a task running on the other core; signal it to clean up and self-delete.
- Pin tasks only with a reason (`xTaskCreatePinnedToCore(..., core)`; `tskNO_AFFINITY` otherwise). Stack depth in IDF is in bytes.

## DMA and memory regions
- DMA buffers come from DMA-capable internal RAM (`heap_caps_malloc(n, MALLOC_CAP_DMA)`), never from a task stack that may unwind, and never written by the CPU while a transfer is in flight (double-buffer: CPU fills one half, DMA drains the other).
- PSRAM is not DMA-capable on every chip; check the chip's peripheral docs before pointing SPI/I2S DMA at it.
- ISR code and the data it touches stay in IRAM/DRAM (`IRAM_ATTR`, `DRAM_ATTR`) when the ISR may run while flash cache is disabled (OTA, NVS writes).

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Counter occasionally wrong or jumps | RMW shared with ISR without critical section; multi-byte read on AVR; ISR on other core |
| Loop waits forever for a flag the ISR sets | flag not `volatile`; ISR not attached (wrong pin/mode); ISR crashed silently |
| High-priority task misses deadlines under load | binary semaphore used as lock (no inheritance); mutex held across I/O; medium task busy-looping |
| `task_wdt` names IDLE | some task at higher priority never blocks; long critical section; tight polling loop |
| Interrupt WDT timeout | long `taskENTER_CRITICAL` body; ISR doing I/O or logging; interrupts left disabled on an error path |
| Crash only during OTA or NVS write | ISR or its data in flash (missing `IRAM_ATTR`/`DRAM_ATTR`, ISR not allocated with `ESP_INTR_FLAG_IRAM`) |
| All timers late by tens of ms | an esp_timer or software timer callback blocks or logs heavily |
| Garbage in received DMA data | buffer not DMA-capable, on stack, or reused before transfer done |
| Dual-core only bug, disappears with prints | data race: prints change timing; add a spinlock/atomic, then test with both cores loaded |

## Sources
- ESP-IDF v6.1 FreeRTOS (IDF) - critical sections, SMP, stack units, task deletion: https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-reference/system/freertos_idf.html
- ESP-IDF v6.1 Watchdogs: https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-reference/system/wdts.html
- ESP-IDF v6.1 ESP Timer: https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-reference/system/esp_timer.html
- FreeRTOS mutexes and priority inheritance: https://freertos.org/Real-time-embedded-RTOS-mutexes.html
