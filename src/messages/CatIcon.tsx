import React from 'react';
import { Lottie } from 'lottie-react';
import { useReducedMotion } from 'framer-motion';
import type { Cat } from './data';

/* Animated 3D emoji (Lottie) on a soft coloured halo — the category icon. */
export const CatIcon = ({ cat, active }: { cat: Cat; active?: boolean }) => {
  const reduce = useReducedMotion();
  return (
    <span className={`msg-cat-ico${active ? ' is-active' : ''}`} style={{ ['--c' as string]: cat.color }}>
      <Lottie src={cat.anim} loop={!reduce} autoplay={!reduce} className="msg-cat-lottie" />
    </span>
  );
};
