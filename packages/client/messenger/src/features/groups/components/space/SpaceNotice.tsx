import { EmptyState, ScreenHeader } from "../../../../ui";

/**
 * A Space's page that cannot show its Space yet: the wait while it reads, or
 * why not, centred under the page's bar (which has the back button).
 */
export function SpaceNotice(
  props: r<{ title: string; text: string; loading: boolean }>,
) {
  return (
    <>
      <ScreenHeader title={props.title} display="inline" />
      <EmptyState
        state={props.loading ? "loading" : "empty"}
        title={props.text}
      />
    </>
  );
}
