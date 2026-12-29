// The real dependencies of the setup scripts: processes, files and prompts in Node.
// Thin and deliberately without logic of its own; the tests use mocks instead (install-run.mjs).

import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { isAbsolute, win32 } from 'node:path';

// Arguments to a process on Windows go through a shell (supabase.cmd, npx.cmd); refuse characters
// the shell interprets. The configuration is already validated, but this is the last barrier.
const WIN_UNSAFE = /[&|<>^"%\r\n]/;

// Windows runs .cmd files (supabase, npx, vercel) through a shell, which splits unquoted arguments
// at spaces. So quote the command and every argument (characters the shell interprets are refused above).
export const quoteWinArg = (a) => `"${String(a)}"`;
export const buildWinCommand = (cmd, args) => [cmd, ...args].map(quoteWinArg).join(' ');
// Real .exe files (an absolute path, like node, or git) run without a shell
export const needsShell = (cmd, win) => win && !(isAbsolute(cmd) || win32.isAbsolute(cmd) || cmd === 'git');

export function exec(cmd, args, { cwd, env } = {}) {
  return new Promise((resolve) => {
    const win = process.platform === 'win32';
    if (win && args.some((a) => WIN_UNSAFE.test(a))) {
      resolve({ code: 2, stdout: '', stderr: 'An argument contains characters that are not allowed on Windows.' });
      return;
    }
    let child;
    try {
      const shell = needsShell(cmd, win);
      child = shell
        ? spawn(buildWinCommand(cmd, args), [], { cwd, env: env ?? process.env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn(cmd, args, { cwd, env: env ?? process.env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: 127, stdout: '', stderr: String(e.message) });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => resolve({ code: 127, stdout, stderr: `${stderr}${e.message}` }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export const fsx = { existsSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, chmodSync };

// Asks on stderr so stdout stays clean. secret: the characters are not shown while typing.
// A visible question goes through rl.question itself: written beside it, readline's terminal
// handling clears the line and the question disappears (seen in teardown.command, Dec 2026).
export function createAsk() {
  return (question, { secret = false, fallback } = {}) =>
    new Promise((resolve) => {
      const prompt = `${question}${fallback ? ` [${fallback}]` : ''}: `;
      if (!secret) {
        const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: Boolean(process.stdin.isTTY) });
        rl.question(prompt, (answer) => {
          rl.close();
          resolve(answer);
        });
        return;
      }
      // Swallows readline's echo, so the typed or pasted secret never shows
      const muted = new Writable({ write(_chunk, _enc, cb) { cb(); } });
      const rl = createInterface({ input: process.stdin, output: muted, terminal: Boolean(process.stdin.isTTY) });
      process.stderr.write(prompt);
      rl.question('', (answer) => {
        rl.close();
        process.stderr.write('\n');
        resolve(answer);
      });
    });
}

export function realDeps({ cwd, log = (m) => console.log(m) } = {}) {
  return {
    cwd,
    log,
    exec,
    fsx,
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    tmpdir: tmpdir(),
    randomBytes,
    nodeVersion: process.version,
    nodeExecutable: process.execPath,
  };
}
