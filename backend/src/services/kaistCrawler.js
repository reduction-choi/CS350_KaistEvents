import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { log } from '../lib/log.js';

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(SRC_DIR, 'kaist_sync.py');
const PYTHON = process.env.KAIST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const TIMEOUT_MS = Number(process.env.KAIST_SYNC_TIMEOUT_MS ?? 10 * 60_000);

/** True when the KAIST crawling account is configured (connection.py reads these names). */
export function crawlerConfigured() {
  return Boolean(process.env.KAIST_ID && process.env.KAIST_PASSWORD && process.env.OTP_EMAIL && process.env.OTP_EMAIL_PASSWORD);
}

/**
 * Runs src/kaist_sync.py (Python + Playwright) and resolves with its JSON result.
 * Progress lines from stderr are kept only to explain a failure; they never contain mail content.
 */
function runPythonCrawler(request) {
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON, ['-u', SCRIPT], {
      cwd: SRC_DIR,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    const stderrTail = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (!line.trim()) continue;
        stderrTail.push(line.slice(0, 300));
        if (stderrTail.length > 40) stderrTail.shift();
      }
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start the crawler (${PYTHON}): ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const line = stdout.split(/\r?\n/).find((l) => l.startsWith('@@RESULT@@ '));
      if (!line) {
        log('error', 'kaist_sync.no_result', { code, tail: stderrTail.slice(-8) });
        reject(new Error(`Crawler exited (code ${code}) without a result: ${stderrTail.slice(-3).join(' | ')}`.slice(0, 900)));
        return;
      }
      try {
        resolve(JSON.parse(line.slice('@@RESULT@@ '.length)));
      } catch (error) {
        reject(new Error(`Crawler returned invalid JSON: ${error.message}`));
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

let crawler = runPythonCrawler;
export const runCrawler = (request) => crawler(request);
/** Test hook: replace the crawler with a fake (null restores the Python one). */
export function setCrawler(fn) {
  crawler = fn ?? runPythonCrawler;
}
