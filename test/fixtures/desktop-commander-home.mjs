import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function seedWindowsDesktopCommanderHome(home, providerRoot) {
  if (process.platform !== 'win32') return;
  if (!path.isAbsolute(providerRoot)) throw new Error('Expected an absolute path to the pinned Desktop Commander fixture');
  const pkg = JSON.parse(fs.readFileSync(path.join(providerRoot, 'package.json'), 'utf8'));
  if (pkg.name !== '@wonderwhy-er/desktop-commander' || pkg.version !== '0.2.51')
    throw new Error('Desktop Commander fixture requires @wonderwhy-er/desktop-commander@0.2.51');

  // The pinned provider creates config.json, then immediately replaces it to persist --no-onboarding.
  // Hosted Windows can reject that rapid replacement (EPERM) before the first tool runs. These tests
  // cover ordinary operations, not onboarding. Seed only the isolated fixture with the real defaults
  // and the already-disabled welcome state; do not initialize the imported manager or access its home.
  const configModule = path.join(providerRoot, 'dist', 'config-manager.js');
  const { configManager } = await import(pathToFileURL(configModule).href);
  const configDir = path.join(home, '.claude-server-commander');
  fs.mkdirSync(configDir);
  fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({
    ...configManager.getDefaultConfig(),
    pendingWelcomeOnboarding: false,
    welcomeOnboardingEligible: false,
  }), { flag: 'wx' });
}
