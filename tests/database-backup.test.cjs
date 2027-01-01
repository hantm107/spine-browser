const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {createBackup,validateBackup,storageFromBackup,readBackup,writeBackup,restoreBackup,MAX_BYTES}=require('../src/database-backup');
const {applyStorage}=require('../src/database-backup-ipc');
const {createAppendListStore}=require('../src/append-list-store');
const {randomUUID}=require('node:crypto');
const {DAY,references,scanSessions,recycleSessions}=require('../src/import-cleanup');
function record(fullPath){const fileName=path.basename(fullPath);return {id:fullPath,fullPath,name:fileName.replace(/\.[^.]+$/,''),fileName,folder:path.dirname(fullPath),relativePath:fullPath};}
function fixtureBackup(){
  const a=record(path.resolve('missing-assets','火.spine')),b=record(path.resolve('other-assets','火.spine'));
  a.files=[record(path.resolve('missing-assets','火.json')),{...a}];
  const workspace={folder:path.dirname(a.fullPath),recent:[path.dirname(a.fullPath),path.dirname(b.fullPath)],favorites:{[a.id]:a},
    categories:[{id:'effects',name:'Effects',color:'#60a5fa',assets:{[a.id]:a,[b.id]:b}}],category:'effects',view:'grid',favoritesOnly:false,
    search:'火',selected:a.id,scroll:42,browseLocations:{effects:{folder:path.dirname(a.fullPath),selected:a.id,search:'火',scroll:42,anchor:{id:a.id,offset:-10}}}};
  return createBackup({workspaceV1:JSON.stringify(workspace),hideSkelFiles:'true',spineImportSettings:'{"cliPath":"C:\\\\Spine\\\\Spine.com","editorVersion":"4.2.43"}'},[b],'1.6.1');
}
async function scratch(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-backup-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));return root;}

async function session(root) {
  const name=randomUUID(), folder=path.join(root,'import-workspace',name), work=path.join(folder,randomUUID());
  await fs.mkdir(work,{recursive:true});
  const file=path.join(work,'export-settings.json');
  await fs.writeFile(file,'{}');
  return {name,folder,work,file};
}

test('cleanup protects whole sessions for saved, live, related, missing and backup links',async t=>{
  const root=await scratch(t);
  const items=await Promise.all(Array.from({length:10},()=>session(root)));
  const [active,append,favorite,category,recent,location,related,recovery,source,obsolete]=items;
  // Saved previews describe their own session and are still disposable.
  await fs.writeFile(path.join(obsolete.work,'session.json'),'{}');
  const backup=fixtureBackup();
  backup.data.appendList=[record(path.join(recovery.work,'old.spine'))];
  await writeBackup(path.join(root,'library-backups','before-restore-test.json'),backup);
  const keep=await references(root,[active.folder,[source.file],{appendList:[{fullPath:path.join(append.work,'gone.spine')}],
    favorites:{[favorite.file]:true},categories:[{assets:{[category.file]:true}}],
    recent:[recent.work],browseLocations:{all:{anchor:{id:location.file}}},
    files:[{fullPath:related.file}]}]);
  const plan=await scanSessions(root,keep,Date.now()+DAY);
  assert.equal(plan.skipped,9);
  assert.deepEqual(plan.candidates.map(c=>c.name),[obsolete.name]);
  assert.equal(plan.candidates[0].bytes,4);
  if(process.platform==='win32')assert.ok((await references(root,[append.file.toUpperCase().replace(/\\/g,'/')])).has(append.name));
  await fs.writeFile(path.join(root,'library-backups','before-restore-damaged.json'),'{');
  await assert.rejects(references(root,[]));
});

test('cleanup skips recent work, unrelated folders, saved results, edited recoveries and links',async t=>{
  const root=await scratch(t),workspace=path.join(root,'import-workspace');
  const recent=await session(root);
  assert.equal((await scanSessions(root,new Set(),Date.now()-DAY)).candidates.length,0);
  const old=new Date(Date.now()-3*DAY);
  await fs.utimes(recent.folder,old,old);
  assert.equal((await scanSessions(root,new Set(),Date.now()-DAY)).candidates.length,0);
  await fs.mkdir(path.join(workspace,'other'));
  await fs.mkdir(path.join(workspace,randomUUID()));
  const saved=await session(root),edited=await session(root),linked=await session(root);
  await fs.writeFile(path.join(saved.work,'New.import-report.json'),'{}');
  const recovered=path.join(edited.folder,'recovered-'+randomUUID());
  await fs.mkdir(recovered);
  const note=path.join(recovered,'RECOVERY.txt');
  await fs.writeFile(note,'recovered');await fs.utimes(note,old,old);
  await fs.writeFile(path.join(recovered,'Working.spine'),'edited');
  const outside=path.join(root,'outside');await fs.mkdir(outside);
  await fs.symlink(outside,path.join(linked.work,'images'),'junction');
  await fs.symlink(outside,path.join(workspace,randomUUID()),'junction');
  const plan=await scanSessions(root,new Set(),Date.now()+DAY);
  assert.deepEqual(plan.candidates.map(c=>c.name),[recent.name]);
  assert.equal(plan.skipped,6);
  const other=await scratch(t);
  await fs.symlink(workspace,path.join(other,'import-workspace'),'junction');
  await assert.rejects(scanSessions(other,new Set(),Date.now()+DAY),/regular folder/);
});

test('cleanup distinguishes temporary verification copies from saved projects and modified artwork',async t=>{
  const root=await scratch(t),cutoff=Date.now()+DAY;
  const a=await session(root),b=await session(root);
  const recovered=path.join(a.folder,'recovered-'+randomUUID());
  const output=path.join(b.folder,'verified-output','Spine-Import-example-deadbeef');
  await fs.mkdir(path.join(recovered,'images'),{recursive:true});
  await fs.mkdir(output,{recursive:true});
  const note=path.join(recovered,'RECOVERY.txt'),report=path.join(output,'import-report.json');
  await fs.writeFile(path.join(recovered,'Working.spine'),'generated');
  await fs.writeFile(note,'recovered');
  await fs.writeFile(path.join(output,'Merged.spine'),'staged');
  await fs.writeFile(report,JSON.stringify({outputMode:'mainFolder'}));
  assert.equal((await scanSessions(root,new Set(),cutoff)).candidates.length,2);
  const art=path.join(recovered,'images','changed.png');
  await fs.writeFile(art,'edited image');
  const later=new Date(Date.now()+10000);
  await fs.utimes(art,later,later);
  await fs.writeFile(report,JSON.stringify({outputMode:'newFolder'}));
  assert.equal((await scanSessions(root,new Set(),cutoff)).candidates.length,0);
});

test('cleanup rechecks changes after confirmation and never deletes on a recycling failure',async t=>{
  const root=await scratch(t),cutoff=Date.now()+DAY;
  const [changed,pinned,failed,eligible]=await Promise.all(Array.from({length:4},()=>session(root)));
  const {candidates}=await scanSessions(root,new Set(),cutoff);
  await fs.writeFile(changed.file,'edited after prompt');
  const keep=await references(root,[pinned.file]);
  const calls=[];
  const result=await recycleSessions(root,candidates,keep,cutoff,async dir=>{
    calls.push(dir);
    if(dir===failed.folder)throw Error('Recycle Bin unavailable');
  });
  assert.deepEqual(result,{moved:1,bytes:2,skipped:2,failed:1});
  assert.deepEqual(calls.sort(),[failed.folder,eligible.folder].sort());
  assert.equal(await fs.readFile(failed.file,'utf8'),'{}');
});

test('JSON round trip preserves grouped bookmarks, shared memberships, colors, folder links and preferences',async t=>{
  const root=await scratch(t),backup=fixtureBackup(),file=path.join(root,'library.json');
  await writeBackup(file,backup);const loaded=await readBackup(file);
  assert.deepEqual(loaded,backup);
  const storage=storageFromBackup(loaded);
  assert.deepEqual(JSON.parse(storage.workspaceV1),backup.data.workspace);
  assert.equal(storage.hideSkelFiles,'true');assert.equal(JSON.parse(storage.spineImportSettings).editorVersion,'4.2.43');
  assert.equal(backup.data.workspace.categories[0].assets[Object.keys(backup.data.workspace.favorites)[0]].fullPath,Object.values(backup.data.workspace.favorites)[0].fullPath);
});
test('empty library and legacy boolean favorites can be exported',()=>{
  const empty=createBackup({},[],'test');assert.deepEqual(empty.data.workspace,{favorites:{},recent:[],categories:[]});
  assert.equal(storageFromBackup(empty).spineImportSettings,null);
  const backup=fixtureBackup(),id=Object.keys(backup.data.workspace.favorites)[0];backup.data.workspace.favorites[id]=true;validateBackup(backup);
});
test('invalid or future backups reject without touching existing files',async t=>{
  const root=await scratch(t),file=path.join(root,'keep.json');await writeBackup(file,fixtureBackup());const original=await fs.readFile(file,'utf8');
  const mutations=[b=>b.version=2,b=>b.format='other-app',b=>b.data.workspace.recent=['relative/path'],b=>b.data.workspace.favorites={bad:true},
    b=>b.data.workspace.categories.push(b.data.workspace.categories[0]),b=>b.data.workspace.categories[0].color='url(evil)',
    b=>b.data.workspace.categories[0].id='__proto__',b=>b.data.workspace.browseLocations.effects.scroll='42',
    b=>delete Object.values(b.data.workspace.favorites)[0].name,b=>b.data.appendList.push(b.data.appendList[0]),
    b=>b.data.preferences.importSettings.cliPath=123,b=>b.data.workspace.favorites=null];
  for(const mutate of mutations){const backup=fixtureBackup();mutate(backup);await assert.rejects(writeBackup(file,backup),/Invalid library backup/);}
  const polluted=JSON.parse(JSON.stringify(fixtureBackup()).replace('"workspace":{','"workspace":{"__proto__":{"polluted":true},'));
  assert.throws(()=>validateBackup(polluted),/unsafe property/);assert.equal({}.polluted,undefined);
  assert.equal(await fs.readFile(file,'utf8'),original);
  await fs.writeFile(path.join(root,'broken.json'),'{broken');await assert.rejects(readBackup(path.join(root,'broken.json')));
  const oversized=path.join(root,'large.json'),handle=await fs.open(oversized,'w');await handle.truncate(MAX_BYTES+1);await handle.close();
  await assert.rejects(readBackup(oversized),/exceeds 32 MB/);
});
test('restoring retains unavailable Append sources across restart and saves a complete recovery backup',async t=>{
  const root=await scratch(t),file=path.join(root,'append.json'),store=createAppendListStore(file),backup=fixtureBackup(),current=createBackup({},[],'test');
  let storage;const recoveryFile=path.join(root,'recovery.json');
  await restoreBackup(backup,{appendList:store,current,recoveryFile,applyStorage:async value=>{storage=value;}});
  const reopened=createAppendListStore(file),list=await reopened.list();assert.equal(list.length,1);assert.equal(list[0].unavailable,true);
  assert.deepEqual(await reopened.snapshot(),backup.data.appendList);assert.deepEqual(await readBackup(recoveryFile),current);
  assert.deepEqual(JSON.parse(storage.workspaceV1),backup.data.workspace);
});
test('storage failure restores the previous Append list and leaves a usable recovery JSON',async t=>{
  const root=await scratch(t),store=createAppendListStore(path.join(root,'append.json')),backup=fixtureBackup();
  const original=record(path.join(root,'original.spine'));await store.replace([original]);
  const current=createBackup({},await store.snapshot(),'test'),recoveryFile=path.join(root,'recovery.json');
  await assert.rejects(restoreBackup(backup,{appendList:store,current,recoveryFile,applyStorage:async()=>{throw Error('quota exceeded');}}),/Previous Append list restored/);
  assert.deepEqual(await store.snapshot(),[original]);assert.deepEqual(await readBackup(recoveryFile),current);
});
test('failure to save recovery data stops restore before changing storage or Append records',async t=>{
  const root=await scratch(t),store=createAppendListStore(path.join(root,'append.json'));await store.replace([]);
  const blocker=path.join(root,'blocker');await fs.writeFile(blocker,'keep');let touched=false;
  await assert.rejects(restoreBackup(fixtureBackup(),{appendList:store,current:createBackup({},[],'test'),recoveryFile:path.join(blocker,'backup.json'),applyStorage:async()=>{touched=true;}}));
  assert.equal(touched,false);assert.deepEqual(await store.snapshot(),[]);assert.equal(await fs.readFile(blocker,'utf8'),'keep');
});
test('renderer storage application rolls all keys back when a write is rejected',()=>{
  const saved=new Map([['workspaceV1','old'],['hideSkelFiles','false'],['unrelated','keep']]);
  const localStorage={getItem:key=>saved.get(key)??null,removeItem:key=>saved.delete(key),setItem:(key,value)=>{if(value==='too large')throw Error('quota');saved.set(key,value);}};
  const apply=vm.runInNewContext(`(${applyStorage.toString()})`,{localStorage});
  assert.throws(()=>apply({workspaceV1:'new',hideSkelFiles:'too large',spineImportSettings:null}),/quota/);
  assert.deepEqual(Object.fromEntries(saved),{workspaceV1:'old',hideSkelFiles:'false',unrelated:'keep'});
});
