/** The pictures in the drop boxes, one family in the colour of the site. They move a little when a file is held over the box. */
import React from 'react';

const Page = ({ x, y, w = 52, h = 72, turn = 0 }: { x: number; y: number; w?: number; h?: number; turn?: number }) => {
  const rows = Math.floor((h - 20) / 10);
  return (
    <g transform={`rotate(${turn} ${x + w / 2} ${y + h / 2})`}>
      <rect x={x} y={y} width={w} height={h} rx="4" className="a-sheet" />
      <path d={Array.from({ length: rows }, (_, i) => `M${x + 9} ${y + 14 + i * 10}h${i === rows - 1 ? w * 0.4 : w - 18}`).join('')} className="a-lines" />
    </g>
  );
};
const Photo = ({ x, y, w = 54, h = 68, turn = 0 }: { x: number; y: number; w?: number; h?: number; turn?: number }) => {
  const [l, t, iw, ih] = [x + 5, y + 5, w - 10, (h - 10) * 0.74]; const at = (a: number, b: number) => `${l + iw * a} ${t + ih * b}`;
  return (
    <g transform={`rotate(${turn} ${x + w / 2} ${y + h / 2})`}>
      <rect x={x} y={y} width={w} height={h} rx="4" className="a-sheet" />
      <rect x={l} y={t} width={iw} height={ih} rx="2" fill="#cfe7f8" />
      <circle cx={l + iw * 0.74} cy={t + ih * 0.28} r={Math.min(iw, ih) * 0.13} fill="#f6c445" />
      <path d={`M${at(0, 0.86)}L${at(0.3, 0.44)}L${at(0.54, 0.76)}L${at(0.72, 0.57)}L${at(1, 0.9)}V${t + ih - 2}a2 2 0 0 1-2 2H${l + 2}a2 2 0 0 1-2-2Z`} className="a-hill" />
    </g>
  );
};

const ART = {
  /** An open folder. */
  share: (
    <>
      <path d="M17 45a7 7 0 0 1 7-7h30a7 7 0 0 1 5 2l8 8h76a7 7 0 0 1 7 7v9l-11 43H25Z" className="a-back" />
      <g className="a-up"><Page x={39} y={15} h={74} turn={-11} /></g>
      <g className="a-up is-late"><Photo x={80} y={14} w={56} h={70} turn={9} /></g>
      <path d="M17 69a6 6 0 0 1 5.9-7h42l9-8h72.2a6 6 0 0 1 5.9 7l-8.5 50a7 7 0 0 1-6.9 6H31a7 7 0 0 1-6.9-5.8Z" className="a-front" />
      <path d="M24 65.5h42.5l9-8H146" className="a-edge" />
    </>
  ),
  /** A press that squeezes papers. */
  compress: (
    <>
      <path d="M34 85h100l12 12H22Z" className="a-back" />
      <g className="a-squeeze"><Page x={37} y={42} w={46} h={50} turn={-4} /><Photo x={84} y={41} w={48} h={52} turn={4} /></g>
      <rect x="22" y="95" width="124" height="19" rx="6" className="a-front" />
      <path d="M77 107.5l7-6 7 6" className="a-white" />
      <g className="a-press">
        <rect x="76" y="2" width="16" height="14" rx="3" className="a-back" />
        <path d="M34 13h100a4 4 0 0 1 3 1.4L146 26H22l9-11.6a4 4 0 0 1 3-1.4Z" className="a-top" />
        <rect x="22" y="24" width="124" height="21" rx="6" className="a-front" />
        <path d="M28 27.5h112" className="a-edge" />
        <path d="M77 32l7 6 7-6" className="a-white" />
      </g>
    </>
  ),
  /** One page becomes another. */
  convert: (
    <>
      <g className="a-up"><Page x={24} y={20} w={56} h={78} turn={-9} /></g>
      <g className="a-up is-late"><g transform="rotate(8 117 62)">
        <rect x="92" y="26" width="58" height="80" rx="7" className="a-back" />
        <rect x="88" y="22" width="58" height="80" rx="7" className="a-front" />
        <path d="M93 25.5h48" className="a-edge" />
        <path d="M99 42h36M99 53h36M99 64h22" className="a-white is-thin" />
      </g></g>
      <circle cx="85" cy="87" r="22" className="a-back" />
      <circle cx="84" cy="83" r="22" className="a-top" />
      <path d="M74 79h18m-5-5.5 5.5 5.5-5.5 5.5M94 88.5H76m5-5.5-5.5 5.5 5.5 5.5" className="a-white is-thin" />
    </>
  ),
  /** A page on a scanner. */
  scan: (
    <>
      <path d="M32 78h104l14 14H18Z" className="a-back" />
      <g className="a-up"><Page x={51} y={8} w={66} h={82} /></g>
      <path d="M42 74h84" className="a-beam" />
      <rect x="18" y="90" width="132" height="24" rx="7" className="a-front" />
      <path d="M25 94h118" className="a-edge" />
      <path d="M32 103h50" className="a-white is-thin" /><circle cx="134" cy="103" r="3.5" fill="#fff" />
    </>
  ),
  /** A passport and its photo. */
  passport: (
    <>
      <g className="a-up"><g transform="rotate(-8 66 64)">
        <rect x="35" y="24" width="64" height="86" rx="7" className="a-back" />
        <rect x="31" y="20" width="64" height="86" rx="7" className="a-front" />
        <path d="M37 23.5h52" className="a-edge" />
        <circle cx="63" cy="52" r="14" className="a-white is-thin" /><path d="M49 52h28M63 38c-9 9-9 19 0 28 9-9 9-19 0-28" className="a-white is-thin" />
        <path d="M49 84h28M55 93h16" className="a-white is-thin" />
      </g></g>
      <g className="a-up is-late"><g transform="rotate(9 118 72)">
        <rect x="93" y="38" width="50" height="66" rx="4" className="a-sheet" /><rect x="98" y="43" width="40" height="50" rx="2" fill="#d6e9f7" />
        <circle cx="118" cy="62" r="9" className="a-hill" /><path d="M102 93c0-12 7-18 16-18s16 6 16 18Z" className="a-hill" />
      </g></g>
    </>
  ),
  /** A clapperboard. */
  video: (
    <>
      <rect x="35" y="48" width="106" height="64" rx="8" className="a-back" />
      <rect x="29" y="46" width="106" height="64" rx="8" className="a-front" />
      <path d="M36 50h92" className="a-edge" />
      <path d="M74 65.5v25a2 2 0 0 0 3 1.7l21-12.5a2 2 0 0 0 0-3.4L77 63.8a2 2 0 0 0-3 1.7Z" fill="#fff" />
      <g className="a-clap">
        <rect x="29" y="25" width="106" height="19" rx="5" className="a-top" />
        <path d="M44 26l-9 17M66 26l-9 17M88 26l-9 17M110 26l-9 17M130 26l-9 17" stroke="#fff" strokeWidth="6.5" />
      </g>
    </>
  ),
};
export type Art = keyof typeof ART;

export const DropArt = ({ name }: { name: Art }) => <svg className="db-art" viewBox="0 0 168 128" aria-hidden="true"><ellipse cx="84" cy="119" rx="74" ry="7" className="a-shade" />{ART[name]}</svg>;
