import { type } from "arktype";
import { usageError, type Ctx } from "./cli";

const MetroEntry = type({
  port: "number",
  pid: "number",
  worktree: "string",
  log: "string",
  startedAt: "string",
});
const State = type({ metro: MetroEntry.array() });
export type MetroEntry = typeof MetroEntry.infer;
export type TcState = typeof State.infer;

/** What `tc up` started, kept in a git-ignored file so `tc down` stops exactly those (never by pattern). */
export function readState(ctx: r<Ctx>): TcState {
  const text = ctx.host.readText(ctx.config.stateFile);
  if (text === undefined) return { metro: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw usageError(
      "state",
      `${ctx.config.stateFile} is not JSON (${String(error)}); delete it and stop the Metros it lists by hand`,
    );
  }
  const state = State(raw);
  if (state instanceof type.errors)
    throw usageError(
      "state",
      `${ctx.config.stateFile} has the wrong shape (${state.summary}); delete it`,
    );
  return state;
}

export function writeState(ctx: r<Ctx>, state: r<TcState>): void {
  ctx.host.writeText(
    ctx.config.stateFile,
    `${JSON.stringify(state, null, 2)}\n`,
  );
}
