import { expect, test } from "bun:test";
import type {
  LocalConnection,
  MetaLoginStatus,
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

const webStep: MetaLoginStatus = {
  ...envelope,
  status: "web_login_required",
  stepToken: "step-a",
  web: {
    url: "https://www.instagram.com/accounts/login/",
    finishedPattern: "^https://www\\.instagram\\.com/(?:\\?.*)?$",
    domains: ["instagram.com", "facebook.com"],
  },
};

/**
 * A native login answered from a script. Each read returns the next status;
 * `stepChanged` resolves only when the test sends the step event, so no time
 * passes and nothing is read again without one. Each finish answers with the
 * next scripted answer, or fails when it is an Error.
 */
function scriptedRuntime(
  reads: readonly MetaLoginStatus[],
  finishes: readonly (MetaLoginStatus | Error)[] = [],
) {
  const calls: string[] = [];
  const finished: { attemptId: string; stepToken: string }[] = [];
  const waiting: (() => void)[] = [];
  let read = 0;
  let finish = 0;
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
    finish: async (
      _connection: r<LocalConnection>,
      attemptId: string,
      stepToken: string,
    ) => {
      calls.push("finish");
      finished.push({ attemptId, stepToken });
      const answer = finishes[finish++];
      if (answer === undefined) throw new Error("No scripted finish");
      if (answer instanceof Error) throw answer;
      return answer;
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
    finished,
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

test("the provider's page is read once the connector has it, and finishing it is followed until the account links", async () => {
  const script = scriptedRuntime(
    [
      webStep,
      { ...envelope, status: "starting" },
      { ...envelope, status: "linked", accountId: "account-a" },
    ],
    [{ ...envelope, status: "starting" }],
  );
  let linked = 0;
  const login = new MetaLogin(script.runtime, () => linked++);
  await login.start("instagram");
  // The wait for the next event is armed before each read, so none is missed.
  await until(login, (state) => state.status?.status === "web_login_required");

  await login.finish();
  // The finish names the attempt and the one step it is for, and carries nothing else.
  expect(script.finished).toEqual([
    { attemptId: "attempt-a", stepToken: "step-a" },
  ]);
  expect(login.getState().status?.status).toBe("starting");
  expect(login.getState().busy).toBe(false);
  // Nothing changes until the native step event arrives.
  expect(script.calls.filter((call) => call === "read")).toHaveLength(2);
  script.release();
  const done = await until(login, (state) => settled(state.status));
  expect(done.status).toMatchObject({
    status: "linked",
    accountId: "account-a",
  });
  expect(linked).toBe(1);
  expect(script.calls).toEqual(["start", "read", "finish", "read", "read"]);
});

test("finishing before the window holds the sign-in keeps the page with its notice, and finishing again uses the same step", async () => {
  const early: MetaLoginStatus = { ...webStep, notice: "not_signed_in" };
  const script = scriptedRuntime(
    [webStep],
    [early, { ...envelope, status: "starting" }],
  );
  const login = new MetaLogin(script.runtime, () => undefined);
  await login.start("instagram");
  await until(login, (state) => state.status?.status === "web_login_required");

  await login.finish();
  expect(login.getState().status).toEqual(early);
  expect(login.getState().error).toBe("");
  await login.finish();
  expect(script.finished.map((call) => call.stepToken)).toEqual([
    "step-a",
    "step-a",
  ]);
  expect(login.getState().status?.status).toBe("starting");
});

test("one finish at a time, and only on the provider's page", async () => {
  const gate: { open: () => void } = { open: () => undefined };
  const script = scriptedRuntime(
    [webStep],
    [{ ...envelope, status: "starting" }],
  );
  const slow = new Promise<void>((resolve: () => void) => {
    gate.open = resolve;
  });
  const finishing = script.runtime.finish;
  const login = new MetaLogin(
    {
      ...script.runtime,
      finish: async (
        ...call: readonly [r<LocalConnection>, string, string]
      ) => {
        await slow;
        return finishing(...call);
      },
    },
    () => undefined,
  );
  await login.finish();
  expect(script.calls).toEqual([]);

  await login.start("instagram");
  await until(login, (state) => state.status?.status === "web_login_required");
  const first = login.finish();
  const second = login.finish();
  expect(login.getState().busy).toBe(true);
  gate.open();
  await Promise.all([first, second]);
  expect(script.finished).toHaveLength(1);
});

test("a finish that fails is reported and leaves the page to try again", async () => {
  const script = scriptedRuntime(
    [webStep],
    [new Error("Native bridge unavailable")],
  );
  const login = new MetaLogin(script.runtime, () => undefined);
  await login.start("instagram");
  await until(login, (state) => state.status?.status === "web_login_required");
  await login.finish();
  expect(login.getState()).toMatchObject({
    status: { status: "web_login_required", stepToken: "step-a" },
    busy: false,
    error: "Could not finish this sign-in",
  });
});

test("leaving the page cancels the attempt, which is followed until it ends", async () => {
  const script = scriptedRuntime([
    webStep,
    { ...envelope, status: "cancelling" },
    { ...envelope, status: "cancelled" },
  ]);
  const login = new MetaLogin(script.runtime, () => undefined);
  await login.start("instagram");
  await until(login, (state) => state.status?.status === "web_login_required");
  await login.cancel();
  await until(login, (state) => state.status?.status === "cancelling");
  script.release();
  const done = await until(login, (state) => settled(state.status));
  expect(done.status?.status).toBe("cancelled");
  expect(script.finished).toEqual([]);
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
