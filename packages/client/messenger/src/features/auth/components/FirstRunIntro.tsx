import type { ReactNode } from "react";
import { View } from "react-native";
import { HIDDEN } from "../../../ui/components/a11y";
import { Text } from "../../../ui/components/Text";
import { FormPlain } from "../../../ui/form/FormPlain";
import type { Theme } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";

// The words and the picture at the top of every first-run page, with one set
// of spacing steps (DR-03), so each page's text starts the same distance under
// the bar and its notes match the other pages' notes. A plain page's content
// already starts `space.sm + space.xxl` under the bar (FirstRunPage); a form
// page's list starts `space.sm` under it, so its intro adds the difference on
// Android. iOS forms put their own section margin above the first block.
//
// A stand-in for the kit's first-run page (DR-01 owns src/ui): DR-08 folds
// these steps into FirstRunPage and drops this file.

/** The spacing steps of a first-run page, from the theme's scale. */
export function firstRunSpace(theme: r<Theme>) {
  return {
    /** Above a form page's intro: makes its text start where a plain page's does. */
    formIntroTop:
      theme.platform === "android" ? theme.space.xxl : theme.space.md,
    /** Under a form page's intro, before its first rows: iOS sections space themselves. */
    formIntroBottom: theme.platform === "android" ? theme.space.lg : 0,
    /** Between the words and the picture. */
    art: theme.space.xxxl,
    /** Between blocks of the page: the picture and a note, two notes. */
    block: theme.space.xxl,
  };
}

type FirstRunIntroProps = {
  /** What the page is for, under the bar's title. */
  subtitle?: string;
  /** Decoration under the words, hidden from screen readers. */
  illustration?: ReactNode;
};

/** The page's words and picture as plain content: a page's `children`, or the inside of a form's first block. */
export function FirstRunIntro(props: r<FirstRunIntroProps>) {
  const theme = useTheme();
  const space = firstRunSpace(theme);
  return (
    <View>
      {props.subtitle !== undefined && (
        <Text role="body" color="mutedForeground">
          {props.subtitle}
        </Text>
      )}
      {props.illustration !== undefined && (
        <View
          {...HIDDEN}
          style={{ marginTop: props.subtitle === undefined ? 0 : space.art }}
        >
          {props.illustration}
        </View>
      )}
    </View>
  );
}

/** The intro as the first block of a native form page, spaced like a plain page's. */
export function FirstRunFormIntro(props: r<FirstRunIntroProps>) {
  const space = firstRunSpace(useTheme());
  return (
    <FormPlain>
      <View
        style={{
          paddingTop: space.formIntroTop,
          paddingBottom: space.formIntroBottom,
        }}
      >
        <FirstRunIntro {...props} />
      </View>
    </FormPlain>
  );
}

/** A note on a first-run page: the callout size and quiet colour the form footers use, left aligned like the page's words. */
export function FirstRunNote(props: r<{ children: string }>) {
  return (
    <Text role="callout" color="mutedForeground">
      {props.children}
    </Text>
  );
}
