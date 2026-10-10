import type { Type } from "arktype";

export type RecordValue = { value: number; nested: { value: number } };
export type Input<T> = r<T>;
export type Identity<T> = T;
type DefaultInput<T = r<RecordValue>> = T;

declare function scalar(
  value: string | number | boolean | bigint | symbol | null | undefined,
): void;
declare function opaque(value: unknown): void;
declare function impossible(value: never): void;
declare function genericScalar<T extends string | number>(value: T): void;
declare function arkSchema(schema: Type): void;
declare function constrainedArkSchema<S extends Type>(schema: S): void;
type Identifier = string & { readonly brand: unique symbol };
declare function identifier(value: Identifier): void;
declare function read(value: r<RecordValue>): void;
declare function shallow(value: re<RecordValue>): void;
declare function write(value: wr<RecordValue>): void;
declare function nullable(value?: r<RecordValue> | null): void;
declare function nullableUnion(
  value: r<
    | { kind: "first"; value: number }
    | { kind: "second"; nested: { value: number } }
  > | null,
): void;
declare function union(value: r<RecordValue> | wr<number[]> | string): void;
declare function wholeUnion(value: wr<RecordValue | number[] | string>): void;
declare function writtenArray(value: wr<number[]>): void;
// shallow per Tielot; use r<…> when elements must not be written
declare function shallowArray(value: readonly RecordValue[]): void;
declare function intersection(
  value: wr<r<RecordValue> & { extra: number }>,
): void;
declare function alias(value: Input<RecordValue>): void;
declare function nestedAlias(
  value: Identity<Identity<Input<RecordValue>>>,
): void;
declare function defaultAlias(value: DefaultInput): void;
declare function generic<T>(value: r<T>, output: wr<T>): void;
declare function rest(...values: r<RecordValue[]>): void;
declare function callable(callback: r<(value: r<RecordValue>) => void>): void;
declare function receiver(this: wr<RecordValue>, value: number): void;
declare function array(value: r<number[]>): void;
declare function tuple(value: re<[number, RecordValue]>): void;
declare function handle(value: wr<Date>): void;

export const arrow = (value: r<RecordValue>) => value.value;
export const defaultValue = (
  value: r<RecordValue> = { value: 0, nested: { value: 0 } },
) => value.value;
export const destructured = ({ value }: r<RecordValue>) => value;
export const destructuredArray = ([value]: r<number[]>) => value;
export const primitiveDefault = (value = 1) => value;
export const primitiveCallback = [1, 2].map((value) => value + 1);
export const referenceCallback = [{ value: 1 }].map(
  (value: r<{ value: number }>) => value.value,
);
export const opaqueCallback: (value: unknown) => unknown = (value) => value;

export class Example {
  constructor(public state: wr<RecordValue>) {}
  method(input: r<RecordValue>): number {
    return input.value;
  }
  set value(input: r<RecordValue>) {
    this.state.nested.value = input.nested.value;
  }
}

export interface Signatures {
  (value: r<RecordValue>): void;
  new (value: wr<RecordValue>): Example;
  method(value: re<RecordValue>): void;
}

export enum Mode {
  First,
  Second,
}
declare function enumValue(value: Mode): void;
declare function voidValue(value: void): void;
