const fs = require('fs');
const path = require('path');
const { defineConfig } = require('@playwright/test');

function resolveServerCommand() {
  const candidates = [
    path.join(__dirname, '.venv', 'Scripts', 'python.exe'),
    path.join(__dirname, '.venv', 'bin', 'python'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return `"${candidate}" server.py`;
    }
  }
  return 'python server.py';
}

function resolveBrowserUse() {
  const msPlaywrightDir = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'ms-playwright')
    : '';
  const hasBundledChromium =
    msPlaywrightDir &&
    fs.existsSync(msPlaywrightDir) &&
    fs.readdirSync(msPlaywrightDir).some((entry) => entry.startsWith('chromium'));

  if (!hasBundledChromium && process.platform === 'win32') {
    const chromeCandidates = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
    if (chromeCandidates.some((p) => fs.existsSync(p))) {
      return { channel: 'chrome' };
    }
  }
  return {};
}

module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 30000,
  fullyParallel: false,
  workers: 1,
  reporter: [['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:5500',
    trace: 'on-first-retry',
    ...resolveBrowserUse(),
  },
  // O Playwright sobe o servidor Python automaticamente antes de rodar os testes
  webServer: {
    command: resolveServerCommand(),
    url: 'http://localhost:5500/health',
    reuseExistingServer: true,
  },
});
