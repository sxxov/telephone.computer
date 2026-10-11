import { ArkErrors, type Type } from "arktype";
import { AppError } from "./errors";

export function loadEnv<S extends Type>(
  schema: S,
  source: r<Record<string, string | undefined>> = process.env,
): S["infer"] {
  const result = schema(source);
  if (!(result instanceof ArkErrors)) return result;

  const keys = new Set<string>();
  for (const error of result) {
    const key = error.path[0];
    if (typeof key === "string") keys.add(key);
  }
  const error = new AppError("env_invalid", {});
  error.message = `env_invalid: ${[...keys].sort().join(", ")}`;
  throw error;
}
