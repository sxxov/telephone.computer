# 0034 · What the iOS audit misreads

**Status.** Accepted (harness items), amended, 2026-12-03 (chief architect). **Author.** Chat UX engineer, V2-144.

## Problem

After V2-144's fixes, the catalogue's audit still reports findings on text a person sees whole. Each one was narrowed
by auditing one page in place (`TEST_RUNNER_AUDIT_PAGES`), changing one thing at a time; reports and probes are in
`docs/scratch/V2-144/` in the main checkout. Only a lint.yml keep, which the owner adds, or a harness change can
clear them, and a keep covers a whole (rule, board).

## The misreads

- dynamicType on a `ViewThatFits`: "partially unsupported" on a voice note's line (SummaryLine, so Quote, ReplyStrip
  and ChatListRow; 10 findings). It stays when both of its children are the same text (probe-4), and goes only when
  the line is drawn without `ViewThatFits` (probe-6). Constant labels and a fixed size on each child change nothing.
- textClipped on a hard line break: Bubble's "Short line,\nand a second" is reported; the same words without the
  break, in the same place, are not (probe-4).
- textClipped, unexplained, on a quote's "Dinner at 7, don't be late" inside Bubble: it stays with the bubble's width
  rounded up (probe-1) and with Quote's line limit lifted (probe-7); the "On it" quote beside it is not reported.
- textClipped on a line ending in an emoji, and on a reaction's emoji (Bubble), as V2-141 binned.
- CollectionTimeline, with no element: textClipped on rows the list's own edge cuts, gone with the taller chat removed
  (probe-4); dynamicType "unsupported", which stays with two rows (probe-4), though a live text size change
  re-measures every cell and keeps the newest row (`tl-large.png`, `tl-axl.png`).
- contrast under the status bar: a board page has no navigation bar, so the audit's top is the window's, 0 (probe-7).
  Callout's title at y 26, "Microphone 3:12" at 40 and Bubble's caption at 48 fail; the ink reads 5.3:1 on the base.
- contrast on Liquid Glass: EmptyState's "Link an app", as ActionButton's keep has it.

## Proposal

The owner keeps textClipped on Bubble, and for the voice line on SummaryLine, Quote, ReplyStrip and ChatListRow
chooses a dynamicType keep or the line without its swap.

## Decision

- Screen edge: a corrected bound, not a band. On a page that scrolls, Tally's top and Paging's room start at the
  safe area's top, read from the device, for every rule, so covered text counts where a screenful shows it whole.
- CollectionTimeline: no one remedy fits all five. The two textClipped get a board room whose samples show only whole
  rows in each variant, not a keep, so textClipped stays live where rows are laid out; any that stay come back here.
  The three dynamicType, which stay with whole rows, go to the owner as a keep.
