import { expect, test } from '@playwright/test';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

test('switch the GitHub default between named accounts and restore the original token', async ({
  page,
}, testInfo) => {
  const path = join(process.env.ACC_TEST_DIR!, 'remote.json');
  const settings = {
    github: true,
    githubOwners: ['default', 'example'],
    githubNames: [
      { owner: 'default', name: 'Team' },
      { owner: null, name: 'Personal' },
    ],
    azure: false,
    vercel: false,
    endpoints: [],
  };
  writeFileSync(path, JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
  try {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const panel = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Connections' }) })
      .last();
    const badge = panel.getByText('Default', { exact: true });
    const readSettings = () => JSON.parse(readFileSync(path, 'utf8'));
    await page.goto('/');
    await button('Settings').click();
    await button('Manage Team · @default').click();
    await panel.screenshot({ path: testInfo.outputPath('make-default.png') });
    await button('Make default').click();
    await expect(button('Close Team · @default')).toBeFocused();
    await expect(button('Manage Personal · Original token')).toBeVisible();
    await expect(badge).toHaveCount(1);
    expect(readSettings()).toEqual({ ...settings, githubDefaultOwner: 'default' });
    await page.reload();
    await button('Settings').click();
    await expect(button('Manage Personal · Original token')).toBeVisible();
    await button('Manage Team · @default').click();
    await expect(button('Make default')).toHaveCount(0);
    await button('Manage @example').click();
    await button('Make default').press('Enter');
    await expect(button('Close @example')).toBeFocused();
    expect(readSettings()).toEqual({ ...settings, githubDefaultOwner: 'example' });
    await page.setViewportSize({ width: 360, height: 800 });
    await button('Manage Personal · Original token').click();
    const input = page.getByRole('textbox', { name: 'Display name' });
    await input.fill('Unsaved edit');
    await panel.screenshot({ path: testInfo.outputPath('restore-default-mobile.png') });
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await button('Make default').click();
    await expect(button('Close Personal · Default token')).toBeFocused();
    await expect(input).toHaveValue('Unsaved edit');
    await expect(badge).toHaveCount(1);
    expect(readSettings()).toEqual(settings);
  } finally {
    unlinkSync(path);
  }
});

test('rename GitHub connections locally, reload, and restore the default label', async ({
  page,
}, testInfo) => {
  // Exercise the real Next route with metadata only, in the Playwright server's
  // isolated data directory. No repository is configured for remote checks.
  const path = join(process.env.ACC_TEST_DIR!, 'remote.json');
  const settings = {
    github: true,
    githubOwners: ['default', 'example'],
    azure: false,
    vercel: false,
    endpoints: [],
  };
  writeFileSync(path, JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
  try {
    await page.goto('/');
    const open = () => page.getByRole('button', { name: 'Settings', exact: true }).click();
    await open();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const input = page.getByRole('textbox', { name: 'Display name' });
    await button('Manage @default').click();
    await input.fill('Team');
    await input.press('Enter');
    await expect(button('Close Team · @default')).toBeVisible();
    await expect(page.getByText('pnpm remote setup github default')).toBeVisible();
    await button('Manage Default token').click();
    await input.fill('  Personal  ');
    await button('Save name').click();
    await expect(button('Close Personal · Default token')).toBeVisible();
    await expect(page.getByText('pnpm remote setup github', { exact: true })).toBeVisible();
    await page.reload();
    await open();
    await expect(button('Manage Team · @default')).toBeVisible();
    await expect(button('Manage @example')).toBeVisible();
    await button('Manage Personal · Default token').click();
    await expect(input).toHaveValue('Personal');
    const panel = page.locator('section').filter({ has: input }).last();
    await panel.screenshot({ path: testInfo.outputPath('rename.png') });
    await page.setViewportSize({ width: 360, height: 800 });
    await input.fill('');
    await button('Save name').click();
    await expect(page.getByText('Original name restored.')).toBeVisible();
    await expect(button('Close Default token')).toBeVisible();
    await expect(button('Manage Team · @default')).toBeVisible();
    await expect(page.getByText('Personal', { exact: true })).toHaveCount(0);
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.screenshot({ path: testInfo.outputPath('rename-mobile.png') });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      ...settings,
      githubNames: [{ owner: 'default', name: 'Team' }],
    });
  } finally {
    unlinkSync(path);
  }
});

test('manage Azure DevOps and Vercel accounts independently and persist their names and defaults', async ({
  page,
}, testInfo) => {
  const path = join(process.env.ACC_TEST_DIR!, 'remote.json');
  const settings = {
    github: false,
    githubOwners: ['example'],
    githubDefaultOwner: 'example',
    azure: true,
    azureOwners: ['org'],
    vercel: true,
    vercelOwners: ['team_Example'],
    endpoints: [],
  };
  writeFileSync(path, JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
  try {
    const open = () => page.getByRole('button', { name: 'Settings', exact: true }).click();
    const azure = page.getByRole('group', { name: 'Azure DevOps', exact: true });
    const vercel = page.getByRole('group', { name: 'Vercel', exact: true });
    const panel = page.locator('section').filter({ has: azure }).last();
    await page.goto('/');
    await open();
    await azure.getByRole('button', { name: 'Add organization' }).click();
    const org = azure.getByRole('textbox', { name: 'Azure DevOps organization' });
    await org.fill('ORG');
    await expect(azure.getByRole('alert')).toContainText('already configured');
    await org.fill('Studio-North');
    await expect(azure.getByText('pnpm remote setup azure studio-north')).toBeVisible();
    await vercel.getByRole('button', { name: 'Add account' }).click();
    await vercel.getByRole('textbox', { name: 'Vercel team ID or account key' }).fill('team_North');
    await expect(vercel.getByText('pnpm remote setup vercel team_North')).toBeVisible();
    await panel.screenshot({ path: testInfo.outputPath('provider-add.png') });

    await azure.getByRole('button', { name: 'Manage Azure DevOps org' }).click();
    const name = azure.getByRole('textbox', { name: 'Display name' });
    await name.fill('  Studio  ');
    await name.press('Enter');
    await expect(
      azure.getByRole('button', { name: 'Close Azure DevOps Studio · org' }),
    ).toBeVisible();
    await azure.getByRole('button', { name: 'Make default' }).click();
    await expect(
      azure.getByRole('button', { name: 'Close Azure DevOps Studio · org' }),
    ).toBeFocused();
    await vercel.getByRole('button', { name: 'Manage Vercel Original token' }).click();
    await vercel.getByRole('textbox', { name: 'Display name' }).fill('Personal');
    await vercel.getByRole('button', { name: 'Save name' }).click();
    await expect(
      vercel.getByRole('button', { name: 'Close Vercel Personal · Original token' }),
    ).toBeVisible();
    await vercel.getByRole('button', { name: 'Manage Vercel team_Example' }).click();
    await vercel.getByRole('button', { name: 'Make default' }).click();
    await expect(vercel.getByRole('button', { name: 'Close Vercel team_Example' })).toBeFocused();
    await expect(vercel.getByText('pnpm remote remove vercel team_Example')).toBeVisible();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      ...settings,
      azureNames: [{ owner: 'org', name: 'Studio' }],
      azureDefaultOwner: 'org',
      vercelNames: [{ owner: null, name: 'Personal' }],
      vercelDefaultOwner: 'team_Example',
    });

    await page.reload();
    await open();
    await expect(
      azure.getByRole('button', { name: 'Manage Azure DevOps Studio · org' }),
    ).toBeVisible();
    await expect(
      vercel.getByRole('button', { name: 'Manage Vercel Personal · Original token' }),
    ).toBeVisible();
    for (const provider of [azure, vercel]) {
      await expect(provider.getByText('Default', { exact: true })).toHaveCount(1);
    }
    await panel.screenshot({ path: testInfo.outputPath('provider-defaults.png') });
    await page.setViewportSize({ width: 360, height: 800 });
    await vercel.getByRole('button', { name: 'Manage Vercel Personal · Original token' }).click();
    await expect(vercel.getByRole('textbox', { name: 'Display name' })).toHaveValue('Personal');
    await expect(vercel.getByRole('button', { name: 'Make default' })).toBeVisible();
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await vercel.screenshot({ path: testInfo.outputPath('vercel-manage-mobile.png') });
  } finally {
    unlinkSync(path);
  }
});
