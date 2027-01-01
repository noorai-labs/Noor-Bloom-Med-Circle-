import { Image, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SvgXml } from "react-native-svg";
import { bloomHeaderArt } from "./bloom-header-art";

const ART = { width: 660, height: 260 };
/** The flower's middle inside the art, and where it sits from the top right corner. */
const MIDDLE = { x: 330, y: 110 };
const RIGHT = 14;
const TOP = 12;
const HEIGHT = 150;

/** The flower in the top right corner, behind the page title. Decoration only. */
export function BloomHeader({ top }: { top: number }) {
  return (
    <View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.corner, { height: top + HEIGHT }]}
    >
      <View style={[styles.art, { top: top + TOP - MIDDLE.y }]}>
        {Platform.OS === "web" ? (
          // An image keeps its own gradient ids. Pages stay mounted on the web, and inline copies would share them.
          <Image
            source={{
              uri: "data:image/svg+xml," + encodeURIComponent(bloomHeaderArt),
            }}
            style={ART}
          />
        ) : (
          <SvgXml xml={bloomHeaderArt} {...ART} />
        )}
      </View>
      <LinearGradient
        colors={["#F9FAF5", "#F9FAF5D9", "#F9FAF500"]}
        locations={[0, 0.5, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={["#F9FAF500", "#F9FAF5"]}
        locations={[0.6, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  corner: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 260,
    overflow: "hidden",
    pointerEvents: "none",
  },
  art: {
    position: "absolute",
    right: RIGHT - (ART.width - MIDDLE.x),
    opacity: 0.8,
    ...ART,
  },
});
