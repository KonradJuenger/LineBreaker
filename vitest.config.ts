import { defineConfig } from 'vitest/config';
// Live tests share Affinity's active document/selection and must be serialized.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 30000, fileParallelism: process.env.FLATTERWERK_LIVE !== '1' } });
