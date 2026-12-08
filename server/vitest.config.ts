import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['test/**/*.test.ts'],
        env: { LOG_LEVEL: 'error', NODE_ENV: 'test' },
        testTimeout: 10000,
    },
});
