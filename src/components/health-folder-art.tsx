import React from "react";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

// Static artwork sized to the summary panel. No patient data is rendered in it.
export const HealthFolderArt = React.memo(function HealthFolderArt({
  width,
}: {
  width: number;
}) {
  return (
    <Svg width={width} height={width * 0.92} viewBox="0 0 176 162" aria-hidden>
      <Defs>
        <LinearGradient id="mbFolderBack" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop stopColor="#C2F4DD" />
          <Stop offset="1" stopColor="#43B99C" />
        </LinearGradient>
        <LinearGradient id="mbFolderFace" x1="30%" y1="0%" x2="80%" y2="100%">
          <Stop stopColor="#A1F1CF" />
          <Stop offset="0.52" stopColor="#5FD4AE" />
          <Stop offset="1" stopColor="#20A98B" />
        </LinearGradient>
        <LinearGradient id="mbChartPage" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop stopColor="#FFFFF8" />
          <Stop offset="0.55" stopColor="#EFF9F2" />
          <Stop offset="1" stopColor="#93CBBE" />
        </LinearGradient>
        <RadialGradient id="mbFolderShade">
          <Stop stopColor="#002F2C" stopOpacity={0.5} />
          <Stop offset="1" stopColor="#002F2C" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse cx={93} cy={140} rx={77} ry={14} fill="url(#mbFolderShade)" />
      <G transform="rotate(-8 88 84)">
        <Path
          d="M21 53 Q21 42 32 42 H65 Q70 42 74 47 L79 53 H137 Q147 53 147 63 V127 Q147 138 136 138 H32 Q21 138 21 127Z"
          fill="url(#mbFolderBack)"
          stroke="#D6FFE8"
        />
        <Rect x={33} y={57} width={105} height={77} rx={8} fill="#238F7D" />
        <Rect
          x={40}
          y={37}
          width={85}
          height={89}
          rx={7}
          fill="#FAD386"
          transform="rotate(-5 45 68)"
        />
        <G transform="translate(0 -6) rotate(13 97 75)">
          <Rect
            x={56}
            y={22}
            width={80}
            height={96}
            rx={7}
            fill="#407D72"
            opacity={0.2}
          />
          <Rect
            x={57}
            y={19}
            width={80}
            height={96}
            rx={7}
            fill="url(#mbChartPage)"
          />
          <Path
            d="M69 33h23 M69 39h14"
            stroke="#9DBEB7"
            strokeWidth={2.8}
            strokeLinecap="round"
          />
          <Circle cx={121} cy={34} r={6.5} fill="#D6F1E8" />
          <Path
            d="M118 34h6 M121 31v6"
            stroke="#218271"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
          <Path
            d="M68 54h12l4-6 5 13 6-20 6 16 5-6 4 3h15"
            fill="none"
            stroke="#14917C"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M69 75h55 M69 82h38"
            stroke="#BCDCD0"
            strokeWidth={3}
            strokeLinecap="round"
          />
        </G>
        <Path
          d="M25 127 34 82 Q36 74 45 74 H85 Q92 74 96 69 L100 65 Q103 62 109 62 H148 Q158 62 156 72 L146 129 Q144 139 135 139 H32 Q24 139 25 127Z"
          fill="#249B84"
        />
        <Path
          d="M25 125 35 81 Q37 73 45 73 H86 Q91 73 96 68 L101 64 Q104 61 110 61 H149 Q159 61 157 71 L146 126 Q144 136 135 136 H33 Q23 136 25 125Z"
          fill="url(#mbFolderFace)"
          stroke="#C0F9D9"
          strokeWidth={0.8}
        />
        <G transform="translate(91 103) scale(1.15) skewX(-7)">
          <Path
            d="M-5 -12 Q-5 -15 -2 -15 H2 Q5 -15 5 -12 V-5 H12 Q15 -5 15 -2 V2 Q15 5 12 5 H5 V12 Q5 15 2 15 H-2 Q-5 15 -5 12 V5 H-12 Q-15 5 -15 2 V-2 Q-15 -5 -12 -5 H-5Z"
            fill="#F4FFF6"
          />
        </G>
      </G>
    </Svg>
  );
});
