type r<T> = T; // expect-handle-name
type re<T> = Readonly<T>; // expect-handle-name
type wr<T> = T; // expect-handle-name
type Value = { value: number };
declare function spoofRead(value: r<Value>): void; // expect-readonly
declare function spoofShallow(value: re<Value>): void;
declare function spoofWrite(value: wr<Value>): void; // expect-readonly
export type { r as ForeignRead };
