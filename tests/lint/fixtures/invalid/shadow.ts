type r<T> = T;
type re<T> = Readonly<T>;
type wr<T> = T;
type Value = { value: number };
declare function spoofRead(value: r<Value>): void; // expect-intent
declare function spoofShallow(value: re<Value>): void; // expect-intent
declare function spoofWrite(value: wr<Value>): void; // expect-intent
export type { r as ForeignRead };
