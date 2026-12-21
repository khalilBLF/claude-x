# TUI toolkits: Ratatui, Textual, Bubble Tea, Ink and the rest

> Read when: choosing a toolkit, writing idiomatic code in one, or upgrading (Ratatui 0.30, Bubble Tea v2, Ink 7/8, Textual 7/8). Protocol-level details: `terminal-protocols.md`; tests and shipping: `testing-and-packaging.md`.

## Choosing
| Need | Pick | Why |
|---|---|---|
| Single fast binary, heavy data views, low memory | Ratatui (Rust) | Immediate mode with a diffed double buffer; you own the loop |
| Python team, forms, tables, CSS-like styling, mouse, can also run in a browser | Textual | Widget DOM, CSS, workers, devtools, `textual serve` |
| Go team, small to mid apps, SSH-served apps | Bubble Tea v2 + Bubbles + Lip Gloss | Elm architecture, good components, Wish for SSH |
| Go, many forms/tables quickly | tview (tcell) | Retained widgets, less architecture to write |
| JS/TS CLI with rich interactive steps (agents, installers, dashboards) | Ink 8 | React components and hooks, Flexbox layout (Yoga) |
| REPL or line editor with completion and history | prompt_toolkit (Python), rustyline/reedline (Rust) | Not a full-screen app |
| Zero dependencies, Unix only | curses | Ships with Python on Unix; on Windows needs `windows-curses` |

## Ratatui 0.30 (Rust)
- Workspace split: `ratatui-core` (stable API for widget crates), `ratatui-widgets`, backend crates (`ratatui-crossterm`, `-termion`, `-termwiz`), `ratatui-macros`. Apps keep depending on `ratatui`. MSRV 1.86, edition 2024. `no_std` possible with `default-features = false` (re-enable `layout-cache` explicitly).
- Entry points: `ratatui::run(|terminal| ...)` = `init` + closure + `restore`; `ratatui::init()` enables raw mode, enters the alt screen and installs a panic hook that restores the terminal (install other panic hooks such as `color_eyre` first); `try_init` returns a `Result`. `DefaultTerminal` writes to stdout.
- Backend choice: stdout (default, buffered). Writing the UI to stderr keeps it visible when stdout is piped, which surprises users; if you do it, wrap stderr in `BufWriter`.
- Crossterm version is chosen by feature (`crossterm_0_28`, `crossterm_0_29`; latest by default): match the version your own code imports or you get two `Event` types that do not unify.
- 0.30 breaking renames to fix on upgrade: `Alignment` -> `HorizontalAlignment` (plus new `VerticalAlignment`); `Block::title` takes `Into<Line>`; `widgets::block::Position` -> `widgets::TitlePosition`; `List::highlight_symbol` takes `Into<Line>`; `WidgetRef` lost its blanket `Widget` impl (implement `Widget for &T`); `Flex::SpaceAround` changed meaning (old behaviour is `Flex::SpaceEvenly`); backend conversions are `FromCrossterm`/`IntoCrossterm` traits; the `Backend` trait needs an `Error` type and `clear_region`.
- Idioms: app state struct + `render(&self, frame)`; stateful widgets (`ListState`, `TableState`) hold scroll and selection; `Layout` with constraints computed per frame (cached); implement `Widget for &App` so rendering borrows.
- Async: Ratatui is not async. With tokio use crossterm's `event-stream` feature and `tokio::select!` over `EventStream`, a tick `interval` and an mpsc receiver; spawn I/O tasks; never `.await` I/O inside `draw`. If little is async, skip tokio.
- Input: act on `KeyEventKind::Press` only; handle `Event::Resize` (redraw); `Event::Paste` needs bracketed paste enabled.

## Textual 8 (Python)
- Versions: 6.0 (2025-08), 7.0 (2026-01), 8.0 (2026-02-16: `Select.BLANK` renamed `Select.NULL`, screens can be pushed to a non-active mode, 50 ms delay on screen switches), 8.2.7 kitty keyboard protocol improvements and `TEXTUAL_DISABLE_KITTY_KEY`, 8.2.8 (2026-06) latest (verified 2026-12). Python 3.9+.
- Architecture: `App` -> `Screen`s -> widgets; `compose()` yields widgets; TCSS files for styling (`CSS_PATH`); messages bubble up, handlers `on_<widget>_<message>`; `reactive` attributes trigger `watch_*` and refresh; bindings via `BINDINGS` with `action_*` methods.
- Concurrency: handlers run on the app's asyncio loop. Await async I/O (httpx `AsyncClient`) or use `@work` (async worker; `exclusive=True` cancels the previous run, good for search-as-you-type); blocking libraries go in `@work(thread=True)`, and UI updates from that thread go through `self.call_from_thread(...)`. Never `time.sleep`/`requests` in a handler.
- Markup: strings in `Static`, `Label`, `notify` are parsed as content markup; wrap user data in `Text(...)` or escape it, or `[red]` inside a file name restyles your UI.
- Large data: `DataTable` and `ListView`/`OptionList` for big lists; add rows in batches; `with self.batch_update():` around many DOM changes.
- Dev loop: `textual run --dev app.py` with `textual console` in another terminal (from `textual-dev`) for logs and `print` capture.
- Web: `textual serve` runs the same app in a browser; authenticate and limit sessions before exposing it.

## Bubble Tea v2 (Go)
- Module paths moved: `charm.land/bubbletea/v2` (v2.4.1, 2026-12), `charm.land/lipgloss/v2` (v2.1.1), `charm.land/bubbles/v2` (v2.2.2). v1 stays at `github.com/charmbracelet/bubbletea` (1.3.x patches). Do not mix v1 Bubbles with a v2 program.
- `View() string` -> `View() tea.View` (`tea.NewView(s)`); alt screen, mouse mode, focus reporting, bracketed paste, window title, cursor, colors, progress bar and keyboard enhancements are now `View` fields set declaratively. Removed: `tea.WithAltScreen`, `WithMouseCellMotion`, `WithMouseAllMotion`, `WithReportFocus`, `WithoutBracketedPaste`, `WithInputTTY`, `WithANSICompressor`, and the matching Enter/Exit/Enable/Disable commands.
- Keys: `tea.KeyMsg` is an interface; match `tea.KeyPressMsg` (and `tea.KeyReleaseMsg` with enhancements). `msg.Type` -> `msg.Code`, `msg.Runes` -> `msg.Text`, `msg.Alt` -> `msg.Mod.Contains(tea.ModAlt)`; `tea.KeyRune` and `tea.KeyCtrlC` removed (use `msg.String() == "ctrl+c"`); space stringifies as `"space"`.
- Paste: `tea.PasteMsg` (`Content`), `PasteStartMsg`, `PasteEndMsg`. Mouse: `MouseClickMsg`, `MouseReleaseMsg`, `MouseWheelMsg`, `MouseMotionMsg`, coordinates via `msg.Mouse()`; `MouseButtonLeft` -> `MouseLeft`.
- Renamed: `tea.Sequentially` -> `tea.Sequence`; `tea.WindowSize()` -> `tea.RequestWindowSize` (a Msg). `Start()` -> `Run()`.
- Testing helpers: `tea.WithWindowSize(w, h)`, `tea.WithColorProfile(p)` program options.
- Idioms: `Update` returns quickly; all I/O inside `tea.Cmd` closures; `tea.Batch` for parallel commands, `tea.Sequence` for ordered; `tea.Tick` for timers (never `time.Sleep`); goroutines outside the program talk to it with `p.Send(msg)`; `View` is pure; log with `tea.LogToFile` when `DEBUG` is set; debug with Delve headless (`dlv debug --headless --api-version=2 --listen=127.0.0.1:43000 .`).
- Components: embed Bubbles models (list, table, textinput, viewport, spinner, help/key) in your model and forward messages to them; key maps with `key.Binding` feed the `help` component, which gives you the help bar for free.

## Ink 7/8 (Node)
- Ink 7 (2026-04): Node 22+, React 19.2+; Backspace now sets `key.backspace` (was `key.delete`); plain Esc no longer sets `key.meta`; new `usePaste`, `useWindowSize`, `useBoxMetrics`, `useAnimation`, `alternateScreen` and `interactive` render options; 7.1 adds `suspendTerminal()` to hand the terminal to a child process (editors, pagers).
- Ink 8 (2026-10): React 19.3+; `stdout`/`stdin` typed as plain streams, so `stdout.columns` is gone from types: use `useWindowSize()`; `minWidth`/`maxWidth` numbers only; `useInput` no longer receives unknown control sequences (mouse, focus); new `contentOffsetX/Y` for scroll views with `overflow="hidden"`, `incrementalRendering` (writes only changed parts of lines).
- `render()` defaults: `exitOnCtrlC: true`, `patchConsole: true`, `maxFps: 30`, `incrementalRendering: false`, `alternateScreen: false`, `interactive` false in CI or when stdout is not a TTY, `isScreenReaderEnabled` from `INK_SCREEN_READER=true`.
- Idioms: `<Static items>` for append-only history (completed steps, logs) so it is written once; keep the dynamic part shorter than the terminal; `useApp().exit()` to quit; long work in async effects or outside React with state updates; `useFocus`/`useFocusManager` for tab order. Respect `NO_COLOR` via chalk/Ink's color handling.
- Ink 6 is still common in large apps (some pin forks of 6.x): there `useWindowSize` does not exist, so read `useStdout().stdout.columns` and re-render on the stream's `resize` event; check the installed major before applying Ink 7/8 advice.
- When to leave Ink: thousands of rows updating at high rates or pixel-tight layouts; Ink re-renders React trees and serialises the frame.

## curses, prompt_toolkit, urwid, tview, blessed
- curses: always `curses.wrapper(main)` (restores on exceptions); `stdscr.keypad(True)`; use `get_wch()` for Unicode input; call `locale.setlocale(locale.LC_ALL, "")` first or UTF-8 breaks; windows-curses on Windows.
- prompt_toolkit 3.0.53: async-native `PromptSession`, completion, history, key bindings; full-screen `Application` is possible, but Textual is the better full-screen choice today.
- urwid 5.4: mature, still released; fine for existing apps, less ergonomic than Textual for new ones.
- tview 0.42 (tcell v2): `app.QueueUpdateDraw(func(){...})` from goroutines; never touch primitives from other goroutines directly. tcell v3 exists (3.6) but tview targets v2: check before mixing.
- blessed (Node) 0.1.81 (last release 2015) is unmaintained; neo-blessed 0.2 is a fork with little activity. New Node TUIs: Ink. Note that "blessed" in Python is a different, maintained library (terminal capabilities, 1.53).

## Sources
- https://ratatui.rs/highlights/v030/
- https://docs.rs/ratatui/latest/ratatui/fn.init.html
- https://ratatui.rs/faq/
- https://raw.githubusercontent.com/Textualize/textual/main/CHANGELOG.md
- https://github.com/charmbracelet/bubbletea/blob/main/UPGRADE_GUIDE_V2.md
- https://github.com/charmbracelet/bubbletea (README: logging, Delve)
- https://github.com/vadimdemedes/ink/releases
- https://github.com/vadimdemedes/ink (render options, `<Static>`)
- Registries read 2026-12-19: crates.io, PyPI, proxy.golang.org, npm
