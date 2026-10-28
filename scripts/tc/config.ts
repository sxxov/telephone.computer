import { join } from "node:path";

/** Every device id, port and path the dev CLI and its shell tools use (C149). Nothing else hard-codes them. */

/** The Metro that main's dev clients are signed in on; `tc down` never stops it. */
export const MAIN_METRO_PORT = 8086;
/** Where `tc up` looks for a free Metro port, so cards never fight over one. */
export const METRO_PORT_RANGE = { first: 8095, last: 8199 } as const;
/** The e2e stack (scripts/mobile-e2e-stack.ts): API, one spare, and the sign-in provider. */
export const STACK_PORTS = { api: 8797, spare: 8798, signIn: 8799 } as const;
export const PLATFORMS = ["android", "ios"] as const;
export const LOOKS = ["light", "dark", "light-large", "dark-large"] as const;

export interface TcConfig {
  /** The checkout this CLI runs from (a worktree or main). */
  repoRoot: string;
  /** The main checkout: the git-ignored scratch folder lives there only. */
  mainRoot: string;
  worktreesDir: string;
  /** `docs/scratch` and `docs/scratch/agents` of the main checkout. */
  scratch: string;
  agents: string;
  shDir: string;
  recOut: string;
  /** Maestro's iOS XCTest runner, extracted on first use; git-ignored. */
  driverDir: string;
  stateFile: string;
  app: string;
  androidSerial: string;
  iosUdid: string;
  iosDriverPort: number;
  /** The worktree main's Metro runs from; merges fast-forward it. */
  mainMetroTree: string;
  trailer: { from: string; to: string };
  stack: { pidFile: string; logFile: string; readyMs: number };
  metro: { readyMs: number; warmMs: number; bundlePath: string };
}

export function buildConfig(
  repoRoot: string,
  mainRoot: string,
  env: r<Record<string, string | undefined>>,
): TcConfig {
  const scratch = join(mainRoot, "docs/scratch");
  const agents = join(scratch, "agents");
  return {
    repoRoot,
    mainRoot,
    worktreesDir: join(mainRoot, "..", "telephone.computer-worktrees"),
    scratch,
    agents,
    shDir: join(repoRoot, "scripts/tc/sh"),
    recOut: join(agents, "rec-out"),
    driverDir: join(agents, "rec-tool/driver"),
    stateFile: join(agents, "tc-state.json"),
    app: "computer.telephone.messenger",
    androidSerial: env.ANDROID_SERIAL ?? "emulator-5554",
    iosUdid: env.IOS_UDID ?? "3F5A84A3-F5E9-4F22-9DBF-E9BE7B1CE970",
    iosDriverPort: 22087,
    mainMetroTree: "UL-31",
    trailer: { from: "Claude Sonnet 5.5", to: "Claude Opus 5.5" },
    stack: {
      pidFile: join(agents, "tc-stack.pid"),
      logFile: join(agents, "tc-stack.log"),
      readyMs: 120_000,
    },
    metro: {
      readyMs: 180_000,
      warmMs: 400_000,
      bundlePath:
        "packages/client/messenger/node_modules/expo-router/entry.bundle",
    },
  };
}

/**
 * The flags main's Metro (8086) runs with: the dev client reads them at bundle time, so a Metro without them signs
 * nobody in against the e2e stack. Read with `ps eww` on 8086's node process, 2026-10-29.
 */
export function e2eFlags(): Record<string, string> {
  return {
    EXPO_PUBLIC_CONTROL_URL: `http://127.0.0.1:${STACK_PORTS.api}`,
    EXPO_PUBLIC_E2E_SIGN_IN: "1",
    EXPO_PUBLIC_E2E_SIGN_IN_URL: `http://127.0.0.1:${STACK_PORTS.signIn}`,
    EXPO_PUBLIC_PILOT_GRANTS: "1",
  };
}

/** Variables a card's shell must not inherit into Metro: they would point the bundle at real services. */
export const METRO_UNSET = [
  "EXPO_PUBLIC_SENTRY_DSN_MESSENGER",
  "EXPO_PUBLIC_STORE_SLOTS",
  "EXPO_PUBLIC_RELAY_URL",
] as const;

/** The settings the shell tools under scripts/tc/sh read (they refuse to run without them). */
export function toolEnv(config: r<TcConfig>): Record<string, string> {
  return {
    TC_APP: config.app,
    TC_ANDROID_SERIAL: config.androidSerial,
    TC_IOS_UDID: config.iosUdid,
    TC_IOS_DRIVER_PORT: String(config.iosDriverPort),
    TC_AGENTS: config.agents,
    TC_SCRATCH: config.scratch,
    TC_REC_OUT: config.recOut,
    TC_DRIVER_DIR: config.driverDir,
    TC_MAIN_ROOT: config.mainRoot,
    TC_WORKTREES: config.worktreesDir,
    TC_MAIN_METRO_TREE: config.mainMetroTree,
    TC_TRAILER_FROM: config.trailer.from,
    TC_TRAILER_TO: config.trailer.to,
  };
}
