import { createContext, useContext } from "react";
import type { AppApi } from "./app";

/** The API for screens; tests provide a client over a fake fetch. */
export const ApiContext = createContext<AppApi | null>(null);

export function useApi(): AppApi | null {
  return useContext(ApiContext);
}
