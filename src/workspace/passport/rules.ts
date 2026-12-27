/**
 * What each country asks of a photo. Every number comes from the page in `url`, looked at on 27 December 2026.
 * `seen: 'page'` means the numbers were read on that page. `'summary'` means the page would not open for us, and
 * the numbers come from a search engine's summary of it, so people are told to check it themselves.
 * Countries whose own offices disagree are left out: “My own size” covers them.
 */

/**
 * make: a photo of your own, cut to size.
 * whole: they crop it themselves and ask people not to.
 * studio: only a photographer's photo is taken, so all we can give is the rules to bring along.
 * office: they take the photo themselves.
 */
export type Way = 'make' | 'whole' | 'studio' | 'office';
type Pair = [number, number];
export type Rule = {
  id: string; country: string; label: string; way: Way;
  /** Width and height on paper, in mm. */
  mm?: Pair;
  /** Chin to the top of the head: in mm on paper, or as a share of the height of the picture. */
  head?: { mm: Pair } | { share: Pair };
  /** Width for each unit of height, where they give no size. */
  shape?: number;
  /** The hair counts as part of the head. */
  hair?: boolean;
  /** Pixels of the file. The same twice means exactly that. */
  px?: { min: Pair; max?: Pair };
  /** Size of the file in KB, 0 where they give no limit. */
  kb?: Pair;
  /** The fewest dots per inch in print. */
  dpi?: number;
  back: string;
  notes?: string[];
  url: string; seen: 'page' | 'summary';
};
const exactly = (w: number, h: number) => ({ min: [w, h] as Pair, max: [w, h] as Pair });
const MB = 1024;
const WHITE = 'Plain white';
const LIGHT = 'Plain and light';
const UNTOUCHED = 'No filters, retouching or new background: they refuse photos that were changed.';
const SHOP = 'Have it printed at a photo shop. Prints made at home are often refused.';

export const RULES: Rule[] = [
  { id: 'au-passport', country: 'Australia', label: 'Passport', way: 'make', mm: [35, 45], head: { mm: [32, 36] }, back: 'Plain white or light grey', notes: ['They want glossy prints from a photo shop, not from an inkjet printer.', 'Australia advises against photo apps because of identity fraud. Here your photo stays on this device, but a shop is the safer choice.', UNTOUCHED], url: 'https://www.passports.gov.au/help/passport-photos', seen: 'page' },
  { id: 'br-child', country: 'Brazil', label: 'Passport, child under 5', way: 'make', mm: [50, 70], back: WHITE, notes: ['Nothing may cover the child’s face.'], url: 'https://www.gov.br/pf/pt-br/assuntos/passaporte/documentacao/lista-brasileiro', seen: 'summary' },
  { id: 'br-passport', country: 'Brazil', label: 'Passport, age 5 and over', way: 'office', back: '', notes: ['The Federal Police take the photo at your appointment.'], url: 'https://www.gov.br/pf/pt-br/assuntos/passaporte/ajuda/duvidas_/documentacao/documentacao-fotografia-5x7-o-que-preciso', seen: 'page' },
  { id: 'ca-visa', country: 'Canada', label: 'Visitor visa', way: 'make', mm: [35, 45], head: { mm: [31, 36] }, back: 'Plain white or light', notes: ['Two photos on photo paper, less than 6 months old.', 'A digital photo must not be altered, so it is only cut to size here.'], url: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/application/application-forms-guides/temporary-resident-visa-application-photograph-specifications.html', seen: 'page' },
  { id: 'ca-iec', country: 'Canada', label: 'Work permit online (IEC)', way: 'make', mm: [35, 45], head: { mm: [31, 36] }, px: { min: [420, 540] }, kb: [60, 240], back: 'Plain white or light', url: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/work-canada/iec/apply-work-permit.html', seen: 'page' },
  { id: 'ca-online', country: 'Canada', label: 'Passport renewal online', way: 'studio', head: { share: [0.45, 0.5] }, px: { min: [1200, 1800], max: [3000, 4500] }, kb: [200, 5 * MB], back: 'Plain white or light', notes: ['Ask the photographer for the original JPG file from the camera, not a scan of a print.', 'You need the name and address of the studio, and the date.', 'Cropping counts as altering it, so send the file exactly as you get it.'], url: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html', seen: 'page' },
  { id: 'ca-passport', country: 'Canada', label: 'Passport on paper', way: 'studio', mm: [50, 70], head: { mm: [31, 36] }, back: 'Plain white or light', notes: ['Prints made at home are refused.', 'Cropping, filters and AI tools count as altering the photo.'], url: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html', seen: 'page' },
  { id: 'ca-pr', country: 'Canada', label: 'Permanent residence', way: 'studio', mm: [50, 70], head: { mm: [31, 36] }, px: { min: [715, 1000], max: [2000, 2800] }, kb: [0, 4 * MB], back: WHITE, notes: ['One photo needs your name and date of birth, the date, and the name and address of the studio on the back.', 'A digital photo needs the same facts in a separate file, with the receipt.'], url: 'https://www.canada.ca/content/dam/ircc/migration/ircc/english/information/applications/guides/pdf/5445eb-e.pdf', seen: 'page' },
  { id: 'cn-visa', country: 'China', label: 'Visa', way: 'make', mm: [33, 48], head: { mm: [28, 33] }, px: { min: [354, 472], max: [420, 560] }, back: WHITE, url: 'https://bio.visaforchina.cn/MES3_EN/tongzhigonggao/192521330380378112.html', seen: 'summary' },
  { id: 'cz-visa', country: 'Czech Republic', label: 'Visa', way: 'make', mm: [35, 45], back: LIGHT, notes: ['From the eyes to the chin must be at least 13 mm.'], url: 'https://mzv.gov.cz/jnp/en/information_for_aliens/supporting_documents_overview/photo.html', seen: 'page' },
  { id: 'eu-visa', country: 'Europe (Schengen)', label: 'Schengen visa', way: 'make', mm: [35, 45], head: { mm: [32, 36] }, back: 'White or light', notes: ['These are the numbers of the German embassies. Look at the page of the embassy you apply to.', UNTOUCHED], url: 'https://uk.diplo.de/uk-en/02/visa-faq-2442852', seen: 'summary' },
  { id: 'fi-passport', country: 'Finland', label: 'Passport or ID card', way: 'studio', mm: [36, 47], head: { mm: [32, 36] }, px: exactly(500, 653), kb: [0, 250], back: LIGHT, notes: ['Most studios in Finland send the photo to the police and give you a code.'], url: 'https://poliisi.fi/en/submitting-passport-photographs', seen: 'summary' },
  { id: 'fr-passport', country: 'France', label: 'Passport or ID card', way: 'studio', mm: [35, 45], head: { mm: [32, 36] }, back: 'Light blue or light grey. White is not allowed', notes: ['Only a professional or an approved photo booth.'], url: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F10619?lang=en', seen: 'page' },
  { id: 'de-passport', country: 'Germany', label: 'Passport or ID card', way: 'studio', mm: [35, 45], head: { mm: [32, 36] }, back: LIGHT, notes: ['Since May 2025 the photo is digital. An approved studio sends it, or the office takes it.'], url: 'https://www.personalausweisportal.de/SharedDocs/faqs/Webs/PA/EN/Servicebox/paper_passport_photo.html', seen: 'summary' },
  { id: 'gh-passport', country: 'Ghana', label: 'Passport', way: 'make', mm: [35, 45], back: WHITE, url: 'https://oslo.mfa.gov.gh/passport', seen: 'summary' },
  { id: 'in-passport', country: 'India', label: 'Passport', way: 'make', mm: [35, 45], head: { share: [0.8, 0.85] }, px: exactly(630, 810), back: WHITE, notes: [UNTOUCHED], url: 'https://embassy.passportindia.gov.in/pdf/Guidelines_for_ICAO_Compliant_Photographs_for_Passport_Applications.pdf', seen: 'summary' },
  { id: 'in-visa', country: 'India', label: 'Visa (regular)', way: 'make', px: { min: [350, 350], max: [1000, 1000] }, kb: [10, 300], back: 'White or light', url: 'https://indianvisaonline.gov.in/visa/VSS_IMAGE.pdf', seen: 'page' },
  { id: 'in-evisa', country: 'India', label: 'e-Visa', way: 'make', shape: 1, kb: [10, 1 * MB], back: 'White or light', notes: ['No glasses and no border.'], url: 'https://indianvisaonline.gov.in/evisa/tvoa.html', seen: 'page' },
  { id: 'id-visa', country: 'Indonesia', label: 'e-Visa', way: 'make', mm: [40, 60], head: { share: [0.5, 0.6] }, px: { min: [400, 600] }, kb: [0, 200], back: LIGHT, url: 'https://evisa.imigrasi.go.id/front/register/wna', seen: 'summary' },
  { id: 'ie-online', country: 'Ireland', label: 'Passport online', way: 'whole', px: { min: [715, 951] }, kb: [0, 9 * MB], back: LIGHT, notes: ['Taken by someone else, from the waist up. No selfies, no zoom and no scans.', 'Photos taken at home are refused more often than those of an approved photographer.', UNTOUCHED], url: 'https://www.ireland.ie/en/dfa/passports/photo-guidelines/', seen: 'summary' },
  { id: 'it-passport', country: 'Italy', label: 'Passport', way: 'make', mm: [35, 45], head: { mm: [32, 35] }, back: WHITE, notes: ['These are the numbers of the consulate in Toronto. Some consulates ask for a slightly different size.'], url: 'https://constoronto.esteri.it/en/servizi-consolari-e-visti/servizi-per-il-cittadino-italiano/passaporti-e-carte-didentita/passaporto-per-maggiorenni/', seen: 'summary' },
  { id: 'jp-passport', country: 'Japan', label: 'Passport', way: 'make', mm: [35, 45], head: { mm: [32, 36] }, back: LIGHT, notes: ['No border, no hat, less than 6 months old.'], url: 'https://www.mofa.go.jp/mofaj/toko/passport/ic_photo.html', seen: 'summary' },
  { id: 'ke-passport', country: 'Kenya', label: 'Passport (embassy in Washington)', way: 'make', mm: [51, 51], back: WHITE, notes: ['Less than one month old, both ears showing, no glasses, no smile.', 'The high commission in Ottawa asks for 2.5 × 2 inches instead. Ask the office you apply to.'], url: 'https://kenyaembassydc.org/?p=4210', seen: 'page' },
  { id: 'ke-citizen', country: 'Kenya', label: 'eCitizen account', way: 'make', mm: [55, 55], head: { share: [0.7, 0.8] }, px: exactly(207, 207), back: WHITE, url: 'https://immigration.ecitizen.go.ke/', seen: 'summary' },
  { id: 'my-passport', country: 'Malaysia', label: 'Passport (Vancouver office)', way: 'studio', mm: [35, 50], head: { mm: [25, 30] }, back: 'Plain white or off-white', notes: ['Three identical photos with a date stamp from the studio.', 'Wear dark clothes that cover the shoulders. No glasses.'], url: 'https://www.kln.gov.my/uploads/can_vancouver/page/0/ba82dbb2-48ae-4a3e-876a-f6545b52bb4f-PASSPORT+PHOTO+SPECIFICATION+AND+SAMPLE+MALAYSIA.pdf', seen: 'page' },
  { id: 'np-child', country: 'Nepal', label: 'Passport, child under 5', way: 'make', mm: [35, 45], back: WHITE, notes: ['No border.'], url: 'https://nepalpassport.gov.np/en/process/what-kind-of-photo-is-required-for-the-passport', seen: 'page' },
  { id: 'np-passport', country: 'Nepal', label: 'Passport, age 5 and over', way: 'office', back: '', notes: ['The photo is taken at the enrolment centre.'], url: 'https://nepalpassport.gov.np/en/process/what-kind-of-photo-is-required-for-the-passport', seen: 'page' },
  { id: 'nl-passport', country: 'Netherlands', label: 'Passport, ID or driving licence', way: 'make', mm: [35, 45], head: { mm: [26, 30] }, dpi: 400, back: 'Plain light grey, light blue or white', notes: ['Printed on smooth photo paper. For a child under 11 the head may be from 19 mm.', 'They refuse photos altered by software. Here it is only cut to size, but a photographer is the safer choice.'], url: 'https://www.government.nl/themes/justice-security-and-defence/identification-documents/requirements-for-photos', seen: 'page' },
  { id: 'nz-passport', country: 'New Zealand', label: 'Passport', way: 'make', head: { share: [0.78, 0.82] }, hair: true, px: { min: [900, 1200], max: [4500, 6000] }, kb: [250, 5 * MB], back: LIGHT, notes: ['Taken by someone else from 1.5 m away. Selfies and scans of prints are refused.'], url: 'https://www.passports.govt.nz/passport-photos', seen: 'summary' },
  { id: 'ng-passport', country: 'Nigeria', label: 'Passport', way: 'make', px: exactly(600, 800), kb: [0, 2 * MB - 1], back: WHITE, notes: ['Hair must not cover the face or ears.'], url: 'https://passport.immigration.gov.ng/image-compliance', seen: 'summary' },
  { id: 'pk-visa', country: 'Pakistan', label: 'Visa online', way: 'make', mm: [35, 45], kb: [0, 350], back: WHITE, url: 'https://visa.nadra.gov.pk/photograph-guide/', seen: 'summary' },
  { id: 'pl-stay', country: 'Poland', label: 'Residence permit online', way: 'make', mm: [35, 45], head: { share: [0.7, 0.8] }, px: { min: [684, 883] }, kb: [0, 2560], back: LIGHT, url: 'https://mos.cudzoziemcy.gov.pl/media/dahpu5z1/fotografie-wymagania-en.pdf', seen: 'page' },
  { id: 'rw-passport', country: 'Rwanda', label: 'Passport (Irembo)', way: 'make', mm: [35, 45], kb: [0, 200], back: WHITE, notes: ['They give no size, only an upright shape, so the usual 35 × 45 mm is used here.', UNTOUCHED], url: 'https://support.irembo.gov.rw/en/support/solutions/articles/47001276112-tips-and-requirements-for-uploading-a-compliant-passport-photo', seen: 'summary' },
  { id: 'sa-visa', country: 'Saudi Arabia', label: 'e-Visa', way: 'make', px: exactly(200, 200), kb: [5, 100], back: WHITE, url: 'https://visa.visitsaudi.com/Home/PhotoSpecifications', seen: 'summary' },
  { id: 'sg-passport', country: 'Singapore', label: 'Passport or identity card', way: 'make', px: exactly(400, 514), kb: [0, 8 * MB], back: 'Not stated. Plain and light is safest', notes: ['You may only change the size. No filters or other changes.'], url: 'https://www.ica.gov.sg/photo-guidelines', seen: 'page' },
  { id: 'za-passport', country: 'South Africa', label: 'Passport or ID', way: 'make', mm: [35, 45], head: { mm: [29, 34] }, back: 'Light grey or plain cream', notes: [SHOP, 'Two identical photos, not more than one month old.'], url: 'https://dirco.gov.za/uk/wp-content/uploads/sites/5/2024/04/Passport_Photo_Requirements.pdf', seen: 'page' },
  { id: 'kr-passport', country: 'South Korea', label: 'Passport', way: 'make', mm: [35, 45], head: { mm: [32, 36] }, px: exactly(413, 531), kb: [0, 500], back: WHITE, notes: ['They refuse photos with a background that was removed or replaced.', UNTOUCHED], url: 'https://www.passport.go.kr/home/kor/contents.do?menuPos=32', seen: 'page' },
  { id: 'kr-card', country: 'South Korea', label: 'Residence card', way: 'make', mm: [35, 45], head: { mm: [25, 35] }, back: WHITE, notes: ['Both ears and level shoulders. No smile.'], url: 'https://www.immigration.go.kr/sites/immigration/file/photo-size.html', seen: 'page' },
  { id: 'lk-passport', country: 'Sri Lanka', label: 'Passport', way: 'make', mm: [35, 45], back: WHITE, notes: ['Three identical photos, less than 3 months old, no glasses.', 'Clothes must have another colour than the background.'], url: 'https://www.hc-london.gov.lk/en/general-information-for-passport-applicants', seen: 'page' },
  { id: 'tz-visa', country: 'Tanzania', label: 'Visa online', way: 'make', mm: [35, 45], kb: [0, 500], back: 'Plain', url: 'https://visa.immigration.go.tz/guidelines', seen: 'summary' },
  { id: 'tr-passport', country: 'Türkiye', label: 'Passport', way: 'make', mm: [50, 60], back: WHITE, notes: ['Less than 6 months old, mouth closed.'], url: 'https://frankfurt-bk.mfa.gov.tr/Mission/ShowAnnouncement/141037', seen: 'summary' },
  { id: 'ug-passport', country: 'Uganda', label: 'Passport', way: 'office', back: '', notes: ['The embassy in Washington takes the photo when you enrol.', 'Uganda gives no single photo size. If your office asks for prints, choose “My own size”.'], url: 'https://washington.mofa.go.ug/basic-page/passports', seen: 'summary' },
  { id: 'ae-id', country: 'United Arab Emirates', label: 'Identity authority (ICP)', way: 'make', mm: [35, 45], back: WHITE, url: 'https://icp.gov.ae/en/faq/', seen: 'summary' },
  { id: 'gb-online', country: 'United Kingdom', label: 'Passport online', way: 'whole', px: { min: [600, 750] }, kb: [50, 10 * MB], back: LIGHT, notes: ['Show the head, shoulders and upper body. Do not crop it: they do that.', 'Less than one month old.', 'Photos from a booth or shop are approved more often.'], url: 'https://www.gov.uk/photos-for-passports', seen: 'page' },
  { id: 'gb-paper', country: 'United Kingdom', label: 'Passport on paper', way: 'studio', mm: [35, 45], head: { mm: [29, 34] }, back: 'Plain cream or light grey', notes: ['The print must not be cut out of a larger picture, so use a booth or a shop.'], url: 'https://www.gov.uk/photos-for-passports/photo-requirements', seen: 'page' },
  { id: 'us-passport', country: 'United States', label: 'Passport on paper', way: 'make', mm: [51, 51], head: { mm: [25, 35] }, back: 'Plain white or off-white', notes: ['Less than 6 months old, on photo paper.', UNTOUCHED], url: 'https://travel.state.gov/en/passports/apply/help/photos.html', seen: 'summary' },
  { id: 'us-online', country: 'United States', label: 'Passport renewal online', way: 'make', shape: 1, head: { share: [0.5, 0.69] }, kb: [54, 10 * MB], back: 'Plain white or off-white', notes: ['You can also crop it while you upload it.', UNTOUCHED], url: 'https://travel.state.gov/en/passports/renew-replace/online/upload-digital-photo.html', seen: 'summary' },
  { id: 'us-visa', country: 'United States', label: 'Visa', way: 'make', head: { share: [0.5, 0.69] }, hair: true, px: { min: [600, 600], max: [1200, 1200] }, kb: [0, 240], back: 'Plain white or off-white', notes: [UNTOUCHED], url: 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/photos/digital-image-requirements.html', seen: 'summary' },
  { id: 'us-lottery', country: 'United States', label: 'Green card lottery', way: 'make', head: { share: [0.5, 0.69] }, hair: true, px: exactly(600, 600), kb: [0, 240], back: 'Plain white or off-white', notes: ['These are the numbers for 2026. Do not use the photo of an earlier year.'], url: 'https://travel.state.gov/content/travel/en/us-visas/immigrate/diversity-visa-program-entry.html', seen: 'summary' },
  { id: 'zm-passport', country: 'Zambia', label: 'Passport', way: 'make', mm: [45, 57], back: WHITE, notes: ['Any size from 38 × 51 to 51 × 64 mm is fine.', 'Both ears showing, no hat.'], url: 'https://www.mofaic.gov.zm/diasporaportal/wp-content/uploads/2025/09/PASSPORT-FORM-A-WITH-FORM-N.pdf', seen: 'summary' },
  { id: 'zw-passport', country: 'Zimbabwe', label: 'Passport', way: 'make', mm: [35, 45], back: WHITE, notes: ['No white or cream clothes.'], url: 'https://zimembassydc.org/passport-information/', seen: 'summary' },
];
export const CHECKED = '27 December 2026';
export const COUNTRIES = [...new Set(RULES.map((r) => r.country))].sort((a, b) => a.localeCompare(b));

/** Without a rule of their own, the share most countries use: a tall photo is filled more than a square one. */
export const headShare = (r: Rule): Pair => {
  if (r.head && 'share' in r.head) return r.head.share;
  if (r.head && r.mm) return [r.head.mm[0] / r.mm[1], r.head.mm[1] / r.mm[1]];
  return shapeOf(r) > 0.9 ? [0.5, 0.69] : [0.7, 0.8];
};
/** Width for each unit of height. Where there is no photo to make, that of most passport photos. */
export const shapeOf = (r: Rule) => { const [w, h] = r.shape ? [r.shape, 1] : r.mm ?? r.px?.min ?? [35, 45]; return w / h; };

const size = (kb: number) => (kb >= 1000 ? `${Number((kb / MB).toFixed(1))} MB` : `${kb} KB`);
const range = (low: number, high: number) => (low === high ? `${low}` : `${low}–${high}`);
export const inches = (mm: number) => Number((mm / 25.4).toFixed(1));
/** The rules in words, for the panel and for the sheet to take to a photographer. */
export function factsOf(r: Rule): Array<[string, string]> {
  const facts: Array<[string, string]> = [];
  if (r.mm) facts.push(['On paper', `${r.mm.join(' × ')} mm (${r.mm.map(inches).join(' × ')} in)`]);
  if (r.shape === 1) facts.push(['Shape', 'Square']);
  if (r.way !== 'office' && (r.head || r.way === 'make')) {
    const top = r.hair ? 'chin to the top of the hair' : 'chin to the top of the head';
    facts.push(['Head', r.head && 'mm' in r.head ? `${range(...r.head.mm)} mm, ${top}` : `${headShare(r).map((v) => Math.round(v * 100)).join('–')}% of the height, ${top}${r.head ? '' : '. They give no number, so this is what most countries ask'}`]);
  }
  if (r.px) {
    const { min, max } = r.px;
    facts.push(['Pixels', !max ? `At least ${min.join(' × ')}` : min[0] === max[0] ? `Exactly ${min.join(' × ')}` : `${range(min[0], max[0])} wide, ${range(min[1], max[1])} high`]);
  }
  if (r.kb) facts.push(['File', !r.kb[0] ? `Up to ${size(r.kb[1])}` : `${size(r.kb[0])} to ${size(r.kb[1])}`]);
  if (r.back) facts.push(['Background', r.back]);
  return facts;
}
/** The same in as few words as possible, for the screen. */
export function briefOf(r: Rule): Array<[string, string]> {
  const { px, kb, mm, head } = r;
  return [
    ...(mm ? [['Size', `${mm.join(' × ')} mm`] as [string, string]] : r.shape === 1 && !px ? [['Shape', 'Square'] as [string, string]] : []),
    ...(px ? [['Pixels', px.max && px.min[0] === px.max[0] ? px.min.join(' × ') : `${px.min.join(' × ')}${px.max ? '' : ' or more'}`] as [string, string]] : []),
    ...(r.way !== 'office' && (head || r.way === 'make') ? [['Head', head && 'mm' in head ? `${range(...head.mm)} mm` : `${headShare(r).map((v) => Math.round(v * 100)).join('–')}%`] as [string, string]] : []),
    ...(kb ? [['File', kb[0] ? `${size(kb[0])} to ${size(kb[1])}` : `Up to ${size(kb[1])}`] as [string, string]] : []),
    ...(r.back ? [['Background', r.back] as [string, string]] : []),
  ];
}
