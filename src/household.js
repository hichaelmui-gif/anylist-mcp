import { existsSync, readFileSync } from 'node:fs';

// The household's rules, the same for everyone who uses this server. On the
// Mac mini they are lines such as "Foods to avoid: peanuts" in the file named by
// HOUSEHOLD_FILE. The desktop extension sets ANYLIST_FOODS_TO_AVOID instead.

// Names that mean, or often contain, a food without saying so.
const ALSO = {
  peanut: ['groundnut', 'ground nut', 'arachis', 'satay', 'mixed nuts', 'beer nuts', 'monkey nuts'],
};

const stem = (food) => food.toLowerCase().trim().replace(/(?<=\w{3})s$/, '');

/** Read afresh each time, so an edit to the file needs no restart. */
export function household() {
  let text = '';
  const file = process.env.HOUSEHOLD_FILE;
  if (file && existsSync(file)) {
    text = /^\s*foods to avoid\s*:(.*)$/im.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
  } else {
    text = process.env.ANYLIST_FOODS_TO_AVOID ?? '';
    if (text.startsWith('${')) text = ''; // Claude Desktop leaves an unset field like this
  }
  return { avoid: text.split(',').map((f) => f.trim()).filter(Boolean) };
}

/** The foods to avoid that this text names, or null if none. */
export function foodsToAvoidIn(text, avoid) {
  const words = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const found = avoid.filter((food) => [stem(food), ...(ALSO[stem(food)] ?? [])]
    .some((name) => new RegExp(` ${name.replace(/[^\p{L}\p{N}]+/gu, ' ')}(?:s|es)? `, 'u').test(words)));
  return found.length ? found : null;
}

/** What Claude is told when it connects. */
export function serverInstructions() {
  const { avoid } = household();
  return [
    'Household rules for AnyList:',
    '- Use metric units. When saving a recipe, convert cups, ounces, pounds and Fahrenheit, keeping the original in brackets. An Australian tablespoon is 20 ml: write a US tablespoon as 15 ml.',
    avoid.length
      ? `- Someone here must avoid: ${avoid.join(', ')}. Warn the user before adding, saving or suggesting anything that contains it or may contain it. Remind them to check labels.`
      : null,
    '- To shop for one or more recipes, use plan_to_shop instead of adding ingredients one by one. Ask how many people each meal is for: never assume.',
  ].filter(Boolean).join('\n');
}
