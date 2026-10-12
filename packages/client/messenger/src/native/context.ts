import { createContext, useContext } from "react";
import type { ReadModel } from "./read-model";

/** The device read model for screens; tests pass one over a fake module. */
export const ReadModelContext = createContext<ReadModel | null>(null);

export function useReadModel(): ReadModel {
  const readModel = useContext(ReadModelContext);
  if (readModel === null) throw new Error("ReadModelContext is not provided");
  return readModel;
}
