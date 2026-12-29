import React from 'react';
import { LOGO } from '../logo';

/** Always stands next to the name of the site, so it says nothing to a screen reader. */
export function Logo({ width = 36 }: { width?: number }) {
  const { box, fills, green, lines } = LOGO;
  return (
    <svg className="ws-logo" width={width} height={Math.round((width * box.h) / box.w)} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true" focusable="false">
      <g fill={green}>{fills.map((d) => <path key={d} d={d} />)}</g>
      <g fill="none" stroke={green} strokeLinecap="round">{lines.map(({ d, width: w }) => <path key={d} d={d} strokeWidth={w} />)}</g>
    </svg>
  );
}
