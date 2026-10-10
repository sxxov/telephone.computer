import type { RecordValue, Example } from "../valid/signatures";

type Type = { value: string };
declare function fakeArkSchema<S extends Type>(schema: S): void; // expect-intent

declare function missing(value: RecordValue): void; // expect-intent
declare function readonlyMissing(value: Readonly<RecordValue>): void; // expect-intent
declare function array(value: readonly number[]): void; // expect-intent
declare function tuple(value: [number, string]): void; // expect-intent
declare function callable(callback: () => void): void; // expect-intent
declare function optional(value?: RecordValue): void; // expect-intent
declare function mixed(value: r<RecordValue> | { extra: number }): void; // expect-intent
declare function intersection(value: r<RecordValue> & { extra: number }): void; // expect-intent
declare function generic<T>(value: T): void; // expect-intent
declare function opaqueConstraint<T extends unknown>(value: T): void; // expect-intent
declare function constrained<T extends RecordValue>(value: T): void; // expect-intent
declare function constrainedRead<T extends r<RecordValue>>(value: T): void; // expect-intent
declare function rest(...values: RecordValue[]): void; // expect-intent
declare function receiver(this: RecordValue): void; // expect-intent
declare function handle(value: Date): void; // expect-intent
declare function anyValue(value: any): void; // expect-any
declare function wrappedAny(value: wr<any>): void; // expect-any
declare function readAny(value: r<any>): void; // expect-any
declare function shallowAny(value: re<any>): void; // expect-any
declare function nestedSignature(callback: r<(value: RecordValue) => void>): void; // expect-intent

export const arrow = (value: RecordValue) => value.value; // expect-intent
export const defaultValue = (value = { value: 1 }) => value.value; // expect-intent
export const anyDefault = (value = JSON.parse("null")) => value; // expect-any
export const destructured = ({ value }: RecordValue) => value; // expect-intent
export const destructuredArray = ([value]: RecordValue[]) => value; // expect-intent
export const callback = [{ value: 1 }].map(value => value.value); // expect-intent
export const contextual: (value: r<RecordValue>) => void = value => {}; // expect-intent
export const anyCallback = JSON.parse("[]").map((value: any) => value); // expect-any

export class Parameters {
  constructor(public state: RecordValue) {} // expect-intent
  method(value: RecordValue): void {} // expect-intent
  set value(input: RecordValue) {} // expect-intent
}
export interface Signatures {
  (value: RecordValue): void; // expect-intent
  new (value: RecordValue): Example; // expect-intent
  method(value: RecordValue): void; // expect-intent
}

type Choice<T> = T extends string ? string : RecordValue;
declare function conditional<T>(value: Choice<T>): void; // expect-intent
declare function indexed<T extends { item: RecordValue }>(value: T["item"]): void; // expect-intent
type Recursive = { next?: Recursive };
declare function recursive(value: Recursive): void; // expect-intent
type Either<T> = r<RecordValue> | T;
declare function aliasMixed(value: Either<RecordValue>): void; // expect-intent
type Naked<T> = T;
declare function nakedAlias(value: Naked<RecordValue>): void; // expect-intent
