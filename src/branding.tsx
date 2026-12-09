import React, { createContext, useContext, useRef, useState } from "react";
import { Image, View } from "react-native";

type IntroContextValue = {
  done: boolean;
  dockY: number | null;
  setDockY: (y: number | null) => void;
};

const IntroDoneContext = createContext<IntroContextValue>({
  done: true,
  dockY: null,
  setDockY: () => {},
});

export function IntroDoneProvider({
  done,
  children,
}: {
  done: boolean;
  children: React.ReactNode;
}) {
  const [dockY, setDockY] = useState<number | null>(null);
  return (
    <IntroDoneContext.Provider value={{ done, dockY, setDockY }}>
      {children}
    </IntroDoneContext.Provider>
  );
}

export const useIntroDone = () => useContext(IntroDoneContext).done;
export const useIntroDock = () => useContext(IntroDoneContext);

export const brandLogoUrl =
  "https://bloom-med-api.bloom-med.workers.dev/branding/bloom-logo-v2.png";

export function BloomLogo({ size = 44 }: { size?: number }) {
  const [remoteFailed, setRemoteFailed] = useState(false);
  return (
    <Image
      source={
        remoteFailed
          ? require("../assets/bloom-logo-v2.png")
          : { uri: brandLogoUrl }
      }
      defaultSource={require("../assets/bloom-logo-v2.png")}
      onError={() => setRemoteFailed(true)}
      accessibilityLabel="MedBloom blossom and medical cross logo"
      style={{ width: size, height: size, borderRadius: size * 0.25 }}
    />
  );
}

export type IntroLogoBounds = { x: number; y: number; size: number };

export const IntroLogoTargetContext = createContext<
  ((bounds: IntroLogoBounds) => void) | null
>(null);

export function IntroTargetLogo({ size }: { size: number }) {
  const report = useContext(IntroLogoTargetContext);
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const [measured, setMeasured] = useState(false);

  return (
    <View
      ref={ref}
      collapsable={false}
      style={{ width: size, height: size, opacity: report && measured ? 0 : 1 }}
      onLayout={() => {
        if (!report) return;
        ref.current?.measureInWindow((x, y, width, height) => {
          if (width <= 0 || height <= 0) return;
          report({ x, y, size: width });
          setMeasured(true);
        });
      }}
    >
      <BloomLogo size={size} />
    </View>
  );
}
