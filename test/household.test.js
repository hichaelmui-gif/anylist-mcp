import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { foodsToAvoidIn, household, serverInstructions } from '../src/household.js';

describe('household rules', () => {
  afterEach(() => { delete process.env.HOUSEHOLD_FILE; delete process.env.ANYLIST_FOODS_TO_AVOID; });

  it('reads the file afresh each time, in place of the setting', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'household-'));
    const file = path.join(dir, 'household.txt');
    process.env.HOUSEHOLD_FILE = file;
    process.env.ANYLIST_FOODS_TO_AVOID = 'milk';
    writeFileSync(file, '# Rules\nFoods to avoid: peanuts, shellfish\n');
    assert.deepEqual(household().avoid, ['peanuts', 'shellfish']);
    writeFileSync(file, 'Foods to avoid:\n');
    assert.deepEqual(household().avoid, []);
    rmSync(dir, { recursive: true });
  });

  it('treats an unset extension field as empty', () => {
    process.env.ANYLIST_FOODS_TO_AVOID = '${user_config.foods_to_avoid}';
    assert.deepEqual(household().avoid, []);
    assert.doesNotMatch(serverInstructions(), /avoid/);
  });

  it('tells Claude what to avoid', () => {
    process.env.ANYLIST_FOODS_TO_AVOID = 'peanuts';
    assert.match(serverInstructions(), /must avoid: peanuts/);
  });

  it('finds a food under its other names, and nothing else', () => {
    for (const text of ['2 tbsp peanut butter', 'PEANUTS, crushed', 'groundnut oil', 'Satay sauce', '100 g mixed nuts', 'peanut-oil']) {
      assert.deepEqual(foodsToAvoidIn(text, ['peanuts']), ['peanuts'], text);
    }
    for (const text of ['pea shoots', '200 g pine nuts', 'coconut milk', '1/4 tsp ground nutmeg']) {
      assert.equal(foodsToAvoidIn(text, ['peanuts']), null, text);
    }
    assert.deepEqual(foodsToAvoidIn('1 egg', ['Eggs']), ['Eggs']);
    assert.equal(foodsToAvoidIn('1 eggplant', ['eggs']), null);
  });
});
