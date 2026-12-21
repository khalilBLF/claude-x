# Mobile: Expo (verified 2026-12-21 on npm and docs.expo.dev: expo 58.1.4, create-expo-app 5.0.0, expo-router 58.1.1)

## Scaffold
`node .claude/ultron/q.mjs npx create-expo-app@latest app --yes` (templates: `--template default|blank|blank-typescript|tabs|bare-minimum`), then work inside `app/`.
It generates AGENTS.md and, when Claude Code is installed, a `.claude/settings.json` enabling Expo's skills plugin (`--no-agents-md` skips both): init.mjs merges with it. Expo's own AGENTS.md says, and it is right:
- Expo ships breaking changes every SDK. Read the `expo` major in package.json, then the versioned docs `https://docs.expo.dev/versions/v<major>.0.0/` and `https://docs.expo.dev/llms.txt`; never answer from memory.
- Install native packages with `npx expo install <pkg>` (picks SDK-compatible versions), never plain `npm i`.
- `npx expo lint`, `npx tsc --noEmit`, `npx expo-doctor` to diagnose dependency and config issues.

## Building it right
- expo-router: file-based routes in `src/app/` (or `app/`), layouts with `_layout.tsx`, typed routes.
- RTL: `I18nManager.allowRTL(true)`; test both directions; logical styles (`marginStart`, `paddingEnd`).
- Offline-first only when the product needs it; otherwise clear network-error states with retry.
- Secrets never in the app bundle: anything shipped to the device is public. API keys stay on your server.
- Permissions: explain why before asking; the app must still work when the user says no.
- iOS store rules (App Review Guidelines, checked 2026-12): account creation requires in-app account deletion (5.1.1(v)); push carries no sensitive data and marketing push needs in-app opt-in (4.5.4); a third-party social login used for the primary account needs an equivalent option that limits data to name and email and lets users hide their email (4.8; Sign in with Apple meets it). See checks.md B18.

## Verification
- gate: `tsc --noEmit` and `expo lint` (add `"typecheck"` and `"lint"` scripts), unit tests with jest-expo if configured.
- Web preview for smoke/flow: `smoke.mjs --cmd "npx expo start --web --port $PORT"` gives a quick check of screens in a browser (verify the flag with `npx expo start --help`); real-device behavior (gestures, permissions, notifications) is "manual", never "passed".
- Builds and store submission: EAS (`eas build`, `eas submit`); store credentials stay with the user.

## Acceptance on a device (mobile.mjs + Maestro)
- Web parts of an Expo app (expo-router web) are tested like any site with `flow.mjs` and `smoke.mjs`.
- Native screens: mark features with `"platforms": ["mobile"]` and write steps with visible text or `testid:` (React Native `testID`); `mobile.mjs` translates them to Maestro flows in `.maestro/ultron/` and runs them when the Maestro CLI and a booted simulator/emulator with the app installed are available. Set `mobile.appId` (or `android.package` / `ios.bundleIdentifier` in app.json) and `mobile.scheme` for deep links (`goto /x`).
- Without Maestro or a device the verdict is NOT_RUN(unavailable) with the flows generated; never report a mobile feature as verified from web flows alone. Browser-only steps (css:, storage, dialogs, HTTP) are refused for mobile features, not skipped.
- Cloud sandboxes have no emulator: build with EAS, then run the generated flows locally or in a device cloud (Maestro Cloud, EAS Workflows) when the user asks.
