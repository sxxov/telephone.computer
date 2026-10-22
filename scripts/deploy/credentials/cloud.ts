import { statusOf, verdictOf } from "./live";
import { tail, type Credential } from "./types";

// The Turso Platform token the API provisions tenant databases with (deploy/turso.md), and the email provider for
// invite emails (C138). The control and relay databases' own tokens are made by the deploy itself.

const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
/** `Name <address>` or a bare address. */
const FROM_LINE =
  /^(?:[^<>]+<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/;

const TURSO_PERMISSIONS =
  "db:create, db:delete, db:configure, db:mint-token, db:rotate-creds and read";

export const CLOUD_CREDENTIALS: readonly Credential[] = [
  {
    key: "TURSO_GROUP_API_TOKEN",
    places: ["api"],
    title: "Turso Platform API token for the group",
    why: "The API creates each user's own database with it and mints short-lived tokens for them. Without it nobody can sign up.",
    need: () => "required",
    input: "secret",
    guide: (profile) => [
      `Open https://app.turso.tech and switch to the organization ${profile.tursoOrg || "you chose"}.`,
      "Settings > API Tokens > Create token (Check: the console may label it Platform API Tokens).",
      `Name it telephone-computer-${profile.kind}-tenants and scope it to the group ${profile.tursoGroup} only.`,
      `Give it exactly these permissions: ${TURSO_PERMISSIONS}.`,
      "Create, copy the token (it is shown once) and paste it below.",
    ],
    problem: (value) =>
      JWT.test(value) && value.length > 40
        ? undefined
        : "a Turso token is a long string of three dot-separated parts",
    describe: (value) => `Turso token ${tail(value, 6)}`,
    verify: async (value, context) => {
      const { tursoOrg, tursoGroup } = context.profile;
      const status = await statusOf(
        context,
        `https://api.turso.tech/v1/organizations/${encodeURIComponent(tursoOrg)}/groups/${encodeURIComponent(tursoGroup)}`,
        { authorization: `Bearer ${value}` },
      );
      return verdictOf(status, [200], {
        401: "Turso does not accept this token",
        403: `the token cannot read the group ${tursoGroup}: give it the read permission on that group`,
        404: `Turso has no group ${tursoGroup} in ${tursoOrg} that this token can see`,
      });
    },
  },
  {
    key: "EMAIL_API_KEY",
    places: ["api"],
    title: "Resend API key (invite emails)",
    why: "Invites are emailed through Resend (C138). Without it invites still appear in the invitee's app.",
    need: (profile) => (profile.features.email ? "required" : "unused"),
    input: "secret",
    guide: () => [
      "Sign up or sign in at https://resend.com.",
      "Domains > Add Domain: a domain you own, for example mail.your-domain.com.",
      "Add the DNS records Resend shows (SPF, DKIM, MX) at your domain's DNS host, then press Verify; wait until it says Verified.",
      "API Keys > Create API Key: name telephone-computer, permission Sending access, domain: the one above.",
      "Copy the key (it starts with re_) and paste it below.",
    ],
    problem: (value) =>
      /^re_[A-Za-z0-9_]{10,}$/.test(value)
        ? undefined
        : "a Resend key starts with re_",
    describe: (value) => `Resend key re_${tail(value)}`,
    verify: async (value, context) => {
      const status = await statusOf(context, "https://api.resend.com/domains", {
        authorization: `Bearer ${value}`,
      });
      // A sending-only key may not list domains: Resend answers 401 restricted_api_key, which still proves the key.
      const verdict = verdictOf(status, [200], {
        403: "Resend refuses this key",
      });
      return status === 401
        ? {
            kind: "unknown",
            reason:
              "Resend answered 401: a sending-only key cannot be checked here, a wrong key looks the same",
          }
        : verdict;
    },
  },
  {
    key: "EMAIL_FROM",
    places: ["api"],
    title: "Invite email From line",
    why: "Who invite emails come from. It must be on the domain Resend verified.",
    need: (profile) => (profile.features.email ? "required" : "unused"),
    input: "text",
    guide: () => [
      "Write it as Name <address>, with the address on the verified domain.",
      "For example: telephone.computer <invites@mail.your-domain.com>",
    ],
    problem: (value) =>
      FROM_LINE.test(value) ? undefined : "like Name <invites@your-domain.com>",
    describe: (value) => value,
  },
  {
    key: "EMAIL_REPLY_TO",
    places: ["api"],
    title: "Invite email reply-to address",
    why: "Where replies to invite emails go. Optional.",
    need: (profile) => (profile.features.email ? "optional" : "unused"),
    input: "text",
    guide: () => ["An address you read, for example hello@your-domain.com."],
    problem: (value) => (EMAIL.test(value) ? undefined : "an email address"),
    describe: (value) => value,
  },
];
