export { Input as ReexportedInput } from "./signatures";
import type { Input, Identity, RecordValue } from "./signatures";
import type { ReexportedInput } from "./aliases";

declare function imported(value: Input<RecordValue>): void;
declare function reexported(value: ReexportedInput<RecordValue>): void;
declare function substituted(value: Identity<r<RecordValue>>): void;
