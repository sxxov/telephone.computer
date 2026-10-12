import { Me } from "@common/contracts/http/me";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import type { ApiCluster } from "./api-cluster";
import {
  delivered,
  expectStatus,
  readJson,
  unexpectedLoss,
  type LoadDriver,
  type PhaseKill,
} from "./two-replica-ops";

export const CLUSTER_PASSWORD = "synthetic-cluster-password";
// Reads through the live replica that may answer a busy 500 before they give up.
const PROBE_ATTEMPTS = 12;

export type ClusterAccount = {
  index: number;
  email: string;
  request: ReturnType<ApiCluster["session"]>;
};
export type ClusterUser = ClusterAccount & { userId: string };

export function makeAccounts(cluster: r<ApiCluster>, count: number) {
  return Array.from({ length: count }, (_, index): ClusterAccount => ({
    index,
    email: `cluster-user-${index}@example.test`,
    request: cluster.session(),
  }));
}

// Signing in reads the account through a replica: 403 means it exists unverified (and sends
// another verification mail), 200 means it is verified, 401 means it does not exist. A busy
// 500 commits nothing and is read again.
async function signInStatus(
  driver: r<LoadDriver>,
  account: r<ClusterAccount>,
  request: r<ClusterAccount["request"]>,
) {
  for (let attempt = 0; attempt < PROBE_ATTEMPTS; attempt++) {
    const response = delivered(
      await request("/api/auth/sign-in/email", {
        body: { email: account.email, password: CLUSTER_PASSWORD },
      }),
      "sign-in probe",
    );
    await response.arrayBuffer();
    if (response.status !== 500) return response.status;
    driver.noteBusy("sign_in_probe");
  }
  throw new Error("The sign-in probe stayed busy");
}

// Asks for one more verification mail, so the replica armed to die in its next mail job
// gets one, and waits until that mail is delivered or a replica is killed.
function nudgeMail(driver: r<LoadDriver>, account: r<ClusterAccount>) {
  return async (kills: number) => {
    const mailbox = driver.cluster.mailbox;
    const seen = mailbox.count(account.email);
    const sent = await account.request("/api/auth/send-verification-email", {
      body: { email: account.email },
    });
    if (sent.kind === "lost") {
      driver.allowUncertainMailJob();
      return;
    }
    if (sent.response.status === 500) {
      driver.noteBusy("resend_verification");
      await sent.response.arrayBuffer();
      return;
    }
    await expectStatus(sent.response, 200, "resend_verification");
    driver.expectMailJobs(1);
    await Promise.race([
      driver.cluster.killed(kills + 1),
      mailbox.until(() => mailbox.count(account.email) > seen),
    ]);
  };
}

export async function signUp(
  driver: r<LoadDriver>,
  accounts: r<ClusterAccount[]>,
  kill: PhaseKill,
) {
  const nudge = nudgeMail(driver, accounts[0]!);
  await driver.phase(
    accounts,
    kill,
    async (account, killAt) => {
      await driver.write(
        {
          name: "sign_up",
          send: (point) =>
            account.request("/api/auth/sign-up/email", {
              body: {
                email: account.email,
                password: CLUSTER_PASSWORD,
                name: "Synthetic cluster user",
              },
              ...(point === undefined ? {} : { killAt: point }),
            }),
          accept: async (response) => {
            await expectStatus(response, 200, "sign_up");
            driver.expectMailJobs(1);
          },
          probe: async () => {
            const status = await signInStatus(
              driver,
              account,
              driver.cluster.session(),
            );
            if (status === 401) return { kind: "not_happened" };
            if (status !== 403) throw new Error(`Sign-up probe got ${status}`);
            // The sign-up and the probe's sign-in each queued a verification mail.
            driver.expectMailJobs(2);
            return { kind: "happened", value: undefined };
          },
          busy: "probe",
        },
        killAt,
      );
    },
    {
      nudge,
      // Concurrent sign-ups on one local control DB fail as busy (reported with P1-11).
      concurrency: 1,
    },
  );
}

// An unverified sign-in is refused and queues another verification mail; then the user asks
// for one more. Neither phase plans a kill.
export async function requestVerification(
  driver: r<LoadDriver>,
  accounts: r<ClusterAccount[]>,
) {
  await driver.phase(accounts, undefined, async (account) => {
    await driver.write({
      name: "sign_in_unverified",
      send: () =>
        account.request("/api/auth/sign-in/email", {
          body: { email: account.email, password: CLUSTER_PASSWORD },
        }),
      accept: async (response) => {
        await expectStatus(response, 403, "sign_in_unverified");
        driver.expectMailJobs(1);
      },
      probe: unexpectedLoss("sign_in_unverified"),
      busy: "repeat",
    });
    await driver.write({
      name: "resend_verification",
      send: () =>
        account.request("/api/auth/send-verification-email", {
          body: { email: account.email },
        }),
      accept: async (response) => {
        await expectStatus(response, 200, "resend_verification");
        driver.expectMailJobs(1);
      },
      probe: unexpectedLoss("resend_verification"),
      busy: "repeat",
    });
  });
}

export async function verify(
  driver: r<LoadDriver>,
  accounts: r<ClusterAccount[]>,
  kill: PhaseKill,
) {
  await driver.phase(accounts, kill, async (account, killAt) => {
    const mailbox = driver.cluster.mailbox;
    await mailbox.until(() => mailbox.count(account.email) > 0);
    const mail = mailbox.mail.find(
      (candidate) => candidate.to === account.email,
    );
    if (mail?.template !== "verify_email")
      throw new Error("Expected a verification mail");
    const link = new URL(mail.url);
    await driver.write(
      {
        name: "verify_email",
        send: (point) =>
          account.request(`${link.pathname}${link.search}`, {
            ...(point === undefined ? {} : { killAt: point }),
          }),
        accept: async (response) => {
          await expectStatus(response, 302, "verify_email");
        },
        probe: async () => {
          const status = await signInStatus(driver, account, account.request);
          if (status === 200) return { kind: "happened", value: undefined };
          if (status !== 403) throw new Error(`Verify probe got ${status}`);
          driver.expectMailJobs(1);
          return { kind: "not_happened" };
        },
        busy: "probe",
      },
      killAt,
    );
  });
}

export async function signIn(
  driver: r<LoadDriver>,
  accounts: r<ClusterAccount[]>,
) {
  const users: ClusterUser[] = [];
  await driver.phase(accounts, undefined, async (account) => {
    await driver.write({
      name: "sign_in",
      send: () =>
        account.request("/api/auth/sign-in/email", {
          body: { email: account.email, password: CLUSTER_PASSWORD },
        }),
      accept: async (response) => {
        await expectStatus(response, 200, "sign_in");
      },
      probe: unexpectedLoss("sign_in"),
      busy: "repeat",
    });
    const me = parseResponse(
      Me,
      await readJson(
        delivered(await account.request("/v2/me"), "me"),
        200,
        "me",
      ),
    );
    if (me instanceof type.errors || "kind" in me || !me.emailVerified)
      throw new Error("A verified user could not read itself");
    users.push({ ...account, userId: me.userId });
  });
  return users.sort((left, right) => left.index - right.index);
}
