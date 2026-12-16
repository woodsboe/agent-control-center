import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = 'http://127.0.0.1:4129';
const root = process.env.ACC_TEST_DIR ?? mkdtempSync(join(tmpdir(), 'acc-playwright-'));
process.env.ACC_TEST_DIR = root;
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  fullyParallel: false,
  webServer: {
    command: 'node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 4129',
    url,
    reuseExistingServer: false,
    env: { ACC_DATA_DIR: root, CODEX_HOME: join(root, 'codex') },
  },
  use: {
    baseURL: url,
    channel: process.env.PW_CHANNEL,
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
  },
});
