import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import type { Pickers } from "./attachment";

/**
 * The phone's own pickers (M8): the system photo picker and document picker
 * copy what the person chooses into the app's cache, where the connector
 * runtime reads it by file URI. Neither needs a permission; the location does.
 */
export const devicePickers: Pickers = {
  async photo() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsMultipleSelection: false,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset === undefined) return null;
    return {
      uri: asset.uri,
      name: asset.fileName ?? "",
      kind: asset.type === "video" ? "video" : "image",
      mime: asset.mimeType,
      size: asset.fileSize,
    };
  },
  async file() {
    const result = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset === undefined) return null;
    return {
      uri: asset.uri,
      name: asset.name,
      kind: "file",
      mime: asset.mimeType,
      size: asset.size,
    };
  },
  async location() {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return "denied";
    const here = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return { latitude: here.coords.latitude, longitude: here.coords.longitude };
  },
};
