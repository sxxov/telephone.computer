import type { Brand, WriteState } from "../wr-must-write/valid/cases";
declare function acceptWrite(value: wr<WriteState>): void;

// expect-wr
export function never(value: wr<WriteState>) {}
// expect-wr
export function readOnly(value: wr<WriteState>) {
  return value.value;
}
// expect-wr
export function shadow(value: wr<WriteState>) {
  return (value: wr<{ value: number }>) => {
    value.value++;
  };
}
// expect-re
export function rootAssignment(value: re<WriteState>) {
  // expect-type-error 2540
  value.value = 1;
}
// expect-re
export function rootUpdate(value: re<WriteState>) {
  // expect-type-error 2540
  value.value++;
}
// expect-re
export function rootDelete(value: re<WriteState>) {
  // expect-type-error 2704
  delete value.removable;
}
// expect-re
export function rootMethod(value: re<WriteState>) {
  value.update();
}
// expect-re
export function rootReturn(value: re<WriteState>) {
  return value;
}
// expect-re
export function rootProperty(value: re<WriteState>) {
  return { value };
}
// expect-re
export function arrayLiteralReadonlyRoot(value: re<WriteState>) {
  return [value];
}
// expect-re
export function rootAssignedProperty(value: re<WriteState>) {
  const holder: { state?: re<WriteState> } = {};
  holder.state = value;
}
// expect-re
export function rootCollection(value: re<WriteState>) {
  const values: re<WriteState>[] = [];
  values.push(value);
}
// expect-re
export function rootWriteHandoff(value: re<WriteState>) {
  acceptWrite(value);
}
// expect-re
export function unionRootOnly(value: wr<WriteState> | re<WriteState>) {
  // expect-type-error 2540
  value.value++;
}
// expect-wr-re
export function twoIntentsNever(value: wr<WriteState> | re<WriteState>) {}
// expect-wr
export function aliasChain(value: wr<WriteState>) {
  const first = value.nested;
  const second = first;
  second.value++;
}
export class NestedParameterProperty {
  // expect-re
  constructor(public value: re<WriteState>) {}
}
// expect-re
export function primitiveReturn(value: re<{ value: number }>) {
  return value.value;
}
// expect-wr
export function brandedPrimitive(value: wr<{ id: string & Brand }>) {
  return value.id;
}
// expect-re
export function nestedBrandedPrimitive(value: re<{ id: string & Brand }>) {
  return value.id;
}
export function allPrimitiveUnion(
  // expect-wr
  value: wr<{ value: string | number | null }>,
) {
  return value.value;
}
// expect-wr
export function literalReturn(value: wr<{ value: "literal" }>) {
  return value.value;
}
// expect-wr
export function templateReturn(value: wr<{ value: `id-${number}` }>) {
  return value.value;
}
enum ScalarEnum {
  First,
  Second,
}
// expect-wr
export function enumReturn(value: wr<{ value: ScalarEnum }>) {
  return value.value;
}
// expect-wr
export function primitiveConstraint<T extends string>(value: wr<{ raw: T }>) {
  return value.raw;
}
// expect-wr
export function primitiveProperty(value: wr<{ value: number }>) {
  return { value: value.value };
}
// expect-wr
export function objectLiteralPrimitive(value: wr<WriteState>) {
  return { k: value.value };
}
// expect-wr
export function arrayLiteralPrimitive(value: wr<WriteState>) {
  return [value.value];
}
// expect-wr
export function primitiveCollection(value: wr<{ value: number }>) {
  const values: number[] = [];
  values.push(value.value);
}
// expect-wr
export function assertedShadow(value: wr<WriteState>) {
  return (value: wr<WriteState>) => {
    (value as WriteState).value++;
  };
}
