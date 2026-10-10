import type { ForeignRead } from "./shadow";
declare function importedSpoof(value: ForeignRead<{ value: number }>): void; // expect-readonly
