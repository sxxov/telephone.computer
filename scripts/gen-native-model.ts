import { AppError } from "@server/common/platform/errors";

export type FieldType =
  | {
      kind: "string";
      min: number | undefined;
      max: number | undefined;
      pattern: string | undefined;
      options: string[] | undefined;
    }
  | { kind: "integer"; min: number | undefined; max: number | undefined }
  | { kind: "boolean" }
  | {
      kind: "array";
      items: FieldType;
      min: number | undefined;
      max: number | undefined;
    }
  | { kind: "object"; name: string }
  | { kind: "nullable"; inner: FieldType };

export interface Field {
  json: string;
  go: string;
  type: FieldType;
  optional: boolean;
}

export interface Struct {
  name: string;
  fields: Field[];
  closed: boolean;
}

interface Method {
  name: string;
  request: string;
  response: string;
}

export interface NativeModel {
  structs: Struct[];
  methods: Method[];
  events: { name: string; payload: string }[];
  constants: { name: string; value: number }[];
}

/** Any schema that can describe itself as JSON Schema, such as an ArkType type. */
interface SchemaSource {
  toJsonSchema(): unknown;
}

export interface NativeRegistry {
  methods: Record<string, { request: SchemaSource; response: SchemaSource }>;
  events: Record<string, SchemaSource>;
  types: Record<string, SchemaSource>;
  constants: Record<string, number>;
}

type Schema = Record<string, unknown>;

function fail(reason: string): never {
  throw new AppError("native_schema_unsupported", { cause: new Error(reason) });
}

function asSchema(value: unknown, where: string): Schema {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return fail(`${where} is not a schema object`);
  return Object.fromEntries(Object.entries(value));
}

function optionalNumber(schema: r<Schema>, key: string): number | undefined {
  const value = schema[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    return fail(`${key} must be a safe integer`);
  return value;
}

function strings(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    return fail(`${where} must list strings`);
  return value.map(String);
}

/** The Go field name for a JSON key: `connectionId` becomes `ConnectionID`. */
export function goFieldName(key: string): string {
  const pascal = key.charAt(0).toUpperCase() + key.slice(1);
  return pascal.replace(/Id(?=$|[A-Z])/g, "ID");
}

function canonical(schema: unknown): string {
  if (Array.isArray(schema)) return `[${schema.map(canonical).join(",")}]`;
  if (typeof schema !== "object" || schema === null)
    return JSON.stringify(schema);
  const entries = Object.entries(schema)
    .filter(([key]: r<[string, unknown]>) => key !== "$schema")
    .sort(([a]: r<[string, unknown]>, [b]: r<[string, unknown]>) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
  return `{${entries
    .map(
      ([key, value]: r<[string, unknown]>) =>
        `${JSON.stringify(key)}:${canonical(value)}`,
    )
    .join(",")}}`;
}

class ModelBuilder {
  readonly structs = new Map<string, Struct>();
  readonly #shapes = new Map<string, string>();
  readonly #named = new Map<string, string>();

  constructor(types: r<Record<string, SchemaSource>>) {
    for (const [name, schema] of Object.entries(types))
      this.#named.set(canonical(schema.toJsonSchema()), name);
  }

  field(schema: r<Schema>, hint: string): FieldType {
    if (Array.isArray(schema.anyOf)) return this.#nullable(schema, hint);
    if (schema.enum !== undefined || schema.const !== undefined)
      return {
        kind: "string",
        min: undefined,
        max: undefined,
        pattern: undefined,
        options: strings(schema.enum ?? [schema.const], `${hint} enum`),
      };
    switch (schema.type) {
      case "string":
        return this.#string(schema);
      case "integer":
        return {
          kind: "integer",
          min: optionalNumber(schema, "minimum"),
          max: optionalNumber(schema, "maximum"),
        };
      case "boolean":
        return { kind: "boolean" };
      case "array":
        return {
          kind: "array",
          items: this.field(asSchema(schema.items, `${hint} items`), hint),
          min: optionalNumber(schema, "minItems"),
          max: optionalNumber(schema, "maxItems"),
        };
      case "object":
        return { kind: "object", name: this.object(schema, hint) };
      default:
        return fail(`${hint} has an unsupported schema type`);
    }
  }

  object(schema: r<Schema>, hint: string): string {
    const shape = canonical(schema);
    const name = this.#named.get(shape) ?? hint;
    const known = this.#shapes.get(name);
    if (known !== undefined) {
      if (known !== shape) fail(`${name} names two different shapes`);
      return name;
    }
    this.#shapes.set(name, shape);
    const required = new Set(strings(schema.required ?? [], `${name} keys`));
    const properties = asSchema(schema.properties, `${name} properties`);
    const fields = Object.entries(properties).map(
      ([key, value]: r<[string, unknown]>): Field => ({
        json: key,
        go: goFieldName(key),
        type: this.field(
          asSchema(value, `${name}.${key}`),
          name + goFieldName(key),
        ),
        optional: !required.has(key),
      }),
    );
    this.structs.set(name, {
      name,
      fields,
      closed: schema.additionalProperties === false,
    });
    return name;
  }

  #string(schema: r<Schema>): FieldType {
    const pattern = schema.pattern;
    if (pattern !== undefined && typeof pattern !== "string")
      fail("pattern must be a string");
    return {
      kind: "string",
      min: optionalNumber(schema, "minLength"),
      max: optionalNumber(schema, "maxLength"),
      pattern,
      options: undefined,
    };
  }

  #nullable(schema: r<Schema>, hint: string): FieldType {
    const branches = Array.isArray(schema.anyOf) ? schema.anyOf : [];
    const kept = branches.filter(
      (branch: unknown) => canonical(branch) !== canonical({ type: "null" }),
    );
    // A union of literals or null (`'a' | 'b' | null`) lists each literal as its own branch: one enum, or null.
    const consts = kept.map((branch: unknown) => asSchema(branch, hint).const);
    if (
      kept.length > 1 &&
      kept.length === branches.length - 1 &&
      consts.every((value: unknown) => value !== undefined)
    )
      return {
        kind: "nullable",
        inner: this.field({ enum: consts }, hint),
      };
    if (branches.length !== 2 || kept.length !== 1)
      fail(`${hint} unions other than T | null are unsupported`);
    return {
      kind: "nullable",
      inner: this.field(asSchema(kept[0], hint), hint),
    };
  }
}

export function buildNativeModel(registry: r<NativeRegistry>): NativeModel {
  const builder = new ModelBuilder(registry.types);
  const methods = Object.entries(registry.methods).map(
    ([name, method]: r<
      [string, { request: SchemaSource; response: SchemaSource }]
    >) => ({
      name,
      request: builder.object(
        asSchema(method.request.toJsonSchema(), `${name} request`),
        `${name}Request`,
      ),
      response: builder.object(
        asSchema(method.response.toJsonSchema(), `${name} response`),
        `${name}Response`,
      ),
    }),
  );
  for (const { name, request } of methods) {
    const struct = builder.structs.get(request);
    const network = struct?.fields.find((field) => field.json === "network");
    if (!struct?.closed || network === undefined || network.optional)
      fail(`${name} requests must be closed and name their network`);
  }
  const events = Object.entries(registry.events).map(
    ([name, payload]: r<[string, SchemaSource]>) => ({
      name,
      payload: builder.object(
        asSchema(payload.toJsonSchema(), `${name} payload`),
        `${name}Payload`,
      ),
    }),
  );
  return {
    structs: [...builder.structs.values()].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    ),
    methods,
    events,
    constants: Object.entries(registry.constants).map(
      ([name, value]: r<[string, number]>) => ({ name, value }),
    ),
  };
}
