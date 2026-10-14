import { expect, test } from "bun:test";
import type {
  LocalConnection,
  MetaLoginStatus,
  MetaLoginSubmission,
} from "@common/contracts/connector";
import {
  MetaLogin,
  settled,
  type MetaLoginRuntime,
  type MetaLoginState,
} from "../../../packages/client/messenger/src/features/connections/meta-login";

const connection: LocalConnection = {
  version: 1,
  network: "instagram",
  connectionId: "connection-a",
  generation: "generation-a",
};

const envelope = {
  version: 1,
  connectionId: connection.connectionId,
  generation: connection.generation,
  network: "instagram",
  attemptId: "attempt-a",
} as const;

const passwordStep: MetaLoginStatus = {
  ...envelope,
  status: "input_required",
  stepToken: "step-a",
  instructions: "Sign in",
  fields: [
    { id: "username", type: "identifier", label: "Username" },
    { id: "password", type: "password", label: "Password" },
  ],
  canGoBack: false,
};

/**
 * A native login answered from a script. Each read returns the next status;
 * `stepChanged` resolves only when the test sends the step event, so no time
 * passes and nothing is read again without one.
 */
function scriptedRuntime(reads: readonly MetaLoginStatus[]) {
  const calls: string[] = [];
  const submissions: MetaLoginSubmission[] = [];
  const waiting: (() => void)[] = [];
  let read = 0;
  const runtime: MetaLoginRuntime = {
    open: async () => connection,
    start: async () => {
      calls.push("start");
      return { ...envelope, status: "starting" };
    },
    read: async () => {
      calls.push("read");
      const next = reads[read++];
      if (next === undefined) throw new Error("No scripted step");
      return next;
    },
    submit: async (
      _connection: r<LocalConnection>,
      submission: r<MetaLoginSubmission>,
    ) => {
      calls.push("submit");
      submissions.push(submission as MetaLoginSubmission);
    },
    cancel: async () => {
      calls.push("cancel");
      return { ...envelope, status: "cancelling" };
    },
    stepChanged: () =>
      new Promise<void>((resolve: () => void) => {
        waiting.push(resolve);
      }),
  };
  return {
    runtime,
    calls,
    submissions,
    /** The native step event: every armed wait ends, as the attempt's event releases them. */
    release: () => {
      for (const resolve of waiting.splice(0)) resolve();
    },
    waiting: () => waiting.length,
  };
}

function until(
  login: MetaLogin,
  done: (state: r<MetaLoginState>) => boolean,
): Promise<r<MetaLoginState>> {
  return new Promise((resolve) => {
    if (done(login.getState())) return resolve(login.getState());
    const stop = login.subscribe(() => {
      if (!done(login.getState())) return;
      stop();
      resolve(login.getState());
    });
  });
}

test("a step in progress is read again at each step event until it needs input, then until it links", async () => {
  const script = scriptedRuntime([
    passwordStep,
    { ...envelope, status: "starting" },
    { ...envelope, status: "waiting_for_approval" },
    { ...envelope, status: "linked", accountId: "account-a" },
  ]);
  let linked = 0;
  const login = new MetaLogin(script.runtime, () => linked++);
  await login.start("instagram");
  // The wait for the next event is armed before each read, so none is missed.
  await until(login, (state) => state.status?.status === "input_required");

  await login.submit({ username: "person" });
  expect(login.getState().error).toBe("Complete every field before continuing");
  expect(script.calls).not.toContain("submit");

  await login.submit({ username: "person", password: "secret" });
  expect(script.submissions).toEqual([
    {
      ...envelope,
      stepToken: "step-a",
      fields: [
        { id: "username", value: "person" },
        { id: "password", value: "secret" },
      ],
    },
  ]);
  await until(
    login,
    (state) => state.status?.status === "waiting_for_approval",
  );
  // Nothing changes until the native step event arrives.
  expect(script.calls.filter((call) => call === "read")).toHaveLength(3);
  script.release();
  const done = await until(login, (state) => settled(state.status));
  expect(done.status).toMatchObject({
    status: "linked",
    accountId: "account-a",
  });
  expect(linked).toBe(1);
  expect(script.calls).toEqual([
    "start",
    "read",
    "submit",
    "read",
    "read",
    "read",
  ]);
});

test("one sign-in at a time; a cancelled one is followed until it ends", async () => {
  const script = scriptedRuntime([
    { ...envelope, status: "starting" },
    { ...envelope, status: "cancelled" },
  ]);
  const login = new MetaLogin(script.runtime, () => undefined);
  await login.start("instagram");
  await login.start("facebook_messenger");
  expect(script.calls).toEqual(["start", "read"]);
  expect(login.getState().network).toBe("instagram");

  await login.cancel();
  expect(login.getState().status?.status).toBe("cancelling");
  // The step was already being followed; cancelling does not add a reader.
  expect(script.waiting()).toBe(1);
  script.release();
  await until(login, (state) => settled(state.status));
  login.reset();
  expect(login.getState()).toEqual({
    network: null,
    status: null,
    busy: false,
    error: "",
  });
});

test("a failed native call is reported and ends the attempt's reads", async () => {
  const script = scriptedRuntime([]);
  const login = new MetaLogin(script.runtime, () => undefined);
  await login.start("instagram");
  await until(login, (state) => state.error !== "");
  expect(login.getState().error).toBe(
    "Could not read the current sign-in step",
  );

  const failing = new MetaLogin(
    {
      ...script.runtime,
      open: async () => {
        throw new Error("Native connector unavailable");
      },
    },
    () => undefined,
  );
  await failing.start("instagram");
  expect(failing.getState()).toMatchObject({
    status: null,
    busy: false,
    error: "This sign-in could not start",
  });
});
