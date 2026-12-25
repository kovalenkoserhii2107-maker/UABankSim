import { defineConfig } from 'vitest/config';

// Тести ганяють вихідний TypeScript, а не збірку: зібрати й забути не вийде.
const source = (name: string): string => new URL(`./packages/${name}/src/index.ts`, import.meta.url).pathname;

export default defineConfig({
  resolve: {
    alias: {
      '@uabanksim/core': source('core'),
      '@uabanksim/data': source('data'),
      '@uabanksim/modules': source('modules'),
    },
  },
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'], testTimeout: 30_000 },
});
