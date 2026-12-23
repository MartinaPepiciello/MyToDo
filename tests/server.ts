// Starts the real server (wrangler dev) on a throwaway database for the tests that need one.
import { spawn, execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function startServer(port: number, extra: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'mytodo-'));
  const p = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', dir, '--show-interactive-dev-session=false', ...extra], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = ''; p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d);
  const url = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(url + '/api/hello')).ok) break; } catch { /* not up yet */ }
    if (i > 200 || p.exitCode != null) { stop(); throw new Error('server did not start\n' + log); }
    await new Promise(r => setTimeout(r, 200));
  }
  function stop() {
    if (p.exitCode == null) { if (process.platform === 'win32') try { execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: 'ignore' }); } catch { /* gone */ } else p.kill(); }
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp folder */ }
  }
  return { url, stop, log: () => log };
}
