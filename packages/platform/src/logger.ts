const eventPattern = /^[a-z]+(\.[a-z_]+)+$/;
const stringPattern = /^[A-Za-z0-9_.:\/-]{1,128}$/;
export const LOG_FIELD_NAMES: ReadonlySet<string> = new Set([
  "requestId",
  "jobId",
  "tenantId",
  "groupId",
  "deviceId",
  "machineId",
  "kind",
  "state",
  "code",
  "errorClass",
  "attempt",
  "count",
  "bytes",
  "durationMs",
  "status",
  "method",
  "route",
  "model",
  "task",
  "tokensIn",
  "tokensOut",
  "costMicros",
  "schemaVersion",
  "port",
]);

type LoggerOptions = {
  service: string;
  sink?: (line: string) => void;
  strict?: boolean;
};

function validString(value: unknown): value is string {
  return typeof value === "string" && stringPattern.exec(value)?.[0] === value;
}

export function createLogger(options: r<LoggerOptions>) {
  if (!validString(options.service)) throw new TypeError("Invalid log service");
  const sink =
    options.sink ??
    ((line: string) => {
      process.stdout.write(line);
    });
  const strict = options.strict ?? process.env.NODE_ENV === "test";

  function write(
    level: string,
    event: string,
    fields: r<Record<string, unknown>>,
  ) {
    if (eventPattern.exec(event)?.[0] !== event)
      throw new TypeError("Invalid log event");
    const record: Record<string, string | number | boolean> = {
      level,
      service: options.service,
      event,
    };
    let droppedFields = 0;
    for (const [key, value] of Object.entries(fields)) {
      const valid =
        typeof value === "number" ||
        typeof value === "boolean" ||
        validString(value);
      if (!LOG_FIELD_NAMES.has(key) || !valid) {
        if (strict) throw new TypeError("Invalid log field");
        droppedFields++;
        continue;
      }
      record[key] = value;
    }
    if (droppedFields > 0) record.droppedFields = droppedFields;
    sink(`${JSON.stringify(record)}\n`);
  }

  return {
    debug: (event: string, fields: r<Record<string, unknown>>) =>
      write("debug", event, fields),
    info: (event: string, fields: r<Record<string, unknown>>) =>
      write("info", event, fields),
    warn: (event: string, fields: r<Record<string, unknown>>) =>
      write("warn", event, fields),
    error: (event: string, fields: r<Record<string, unknown>>) =>
      write("error", event, fields),
  };
}
