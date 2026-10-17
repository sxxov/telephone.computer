/**
 * Where a tapped piece of message text goes. A web address, an email address
 * and a phone number carry the address the system opens; a date carries the
 * day (local midnight, in epoch milliseconds), which Calendar opens.
 */
export type LinkTarget =
  | { readonly kind: "url"; readonly href: string }
  | { readonly kind: "email"; readonly href: string }
  | { readonly kind: "phone"; readonly href: string }
  | { readonly kind: "date"; readonly at: number };

/** One piece of a message's text: plain, or something the system can open. */
export type TextPart =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "link";
      readonly text: string;
      readonly target: LinkTarget;
    };

/** A stretch of the text a detector found, `start` inclusive and `end` exclusive. */
export type Span = {
  readonly start: number;
  readonly end: number;
  readonly target: LinkTarget;
};
