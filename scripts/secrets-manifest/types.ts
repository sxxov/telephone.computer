/** How a key's production value reaches the app. */
type WhereSet =
  /** The `[env]` table of the app's file in `deploy/fly/`. Tracked, so never a secret. */
  | "toml"
  /** `fly secrets set` or `fly secrets import` on the app. Required in production. */
  | "fly-secret"
  /** The same, but the app starts without it and the feature stays off. */
  | "fly-secret-optional"
  /** The API's machine manager sets it on each worker machine for one job. Never a Fly secret. */
  | "machine-manager"
  /** The Dockerfile target sets it. */
  | "image"
  /** Production leaves it unset and the code default applies. */
  | "default"
  /** Used by the local and CI pools only. Never set on Fly. */
  | "local-only";

/**
 * Who supplies a key's value. `owner` is a decision or an account only the owner has. `generated` is created by
 * `scripts/deploy-staging/secrets.ts`. `derived` follows from other configuration. `turso` and `fly` are issued by
 * that provider.
 */
type Source = "owner" | "generated" | "derived" | "turso" | "fly";

/** One environment key an app reads. No value is recorded here, ever. */
export type ManifestRow = {
  key: string;
  where: WhereSet;
  /** A leak of the value lets someone act as the app or read data: it never appears in a tracked file, a log or a chat. */
  secret: boolean;
  source: Source;
  purpose: string;
};
