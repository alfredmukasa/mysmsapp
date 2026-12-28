export type PaperName = 'a4' | 'letter';
/** In pixels, 96 to the inch. */
export const PAPER: Record<PaperName, [number, number]> = { a4: [793.7, 1122.5], letter: [816, 1056] };
export const MARGIN = 46;
/** Letter is what people print on in North America and a few other places; everyone else has A4. */
export const usualPaper = (): PaperName => (/^en$|-(US|CA|MX|PH|CL|CO|VE|CR|GT|PA|DO|PR)\b/i.test(navigator.language) ? 'letter' : 'a4');
