const {app,Menu}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const scratch=process.env.SPINE_LIBRARY_TEST_DIR,root=path.resolve(__dirname,'..');
if(!scratch)throw Error('Run through tests/run-library-performance.cjs.');
app.setPath('userData',path.join(scratch,'profile'));
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const folder=path.join(scratch,'library');fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(path.join(folder,'images'));
for(let i=0;i<506;i++)fs.writeFileSync(path.join(folder,`project-${String(i).padStart(3,'0')}-long-effect-name.spine`),'raw editor project');
const checks=[];let started=false;
const deadline=setTimeout(()=>finish(Error('Large-library test timed out')),45000);
function finish(error){clearTimeout(deadline);fs.mkdirSync(path.join(root,'.temp'),{recursive:true});fs.writeFileSync(path.join(root,'.temp/library-performance-results.json'),JSON.stringify({checks,error:error?.stack},null,2));if(error)console.error(error);app.exit(error?1:0);}
app.on('browser-window-created',(_event,win)=>{
 if(started)return;started=true;win.webContents.setBackgroundThrottling(false);
 win.webContents.once('did-finish-load',()=>run(win).then(()=>finish()).catch(finish));
});
require('../src/main.js');
async function run(win){
 const evaluate=code=>win.webContents.executeJavaScript(code),wait=ms=>new Promise(r=>setTimeout(r,ms));
 const frames=()=>evaluate('(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);})()');
 const check=async(name,code,verify)=>{const result=await evaluate(code);try{verify(result);}catch(error){console.error(name,result);throw error;}checks.push({name,result});console.log('PASS '+name);};
 const until=async(code)=>{for(let i=0;i<150;i++){if(await evaluate(code))return;await wait(30);}throw Error('Timed out: '+code);};
 await evaluate(`chooseFolder(${JSON.stringify(folder)})`);await frames();
 const largeCategory=await evaluate(`(async()=>{const c=createCategory('Large collection');for(let i=0;i<20;i++)c.assets[allProjects[i].id]=bookmark(allProjects[i]);workspace.favorites[allProjects[0].id]=bookmark(allProjects[0]);await spineApi.setAppendList(allProjects[0].fullPath,true);await refreshAppendList();renderProjectList(filteredProjects());return c.id;})()`);await frames();
 const installHelpers=()=>evaluate(`window.cardAt=i=>[...projectList.children].find(c=>c.dataset.id===allProjects[i].id);
   window.topOf=i=>cardAt(i).getBoundingClientRect().top-projectList.getBoundingClientRect().top;
   window.arrow=key=>projectList.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));true`);
 await installHelpers();
 await check('selecting a visible asset preserves the mounted cards and their focus targets',`(async()=>{
   const original=[...projectList.children];
   original[2].click();
   return {same:original.every((c,i)=>projectList.children[i]===c),selected:projectList.querySelector('.selected').dataset.id===allProjects[2].id};
 })()`,r=>{assert.equal(r.same,true);assert.equal(r.selected,true);});
 for(const view of ['list','grid']){
  await evaluate(`libraryView.value=${JSON.stringify(view)};libraryView.onchange();projectList.scrollTop=0;`);await frames();
  for(const width of [980,1600]){
   win.setSize(width,850);await frames();
   await check(`${view} mounts only nearby rows at ${width}px`,`(()=>{
     const cards=[...projectList.children],box=projectList.getBoundingClientRect();
     return {total:filteredProjects().length,count:cards.length,first:cards[0].dataset.id===allProjects[0].id,
       setSize:cards[0].ariaSetSize,filled:cards.at(-1).getBoundingClientRect().bottom>=box.bottom,
       overflow:document.documentElement.scrollWidth>innerWidth};
   })()`,r=>{assert.equal(r.total,506);assert.ok(r.count>0&&r.count<75);assert.equal(r.first,true);assert.equal(r.setSize,'506');assert.equal(r.filled,true);assert.equal(r.overflow,false);});
  }
  await evaluate(`searchInput.value='project-12';searchInput.dispatchEvent(new Event('input'));`);
  await check(`${view} filtering reaches offscreen assets`,'filteredProjects().length',r=>assert.equal(r,10));
  await check(`${view} small search results remove both spacers and mount the exact matches`,
    `!projectList.classList.contains('virtualized')&&projectList.children.length===10&&[...projectList.children].every((c,i)=>c.dataset.id===allProjects[i+120].id)`,
    r=>assert.equal(r,true));
  await evaluate(`searchInput.value='';searchInput.dispatchEvent(new Event('input'));`);await frames();
  await check(`${view} scrolling covers every asset in order, with bounded card retention`,`(async()=>{
    const seen=new Set();let gaps=0,maxCards=0;
    for(let step=0;step<150;step++){
      await new Promise(requestAnimationFrame);
      const box=projectList.getBoundingClientRect(),cards=[...projectList.children];
      maxCards=Math.max(maxCards,cards.length);
      if(cards[0].getBoundingClientRect().top>box.top+1||cards.at(-1).getBoundingClientRect().bottom<box.bottom-1)gaps++;
      for(const card of cards){
        const index=Number(card.getAttribute('aria-posinset'))-1;
        if(allProjects[index]?.id!==card.dataset.id)throw Error('Wrong asset position');
        seen.add(index);
      }
      if(projectList.scrollTop+projectList.clientHeight>=projectList.scrollHeight-1)break;
      projectList.scrollTop+=Math.floor(projectList.clientHeight*.85);
    }
    return {total:seen.size,gaps,maxCards,cached:projectCardCache.size,last:!!cardAt(505),first:!!cardAt(0)};
  })()`,r=>{assert.equal(r.total,506);assert.equal(r.gaps,0);assert.ok(r.maxCards<75&&r.cached<=160);assert.ok(r.last&&!r.first);});
  await evaluate(`cardAt(505).click();projectList.scrollTop=0;`);await frames();
  await check(`${view} keyboard navigation remounts an offscreen target`,`(()=>{
    arrow('ArrowLeft');
    const card=cardAt(504),rect=card.getBoundingClientRect(),box=projectList.getBoundingClientRect();
    return card.matches('.selected')&&rect.top>=box.top-1&&rect.bottom<=box.bottom+1;
  })()`,r=>assert.equal(r,true));
  await until('selectedProject?.id===allProjects[504].id');
  await evaluate('projectList.scrollTop=projectList.scrollHeight*300/506');await frames();
  await evaluate(`cardAt(300).scrollIntoView({block:'start'});projectList.scrollTop+=17;cardAt(300).click();`);await frames();
  const saved=await evaluate(`({selected:selectedProject.id,scroll:projectList.scrollTop,top:topOf(300)})`);
  assert.ok(Math.abs(saved.top+17)<=1);
  for(const width of [980,1600]){
    win.setSize(width,850);await frames();
    await check(`${view} keeps the same visible asset after deep resize to ${width}px`, 'topOf(300)',v=>assert.ok(Math.abs(v-saved.top)<=1));
  }
  for(const category of ['favorites','append',largeCategory]){
   await evaluate(`(async()=>{await selectCategory(${JSON.stringify(category)});await selectCategory('all');})()`);await frames();
   await check(`${view} restores a large collection after ${category}`,`({selected:selectedProject.id,scroll:projectList.scrollTop,top:topOf(300)})`,r=>{assert.equal(r.selected,saved.selected);assert.ok(r.scroll>1000);assert.ok(Math.abs(r.top-saved.top)<=1,JSON.stringify({r,saved}));});
  }
  await evaluate(`selectCategory('favorites')`);
  const loaded=new Promise(resolve=>win.webContents.once('did-finish-load',resolve));win.reload();await loaded;
  await until('hasScannedFolder&&activeCategory()==="favorites"');
  await evaluate(`selectCategory('all')`);await frames();
  await installHelpers();
  await check(`${view} restores the visible asset after restarting in another collection`,`({selected:selectedProject.id,top:topOf(300)})`,r=>{assert.equal(r.selected,saved.selected);assert.ok(Math.abs(r.top-saved.top)<=1,JSON.stringify({r,saved}));});
  await evaluate(`projectList.focus();arrow('ArrowDown');`);
  await until('selectedProject?.id!==allProjects[300].id');
  await check(`${view} keyboard navigation reaches the same column in the next row`,`(()=>{
    const columns=getComputedStyle(projectList).gridTemplateColumns.split(' ').length;
    return cardAt(300+columns)?.matches('.selected') && selectedProject.id===allProjects[300+columns].id;
  })()`,r=>assert.equal(r,true));
 }
 await evaluate(`editAssetCategories(selectedProject);document.querySelector('.category-membership').click();document.querySelector('#categoryDialog .dialog-close').click();`);
 await check('cached cards update their category labels','projectList.querySelector(".selected .asset-category-tag").textContent',r=>assert.equal(r,'Large collection'));
 const tagged=await evaluate(`(()=>{
   const i=allProjects.indexOf(selectedProject);
   cardAt(i).querySelector('.favorite-button').click();
   return {i,top:topOf(i)};
 })()`);
 await evaluate('projectList.scrollTop=0');await frames();
 await check('scrolling back to the first row restores the correct Append button',
   `cardAt(0).querySelector('.append-list-button').getAttribute('aria-pressed')`,r=>assert.equal(r,'true'));
 await evaluate(`projectList.scrollTop=projectList.scrollHeight*${tagged.i}/506`);await frames();
 await check('remounted cards keep favorite state, category labels and selection',`(()=>{
   const card=cardAt(${tagged.i});
   return card.matches('.selected')&&card.querySelector('.favorite-button').getAttribute('aria-pressed')==='true'
     &&card.querySelector('.asset-category-tag').textContent==='Large collection';
 })()`,r=>assert.equal(r,true));
 for(const id of ['favorites','append','all']){
   await evaluate(`selectCategory('${id}')`);
   await check(`no location pin in ${id}`,'!!projectList.querySelector(".locate-project")',r=>assert.equal(r,false));
 }
 for(const view of ['list','grid']){
   await evaluate(`(async()=>{
     libraryView.value='${view}';libraryView.onchange();
     searchInput.value='project-12';searchInput.dispatchEvent(new Event('input'));
     await selectCategory('${largeCategory}');
     searchInput.value='long-effect';searchInput.dispatchEvent(new Event('input'));
     cardAt(19).click();arrow('ArrowRight');
   })()`);
   await check(`${view} only the highlighted category card has a visible lower-left pin`,`(()=>{
     const card=cardAt(${tagged.i}),box=card.getBoundingClientRect();
     const pins=[...projectList.querySelectorAll('.locate-project')].filter(p=>p.checkVisibility());
     const pin=pins[0],rect=pin.getBoundingClientRect();
     return pins.length===1 && card.matches('.selected') && card.contains(pin) && pin.title==='Locate in All Assets'
       && rect.left-box.left<24 && box.bottom-rect.bottom<10 && rect.top>=card.querySelector('img').getBoundingClientRect().bottom
       && pin.contains(document.elementFromPoint(rect.left+12,rect.top+12));
   })()`,r=>assert.equal(r,true));
   await evaluate('projectList.querySelector(".selected .locate-project").click()');await frames();
   await check(`${view} locate overrides the saved search and reveals the selected offscreen asset`,`(()=>{
     const card=cardAt(${tagged.i}),rect=card.getBoundingClientRect(),box=projectList.getBoundingClientRect();
     return activeCategory()==='all' && !searchInput.value && projectViewport.virtual && document.activeElement===projectList
       && selectedProject.id===card.dataset.id && card.matches('.selected') && rect.top>=box.top-1 && rect.bottom<=box.bottom+1;
   })()`,r=>assert.equal(r,true));
   await evaluate(`selectCategory('${largeCategory}')`);
   await check(`${view} returning to the category restores its selection and search`,
     `selectedProject.id===allProjects[${tagged.i}].id && searchInput.value==='long-effect'`,r=>assert.equal(r,true));
   await evaluate("selectCategory('all')");
 }
 const binary=path.join(folder,'single.skel');
 fs.writeFileSync(binary,'binary-only fixture');
 await evaluate(`(async()=>{
   await chooseFolder(currentFolder);
   const c=createCategory('Binary');
   assignCategory(c.id,allProjects.find(p=>p.fileName==='single.skel'),true);
   hideSkelCheckbox.click();
   await selectCategory(c.id);
   projectList.querySelector('.selected .locate-project').click();
 })()`);
 await check('locating a hidden binary shows it without changing the saved filter preference',
   `activeCategory()==='all' && !hideSkelCheckbox.checked && localStorage.hideSkelFiles==='true'
     && projectList.querySelector('.selected').dataset.id===${JSON.stringify(binary)}`,r=>assert.equal(r,true));
 fs.renameSync(binary,binary+'.moved');
 await evaluate(`(async()=>{
   await selectCategory(workspace.categories.at(-1).id);
   projectList.querySelector('.selected .locate-project').click();
 })()`);
 await check('locating a missing file leaves the category open and explains the problem',
   `activeCategory()===workspace.categories.at(-1).id && document.getElementById('categoryMessage').textContent.includes('moved')`,
   r=>assert.equal(r,true));
}
