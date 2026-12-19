import React from "react";
import Svg, {
  Circle,
  Defs,
  G,
  LinearGradient,
  Path,
  Stop,
  Text,
} from "react-native-svg";
import { theme, type IconName } from "../components";

export const fileTypes: Record<
  string,
  { icon: IconName; tint: string; color: string }
> = {
  "Lab report": { icon: "flask-outline", tint: "#EAF1FF", color: "#3264B7" },
  Prescription: { icon: "medical-outline", tint: "#F1ECFF", color: "#7350AE" },
  "Doctor note": { icon: "reader-outline", tint: "#FFF1DE", color: "#925611" },
  "Discharge summary": {
    icon: "clipboard-outline",
    tint: theme.mint,
    color: theme.green,
  },
  Other: { icon: "document-text-outline", tint: "#EFF3F5", color: "#4D6574" },
};

export const fileLabels: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WEBP",
};

function SymbolArt({ category, color }: { category: string; color: string }) {
  switch (category) {
    case "Lab report":
      return (
        <>
          <Path d="M19 9h10M21 9v7l-6.4 10A2.6 2.6 0 0 0 17 30h14a2.6 2.6 0 0 0 2.4-4L27 16V9" />
          <Path
            d="M19 21q3-1.7 5.5 0t5.5 0l4 7-2 2H16l-2-2Z"
            fill={color}
            stroke="none"
          />
          <Circle cx={22} cy={25} r={1.4} stroke="none" fill="white" />
          <Circle cx={26} cy={27} r={0.85} stroke="none" fill="white" />
        </>
      );
    case "Prescription":
      return (
        <G transform="rotate(40 24 20)">
          <Path d="M18 14a6 6 0 0 1 12 0v12a6 6 0 0 1-12 0Z" />
          <Path d="M18 20h12v6a6 6 0 0 1-12 0Z" fill={color} />
          <Path d="M21 23v3" stroke="white" strokeWidth={1.6} />
        </G>
      );
    case "Doctor note":
      return (
        <Path d="M14 12h9M14 18h5M14 24h3M21 28l1-5 10-10 4 4-10 10Z M30 15l4 4M14 31h19" />
      );
    case "Discharge summary":
      return (
        <Path d="M19 10h-3q-2 0-2 2v17q0 2 2 2h15q2 0 2-2V16M20 8h7v5h-7zM19 22l3 3 6-7" />
      );
    default:
      return <Path d="M14 14h10M14 21h20M14 28h15" />;
  }
}

export const RecordFileArt = React.memo(function RecordFileArt({
  category,
  format,
  large = false,
}: {
  category: string;
  format?: string;
  large?: boolean;
}) {
  const { color, tint } = fileTypes[category] ?? fileTypes.Other;
  const id = "page" + React.useId().replace(/[^a-z0-9]/gi, "");
  return (
    <Svg
      width={large ? 72 : 42}
      height={large ? 72 : 46}
      viewBox="0 0 48 54"
      aria-hidden
    >
      <Defs>
        <LinearGradient id={id} x1="0%" y1="0%" x2="80%" y2="100%">
          <Stop stopColor="#FFF" />
          <Stop offset="1" stopColor={tint} />
        </LinearGradient>
      </Defs>
      {large && (
        <Path
          d="M3 11q0-6 6-6h25q6 0 6 6v34q0 6-6 6H9q-6 0-6-6Z"
          transform="rotate(-10 24 38)"
          fill={color}
          opacity={0.19}
        />
      )}
      <Path
        d="M11 1.5H31L44 14.5V45Q44 52 37 52H11Q4 52 4 45V8.5Q4 1.5 11 1.5Z"
        fill={"url(#" + id + ")"}
        stroke={color}
        strokeOpacity={0.32}
        strokeWidth={1.3}
      />
      <Path d="M31 2v8q0 5 5 5h8Z" fill={color} opacity={0.35} />
      <G
        transform={format ? undefined : "translate(0 6)"}
        fill="none"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <SymbolArt category={category} color={color} />
      </G>
      {format && (
        <>
          <Path
            d="M3.5 34.5h41V45q0 7.5-7.5 7.5H11Q3.5 52.5 3.5 45Z"
            fill={color}
          />
          <Text
            fill="white"
            fontSize={format.length > 3 ? 10 : 11.5}
            fontWeight="700"
            textAnchor="middle"
            x={24}
            y={47.5}
          >
            {format}
          </Text>
        </>
      )}
    </Svg>
  );
});
