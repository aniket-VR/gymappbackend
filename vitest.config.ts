import { config as loadDotenv } from 'dotenv';
import { defineConfig } from 'vitest/config';

// Lets a developer keep TEST_DATABASE_URL in their untracked .env file.
loadDotenv({ quiet: true });

// Deliberately unreachable (port 1), so the real-database tests skip instead of ever connecting to
// a development database by accident.
const UNREACHABLE_DATABASE_URL = 'postgresql://unset:unset@127.0.0.1:1/test_database_not_set_test';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Applies migrations to TEST_DATABASE_URL (only if its name ends in "_test").
    globalSetup: ['tests/setup/global-setup.ts'],
    // Tests NEVER read the development DATABASE_URL, so they cannot touch development data.
    // They use TEST_DATABASE_URL when set; otherwise the unreachable URL above, in which case
    // tests that need a real database skip themselves.
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: '3000',
      DATABASE_URL: process.env['TEST_DATABASE_URL'] ?? UNREACHABLE_DATABASE_URL,
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123456789',
      JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef012345678',
      CHECK_IN_CODE_SECRET: 'test-check-in-code-secret-0123456789abcdef01',
      FRONTEND_ORIGINS: 'http://localhost:3000,http://localhost:5173',
      RATE_LIMIT_MAX: '1000',
      AUTH_RATE_LIMIT_MAX: '1000',
      EMAIL_RATE_LIMIT_MAX: '1000',
      // Minimum cost keeps the suite fast; production enforces at least 12.
      BCRYPT_ROUNDS: '4',
      API_DOCS_ENABLED: 'true',
      TRUST_PROXY: '0',
    },
    // Test files share one database, so run them one at a time.
    fileParallelism: false,
  },
});
