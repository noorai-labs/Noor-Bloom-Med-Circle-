import React, { useCallback, useEffect, useState } from "react";
import { Image, Platform, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { File } from "expo-file-system";
import { fromByteArray } from "base64-js";
import { type RecordItem } from "../clinic";
import { Body } from "../components";
import { useClinic } from "../store";
import { getRecordPreview, loadRecordPreview } from "../record-preview-cache";
import RecordViewer from "./record-viewer";

const supported = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

function useAttachment(record: RecordItem) {
  const { cloud } = useClinic();
  const { fileId, uri, mime } = record;
  const [request, setRequest] = useState<AbortController>();
  const read = cloud?.readRecord;
  const allowed = !cloud || cloud.recordsAccessible;
  useFocusEffect(
    useCallback(() => {
      if (!allowed) return;
      const controller = new AbortController();
      setRequest(controller);
      return () => {
        controller.abort();
        setRequest(undefined);
      };
    }, [allowed]),
  );

  const load = useCallback(async (signal: AbortSignal) => {
    if (signal.aborted || !mime || !supported.has(mime)) return "";
    try {
      let bytes: Uint8Array;
      if (read && fileId) {
        bytes = new Uint8Array(await read(fileId, signal));
      } else if (
        !read &&
        uri &&
        Platform.OS !== "web" &&
        /^(file|content):/.test(uri)
      ) {
        bytes = await new File(uri).bytes();
      } else if (
        !read &&
        uri &&
        Platform.OS === "web" &&
        /^(blob:|data:)/.test(uri)
      ) {
        const result = await fetch(uri, { signal });
        if (!result.ok) return "";
        bytes = new Uint8Array(await result.arrayBuffer());
      } else return "";
      if (signal.aborted || !bytes.length || bytes.length > 15 * 1024 * 1024)
        return "";
      return "data:" + mime + ";base64," + fromByteArray(bytes);
    } catch {
      return "";
    }
  }, [fileId, mime, read, uri]);

  const cacheKey = fileId
    ? [cloud?.userId, cloud?.spaceId, fileId].join("/")
    : uri || "";
  return { allowed, request, load, cacheKey };
}

export function RecordThumbnail({
  record,
  children,
}: React.PropsWithChildren<{ record: RecordItem }>) {
  const { allowed, request, load, cacheKey } = useAttachment(record);
  if (!allowed || !cacheKey || !record.mime?.startsWith("image/"))
    return children;
  const cached = getRecordPreview(cacheKey);
  if (cached) return <ThumbnailImage url={cached}>{children}</ThumbnailImage>;
  if (!request || request.signal.aborted) return children;
  return (
    <ThumbnailLoader load={load} cacheKey={cacheKey}>
      {children}
    </ThumbnailLoader>
  );
}

function ThumbnailLoader({
  load,
  cacheKey,
  children,
}: React.PropsWithChildren<{
  load: (signal: AbortSignal) => Promise<string>;
  cacheKey: string;
}>) {
  const [preview, setPreview] = useState<{ load: typeof load; url: string }>();
  useEffect(() => {
    let active = true;
    void loadRecordPreview(cacheKey, load).then((url) => {
      if (url && active) setPreview({ load, url });
    });
    return () => {
      active = false;
    };
  }, [cacheKey, load]);
  if (preview?.load !== load) return children;
  return <ThumbnailImage url={preview.url}>{children}</ThumbnailImage>;
}

function ThumbnailImage({
  url,
  children,
}: React.PropsWithChildren<{ url: string }>) {
  const [failed, setFailed] = useState(false);
  if (failed) return children;
  return (
    <Image
      accessible={false}
      source={{ uri: url, cache: "reload" }}
      resizeMode="contain"
      resizeMethod="resize"
      onError={() => setFailed(true)}
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: "white",
        borderRadius: 6,
      }}
    />
  );
}

export function RecordAttachment({ record }: { record: RecordItem }) {
  const { allowed, request, load } = useAttachment(record);
  const { mime } = record;
  const loadFile = useCallback(
    async () => (request ? load(request.signal) : ""),
    [load, request],
  );
  const [height, setHeight] = useState(0);
  if (!allowed)
    return <Body muted>You no longer have access to this document.</Body>;
  if (!mime || !supported.has(mime))
    return <Body muted>This file type cannot be previewed.</Body>;
  if (!request || request.signal.aborted) return null;
  return (
    <View
      style={{ flex: 1, overflow: "hidden", backgroundColor: "#EDF3F1" }}
      onLayout={(event) => {
        const next = Math.floor(event.nativeEvent.layout.height);
        if (next > 0) setHeight(next);
      }}
    >
      {height > 0 && (
        <RecordViewer
          height={height}
          load={loadFile}
          dom={{
            style: { height },
            nestedScrollEnabled: true,
            allowsLinkPreview: false,
          }}
        />
      )}
    </View>
  );
}
