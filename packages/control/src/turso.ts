import { type } from "arktype";

const DatabaseName = type("string").matching(/^[a-z0-9-]{1,64}$/);
const Slug = type("string").matching(/^[a-z0-9-]{1,64}$/);
const DatabaseHostname = type("string").matching(/^[a-z0-9-]+\.turso\.io$/);
const CreatedDatabase = type({
  database: {
    DbId: "string > 0",
    Hostname: DatabaseHostname,
    Name: DatabaseName,
  },
});
const RetrievedDatabase = type({
  database: {
    DbId: "string > 0",
    Hostname: DatabaseHostname,
    Name: DatabaseName,
    group: Slug,
  },
});
const MintedToken = type({ jwt: "string > 0" });

export interface TursoDatabase {
  id: string;
  hostname: string;
  name: string;
  group: string;
}

export interface TursoCreatedDatabase {
  id: string;
  hostname: string;
  name: string;
}

export interface TursoProvider {
  inspect(name: string): Promise<TursoDatabase | null>;
  create(name: string): Promise<TursoCreatedDatabase | "already_exists">;
  mint(name: string): Promise<string>;
}

export interface TursoProviderConfig {
  organization: string;
  group: string;
  managementToken: string;
}

export type TursoRequest = (
  url: r<string>,
  options: re<RequestInit>,
) => Promise<Response>;

export function createTursoProvider(
  config: r<TursoProviderConfig>,
  request: r<TursoRequest> = fetch,
): TursoProvider {
  const organization = Slug.assert(config.organization);
  Slug.assert(config.group);
  if (
    config.managementToken.length === 0 ||
    /[\r\n]/u.test(config.managementToken)
  ) {
    throw new Error("Invalid Turso management token");
  }
  const base = `https://api.turso.tech/v1/organizations/${organization}/databases`;
  const headers = {
    Authorization: `Bearer ${config.managementToken}`,
  };

  return {
    async inspect(name: string): Promise<TursoDatabase | null> {
      const target = DatabaseName.assert(name);
      const response = await request(`${base}/${target}`, {
        headers,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 404) return null;
      if (response.status !== 200)
        throw new Error("Turso database inspection failed");
      let parsed: typeof RetrievedDatabase.infer;
      try {
        parsed = RetrievedDatabase.assert(await response.json());
      } catch {
        throw new Error("Invalid Turso database inspection response");
      }
      if (parsed.database.Name !== target) {
        throw new Error("Turso database name mismatch");
      }
      return {
        id: parsed.database.DbId,
        hostname: parsed.database.Hostname,
        name: parsed.database.Name,
        group: parsed.database.group,
      };
    },
    async create(
      name: string,
    ): Promise<TursoCreatedDatabase | "already_exists"> {
      const target = DatabaseName.assert(name);
      const response = await request(base, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: target, group: config.group }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 409) return "already_exists";
      if (response.status !== 200)
        throw new Error("Turso database creation failed");
      let parsed: typeof CreatedDatabase.infer;
      try {
        parsed = CreatedDatabase.assert(await response.json());
      } catch {
        throw new Error("Invalid Turso database creation response");
      }
      if (parsed.database.Name !== target) {
        throw new Error("Turso database name mismatch");
      }
      return {
        id: parsed.database.DbId,
        hostname: parsed.database.Hostname,
        name: parsed.database.Name,
      };
    },
    async mint(name: string): Promise<string> {
      const target = DatabaseName.assert(name);
      const response = await request(
        `${base}/${target}/auth/tokens?expiration=15m&authorization=full-access`,
        {
          method: "POST",
          headers,
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (response.status !== 200)
        throw new Error("Turso SQL token mint failed");
      try {
        return MintedToken.assert(await response.json()).jwt;
      } catch {
        throw new Error("Invalid Turso SQL token response");
      }
    },
  };
}
