# Terminal protocols, capabilities, width and RTL

> Read when: writing raw escape sequences, enabling mouse/paste/keyboard enhancements, detecting what a terminal supports, fixing flicker, aligning columns with emoji/CJK/Arabic, making Arabic readable in a terminal, or debugging behaviour that differs in tmux, SSH or Windows. Toolkit APIs: `frameworks.md`.

## Modes a TUI turns on (and must turn off)
| Mode | On / off | What it does | Notes |
|---|---|---|---|
| Alternate screen | `CSI ? 1049 h` / `l` | Separate buffer, scrollback untouched | Leaving it restores the user's screen; inline apps skip it |
| Cursor visible (DECTCEM) | `CSI ? 25 h` / `l` | Hide while drawing | Always show again on exit |
| Mouse tracking | `1000` clicks, `1002` button-motion, `1003` any-motion | Mouse reports | `1003` floods input on motion: enable only when hover matters |
| SGR mouse encoding | `CSI ? 1006 h` | Decimal coordinates, no 223-column limit | Always pair with a tracking mode |
| Focus events | `CSI ? 1004 h` | `CSI I` / `CSI O` on focus change | Pause animations when unfocused |
| Bracketed paste | `CSI ? 2004 h` | Paste arrives between `CSI 200~` and `CSI 201~` | Without it, pasted text with newlines runs as key presses |
| Synchronized output | `CSI ? 2026 h` ... `l` (BSU/ESU) | Terminal shows the finished frame only | Query: `CSI ? 2026 $ p` -> `CSI ? 2026 ; Ps $ y`, Ps 1/2 = supported, 0/4 or no reply = not |
| Grapheme clustering | DEC mode 2027 | Terminal and app agree that a grapheme cluster is one unit of width | Supported by few terminals; query before relying on it |
| Kitty keyboard | `CSI > flags u` push, `CSI < u` pop, `CSI ? u` query | Unambiguous keys, release/repeat events | See below |

Teardown is setup in reverse order (pop keyboard flags, disable paste, mouse, focus, show cursor, leave alt screen, cooked mode), done in a `finally`/`Drop`/panic hook/signal handler. Toolkits do this for you only when you use their entry point (`ratatui::run`, `tea.NewProgram(...).Run()`, `App.run()`, Ink `render`).

## Detecting capabilities
- Environment is a hint, not truth: `TERM`, `COLORTERM` (`truecolor`/`24bit`), `TERM_PROGRAM`, `NO_COLOR`. SSH does not forward `COLORTERM` unless `SendEnv`/`AcceptEnv` allow it, so truecolor often looks unsupported remotely.
- Query and fence: send the feature query, then a primary device attributes request (`CSI c`). Every terminal answers DA1; if its answer arrives before the feature's answer, the feature is unsupported. No reply at all within ~100-200 ms: treat as unsupported, never block startup longer.
- Queries share stdin with the user's typing: read replies through the toolkit's parser, not a separate `read()`, or keystrokes get eaten.
- Background color (light/dark) via OSC 11 query, with the same fence and timeout; default to a palette readable on both.

## Keyboard
Legacy encodings cannot tell apart: Tab/Ctrl-I, Enter/Ctrl-M, Backspace/Ctrl-H (terminal dependent), Esc/Alt-prefix (decided by a timeout), Shift with most keys, key release. The kitty keyboard protocol fixes this with progressive flags: 1 disambiguate escape codes, 2 report event types (press/repeat/release), 4 report alternate keys, 8 report all keys as escape codes, 16 report associated text.
- Minimum useful setup: push `CSI > 1 u` (disambiguate) after entering the alt screen and pop with `CSI < u` just before leaving it; the main and alternate screens keep separate flag stacks, and a pop that empties the stack resets all flags. Detect support with `CSI ? u` followed by DA1 (`CSI c`): DA1 answering first means no support.
- Implemented (kitty docs, checked 2026-12-21) in kitty, Ghostty, WezTerm, foot, Alacritty, iTerm2, Windows Terminal, Warp and rio; tmux is not on the list, so inside tmux expect legacy keys unless the user configured passthrough.
- Enable through the toolkit: crossterm `PushKeyboardEnhancementFlags` after `supports_keyboard_enhancement()`; Bubble Tea v2 `View.KeyboardEnhancements`; Textual detects it (set `TEXTUAL_DISABLE_KITTY_KEY` to debug without it, since 8.2.7); Ink `kittyKeyboard: { mode: 'auto' }`.
- Keep legacy fallbacks for every binding; many users run terminals or multiplexers without the protocol.
- Windows console input (crossterm WinAPI backend) always reports press and release: filter on press.
- tmux adds its own Esc delay: recommend `set -sg escape-time 10` (or lower) in your docs when your app uses Esc.

## Color
- Profiles: truecolor -> 256 -> 16 -> none. Pick colors by role (accent, muted, danger) and let the toolkit downsample (Lip Gloss/colorprofile, Rich/Textual, crossterm/ratatui `Color::Rgb` with your fallback).
- `NO_COLOR` set and non-empty: no color, but keep bold/underline/reverse for focus and selection so the UI stays usable.
- Never rely on color alone for state (error, selected, disabled): add a symbol or text.
- tmux: needs the RGB feature for the outer terminal (`terminal-features`), otherwise truecolor is quantised.

## Width and graphemes
| Text | Cells | Trap |
|---|---|---|
| ASCII, Latin, Arabic letters | 1 per character | Arabic diacritics (harakat) are combining: 0 |
| CJK ideographs, fullwidth forms | 2 | `len` says 1 |
| Emoji with emoji presentation | 2 | Text-presentation emoji are 1; VS16 (U+FE0F) changes width differently per terminal |
| ZWJ sequences (family, flags) | Terminal-dependent: 2 or the sum | Mode 2027 terminals cluster them; others split them |
| Tab | To next tab stop | Expand tabs yourself before measuring |
| Control chars, ESC sequences | 0 or garbage | Strip before measuring |

Use: Rust `unicode-width` 0.2 + `unicode-segmentation` 1.14; Go `rivo/uniseg` / `go-runewidth` 0.0.33 / `charmbracelet/x/ansi` for ANSI-aware width; Python `wcwidth` 0.9 (`wcswidth`) or Rich `cell_len`; JS `string-width` 9 (verified 2026-12). Truncate by grapheme to a width budget, append `…` (1 cell), never cut inside an escape sequence. Test fixtures should contain `é` (composed and decomposed), `🇩🇿`, `👩‍💻`, `漢字`, `مرحبا`, and a tab.

## Arabic and RTL in terminals
- A terminal is a grid of cells. Arabic needs shaping (joined contextual letter forms) and bidi reordering; most terminal emulators do neither consistently. The freedesktop "BiDi in terminal emulators" draft, implemented in VTE (GNOME Terminal and others), separates terminal-side reordering for plain output from app-side handling for full-screen apps. Others: assume left-to-right cells and unshaped letters.
- A full-screen TUI places every cell itself; if the terminal also reorders, the two fight. Results differ per terminal, so test in at least two (a VTE-based one and Windows Terminal or iTerm2) and look at screenshots, not at your source.
- Workable options:
  1. Short Arabic labels in their own fields, right-aligned by measured width, never mixed with Latin text on the same line inside one widget.
  2. Read-only display in non-bidi terminals: pre-shape and reorder for display only (`arabic-reshaper` 3.1 + `python-bidi` 0.6 in Python), keeping the logical string for search, copy and storage. Display text then contains presentation-form code points: copy/paste and screen readers get the wrong text, so label it as a visual aid.
  3. Arabic-first products for non-developers: ship a web or GUI front end (`../arabic-rtl-i18n/MODULE.md`); keep the TUI for operators.
- Input fields for Arabic in a TUI are fragile (cursor movement is logical, display is visual); prefer a single-line field with the caret at the end, or open `$EDITOR`.
- Numbers, dates and currency in Arabic UI: format with `Intl`/ICU as in `../arabic-rtl-i18n/MODULE.md`; Western digits are usually safest in terminals.

## Other sequences worth knowing
- Hyperlinks (OSC 8): `ESC ] 8 ; ; URL ST text ESC ] 8 ; ; ST`; unsupported terminals show the text only. Show the URL somewhere when the user focuses the link.
- Clipboard (OSC 52): `ESC ] 52 ; c ; <base64> ST` sets the clipboard, also over SSH; tmux needs `set-clipboard on`. Never request clipboard reads.
- Window title (OSC 0/2): restore or clear on exit; never put secrets or full paths with user names in it.
- Cursor shape (DECSCUSR, `CSI Ps SP q`): restore the default (`CSI 0 SP q`) on exit.

## Sanitizing untrusted text (TypeScript; same idea in any language)
```ts
// Remove ESC/CSI/OSC sequences and C0/C1 controls except \n and \t; optionally bidi overrides.
const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]{0,4096}(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
const CTRL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;   // strip for file names and URLs to stop spoofing
export const safe = (s: string, { bidi = false } = {}) =>
  (bidi ? s : s.replace(BIDI, '')).replace(ANSI, '').replace(CTRL, '');
```

## Platform quirks
- Windows Terminal and modern conhost process VT sequences; old conhost does not support many modes. Set UTF-8 output (`../cli-tools/terminal-and-process-io.md`).
- tmux/screen: `TERM` becomes `tmux-256color`/`screen-256color`; some sequences need passthrough; mouse and focus events need tmux options (`mouse on`, `focus-events on`).
- SSH: every byte crosses the network; diff rendering and avoiding full repaints matter more than CPU. Input echo appears only after a round trip, so never redraw the whole screen per keypress.
- Ctrl-Z: restore the terminal before stopping (SIGTSTP) and re-enter raw mode and alt screen on resume (SIGCONT), then force a full redraw.

## Sources
- https://github.com/contour-terminal/vt-extensions/blob/master/synchronized-output.md
- kitty keyboard protocol (flags, stacks, detection, implementations): https://sw.kovidgoyal.net/kitty/keyboard-protocol/ (read from the kitty repo docs source, 2026-12-21)
- https://blessed.readthedocs.io/en/latest/dec_modes.html (DEC mode numbers; Python blessed docs)
- https://terminal-wg.pages.freedesktop.org/bidi/ (BiDi in terminal emulators draft, VTE)
- https://raw.githubusercontent.com/Textualize/textual/main/CHANGELOG.md (kitty key protocol support, 8.2.7)
- https://github.com/vadimdemedes/ink (render options incl. `kittyKeyboard`)
- https://ratatui.rs/faq/ (Windows press/release)
- Registries read 2026-12-19 for width libraries and versions
