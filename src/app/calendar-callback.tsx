import * as WebBrowser from "expo-web-browser";
import { Platform, Text } from "react-native";

if (Platform.OS === "web" && typeof window !== "undefined")
  WebBrowser.maybeCompleteAuthSession();

export default function CalendarCallback() {
  return <Text>Return to your appointment to finish connecting Google Calendar.</Text>;
}
