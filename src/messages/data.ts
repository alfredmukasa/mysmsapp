/* Shared data, types and helpers for the Messages feature.
   One payload type (Personal) and one data set, reused by the grid, the
   preview/personalize screen and (later) the shared-link page and card image. */
import allAnim from '../assets/lottie/all.json';
import loveAnim from '../assets/lottie/love.json';
import wishesAnim from '../assets/lottie/wishes.json';
import greetingsAnim from '../assets/lottie/greetings.json';
import blessingsAnim from '../assets/lottie/blessings.json';
import gratitudeAnim from '../assets/lottie/gratitude.json';
import celebrationsAnim from '../assets/lottie/celebrations.json';

// `emoji` is a plain-text stand-in for the animated art, used where Lottie can't render
// (e.g. drawing the avatar onto the shared card <canvas>).
export type Cat = { id: string; name: string; color: string; emoji: string; anim: object };

export const CATS: Cat[] = [
  { id: 'all', name: 'All', color: '#a1a1aa', emoji: '✨', anim: allAnim },
  { id: 'love', name: 'Love', color: '#ff5c8a', emoji: '❤️', anim: loveAnim },
  { id: 'wishes', name: 'Wishes', color: '#ffcf5c', emoji: '⭐', anim: wishesAnim },
  { id: 'greetings', name: 'Greetings', color: '#5ca8ff', emoji: '👋', anim: greetingsAnim },
  { id: 'blessings', name: 'Blessings', color: '#b48cf2', emoji: '🙏', anim: blessingsAnim },
  { id: 'gratitude', name: 'Gratitude', color: '#3ebd7a', emoji: '🙌', anim: gratitudeAnim },
  { id: 'celebrations', name: 'Celebrations', color: '#f0883e', emoji: '🎉', anim: celebrationsAnim },
];
export const catById = (id: string): Cat => CATS.find((c) => c.id === id) ?? CATS[0];

export type Msg = { id: string; cat: string; text: string };
export const MESSAGES: Msg[] = [
  // Love
  { id: 'lo1', cat: 'love', text: 'You mean the world to me, today and always.' },
  { id: 'lo2', cat: 'love', text: 'Every moment with you feels like a blessing.' },
  { id: 'lo3', cat: 'love', text: 'Just a reminder that you are deeply loved.' },
  { id: 'lo4', cat: 'love', text: 'My heart smiles every time I think of you.' },
  // Wishes
  { id: 'wi1', cat: 'wishes', text: 'Wishing you a day as wonderful as you are.' },
  { id: 'wi2', cat: 'wishes', text: 'May all your dreams find their way to you.' },
  { id: 'wi3', cat: 'wishes', text: "Here's to good news, bright days and big smiles." },
  { id: 'wi4', cat: 'wishes', text: 'Sending you a little wish for a beautiful week.' },
  // Greetings
  { id: 'gr1', cat: 'greetings', text: 'Hello! Hope your day is off to a lovely start.' },
  { id: 'gr2', cat: 'greetings', text: 'Good morning — may today be kind to you.' },
  { id: 'gr3', cat: 'greetings', text: 'Hi there, just thinking of you today.' },
  { id: 'gr4', cat: 'greetings', text: 'Hey! Sending a little sunshine your way.' },
  // Blessings
  { id: 'bl1', cat: 'blessings', text: 'Praying for peace and joy to fill your day.' },
  { id: 'bl2', cat: 'blessings', text: 'May you be blessed with strength and calm.' },
  { id: 'bl3', cat: 'blessings', text: 'Sending you light, love and good thoughts.' },
  { id: 'bl4', cat: 'blessings', text: 'May grace follow you wherever you go.' },
  // Gratitude
  { id: 'ga1', cat: 'gratitude', text: 'Thank you — it truly means so much.' },
  { id: 'ga2', cat: 'gratitude', text: 'I appreciate you more than words can say.' },
  { id: 'ga3', cat: 'gratitude', text: 'Grateful for you today and every day.' },
  { id: 'ga4', cat: 'gratitude', text: 'You make the world a little better. Thank you.' },
  // Celebrations
  { id: 'ce1', cat: 'celebrations', text: 'Congratulations! You absolutely earned this.' },
  { id: 'ce2', cat: 'celebrations', text: 'Happy birthday — may it be your best one yet!' },
  { id: 'ce3', cat: 'celebrations', text: 'So proud of you. Enjoy every moment!' },
  { id: 'ce4', cat: 'celebrations', text: 'Cheers to you and this wonderful news!' },
];

/* ---- Personalization: the one payload that describes a customized message ---- */
export type TextSize = 'sm' | 'md' | 'lg';
export type Personal = {
  name: string;
  photo: string | null; // temporary data URL, held in memory only (never persisted in Phase 1)
  color: string; // bubble background (hex)
  size: TextSize;
  font: string; // FONTS id
  occasion: string; // OCCASIONS id
};
export const defaultPersonal = (): Personal => ({ name: '', photo: null, color: '#ffffff', size: 'md', font: 'sans', occasion: 'none' });

export const COLORS = ['#ffffff', '#111114', '#2f6bff', '#1f9d57', '#ff5c8a', '#7c5cff', '#f6a609', '#0ea5a5'];

export type Font = { id: string; name: string; stack: string };
export const FONTS: Font[] = [
  { id: 'sans', name: 'Sans', stack: "'Geist Variable', system-ui, -apple-system, sans-serif" },
  { id: 'serif', name: 'Serif', stack: "Georgia, 'Times New Roman', serif" },
  { id: 'rounded', name: 'Rounded', stack: "'Trebuchet MS', 'Segoe UI', system-ui, sans-serif" },
  { id: 'casual', name: 'Casual', stack: "'Comic Sans MS', 'Segoe Print', 'Bradley Hand', cursive" },
  { id: 'mono', name: 'Mono', stack: "ui-monospace, 'SFMono-Regular', Menlo, monospace" },
];
export const fontStack = (id: string): string => (FONTS.find((f) => f.id === id) ?? FONTS[0]).stack;

export const TEXT_PX: Record<TextSize, number> = { sm: 15, md: 18, lg: 23 };

export type Occasion = { id: string; name: string; emoji: string; color: string | null };
export const OCCASIONS: Occasion[] = [
  { id: 'none', name: 'None', emoji: '', color: null },
  { id: 'birthday', name: 'Birthday', emoji: '🎂', color: '#f6a609' },
  { id: 'love', name: 'Love', emoji: '❤️', color: '#ff5c8a' },
  { id: 'christmas', name: 'Christmas', emoji: '🎄', color: '#1f9d57' },
  { id: 'congrats', name: 'Congrats', emoji: '🎉', color: '#7c5cff' },
  { id: 'thanks', name: 'Thanks', emoji: '🙏', color: '#0ea5a5' },
];
export const occasionById = (id: string): Occasion => OCCASIONS.find((o) => o.id === id) ?? OCCASIONS[0];

/** Pick readable text colour (near-black or white) for a given background hex. */
export function inkFor(bg: string): string {
  const hex = bg.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  // relative luminance (sRGB)
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.6 ? '#141414' : '#ffffff';
}

/** Downscale an image file to a small square-ish data URL, kept only in memory. */
export function fileToSmallDataUrl(file: File, max = 384): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not a valid image.'));
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { reject(new Error('Could not process that image.')); return; }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}
