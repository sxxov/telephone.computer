import { expect, test } from "bun:test";
import { deadline } from "@telephone/platform/deadline";

test("deadline propagates a parent abort immediately with its reason", () => {
  const parent = new AbortController();
  const signal = deadline(50, parent.signal);
  const reason = new Error("cancelled");
  parent.abort(reason);
  expect(signal.aborted).toBe(true);
  expect(signal.reason).toBe(reason);
});

test("deadline without a parent fires its native timeout", async () => {
  const signal = deadline(1);
  await new Promise<void>((resolve: r<() => void>) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  expect(signal.aborted).toBe(true);
  expect(signal.reason).toBeInstanceOf(DOMException);
  expect(signal.reason.name).toBe("TimeoutError");
});

test("deadline with an already-aborted parent is aborted at once", () => {
  const parent = new AbortController();
  parent.abort("cancelled");
  const signal = deadline(50, parent.signal);
  expect(signal.aborted).toBe(true);
  expect(signal.reason).toBe("cancelled");
});

test("deadline preserves native invalid-duration rejection", () => {
  expect(() => deadline(-1)).toThrow(TypeError);
});
