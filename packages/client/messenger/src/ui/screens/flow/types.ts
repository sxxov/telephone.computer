import type { ReactElement, ReactNode } from "react";
import type { ActionAreaProps } from "../../controls/ActionArea";
import type { CalloutProps } from "../../feedback/Callout";
import type { SelectableListProps } from "../../patterns/SelectableList";
import type { FlowMenu, FlowSkip } from "./FlowBar";
import type { FlowPages } from "./FlowPager";

export type FlowPageProps = {
  title: string;
  subtitle?: string;
  /** The page's picture, made of the kit's illustration parts. */
  illustration?: ReactElement;
  /** Where the page is in its flow, drawn as step progress. */
  step?: { step: number; count: number };
  /**
   * Pages the person swipes through in place of one subtitle and picture
   * (How It Works): each brings its own, the title is the page shown's, and
   * the page indicator sits just above the action area (ui.md 1.4).
   */
  pages?: FlowPages;
  /**
   * The content is native groups (`FormSection`s: rows, text fields), so the
   * page is a native form (C132) whose first block is the title, subtitle,
   * picture and step progress. Without it the content is plain views.
   */
  form?: boolean;
  /**
   * The page is a picker (Choose Chats): the title, the words and the step
   * progress stay pinned under the bar, and `SelectableList` (the picked
   * strip, help, search, Select All and the rows, which alone scroll, R3-42)
   * fills the rest of the page. It takes `children`'s place.
   */
  picker?: Omit<SelectableListProps, "title" | "action">;
  /**
   * A plain block that heads the content, under the words and the step
   * progress, which (unlike the illustration) a person uses: About You's
   * photo. On a native form it is part of the form's first block.
   */
  lead?: ReactElement;
  children?: ReactNode;
  /**
   * The page opens scrolled to its end when it does not fit, and stays there until the person scrolls: for a page whose
   * last block is what its action answers (the permissions a link asks for, above "Continue"), which must be seen
   * above the action, not left below the fold at a large text size (LT-7). Plain pages only.
   */
  restAtEnd?: boolean;
  /**
   * An explanation under the content, in a callout (§0 R-10): what sharing a
   * Space's chats means, under its name's field (R3-48).
   */
  callout?: CalloutProps;
  /** A footnote under the content, in the caption style. */
  note?: string;
  action: ActionAreaProps;
  /** Passing the page: "Skip" at the bar's trailing side, the one decline of every flow page (AD0-78). */
  skip?: FlowSkip;
  /** The way out of the flow from its first page: the bar's close (an X), in back's place. */
  close?: () => void;
  /** Quiet actions behind the bar's overflow menu, after the text action: "Restore purchase". */
  menu?: FlowMenu;
  /**
   * A back that is not the stack's: a page with stages of its own steps back
   * through them, and the stack's back button and swipe give way to it.
   * Without it the page keeps the system's back (§0 R-8).
   */
  onBack?: () => void;
  /**
   * The page can also open its flow's stack from elsewhere (Link Your Chat
   * Apps from Settings): opened that way, it still has a way back.
   */
  opened?: boolean;
};
