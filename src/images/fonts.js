// Every .ttf/.otf in assets/fonts is registered on first use, so dropping your
// own font in that folder is all it takes to use it with /generate.

const fs = require('fs');
const path = require('path');
const { GlobalFonts } = require('@napi-rs/canvas');

const DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');

// The clean sans used for the vanity line under the name.
const UI_FONT = 'Anton';

let loaded = null;

/** Pretty name from a file name: "RubikWetPaint-Regular.ttf" → "Rubik Wet Paint". */
function label(file) {
  return path
    .basename(file)
    .replace(/\.(ttf|otf|ttc)$/i, '')
    .replace(/[-_](Regular|Bold|Italic|Medium|Black|Light)$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
}

/** Registers every font file once. Returns [{ family, file }]. */
function all() {
  if (loaded) return loaded;
  loaded = [];
  let files = [];
  try {
    files = fs.readdirSync(DIR).filter((f) => /\.(ttf|otf|ttc)$/i.test(f));
  } catch {
    console.warn('[images] assets/fonts is missing — /generate will fall back to the system font.');
    return loaded;
  }
  for (const file of files.sort()) {
    const family = label(file);
    try {
      GlobalFonts.registerFromPath(path.join(DIR, file), family);
      loaded.push({ family, file });
    } catch (err) {
      console.warn(`[images] could not load font ${file}: ${err.message}`);
    }
  }
  return loaded;
}

/** Display fonts offered for the name — everything except the UI font. */
function display() {
  return all().filter((f) => f.family !== UI_FONT);
}

/** Case-insensitive lookup; falls back to the first display font. */
function resolve(name) {
  const fonts = display();
  if (!fonts.length) return 'sans-serif';
  const hit = fonts.find((f) => f.family.toLowerCase() === String(name || '').toLowerCase());
  return (hit || fonts.find((f) => /drip|wet|nosifer/i.test(f.family)) || fonts[0]).family;
}

function uiFont() {
  return all().some((f) => f.family === UI_FONT) ? UI_FONT : 'sans-serif';
}

module.exports = { all, display, resolve, uiFont, label };
