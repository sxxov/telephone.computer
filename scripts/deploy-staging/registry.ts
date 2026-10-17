import { type } from "arktype";
import { flyAuthToken } from "./commands";
import { stagingName } from "./names";
import { writeEntries, type Deps } from "./steps";

// The worker image's digest, read from Fly's registry over HTTPS (no Docker daemon). The registry is asked for the
// manifest of the tag the build pushed and answers its digest in `Docker-Content-Digest`. The request is authorized with
// the owner's own Fly token, read in-process from `fly auth token`: it is held in memory and sent only in request headers
// to a fly.io host, never printed, logged or written to disk.

const REGISTRY_ORIGIN = "https://registry.fly.io";
/** The registry user the token is the password of (`docker login registry.fly.io -u x`). */
const REGISTRY_USER = "x";
/** What a tag may point at: an OCI index or a Docker manifest list (a multi-platform build), or a single manifest. */
const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REQUEST_TIMEOUT_MS = 15_000;
const TokenAnswer = type({
  "token?": "string > 0",
  "access_token?": "string > 0",
});

const basic = (token: string) =>
  `Basic ${Buffer.from(`${REGISTRY_USER}:${token}`).toString("base64")}`;

/** `Bearer realm="…",service="…"` as its scheme and parameters. */
function parseChallenge(header: string | null): {
  scheme: string;
  params: Map<string, string>;
} {
  const text = header ?? "";
  return {
    scheme: (text.split(/\s/, 1)[0] ?? "").toLowerCase(),
    params: new Map(
      [...text.matchAll(/(\w+)="([^"]*)"/g)].map((match) => [
        match[1] ?? "",
        match[2] ?? "",
      ]),
    ),
  };
}

/** The realm a registry names for its token, only when it is HTTPS on fly.io: the token is never sent anywhere else. */
function flyRealm(realm: string): URL {
  const url = new URL(realm);
  if (
    url.protocol !== "https:" ||
    !(url.hostname === "fly.io" || url.hostname.endsWith(".fly.io"))
  )
    throw new Error(
      `the registry's token endpoint ${url.origin} is not on fly.io`,
    );
  return url;
}

type Challenge = ReturnType<typeof parseChallenge>;

/** The Authorization header the registry's challenge asks for, with the owner's token as the credential. */
async function authorize(
  d: r<Deps>,
  challenge: r<Challenge>,
  token: string,
  repository: string,
): Promise<string> {
  if (challenge.scheme === "basic") return basic(token);
  const realm = challenge.params.get("realm");
  if (challenge.scheme !== "bearer" || realm === undefined)
    return `Bearer ${token}`;
  // A token service: the owner's token buys a short-lived bearer token for pulling this repository.
  const url = flyRealm(realm);
  url.searchParams.set(
    "service",
    challenge.params.get("service") ?? "registry.fly.io",
  );
  url.searchParams.set(
    "scope",
    challenge.params.get("scope") ?? `repository:${repository}:pull`,
  );
  const response = await d.http(url.href, {
    method: "GET",
    headers: { authorization: basic(token) },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const answer = response.ok ? TokenAnswer(await response.json()) : undefined;
  const bearer =
    answer === undefined || answer instanceof type.errors
      ? undefined
      : (answer.token ?? answer.access_token);
  if (bearer === undefined)
    throw new Error(
      `the registry's token endpoint answered ${response.status} without a token`,
    );
  return `Bearer ${bearer}`;
}

const head = (d: r<Deps>, url: string, authorization?: string) =>
  d.http(url, {
    method: "HEAD",
    headers: {
      accept: MANIFEST_TYPES,
      ...(authorization === undefined ? {} : { authorization }),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

/** The digest the tag points at, as `Docker-Content-Digest` answers it, or an error that names the status. */
async function registryDigest(
  d: r<Deps>,
  app: string,
  tag: string,
  token: string,
): Promise<string> {
  const url = `${REGISTRY_ORIGIN}/v2/${stagingName(app)}/manifests/${tag}`;
  let response = await head(d, url);
  if (response.status === 401) {
    const challenge = parseChallenge(response.headers.get("www-authenticate"));
    response = await head(d, url, await authorize(d, challenge, token, app));
    if (!response.ok)
      throw new Error(
        `the registry answered ${response.status} to the manifest request for ${app}:${tag} (challenge: ${challenge.scheme === "" ? "none" : challenge.scheme})`,
      );
  } else if (!response.ok)
    throw new Error(
      `the registry answered ${response.status} for ${app}:${tag}`,
    );
  const digest = response.headers.get("docker-content-digest") ?? "";
  if (!DIGEST.test(digest))
    throw new Error(
      `the registry sent no sha256 Docker-Content-Digest for ${app}:${tag}`,
    );
  return digest;
}

/**
 * Pins the image the build pushed under `tag` by digest: `WORKER_IMAGE=registry.fly.io/<app>@sha256:<digest>` in api.env
 * (replaced on every run, since each build is a new image), and `FLY_WORKER_APP`.
 */
export async function pinWorkerImage(d: r<Deps>, app: string, tag: string) {
  const token = (await d.x.run(flyAuthToken()))?.trim();
  const url = `${REGISTRY_ORIGIN}/v2/${app}/manifests/${tag}`;
  const digest = await d.x.act(
    "read",
    `HEAD ${url} (the digest is Docker-Content-Digest; authorized with \`fly auth token\`, which is never printed or stored)`,
    () => {
      if (token === undefined || token === "" || /[\r\n]/.test(token))
        throw new Error(
          "`fly auth token` did not print one token: is flyctl logged in?",
        );
      return registryDigest(d, app, tag, token);
    },
  );
  await writeEntries(
    d,
    "api",
    {
      WORKER_IMAGE: `registry.fly.io/${app}@${digest ?? "sha256:<digest>"}`,
      FLY_WORKER_APP: app,
    },
    ["WORKER_IMAGE", "FLY_WORKER_APP"],
    true,
  );
}
