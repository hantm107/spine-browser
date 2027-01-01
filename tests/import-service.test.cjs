const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {resource,imageFile,normalizeExport,publishToMainFolder,freshImageSubfolder,binaryHeaderVersion,recoveryInput,recoveryEditorVersion}=require('../src/import-service');

test('legacy recovery uses the preview decoder and a supported editor without changing source metadata',async()=>{
  for(const series of ['2.0','2.1']){
    const file=path.join(__dirname,'fixtures',series,'spineboy-pro.skel'),bytes=await fs.readFile(file),input=await recoveryInput(file);
    assert.match(binaryHeaderVersion(bytes),new RegExp('^'+series.replace('.','\\.')+'\\.'));
    const json=JSON.parse(await fs.readFile(path.join(__dirname,'fixtures',series,'spineboy-pro.json'),'utf8'));
    assert.equal(input.data.bones.length,json.bones.length);assert.equal(input.data.skeleton.spine,input.version);
    assert.equal(recoveryEditorVersion(input.version,['2.1.27','3.8.99','4.2.43']),'3.8.99');
  }
  assert.equal(recoveryEditorVersion('2.1.27',[]),'3.8.99');
  assert.equal(recoveryEditorVersion('3.8',['3.8.55','3.8.99']),'3.8.99');
  assert.equal(recoveryEditorVersion('4.2.43',['3.8.99']),'4.2.43');
  for(const series of ['3.6','3.8','4.0','4.1','4.2'])assert.match(binaryHeaderVersion(await fs.readFile(path.join(__dirname,'fixtures',series,'spineboy-pro.skel'))),new RegExp('^'+series.replace('.','\\.')+'\\.'));
  assert.throws(()=>recoveryEditorVersion('HuaHua2.0'),/identifiable/);
});

test('custom binary headers use matching JSON instead of guessing a version substring',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-custom-recovery-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const file=path.join(root,'effect.skel'),header='HuaHua2.0',bytes=Buffer.concat([Buffer.from([1,Buffer.byteLength(header)+1]),Buffer.from(header)]);
  await fs.writeFile(file,bytes);assert.equal(binaryHeaderVersion(bytes),null);
  await assert.rejects(recoveryInput(file),/custom or unknown.*matching JSON/);
  const json=JSON.stringify({skeleton:{spine:'2.1.27'},bones:[{name:'root'}],animations:{born:{}}});await fs.writeFile(path.join(root,'effect.JSON'),json);
  const input=await recoveryInput(file);assert.equal(input.version,'2.1.27');assert.equal(input.file,path.join(root,'effect.JSON'));assert.match(input.notes.join(' '),/matching JSON/);
  assert.ok(bytes.equals(await fs.readFile(file)));assert.equal(await fs.readFile(input.file,'utf8'),json);
});
test('image paths cannot escape the project or use an absolute path',()=>{
  const base=path.resolve('images');
  for(const name of ['../outside.png','/outside.png','C:\\outside.png','a/../../outside.png'])assert.throws(()=>resource(base,name),/Invalid|escapes/);
  assert.equal(resource(base,'a/b.png'),path.join(base,'a','b.png'));
});
test('missing images fail and real image bytes resolve from nested folders',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-import-service-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  await fs.mkdir(path.join(root,'nested'));await fs.writeFile(path.join(root,'nested','head.PNG'),'pixels');
  assert.equal(await imageFile(root,'nested/head'),path.join(root,'nested','head.PNG'));
  await assert.rejects(imageFile(root,'missing'),/Missing image/);
});
test('legacy bounding box recovery changes only a working copy',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-import-recovery-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const file=path.join(root,'source.json'),output=path.join(root,'working.json');
  const data={skeleton:{spine:'3.8'},bones:[{name:'root'}],skins:[{name:'default',attachments:{slot:{hitbox:{type:'boundingbox',vertices:[0,0,2,0,2,2,0,2]}}}}]};
  const original=JSON.stringify(data);await fs.writeFile(file,original);
  const normalized=await normalizeExport(file,output,path.join(root,'images'));
  assert.equal(normalized.data.skeleton.spine,'3.8');assert.equal(normalized.data.skins[0].attachments.slot.hitbox.vertexCount,4);
  assert.equal(await fs.readFile(file,'utf8'),original);assert.equal(normalized.repairs.length,1);
});

test('legacy attachment hide keys use explicit null only in the working export',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-hide-key-recovery-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const original=JSON.stringify({skeleton:{spine:'2.1.27'},bones:[{name:'root'}],animations:{flash:{slots:{art:{attachment:[{name:'art'},{time:.1}]}}}}});
  const file=path.join(root,'source.json'),output=path.join(root,'working.json');await fs.writeFile(file,original);
  const {data}=await normalizeExport(file,output,path.join(root,'images'));assert.equal(data.animations.flash.slots.art.attachment[1].name,null);assert.equal(await fs.readFile(file,'utf8'),original);
});
test('legacy flip timelines that never flip are dropped; real flips stop recovery',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-flip-recovery-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const source=flip=>({skeleton:{spine:'2.1.27'},bones:[{name:'root'},{name:'effects',parent:'root',flipX:false}],animations:{
    cast:{bones:{effects:{scale:[{time:0,x:1,y:1}],flipX:[{time:0,x:false}],flipY:[{time:0,y:flip}]}}},
    idle:{bones:{effects:{flipX:[{time:0,x:false},{time:.5}]}}}}});
  const file=path.join(root,'source.json'),output=path.join(root,'working.json'),original=JSON.stringify(source(false));await fs.writeFile(file,original);
  const {data,repairs}=await normalizeExport(file,output,path.join(root,'images'));
  assert.deepEqual(data.animations.cast.bones.effects,{scale:[{time:0,x:1,y:1}]});
  assert.deepEqual(data.animations.idle.bones.effects,{});
  assert.equal('flipX' in data.bones[1],false);
  assert.ok(repairs.includes('Removed 4 legacy flip timelines that never flip a bone.'));
  assert.equal(await fs.readFile(file,'utf8'),original);
  assert.doesNotMatch(await fs.readFile(output,'utf8'),/"flip[XY]"/);
  const flipped=path.join(root,'flipped.json');await fs.writeFile(flipped,JSON.stringify(source(true)));
  await assert.rejects(normalizeExport(flipped,path.join(root,'flipped-working.json'),path.join(root,'images')),/flips bones.*animation "cast", bone "effects" \(flipY\)/);
  const setup=source(false);setup.bones[1].flipX=true;await fs.writeFile(flipped,JSON.stringify(setup));
  await assert.rejects(normalizeExport(flipped,path.join(root,'setup-working.json'),path.join(root,'images')),/setup pose of bone "effects" \(flipX\)/);
});
async function appendFixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-append-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const main=path.join(root,'main');await fs.mkdir(path.join(main,'images'),{recursive:true});
  const project=path.join(main,'Main.spine'),staged=path.join(root,'verified.spine'),asset=path.join(root,'new.png');
  await fs.writeFile(project,'original project');await fs.writeFile(staged,'verified merged project');await fs.writeFile(asset,'new pixels');await fs.writeFile(path.join(main,'images','existing.png'),'original pixels');
  return {root,main,project,staged,asset};
}
test('append output writes a new project beside Main and only adds imported images',async t=>{
  const f=await appendFixture(t);
  const result=await publishToMainFolder({mainFolder:f.main,mainProject:f.project,group:'Fx',projectFile:f.staged,files:[{from:f.asset,to:'images/Effects/new.png'}],manifest:{animation:'boom'}});
  assert.equal(result.project,path.join(f.main,'Main-Fx.spine'));assert.equal(await fs.readFile(f.project,'utf8'),'original project');
  assert.equal(await fs.readFile(path.join(f.main,'images','existing.png'),'utf8'),'original pixels');assert.equal(await fs.readFile(path.join(f.main,'images','Effects','new.png'),'utf8'),'new pixels');
  assert.equal(JSON.parse(await fs.readFile(result.report,'utf8')).outputMode,'mainFolder');
});
test('append output refuses existing assets before copying any new files',async t=>{
  const f=await appendFixture(t);
  await assert.rejects(publishToMainFolder({mainFolder:f.main,mainProject:f.project,group:'Fx',projectFile:f.staged,files:[{from:f.asset,to:'images/brand-new.png'},{from:f.asset,to:'images/existing.png'}],manifest:{}}),/already exists/);
  await assert.rejects(fs.access(path.join(f.main,'images','brand-new.png')));assert.equal(await fs.readFile(path.join(f.main,'images','existing.png'),'utf8'),'original pixels');
});
test('append output numbers existing project names and rolls back its own additions on failure',async t=>{
  const f=await appendFixture(t);await fs.writeFile(path.join(f.main,'Main-Fx.spine'),'earlier output');
  const result=await publishToMainFolder({mainFolder:f.main,mainProject:f.project,group:'Fx',projectFile:f.staged,files:[],manifest:{}});
  assert.equal(result.project,path.join(f.main,'Main-Fx-2.spine'));assert.equal(await fs.readFile(path.join(f.main,'Main-Fx.spine'),'utf8'),'earlier output');
  await assert.rejects(publishToMainFolder({mainFolder:f.main,mainProject:f.project,group:'Bad',projectFile:path.join(f.root,'absent.spine'),files:[{from:f.asset,to:'images/Added/new.png'}],manifest:{}}));
  await assert.rejects(fs.access(path.join(f.main,'images','Added','new.png')));assert.equal(await fs.readFile(f.project,'utf8'),'original project');
});
test('each import selects a fresh, validated images subfolder',async t=>{
  const f=await appendFixture(t),images=path.join(f.main,'images');await fs.mkdir(path.join(images,'Fx'));await fs.mkdir(path.join(images,'Fx-2'));
  assert.equal(await freshImageSubfolder(images,'Fx'),'Fx-3');
  await fs.mkdir(path.join(images,'Effects'));await fs.mkdir(path.join(images,'Effects','Blast'));
  assert.equal(await freshImageSubfolder(images,'Effects/Blast'),'Effects/Blast-2');
  await assert.rejects(freshImageSubfolder(images,''));await assert.rejects(freshImageSubfolder(images,'../outside'));
});
test('a subfolder created after review cannot receive appended assets',async t=>{
  const f=await appendFixture(t);await fs.mkdir(path.join(f.main,'images','Fx'));
  await assert.rejects(publishToMainFolder({mainFolder:f.main,mainProject:f.project,group:'Fx',projectFile:f.staged,files:[{from:f.asset,to:'images/Fx/new.png'}],manifest:{},imageSubfolder:'Fx'}),/subfolder now exists/);
  await assert.rejects(fs.access(path.join(f.main,'images','Fx','new.png')));assert.equal(await fs.readFile(f.project,'utf8'),'original project');
});

// Stands in for the Spine editor: counts runs and writes the files it would.
async function cacheFixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'spine-session-cache-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const folder=path.join(root,'main'),images=path.join(folder,'images'),project=path.join(folder,'Main.spine'),cacheRoot=path.join(root,'import-workspace'),runs=[];
  await fs.mkdir(images,{recursive:true});await fs.writeFile(project,'project');await fs.writeFile(path.join(images,'art.png'),'pixels');
  const past=new Date(Date.now()-60000);await fs.utimes(path.join(images,'art.png'),past,past);
  const hooks={};
  const run=async(_cli,args)=>{
    const output=args[args.indexOf('-o')+1];
    if(args.includes('-e')){
      runs.push('export');await hooks.export?.();
      await fs.writeFile(path.join(output,'rig.json'),JSON.stringify({skeleton:{spine:'4.2.43'},bones:[{name:'root'}],slots:[{name:'s',bone:'root'}],skins:[{name:'default',attachments:{s:{art:{width:1,height:1},later:{width:1,height:1}}}}],animations:{idle:{}}}));
      return 'WARNING: later.png is missing';
    }
    if(args.includes('-p')){runs.push('pack');await fs.writeFile(path.join(output,'preview.atlas'),'atlas');await fs.writeFile(path.join(output,'preview.png'),'page');return '';}
    runs.push('info');return 'Spine version: 4.2.43';
  };
  await fs.writeFile(path.join(images,'later.png'),'pixels');await fs.utimes(path.join(images,'later.png'),past,past);
  const {createImportService}=require('../src/import-service');
  const start=()=>createImportService({root:path.join(cacheRoot,randomUUID()),cacheRoot,run});
  const open=async(service,settings)=>{runs.length=0;const info=await service.inspect(project,settings),preview=await service.preview(info.id,'rig');return {info,preview,runs:[...runs]};};
  return {folder,images,project,cacheRoot,hooks,start,open};
}
const full=['info','export','pack'];
test('an unchanged project reopens its earlier preview without running Spine, also after a restart',async t=>{
  const f=await cacheFixture(t),service=f.start(),first=await f.open(service);
  assert.deepEqual(first.runs,full);
  const again=await f.open(service);assert.deepEqual(again,{...first,runs:[]});
  const restarted=await f.open(f.start());assert.deepEqual(restarted,{...first,runs:[]});
  assert.equal(await fs.readFile(restarted.preview.atlasPath,'utf8'),'atlas');
  // Saving an import into Main adds images and projects that it does not use.
  await fs.mkdir(path.join(f.images,'ImportedMain'));await fs.writeFile(path.join(f.images,'ImportedMain','new.png'),'new');await fs.writeFile(path.join(f.folder,'Main-Fx.spine'),'output');
  assert.deepEqual((await f.open(f.start())).runs,[]);
});
test('changed projects, used images and damaged or missing previews are built again',async t=>{
  const f=await cacheFixture(t),first=await f.open(f.start());
  await fs.writeFile(f.project,'edited project');const edited=await f.open(f.start());
  assert.deepEqual(edited.runs,full);assert.notEqual(edited.info.id,first.info.id);
  const old=new Date(Date.now()-30000),art=path.join(f.images,'art.png');
  await fs.writeFile(art,'PIXELS');await fs.utimes(art,old,old);const service=f.start(),redrawn=await f.open(service);
  assert.deepEqual(redrawn.runs,full);
  await fs.writeFile(redrawn.preview.atlasPath,'cut');assert.deepEqual((await f.open(service)).runs,['pack']);
  assert.deepEqual((await f.open(f.start())).runs,[]);
  await fs.rm(f.cacheRoot,{recursive:true});assert.deepEqual((await f.open(service)).runs,full);
  await fs.unlink(path.join(f.images,'later.png'));await assert.rejects(f.open(f.start()),/Missing image/);
});
test('a project or image saved while Spine is exporting is not remembered',async t=>{
  const f=await cacheFixture(t);
  f.hooks.export=()=>fs.writeFile(f.project,'saved during export');await f.open(f.start());
  f.hooks.export=()=>fs.writeFile(path.join(f.images,'art.png'),'drawn during export');
  assert.deepEqual((await f.open(f.start())).runs,full);
  f.hooks.export=null;assert.deepEqual((await f.open(f.start())).runs,full);
});
