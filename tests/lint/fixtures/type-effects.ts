import type { RecordValue } from "./valid/signatures";

type State = {
  value: number;
  nested: { count: number };
  readonly fixed: number;
};

export function deep(input: r<State>): void {
  // expect-type-error 2540
  input.nested.count = 1;
  // expect-type-error 2540
  input.value = 1;
}

export function shallow(input: re<State>): void {
  input.nested.count = 1;
  // expect-type-error 2540
  input.value = 1;
}

export function write(output: wr<State>): void {
  output.value = 1;
  output.nested.count = 1;
  // expect-type-error 2540
  output.fixed = 1;
}

export function array(input: r<number[]>): void {
  // expect-type-error 2339
  input.push(1);
}

export function unsafe(input: r<State>): void {
  // Avoid copying input before updating its nested counter.
  const writable = input as wr.unsafe<typeof input>;
  writable.nested.count = 1;
  writable.value = 1;
}

export function writableDeep(input: wr.unsafe<State>): void {
  input.nested.count = 1;
  // wr.unsafe keeps readonly declared on the source type.
  // expect-type-error 2540
  input.fixed = 1;
}

export function unlocksAddedReadonly(input: wr.unsafe<r<State>>): void {
  input.nested.count = 1;
  input.value = 1;
}

export function intersection(value: wr<r<RecordValue> & { extra: number }>): void {
  value.extra = 1;
  // expect-type-error 2540
  value.value = 1;
}
