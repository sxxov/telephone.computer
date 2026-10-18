import { useNativeState } from "@expo/ui/jetpack-compose";
import { useEffect, useRef } from "react";
import type { Country } from "../countries";

// What both platforms' phone fields share (PhoneNumberField).

export type PhoneNumberFieldProps = {
  /** The country whose calling code the number is typed after; Malaysia until the person picks another. */
  country: Country;
  /** The digits typed after the calling code. */
  national: string;
  onCountry: (country: Country) => void;
  /** What the person typed, as typed: the stage keeps its digits (and a whole number's country). */
  onTyped: (text: string) => void;
  /** The return key finishes the field; without it the key only closes the keyboard. */
  onSubmit?: () => void;
};

/** What a field shows before anything is typed. */
export const NUMBER_PLACEHOLDER = "12-345 6789";

/**
 * The text a native field keeps for itself, kept in step with the number the
 * stage holds (as `FormTextField` does): the field reports each change and the
 * stage echoes back its digits. An echo is not written back, so typing is not
 * undone; any other value (a whole number's digits once its code is taken
 * off, a reset) is written to the field.
 */
export function useFieldText(value: string, onChange: (text: string) => void) {
  const text = useNativeState(value);
  const waiting = useRef<string[]>([]);
  const shown = useRef(value);
  useEffect(() => {
    const echo = waiting.current.indexOf(value);
    if (echo >= 0) {
      waiting.current = waiting.current.slice(echo + 1);
      shown.current = value;
      return;
    }
    if (value === shown.current) return;
    shown.current = value;
    waiting.current = [];
    text.set(value);
  }, [text, value]);
  return {
    text,
    report: (next: string) => {
      waiting.current.push(next);
      onChange(next);
    },
  };
}
