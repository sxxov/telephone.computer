export const AUTH_TEST_ENV = {
  TENANT_DB_PROVIDER: "file",
  AUTH_BASE_URL: "https://127.0.0.1:443",
  AUTH_SECRET: "synthetic-auth-secret-for-local-tests-only",
  // The client ids the fake providers (fake-provider.ts) issue tokens to.
  APPLE_CLIENT_IDS: "computer.telephone.messenger",
  GOOGLE_CLIENT_IDS: "synthetic-google-client.apps.googleusercontent.com",
  OPENAI_API_KEY: "synthetic-openai-key",
} as const;
