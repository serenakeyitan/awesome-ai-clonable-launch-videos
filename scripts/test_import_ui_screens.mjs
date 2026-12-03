import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSafeRecipe, isNsfwText, parseArgs, upsertCatalog, validateRecipes } from './import-ui-screens.mjs';
import { recipes } from './ui-import-recipes.mjs';

test('argument parsing supports list, dry run, app selection and overrides', () => {
  assert.equal(parseArgs(['--list']).list, true);
  assert.equal(parseArgs(['--apps', 'notes']).port, 8797);
  const result = parseArgs(['--apps', 'notes, settings', '--anyoneos', '/fixture', '--port', '8802', '--dry-run']);
  assert.deepEqual(result, {
    apps: ['notes', 'settings'], anyoneos: '/fixture', port: 8802, dryRun: true, list: false,
  });
});

test('argument parsing rejects missing, malformed or duplicate options', () => {
  assert.throws(() => parseArgs([]), /--apps is required/);
  assert.throws(() => parseArgs(['--dry-run', '--apps', '--port']), /--apps requires a value/);
  assert.throws(() => parseArgs(['--apps', 'notes,']), /comma-separated/);
  assert.throws(() => parseArgs(['--apps', 'notes,notes']), /duplicate IDs/);
  assert.throws(() => parseArgs(['--apps', '../notes']), /comma-separated/);
  assert.throws(() => parseArgs(['--list', '--port', '65536']), /from 1 to 65535/);
  assert.throws(() => parseArgs(['--list', '--port', '80.5']), /integer/);
  assert.throws(() => parseArgs(['--list', '--list']), /Duplicate option/);
  assert.throws(() => parseArgs(['--list', '--unknown']), /Unknown option/);
});

test('the deny-list applies to app IDs, home targets, screen IDs and titles', () => {
  for (const id of ['messages', 'instagram-dm', 'story', 'characters', 'lives', 'narration', 'npc',
    'scratch-cards', 'gambling', 'sports-betting', 'roulette']) {
    assert.throws(() => assertSafeRecipe({ ...recipes[0], id }), /Disallowed/);
    assert.throws(() => assertSafeRecipe({ ...recipes[0], open: id }), /Disallowed/);
    const recipe = structuredClone(recipes[0]);
    recipe.screens[0].id = id;
    assert.throws(() => assertSafeRecipe(recipe), /Disallowed/);
  }
  const recipe = structuredClone(recipes[0]);
  recipe.screens[0].title = 'Instagram comments';
  assert.throws(() => assertSafeRecipe(recipe), /Disallowed/);
});

test('the NSFW guard checks screen copy and recipe metadata case-insensitively', () => {
  for (const word of ['NSFW', 'adult', 'explicit', 'Nude', 'sex', '18+', 'OnlyFans', 'Dating']) {
    assert.equal(isNsfwText(`Example (${word})`), true);
  }
  assert.equal(isNsfwText('Market buy order review'), false);
  assert.throws(() => assertSafeRecipe({ ...recipes[0], title: 'Dating' }), /Disallowed/);
  assert.throws(() => assertSafeRecipe({ ...recipes[0], tags: ['adult'] }), /Disallowed/);
  const recipe = structuredClone(recipes[0]);
  recipe.screens[0].tags.push('18+');
  assert.throws(() => assertSafeRecipe(recipe), /Disallowed/);
});

test('recipe schema validates stock recipes, controlled patterns, step shapes and flow references', () => {
  assert.equal(validateRecipes(recipes), recipes);
  assert.throws(() => validateRecipes([recipes[0], recipes[0]]), /Duplicate recipe ID/);
  const invalid = edit => {
    const recipe = structuredClone(recipes[0]);
    edit(recipe);
    return () => validateRecipes([recipe]);
  };
  assert.throws(invalid(recipe => { recipe.platform = 'web'; }), /Invalid app fields/);
  assert.throws(invalid(recipe => { recipe.screens[0].pattern = 'other'; }), /Invalid title or pattern/);
  assert.throws(invalid(recipe => { recipe.screens[0].mask = '#account'; }), /Invalid mask/);
  assert.throws(invalid(recipe => { recipe.screens[0].id = 'editor'; }), /Duplicate screen/);
  assert.throws(invalid(recipe => { recipe.screens[0].steps = [{ tap: '#app button', back: true }]; }), /must have these fields/);
  assert.throws(invalid(recipe => { recipe.screens[0].steps = [{ tap: '#home button' }]; }), /scoped to #app/);
  assert.throws(invalid(recipe => { recipe.screens[0].steps = [{ scroll: { y: Infinity } }]; }), /finite/);
  assert.throws(invalid(recipe => { recipe.screens[0].steps = [{ back: false }]; }), /must be true/);
  assert.throws(invalid(recipe => { recipe.flows[0].screenIds = ['missing']; }), /unknown screen/);
  assert.throws(invalid(recipe => { recipe.id = recipe.open = 'unreviewed'; }), /No reviewed app surface/);
});

test('upsert forces a published app to draft and replaces stale screens while preserving other apps', () => {
  const previous = {
    id: 'anyoneos-notes', name: 'Notes', platform: 'ios', category: 'Productivity', stage: 'build',
    status: 'published', screens: [{ id: 'stale', image: 'assets/ui/anyoneos-notes/stale.png' }],
    flows: [], description: 'Editorial copy.',
  };
  const other = { id: 'another-app', status: 'published' };
  const catalog = { version: 1, apps: [other, previous] };
  const screens = [{ id: 'editor', image: 'assets/ui/anyoneos-notes/editor.png', tags: ['recreation'] }];
  const provenance = { commit: 'a'.repeat(40), capturedAt: '2026-12-03T00:00:00.000Z' };
  const result = upsertCatalog(catalog, recipes[0], screens, provenance);
  const app = result.apps[1];
  assert.equal(result.version, 1);
  assert.equal(result.apps[0], other);
  assert.equal(previous.status, 'published');
  assert.deepEqual(previous.screens.map(screen => screen.id), ['stale']);
  assert.equal(app.status, 'draft');
  assert.equal(app.description, previous.description);
  assert.deepEqual(Object.keys(app).slice(0, Object.keys(previous).length), Object.keys(previous));
  assert.deepEqual(app.screens, screens);
  assert.deepEqual(app.flows[0].screenIds, ['editor']);
  assert.equal(app.disclaimer, "Recreation of Apple's UI made in AnyoneOS for design reference. Not affiliated with, endorsed by or sponsored by Apple.");
  assert.deepEqual(app.source, { type: 'recreation', repo: 'anyoneos', branch: 'cloudflare', ...provenance });

  const inserted = upsertCatalog({ version: 1, apps: [other] }, recipes[0], [], provenance);
  assert.deepEqual(inserted.apps.map(app => app.id), ['another-app', 'anyoneos-notes']);
  assert.deepEqual(inserted.apps[1].flows, []);
});
