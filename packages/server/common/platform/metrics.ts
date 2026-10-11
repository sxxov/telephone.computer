import { LOG_FIELD_NAMES } from "./logger";

type Labels = Record<string, string | number>;
type Metric = { kind: string; render: () => readonly string[] };
type Histogram = { buckets: number[]; count: number; sum: number };

const namePattern = /^[A-Za-z_:][A-Za-z0-9_:]*$/;
const valuePattern = /^[A-Za-z0-9_.:\/-]{1,128}$/;

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new TypeError("Invalid metric value");
  return value;
}

function increment(value: number): number {
  if (finite(value) < 0) throw new RangeError("Invalid metric increment");
  return value;
}

function labelText(names: readonly string[], labels: r<Labels>): string {
  if (Object.keys(labels).length !== names.length)
    throw new TypeError("Invalid metric labels");
  return names
    .map((name: string) => {
      if (!Object.hasOwn(labels, name))
        throw new TypeError("Invalid metric labels");
      const value = labels[name];
      if (typeof value === "number") finite(value);
      else if (
        typeof value !== "string" ||
        valuePattern.exec(value)?.[0] !== value
      ) {
        throw new TypeError("Invalid metric label value");
      }
      return `${name}="${value}"`;
    })
    .join(",");
}

function sample(name: string, labels: string, value: number): string {
  return `${name}${labels ? `{${labels}}` : ""} ${value}`;
}

function histogramLines(
  name: string,
  bounds: readonly number[],
  labels: string,
  value: r<Histogram>,
): readonly string[] {
  const prefix = labels ? `${labels},` : "";
  const lines = bounds.map((bound: number, index: number) =>
    sample(`${name}_bucket`, `${prefix}le="${bound}"`, value.buckets[index]!),
  );
  lines.push(
    sample(`${name}_bucket`, `${prefix}le="+Inf"`, value.count),
    sample(`${name}_sum`, labels, value.sum),
    sample(`${name}_count`, labels, value.count),
  );
  return lines;
}

class Registry {
  readonly #metrics = new Map<string, Metric>();
  readonly #sampleNames = new Set<string>();

  #register(
    name: string,
    kind: string,
    labelNames: readonly string[],
    suffixes: readonly string[],
    render: r<() => readonly string[]>,
  ): void {
    if (namePattern.exec(name)?.[0] !== name)
      throw new TypeError("Invalid metric name");
    if (
      new Set(labelNames).size !== labelNames.length ||
      labelNames.some((label: string) => !LOG_FIELD_NAMES.has(label))
    ) {
      throw new TypeError("Invalid metric label names");
    }
    const names = [
      name,
      ...suffixes.map((suffix: string) => `${name}${suffix}`),
    ];
    if (names.some((entry: string) => this.#sampleNames.has(entry)))
      throw new TypeError("Duplicate metric name");
    for (const entry of names) this.#sampleNames.add(entry);
    this.#metrics.set(name, { kind, render });
  }

  counter(name: string, labelNames: readonly string[] = []) {
    const values = new Map<string, number>();
    if (labelNames.length === 0) values.set("", 0);
    this.#register(name, "counter", labelNames, [], () =>
      [...values].map(([labels, value]) => sample(name, labels, value)),
    );
    return {
      inc: (amount = 1, labels: r<Labels> = {}) => {
        increment(amount);
        const key = labelText(labelNames, labels);
        values.set(key, finite((values.get(key) ?? 0) + amount));
      },
    };
  }

  gauge(name: string, labelNames: readonly string[] = []) {
    const values = new Map<string, number>();
    if (labelNames.length === 0) values.set("", 0);
    this.#register(name, "gauge", labelNames, [], () =>
      [...values].map(([labels, value]) => sample(name, labels, value)),
    );
    return {
      set: (value: number, labels: r<Labels> = {}) => {
        finite(value);
        values.set(labelText(labelNames, labels), value);
      },
      inc: (amount = 1, labels: r<Labels> = {}) => {
        increment(amount);
        const key = labelText(labelNames, labels);
        values.set(key, finite((values.get(key) ?? 0) + amount));
      },
      dec: (amount = 1, labels: r<Labels> = {}) => {
        increment(amount);
        const key = labelText(labelNames, labels);
        values.set(key, finite((values.get(key) ?? 0) - amount));
      },
    };
  }

  histogram(
    name: string,
    buckets: readonly number[],
    labelNames: readonly string[] = [],
  ) {
    for (const [index, bound] of buckets.entries()) {
      if (
        !Number.isFinite(bound) ||
        (index > 0 && bound <= buckets[index - 1]!)
      )
        throw new TypeError("Invalid histogram buckets");
    }
    const values = new Map<string, Histogram>();
    if (labelNames.length === 0)
      values.set("", { buckets: buckets.map(() => 0), count: 0, sum: 0 });
    this.#register(
      name,
      "histogram",
      labelNames,
      ["_bucket", "_sum", "_count"],
      () =>
        [...values].flatMap(([labels, value]) =>
          histogramLines(name, buckets, labels, value),
        ),
    );
    return {
      observe: (observation: number, labels: r<Labels> = {}) => {
        finite(observation);
        const key = labelText(labelNames, labels);
        const value = values.get(key) ?? {
          buckets: buckets.map(() => 0),
          count: 0,
          sum: 0,
        };
        const sum = finite(value.sum + observation);
        for (const [index, bound] of buckets.entries()) {
          if (observation <= bound) value.buckets[index]!++;
        }
        value.count++;
        value.sum = sum;
        values.set(key, value);
      },
    };
  }

  render(): string {
    const lines: string[] = [];
    for (const [name, metric] of this.#metrics) {
      lines.push(`# TYPE ${name} ${metric.kind}`, ...metric.render());
    }
    return lines.length ? `${lines.join("\n")}\n` : "";
  }
}

export function createRegistry() {
  return new Registry();
}
