# 0034 · What the iOS audit misreads

**Status.** Proposed, 2026-12-03. **Author.** Chat UX engineer, V2-144. **Decides.** Chief architect; keeps: owner.

## Problem

After V2-144's fixes, the catalogue's audit still reports findings on text a person sees whole. Each one was narrowed
by auditing one page in place (`TEST_RUNNER_AUDIT_PAGES`), changing one thing at a time; reports and probes are in
`docs/scratch/V2-144/` in the main checkout. Only a lint.yml keep, which the owner adds, or a harness change can
clear them, and a keep covers a whole (rule, board).

## The misreads

- dynamicType on a `ViewThatFits`: "partially unsupported" on a voice note's line (SummaryLine, so Quote, ReplyStrip
  and ChatListRow; 10 findings). It stays when both of its children are the same text (probe-4), and goes when the
  line is drawn without `ViewThatFits` (probe-6). Constant labels and a fixed size on each child change nothing.
- textClipped on a hard line break: Bubble's "Short line,\nand a second" is reported; the same words without the
  break, in the same place, are not (probe-4).
- textClipped on a single line at its own ideal width: a quote's "Dinner at 7, don't be late" inside Bubble, its frame
  148.33 pt wide in every run, with or without the bubble's width rounded up (probe-1).
- textClipped on a line ending in an emoji, and on a reaction's emoji (Bubble), as V2-141 binned.
- textClipped with no element on CollectionTimeline: rows the list's own edge cuts; with the taller chat removed from
  the board they go (probe-4).
- contrast on a text at the screen's edge: Callout's sample title, 105 pt tall, failing only at y 26 and 786 of a
  largest-text screenful; SummaryLine's "Microphone 3:12" likewise. The ink reads 5.3:1 on the screen's base.
- contrast on Liquid Glass: EmptyState's "Link an app", as ActionButton's keep has it.

## Proposal

The owner keeps dynamicType on SummaryLine, Quote, ReplyStrip and ChatListRow, and textClipped on Bubble, with the
whys above. The harness learns the screen-edge case as it does a cut element: a contrast finding within the scroll
edge's band of the viewport counts on the screenful that shows it clear of the band. CollectionTimeline's elementless
textClipped gets a keep, or its board a room that holds whole rows.

Not a misread, still open: CollectionTimeline's dynamicType "unsupported" with no element stays with only two rows,
so its cells may not follow a live text size change; that is a bug to reproduce before any keep.
