import type { PagedSectionProps } from "../../../../ui";

/** What a paged group reads while nothing can be read yet (the account itself is being read): no rows, the first page pending. */
export function pendingRead<Item>(): PagedSectionProps<Item>["read"] {
  return {
    items: [],
    state: "pending",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: () => undefined,
    retry: () => undefined,
  };
}
