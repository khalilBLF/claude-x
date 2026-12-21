// Shared "get me a running app" helper for visual.mjs and load.mjs: a live --base URL, or start the project's
// server like smoke does. Returns { base, stop, verdict? } where verdict is set when the app could not be reached.
import { detectServerCmd, startServer, verdict, NOT_RUN, FAIL } from './_lib.mjs';

export async function openApp({ root, base, prod = true, cmd, logName = 'app-server' }) {
  if (base) {
    const b = String(base).replace(/\/+$/, '');
    try { await fetch(b + '/', { signal: AbortSignal.timeout(30_000), redirect: 'manual' }); }
    catch (e) { return { base: b, stop: () => {}, verdict: verdict(NOT_RUN, 'unavailable', `${b} is not reachable (${String(e.cause?.code || e.message).slice(0, 80)})`) }; }
    return { base: b, stop: () => {} };
  }
  const line = cmd || detectServerCmd(root, { prod });
  if (!line) return { base: null, stop: () => {}, verdict: verdict(NOT_RUN, 'unavailable', 'no start command found (add a "start" script, pass --cmd "...", or --base URL)') };
  const srv = await startServer({ root, cmd: line, logName });
  if (!srv.base) {
    srv.stop();
    return { base: null, stop: () => {}, verdict: srv.exited === 127 ? verdict(NOT_RUN, 'unavailable', `"${line}": command not found`) : verdict(FAIL, null, `server did not start ("${line}"; log ${srv.logFile})`) };
  }
  return { base: srv.base, stop: () => srv.stop(), srv };
}
