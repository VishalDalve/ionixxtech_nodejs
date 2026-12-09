/** End-to-end (HTTP level) test configuration. Specs live in `test/*.e2e-spec.ts`. */
module.exports = {
  rootDir: '..',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testRegex: 'test/.*\\.e2e-spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: false }] },
  testTimeout: 20000,
  // @fastify/middie (loaded by Nest's Fastify adapter) pulls in path-to-regexp v9, which is
  // ESM-only and cannot be required by Jest's CommonJS sandbox. The root-level v8 is CommonJS.
  // This only affects test loading: the app does not use Nest middleware, and runtime uses Node's
  // native require(esm).
  moduleNameMapper: { '^path-to-regexp$': '<rootDir>/node_modules/path-to-regexp' },
};
