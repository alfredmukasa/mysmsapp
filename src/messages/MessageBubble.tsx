import React from 'react';
import { Lottie } from 'lottie-react';
import { useReducedMotion } from 'framer-motion';
import { type Cat, type Personal, fontStack, inkFor, occasionById, TEXT_PX } from './data';

/* The one chat bubble, reused by the preview and (later) the shared page + card.
   A circular avatar (personal photo, or the category art as fallback) overlaps
   the top-left corner. Colour, font and text size come from `personal`. */
export const MessageBubble = ({ text, cat, personal }: { text: string; cat: Cat; personal: Personal }) => {
  const reduce = useReducedMotion();
  const occ = occasionById(personal.occasion);
  const bg = personal.color;
  const ink = inkFor(bg);
  const style: React.CSSProperties = {
    ['--bubble-bg' as string]: bg,
    ['--bubble-ink' as string]: ink,
    fontFamily: fontStack(personal.font),
    fontSize: `${TEXT_PX[personal.size]}px`,
  };
  return (
    <div className="mb" style={style}>
      {occ.emoji && <span className="mb-occasion" aria-hidden="true">{occ.emoji}</span>}
      <div className="mb-head">
        <span className="mb-avatar">
          {personal.photo
            ? <img src={personal.photo} alt="" />
            : <Lottie src={cat.anim} loop={!reduce} autoplay={!reduce} className="mb-avatar-lottie" />}
        </span>
        {personal.name.trim() && <span className="mb-name">{personal.name.trim()}</span>}
      </div>
      <p className="mb-text">{text}</p>
    </div>
  );
};
