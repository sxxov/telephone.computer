import type { ReactNode } from "react";
import { View } from "react-native";
import { PageDots } from "../../../ui/components/PageDots";
import { HIDDEN } from "../../../ui/components/a11y";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { HOW_IT_WORKS, pagerButton } from "../first-run";
import { InboxArt, MemoryArt, PrivacyArt } from "./Illustrations";
import { Pager } from "./Pager";

const ART: readonly ReactNode[] = [<InboxArt />, <MemoryArt />, <PrivacyArt />];

type HowItWorksPageProps = {
  /** The page on show, from 0. */
  page: number;
  /** The person swiped or tapped a dot: the page they want. */
  onPage: (page: number) => void;
  /** Skip, or Continue on the last page. */
  onDone: () => void;
};

/** One page of the pager: what it says, under the bar's title, and its picture. */
function Content(props: r<{ subtitle: string; art: ReactNode }>) {
  const theme = useTheme();
  return (
    <View>
      <Text role="body" color="mutedForeground">
        {props.subtitle}
      </Text>
      <View {...HIDDEN} style={{ marginTop: theme.space.xxxl }}>
        {props.art}
      </View>
    </View>
  );
}

/**
 * The page of FTUE02, "How It Works": three pages in a real pager the person
 * swipes, with the page indicator above the button. The bar's title is the
 * page's; Skip is a bar button on all but the last page, where the button
 * reads Continue.
 */
export function HowItWorksPage(props: r<HowItWorksPageProps>) {
  const content = HOW_IT_WORKS[props.page];
  const button = pagerButton(props.page);
  return (
    <FirstRunPage
      title={content?.title ?? ""}
      {...(button.last
        ? {}
        : { skip: { label: "Skip", onPress: props.onDone } })}
      pager={
        <PageDots
          count={HOW_IT_WORKS.length}
          current={props.page}
          onSelect={props.onPage}
        />
      }
      actions={{
        primary: {
          label: button.label,
          onPress: () =>
            button.last ? props.onDone() : props.onPage(props.page + 1),
        },
      }}
    >
      <Pager
        page={props.page}
        onPageChange={props.onPage}
        pages={HOW_IT_WORKS.map((each, index: number) => (
          <Content key={each.title} subtitle={each.subtitle} art={ART[index]} />
        ))}
      />
    </FirstRunPage>
  );
}
