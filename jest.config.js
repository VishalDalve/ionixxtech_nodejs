/**
 * Main test configuration: `npm test` runs BOTH the unit specs (next to the code, `*.spec.ts`)
 * and the HTTP-level specs (`test/*.e2e-spec.ts`), so the coverage report reflects everything.
 * `npm run test:e2e` runs only the HTTP-level specs (see test/jest-e2e.config.js).
 *
 * Coverage thresholds act as a quality gate: `npm run test:cov` fails below them.
 */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testRegex: '(src/.*\\.spec\\.ts|test/.*\\.e2e-spec\\.ts)$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: false }] },
  // @fastify/middie (loaded by Nest's Fastify adapter) pulls in path-to-regexp v9, which is
  // ESM-only and cannot be required by Jest's CommonJS sandbox. The root-level v8 is CommonJS.
  // Test loading only: the app uses no Nest middleware, and runtime uses Node's native require(esm).
  moduleNameMapper: { '^path-to-regexp$': '<rootDir>/node_modules/path-to-regexp' },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.spec.ts',
    '!src/**/*.fixture.ts',
    '!src/main.ts',
    '!src/**/*.module.ts',
  ],
  coverageDirectory: 'coverage',
  coverageThreshold: {
    global: { statements: 90, branches: 80, functions: 90, lines: 90 },
  },
};
