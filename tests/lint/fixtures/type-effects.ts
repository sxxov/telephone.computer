type State = { value: number; nested: { count: number }; readonly fixed: number };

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
