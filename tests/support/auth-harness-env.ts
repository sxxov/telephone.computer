export const AUTH_TEST_ENV = {
  TENANT_DB_PROVIDER: "file",
  AUTH_BASE_URL: "https://127.0.0.1:443",
  AUTH_SECRET: "synthetic-auth-secret-for-local-tests-only",
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "465",
  SMTP_TLS_MODE: "implicit_tls",
  SMTP_USER: "synthetic-user",
  SMTP_PASSWORD: "synthetic-password",
  AUTH_EMAIL_FROM: "auth@example.test",
  OPENAI_API_KEY: "synthetic-openai-key",
} as const;
