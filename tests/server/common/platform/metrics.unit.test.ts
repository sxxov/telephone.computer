import { expect, test } from "bun:test";
import { createRegistry } from "@server/common/platform/metrics";

test("registry renders zero-valued collectors and an empty registry", () => {
  const registry = createRegistry();
  expect(registry.render()).toBe("");
  registry.counter("requests_total");
  registry.gauge("in_flight");
  expect(registry.render()).toBe(
    "# TYPE requests_total counter\nrequests_total 0\n# TYPE in_flight gauge\nin_flight 0\n",
  );
});

test("counter separates labelled series and gauge supports in-flight accounting", () => {
  const registry = createRegistry();
  const counter = registry.counter("requests_total", ["method", "status"]);
  counter.inc(2, { status: 200, method: "GET" });
  counter.inc(1, { method: "GET", status: 200 });
  counter.inc(1, { method: "POST", status: 201 });
  const gauge = registry.gauge("in_flight");
  gauge.inc();
  gauge.inc(2);
  gauge.dec();
  expect(registry.render()).toContain(
    'requests_total{method="GET",status="200"} 3\n',
  );
  expect(registry.render()).toContain(
    'requests_total{method="POST",status="201"} 1\n',
  );
  expect(registry.render()).toContain("in_flight 2\n");
  gauge.set(-3);
  expect(registry.render()).toContain("in_flight -3\n");
});

test("histogram renders cumulative inclusive buckets with count and sum", () => {
  const registry = createRegistry();
  const histogram = registry.histogram(
    "latency_seconds",
    [0.1, 0.5, 1],
    ["route"],
  );
  histogram.observe(0.1, { route: "/health" });
  histogram.observe(0.5, { route: "/health" });
  histogram.observe(2, { route: "/health" });
  expect(registry.render()).toBe(
    "# TYPE latency_seconds histogram\n" +
      'latency_seconds_bucket{route="/health",le="0.1"} 1\n' +
      'latency_seconds_bucket{route="/health",le="0.5"} 2\n' +
      'latency_seconds_bucket{route="/health",le="1"} 2\n' +
      'latency_seconds_bucket{route="/health",le="+Inf"} 3\n' +
      'latency_seconds_sum{route="/health"} 2.6\n' +
      'latency_seconds_count{route="/health"} 3\n',
  );
});

test("histogram supports an empty fixed bucket list", () => {
  const registry = createRegistry();
  registry.histogram("duration", []).observe(2);
  expect(registry.render()).toBe(
    '# TYPE duration histogram\nduration_bucket{le="+Inf"} 1\nduration_sum 2\nduration_count 1\n',
  );
});

test("invalid collector definitions and sample-name collisions are rejected", () => {
  const registry = createRegistry();
  for (const name of ["", "bad-name", "bad\n", "1first"]) {
    expect(() => registry.counter(name)).toThrow(TypeError);
  }
  expect(() => registry.counter("content", ["content"])).toThrow(TypeError);
  expect(() => registry.counter("duplicate", ["route", "route"])).toThrow(
    TypeError,
  );
  for (const buckets of [[1, 1], [2, 1], [NaN], [Infinity]]) {
    expect(() => registry.histogram("bad_buckets", buckets)).toThrow(TypeError);
  }
  registry.histogram("latency", [1]);
  expect(() => registry.counter("latency_bucket")).toThrow(TypeError);
  expect(() => registry.gauge("latency")).toThrow(TypeError);
  registry.counter("another_sum");
  expect(() => registry.histogram("another", [1])).toThrow(TypeError);
});

test("labels reject undeclared names, missing values and raw content", () => {
  const registry = createRegistry();
  const counter = registry.counter("requests_total", ["route"]);
  for (const labels of [
    {},
    { method: "GET" },
    { route: "/health", content: "private" },
    { route: "private message" },
    { route: "secret\n" },
    { route: "" },
    { route: "x".repeat(129) },
    { route: Infinity },
  ]) {
    expect(() => counter.inc(1, labels)).toThrow(TypeError);
  }
  expect(registry.render()).toBe("# TYPE requests_total counter\n");
});

test("invalid numbers cannot change observations or decrement counters", () => {
  const registry = createRegistry();
  const counter = registry.counter("requests_total");
  const gauge = registry.gauge("in_flight");
  const histogram = registry.histogram("duration", [1]);
  const before = registry.render();
  for (const value of [NaN, Infinity, -Infinity]) {
    expect(() => counter.inc(value)).toThrow(TypeError);
    expect(() => gauge.set(value)).toThrow(TypeError);
    expect(() => gauge.inc(value)).toThrow(TypeError);
    expect(() => gauge.dec(value)).toThrow(TypeError);
    expect(() => histogram.observe(value)).toThrow(TypeError);
  }
  expect(() => counter.inc(-1)).toThrow(RangeError);
  expect(() => gauge.inc(-1)).toThrow(RangeError);
  expect(() => gauge.dec(-1)).toThrow(RangeError);
  expect(registry.render()).toBe(before);
});
