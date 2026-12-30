import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAllTools } from '../../src/tools/index.js';
import { MockAnyListClient } from './helpers.js';

// Through a real MCP client and server, since this is about what a client sees.
describe('tools as a client sees them', () => {
  const anyList = new MockAnyListClient();
  let client, tools;
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { text: result.content.map((c) => c.text).join('\n'), isError: Boolean(result.isError) };
  };

  before(async () => {
    const server = new McpServer({ name: 'test', version: '1' });
    registerAllTools(server, async () => anyList);
    client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    tools = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t]));
  });
  after(async () => {
    delete process.env.ANYLIST_FOODS_TO_AVOID;
    await client.close();
  });

  it('marks what each tool does', () => {
    const readOnly = Object.values(tools).filter((t) => t.annotations.readOnlyHint).map((t) => t.name).sort();
    assert.deepEqual(readOnly, ['health_check', 'meal_plan_view', 'plan_to_shop', 'recipe_collections_view', 'recipes_view', 'shopping_view']);
    assert.deepEqual(Object.keys(tools).filter((n) => !readOnly.includes(n)).sort(),
      ['meal_plan', 'plan_to_shop_confirm', 'recipe_collections', 'recipes', 'shopping', 'undo_last_change']);
    for (const tool of Object.values(tools)) {
      for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof tool.annotations[hint], 'boolean', `${tool.name} ${hint}`);
    }
  });

  it('gives every action to exactly one tool, and describes only its own', () => {
    const actions = (name) => tools[name].inputSchema.properties.action.enum;
    assert.deepEqual(actions('shopping_view'), ['list_lists', 'list_items', 'get_favorites', 'get_recents', 'list_stores']);
    assert.ok(actions('shopping').includes('delete_item') && !actions('shopping').includes('list_items'));
    assert.deepEqual(actions('plan_to_shop'), ['preview', 'revise']);
    assert.deepEqual(actions('recipes'), ['create', 'update', 'delete', 'import_url', 'normalize']);
    assert.doesNotMatch(tools.shopping_view.description, /delete_item/);
    assert.doesNotMatch(tools.shopping.description, /- list_items/);
    assert.doesNotMatch(tools.plan_to_shop.description, /- confirm:/);
    assert.deepEqual(tools.plan_to_shop_confirm.inputSchema.required, ['plan_id']);
    assert.ok(!tools.recipe_collections_view.inputSchema.properties?.action);
  });

  it('refuses a change through a view tool', async () => {
    anyList._items.push({ name: 'Milk' });
    const result = await call('shopping_view', { action: 'delete_item', name: 'Milk' }).catch((e) => ({ isError: true, text: e.message }));
    assert.equal(result.isError, true);
    assert.equal(anyList._items.length, 1);
  });

  it('still does the work', async () => {
    await call('shopping', { action: 'add_item', name: 'Eggs' });
    assert.match((await call('shopping_view', { action: 'list_items' })).text, /Eggs/);
    assert.match((await call('recipe_collections_view')).text, /No recipe collections/);
  });

  it('warns about foods to avoid in recipes and additions, whichever client asks', async () => {
    process.env.ANYLIST_FOODS_TO_AVOID = 'peanuts';
    const satay = { action: 'create', name: 'Noodles', ingredients: [{ name: 'satay sauce', quantity: '100 g' }] };
    assert.match((await call('recipes', satay)).text, /^⚠️ FOODS TO AVOID.*peanuts/);
    assert.match((await call('recipes_view', { action: 'get', name: 'Noodles' })).text, /^⚠️/);
    assert.match((await call('shopping', { action: 'add_items', items: ['Bread', 'Peanut butter'] })).text, /^⚠️/);
    assert.doesNotMatch((await call('shopping', { action: 'add_item', name: 'Pears' })).text, /⚠️/);
  });
});
