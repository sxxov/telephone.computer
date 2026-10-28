import type { WriteState } from "../wr-must-write/valid/cases";
type WritableAlias<T> = wr<T>;
type NestedAlias<T> = re<T>;

// renamed wr alias hides intent from the readonly rule (docs/agents/conventions.md)
// expect-readonly-next
declare function acceptAlias(value: WritableAlias<WriteState>): void;
// rest container must be readonly
// expect-readonly-next
declare function acceptRest(...values: wr<WriteState>[]): void;
// expect-readonly-next
declare function acceptNested(value: NestedAlias<WriteState>): void;

export function handoffAlias(value: wr<WriteState>) {
  acceptAlias(value);
}
export function handoffRest(value: wr<WriteState>) {
  acceptRest(value, value);
}
export function rootNestedHandoff(value: re<WriteState>) {
  acceptNested(value);
}
// expect-readonly-next
export function aliasWrite(value: WritableAlias<WriteState>) {
  value.value++;
}
// expect-readonly-next
export function aliasNested(value: NestedAlias<WriteState>) {
  value.nested.value++;
}
// expect-readonly-wr
export function aliasNever(value: WritableAlias<WriteState>) {}
// expect-readonly-re
export function nestedAliasNever(value: NestedAlias<WriteState>) {}
