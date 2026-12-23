import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export const AZURITE_PORT = 10099;

const isUp = () =>
  new Promise<boolean>((resolve) => {
    const socket = connect(AZURITE_PORT, '127.0.0.1');
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });

/** Runs Azurite, Microsoft's local Azure Blob Storage emulator, for the length of the test run. */
export default async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'azurite-'));
  const azurite = spawn('node_modules/.bin/azurite-blob', ['--silent', '--disableTelemetry', '--skipApiVersionCheck', '--blobPort', String(AZURITE_PORT), '--location', dir]);
  for (let i = 0; !(await isUp()); i++) {
    if (i > 100) throw new Error('Azurite did not start');
    await wait(100);
  }
  return () => {
    azurite.kill();
    rmSync(dir, { recursive: true, force: true });
  };
}
