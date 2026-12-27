/**
 * Receipt header logo (rose x 37-91, text x 104-404: centered on 220 of 440): a rose next to "FLOWERMAN", in pure black and white
 * so the thermal printer can print it as a picture.
 */
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="96" viewBox="0 0 440 96">
<rect width="440" height="96" fill="#fff"/>
<g transform="translate(64 10)">
  <path d="M0 84 C -2 68, 2 54, 0 40" stroke="#000" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M-1 68 C -14 66, -24 58, -27 46 C -13 46, -3 55, -1 68 Z" fill="#000"/>
  <path d="M1 58 C 13 55, 22 47, 25 36 C 12 37, 3 46, 1 58 Z" fill="#000"/>
  <path d="M-25 8 C -27 30, -15 42, 0 42 C 15 42, 27 30, 25 8 C 19 18, 10 23, 0 23 C -10 23, -19 18, -25 8 Z" fill="#000"/>
  <path d="M-17 13 C -18 -2, -8 -8, 0 -8 C 8 -8, 18 -2, 17 13 C 12 6, 6 5, 0 9 C -6 5, -12 6, -17 13 Z" fill="#000"/>
  <path d="M-9 17 C -9 9, 9 9, 9 17 C 5 21, -5 21, -9 17 Z" fill="#000"/>
</g>
<text x="104" y="64" textLength="300" lengthAdjust="spacingAndGlyphs" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="46" fill="#000">FLOWERMAN</text>
</svg>`;

export const LOGO = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

/**
 * Compact header (Woojin asked for a shorter receipt): rose + FLOWERMAN on the left,
 * address and phone on the right, all on one band instead of four lines.
 * Drawn at 4 inch resolution (788 dots) and shrunk for narrower paper.
 */
const header = `<svg xmlns="http://www.w3.org/2000/svg" width="788" height="88" viewBox="0 0 576 64">
<rect width="576" height="64" fill="#fff"/>
<g transform="translate(30 6) scale(0.62)">
  <path d="M0 84 C -2 68, 2 54, 0 40" stroke="#000" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M-1 68 C -14 66, -24 58, -27 46 C -13 46, -3 55, -1 68 Z" fill="#000"/>
  <path d="M1 58 C 13 55, 22 47, 25 36 C 12 37, 3 46, 1 58 Z" fill="#000"/>
  <path d="M-25 8 C -27 30, -15 42, 0 42 C 15 42, 27 30, 25 8 C 19 18, 10 23, 0 23 C -10 23, -19 18, -25 8 Z" fill="#000"/>
  <path d="M-17 13 C -18 -2, -8 -8, 0 -8 C 8 -8, 18 -2, 17 13 C 12 6, 6 5, 0 9 C -6 5, -12 6, -17 13 Z" fill="#000"/>
  <path d="M-9 17 C -9 9, 9 9, 9 17 C 5 21, -5 21, -9 17 Z" fill="#000"/>
</g>
<text x="60" y="44" textLength="214" lengthAdjust="spacingAndGlyphs" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="34" fill="#000">FLOWERMAN</text>
<g font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="#000" text-anchor="end">
  <text x="574" y="18">1915 Peters Rd #304</text>
  <text x="574" y="38">Irving, TX 75061</text>
  <text x="574" y="58">(972) 922-2344</text>
</g>
</svg>`;

export const HEADER = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(header);
