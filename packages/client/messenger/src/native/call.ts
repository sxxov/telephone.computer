import { ArkErrors, type Type } from "arktype";
import { parseResponse } from "@common/contracts/parse-response";

// The typed call wrappers the generated bridge (bridge.ts) is made of. They
// live here, not in the generated file, so the generated file only grows with
// the methods it names and stays under the source size bound.

/** What a native call needs of the Expo module: the one request/response call. */
interface NativeCaller {
  call(network: string, method: string, request: string): Promise<string>;
}

/** What a platform call needs of the Expo module. */
interface PlatformCaller {
  callPlatform(method: string, request: string): Promise<string>;
}

function encodeRequest(
  method: string,
  schema: Type,
  request: unknown,
): { network: string; body: string } {
  const checked: unknown = schema(request);
  if (checked instanceof ArkErrors)
    throw new Error(`Invalid native ${method} request`, { cause: checked });
  if (
    typeof checked !== "object" ||
    checked === null ||
    !("network" in checked) ||
    typeof checked.network !== "string"
  )
    throw new Error(`Native ${method} requests name their network`);
  return { network: checked.network, body: JSON.stringify(checked) };
}

/** Whether a response is the kind `parseResponse` answers for a shape it does not know. */
export function isUnsupported(
  value: unknown,
): value is { kind: "unsupported" } {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "unsupported"
  );
}

/** The JSON a native module sent, or undefined when it is not JSON. */
export function parseJson(raw: unknown): unknown {
  if (typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function decodeResponse<S extends Type>(
  method: string,
  schema: S,
  raw: string,
): S["infer"] {
  const result = parseResponse(schema, parseJson(raw));
  if (result instanceof ArkErrors || isUnsupported(result))
    throw new Error(`Invalid native ${method} response`, { cause: result });
  return result;
}

/** One typed native call: its request is checked and sent, its response parsed. */
export function nativeMethod<Q extends Type, S extends Type>(
  native: NativeCaller,
  method: string,
  request: Q,
  response: S,
): (value: r<Q["infer"]>) => Promise<S["infer"]> {
  return async (value: r<Q["infer"]>): Promise<S["infer"]> => {
    const encoded = encodeRequest(method, request, value);
    return decodeResponse(
      method,
      response,
      await native.call(encoded.network, method, encoded.body),
    );
  };
}

/** One typed platform call: no connection, so its request names no network. */
export function platformMethod<Q extends Type, S extends Type>(
  native: PlatformCaller,
  method: string,
  request: Q,
  response: S,
): (value: r<Q["infer"]>) => Promise<S["infer"]> {
  return async (value: r<Q["infer"]>): Promise<S["infer"]> => {
    const checked: unknown = request(value);
    if (checked instanceof ArkErrors)
      throw new Error(`Invalid native ${method} request`, { cause: checked });
    return decodeResponse(
      method,
      response,
      await native.callPlatform(method, JSON.stringify(checked)),
    );
  };
}
