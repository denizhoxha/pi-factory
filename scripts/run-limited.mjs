// Runs a command with a time limit that holds for everything it started. `node --test` runs each test file in a process
// of its own: killing only `node --test` leaves a test that loops for ever running. So the command gets its own process
// group, and at the limit the whole group is killed. Resolves with the exit code; a run that was killed gives 124.
import { spawn } from "node:child_process";

export function runLimited(cmd, args, opts = {}, limitMs = 60_000) {
  return new Promise((done) => {
    const p = spawn(cmd, args, { stdio: "ignore", ...opts, detached: true });
    let late = false;
    const killAll = () => { try { process.kill(-p.pid, "SIGKILL"); } catch { try { p.kill("SIGKILL"); } catch { /* gone */ } } };
    const t = setTimeout(() => { late = true; killAll(); }, limitMs);
    p.on("error", () => { clearTimeout(t); done(127); });
    // A test file may outlive `node --test` when that one dies first: nothing of the group stays behind either way.
    p.on("close", (code) => { clearTimeout(t); killAll(); done(late ? 124 : code ?? 1); });
  });
}
