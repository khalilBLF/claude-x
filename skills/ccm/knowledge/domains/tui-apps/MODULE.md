# Terminal UI apps (TUIs)

> Load when: building a full-screen or inline interactive terminal app: Ratatui/crossterm, Textual/Rich/prompt_toolkit/urwid/curses, Bubble Tea/Lip Gloss/Bubbles/tview, Ink, blessed; event loops, key bindings, panes, tables, mouse, terminal capabilities, flicker, Unicode width, Arabic in terminals, TUI tests and packaging. Skip when: a non-interactive CLI with flags and output (`../cli-tools/MODULE.md`), shell glue (`../scripting-automation/MODULE.md`), GUI desktop apps (`../desktop/MODULE.md`). Verified: 2026-12-21.

## Inspect first
1. Toolkit and version: `Cargo.toml` (`ratatui`, `crossterm`), `pyproject.toml` (`textual`, `rich`, `prompt-toolkit`, `urwid`), `go.mod` (`charm.land/bubbletea/v2` vs `github.com/charmbracelet/bubbletea` v1, `tview`), `package.json` (`ink`, `react`, `blessed`).
2. The loop: who reads input, who draws, where I/O happens (Cmd, worker, task, thread), what the tick rate is.
3. Teardown: raw mode, alternate screen, mouse, bracketed paste, keyboard-protocol flags, cursor: restored on normal exit, error, panic, SIGTERM, Ctrl-Z?
4. Output hygiene: do `print`, `fmt.Println`, `console.log` or `println!` run while the UI is up? Where does the logger write?
5. Non-TTY path: what happens with `app | cat`, in CI, over SSH, with `TERM=dumb`, `NO_COLOR=1`?
6. Width handling: `len()`/`.length`/`padEnd` on display strings, truncation of user data, emoji/Arabic/CJK in sample data.
7. Tests: snapshot or pilot tests at a fixed size? Run on Windows?

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Rust | Ratatui 0.30.2 + crossterm 0.29 (MSRV 1.86, edition 2024), `ratatui::run`/`init` (verified 2026-12) | `ratatui-core` only for widget libraries; termwiz/termion backends for special terminals |
| Python | Textual 8.2 (verified 2026-12) | Rich 15 for non-interactive pretty output; prompt_toolkit 3.0.53 for REPLs and line editors; curses only for zero-dependency Unix tools |
| Go | Bubble Tea v2.4 (`charm.land/bubbletea/v2`) + Lip Gloss v2.1 + Bubbles v2.2 (verified 2026-12) | tview 0.42 on tcell for form/table-heavy admin tools; v1 (1.3.x, still patched) in existing apps |
| Node | Ink 8 (React 19.3+, Node 22+) (verified 2026-12) | Plain readline/`@inquirer` prompts for a few questions; blessed (0.1.81) is unmaintained: do not start new work on it |
| Screen | Alternate screen for full-screen apps; inline for wizards and progress | Inline when the result must stay in scrollback |
| Frame rate | Draw on input/data events; animation tick 30 FPS max (Ink `maxFps` default 30) | 60 FPS only for local, small, animated views |
| Logging | File logger (`tea.LogToFile`, `tracing` file appender, Textual devtools console) | Never stdout/stderr while the UI owns the screen |
| Min size | Design for 80x24, show "terminal too small" below your minimum | |

## Rules
1. Restore the terminal on every exit path (normal, error, panic, SIGTERM, SIGHUP) and on suspend (Ctrl-Z), because a crash that leaves raw mode and the alt screen on makes the user's shell look dead.
2. Never block the event loop: network, disk, subprocess and heavy CPU run in a Cmd/worker/task and report back by message, because one blocking call freezes input and redraws.
3. Own stdout: nothing else writes to the terminal while the UI runs, because stray prints corrupt the diff renderer's idea of the screen.
4. Render from state: input and data events change state; the view is a pure function of state; draw after changes or on a bounded tick, because drawing inside handlers causes flicker and lost frames.
5. Measure display width in terminal cells per grapheme cluster with the toolkit's width function, never `len`, because emoji, CJK and combining marks break columns and borders.
6. Handle resize as a normal event and re-layout from the new size; never cache a size at start.
7. Every action has a key and is shown in a help bar or `?` screen; Ctrl-C quits (or confirms) everywhere, Esc backs out, `q` quits from top level, because undiscoverable keys make the app unusable.
8. Do not rely on keys legacy terminals cannot distinguish (Ctrl-I vs Tab, Ctrl-M vs Enter, Ctrl-H vs Backspace, Esc vs Alt-prefix) unless you enable the kitty keyboard protocol (kitty, Ghostty, WezTerm, foot, Alacritty, iTerm2, Windows Terminal; not tmux) and keep a fallback binding.
9. When stdout is not a TTY or `TERM=dumb`, do not start the TUI: print plain or JSON output (`../cli-tools/MODULE.md`), because pipes and CI break otherwise.
10. Strip control characters from untrusted text before drawing it, because escape sequences in file names, logs or API data can rewrite the screen, set titles or write the clipboard.
11. Color is additive: respect `NO_COLOR`, degrade truecolor -> 256 -> 16, and never encode meaning by color alone.

**Expert moves.**
- Pick the architecture the toolkit wants: Elm-style messages (Bubble Tea), immediate-mode redraw from an app struct (Ratatui), reactive DOM + CSS (Textual), React components (Ink). Fighting it (global mutable state poked from threads) is the root of most TUI bugs.
- One input loop, one render path, one channel in: background tasks send messages; only the loop mutates state.
- Coalesce: drain all pending events, then draw once. A 10k-line log burst should cause a few frames, not 10k.
- Virtualize anything that can exceed the screen: build only visible rows (Ratatui `TableState`/`ListState` offsets, Textual `DataTable`/`ListView`, Bubbles `viewport`/`table`); 100k rows must scroll as fast as 100.
- Wrap each frame in synchronized output (DEC mode 2026) where supported; most toolkits do it for you: check before hand-rolling.
- Keep a `--no-tui`/`--plain` mode and a log file path in `--help`: it is how users report bugs and how screen-reader users work.
- Test at a fixed size (80x24 and one wide size) with snapshots, plus one PTY end-to-end test that proves startup, a key path and clean exit.

## Patterns
**Ratatui 0.30 skeleton (sync, event-driven).**
```rust
fn main() -> color_eyre::Result<()> {
    color_eyre::install()?;
    ratatui::run(|terminal| App::default().run(terminal)) // init + restore, panic hook included
}
impl App {
    fn run(&mut self, t: &mut ratatui::DefaultTerminal) -> color_eyre::Result<()> {
        while !self.quit {
            t.draw(|f| self.render(f))?;
            if event::poll(Duration::from_millis(250))? {          // tick, not a busy loop
                match event::read()? {
                    Event::Key(k) if k.kind == KeyEventKind::Press => self.on_key(k), // Windows sends Release too
                    Event::Resize(..) => {}                         // next draw re-lays out
                    _ => {}
                }
            }
            while let Ok(msg) = self.rx.try_recv() { self.apply(msg) } // results from worker threads
        }
        Ok(())
    }
}
```
Async: crossterm `EventStream` with tokio `select!` over input, a tick interval and a channel; still one place calls `draw`.

**Bubble Tea v2: I/O in a Cmd, never in Update.**
```go
func fetch(id string) tea.Cmd { return func() tea.Msg { r, err := api.Get(id); return fetched{r, err} } }
func (m model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
    switch msg := msg.(type) {
    case tea.KeyPressMsg:
        if msg.String() == "ctrl+c" { return m, tea.Quit }
        if msg.String() == "enter" { m.loading = true; return m, fetch(m.sel) }
    case fetched:
        m.loading, m.item, m.err = false, msg.r, msg.err
    }
    return m, nil
}
func (m model) View() tea.View { v := tea.NewView(m.render()); v.AltScreen = true; return v }
```
v2 moved alt screen, mouse mode, cursor and window title into `View` fields; `tea.WithAltScreen` and friends are gone.

**Textual: workers for I/O.**
```python
class Orders(App):
    @work(exclusive=True)                      # async worker; exclusive cancels the previous run
    async def load(self, q: str) -> None:
        rows = await api.search(q)             # httpx.AsyncClient with timeouts
        self.query_one(DataTable).add_rows(rows)
    @work(thread=True)                         # blocking library: run in a thread
    def export(self) -> None:
        path = write_csv(self.rows)
        self.call_from_thread(self.notify, f"Saved {path}")   # UI calls from threads go through call_from_thread
```
User text into Rich/Textual markup: pass `Text(value)` or escape it, because `[` sequences in data are parsed as markup.

**Ink 8.**
```tsx
const App = () => {
  const { exit } = useApp(); const { columns } = useWindowSize();
  useInput((input, key) => { if (input === 'q' || (key.ctrl && input === 'c')) exit(); });
  return (<Box flexDirection="column" width={columns}>
    <Static items={doneTasks}>{t => <Text key={t.id}>✔ {t.title}</Text>}</Static>  {/* written once, scrolls up */}
    <Spinner label={current} />
  </Box>);
};
render(<App />, { alternateScreen: false, incrementalRendering: true });
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Shell unusable after crash (no echo, no cursor) | Raw mode/alt screen not restored on panic or signal | `ratatui::init`/`run` panic hook, `try/finally`, `curses.wrapper`, signal handlers; user fix: `reset` |
| Every key acts twice on Windows | crossterm reports Press and Release | Filter `KeyEventKind::Press` once, where events are read |
| Ctrl-Enter/Shift-Tab work in Ghostty, not in tmux | kitty protocol absent in tmux | Legacy fallback binding for every action |
| Keys dead after Bubble Tea v2 upgrade | v1 Bubbles/Lip Gloss mixed with v2 | All imports on `charm.land/.../v2` |
| UI freezes during load | Blocking call in Update/handler/draw | Cmd/worker/task + message back |
| 100% CPU when idle | `poll(Duration::ZERO)` or redraw loop without wait | Block on events with a tick timeout |
| Flicker or tearing | Clearing the whole screen each frame; no synchronized output | Diff renderer, no manual `clear()`, mode 2026 |
| Garbled screen after a log line | `print`/`fmt.Println`/`console.log` while UI runs | File logger; Ink `patchConsole` or `<Static>` |
| Columns misaligned with emoji/Arabic/CJK | `len()`/`.length` used as width | Grapheme + cell width functions |
| Arabic shows disconnected or reversed | Terminal does no shaping/bidi | Keep Arabic in its own cells/lines, test per terminal, offer a GUI/web view for heavy Arabic UIs |
| Alt+key or Esc feels slow, esp. in tmux | Esc ambiguity, tmux `escape-time` | Kitty keyboard protocol; document `set -sg escape-time 10` |
| Colors wrong over SSH/tmux | `COLORTERM`/`TERM` not forwarded, tmux without RGB | Detect and degrade; document tmux `terminal-features` RGB |
| Ink output repeats down the screen | Dynamic output taller than the terminal | Alternate screen, `<Static>` for history, cap visible rows |
| Text selection impossible | Mouse capture on | Shift-drag hint, toggle mouse mode, copy via OSC 52 |
| Snapshot tests differ per machine | Size, color profile or time not fixed | Fixed size, fixed color profile, frozen clock, no animations |

## Security
- Sanitise untrusted strings: drop C0 controls except `\n`/`\t`, ESC, C1 (U+0080-U+009F) and bidi overrides where spoofing matters (file names, URLs), before they reach the renderer.
- Never enable OSC 52 clipboard reads; writing to the clipboard only on an explicit user action.
- OSC 8 hyperlinks: show the real target on focus or in a status line; link text can lie.
- Secrets: masked inputs, never echoed to scrollback (draw them only in the alt screen), never in logs or crash dumps.
- Apps served over SSH (Wish) or the web (`textual serve`): authenticate first, limit sessions per user, treat each session as a remote user (`../security/MODULE.md`).

## Performance
- Budget per frame ~5 ms of your code at 30 FPS on a laptop; over SSH, bytes written per frame matter more than CPU: diff renderers and incremental rendering (Ink `incrementalRendering`) cut output.
- Keep view/render pure and cheap: cache styled strings for rows that did not change; do layout once per frame.
- Batch DOM changes in Textual (`batch_update()`), avoid `refresh(layout=True)` in loops; mount many widgets at once.
- Throttle data feeds into the UI (e.g. 10 Hz for log tails) and keep a bounded ring buffer of lines.
- Profile: `cargo flamegraph`, `py-spy record -- python -m app`, Go `pprof`, `node --cpu-prof`.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Rust snapshots | `cargo insta test` (Ratatui `TestBackend` 80x24, `assert_snapshot!(terminal.backend())`) | PASS/FAIL; text only, colors not captured |
| Textual | `pytest` with `app.run_test(size=(80, 24))` + Pilot; `pytest-textual-snapshot` 1.1 `snap_compare`, `--snapshot-update` after review | PASS/FAIL |
| Bubble Tea | `go test ./...` with `teatest` (`NewTestModel`, `WithInitialTermSize`, `WaitFor`, `RequireEqualOutput`; `-update` for golden files) | PASS/FAIL |
| Ink | vitest/jest + `ink-testing-library` 4 (`lastFrame()`, `stdin.write`) | PASS/FAIL |
| PTY end-to-end | `@microsoft/tui-test` 0.1 (pre-1.0) or `pexpect` 4.9: start, key path, quit, assert terminal restored | PASS/FAIL |
| Non-TTY | `app \| cat`, `app < /dev/null`, `TERM=dumb app`, `NO_COLOR=1 app` | no TUI, no hang, no escapes |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain tui-apps` | findings to fix |
| Windows/macOS terminals | CI matrix for tests; manual run in Windows Terminal, macOS Terminal/iTerm2, tmux | else `NOT_RUN(unavailable)` |

## Review checklist
- [ ] Terminal restored on exit, error, panic, signals, suspend/resume.
- [ ] No blocking I/O in update/handlers/draw; background work reports via messages.
- [ ] No stdout/stderr writes while the UI runs; logs go to a file.
- [ ] Width computed per grapheme in cells; truncation adds an ellipsis by width.
- [ ] Resize handled; minimum size message.
- [ ] Keys discoverable; Ctrl-C/Esc/q behave; no reliance on indistinguishable legacy keys.
- [ ] Non-TTY, `TERM=dumb`, `NO_COLOR` paths work.
- [ ] Untrusted text sanitised; markup escaped.
- [ ] Large lists virtualised; idle CPU near zero.
- [ ] Snapshot tests at fixed size; one PTY e2e test; Windows key handling checked.

## Go deeper
- `terminal-protocols.md`: open for escape sequences and DEC modes (alt screen, bracketed paste, mouse SGR, focus, synchronized output, grapheme mode), kitty keyboard protocol, capability detection, Unicode width, Arabic/RTL limits, tmux/SSH/Windows quirks.
- `frameworks.md`: open for Ratatui 0.30, Textual 8, Bubble Tea v2, Ink 7/8, curses/prompt_toolkit/tview specifics, migrations and their traps.
- `testing-and-packaging.md`: open for snapshot, pilot and PTY tests per toolkit, deterministic rendering, CI setup, and shipping binaries/packages (cargo, goreleaser, uv tool, npm), SSH and web serving.

## Sources
- https://ratatui.rs/highlights/v030/
- https://ratatui.rs/faq/
- https://docs.rs/ratatui/latest/ratatui/fn.init.html
- https://ratatui.rs/recipes/testing/snapshots/
- https://github.com/charmbracelet/bubbletea/blob/main/UPGRADE_GUIDE_V2.md
- https://pkg.go.dev/github.com/charmbracelet/x/exp/teatest/v2
- https://textual.textualize.io/guide/testing/
- https://raw.githubusercontent.com/Textualize/textual/main/CHANGELOG.md
- https://github.com/vadimdemedes/ink/releases
- https://github.com/contour-terminal/vt-extensions/blob/master/synchronized-output.md
- Registries re-read 2026-12-21 (ratatui 0.30.2, crossterm 0.29.0, textual 8.2.8, rich 15.0.0, bubbletea v2.4.1, lipgloss v2.1.1, bubbles v2.2.2, ink 8.0.0, tview 0.42.0): crates.io, PyPI, proxy.golang.org, npm
- kitty keyboard protocol: https://sw.kovidgoyal.net/kitty/keyboard-protocol/
