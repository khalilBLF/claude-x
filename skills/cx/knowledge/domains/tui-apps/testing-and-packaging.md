# Testing and shipping TUIs

> Read when: writing tests for a terminal UI (snapshots, simulated keys, PTY end-to-end), making them deterministic in CI, or packaging and distributing a TUI (binaries, Python/Node packages, SSH or web serving). Generic CLI packaging rules: `../cli-tools/MODULE.md`.

## Test layers
| Layer | What it proves | Tools (verified 2026-12) |
|---|---|---|
| State/update logic | Key or message -> new state, commands emitted | Plain unit tests on `update`/`on_key`/reducers, no terminal |
| Render snapshots | Layout at a fixed size, truncation, empty and error states | Ratatui `TestBackend` + insta 1.49; Textual `pytest-textual-snapshot` 1.1; teatest golden files; `ink-testing-library` 4 `lastFrame()` |
| Simulated interaction | Focus, bindings, screens, workers finishing | Textual `run_test()` + Pilot; teatest `Send` + `WaitFor`; ink-testing-library `stdin.write` |
| PTY end-to-end | Real binary starts, draws, reacts, exits and restores the terminal | `@microsoft/tui-test` 0.1.2 (pre-1.0, MIT), `pexpect` 4.9, `node-pty` 1.1 |

Write most tests at the first two layers; keep one or two PTY tests per app for startup, a main path and clean exit.

## Determinism checklist
- Fixed terminal size in every test (80x24 plus one wide size such as 120x40).
- Fixed color profile or no color: Bubble Tea v2 `tea.WithColorProfile(...)`; `NO_COLOR=1` for PTY tests where colors are not under test.
- Frozen clock and seeded randomness; spinners and animations off or driven by a fake tick.
- Wait for conditions, not durations: Pilot `pause()`, teatest `WaitFor` (defaults: 1 s total, 50 ms interval), `vi.waitFor` around Ink frames.
- Sample data includes wide and combining characters (`漢字`, `👩‍💻`, `مرحبا`, decomposed `é`) so width bugs show up in snapshots.
- Snapshots are reviewed like code: never bulk-accept (`cargo insta review`, Textual's HTML report, `go test -update` diffs).

## Ratatui
- Snapshot: `let mut t = Terminal::new(TestBackend::new(80, 24))?; t.draw(|f| app.render(f))?; insta::assert_snapshot!(t.backend());`. Snapshots hold text only; colors are not captured.
- Styles: assert on cells of the buffer (symbol and style at a position) for the few places where color carries meaning (selection, errors).
- Widgets alone: render into a `Buffer` of a fixed `Rect` and compare with `Buffer::with_lines([...])`.
- Event handling: build `KeyEvent`s (including `KeyEventKind::Release`) and assert state, so the Windows double-event bug has a test on Linux CI.

## Textual
```python
async def test_search_filters_rows():
    app = OrdersApp(api=FakeApi())
    async with app.run_test(size=(100, 30)) as pilot:
        await pilot.press("/", *"wahran", "enter")
        await pilot.pause()                       # let messages and workers settle
        assert app.query_one(DataTable).row_count == 3

def test_layout(snap_compare):
    assert snap_compare("../app.py", press=["tab", "enter"], terminal_size=(100, 30))
```
- First snapshot run fails by design; inspect the report, then `pytest --snapshot-update`.
- Inject fakes through the `App` constructor; workers that call real networks make tests slow and flaky.
- pytest-asyncio (or `asyncio_mode = auto`) for the async tests.

## Bubble Tea (teatest)
```go
tm := teatest.NewTestModel(t, newModel(fakeAPI{}), teatest.WithInitialTermSize(80, 24))
tm.Send(tea.KeyPressMsg{Code: tea.KeyEnter})
teatest.WaitFor(t, tm.Output(), func(b []byte) bool { return bytes.Contains(b, []byte("Loaded")) },
    teatest.WithDuration(3*time.Second))
tm.Send(tea.KeyPressMsg{Code: 'q', Text: "q"})
m := tm.FinalModel(t).(model)                    // assert on state, not only on output
```
- Import path for v2 programs: `github.com/charmbracelet/x/exp/teatest/v2` (experimental module, pin the pseudo-version).
- Golden output: `teatest.RequireEqualOutput(t, out)`; regenerate with `go test ./... -update` and review the diff.
- Unit-test `Update` directly too: it is a pure function from (model, msg) to (model, cmd); execute returned commands with fakes.

## Ink
```tsx
const { lastFrame, stdin } = render(<App api={fakeApi} />);
stdin.write('\u001B[B');            // arrow down
stdin.write('\r');                  // enter
await vi.waitFor(() => expect(lastFrame()).toContain('Selected: Oran'));
```
- Input is processed asynchronously: wait between writes or assertions race.
- Ink 8 types stdin/stdout as plain streams: components must use `useWindowSize()` instead of `stdout.columns`, which also makes them testable.

## PTY end-to-end
- Spawn the real binary in a pseudo-terminal with a fixed size, `TERM=xterm-256color`, `NO_COLOR=1`; send keys; expect text; quit; assert exit code 0.
- Assert teardown: the captured byte stream ends with leaving the alt screen (`CSI ? 1049 l`) and showing the cursor (`CSI ? 25 h`), and no raw-mode artifacts follow.
- Kill test: send SIGTERM mid-run and assert the same teardown sequences.
- Pexpect example: `child = pexpect.spawn("myapp", dimensions=(24, 80), env={...}); child.expect("Orders"); child.send("q"); child.expect(pexpect.EOF)`.
- `@microsoft/tui-test` runs tests in a terminal emulator with its own snapshot support; it is pre-1.0, so pin it.
- Windows: PTY tests are heavier there; cover Windows with unit tests of key-event filtering and a manual run in Windows Terminal before release.

## Packaging and distribution
| Stack | Ship as | Notes |
|---|---|---|
| Rust | GitHub Releases binaries per OS/arch (cargo-dist or similar), `cargo install`, Homebrew/Scoop/winget | Static musl build for Linux; `[profile.release] lto = true, strip = true` for size |
| Go | goreleaser, `CGO_ENABLED=0` static binaries, Homebrew tap, Scoop/winget | Wish to serve the same Bubble Tea app over SSH |
| Python | `uv tool install` / `pipx`, `[project.scripts]` entry point | PyInstaller 6.22 for single files: bundle Textual `.tcss` files as data (or use the inline `CSS` class var), test the binary in a clean container |
| Node | npm `bin`, `npx`, `"engines": {"node": ">=22"}` for Ink 7+ | Single-file builds (`bun build --compile`, Node SEA): test that the layout engine and native deps load in the compiled binary |

- `--help` and `--version` must work without a TTY and without starting the UI (`../cli-tools/MODULE.md`).
- Detect non-interactive use at startup and fall back to plain output (`--plain`, `--json`) instead of failing.
- Document terminal requirements honestly: minimum size, truecolor optional, fonts for box drawing and icons (Nerd Font only as an opt-in theme, never required).
- Demo GIFs and visual regression: script recordings (for example VHS tape files) so the demo is reproducible from the repo.
- Served apps (SSH with Wish, browser with `textual serve`): authentication, per-user rate limits, session timeouts, and no access to the host shell from the app.

## Sources
- https://ratatui.rs/recipes/testing/snapshots/
- https://textual.textualize.io/guide/testing/
- https://pkg.go.dev/github.com/charmbracelet/x/exp/teatest/v2
- https://github.com/charmbracelet/bubbletea/blob/main/UPGRADE_GUIDE_V2.md (`WithWindowSize`, `WithColorProfile`)
- https://github.com/vadimdemedes/ink/releases (Ink 8 stream typing, `useWindowSize`)
- Registries read 2026-12-19: crates.io (`insta`), PyPI (`pytest-textual-snapshot`, `pexpect`, `pyinstaller`), npm (`ink-testing-library`, `@microsoft/tui-test`, `node-pty`), proxy.golang.org (`teatest/v2`)
