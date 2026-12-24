const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assets = require('../src/project-assets');
const { readPreviewFiles, textureUrls } = require('../src/preview-files');
const { createPreviewCache } = require('../src/preview-cache');
const { fileURLToPath } = require('node:url');
const {groupAssets}=require('../src/asset-groups');
const categories=require('../src/category-store');
test('categories support hundreds of distinct RGB colors and validate names',()=>{
  const list=[];
  assert.throws(()=>categories.create(list,'','empty'),/name/);
  assert.throws(()=>categories.create(list,'Append list','reserved'),/unique/);
  categories.create(list,'Fire','0');assert.throws(()=>categories.create(list,' fire ','duplicate'),/unique/);
  for(let i=1;i<8;i++)categories.create(list,'Category '+i,String(i));
  assert.equal(new Set(list.map(c=>c.color)).size,8);
  for(let i=8;i<500;i++)categories.create(list,'Category '+i,String(i));
  assert.equal(list.length,500);assert.equal(new Set(list.map(c=>c.color)).size,500);
  assert.ok(list.every(c=>/^#[0-9a-f]{6}$/.test(c.color)));
  const remaining=categories.remove(list,'0');const added=categories.create(remaining,'Replacement','new');assert.equal(added.color,categories.COLORS[0]);
});
test('category membership is independent and rename preserves tags',()=>{
  const list=[];categories.create(list,'Fire','fire');categories.create(list,'Explosion','explosion');
  const project={id:'D:/effects/a.spine',fullPath:'D:/effects/a.spine'};
  categories.assign(list,'fire',project,true);categories.assign(list,'explosion',project,true);
  categories.rename(list,'fire','Flames');assert.ok(list[0].assets[project.id]);
  categories.assign(list,'fire',project,false);assert.ok(list[1].assets[project.id]);assert.equal(list[0].assets[project.id],undefined);
  assert.equal(categories.remove(list,'fire')[0].assets[project.id].fullPath,project.fullPath);
});

test('grouping merges alternate formats and numbered projects without merging ambiguous siblings',()=>{
  const file=(name,dir='root')=>({fullPath:`C:/${dir}/${name}`,id:`C:/${dir}/${name}`,fileName:name,name:name.replace(/\.[^.]+$/,''),folder:dir,isDirectSpineFile:name.endsWith('.spine'),size:1});
  let groups=groupAssets([file('001.spine'),file('effect.skel'),file('effect.json')]);
  assert.equal(groups.length,1);assert.equal(groups[0].fileName,'001.spine');assert.equal(groups[0].files.length,3);
  groups=groupAssets([file('001.spine'),file('effect.skel'),file('other.json')]);assert.equal(groups.length,3);
  groups=groupAssets([file('effect.skel'),file('effect.json'),file('effect.json','different')]);assert.equal(groups.length,2);
});

const json = (version = '4.3.13') => JSON.stringify({ skeleton: { spine: version }, bones: [{ name: 'root' }], animations: { Idle: {} } });
async function fixture(t, files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spine-browser-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const [name, data] of Object.entries(files)) await fs.writeFile(path.join(dir, name), data);
  return dir;
}

test('routes the real 3.6 binary to its own runtime without an editor subprocess', async () => {
  const result = await assets.detectSpineFileCompatibility(path.join(__dirname, 'fixtures/3.6/spineboy-pro.skel'));
  assert.equal(result.fileVersion, '3.6.32');
  assert.equal(result.runtime, 'legacy36');
  assert.equal(result.mismatch, false);
});

test('routes every supported series to a matching runtime and rejects unknown versions', async t => {
  const dir = await fixture(t, { 'modern.json': json(), 'other.json': json('4.4.1'), 'old.json': json('3.9.99'), 'bad.skel': 'not an export' });
  assert.equal((await assets.detectSpineFileCompatibility(path.join(dir, 'modern.json'))).runtime, 'modern');
  for (const file of ['other.json', 'old.json', 'bad.skel']) assert.equal((await assets.detectSpineFileCompatibility(path.join(dir, file))).mismatch, true);
  for (const series of ['2.0','2.1','3.0','3.1','3.2','3.3','3.4','3.5','3.6','3.7','3.8','4.0','4.1','4.2','4.3']) {
    const file = path.join(dir, `${series}.json`);
    await fs.writeFile(file, json(`${series}.99`));
    const result = await assets.detectSpineFileCompatibility(file);
    assert.equal(result.series, series);
    assert.equal(result.mismatch, false);
    assert.ok(result.runtimeVersion.startsWith(series));
  }
});

test('detects the version from binary fixtures for every supported series', async () => {
  for (const series of ['2.0','2.1','3.0','3.1','3.2','3.3','3.4','3.5','3.6','3.7','3.8','4.0','4.1','4.2']) {
    const result = await assets.detectSpineFileCompatibility(path.join(__dirname, 'fixtures', series, 'spineboy-pro.skel'));
    assert.equal(result.series, series);
    assert.equal(result.mismatch, false);
  }
});

test('converted JSON routes by its target series and preserves its conversion history', async t => {
  const version = '3.8-from-4.0-from-4.1.24';
  const dir = await fixture(t, { 'effect.json': json(version), 'effect.atlas': '', 'effect.spine': '' });
  const file = path.join(dir, 'effect.json');
  const original = await fs.readFile(file, 'utf8');
  const result = await assets.detectSpineFileCompatibility(file);
  assert.equal(result.fileVersion, version);
  assert.equal(result.series, '3.8');
  assert.equal(result.runtime, 'legacy38');
  assert.equal(result.mismatch, false);
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'effect.spine'))).skeletonPath, file);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  for (const label of ['4.2-from-4.3.13', '3.8.99-from-4.0.64']) {
    assert.equal(assets.versionSeries(label), label.slice(0, 3));
  }
  for (const label of ['3.8-from-unknown', 'Dev-from-3.8.99']) assert.equal(assets.versionSeries(label), null);
  await fs.writeFile(file, json('4.4-from-3.8.99'));
  assert.equal((await assets.detectSpineFileCompatibility(file)).mismatch, true);
});

test('automatically detects release, beta and converted JSON labels across the runtime catalog', async t => {
  const dir = await fixture(t, {});
  const file = path.join(dir, 'animation.JSON');
  for (const series of Object.keys(require('../src/runtime-catalog'))) {
    for (const version of [series, `${series}.99`, `${series}-beta`, `${series}.99-beta`, `${series}-from-4.3.13`, ` ${series}-from-4.0-from-4.1.24 `]) {
      await fs.writeFile(file, '\uFEFF' + json(version));
      const result = await assets.detectSpineFileCompatibility(file);
      assert.equal(result.series, series, version);
      assert.equal(result.mismatch, false, version);
      assert.equal(result.fileVersion, version);
    }
  }
  for (const version of [null, {}, '', 'Dev', '3.8garbage', '3.8.bad', '3.8.99-from-unknown', '3.8-from-4.0junk']) {
    assert.equal(assets.versionSeries(version), null, String(version));
  }
});

test('detects binary headers without mistaking version-like asset names for metadata', async () => {
  for (const series of ['2.0','2.1','3.0','3.1','3.2','3.3','3.4','3.5','3.6','3.7','3.8','4.0','4.1','4.2']) {
    const bytes = await fs.readFile(path.join(__dirname, 'fixtures', series, 'spineboy-pro.skel'));
    assert.equal(assets.versionSeries(assets.binaryHeaderVersion(bytes)), series);
    for (const length of [0, 1, 8]) assert.equal(assets.binaryHeaderVersion(bytes.subarray(0, length)), null);
  }
  assert.equal(assets.binaryHeaderVersion(Buffer.from('custom header with asset-3.8.99 and 4.2.43')), null);
});

test('scans JSON skeletons, ignores application JSON and reports root folders correctly', async t => {
  const dir = await fixture(t, { 'VALID.JSON': json(), 'settings.json': '{}', 'null.json': 'null', 'broken.json': '{', 'raw.spine': 'raw' });
  const result = await assets.scanDirectory(dir);
  assert.deepEqual(result.projects.map(p => p.fileName).sort(), ['VALID.JSON', 'raw.spine'].sort());
  assert.ok(result.projects.every(p => p.folder === '(root)'));
});

test('scan seeds matching and runtime detection without rereading unchanged JSON or listing the folder again', async t => {
  const dir = await fixture(t, {
    'Hero.JSON': '\uFEFF' + json('3.8-from-4.0.12'), 'hero.ATLAS.TXT': '', 'Hero.spine': '',
    'other.json': json(), 'other.atlas': '', 'settings.json': '{}'
  });
  // A settled directory is eligible to reuse its listing immediately.
  await fs.utimes(dir, 1700000000, 1700000000);
  const read = t.mock.method(fs, 'readFile');
  const list = t.mock.method(fs, 'readdir');
  const { projects } = await assets.scanDirectory(dir);
  assert.equal(projects.length, 3);
  assert.equal(read.mock.callCount(), 3);
  for (const name of ['Hero.spine', 'other.json', 'Hero.JSON']) {
    const pair = await assets.findSkeletonAssetPair(path.join(dir, name));
    const version = await assets.detectSpineFileCompatibility(pair.skeletonPath);
    assert.equal(version.series, name === 'other.json' ? '4.3' : '3.8');
  }
  assert.equal(read.mock.callCount(), 3);
  assert.equal(list.mock.callCount(), 1);
  await assets.scanDirectory(dir);
  assert.equal(read.mock.callCount(), 6, 'explicit rescans refresh metadata');
  assert.equal(list.mock.callCount(), 2);
});

test('overlapping scans classify large exports off the main thread and reuse their metadata', async t => {
  const pad = ' '.repeat(1024 * 1024);
  const a = await fixture(t, {
    'hero.json': '\uFEFF' + json('3.8-from-4.0.12') + pad, 'hero.atlas': '',
    'broken.json': pad + '{', 'settings.json': pad + '{}'
  });
  const b = await fixture(t, {
    'other.json': pad + json('4.2.43'),
    'old.json': pad + JSON.stringify({ bones: [{name:'root'}], slots: [], skins: {}, animations: {} })
  });
  const read = t.mock.method(fs, 'readFile');
  const post = t.mock.method(require('node:worker_threads').Worker.prototype, 'postMessage');
  const [first, second] = await Promise.all([assets.scanDirectory(a), assets.scanDirectory(b)]);
  assert.deepEqual(first.warnings, []);
  assert.deepEqual(first.projects.map(p => p.fileName), ['hero.json']);
  assert.deepEqual(second.projects.map(p => p.fileName), ['old.json','other.json']);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(post.mock.callCount(), 5);
  assert.ok(post.mock.calls.every(call => call.arguments[0].text === undefined));
  const file = path.join(a, 'hero.json');
  assert.equal((await assets.findSkeletonAssetPair(file)).skeletonPath, file);
  for (const [project, series] of [[first.projects[0],'3.8'], [second.projects[0],'2.1'], [second.projects[1],'4.2']]) {
    assert.equal((await assets.detectSpineFileCompatibility(project.fullPath)).series, series);
  }
  assert.equal(post.mock.callCount(), 5, 'cached classifications avoid another worker request');
  await fs.writeFile(file, json('4.1.12') + pad);
  assert.equal((await assets.detectSpineFileCompatibility(file)).series, '4.1');
  assert.equal(post.mock.callCount(), 6);
});

test('large preview text is reused and worker errors do not poison the next request', async t => {
  const { readMetadata } = require('../src/skeleton-metadata');
  const missing = path.join(await fixture(t, {}), 'missing.json');
  const size = 1024 * 1024;
  const pad = ' '.repeat(size);
  await assert.rejects(readMetadata(missing, size), { code: 'ENOENT' });
  await assert.rejects(assets.detectSpineFileCompatibility(missing, pad + '{'), SyntaxError);
  const info = await assets.detectSpineFileCompatibility(missing, pad + json('4.2.43'));
  assert.equal(info.series, '4.2');
  assert.equal(info.mismatch, false);
});

test('opening a bookmark outside the scan reads only the matching JSON', async t => {
  const dir = await fixture(t, { 'hero.json': json(), 'hero.atlas': '', 'other.json': json(), 'broken.json': '{' });
  const read = t.mock.method(fs, 'readFile');
  const file = path.join(dir, 'hero.json');
  const pair = await assets.findSkeletonAssetPair(file);
  assert.equal(pair.skeletonPath, file);
  assert.equal((await assets.detectSpineFileCompatibility(file)).series, '4.3');
  assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), [file]);
});

test('preview reads the JSON and Unity atlas once each and preserves Unicode after removing BOMs', async t => {
  const skeleton = json('4.2.12').replace('Idle', 'Đứng yên');
  const atlas = 'Ánh sáng #1%.PNG\nsize: 1,1\n';
  const dir = await fixture(t, { 'Hero.JSON': '\uFEFF' + skeleton, 'Hero.ATLAS.TXT': '\uFEFF' + atlas });
  const file = path.join(dir, 'Hero.JSON'), sheet = path.join(dir, 'Hero.ATLAS.TXT');
  const read = t.mock.method(fs, 'readFile');
  const result = await readPreviewFiles(file, sheet);
  assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), [file, sheet]);
  assert.equal(result.version.series, '4.2');
  assert.equal(result.jsonText, skeleton);
  assert.equal(result.atlasText, atlas);
  assert.equal(result.bytes, null);
});

test('binary previews transfer exactly the skeleton bytes and skip unsupported files before atlas loading', async t => {
  const binary = await fs.readFile(path.join(__dirname, 'fixtures/3.6/spineboy-pro.skel'));
  const dir = await fixture(t, { 'a.skel': binary, 'a.atlas': '', 'bad.skel': 'unsupported' });
  const result = await readPreviewFiles(path.join(dir, 'a.skel'), path.join(dir, 'a.atlas'));
  assert.equal(result.version.series, '3.6');
  assert.equal(result.jsonText, undefined);
  assert.ok(result.bytes instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(result.bytes), binary);
  const unsupported = await readPreviewFiles(path.join(dir, 'bad.skel'), path.join(dir, 'absent.atlas'));
  assert.equal(unsupported.version.mismatch, true);
  assert.equal(unsupported.bytes, undefined);
});

test('texture URLs preserve special characters and change on replacement without reading image bytes through IPC', async t => {
  const names = ['Ánh sáng #1%.PNG', 'second.jpg'];
  const dir = await fixture(t, { [names[0]]: 'first', [names[1]]: 'second' });
  const atlas = path.join(dir, 'hero.atlas');
  const read = t.mock.method(fs, 'readFile');
  const urls = await textureUrls(atlas, names);
  assert.deepEqual(urls.map(url => fileURLToPath(url)), names.map(name => path.join(dir, name)));
  assert.deepEqual(await textureUrls(atlas, names), urls);
  await fs.writeFile(path.join(dir, names[0]), 'replacement');
  const updated = await textureUrls(atlas, names);
  assert.notEqual(updated[0], urls[0]);
  assert.equal(updated[1], urls[1]);
  await assert.rejects(textureUrls(atlas, ['absent.png']), /absent\.png/);
  assert.equal(read.mock.callCount(), 0);
});

test('replacing a skeleton or atlas in place changes the preview bounds key', async t => {
  const dir = await fixture(t, { 'a.json': json('4.2.11'), 'a.atlas': 'page.png' });
  const file = path.join(dir, 'a.json'), atlas = path.join(dir, 'a.atlas');
  const key = async () => (await readPreviewFiles(file, atlas)).previewKey;
  const original = await key();
  assert.equal(await key(), original);
  await fs.writeFile(file, json('4.2.11').replace('Idle', 'Walk'));
  const changed = await key();
  assert.notEqual(changed, original);
  await fs.writeFile(atlas, 'hero.png');
  assert.notEqual(await key(), changed);
});

test('bounds reuse is isolated by asset, clip, skin, pinned skins and fitting method', () => {
  const cache = createPreviewCache();
  const player = { config: {previewKey:'a'}, skeleton:{skin:{name:'base'}}, pinnedSkins:new Set() };
  let calls = 0;
  const fit = (name='walk', mode='player') => cache.bounds(player, { name }, mode,
    () => ({ x:++calls, y:0, width:200, height:100 }));
  fit().width = 0;
  assert.deepEqual(fit(), {x:1,y:0,width:200,height:100});
  assert.equal(fit('run').x, 2);
  assert.equal(fit('walk','visible').x, 3);
  player.skeleton.skin.name = 'blue';
  assert.equal(fit().x, 4);
  player.pinnedSkins.add('helmet');
  assert.equal(fit().x, 5);
  player.config.previewKey = 'b';
  assert.equal(fit().x, 6);
  player.config.previewKey = 'a';
  assert.equal(fit().x, 5);
});

test('bounds cache evicts least recently used entries and retries invalid measurements', () => {
  const cache = createPreviewCache({maxFrames:2});
  const player = {options:{previewKey:'legacy'},skeleton:{}};
  let calls = 0;
  const fit = (name,width=5) => cache.bounds(player,{name},'legacy',()=>({x:++calls,y:0,width,height:5}));
  fit('idle', NaN);
  assert.equal(fit('idle').x,2);
  fit('jump');
  assert.equal(fit('idle').x,2);
  fit('run');
  assert.equal(fit('jump').x,5);
});

test('image cache shares pending loads, retries errors, and limits retained count and bytes', async () => {
  let fail = true;
  const createImage = () => ({
    naturalHeight:1,
    set src(url) {
      this.naturalWidth = url === 'large' ? 5 : url === 'medium' ? 4 : 1;
      queueMicrotask(() => fail ? this.onerror() : this.onload());
    }
  });
  const cache = createPreviewCache({maxImages:2, maxBytes:16, createImage});
  await assert.rejects(cache.image('a','broken.png'), /broken.png/);
  fail = false;
  const a = cache.image('a');
  assert.equal(cache.image('a'),a);
  const b = await cache.image('b');
  assert.equal(await cache.image('a'),await a);
  await cache.image('c');
  assert.notEqual(await cache.image('b'),b);
  const medium = await cache.image('medium');
  assert.notEqual(await cache.image('a'),await a);
  assert.notEqual(await cache.image('medium'),medium);
  assert.notEqual(await cache.image('large'),await cache.image('large'));
});

test('indexed files reflect in-place edits including version, invalid JSON and newly ambiguous exports', async t => {
  const dir = await fixture(t, { 'hero.json': json('4.2.12'), 'textures.atlas': '', 'settings.json': '{}' });
  const file = path.join(dir, 'hero.json');
  const sibling = path.join(dir, 'settings.json');
  await assets.scanDirectory(dir);
  assert.equal((await assets.findSkeletonAssetPair(file)).skeletonPath, file);
  await fs.writeFile(file, json('3.8.99'));
  await fs.utimes(file, 1700000000, 1700000000);
  assert.equal((await assets.detectSpineFileCompatibility(file)).series, '3.8');
  await fs.writeFile(sibling, json());
  assert.equal((await assets.findSkeletonAssetPair(file)).skeletonPath, null);
  await fs.writeFile(sibling, '{}');
  assert.equal((await assets.findSkeletonAssetPair(file)).skeletonPath, file);
  await fs.writeFile(file, '{');
  assert.equal((await assets.findSkeletonAssetPair(file)).skeletonPath, null);
  await fs.writeFile(file, json());
  assert.equal((await assets.detectSpineFileCompatibility(file)).series, '4.3');
});

test('indexed pairs follow atlas replacement and skeleton deletion without a manual rescan', async t => {
  const dir = await fixture(t, { 'hero.json': json(), 'hero.atlas.txt': '' });
  const file = path.join(dir, 'hero.json');
  const atlas = path.join(dir, 'hero.atlas');
  await assets.scanDirectory(dir);
  await fs.rename(atlas + '.txt', atlas);
  assert.equal((await assets.findSkeletonAssetPair(file)).atlasPath, atlas);
  await fs.unlink(atlas);
  assert.equal((await assets.findSkeletonAssetPair(file)).atlasPath, null);
  await fs.writeFile(atlas, '');
  assert.equal((await assets.findSkeletonAssetPair(file)).atlasPath, atlas);
  await fs.unlink(file);
  assert.equal((await assets.findSkeletonAssetPair(file)).skeletonPath, null);
});

test('deleting a binary within one directory timestamp tick restores the numbered project JSON fallback', async t => {
  const dir = await fixture(t, { '001.spine': '', 'hero.json': json(), 'hero.skel': 'binary', 'hero.atlas': '' });
  const fixed = await fs.stat(dir, { bigint: true });
  const stat = fs.stat;
  t.mock.method(fs, 'stat', (file, options) => file === dir ? Promise.resolve(fixed) : stat(file, options));
  await assets.scanDirectory(dir);
  await fs.unlink(path.join(dir, 'hero.skel'));
  const pair = await assets.findSkeletonAssetPair(path.join(dir, '001.spine'));
  assert.equal(pair.skeletonPath, path.join(dir, 'hero.json'));
});

test('discovers BOM-prefixed JSON exports for every supported runtime', async t => {
  const series = Object.keys(require('../src/runtime-catalog'));
  const dir = await fixture(t, Object.fromEntries(series.map(version => [`${version}.JSON`, '\uFEFF' + json(`${version}.99`)])));
  const result = await assets.scanDirectory(dir);
  assert.equal(result.projects.length, series.length);
  assert.equal(result.warnings.length, 0);
  for (const project of result.projects) {
    const compatibility = await assets.detectSpineFileCompatibility(project.fullPath);
    assert.equal(compatibility.series, project.name);
    assert.equal(compatibility.mismatch, false);
  }
});

test('JSON-only exports can use a sole differently named atlas without guessing between skeletons', async t => {
  const dir = await fixture(t, { 'hero-pro.JSON': '\uFEFF' + json(), 'textures.atlas': '', 'settings.json': '{}' });
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'hero-pro.JSON'))).atlasPath, path.join(dir, 'textures.atlas'));
  await fs.writeFile(path.join(dir, 'other.json'), json());
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'hero-pro.JSON'))).skeletonPath, null);
  await fs.unlink(path.join(dir, 'other.json'));
  await fs.writeFile(path.join(dir, 'other.atlas'), '');
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'hero-pro.JSON'))).skeletonPath, null);
});

test('numbered projects resolve one skeleton exported as both JSON and binary', async t => {
  const dir = await fixture(t, { '001.spine': '', 'hero.json': json(), 'hero.skel': await fs.readFile(path.join(__dirname,'fixtures/3.8/spineboy-pro.skel')), 'textures.atlas': '' });
  const pair = await assets.findSkeletonAssetPair(path.join(dir, '001.spine'));
  assert.equal(pair.skeletonPath, path.join(dir, 'hero.skel'));
  assert.equal(pair.atlasPath, path.join(dir, 'textures.atlas'));
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'hero.json'))).skeletonPath, path.join(dir, 'hero.json'));
  await fs.unlink(path.join(dir, 'hero.skel'));
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, '001.spine'))).skeletonPath, path.join(dir, 'hero.json'));
});

test('custom binaries fall back to supported same-stem JSON for project and binary previews',async t=>{
  const header='HuaHua2.0',binary=Buffer.concat([Buffer.from([1,header.length+1]),Buffer.from(header),Buffer.from(' bone-name-4.2.43')]);
  const dir=await fixture(t,{'effect.spine':'','effect.skel':binary,'effect.JSON':json('2.1.27'),'effect.atlas':''});
  assert.equal((await assets.detectSpineFileCompatibility(path.join(dir,'effect.skel'))).fileVersion,null);
  for(const file of ['effect.spine','effect.skel']){const pair=await assets.findSkeletonAssetPair(path.join(dir,file));assert.equal(path.basename(pair.skeletonPath),'effect.JSON');assert.match(pair.fallbackReason,/unsupported or unknown binary/);}
  await fs.writeFile(path.join(dir,'effect.JSON'),json('4.4.1'));
  assert.equal(path.basename((await assets.findSkeletonAssetPair(path.join(dir,'effect.spine'))).skeletonPath),'effect.skel');
  await fs.unlink(path.join(dir,'effect.JSON'));await fs.writeFile(path.join(dir,'unrelated.json'),json());
  assert.equal(path.basename((await assets.findSkeletonAssetPair(path.join(dir,'effect.skel'))).skeletonPath),'effect.skel');
});

test('an exact JSON export beats an unrelated binary; mismatched atlas is rejected', async t => {
  const dir = await fixture(t, { 'valid.spine': '', 'valid.json': json(), 'valid.atlas': '', 'alpha.skel': '', 'beta.skel': '', 'beta.atlas': '' });
  const exact = await assets.findSkeletonAssetPair(path.join(dir, 'valid.spine'));
  assert.equal(exact.skeletonPath, path.join(dir, 'valid.json'));
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'alpha.skel'))).skeletonPath, null);
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'beta.skel'))).skeletonPath, path.join(dir, 'beta.skel'));
});

test('raw projects are not playable; numbered projects can resolve a single complete export', async t => {
  const raw = await fixture(t, { 'raw.spine': '', 'raw.atlas': '' });
  assert.equal((await assets.findSkeletonAssetPair(path.join(raw, 'raw.spine'))).skeletonPath, null);
  const numbered = await fixture(t, {'001.spine':'','export.json':json(),'export.atlas':''});
  const pair = await assets.findSkeletonAssetPair(path.join(numbered,'001.spine'));
  assert.equal(path.basename(pair.skeletonPath), 'export.json');
});

test('case-insensitive export and atlas matching preserves actual paths', async t => {
  const dir = await fixture(t, { 'Hero.SKEL': '', 'hero.ATLAS': '' });
  const pair = await assets.findSkeletonAssetPair(path.join(dir, 'Hero.SKEL'));
  assert.equal(pair.atlasPath, path.join(dir, 'hero.ATLAS'));
});

test('Unity atlas.txt matches JSON, binary, and editor projects case-insensitively', async t => {
  const dir = await fixture(t, { 'Hero.JSON': json(), 'Hero.skel': '', 'Hero.spine': '', 'hero.ATLAS.TXT': '' });
  for (const file of ['Hero.JSON', 'Hero.skel', 'Hero.spine']) {
    assert.equal((await assets.findSkeletonAssetPair(path.join(dir, file))).atlasPath, path.join(dir, 'hero.ATLAS.TXT'));
  }
  await fs.writeFile(path.join(dir, 'hero.atlas'), '');
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'Hero.JSON'))).atlasPath, path.join(dir, 'hero.atlas'));
});

test('Unity atlas fallback preserves ambiguity checks and ignores ordinary text files', async t => {
  const dir = await fixture(t, { 'hero.json': json(), 'textures.atlas.txt': '', 'notes.txt': '' });
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'hero.json'))).atlasPath, path.join(dir, 'textures.atlas.txt'));
  await fs.writeFile(path.join(dir, 'textures.atlas'), '');
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'hero.json'))).atlasPath, path.join(dir, 'textures.atlas'));
  await fs.writeFile(path.join(dir, 'other.atlas.txt'), '');
  assert.equal((await assets.findSkeletonAssetPair(path.join(dir, 'hero.json'))).skeletonPath, null);
});

test('continues past unreadable subfolders and rejects an unreadable root', async t => {
  const dir = await fixture(t, { 'valid.json': json() });
  await fs.mkdir(path.join(dir, 'blocked'));
  const original = fs.readdir;
  t.mock.method(fs, 'readdir', async (target, options) => {
    if (path.basename(target) === 'blocked') throw Object.assign(new Error('Access denied'), { code: 'EACCES' });
    return original(target, options);
  });
  const result = await assets.scanDirectory(dir);
  assert.equal(result.projects.length, 1);
  assert.equal(result.warnings.length, 1);
  await assert.rejects(assets.scanDirectory(path.join(dir, 'blocked')), /Access denied/);
});
