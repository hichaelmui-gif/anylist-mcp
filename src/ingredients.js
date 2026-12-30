// Reads recipe ingredient lines ("300 g / 10 oz mushrooms (, sliced)") into an
// amount and a shopping name, and adds amounts up. It aims to be right or to
// leave things apart: two lines the user can merge beat one that is wrong.

const FRACTIONS = {
  '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8', '⅕': '1/5', '⅙': '1/6',
};

// kind: weight in g, volume in ml, or a counted unit such as "bunch".
const UNITS = new Map();
const unit = (names, kind, size, extra = {}) => names.split(' ').forEach((n) => UNITS.set(n, { kind, size, ...extra }));
unit('g gram grams gm gms', 'weight', 1, { metric: true });
unit('kg kgs kilo kilos kilogram kilograms', 'weight', 1000, { metric: true });
unit('oz ounce ounces', 'weight', 28.35, { imperial: true });
unit('lb lbs pound pounds', 'weight', 453.6, { imperial: true });
unit('ml mls millilitre millilitres milliliter milliliters', 'volume', 1, { metric: true });
unit('l litre litres liter liters', 'volume', 1000, { metric: true });
unit('tsp tsps teaspoon teaspoons', 'volume', 5, { spoon: 'tsp' });
unit('tbsp tbsps tbs tb tablespoon tablespoons', 'volume', 20, { spoon: 'tbsp' });
unit('cup cups', 'volume', 250);
for (const [one, many] of [
  ['bunch', 'bunches'], ['clove', 'cloves'], ['can', 'cans'], ['tin', 'tins'], ['jar', 'jars'], ['packet', 'packets'], ['pack', 'packs'],
  ['bag', 'bags'], ['slice', 'slices'], ['stalk', 'stalks'], ['stick', 'sticks'], ['sprig', 'sprigs'], ['handful', 'handfuls'],
  ['pinch', 'pinches'], ['sheet', 'sheets'], ['head', 'heads'], ['cm piece', 'cm piece'],
]) {
  unit(one.replace(' ', '_'), one, 1, { plural: many });
  unit(many.replace(' ', '_'), one, 1, { plural: many });
}
const pluralOf = (kind) => UNITS.get(kind.replace(' ', '_'))?.plural ?? kind;

const NUMBER = String.raw`\d+(?:[.,]\d+)?(?:\s+\d+\/\d+|\/\d+)?`;
const AMOUNT = new RegExp(String.raw`^(?:about\s+|approx\.?\s+|~\s*)?(${NUMBER})(?:\s*(?:-|to)\s*(${NUMBER}))?\s*(cm\s+(?:piece|pieces|knob)\b|[a-z]+\b)?\.?`, 'i');

function toNumber(text) {
  return text.trim().split(/\s+/).reduce((sum, part) => {
    const [top, bottom] = part.split('/');
    return sum + Number(top.replace(',', '.')) / (bottom ? Number(bottom) : 1);
  }, 0);
}

/** An amount at the start of the text, or null. A range gives its upper end, so there is enough. */
function takeAmount(text) {
  const match = AMOUNT.exec(text);
  if (!match) return null;
  const [whole, low, high, word = ''] = match;
  const key = word.toLowerCase().replace(/^cm\s+\w+$/, 'cm_piece');
  // "L" is litres and "T" isn't anything we should guess at.
  const found = UNITS.get(key);
  const end = found ? whole.length : whole.length - (word ? whole.length - whole.lastIndexOf(word) : 0);
  const value = toNumber(high ?? low);
  if (!Number.isFinite(value)) return null;
  return {
    amount: { kind: found?.kind ?? 'count', value: value * (found?.size ?? 1), metric: found?.metric, imperial: found?.imperial, spoon: found?.spoon },
    rest: text.slice(end).trim(),
  };
}

/** Text with its (bracketed parts) removed, and those parts, nested ones included. */
function splitBrackets(text) {
  let depth = 0, outside = '', inside = '';
  const parts = [];
  for (const char of text) {
    if (char === '(') { if (depth++ > 0) inside += char; else outside += ' '; }
    else if (char === ')') {
      if (depth > 0 && --depth === 0) { parts.push(inside); inside = ''; } else if (depth > 0) inside += char;
    } else if (depth > 0) inside += char;
    else outside += char;
  }
  if (inside) parts.push(inside);
  return { outside, parts: parts.flatMap((p) => (p.includes('(') ? [p, ...splitBrackets(p).parts] : [p])) };
}

// Different names for one thing on a shopping list. Applied to whole names only.
const SAME = {
  'plain flour': 'flour', 'all-purpose flour': 'flour', 'all purpose flour': 'flour', 'extra virgin olive oil': 'olive oil',
  'extra-virgin olive oil': 'olive oil', 'parmesan cheese': 'parmesan', 'haloumi': 'halloumi', 'haloumi cheese': 'halloumi',
  'halloumi cheese': 'halloumi', 'black pepper': 'pepper', 'ground black pepper': 'pepper', 'cracked black pepper': 'pepper',
  'freshly ground black pepper': 'pepper', 'freshly cracked black pepper': 'pepper', 'kosher salt': 'salt',
  'heavy / thickened cream': 'thickened cream', 'heavy/thickened cream': 'thickened cream', 'heavy cream': 'thickened cream',
  'cilantro': 'coriander', 'scallion': 'spring onion', 'green onion': 'spring onion', 'ground beef': 'beef mince', 'ground pork': 'pork mince',
  'minced beef': 'beef mince', 'flat-leaf parsley': 'parsley', 'flat leaf parsley': 'parsley', 'continental parsley': 'parsley',
  'chick pea': 'chickpea', 'unsalted butter': 'butter', 'yogurt': 'yoghurt', 'greek yogurt': 'greek yoghurt',
};

function singular(word) {
  if (/(ss|us|is|as)$/.test(word) || word.length < 4) return word;
  if (/leaves$/.test(word)) return word.replace(/leaves$/, 'leaf');
  if (/ies$/.test(word)) return word.replace(/ies$/, 'y');
  if (/(oes|ches|shes|sses|xes)$/.test(word)) return word.slice(0, -2);
  return word.replace(/s$/, '');
}

/** What two names must share to be treated as the same thing. */
export function shoppingKey(name) {
  let key = name.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
  key = key.replace(/\b(broth\s*\/\s*stock|stock\s*\/\s*broth|broth)\b/, 'stock').replace(/^(?:(?:fresh|boneless|skinless)\s+)+/, '');
  const words = key.split(' ');
  words.push(singular(words.pop()));
  key = words.join(' ');
  return SAME[key] ?? key;
}

const SIZE = /^(?:extra[- ]large|large|small|medium|heaped|big|good[- ]quality)\s+/i;
const PREPARED = /^(?:(?:finely|coarsely|roughly|thinly|freshly)\s+)?(?:chopped|minced|sliced|diced|grated|crushed|shredded)\s+/i;
const TRAILING = /\s+(?:of choice|to taste|to serve|to garnish|for serving|for garnish|for frying|as needed|optional)$/i;

function cleanName(text) {
  let name = text.replace(/\s+/g, ' ').replace(/\b(boneless|skinless),\s*/gi, '$1 ').trim();
  name = name.split(/\s+or\s+(?=\d)/i)[0]; // "2 tbsp butter or 2 tbsp oil"
  name = name.split(/\s*,/)[0];
  for (let before; before !== name;) {
    before = name;
    name = name.replace(/^(?:of|each)\s+/i, '').replace(SIZE, '').replace(PREPARED, '').replace(TRAILING, '').trim();
  }
  return name.replace(/[\s.*]+$/, '');
}

/**
 * One recipe line as [{ name, key, amounts, raw }]. amounts holds the same
 * quantity in different kinds ("3 tbsp (40g)"), at most one of each, first one
 * first. "Salt and pepper" gives two ingredients; everything else gives one.
 */
export function parseIngredient(raw) {
  let text = raw.replace(/[¼½¾⅓⅔⅛⅜⅝⅞⅕⅙]/g, (c) => ` ${FRACTIONS[c]}`).replace(/[–—]/g, '-').replace(/\u00a0/g, ' ').trim();
  const { outside, parts } = splitBrackets(text);
  text = outside.replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();

  const amounts = [];
  const note = ({ kind, value, metric, imperial, spoon }) => {
    const known = amounts.find((a) => a.kind === kind);
    if (!known) amounts.push({ kind, value, metric, imperial, spoon });
    // "2.5 lb / 1.25 kg": trust the metric figure over our conversion.
    else if (metric && !known.metric) Object.assign(known, { value, metric, imperial: undefined, spoon: undefined });
  };

  const first = takeAmount(text);
  if (first) {
    note(first.amount);
    text = first.rest;
    for (let more; (more = /^\/\s*(?=\d)/.exec(text)) && (more = takeAmount(text.slice(more[0].length)));) {
      note(more.amount);
      text = more.rest;
    }
    const plus = /^(?:plus|\+|and)\s+(?=\d)/i.exec(text);
    const extra = plus && takeAmount(text.slice(plus[0].length));
    if (extra && extra.amount.kind === first.amount.kind) {
      amounts[0].value += extra.amount.value;
      text = extra.rest;
    }
  } else {
    const loose = /^(?:a\s+)?(pinch|handful|bunch)\s+of\s+/i.exec(text);
    if (loose) {
      note({ kind: loose[1].toLowerCase(), value: 1 });
      text = text.slice(loose[0].length);
    }
  }

  // "3 cups (750 ml)", "(2 large)" and ", about 170 g each".
  const afterName = text.split(',').slice(1).map((t) => t.trim());
  for (const part of [...parts, ...afterName]) {
    const found = first && takeAmount(part.trim());
    if (!found || found.amount.kind === 'count' || !/^(?:each\b.*|\/.*)?$/i.test(found.rest)) continue;
    const each = /^each\b/i.test(found.rest) && amounts[0].kind === 'count';
    note({ ...found.amount, value: found.amount.value * (each ? amounts[0].value : 1) });
  }
  // Ounces beside a metric amount repeat it, even when they mean fluid ounces ("440ml / 14.9 oz").
  const useful = amounts.some((a) => a.metric) ? amounts.filter((a) => !a.imperial) : amounts;

  let name = cleanName(text);
  // "3 garlic cloves", "2 celery stalks"
  const counted = /^(.+?)\s+(cloves?|stalks?|sprigs?|slices?)$/i.exec(name);
  if (counted && useful[0]?.kind === 'count') {
    useful[0].kind = UNITS.get(counted[2].toLowerCase()).kind;
    name = counted[1];
  }
  if (!name) name = raw.trim();

  const seasoning = /^(.*\bsalt) and ((?:\w+ )*pepper)$/i.exec(name);
  return (seasoning ? [seasoning[1], seasoning[2]] : [name])
    .map((n) => ({ name: n[0].toUpperCase() + n.slice(1), key: shoppingKey(n), amounts: useful.map((a) => ({ ...a })), raw: raw.trim() }));
}

/** How many a recipe serves, from text such as "4 - 5 people"; the middle of a range. Null if it doesn't say. */
export function parseServings(text) {
  const match = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?/i.exec(String(text ?? ''));
  if (!match) return null;
  const servings = match[2] ? (Number(match[1]) + Number(match[2])) / 2 : Number(match[1]);
  return servings > 0 ? servings : null;
}

const upTo = (value, step) => Math.ceil(value / step - 1e-6) * step;
const tidy = (value) => String(Math.round(value * 100) / 100);

function spoons(value, name) {
  const quarters = upTo(value, 0.25);
  const whole = Math.floor(quarters);
  const part = { 0.25: '1/4', 0.5: '1/2', 0.75: '3/4' }[quarters - whole];
  return `${[whole || null, part].filter(Boolean).join(' ')} ${name}`;
}

function formatAmount(kind, value, spoonsOnly) {
  if (kind === 'weight') return value >= 1000 ? `${tidy(upTo(value, 100) / 1000)} kg` : `${upTo(value, value <= 100 ? 5 : 10)} g`;
  if (kind === 'volume') {
    if (spoonsOnly === 'tsp' && value < 20) return spoons(value / 5, 'tsp');
    if (spoonsOnly && value <= 200) return spoons(value / 20, 'tbsp');
    return value >= 1000 ? `${tidy(upTo(value, 100) / 1000)} L` : `${upTo(value, value <= 100 ? 5 : 10)} ml`;
  }
  // Whole things: 1.1 onions is one onion, 1.3 is two.
  const whole = Math.max(1, Math.ceil(value - 0.25 - 1e-6));
  if (kind === 'count') return String(whole);
  return `${whole} ${whole === 1 ? kind : pluralOf(kind)}`;
}

/**
 * Add up amounts of one ingredient. Each entry is { amounts, factor }. Uses a
 * kind that every entry has where there is one; otherwise lists each kind:
 * "1 bunch + 20 g". Entries with no amount ("salt, to taste") add nothing.
 */
export function totalQuantity(entries, key) {
  if (key === 'salt' || key === 'pepper') return ''; // nobody shops for 3/4 tsp of salt
  const left = entries.filter((e) => e.amounts.length);
  if (!left.length) return '';
  const kinds = [...new Set(left.flatMap((e) => e.amounts.map((a) => a.kind)))];
  // Weight is the most useful to a shopper, then volume; but "1 can (480 g)" is a can.
  const rank = (kind) => (kind === 'weight' ? 1 : kind === 'volume' ? 2 : kind === 'count' ? 3 : 0);
  kinds.sort((a, b) => rank(a) - rank(b));
  const sums = [];
  for (const kind of [...kinds.filter((k) => left.every((e) => e.amounts.some((a) => a.kind === k))), ...kinds]) {
    const using = left.filter((e) => e.amounts.some((a) => a.kind === kind));
    if (!using.length) continue;
    const amounts = using.map((e) => ({ ...e.amounts.find((a) => a.kind === kind), factor: e.factor }));
    const spoonsOnly = amounts.every((a) => a.spoon) && (amounts.every((a) => a.spoon === 'tsp') ? 'tsp' : 'tbsp');
    let text = formatAmount(kind, amounts.reduce((sum, a) => sum + a.value * a.factor, 0), spoonsOnly);
    // "5 chops (about 850 g)": the count is what you ask for, the weight what you check.
    if (kind === 'weight' && using.every((e) => e.amounts[0].kind === 'count')) {
      text = `${formatAmount('count', using.reduce((sum, e) => sum + e.amounts[0].value * e.factor, 0))} (about ${text})`;
    }
    sums.push(text);
    for (const e of using) left.splice(left.indexOf(e), 1);
  }
  return sums.join(' + ');
}
