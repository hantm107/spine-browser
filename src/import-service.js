'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {spawn, execFile} = require('node:child_process');
const {randomUUID, createHash} = require('node:crypto');
const {buildMerge, compareVersions, imagePaths, skinsOf, safeName,validateImageFolder,verifySavedAttachmentKeys,verifySavedBones} = require('./import-merge');
const {decode:decodeLegacy}=require('./old-spine-decoder');
const {binaryHeaderVersion}=require('./project-assets');

const exportSettings = {class:'export-json',extension:'.json',format:'JSON',prettyPrint:true,nonessential:true,cleanUp:false,packAtlas:null,packSource:'attachments',packTarget:'single',warnings:true,version:null,all:true,output:'',id:-1,input:'',open:false};
const packSettings = {rotation:false,stripWhitespaceX:false,stripWhitespaceY:false,combineSubdirectories:true,flattenPaths:false,useIndexes:false,premultiplyAlpha:false,maxWidth:4096,maxHeight:4096,paddingX:2,paddingY:2,duplicatePadding:true,filterMin:'Linear',filterMag:'Linear'};
const {createSessionCache,projectFingerprint}=require('./import-session-cache');
const readJson = async p => JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''));
const exists = async p => fs.access(p).then(() => true, () => false);
const within = (base, file) => { const rel = path.relative(base,file); return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); };
function resource(base, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\0') || path.isAbsolute(relative) || /^[A-Za-z]:/.test(relative)) throw Error(`Invalid relative asset path: ${relative}`);
  const file = path.resolve(base, relative.replace(/\\/g,'/'));
  if (!within(base,file)) throw Error(`Asset escapes the images folder: ${relative}`);
  return file;
}
async function imageFile(base, name) {
  for (const ext of ['.png','.jpg','.jpeg','.PNG','.JPG','.JPEG']) {
    const file = resource(base, name + ext);
    if (await exists(file)) {
      const real = await fs.realpath(file), realBase = await fs.realpath(base);
      if (!within(realBase, real)) throw Error('Images cannot link outside the project images folder.');
      return real;
    }
  }
  throw Error(`Missing image: ${name} in ${base}`);
}
const imageReferences = data => new Set(skinsOf(data).flatMap(skin=>Object.values(skin.attachments||{}).flatMap(values=>Object.entries(values).flatMap(([key,a])=>imagePaths(key,a)))));
async function validateImagesRoot(folder) {
  const root = path.join(folder,'images');
  if (!(await fs.stat(root).catch(() => null))?.isDirectory()) throw Error('A project must have an images folder beside its .spine file.');
  return root;
}
function runSpine(cli, args, timeout = 120000) {
  if (!path.isAbsolute(cli) || !/\.(com|exe)$/i.test(cli)) return Promise.reject(Error('Choose the installed Spine.com or Spine.exe executable.'));
  return new Promise((resolve,reject) => {
    const child = spawn(cli,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output = '', settled = false;
    const finish = (error, value) => { if (settled) return; settled=true; clearTimeout(timer); error ? reject(error) : resolve(value); };
    const timer = setTimeout(() => {
      if (process.platform === 'win32' && child.pid) execFile('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true},()=>{}); else child.kill();
      finish(Error('Spine timed out. Check its activation and installed editor version, then retry.'));
    }, timeout);
    const append = b => { output = (output + b.toString()).slice(-500000); };
    child.stdout.on('data',append); child.stderr.on('data',append);
    child.on('error',error=>finish(Error(`Could not start Spine: ${error.message}`)));
    child.on('close',code=> {
      const clean = output.split(/\r?\n/).filter(l=>!/^Licensed to:/.test(l)).join('\n');
      if (code !== 0 || /^ERROR:/m.test(clean)) finish(Error(`Spine command failed (${code}). ${clean.slice(-4500)}`));
      else finish(null,clean);
    });
  });
}
async function normalizeExport(file, output, images, decoded) {
  const data = decoded||await readJson(file), repairs=[];
  // Legacy converter JSON uses the old unweighted bounding-box shape. This is
  // an explicit structural repair, not a change to its declared Spine version.
  for (const skin of skinsOf(data)) for (const values of Object.values(skin.attachments || {})) for (const attachment of Object.values(values)) {
    if (attachment.type === 'boundingbox' && attachment.vertexCount == null && Array.isArray(attachment.vertices) && attachment.vertices.length % 2 === 0) {
      attachment.vertexCount=attachment.vertices.length/2; repairs.push('Restored a legacy bounding-box vertex count.');
    }
  }
  // The 2.x preview treats an omitted attachment name as hidden. The 3.8
  // legacy importer requires an explicit null for that same hide key.
  if(/^2\./.test(data.skeleton?.spine||''))for(const animation of Object.values(data.animations||{}))for(const slot of Object.values(animation.slots||{}))for(const key of slot.attachment||[])if(!Object.prototype.hasOwnProperty.call(key,'name')){key.name=null;repairs.push('Made a legacy attachment hide key explicit.');}
  // Spine 2.x could key flipX/flipY on bones; the 3.8 importer rejects those
  // timelines outright. Keys that never flip are inert and are dropped. Real
  // flips have no faithful 3.8 equivalent here, so they stop with a clear error.
  const flipped=[];let dropped=0;
  for(const bone of data.bones||[])for(const axis of ['flipX','flipY'])if(Object.prototype.hasOwnProperty.call(bone,axis)){
    if(bone[axis])flipped.push(`setup pose of bone "${bone.name}" (${axis})`);else{delete bone[axis];dropped++;}
  }
  for(const [name,animation] of Object.entries(data.animations||{}))for(const [bone,timelines] of Object.entries(animation.bones||{}))for(const axis of ['flipX','flipY']){
    const keys=timelines[axis];if(keys===undefined)continue;
    const value=axis==='flipX'?'x':'y';
    if(Array.isArray(keys)&&keys.every(key=>!key?.[value])){delete timelines[axis];dropped++;}
    else flipped.push(`animation "${name}", bone "${bone}" (${axis})`);
  }
  if(flipped.length)throw Error(`This Spine 2.x export flips bones, which Spine 3.8 cannot import: ${flipped.slice(0,5).join('; ')}${flipped.length>5?` and ${flipped.length-5} more`:''}. A working copy cannot be created from it.`);
  if(dropped)repairs.push(`Removed ${dropped} legacy flip timeline${dropped===1?'':'s'} that never flip a bone.`);
  data.skeleton ||= {}; data.skeleton.images = images.replace(/\\/g,'/') + '/';
  await fs.writeFile(output,JSON.stringify(data)); return {data,repairs};
}
async function recoveryInput(file){
  if(/\.json$/i.test(file)){
    const data=await readJson(file);
    if(!Array.isArray(data.bones))throw Error('The JSON export has no skeleton bones.');
    const version=data.skeleton?.spine||((Array.isArray(data.slots)&&data.skins&&!Array.isArray(data.skins)&&data.animations)?'2.1':null);
    return {file,data,version,notes:[]};
  }
  const bytes=await fs.readFile(file),version=binaryHeaderVersion(bytes);
  if(!version){
    const dir=path.dirname(file),stem=path.basename(file,path.extname(file)).toLowerCase();
    const sibling=(await fs.readdir(dir)).find(name=>/\.json$/i.test(name)&&path.basename(name,path.extname(name)).toLowerCase()===stem);
    if(sibling){const result=await recoveryInput(path.join(dir,sibling));return {...result,notes:[`The binary has a custom or unknown version header. Recovered from its matching JSON: ${sibling}.`,...result.notes]};}
    throw Error('This binary has a custom or unknown Spine version header. Choose a matching JSON export to create a working copy.');
  }
  const series=version.match(/^\d+\.\d+/)[0];
  return {file,version,data:Number(series)<3.6?decodeLegacy(bytes,series):null,notes:[]};
}
function recoveryEditorVersion(version,installed=[]){
  if(!/^\d+\.\d+(?:\.\d+)?(?:-beta)?$/.test(version||''))throw Error('The export has no identifiable Spine version.');
  if(compareVersions(version,'3.6.0')<0)return installed.filter(v=>/^3\.8\.\d+$/.test(v)).sort(compareVersions).at(-1)||'3.8.99';
  if(version.split('.').length===2)return installed.filter(v=>new RegExp('^'+version.replace('.','\\.')+'\\.\\d+$').test(v)).sort(compareVersions).at(-1)||version+'.xx';
  return version;
}
async function freshImageSubfolder(images,requested){
  requested=validateImageFolder(requested);
  const parent=path.posix.dirname(requested),base=path.posix.basename(requested);
  for(let n=1;;n++){
    const candidate=n===1?requested:(parent==='.'?'':parent+'/')+base+'-'+n;
    try{await fs.lstat(resource(images,candidate));}catch(error){if(error.code==='ENOENT')return candidate;throw error;}
  }
}
async function publishToMainFolder({mainFolder,mainProject,group,projectFile,files,manifest,imageSubfolder}) {
  const root=await fs.realpath(mainFolder),createdFiles=[],createdDirs=[],destinations=new Set();
  const tasks=files.map(file=>({...file,destination:resource(root,file.to)}));
  async function prepareParent(file){
    let current=root;
    for(const part of path.relative(root,path.dirname(file)).split(path.sep).filter(Boolean)){
      current=path.join(current,part);
      try{await fs.mkdir(current);createdDirs.push(current);}catch(error){if(error.code!=='EEXIST')throw error;}
      const real=await fs.realpath(current);
      if(!within(root,real)||!(await fs.stat(current)).isDirectory())throw Error('An output asset directory leaves the Main project folder.');
    }
  }
  try{
    if(imageSubfolder){
      const folder=resource(root,'images/'+validateImageFolder(imageSubfolder));
      try{await fs.lstat(folder);throw Error('The import images subfolder now exists. Review the import again to choose a fresh folder.');}catch(error){if(error.code!=='ENOENT')throw error;}
    }
    // Check every destination before writing any assets. COPYFILE_EXCL also
    // protects against files created between this check and the actual copy.
    for(const task of tasks){
      const key=task.destination.toLowerCase();
      if(destinations.has(key))throw Error(`Duplicate imported asset path: ${task.to}`);destinations.add(key);
      if(await exists(task.destination))throw Error(`Asset already exists in Main: ${task.to}. Change the import prefix or image subfolder.`);
      await prepareParent(task.destination);
    }
    for(const task of tasks){await fs.copyFile(task.from,task.destination,require('node:fs').constants.COPYFILE_EXCL);createdFiles.push(task.destination);}
    const stem=`${safeName(path.basename(mainProject,path.extname(mainProject)))}-${group}`;
    let project,report;
    for(let n=1;;n++){
      const name=stem+(n===1?'':'-'+n);project=path.join(root,name+'.spine');report=path.join(root,name+'.import-report.json');
      if(await exists(project)||await exists(report))continue;
      try{await fs.copyFile(projectFile,project,require('node:fs').constants.COPYFILE_EXCL);createdFiles.push(project);break;}catch(error){if(error.code!=='EEXIST')throw error;}
    }
    await fs.writeFile(report,JSON.stringify({...manifest,project,outputMode:'mainFolder'},null,2),{flag:'wx'});createdFiles.push(report);
    return {project,folder:root,report};
  }catch(error){
    for(const file of createdFiles.reverse())await fs.unlink(file).catch(()=>{});
    for(const dir of createdDirs.reverse())await fs.rmdir(dir).catch(()=>{});
    throw error;
  }
}
function createImportService({root, cacheRoot=null, cliPath='C:\\Program Files\\Spine\\Spine.com', onProgress=()=>{}, run=runSpine}) {
  const sessions = new Map(), plans = new Map(), sessionCache = createSessionCache({root:cacheRoot,imageFile,imageReferences,settings:[exportSettings,packSettings]}); let queue = Promise.resolve(), pending = 0;
  function serial(fn) {
    pending++;
    const next=queue.then(fn).finally(()=>{pending--;});
    queue=next.catch(()=>{});
    return next;
  }
  function progress(text) { onProgress(text); }
  async function config(dir) {
    await fs.mkdir(dir,{recursive:true}); const file=path.join(dir,'export-settings.json');
    await fs.writeFile(file,JSON.stringify(exportSettings)); return file;
  }
  async function sourceFingerprint(s) {
    return projectFingerprint(s.project);
  }
  const get = id => { const s=sessions.get(id); if(!s)throw Error('Reopen the project; its import session has expired.'); return s; };
  function describe(s) {
    return {id:s.id,project:s.project,folder:s.folder,version:s.version,skeletons:s.skeletons.map(k=>({name:k.name,animations:Object.keys(k.data.animations||{}),bones:k.data.bones.length,skins:skinsOf(k.data).map(skin=>skin.name)})),warnings:[...s.warnings]};
  }
  async function inspect(project, settings={}, savedVersion=null) {
    if (typeof project!=='string' || !path.isAbsolute(project)) throw Error('Choose an absolute project path.');
    const folder=(await fs.stat(project)).isDirectory()?project:path.dirname(project);
    const images=await validateImagesRoot(folder);
    const names=await fs.readdir(folder), projects=names.filter(n=>/\.spine$/i.test(n));
    if (!/\.spine$/i.test(project)) {
      if (projects.length!==1) return {folder,needsProject:!projects.length,projects:projects.map(n=>path.join(folder,n)),exports:names.filter(n=>/\.(json|skel)$/i.test(n)).map(n=>path.join(folder,n))};
      project=path.join(folder,projects[0]);
    }
    const cli=settings.cliPath||cliPath;
    const saved=await sessionCache.reopen(project,sessions);
    if(saved){
      progress('Opening the saved preview…');
      Object.assign(saved,{project,folder,images,cli});sessions.set(saved.id,saved);
      return describe(saved);
    }
    const started=Date.now(), before=await sourceFingerprint({project});
    progress('Inspecting the saved Spine project…');
    const info=savedVersion?'':await run(cli,[...(settings.editorVersion?['-u',settings.editorVersion]:[]),'-i',project]);
    const version=savedVersion||info.match(/Spine version:\s*([\d.]+)/)?.[1];
    if(!version)throw Error('Spine did not report a saved project version.');
    const id=randomUUID(), dir=path.join(root,id), exported=path.join(dir,'original');
    await fs.mkdir(exported,{recursive:true});
    progress(`Reading project skeletons with Spine ${version}…`);
    const exportLog=await run(cli,['-u',version,'-i',project,'-o',exported,'-e',await config(dir)]);
    const skeletons=[];
    for(const file of (await fs.readdir(exported)).filter(n=>/\.json$/i.test(n))) {
      const data=await readJson(path.join(exported,file)); if(!Array.isArray(data.bones))continue;
      skeletons.push({name:path.basename(file,'.json'),data,file:path.join(exported,file)});
    }
    if(!skeletons.length)throw Error('The saved project did not export any skeletons.');
    const warnings=exportLog.split('\n').filter(l=>/^WARNING:|Images path not found/.test(l)&&!l.includes('Welcome data download'));
    const session={id,project,folder,images,version,dir,skeletons,cli,warnings,conversion:new Map(),preview:new Map()};
    session.fingerprint=await sourceFingerprint(session); sessions.set(id,session);
    // A project saved during its own export cannot be matched to the result.
    if(session.fingerprint===before)await sessionCache.add(session,started);
    return describe(session);
  }
  async function reconstruct(file, settings={}) {
    if(!path.isAbsolute(file)||!/\.(json|skel)$/i.test(file))throw Error('Choose a JSON or binary skeleton export.');
    const recovered=await recoveryInput(file),installed=await fs.readdir(path.join(os.homedir(),'Spine','updates')).catch(()=>[]);
    const version=recoveryEditorVersion(recovered.version,installed);
    const images=await validateImagesRoot(path.dirname(file)), dir=path.join(root,'recovered-'+randomUUID());
    await fs.mkdir(dir,{recursive:true}); await fs.cp(images,path.join(dir,'images'),{recursive:true,errorOnExist:true,force:false});
    let input=recovered.file,repairs=[...recovered.notes];
    if(recovered.data){input=path.join(dir,'recovered-input.json');const normalized=await normalizeExport(recovered.file,input,path.join(dir,'images'),recovered.data);repairs.push(...normalized.repairs);}
    if(compareVersions(recovered.version,'3.6.0')<0)repairs.push(`Legacy ${recovered.version} data reconstructed through Spine ${version}; no 2.x editor is launched.`);
    const project=path.join(dir,safeName(path.basename(file,path.extname(file)))+'.spine');
    progress(`Reconstructing a working project with Spine ${version}…`);
    await run(settings.cliPath||cliPath,['-u',version,'-i',input,'-o',project,'-r',path.basename(project,'.spine')]);
    if(!await exists(project))throw Error('Spine did not create the working project. Check that the selected editor supports command-line import.');
    await fs.writeFile(path.join(dir,'RECOVERY.txt'),'Reconstructed from '+file+'\nThe original files were not changed. Exported data may omit editor-only information.\n'+repairs.join('\n'));
    // Older editors open their GUI for an input-only invocation. We know the
    // version just used to save this project, so inspect it by exporting directly.
    const result=await inspect(project,settings,version);result.warnings.push(...repairs);return result;
  }
  async function converted(session, version) {
    if(compareVersions(session.version,version)>0)throw Error(`Import ${session.version} is newer than Main ${version}. Downgrading is not supported.`);
    if(compareVersions(session.version,version)===0)return session.skeletons;
    if(session.conversion.has(version))return session.conversion.get(version);
    const dir=path.join(session.dir,'converted-'+safeName(version)); await fs.mkdir(dir,{recursive:true});
    progress(`Upgrading the Import project with Spine ${version}…`);
    await run(session.cli,['-u',version,'-i',session.project,'-o',dir,'-e',await config(session.dir)]);
    const list=[];
    for(const file of (await fs.readdir(dir)).filter(n=>/\.json$/i.test(n))) { const data=await readJson(path.join(dir,file)); if(data.bones)list.push({name:path.basename(file,'.json'),file:path.join(dir,file),data}); }
    session.conversion.set(version,list); return list;
  }
  async function preview(id,skeletonName) {
    const s=get(id), skeleton=s.skeletons.find(x=>x.name===skeletonName); if(!skeleton)throw Error('Choose a skeleton.');
    if(s.preview.has(skeletonName))return s.preview.get(skeletonName);
    const dir=path.join(s.dir,'preview-'+safeName(skeletonName)), img=path.join(dir,'images'); await fs.mkdir(img,{recursive:true});
    const refs=imageReferences(skeleton.data);
    for(const name of refs) { const src=await imageFile(s.images,name), dst=resource(img,name+path.extname(src)); await fs.mkdir(path.dirname(dst),{recursive:true}); await fs.copyFile(src,dst); }
    const json=path.join(dir,'preview.json'), settings=path.join(dir,'pack.json');
    await fs.writeFile(json,JSON.stringify(skeleton.data)); await fs.writeFile(settings,JSON.stringify(packSettings));
    progress('Preparing the project preview…');
    if(refs.size)await run(s.cli,['-u',s.version,'-i',img,'-o',dir,'-n','preview','-p',settings]);
    else await fs.writeFile(path.join(dir,'preview.atlas'),'');
    const result={skeletonPath:json,atlasPath:path.join(dir,'preview.atlas'),version:s.version}; s.preview.set(skeletonName,result); await sessionCache.addPreview(s,skeletonName); return result;
  }
  async function plan(options) {
    const main=get(options.mainId), source=get(options.importId);
    if(options.useImageFolder===false)throw Error('Imported images require a named subfolder.');
    const requestedImageFolder=validateImageFolder(options.imageFolder);
    const imageFolder=await freshImageSubfolder(main.images,requestedImageFolder);
    options={...options,appendToMain:options.appendToMain!==false,useImageFolder:true,imageFolder};
    if(path.resolve(main.folder).toLowerCase()===path.resolve(source.folder).toLowerCase())throw Error('Main and Import must be in separate folders.');
    if(await sourceFingerprint(main)!==main.fingerprint||await sourceFingerprint(source)!==source.fingerprint)throw Error('A project changed on disk. Reopen it before importing.');
    const target=main.skeletons.find(s=>s.name===options.mainSkeleton), inputs=await converted(source,main.version), input=inputs.find(s=>s.name===options.importSkeleton);
    if(!target||!input)throw Error('Choose a skeleton in both projects.');
    const merged=buildMerge(target.data,input.data,options);
    const copies=[];
    for(const file of merged.files) { const from=await imageFile(source.images,file.source); copies.push({...file,from,to:file.destination+path.extname(from).toLowerCase()}); }
    // Resolve Main images up front. Their source bytes and existing paths stay
    // intact; only Import attachments and physical filenames are renamed.
    const mainImages=[], missingExisting=[];
    for(const sk of main.skeletons) {
      const refs=new Set(skinsOf(sk.data).flatMap(skin=>Object.values(skin.attachments||{}).flatMap(as=>Object.entries(as).flatMap(([k,a])=>imagePaths(k,a)))));
      for(const name of refs) {
        try { mainImages.push({skeleton:sk.name,name,from:await imageFile(main.images,name)}); }
        catch(error) { if(sk.name===options.mainSkeleton)throw error; missingExisting.push({skeleton:sk.name,image:name}); }
      }
    }
    const destinations=new Set(mainImages.map(f=>(f.name+path.extname(f.from)).toLowerCase()));
    for(const file of copies) { if(destinations.has(file.to.toLowerCase()))throw Error(`Image filename collision: ${file.to}`); destinations.add(file.to.toLowerCase()); }
    if(options.appendToMain===true)for(const file of copies)if(await exists(resource(main.images,file.to)))throw Error(`Asset already exists in Main: images/${file.to}. Change the import prefix or image subfolder.`);
    const audioCopies=[];
    for(const f of merged.audio) { const from=resource(path.join(source.folder,'audio'),f.source);await fs.access(from);audioCopies.push({from,to:f.destination,imported:true}); }
    for(const sk of main.skeletons)for(const event of Object.values(sk.data.events||{}))if(event.audio){
      const from=resource(path.join(main.folder,'audio'),event.audio);
      if(await exists(from))audioCopies.push({from,to:event.audio,imported:false});
      else if(sk.name===options.mainSkeleton)throw Error(`Missing audio: ${event.audio}`);
    }
    const snapshots=[];
    for(const file of new Set([...copies.map(f=>f.from),...mainImages.map(f=>f.from),...audioCopies.map(f=>f.from)])) {const stat=await fs.stat(file);snapshots.push({file,size:stat.size,mtime:stat.mtimeMs});}
    const id=randomUUID(); plans.set(id,{id,options:cloneOptions(options),main,source,merged,copies,mainImages,missingExisting,audioCopies,snapshots});
    const sequenceGroups=merged.sequenceGroups.map(group=>({...group,frames:group.frames.map(frame=>({...frame,extension:path.extname(copies[frame.fileIndex].from).toLowerCase()}))}));
    return {id,appendToMain:options.appendToMain===true,mainFolder:main.folder,group:merged.group,groups:merged.groups,prefix:merged.prefix,imageFolder:merged.imageFolder,createSkins:merged.createSkins,previewSkin:merged.previewSkin,sourceSkin:merged.sourceSkin,animationName:merged.animationName,animationNames:merged.animationNames,animations:merged.animations,rows:merged.rows,sequenceRenames:merged.sequenceRenames,sequenceGroups,stats:merged.stats,skins:merged.skinNames,warnings:[...(imageFolder!==requestedImageFolder?[`images/${requestedImageFolder}/ exists; this import will use images/${imageFolder}/.`]:[]),...(merged.createSkins?[`In Spine, select skin ${merged.previewSkin} to display the imported artwork.`]:[]),...(missingExisting.length?[`${missingExisting.length} existing image references in other Main skeletons are missing. Their skeleton data will be preserved; those images remain unavailable.`]:[]),'The new project is rebuilt from Spine exports with nonessential data enabled. Editor-only information absent from exports cannot be retained.']};
  }
  function appendsToMain(planId){const p=plans.get(planId);if(!p)throw Error('Review the import again before saving.');return p.options.appendToMain===true;}
  async function execute(planId,parent) {
    const p=plans.get(planId); if(!p)throw Error('Review the import again before saving.');
    const append=p.options.appendToMain===true;
    if(append){parent=path.join(root,'verified-output');await fs.mkdir(parent,{recursive:true});}
    if(!path.isAbsolute(parent))throw Error('Choose an absolute output folder.');
    const realParent=await fs.realpath(parent);
    for(const source of [p.main.folder,p.source.folder]) { const real=await fs.realpath(source); if(within(real,realParent))throw Error('Choose an output folder outside both source project folders.'); }
    if(await sourceFingerprint(p.main)!==p.main.fingerprint||await sourceFingerprint(p.source)!==p.source.fingerprint)throw Error('A source project changed. Review the import again.');
    for(const file of p.snapshots) {const stat=await fs.stat(file.file);if(stat.size!==file.size||stat.mtimeMs!==file.mtime)throw Error('An image or audio file changed. Review the import again.');}
    const dir=path.join(realParent,`Spine-Import-${p.merged.group}-${randomUUID().slice(0,8)}`), images=path.join(dir,'images'), dataDir=path.join(dir,'data');
    await fs.mkdir(dir); await fs.mkdir(images); await fs.mkdir(dataDir);
    try {
      progress('Copying the required images…');
      for(const file of p.mainImages) { const dst=resource(images,file.name+path.extname(file.from)); await fs.mkdir(path.dirname(dst),{recursive:true}); if(!await exists(dst))await fs.copyFile(file.from,dst); }
      for(const file of p.copies) { const dst=resource(images,file.to); await fs.mkdir(path.dirname(dst),{recursive:true}); await fs.copyFile(file.from,dst,require('node:fs').constants.COPYFILE_EXCL); }
      for(const file of p.audioCopies) {const dst=resource(path.join(dir,'audio'),file.to);await fs.mkdir(path.dirname(dst),{recursive:true});if(!await exists(dst))await fs.copyFile(file.from,dst);}
      const inputs=[];
      for(const sk of p.main.skeletons) {
        const data=structuredClone(sk.name===p.options.mainSkeleton?p.merged.data:sk.data);
        data.skeleton.images='../images/';
        if(Object.values(data.events||{}).some(e=>e.audio))data.skeleton.audio='../audio/';
        const file=path.join(dataDir,safeName(sk.name)+'.json'); await fs.writeFile(file,JSON.stringify(data,null,2)); inputs.push({name:sk.name,file});
      }
      const project=path.join(dir,'Merged.spine');
      progress('Saving the merged native Spine project…');
      const args=['-u',p.main.version]; for(const sk of inputs)args.push('-i',sk.file,'-o',project,'-r',sk.name);
      await run(p.main.cli,args);
      // JSON images paths were relative to data/, but .spine is one level up.
      // Import uses the JSON's directory to resolve this path; a fresh export
      // verifies the saved project rather than assuming the CLI succeeded.
      const verify=path.join(dir,'verification'); await fs.mkdir(verify);
      await run(p.main.cli,['-u',p.main.version,'-i',project,'-o',verify,'-e',await config(p.main.dir)]);
      const selected=await readJson(path.join(verify,safeName(p.options.mainSkeleton)+'.json'));
      if(!selected.bones.some(b=>b.name===p.merged.group)||!p.merged.animationNames.every(name=>ownAnimation(selected,name)))throw Error('Saved project verification failed.');
      const boneVerification=verifySavedBones(p.merged.data,selected,p.merged.groups);
      const verifiedAnimations=p.merged.animationNames.map(name=>({name,...verifySavedAttachmentKeys(p.merged.data,selected,name,p.merged.groups,p.merged.previewSkin)}));
      const attachmentVerification={totalKeys:verifiedAnimations.reduce((sum,a)=>sum+a.totalKeys,0),namedKeys:verifiedAnimations.reduce((sum,a)=>sum+a.namedKeys,0),animations:verifiedAnimations};
      const manifest={version:1,main:p.main.project,import:p.source.project,skeleton:p.options.mainSkeleton,importSkeleton:p.options.importSkeleton,animation:p.options.animation,newAnimation:p.merged.animationName,group:p.merged.group,groups:p.merged.groups,prefix:p.merged.prefix,imageFolder:p.merged.imageFolder,createSkins:p.merged.createSkins,sourceSkin:p.merged.sourceSkin,sequenceRenames:p.merged.sequenceRenames,offsetX:1000,stats:p.merged.stats,mapping:p.merged.rows,images:[],missingExistingImages:p.missingExisting,note:'Rebuilt using official Spine JSON import/export. Original source projects are unchanged.'};
      for(const f of p.copies)manifest.images.push({source:f.from,destination:f.to,sha256:createHash('sha256').update(await fs.readFile(f.from)).digest('hex')});
      manifest.attachmentVerification=attachmentVerification;
      manifest.boneVerification=boneVerification;
      manifest.animations=p.merged.animations;
      manifest.sourceAnimations=p.merged.animations.map(a=>a.source);
      manifest.newAnimations=p.merged.animationNames;
      manifest.previewSkin=p.merged.previewSkin;
      manifest.outputMode=append?'mainFolder':'newFolder';
      await fs.writeFile(path.join(dir,'import-report.json'),JSON.stringify(manifest,null,2));
      let destination={project,folder:dir,report:path.join(dir,'import-report.json')};
      if(append){
        if(await sourceFingerprint(p.main)!==p.main.fingerprint||await sourceFingerprint(p.source)!==p.source.fingerprint)throw Error('A source project changed while saving. Review the import again.');
        for(const file of p.snapshots){const stat=await fs.stat(file.file);if(stat.size!==file.size||stat.mtimeMs!==file.mtime)throw Error('An image or audio file changed while saving. Review the import again.');}
        progress('Appending the verified project and new assets to Main…');
        const files=p.copies.map(f=>({from:resource(images,f.to),to:'images/'+f.to}));
        const audio=new Map();for(const file of p.audioCopies.filter(f=>f.imported))audio.set(file.to,{from:resource(path.join(dir,'audio'),file.to),to:'audio/'+file.to});
        files.push(...audio.values());
        destination=await publishToMainFolder({mainFolder:p.main.folder,mainProject:p.main.project,group:p.merged.group,projectFile:project,files,manifest,imageSubfolder:p.merged.imageFolder});
      }
      plans.delete(planId); return {...destination,appendToMain:append,animationName:p.merged.animationName,animationNames:p.merged.animationNames,group:p.merged.group,groups:p.merged.groups,previewSkin:p.merged.previewSkin,stats:p.merged.stats};
    } catch(error) { await fs.writeFile(path.join(dir,'IMPORT-FAILED.txt'),error.message).catch(()=>{}); throw Error(`Import failed; diagnostic files are in ${dir}. ${error.message}`); }
  }
  async function previewPlan(id) {
    const p=plans.get(id); if(!p)throw Error('Review the import again.');
    if(p.preview)return p.preview;
    const dir=path.join(p.main.dir,'merged-'+id), images=path.join(dir,'images'); await fs.mkdir(images,{recursive:true});
    for(const f of p.mainImages.filter(f=>f.skeleton===p.options.mainSkeleton)) { const dst=resource(images,f.name+path.extname(f.from)); await fs.mkdir(path.dirname(dst),{recursive:true}); await fs.copyFile(f.from,dst); }
    for(const f of p.copies){const dst=resource(images,f.to);await fs.mkdir(path.dirname(dst),{recursive:true});await fs.copyFile(f.from,dst);}
    const json=path.join(dir,'merged.json'), settings=path.join(dir,'pack.json');
    await fs.writeFile(json,JSON.stringify(p.merged.data)); await fs.writeFile(settings,JSON.stringify(packSettings));
    progress('Packing images for the combined preview…');
    await run(p.main.cli,['-u',p.main.version,'-i',images,'-o',dir,'-n','merged','-p',settings]);
    p.preview={skeletonPath:json,atlasPath:path.join(dir,'merged.atlas'),version:p.main.version,animation:p.merged.animationName,animations:p.merged.animationNames}; return p.preview;
  }
  return {isBusy:()=>pending>0, sourceProjects:()=>Array.from(sessions.values(), s=>s.project),
    inspect:(...a)=>serial(()=>inspect(...a)),reconstruct:(...a)=>serial(()=>reconstruct(...a)),preview:(...a)=>serial(()=>preview(...a)),plan:(...a)=>serial(()=>plan(...a)),previewPlan:(...a)=>serial(()=>previewPlan(...a)),appendsToMain,execute:(...a)=>serial(()=>execute(...a))};
}
const cloneOptions = o => structuredClone(o);
const ownAnimation=(data,name)=>Object.prototype.hasOwnProperty.call(data.animations||{},name);
module.exports={createImportService,runSpine,normalizeExport,imageFile,resource,exportSettings,packSettings,publishToMainFolder,freshImageSubfolder,binaryHeaderVersion,recoveryInput,recoveryEditorVersion};
