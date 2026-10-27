import { FlowPage } from "../../../ui";
import { HOW_IT_WORKS, pagerButton } from "../first-run";
import { InboxArt, MemoryArt, PrivacyArt } from "./Illustrations";

const ART = [<InboxArt />, <MemoryArt />, <PrivacyArt />] as const;

type HowItWorksPageProps = {
  /** The page on show, from 0. */
  page: number;
  /** The person swiped or tapped a dot: the page they want. */
  onPage: (page: number) => void;
  /** Skip, or Continue on the last page. */
  onDone: () => void;
  /** Back from the first page: leaves the pager for the page before it. */
  onLeave: () => void;
};

/**
 * The page of FTUE02, "How It Works": three pages the person swipes, with
 * the page indicator above the button. The title is the page's; Skip is a
 * bar button on all but the last page, where the button reads Continue. The
 * bar is one for the whole pager (AD1-25): Back on every page, which pages
 * back and, from the first page, leaves, so its corners never empty out
 * while the person swipes.
 */
export function HowItWorksPage(props: r<HowItWorksPageProps>) {
  const content = HOW_IT_WORKS[props.page];
  const button = pagerButton(props.page);
  return (
    <FlowPage
      title={content?.title ?? ""}
      onBack={() =>
        props.page === 0 ? props.onLeave() : props.onPage(props.page - 1)
      }
      {...(button.last ? {} : { skip: { onPress: props.onDone } })}
      pages={{
        items: HOW_IT_WORKS.map((each, index: number) => ({
          subtitle: each.subtitle,
          illustration: ART[index] ?? <InboxArt />,
        })),
        current: props.page,
        onChange: props.onPage,
      }}
      action={{
        primary: {
          label: button.label,
          onPress: () =>
            button.last ? props.onDone() : props.onPage(props.page + 1),
        },
      }}
    />
  );
}
