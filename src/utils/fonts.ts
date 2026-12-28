/**
 * Fonts shipped inside the app, so watermarks look the same offline, on the page
 * and inside render workers.
 */
import jakartaLatin from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url';
import jakartaLatinExt from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-ext-wght-normal.woff2?url';
import jakartaViet from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-vietnamese-wght-normal.woff2?url';
import jakartaLatinItalic from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-italic.woff2?url';
import jakartaLatinExtItalic from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-ext-wght-italic.woff2?url';
import jakartaVietItalic from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-vietnamese-wght-italic.woff2?url';
import monoLatin from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';
import monoViet from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-vietnamese-wght-normal.woff2?url';

const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const VIET = 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB';

const FACES: Array<[string, string, 'normal' | 'italic', string]> = [
  ['Plus Jakarta Sans', jakartaLatin, 'normal', LATIN],
  ['Plus Jakarta Sans', jakartaLatinExt, 'normal', LATIN_EXT],
  ['Plus Jakarta Sans', jakartaViet, 'normal', VIET],
  ['Plus Jakarta Sans', jakartaLatinItalic, 'italic', LATIN],
  ['Plus Jakarta Sans', jakartaLatinExtItalic, 'italic', LATIN_EXT],
  ['Plus Jakarta Sans', jakartaVietItalic, 'italic', VIET],
  ['JetBrains Mono', monoLatin, 'normal', LATIN],
  ['JetBrains Mono', monoViet, 'normal', VIET],
];

let loading: Promise<void> | null = null;

export function loadAppFonts(): Promise<void> {
  if (loading) return loading;
  const set =
    typeof document !== 'undefined'
      ? document.fonts
      : (self as unknown as { fonts?: FontFaceSet }).fonts;
  if (!set || typeof FontFace === 'undefined') return Promise.resolve();
  loading = Promise.all(
    FACES.map(async ([family, url, style, unicodeRange]) => {
      try {
        const face = new FontFace(family, `url(${url})`, { style, weight: '200 800', unicodeRange });
        set.add(face);
        await face.load();
      } catch {
        // the system font is used instead
      }
    })
  ).then(() => undefined);
  return loading;
}
