import type { RecordValue } from "../valid/signatures";

type Type = { value: string }; // expect-handle-name
declare function fakeArkSchema<S extends Type>(schema: S): void;

declare function missing(value: RecordValue): void; // expect-readonly
declare function readonlyMissing(value: Readonly<RecordValue>): void; // expect-readonly
declare function tuple(value: [number, string]): void; // expect-readonly
declare function optional(value?: RecordValue): void; // expect-readonly
declare function mixed(value: r<RecordValue> | { extra: number }): void; // expect-readonly
// The rule cannot see intent split inside an intersection.
declare function intersection(value: r<RecordValue> & wr<{ extra: number }>): void; // expect-readonly
declare function rest(...values: RecordValue[]): void; // expect-readonly
declare function nestedSignature(callback: (value: RecordValue) => void): void; // expect-readonly

export const arrow = (value: RecordValue) => value.value; // expect-readonly
export const destructured = ({ value }: RecordValue) => value; // expect-readonly

export class Parameters {
  constructor(public state: RecordValue) {} // expect-readonly
  method(value: RecordValue): void {} // expect-readonly
  set value(input: RecordValue) {} // expect-readonly
}
