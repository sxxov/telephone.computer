import { useNativeState } from "@expo/ui/jetpack-compose";
import { useEffect, useRef } from "react";

/**
 * The text a native field keeps for itself, kept in step with the app's value
 * (as `FormTextField` does). The field reports each change, and the app
 * echoes each one back as its value: an echo must not be written to the field
 * (a stale one would undo what was typed since), so the texts the field
 * reported wait in a queue, and a value that matches one is its echo, which
 * takes it and every report before it off the queue. Any other value (the
 * clear button's "", or a new message's empty ask) is the app's own and is
 * written to the field.
 */
export function useEchoedText(value: string, onChange: (next: string) => void) {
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
