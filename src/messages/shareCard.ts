/* Draws the shared-message card on a <canvas> at share time: the chat bubble, the avatar
   (the user's photo, or the category emoji) and app branding. The same image is uploaded as
   the social-preview card and shown on the /s/:id page. Rendering client-side means the server
   only stores and serves it. It mirrors the on-screen preview: same colour, font, text size,
   occasion and the avatar overlapping the bubble's top-left corner. */

import type { TextSize } from './data';
import { drawLogo } from '../logo';

export type CardInput = {
  text: string;
  name: string;
  bubbleColor: string; // hex
  ink: string; // readable text colour for the bubble
  photo: string | null; // data URL, or null to use the category emoji
  catEmoji: string;
  occasionEmoji: string; // '' when none
  font: string; // CSS font stack (matches the preview)
  size: TextSize; // sm | md | lg
};

const W = 1200;
const H = 630;
const EMOJI = "'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = src;
  });

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = word; }
      else line = next;
    }
    lines.push(line);
  }
  return lines;
}

/** Draw the card and return it as a JPEG blob (1200x630). */
export async function composeCard(input: CardInput): Promise<Blob> {
  // Make sure web fonts are ready so text is measured and drawn in the right face.
  if ('fonts' in document) { try { await document.fonts.ready; } catch { /* ignore */ } }

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available.');

  // Background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#000000');
  bg.addColorStop(0.6, '#0c0c0f');
  bg.addColorStop(1, '#141418');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.82, H * 0.1, 40, W * 0.82, H * 0.1, 640);
  glow.addColorStop(0, 'rgba(255,255,255,.14)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Geometry
  const bx = 150;
  const bw = 900;
  const padX = 54;
  const avatar = 120;

  // Message text sizing: base from the chosen size, reduced for long messages.
  const base = input.size === 'lg' ? 52 : input.size === 'sm' ? 38 : 45;
  const len = input.text.length;
  const fontSize = len > 240 ? Math.min(base, 30) : len > 130 ? Math.min(base, 38) : base;
  const lineH = Math.round(fontSize * 1.34);
  const textFont = (px: number, weight = '') => `${weight}${px}px ${input.font}`;

  ctx.font = textFont(fontSize);
  const lines = wrap(ctx, input.text || '…', bw - padX * 2);
  const textH = lines.length * lineH;

  // Vertical layout: avatar straddles the top edge; a head band; then the text.
  const textTop = 96; // from bubble top to the top of the text block
  const bh = textTop + textH + 46;
  const by = Math.max(70, (H - bh) / 2 - 6);

  // Bubble
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.45)';
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 22;
  ctx.fillStyle = input.bubbleColor;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, [34, 34, 34, 12]);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,.10)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, [34, 34, 34, 12]);
  ctx.stroke();
  // tail (bottom-left)
  ctx.fillStyle = input.bubbleColor;
  ctx.save();
  ctx.translate(bx + 56, by + bh);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-16, -16, 24, 24);
  ctx.restore();

  // Avatar — overlaps the top-left corner (centre sits just below the top edge)
  const acx = bx + padX + avatar / 2;
  const acy = by + 14;
  ctx.save();
  ctx.beginPath();
  ctx.arc(acx, acy, avatar / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (input.photo) {
    try {
      const img = await loadImage(input.photo);
      const s = Math.max(avatar / img.width, avatar / img.height);
      const dw = img.width * s; const dh = img.height * s;
      ctx.drawImage(img, acx - dw / 2, acy - dh / 2, dw, dh);
    } catch {
      ctx.fillStyle = '#e9e9ee'; ctx.fillRect(acx - avatar / 2, acy - avatar / 2, avatar, avatar);
    }
  } else {
    ctx.fillStyle = '#f1f1f4';
    ctx.fillRect(acx - avatar / 2, acy - avatar / 2, avatar, avatar);
    ctx.fillStyle = '#000';
    ctx.font = `${Math.round(avatar * 0.5)}px ${EMOJI}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(input.catEmoji || '✨', acx, acy + 2);
  }
  ctx.restore();
  // ring in the bubble colour, like the on-screen avatar border
  ctx.strokeStyle = input.bubbleColor;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(acx, acy, avatar / 2 + 1, 0, Math.PI * 2);
  ctx.stroke();

  // Name (to the right of the avatar)
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  if (input.name.trim()) {
    ctx.fillStyle = input.ink;
    ctx.globalAlpha = 0.92;
    ctx.font = textFont(Math.round(fontSize * 0.82), '700 ');
    ctx.fillText(input.name.trim(), bx + padX + avatar + 24, by + 42);
    ctx.globalAlpha = 1;
  }

  // Occasion emoji (top-right of the bubble)
  if (input.occasionEmoji) {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `${Math.round(fontSize * 1.05)}px ${EMOJI}`;
    ctx.fillText(input.occasionEmoji, bx + bw - 34, by + 52);
  }

  // Message text
  ctx.fillStyle = input.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = textFont(fontSize);
  let ty = by + textTop + fontSize;
  for (const line of lines) { ctx.fillText(line, bx + padX, ty); ty += lineH; }

  // Brand footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f4f4f5';
  ctx.font = `700 26px 'Geist Variable', system-ui, sans-serif`;
  const mark = 34; const gap = 12; const named = ctx.measureText('Stationarry').width;
  drawLogo(ctx, (W - mark - gap - named) / 2, H - 68, mark);
  ctx.fillText('Stationarry', (W + mark + gap) / 2, H - 46);
  ctx.fillStyle = 'rgba(255,255,255,.55)';
  ctx.font = `20px 'Geist Variable', system-ui, sans-serif`;
  ctx.fillText('messages to copy & share', W / 2, H - 20);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not create the image.'))), 'image/jpeg', 0.9);
  });
}
