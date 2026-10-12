import { QueryClient } from "@tanstack/react-query";

/** The app's one query cache; native and API change events invalidate it. */
export const queryClient = new QueryClient();
