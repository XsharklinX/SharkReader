const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
    testDir: './e2e',
    timeout: 45000,
    workers: 1,
    retries: 0,
    reporter: [['list']],
});
