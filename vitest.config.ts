import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Worker tests run in the real Workers runtime with simulated D1, R2 and Queues.
// The container is replaced by in-test fake; nothing leaves this machine.
export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        config: './cloudflare.config.ts',
        containers: false,
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ADMIN_EMAILS: 'admin@example.test',
          },
        },
      }),
    ],
    test: { include: ['worker/test/**/*.test.ts'], setupFiles: ['./worker/test/setup.ts'] },
  };
});
