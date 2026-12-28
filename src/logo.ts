/** The logo: an open folder with a loading ring. public/logo.svg and public/favicon.svg are the same drawing. It keeps its own green, whatever the accent is. */
export const LOGO = {
  box: { x: 69, y: 186, w: 1112, h: 909 },
  green: '#019946',
  fills: [
    'M124 514V275C124 225 164 186 213 186H430C457 186 480 205 493 226L519 268Q526 279 539 279H1043C1073 279 1095 312 1095 350V514H1049V345C1049 312 1042 300 1023 300C930 313 840 321 750 325H537C515 325 495 313 484 296L453 246Q445 233 430 233H213C191 233 173 251 173 273V514Z',
    'M217 514L236 412C239 399 250 390 264 389L992 322C1006 321 1018 330 1020 344L1043 514H999L980 362L275 427L259 514Z',
  ],
  lines: [
    { width: 47, d: 'M136 514H1115C1143 514 1164 538 1158 565L1052 1027C1046 1053 1022 1071 994 1071H236C210 1071 188 1053 183 1027L92 565C87 538 108 514 136 514Z' },
    { width: 49, d: 'M613 608A187.5 195 0 1 0 800 798' },
    { width: 43, d: 'M686 607L676 634M755 647L732 669M801 717L773 729' },
  ],
};

/** Draws the logo on a picture, `w` wide, with its top left corner at x, y. */
export function drawLogo(ctx: CanvasRenderingContext2D, x: number, y: number, w: number) {
  const { box, fills, green, lines } = LOGO; const k = w / box.w;
  ctx.save(); ctx.translate(x, y); ctx.scale(k, k); ctx.translate(-box.x, -box.y);
  ctx.fillStyle = green; ctx.strokeStyle = green; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const d of fills) ctx.fill(new Path2D(d));
  for (const { d, width } of lines) { ctx.lineWidth = width; ctx.stroke(new Path2D(d)); }
  ctx.restore();
}
