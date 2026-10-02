import type { SMTPConfig } from "./email.js";
import type { TursoProviderConfig } from "./turso.js";

export interface ControlConfig {
  databaseUrl: string;
  databaseAuthToken: string | undefined;
  baseURL: string;
  secret: string;
  port: number;
  smtp: SMTPConfig;
  turso: TursoProviderConfig;
  ingestRpcSecret: string;
}

export function readControlConfig(
  env: r<Record<string, string | undefined>>,
): ControlConfig {
  const required = (name: string): string => {
    const value = env[name];
    if (value === undefined || value.trim() === "") {
      throw new Error(`Missing ${name}`);
    }
    return value;
  };

  const databaseUrl = required("CONTROL_DATABASE_URL");
  let database: URL;
  try {
    database = new URL(databaseUrl);
  } catch {
    throw new Error("Invalid CONTROL_DATABASE_URL");
  }
  if (
    !["file:", "libsql:", "https:"].includes(database.protocol) ||
    database.username !== "" ||
    database.password !== "" ||
    database.search !== "" ||
    database.hash !== "" ||
    (database.protocol === "file:"
      ? database.host !== "" || !database.pathname.startsWith("/")
      : database.host === "")
  ) {
    throw new Error("Invalid CONTROL_DATABASE_URL");
  }
  const rawDatabaseAuthToken = env.CONTROL_DATABASE_AUTH_TOKEN;
  const databaseAuthToken =
    rawDatabaseAuthToken === "" ? undefined : rawDatabaseAuthToken;
  if (
    databaseAuthToken !== undefined &&
    databaseAuthToken.trim() !== databaseAuthToken
  ) {
    throw new Error("Invalid CONTROL_DATABASE_AUTH_TOKEN");
  }
  if (database.protocol !== "file:" && !databaseAuthToken) {
    throw new Error("Missing CONTROL_DATABASE_AUTH_TOKEN");
  }
  if (database.protocol === "file:" && databaseAuthToken) {
    throw new Error(
      "Local CONTROL_DATABASE_URL cannot use a remote auth token",
    );
  }

  const baseURL = required("AUTH_BASE_URL");
  let authURL: URL;
  try {
    authURL = new URL(baseURL);
  } catch {
    throw new Error("Invalid AUTH_BASE_URL");
  }
  if (
    (authURL.protocol !== "https:" &&
      !(
        authURL.protocol === "http:" &&
        (authURL.hostname === "localhost" || authURL.hostname === "127.0.0.1")
      )) ||
    authURL.username !== "" ||
    authURL.password !== "" ||
    authURL.pathname !== "/" ||
    authURL.search !== "" ||
    authURL.hash !== ""
  ) {
    throw new Error("Invalid AUTH_BASE_URL");
  }
  const secret = required("AUTH_SECRET");
  if (secret.length < 32) throw new Error("Invalid AUTH_SECRET");

  const ingestRpcSecret = required("INGEST_RPC_SECRET");
  if (
    ingestRpcSecret.length < 32 ||
    /[\r\n]/u.test(ingestRpcSecret) ||
    ingestRpcSecret === secret
  )
    throw new Error("Invalid INGEST_RPC_SECRET");
  const organization = required("TURSO_ORGANIZATION");
  const group = required("TURSO_GROUP");
  for (const slug of [organization, group]) {
    if (slug.length > 64 || !/^[a-z0-9-]+$/.test(slug) || slug.trim() !== slug)
      throw new Error("Invalid Turso provider scope");
  }
  const managementToken = required("TURSO_GROUP_API_TOKEN");
  if (
    managementToken.trim() !== managementToken ||
    /[\r\n]/u.test(managementToken)
  )
    throw new Error("Invalid TURSO_GROUP_API_TOKEN");

  const port = Number(required("PORT"));
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("Invalid PORT");
  }
  const smtpPort = Number(required("SMTP_PORT"));
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error("Invalid SMTP_PORT");
  }
  const mode = required("SMTP_TLS_MODE");
  if (mode !== "implicit_tls" && mode !== "starttls") {
    throw new Error("Invalid SMTP_TLS_MODE");
  }
  const host = required("SMTP_HOST");
  if (/\s|\/|@/.test(host)) throw new Error("Invalid SMTP_HOST");
  const from = required("AUTH_EMAIL_FROM");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(from)) {
    throw new Error("Invalid AUTH_EMAIL_FROM");
  }
  return {
    databaseUrl,
    databaseAuthToken,
    baseURL: authURL.origin,
    secret,
    port,
    ingestRpcSecret,
    turso: { organization, group, managementToken },
    smtp: {
      host,
      port: smtpPort,
      mode,
      user: required("SMTP_USER"),
      password: required("SMTP_PASSWORD"),
      from,
    },
  };
}
