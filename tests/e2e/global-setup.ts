import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';

const PREVIEW_URL = 'http://127.0.0.1:4173';
const READY_TIMEOUT_MS = 15_000;

async function isServerReady(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerReady(url)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Vite preview server at ${url}`);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolveStop) => {
    const forceTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited
      }
      resolveStop();
    }, 3000);

    child.once('exit', () => {
      clearTimeout(forceTimer);
      resolveStop();
    });

    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(forceTimer);
      resolveStop();
    }
  });
}

export default async function globalSetup() {
  if (!process.env.CI && (await isServerReady(PREVIEW_URL))) {
    return async () => {};
  }

  const viteBin = resolve(process.cwd(), 'node_modules/vite/bin/vite.js');
  const child = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
    {
      stdio: 'ignore',
      shell: false,
      windowsHide: true,
    }
  );

  try {
    await waitForServer(PREVIEW_URL, READY_TIMEOUT_MS);
  } catch (err) {
    await stopChild(child);
    throw err;
  }

  return async () => {
    await stopChild(child);
  };
}
