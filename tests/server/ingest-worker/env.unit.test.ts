import { loadWorkerEnv } from "@server/ingest-worker/env";
import { expect, test } from "bun:test";

const env = {
  JOB_ID: "01a130c1-c442-7717-904b-d3d697fa61f8",
  JOB_CAPABILITY: `machine-1.1767225600000.${"a".repeat(64)}`,
  API_PRIVATE_URL: "http://127.0.0.1:8081",
  PORT: "8080",
  SCRATCH_DIR: "/scratch",
  LLM_API_KEY: "sk-synthetic",
};

test("the worker reads its job, capability, API origin, listener, scratch directory and model endpoint", () => {
  expect(loadWorkerEnv(env)).toEqual({
    ...env,
    PORT: 8080,
    HOST: "0.0.0.0",
    LLM_BASE_URL: "https://api.openai.com/v1/",
  });
  expect(
    loadWorkerEnv({ ...env, LLM_BASE_URL: "http://127.0.0.1:9/v1/" })
      .LLM_BASE_URL,
  ).toBe("http://127.0.0.1:9/v1/");
  expect(loadWorkerEnv({ ...env, HOST: "127.0.0.1", PATH: "/bin" }).HOST).toBe(
    "127.0.0.1",
  );
  for (const invalid of [
    { PORT: "0" },
    { SCRATCH_DIR: "scratch" },
    { API_PRIVATE_URL: "ftp://127.0.0.1" },
    { API_PRIVATE_URL: "http://user:pass@127.0.0.1" },
    { JOB_CAPABILITY: "line\nbreak" },
    { LLM_API_KEY: "" },
    { LLM_API_KEY: "line\nbreak" },
    // The gateway resolves `responses` under the base, so it must name a directory.
    { LLM_BASE_URL: "https://api.openai.com/v1" },
    { LLM_BASE_URL: "https://key:secret@api.openai.com/v1/" },
  ])
    expect(() => loadWorkerEnv({ ...env, ...invalid })).toThrow("env_invalid");
});

test("an environment with control-DB, the API's model key or non-runtime Fly variables is refused", () => {
  for (const key of [
    "CONTROL_DB_URL",
    "OPENAI_API_KEY",
    "CONTROL_DB_AUTH_TOKEN",
    "FLY_API_TOKEN",
    "FLY_WORKER_APP",
  ])
    expect(() => loadWorkerEnv({ ...env, [key]: "x" })).toThrow(
      "env_forbidden",
    );
  // Fly sets machine metadata on every machine; it names the machine, not a credential.
  expect(
    loadWorkerEnv({ ...env, FLY_MACHINE_ID: "m1", FLY_REGION: "sin" }).JOB_ID,
  ).toBe(env.JOB_ID);
});
