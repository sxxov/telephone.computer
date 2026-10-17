import { Stack, useRouter } from "expo-router";
import { useBarButton } from "../../../ui/shell/BarButton";

/**
 * The system's Close button in the leading side of a sheet's bar (ui.md 3.8):
 * it goes back to the screen the sheet was opened over, as the sheet's own
 * drag down does.
 */
export function SheetClose() {
  const router = useRouter();
  const close = useBarButton({
    label: "Close",
    icon: "close",
    onPress: () => router.back(),
  });
  return <Stack.Toolbar placement="left">{close}</Stack.Toolbar>;
}
