/** 75 → 1:15 */
export const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec || 0));
  const [h, m, r] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, String(s % 60).padStart(2, '0')];
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};
