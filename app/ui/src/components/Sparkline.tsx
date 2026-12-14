import React, { useMemo } from 'react';

interface SparklineProps {
  values: number[];
  maxVal: number;
  color: string;
  fillAlpha?: number;
}

const WIDTH = 180;
const HEIGHT = 32;

function toPoints(values: number[], cap: number): string {
  const safe = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const max = Math.max(1, cap);
  return safe
    .map((v, i) => {
      const x = (i / (safe.length - 1)) * WIDTH;
      const norm = Math.max(0, Math.min(1, v / max));
      const y = HEIGHT - 2 - norm * (HEIGHT - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export const Sparkline: React.FC<SparklineProps> = React.memo(
  ({ values, maxVal, color, fillAlpha = 0.1 }) => {
    const { linePts, areaPts } = useMemo(() => {
      const line = toPoints(values, maxVal);
      return {
        linePts: line,
        areaPts: `0,${HEIGHT} ${line} ${WIDTH},${HEIGHT}`,
      };
    }, [values, maxVal]);

    return (
      <div className="sparkline-wrap">
        <svg
          className="sparkline-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points={areaPts} fill={color} fillOpacity={fillAlpha} />
          <polyline
            points={linePts}
            fill="none"
            stroke={color}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }
);

Sparkline.displayName = 'Sparkline';

interface DualSparklineProps {
  primary: number[];
  secondary: number[];
  primaryColor: string;
  secondaryColor: string;
}

export const DualSparkline: React.FC<DualSparklineProps> = React.memo(
  ({ primary, secondary, primaryColor, secondaryColor }) => {
    const { ptsA, ptsB } = useMemo(() => {
      let peak = 60;
      for (const v of primary) if (v > peak) peak = v;
      for (const v of secondary) if (v > peak) peak = v;
      return {
        ptsA: toPoints(primary, peak),
        ptsB: toPoints(secondary, peak),
      };
    }, [primary, secondary]);

    return (
      <div className="sparkline-wrap">
        <svg
          className="sparkline-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polyline
            points={ptsA}
            fill="none"
            stroke={primaryColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points={ptsB}
            fill="none"
            stroke={secondaryColor}
            strokeWidth="1.4"
            strokeDasharray="3 2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }
);

DualSparkline.displayName = 'DualSparkline';
