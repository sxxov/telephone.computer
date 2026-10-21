import { createContext } from "react";

/**
 * iOS: what the last row of a paged section runs as it scrolls into view,
 * which reads the next page (`PagedSection`). A row drawn by a feature's own
 * component (one that reads data of its own) gets it from here, since the
 * section cannot pass it a prop.
 */
export const ReadOnContext = createContext<(() => void) | undefined>(undefined);
