export type WriteState = {
  value: number;
  removable?: number;
  nested: { value: number; removable?: number };
  items: number[];
  update(): void;
};
export type Brand = { readonly brand: unique symbol };
export type EscapeState = {
  nested: { a: number };
  maybe: string | { a: number };
  raw: unknown;
  unchecked: any;
  intersection: { a: number } & Brand;
  items: number[];
  callback(): void;
};
declare function acceptWrite(value: wr<WriteState>): void;
declare function acceptNested(value: re<WriteState>): void;
declare function acceptChild(value: wr<WriteState["nested"]>): void;
declare function acceptNestedChild(value: re<WriteState["nested"]>): void;
declare function acceptGeneric<T extends wr<WriteState>>(value: T): void;
declare function acceptRest(...values: readonly wr<WriteState>[]): void;

export function assignment(value: wr<WriteState>) {
  value.value = 1;
}
export function update(value: wr<WriteState>) {
  value.value++;
}
export function deletion(value: wr<WriteState>) {
  delete value.removable;
}
export function computed(value: wr<WriteState>) {
  value["value"] = 1;
}
export function method(value: wr<WriteState>) {
  value.update();
}
export function returned(value: wr<WriteState>) {
  return value;
}
export function property(value: wr<WriteState>) {
  return { value };
}
export function objectLiteralRoot(value: wr<EscapeState>) {
  return { k: value };
}
export function objectLiteralSubtree(value: re<EscapeState>) {
  return { k: value.nested };
}
export function arrayLiteralRoot(value: wr<EscapeState>) {
  return [value];
}
export function arrayLiteralSubtree(value: re<EscapeState>) {
  return [value.nested];
}
export function assignedProperty(value: wr<WriteState>) {
  const holder: { state?: WriteState } = {};
  holder.state = value;
}
export function collection(value: wr<WriteState>) {
  const values: WriteState[] = [];
  values.push(value);
}
export function computedCollection(value: wr<WriteState>) {
  const values: WriteState[] = [];
  values["push"](value);
}
export function handoffWrite(value: wr<WriteState>) {
  acceptWrite(value);
}
export function handoffNested(value: wr<WriteState>) {
  acceptNested(value);
}
export function handoffGeneric(value: wr<WriteState>) {
  acceptGeneric<wr<WriteState>>(value);
}
export function handoffRest(value: wr<WriteState>) {
  acceptRest(value, value);
}
export function restElements(...values: readonly wr<WriteState>[]) {
  values[0]!.value++;
}
export function memberAlias(value: wr<WriteState>) {
  const child = value.nested;
  child.value = 1;
}
export function closure(value: wr<WriteState>) {
  return () => {
    value.value++;
  };
}
export function nestedAssignment(value: re<WriteState>) {
  value.nested.value = 1;
}
export function nestedUpdate(value: re<WriteState>) {
  value.nested.value++;
}
export function nestedDelete(value: re<WriteState>) {
  delete value.nested.removable;
}
export function nestedComputed(value: re<WriteState>) {
  value["nested"]["value"] = 1;
}
export function nestedMethod(value: re<WriteState>) {
  value.items.push(1);
}
export function subtreeWriteHandoff(value: re<WriteState>) {
  acceptChild(value.nested);
}
export function subtreeNestedHandoff(value: re<WriteState>) {
  acceptNestedChild(value.nested);
}
export function rootNestedHandoff(value: re<WriteState>) {
  acceptNested(value);
}
export function subtreeReturn(value: re<WriteState>) {
  return value.nested;
}
export function subtreeProperty(value: re<WriteState>) {
  return { state: value.nested };
}
export function subtreeAssignedProperty(value: re<WriteState>) {
  const holder: { state?: WriteState["nested"] } = {};
  holder.state = value.nested;
}
export function subtreeCollection(value: re<WriteState>) {
  const values: WriteState["nested"][] = [];
  values.push(value.nested);
}
export function nestedClosure(value: re<WriteState>) {
  return () => {
    value.nested.value++;
  };
}
export function nestedMemberAlias(value: re<WriteState>) {
  const child = value.nested;
  child.value++;
}
export function unionBoth(value: wr<WriteState> | re<WriteState>) {
  value.nested.value++;
}
export function intersection(
  value: wr<r<{ value: number }> & { extra: number }>,
) {
  value.extra++;
}
export function objectReturn(value: wr<EscapeState>) {
  return value.nested;
}
export function nestedObjectReturn(value: re<EscapeState>) {
  return value.nested;
}
export function possibleReference(value: wr<EscapeState>) {
  return value.maybe;
}
export function nestedPossibleReference(value: re<EscapeState>) {
  return value.maybe;
}
export function unknownReference(value: wr<EscapeState>) {
  return value.raw;
}
export function nestedUnknownReference(value: re<EscapeState>) {
  return value.raw;
}
export function anyReference(value: wr<EscapeState>) {
  return value.unchecked;
}
export function brandedObject(value: wr<EscapeState>) {
  return value.intersection;
}
export function arrayReference(value: wr<EscapeState>) {
  return value.items;
}
export function functionReference(value: wr<EscapeState>) {
  return value.callback;
}
export function unconstrainedReference<T>(value: wr<{ raw: T }>) {
  return value.raw;
}
export function objectConstraint<T extends object>(value: wr<{ raw: T }>) {
  return value.raw;
}
export function overload(value: wr<WriteState>): void;
export function overload(value: unknown) {}
export class ParameterProperty {
  constructor(public value: wr<WriteState>) {}
}
export function assertedRoot(value: wr<WriteState>) {
  (value as WriteState).value++;
}
export function assertedMember(value: wr<WriteState>) {
  (value.nested as WriteState["nested"]).value++;
}
export function satisfiesRoot(value: wr<WriteState>) {
  (value satisfies WriteState).value++;
}
export function nonnullRoot(value: wr<WriteState> | null) {
  value!.value++;
}
export const parenthesizedRoot = (value: wr<WriteState>) => (value.value = 1);
