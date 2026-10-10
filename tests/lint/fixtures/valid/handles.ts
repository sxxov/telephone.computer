import type { Type } from "arktype";
import type { Kysely, Transaction } from "kysely";
import type { Client } from "@libsql/client";
import type { ServerWebSocket } from "bun";

declare function schema(value: Type): void;
declare function database(value: Kysely<{}>): void;
declare function transaction(value: Transaction<{}>): void;
declare function client(value: Client): void;
declare function socket(value: ServerWebSocket<unknown>): void;
declare function libraryHandles(
  set: ReadonlySet<{ value: number }>,
  map: ReadonlyMap<string, { value: number }>,
  array: ReadonlyArray<{ value: number }>,
  signal: AbortSignal,
  request: Request,
  response: Response,
  headers: Headers,
  url: URL,
  socket: WebSocket,
): void;
export const inferredObjectCallback = [{ value: 1 }].map(
  (value) => value.value,
);
declare function consumesCallback(
  callback: (value: r<{ value: number }>) => void,
): void;
type ClientState = { value: number };
declare function handleNamePrefix(value: r<ClientState>): void;
