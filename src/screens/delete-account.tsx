import React, { useState } from "react";
import { View } from "react-native";
import { Redirect, router } from "expo-router";
import { useUser } from "@clerk/expo";
import { CloudError } from "../cloud-api";
import { cloudMode } from "../cloud-config";
import { Body, Button, Card, Field, Screen, Title } from "../components";
import { useClinic } from "../store";

const WORD = "DELETE";

export function DeleteAccountScreen() {
  return cloudMode ? <DeleteAccount /> : <Redirect href="/(tabs)/profile" />;
}

function DeleteAccount() {
  const { cloud, notify } = useClinic();
  const { user } = useUser();
  const [word, setWord] = useState("");
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"form" | "working" | "sign-in left">("form");
  if (user === null || !cloud) return <Redirect href="/sign-in" />;

  async function remove() {
    setPhase("working");
    setError("");
    try {
      await cloud!.deleteAccount(WORD);
    } catch (e) {
      setError(
        e instanceof CloudError
          ? e.message
          : "We could not confirm that your account was deleted. Check your connection and try again.",
      );
      setPhase("form");
      return;
    }
    // The server data is gone. Only now is it safe to remove the sign-in itself.
    try {
      await user!.delete();
    } catch {
      setPhase("sign-in left");
      return;
    }
    await cloud!.signOut().catch(() => router.replace("/sign-in"));
  }
  const signOut = () =>
    void cloud
      .signOut()
      .catch(() => notify("Sign-out could not complete. Please try again."));

  if (phase === "sign-in left")
    return (
      <Screen title="Account deleted" anytime>
        <Card>
          <Title small>Your MedBloom data is deleted</Title>
          <Body>
            We could not remove your sign-in, so your email address is still
            registered with our sign-in service. It can no longer open MedBloom.
          </Body>
          <Button title="Sign out" onPress={signOut} />
        </Card>
      </Screen>
    );
  return (
    <Screen title="Delete account" back anytime keyboardPadding>
      <Card>
        <Title small>This cannot be undone</Title>
        <Body>
          Save a copy of anything you need first, such as reports and
          prescriptions.
        </Body>
      </Card>
      <Card>
        <Title small>What is deleted</Title>
        <Body>• Your health profile, records and uploaded files</Body>
        <Body>• Your medicines and reminders</Body>
        <Body>
          • Your visits and the notes and prescriptions from them. Upcoming
          visits are cancelled.
        </Body>
        <Body>• Your Bloom chats and saved voice conversations</Body>
        <Body>• Your identity check and its documents</Body>
        <Body>
          • Access for your family and care team, and their chats about your care
        </Body>
      </Card>
      <Card>
        <Title small>What is kept</Title>
        <Body>
          • A security log with your account ID, the type of each action and its
          time. It has no names or health details.
        </Body>
        <Body>• Cost totals that are not linked to you</Body>
      </Card>
      <Card style={{ gap: 14 }}>
        <Body>
          For your safety, you must have signed in within the last 10 minutes.
        </Body>
        <Field
          label={`Type ${WORD} to confirm`}
          value={word}
          onChange={setWord}
          inputProps={{
            autoCapitalize: "characters",
            autoCorrect: false,
            editable: phase === "form",
          }}
        />
        {!!error && (
          <View accessibilityLiveRegion="assertive">
            <Body style={{ color: "#991B1B" }}>{error}</Body>
          </View>
        )}
        <Button
          danger
          title="Delete my account"
          loading={phase === "working"}
          loadingTitle="Deleting your account…"
          disabled={word.trim().toUpperCase() !== WORD}
          onPress={() => void remove()}
        />
        {!!error && <Button secondary title="Sign out" onPress={signOut} />}
      </Card>
    </Screen>
  );
}
