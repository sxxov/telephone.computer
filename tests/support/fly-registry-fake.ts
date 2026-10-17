// A local stand-in for registry.fly.io's manifest API, enough for the staging deploy script's digest lookup. It answers
// as a Docker registry does: 401 with a challenge until the request carries the credential the challenge asks for, then
// the tag's digest in `Docker-Content-Digest`. The script's `http` rewrites `https://registry.fly.io` to `origin`.

export const REGISTRY_ORIGIN = "https://registry.fly.io";
export const REGISTRY_USER = "x";
const BEARER = "registry-bearer-synthetic";
const OCI_INDEX = "application/vnd.oci.image.index.v1+json";
const DOCKER_LIST = "application/vnd.docker.distribution.manifest.list.v2+json";

/** How the registry challenges: `basic` (`Basic realm`), `bearer-realm` (a token service on `realm`), `bearer` (no realm). */
export type RegistryMode = "basic" | "bearer-realm" | "bearer";

export type RegistrySeen = {
  method: string;
  path: string;
  accept: string | null;
  authorization: string | null;
};

type RegistryOptions = {
  app: string;
  tag: string;
  digest: string;
  /** The owner's Fly token: the only credential the registry accepts. */
  token: string;
  mode: RegistryMode;
  /** The token service named in a `bearer-realm` challenge (default: on registry.fly.io). */
  realm?: string;
  /** The status a correctly authorized manifest request gets instead of 200. */
  authorizedStatus?: number;
  /** False until `publish()`: the tag is not in the registry yet (default true). */
  published?: boolean;
  /** How many authorized manifest requests answer 404 after the tag is published, as a registry that serves a push late. */
  lag?: number;
};

export const basicFor = (token: string) =>
  `Basic ${Buffer.from(`${REGISTRY_USER}:${token}`).toString("base64")}`;

export function startFlyRegistry(options: r<RegistryOptions>) {
  const seen: RegistrySeen[] = [];
  let published = options.published ?? true;
  let lag = options.lag ?? 0;
  const realm = options.realm ?? `${REGISTRY_ORIGIN}/token`;
  const accepted = () => {
    if (options.mode === "basic") return basicFor(options.token);
    if (options.mode === "bearer-realm") return `Bearer ${BEARER}`;
    return `Bearer ${options.token}`;
  };
  const challenge = (): Record<string, string> => {
    if (options.mode === "basic")
      return { "www-authenticate": 'Basic realm="Fly Registry"' };
    if (options.mode === "bearer-realm")
      return {
        "www-authenticate": `Bearer realm="${realm}",service="registry.fly.io",scope="repository:${options.app}:pull"`,
      };
    return {};
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const authorization = request.headers.get("authorization");
      seen.push({
        method: request.method,
        path: `${url.pathname}${url.search}`,
        accept: request.headers.get("accept"),
        authorization,
      });
      if (url.pathname === "/token")
        return authorization === basicFor(options.token)
          ? Response.json({ token: BEARER })
          : new Response(null, { status: 401 });
      if (url.pathname !== `/v2/${options.app}/manifests/${options.tag}`)
        return Response.json(
          { errors: [{ code: "MANIFEST_UNKNOWN" }] },
          { status: 404 },
        );
      if (authorization !== accepted())
        return new Response(null, { status: 401, headers: challenge() });
      if (!published || lag-- > 0)
        return Response.json(
          { errors: [{ code: "MANIFEST_UNKNOWN" }] },
          { status: 404 },
        );
      const accept = request.headers.get("accept") ?? "";
      if (!accept.includes(OCI_INDEX) || !accept.includes(DOCKER_LIST))
        return new Response(null, { status: 406 });
      return new Response(null, {
        status: options.authorizedStatus ?? 200,
        headers: {
          "content-type": OCI_INDEX,
          "docker-content-digest": options.digest,
        },
      });
    },
  });
  return {
    origin: `http://127.0.0.1:${server.port}`,
    seen,
    /** The tag appears in the registry; its first `behind` authorized manifest requests still answer 404. */
    publish: (behind = 0) => {
      published = true;
      lag = behind;
    },
    stop: () => server.stop(true),
  };
}
