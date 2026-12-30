import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseIngredient, parseServings, shoppingKey, totalQuantity } from '../src/ingredients.js';

const read = (raw) => parseIngredient(raw).map((p) => [p.key, totalQuantity([{ amounts: p.amounts, factor: 1 }], p.key)]);
const total = (...lines) => totalQuantity(lines.map(([raw, factor]) => ({ amounts: parseIngredient(raw)[0].amounts, factor })), 'x');

describe('parseIngredient', () => {
  // As real recipe sites and importers write them.
  for (const [raw, key, quantity] of [
    ['300 g / 10 oz mushrooms (, sliced (not too thin))', 'mushroom', '300 g'],
    ['150 ml / 2/3 cup sour cream', 'sour cream', '150 ml'],
    ['2.5 lb / 1.25 kg beef chuck (, boneless short rib or any other slow cooking beef (no bone))', 'beef chuck', '1.3 kg'],
    ['440ml / 14.9 oz Guinness Beer ((Note 1))', 'guinness beer', '440 ml'],
    ['250 - 300 g / 8 - 10 oz pasta', 'pasta', '300 g'],
    ['3 cups (750 ml) chicken stock/broth ((or beef broth - Note 4))', 'chicken stock', '750 ml'],
    ['3 tbsp (40g) butter (, unsalted)', 'butter', '40 g'],
    ['1/2 cup parmesan (,finely grated (30g / 1 oz) (Note 4))', 'parmesan', '30 g'],
    ['¼ cup plain flour', 'flour', '65 ml'],
    ['1 large onion ((or 2 small onions), sliced)', 'onion', '1'],
    ['1 - 2 garlic clove, minced', 'garlic', '2 cloves'],
    ['2 large celery stalks (, cut into 2cm / 1" pieces)', 'celery', '2 stalks'],
    ['2cm piece turmeric, peeled, finely grated', 'turmeric', '2 cm piece'],
    ['1 bunch of flat-leaf parsley, leaves and stems chopped separately', 'parsley', '1 bunch'],
    ['2 pounds Yukon gold potatoes, scrubbed and cut into 1-inch chunks', 'yukon gold potato', '910 g'],
    ['2 boneless pork loin chops, 2 cm (3/4 inch) thick, about 170 g (6 oz) each', 'pork loin chop', '2 (about 340 g)'],
    ['1 large boneless, skinless chicken breast, about 310 g (11 oz)', 'chicken breast', '1 (about 310 g)'],
    ['1 can (2 cups) pureed pumpkin (480g)', 'pureed pumpkin', '1 can'],
    ['1/4 tsp garlic powder, or 2 tsp minced', 'garlic powder', '1/4 tsp'],
    ['4 spring onions, thinly sliced', 'spring onion', '4'],
    ['2 bay leaves', 'bay leaf', '2'],
    ['Minced fresh chives, for serving', 'chive', ''],
    ['Sour cream, whipped to loosen', 'sour cream', ''],
  ]) it(`reads "${raw.slice(0, 50)}"`, () => assert.deepEqual(read(raw), [[key, quantity]]));

  it('splits salt and pepper, without amounts', () => {
    assert.deepEqual(read('3/4 tsp each salt and black pepper'), [['salt', ''], ['pepper', '']]);
  });

  it('keeps a line it can\'t read as it is', () => {
    assert.deepEqual(read('Whatever you like'), [['whatever you like', '']]);
    assert.equal(parseIngredient('(optional)')[0].name, '(optional)');
  });
});

describe('totalQuantity', () => {
  it('adds different units of one kind', () => assert.equal(total(['300 g mince', 1], ['0.5 kg mince', 1]), '800 g'));
  it('scales before adding, and rounds things up', () => assert.equal(total(['1 onion', 5 / 4.5], ['8 onions', 5 / 7]), '7'));
  it('ignores a sliver over a whole one', () => assert.equal(total(['1 onion', 1.2]), '1'));
  it('finds a kind that all lines share', () => {
    // "40 g / 3 tbsp" and "3 tbsp (40g)" share both; "2 tbsp" only the spoons.
    assert.equal(total(['40 g / 3 tbsp butter', 1], ['2 tbsp butter', 1]), '5 tbsp');
  });
  it('never adds unlike amounts', () => assert.equal(total(['1 bunch basil', 1], ['20 g basil', 1]), '1 bunch + 20 g'));
  it('lets a line without an amount add nothing', () => assert.equal(total(['Parsley', 1], ['1 bunch parsley', 2]), '2 bunches'));
});

describe('shoppingKey', () => {
  it('matches names for the same thing, and only those', () => {
    assert.equal(shoppingKey('Onions'), shoppingKey('onion'));
    assert.equal(shoppingKey('Haloumi cheese'), shoppingKey('Halloumi'));
    assert.equal(shoppingKey('Tomatoes'), shoppingKey('tomato'));
    for (const [a, b] of [['Spring onions', 'Onions'], ['Coconut milk', 'Milk'], ['Beef stock', 'Chicken stock'], ['Dried mint', 'Mint']]) {
      assert.notEqual(shoppingKey(a), shoppingKey(b));
    }
    for (const word of ['asparagus', 'couscous', 'swiss']) assert.equal(shoppingKey(word), word);
  });
});

describe('parseServings', () => {
  it('reads numbers and ranges', () => {
    assert.deepEqual(['4 - 5 people', '4 to 6 servings', '1-2', '7', 'Makes a lot', '', null].map(parseServings), [4.5, 5, 1.5, 7, null, null, null]);
  });
});
