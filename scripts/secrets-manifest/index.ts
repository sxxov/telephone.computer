import { API_SECRETS } from "./api";
import { WORKER_SECRETS } from "./ingest-worker";
import { RELAY_SECRETS } from "./relay";

// Every environment key each server app reads, where its production value comes from and who supplies it. The
// section names are the app packages that own an ArkType `Env` schema (`packages/server/<app>/src/env.ts`);
// tests/deploy checks each section against that schema and against the app's Fly config.

export const SECRETS_MANIFEST = {
  "@server/api": API_SECRETS,
  "@server/notification-relay": RELAY_SECRETS,
  "@server/ingest-worker": WORKER_SECRETS,
} as const;

export type AppSection = keyof typeof SECRETS_MANIFEST;
