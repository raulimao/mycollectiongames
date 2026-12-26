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

module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 30000,
  fullyParallel: true,
  reporter: [['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:5500',
    trace: 'on-first-retry',
  },
  // O Playwright sobe o servidor Python automaticamente antes de rodar os testes
  webServer: {
    command: resolveServerCommand(),
    url: 'http://localhost:5500/health',
    reuseExistingServer: true,
  },
});
