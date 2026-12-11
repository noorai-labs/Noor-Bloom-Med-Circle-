import React, { useState } from "react";
import { Linking, Platform, View } from "react-native";
import * as Location from "expo-location";
import { WebView } from "react-native-webview";
import { Body, Button, Card, Title } from "../components";
import type { PublicProvider } from "../cloud-api";

type Coordinates = NonNullable<PublicProvider["clinicLocation"]>;

function distanceKm(from: Coordinates, to: Coordinates) {
  const radians = Math.PI / 180;
  const latitude = (to.latitude - from.latitude) * radians;
  const longitude = (to.longitude - from.longitude) * radians;
  const haversine =
    Math.sin(latitude / 2) ** 2 +
    Math.cos(from.latitude * radians) *
      Math.cos(to.latitude * radians) *
      Math.sin(longitude / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function ProviderLocation({ location }: { location?: Coordinates }) {
  const [distance, setDistance] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = process.env.EXPO_PUBLIC_GOOGLE_MAPS_EMBED_KEY;

  async function measureDistance(destination: Coordinates) {
    setBusy(true);
    setError("");
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setError("Allow location access to see your distance from the clinic.");
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setDistance(distanceKm(position.coords, destination));
    } catch {
      setError("Couldn't get your current location. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!location) {
    return (
      <Card>
        <Title small>Clinic location</Title>
        <Body muted>This provider hasn’t listed a public clinic location.</Body>
      </Card>
    );
  }

  const point = encodeURIComponent(
    `${location.latitude},${location.longitude}`,
  );
  const directions = `https://www.google.com/maps/dir/?api=1&destination=${point}`;
  const mapUrl = key
    ? `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(key)}&q=${point}&zoom=15`
    : null;

  return (
    <Card style={{ backgroundColor: "white", borderRadius: 20 }}>
      <Title small>Clinic location</Title>
      {mapUrl && (
        <View style={{ height: 190, borderRadius: 12, overflow: "hidden" }}>
          {Platform.OS === "web" ? (
            <iframe
              title="Clinic location on Google Maps"
              src={mapUrl}
              loading="lazy"
              referrerPolicy="strict-origin-when-cross-origin"
              style={{ width: "100%", height: "100%", border: 0 }}
            />
          ) : (
            <WebView source={{ uri: mapUrl }} />
          )}
        </View>
      )}
      {distance !== null && (
        <Body>
          {distance < 1
            ? `${Math.round(distance * 1000)} m`
            : `${distance.toFixed(1)} km`}{" "}
          away in a straight line
        </Body>
      )}
      {!!error && <Body>{error}</Body>}
      <Button
        title={
          distance === null ? "Check distance from me" : "Refresh distance"
        }
        icon="locate-outline"
        loading={busy}
        disabled={busy}
        onPress={() => void measureDistance(location)}
      />
      <Button
        title="Directions in Google Maps"
        secondary
        icon="navigate-outline"
        onPress={() => {
          void Linking.openURL(directions).catch(() =>
            setError("Couldn't open Google Maps."),
          );
        }}
      />
    </Card>
  );
}
