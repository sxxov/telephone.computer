import { ActionSheetIOS, Alert, Share } from "react-native";
import type { ActionPresenter } from "./actions";

/**
 * React Native's own sheet, alert and share sheet behind `ActionPresenter`
 * (C132: the platform's components, not drawn ones). A rejected share (the
 * person closed it) is not an error.
 */
export const nativeActions: ActionPresenter = {
  sheet: (title, options, cancelIndex, destructiveIndex, onChoose) => {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        options: [...options],
        cancelButtonIndex: cancelIndex,
        ...(destructiveIndex === undefined
          ? {}
          : { destructiveButtonIndex: destructiveIndex }),
      },
      onChoose,
    );
  },
  alert: (title, buttons, message) => {
    Alert.alert(
      title,
      message,
      buttons.map((button) => ({ ...button })),
      { cancelable: true },
    );
  },
  share: (message) => {
    void Share.share({ message });
  },
};
