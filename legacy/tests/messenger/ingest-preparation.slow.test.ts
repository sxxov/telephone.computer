// Legacy preparation cancellation tests retain their real 30-second deadline waits; removed at P3-08.
import { expect, test } from "bun:test";
import { withFixture, activeOwner, runWorker, callsFor } from "./ingest-preparation.support.js";
import type { Fixture, HttpObservation, WorkerReport } from "./ingest-preparation.support.js";


test(
  "normal preparation cancellation fences pending lookup and saved read, with its deadline",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      for (const scenario of [
        "cancel-pending-list",
        "cancel-saved-read",
        "switch-pending-list",
        "switch-saved-read",
      ]) {
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe("Preparation cancelled");
        expect(
          report.nativeCalls.some(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "preparePaidChatWindow",
          ),
        ).toBe(false);
      }
      const timedOut = await runWorker(app, owner, "timeout-pending-list");
      expect(timedOut.error).toBe("Preparation cancelled");
      expect(
        timedOut.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "preparePaidChatWindow",
        ),
      ).toBe(false);
    }),
  45_000,
);

test(
  "paid-chat preparation cancellation fences every awaited boundary and its 30-second deadline",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      const scenarios = [
        "cancel-native-link",
        "cancel-secure-get",
        "cancel-cookie",
        "cancel-me",
        "cancel-device",
        "cancel-source",
        "cancel-native-window",
        "timeout-native-link",
      ];
      for (const scenario of scenarios) {
        const from = app.requests.length;
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe("Preparation cancelled");
        const paths = callsFor(app, from).map(
          (call: r<HttpObservation>) => call.path,
        );
        if (
          scenario === "cancel-native-link" ||
          scenario === "cancel-secure-get" ||
          scenario === "cancel-cookie"
        )
          expect(paths).toEqual([]);
        if (scenario === "cancel-me") expect(paths).toEqual(["/v1/me"]);
        if (scenario === "cancel-device")
          expect(paths).toEqual(["/v1/me", "/v1/ingest/devices"]);
        if (scenario === "cancel-source")
          expect(paths).toEqual([
            "/v1/me",
            "/v1/ingest/devices",
            "/v1/ingest/source-links",
          ]);
        if (scenario === "timeout-native-link") expect(paths).toEqual([]);
        if (scenario === "cancel-native-window")
          expect(paths).toEqual([
            "/v1/me",
            "/v1/ingest/devices",
            "/v1/ingest/source-links",
          ]);
        expect(report.result).toBeNull();
      }
    }),
  45_000,
);
