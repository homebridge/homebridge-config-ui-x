import process from 'node:process'

import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      include: ['src/**/*.ts'],
      // A few points under where the whole suite is now (74% of statements, 71% of branches, 82% of functions),
      // so a large drop fails `npm run test-coverage` and with it the release. A run of one file with --coverage
      // is under these too: leave --coverage off for that
      thresholds: {
        statements: 69,
        branches: 65,
        functions: 76,
        lines: 69,
      },
    },
    fileParallelism: false,
    // GitHub's shared runners (macOS above all) can be several times slower than a local machine,
    // so CI allows each test and hook 30s instead of failing a release on a slow runner
    testTimeout: process.env.CI ? 30_000 : 10_000,
    hookTimeout: process.env.CI ? 30_000 : 10_000,
    // Vitest otherwise adds a large, mostly identical job summary to every
    // operating-system/Node.js combination in the release matrix. Keep GitHub
    // failure annotations, but leave the workflow-level summary concise.
    reporters: process.env.GITHUB_ACTIONS === 'true'
      ? [
          'default',
          [
            'github-actions',
            {
              jobSummary: { enabled: false },
            },
          ],
        ]
      : ['default'],
    // Snapshot/restore test/.homebridge around the run - the specs write mock
    // fixtures into it, and it is the same directory `npm run watch` uses
    globalSetup: ['./test/global-setup.ts'],
    // Every connection to another machine fails at once: a test must not depend on npm, GitHub or the local network
    setupFiles: ['./test/no-network.setup.ts'],
    include: ['test/**/*.e2e-spec.ts'],
  },
  plugins: [
    // This is required to build the test files with SWC
    swc.vite({
      // Explicitly set the module type to avoid inheriting this value from a `.swcrc` config file
      module: {
        type: 'es6',
      },
    }),
  ],
})
