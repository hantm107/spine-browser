const chooseFolderBtn = document.getElementById('chooseFolderBtn');
const searchInput = document.getElementById('searchInput');
const hideSkelCheckbox = document.getElementById('hideSkelCheckbox');
const projectList = document.getElementById('projectList');
const summary = document.getElementById('summary');
const openExplorerBtn = document.getElementById('openExplorerBtn');
const openSpineBtn = document.getElementById('openSpineBtn');
const detailName = document.getElementById('detailName');
const detailFolder = document.getElementById('detailFolder');
const detailFile = document.getElementById('detailFile');
const detailSize = document.getElementById('detailSize');
const projectHeader = document.getElementById('projectHeader');
const previewTitle = document.getElementById('previewTitle');
const previewText = document.getElementById('previewText');
const playerHost = document.getElementById('playerHost');
document.getElementById('importWorkspaceBtn').onclick=()=>window.spineApi.openImportWorkspace();

let workspace = {};
let databaseBusy=false;
async function manageDatabase(action){
  if(databaseBusy)return;
  const message=document.getElementById('databaseMessage');message.hidden=false;
  if(chooseFolderBtn.disabled||appendPending.size){message.textContent='Wait for the folder scan or Append update to finish, then try again.';return;}
  rememberBrowseLocation();saveWorkspace();cancelNavigation();
  databaseBusy=true;document.querySelector('.app').inert=true;message.textContent=action==='export'?'Exporting library…':'Restoring library…';
  let restored=false;
  try{
    const storage={workspaceV1:JSON.stringify(workspace),hideSkelFiles:String(hideSkelCheckbox.checked),spineImportSettings:localStorage.getItem('spineImportSettings')};
    const result=await window.spineApi[action==='export'?'exportDatabase':'restoreDatabase'](storage);
    if(result&&action==='restore'){restored=true;window.location.reload();return;}
    message.textContent=result?`Library exported to ${result.filePath}`:'Backup operation canceled.';
  }catch(error){message.textContent=describeError(error);}
  finally{if(!restored){databaseBusy=false;document.querySelector('.app').inert=false;saveWorkspace();}}
}
document.getElementById('exportDatabaseBtn').onclick=()=>manageDatabase('export');
document.getElementById('restoreDatabaseBtn').onclick=()=>manageDatabase('restore');
let appendBookmarks={},appendRefresh=0;
const appendIdsByPath = new Map();
const appendPending=new Set();
const assetPathKey=file=>/^[a-z]:/i.test(file||'')?file.replace(/\\/g,'/').toLowerCase():(file||'').replace(/\\/g,'/');
function appendSourcePath(project){return (project.files||[]).find(f=>/\.spine$/i.test(f.fullPath))?.fullPath||project.fullPath;}
function appendRecord(project){
  const id = appendIdsByPath.get(assetPathKey(appendSourcePath(project)));
  return id && appendBookmarks[id];
}
async function refreshAppendList(){
  const request=++appendRefresh;
  try{
    const records=await window.spineApi.getAppendList();if(request!==appendRefresh)return;
    appendBookmarks=Object.fromEntries(records.map(p=>[p.id,p]));
    appendIdsByPath.clear();
    for(const record of records)appendIdsByPath.set(assetPathKey(record.fullPath),record.id);
    renderCategories();
    if(activeCategory()==='append')refreshProjectList();else renderProjectList(filteredProjects());
  }catch(error){document.getElementById('categoryMessage').textContent='Append list: '+describeError(error);}
}
async function toggleAppend(project){
  const file=appendRecord(project)?.fullPath||appendSourcePath(project),key=assetPathKey(file);if(appendPending.has(key))return;
  appendPending.add(key);
  try{await window.spineApi.setAppendList(file,!appendRecord(project));await refreshAppendList();}
  catch(error){document.getElementById('categoryMessage').textContent='Append list: '+describeError(error);}
  finally{appendPending.delete(key);}
}
async function useAppendSource(project){
  const record=appendRecord(project)||project;
  try{await window.spineApi.openImportWorkspace(record.fullPath);}
  catch(error){document.getElementById('categoryMessage').textContent=describeError(error);}
}
try { workspace = JSON.parse(localStorage.getItem('workspaceV1') || '{}') || {}; } catch {}
workspace.favorites ||= {}; workspace.recent ||= [];
workspace.categories=Array.isArray(workspace.categories)?workspace.categories:[];
for(const category of workspace.categories)category.assets ||= {};
let favoriteRefresh = 0;
function bookmark(project) { return {...project,id:project.id,fullPath:project.fullPath,unavailable:false}; }
function favoriteProjects(records = workspace.favorites) {
  return Object.entries(records).filter(([,value])=>value).map(([id,value])=>{
    const fileName=id.split(/[\\/]/).pop();
    const saved=typeof value==='object'?value:{id,fullPath:id,fileName,name:fileName.replace(/\.[^.]+$/,''),folder:id.replace(/[\\/][^\\/]+$/,''),relativePath:id};
    return {...saved,id,folder:saved.fullPath.replace(/[\\/][^\\/]+$/,''),relativePath:saved.fullPath};
  });
}
async function refreshFavorites() {
  const request=++favoriteRefresh;
  const collections=[workspace.favorites,appendBookmarks,...workspace.categories.map(c=>c.assets)];
  const projects=[...new Map(collections.flatMap(collection=>favoriteProjects(collection)).map(p=>[p.id,p])).values()];
  const records=await Promise.all(projects.map(async project=>{
    try { return {...project,...await window.spineApi.inspectFavorite(project.fullPath),id:project.id}; }
    catch(error) {return {...project,unavailable:true,unavailableReason:describeError(error)};}
  }));
  if(request!==favoriteRefresh)return;
  for(const collection of collections)for(const record of records)if(collection[record.id])collection[record.id]=record;
  saveWorkspace();
}
let currentFolder = '', playbackControls = null, thumbnailTimer = null;
const thumbnailCache = new Map();
const projectCardCache = new Map();
const favoritesOnly = document.getElementById('favoritesOnly');
const libraryView = document.getElementById('libraryView');
const recentFolders = document.getElementById('recentFolders');
searchInput.value = workspace.search || '';
favoritesOnly.checked = !!workspace.favoritesOnly;
libraryView.value = workspace.view === 'grid' ? 'grid' : 'list';
workspace.browseLocations ||= {};
let browsingCategory = activeCategory(), categoryRequest = 0;
function rememberBrowseLocation() {
  const location = {
    folder:currentFolder, selected:(navigationProject || selectedProject)?.id || null,
    search:searchInput.value, scroll:projectList.scrollTop,
  };
  if(projectViewport.virtual){
    const list=projectList.getBoundingClientRect();
    for(const card of projectList.children){
      const rect=card.getBoundingClientRect();
      if(card.dataset.id&&rect.bottom>list.top&&rect.top<list.bottom){location.anchor={id:card.dataset.id,offset:rect.top-list.top};break;}
    }
  }
  workspace.browseLocations[browsingCategory] = location;
}
function restoreBrowseLocation(location,request) {
  if(request===categoryRequest)projectViewport.restore(location);
}
function saveWorkspace() {
  if(databaseBusy)return;
  workspace.folder=currentFolder || workspace.folder; workspace.selected=selectedProject?.id || null;
  workspace.search=searchInput.value;workspace.favoritesOnly=favoritesOnly.checked;workspace.view=libraryView.value;
  workspace.scroll=projectList.scrollTop;
  try {localStorage.setItem('workspaceV1',JSON.stringify(workspace));}catch{}
}
function renderRecentFolders(){recentFolders.replaceChildren(new Option('Recent folders',''));for(const folder of workspace.recent)recentFolders.add(new Option(folder,folder));}
renderRecentFolders();
let allProjects = [];
let selectedProject = null;
let navigationTimer, navigationProject = null;
function cancelNavigation() {
  clearTimeout(navigationTimer);
  navigationProject = null;
}
let activePlayer = null;
let previewRequest = 0;
let scanRequest = 0;
let scanWarnings = [];
let hasScannedFolder = false;

try { hideSkelCheckbox.checked = localStorage.getItem('hideSkelFiles') === 'true'; }
catch { /* Filtering still works when preference storage is unavailable. */ }

function formatFileSize(bytes) {
  if (bytes == null) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function assignPreviewText(title, message) {
  previewTitle.textContent = title;
  previewText.textContent = message;
  previewText.title = message;
}

function describeError(error) {
  const message = String(error.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const missing = message.match(/ENOENT:.*(?:open|scandir) '([^']+)'/);
  if (missing) return `A required file or folder is missing: ${missing[1]}`;
  return message;
}

function disposePlayer() {
  clearTimeout(thumbnailTimer);
  playbackControls?.dispose(); playbackControls=null;
  const previous = activePlayer;
  activePlayer = null;
  if (previous) {
    try { previous.dispose(); } catch (error) { console.error('Player cleanup failed', error); }
  }
  playerHost.replaceChildren();
}

function clearPreview() {
  previewRequest++;
  disposePlayer();
  assignPreviewText('No project selected', 'Select a project to preview its animations.');
}

function filteredProjects() {
  const value = searchInput.value.trim().toLowerCase();
  const collection=activeBookmarkMap();
  if (!collection && !value && !hideSkelCheckbox.checked) return allProjects;
  const projects=collection?favoriteProjects(collection):allProjects;
  return projects.filter(p => (!!collection || includeFileType(p)) && (!value || (p.files || [p]).some(f => (f.fileName || f.name).toLowerCase().includes(value) || (collection?f.fullPath:f.folder).toLowerCase().includes(value))));
}

function includeFileType(project) {
  return !hideSkelCheckbox.checked || !/\.skel$/i.test(project.fileName || project.fullPath);
}

function updateSummary() {
  renderCategories();
  if (!hasScannedFolder && !activeBookmarkMap()) {
    summary.textContent=chooseFolderBtn.disabled?'Scanning folder…':'No folder selected';
    return;
  }
  const count = filteredProjects().length;
  const bookmarks = activeBookmarkMap();
  const total = bookmarks ? Object.keys(bookmarks).length : allProjects.length;
  summary.textContent = (count === total ? count : count+' of '+total) + (total===1?' asset':' assets')
    + (!bookmarks && scanWarnings.length ? ' · '+scanWarnings.length+' skipped' : '');
}

function cacheThumbnail(key, uri) {
  thumbnailCache.delete(key);
  thumbnailCache.set(key, uri);
  if (thumbnailCache.size > 256) thumbnailCache.delete(thumbnailCache.keys().next().value);
}
const thumbnailObserver = new IntersectionObserver(entries=>{
  for(const entry of entries){if(!entry.isIntersecting || !entry.target.isConnected)continue;const image=entry.target;thumbnailObserver.unobserve(image);
    const key=image.dataset.thumbnailKey;
    window.spineApi.loadThumbnail(key).then(uri=>{if(uri){cacheThumbnail(key,uri);if(image.isConnected)image.src=uri;}}).catch(()=>{});
  }
},{root:projectList,rootMargin:'100px'});
async function captureThumbnail(project,player,current){
  if(!current() || !player?.canvas || document.hidden)return;
  const key=project.thumbnailKey || project.id, rect=player.canvas.getBoundingClientRect();
  if(rect.top<0 || rect.bottom>innerHeight || rect.width<1 || rect.height<1)return;
  try {const uri=await window.spineApi.captureThumbnail(key,{x:rect.x,y:rect.y,width:rect.width,height:rect.height});
    if(!current())return;cacheThumbnail(key,uri);
    for(const image of projectList.querySelectorAll('img'))if(image.dataset.thumbnailKey===key || image.closest('li')?.dataset.id===project.id)image.src=uri;
    return uri;
  }catch(error){console.warn('Thumbnail capture failed',error);}
}
function scheduleThumbnail(project,player,current){thumbnailTimer=setTimeout(()=>captureThumbnail(project,player,current),1200);}
window.captureSelectedThumbnail=async()=>{
  const request=previewRequest, project=selectedProject,player=activePlayer;if(!project || !player)return;
  player.canvas.scrollIntoView({block:'center'});
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  return captureThumbnail(project,player,()=>request===previewRequest);
};
const projectViewport = new LibraryViewport(projectList, mountCards);
function renderProjectList(projects) {
  projectViewport.setProjects(projects, libraryView.value === 'grid');
}
function compactProjectPath(project) {
  const fullPath = project.fullPath || project.folder || '';
  const parts = fullPath.split(/[\\/]+/).filter(Boolean);
  return parts.length > 3 ? `…\\${parts.slice(-3).join('\\')}` : fullPath;
}
function highlightProject() {
  const id = (navigationProject || selectedProject)?.id;
  const next = projectCardCache.get(activeCategory()+'\n'+id)?.item;
  const previous = projectList.querySelector('.selected');
  if (previous === next) return;
  previous?.classList.remove('selected');
  previous?.removeAttribute('aria-current');
  if (next?.isConnected) {
    next.classList.add('selected');
    next.setAttribute('aria-current','true');
  }
}
function mountCards(projects, start, refresh = true) {
  const cards = [], collection = activeCategory();
  const customCategory = workspace.categories.some(c => c.id === collection);
  for (const project of projects) {
    const cacheKey=collection+'\n'+project.id;
    let cached=projectCardCache.get(cacheKey),item=cached?.item;
    if (!refresh && item?.isConnected) {
      // Scrolling alone cannot change the contents or position of an overlapping card.
      projectCardCache.delete(cacheKey);
      projectCardCache.set(cacheKey,cached);
      cards.push(item);
      continue;
    }
    const revision=JSON.stringify([project,!!workspace.favorites[project.id],!!appendRecord(project),workspace.categories.filter(c=>c.assets[project.id]).map(c=>[c.id,c.name,c.color])]);
    if(!cached||cached.revision!==revision){
    item = document.createElement('li');
    item.className = 'project-item';
    item.dataset.id = project.id;
    const name = document.createElement('div'), folder = document.createElement('div');
    name.className = 'project-name'; folder.className = 'project-folder';
    name.textContent = project.fileName || project.name;name.title=name.textContent;
    const directory=document.createElement('span');
    const path=document.createElement('bdi');
    path.textContent=compactProjectPath(project);
    directory.append(path);
    directory.className='directory';
    folder.append(directory);
    folder.title = project.fullPath || project.folder;
    if(project.unavailable){const unavailable=document.createElement('span');unavailable.className='unavailable';unavailable.textContent='Unavailable - '+(project.unavailableReason || 'File missing');folder.append(unavailable);}
    const image = document.createElement('img');
    image.className='asset-thumbnail';
    image.alt='';
    image.loading='lazy';
    const text=document.createElement('div');text.className='asset-text';text.append(name,folder);
    const formats=document.createElement('small');formats.textContent=(project.files || [project]).map(f=>f.fileName?.split('.').pop()).filter(Boolean).join(' - ');text.append(formats,assetCategoryTags(project));
    const favorite=document.createElement('button');favorite.className='favorite-button';favorite.append(uiIcon('favorites'));favorite.title='Toggle favorite';favorite.setAttribute('aria-label','Favorite '+project.name);favorite.setAttribute('aria-pressed',String(!!workspace.favorites[project.id]));
    favorite.onclick=event=>{event.stopPropagation();if(workspace.favorites[project.id])delete workspace.favorites[project.id];else workspace.favorites[project.id]=bookmark(project);saveWorkspace();refreshProjectList();};
    const actions=document.createElement('div');actions.className='asset-bookmark-actions';
    const tags=document.createElement('button');tags.className='edit-asset-tags';tags.classList.toggle('has-categories',workspace.categories.some(c=>c.assets[project.id]));tags.append(uiIcon('tag'));tags.title='Assign categories';tags.setAttribute('aria-label','Assign categories to '+project.name);tags.onclick=event=>{event.stopPropagation();editAssetCategories(project);};
    const appended=!!appendRecord(project),append=document.createElement('button');append.className='append-list-button';append.append(uiIcon('append'));append.title=appended?'Remove from Append list':'Add to Append list';append.setAttribute('aria-label',(appended?'Remove from':'Add to')+' Append list: '+project.name);append.setAttribute('aria-pressed',String(appended));
    append.onclick=event=>{event.stopPropagation();toggleAppend(project);};
    actions.append(favorite,append,tags);
    if(activeCategory()==='append'){
      const use=document.createElement('button');use.className='use-append-source';use.textContent='Import animation';use.disabled=!!project.unavailable||project.imagesAvailable===false;use.title=project.imagesAvailable===false?'This source needs an images folder beside its project.':'Open this source in the Import workspace';use.onclick=event=>{event.stopPropagation();useAppendSource(project);};actions.append(use);
    }
    const thumbnailBox=document.createElement('div');
    thumbnailBox.className='thumbnail-box';
    thumbnailBox.append(image);
    item.append(thumbnailBox,text,actions);
    if (customCategory) {
      const pin = document.getElementById('locateProjectTemplate').content.firstElementChild.cloneNode(true);
      pin.onclick = event => {
        event.stopPropagation();
        locateInAllAssets(project);
      };
      item.append(pin);
    }
    item.addEventListener('click', () => { selectProject(project, true); projectList.focus({preventScroll:true}); });
    cached={revision,item};
    }
    const highlighted = (navigationProject || selectedProject)?.id === project.id;
    item.classList.toggle('selected',highlighted);
    if(highlighted)item.setAttribute('aria-current','true');else item.removeAttribute('aria-current');
    const thumbnail=item.querySelector('img'),key=project.thumbnailKey||project.id,uri=thumbnailCache.get(key);
    if(uri){if(thumbnail.getAttribute('src')!==uri)thumbnail.src=uri;}
    else if (!item.isConnected && !thumbnail.hasAttribute('src')) {thumbnail.dataset.thumbnailKey=key;thumbnailObserver.observe(thumbnail);}
    item.setAttribute('aria-posinset',start+cards.length+1);
    item.setAttribute('aria-setsize',projectViewport.projects.length);
    projectCardCache.delete(cacheKey);projectCardCache.set(cacheKey,cached);
    cards.push(item);
  }
  if (!projects.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-library';
    if (activeBookmarkMap()) {
      if (searchInput.value.trim()) empty.textContent='No matching bookmarks';
      else if (collection==='append') empty.textContent='Use the stack icon on a project to add it to the Append list.';
      else if (collection==='favorites') empty.textContent='Use the star on a project to add it to Favorites.';
      else empty.textContent='Use the tag icon on a project to add it to this category.';
    } else if (chooseFolderBtn.disabled && !hasScannedFolder) {
      empty.textContent='Scanning folder…';
    } else if (!hasScannedFolder) {
      const open=document.createElement('button');
      open.className='primary';
      open.textContent='Choose folder';
      open.onclick=()=>chooseFolder();
      empty.append('Browse Spine projects from a local folder.',open);
    } else {
      empty.textContent=allProjects.length?'No matching files':'No Spine files found';
    }
    empty.prepend(uiIcon('folder'));
    cards.push(empty);
  }
  // Keep overlapping rows in place so focus, button presses and images survive scrolling.
  const keep = new Set(cards);
  for (const item of [...projectList.children]) {
    if (keep.has(item)) continue;
    const image = item.querySelector('img');
    if (image) thumbnailObserver.unobserve(image);
    item.remove();
  }
  cards.forEach((card,i)=>{
    const existing = projectList.children[i];
    if (card !== existing) projectList.insertBefore(card,existing || null);
  });
  while(projectCardCache.size>Math.max(160,cards.length))projectCardCache.delete(projectCardCache.keys().next().value);
}

function updateDetailPanel(project) {
  detailName.textContent = project?.name || '-';
  detailFolder.textContent = project?.folder || '-';
  detailFile.textContent = project?.fileName || '-';
  detailSize.textContent = project ? formatFileSize(project.size) : '-';
  const related=document.getElementById('relatedFileList');related.replaceChildren();
  for(const file of project?.files || (project?[project]:[])){
    const button=document.createElement('button');button.textContent=file.fileName;button.className='quiet';
    button.onclick=()=>selectProject({...project,...file,id:project.id,files:project.files,thumbnailKey:project.thumbnailKey});related.append(button);
  }
  const heading = document.createElement('h1'), description = document.createElement('p');
  heading.textContent = project?.name || 'Preview';
  heading.title = heading.textContent;
  document.getElementById('relatedFiles').hidden = !project;
  description.textContent = project?.relativePath || '';
  description.hidden = !project;
  document.querySelector('.actions').hidden = !project;
  description.title = project?.fullPath || description.textContent;
  projectHeader.replaceChildren(heading, description);
  openExplorerBtn.disabled = !project;
  openSpineBtn.disabled = !project;
}

// Exports can contain timed clips that never show an image. Sample a separate
// skeleton so the check cannot disturb playback. Works with every bundled runtime.
function showsArtwork(player, name, runtime) {
  const source = player.skeleton;
  const skeleton = new runtime.Skeleton(source.data);
  if (source.skin) skeleton.setSkin(source.skin);
  const state = new runtime.AnimationState(player.animationState.data);
  state.setAnimation(0, name, true);
  const track = state.getCurrent?.(0) || state.getTrack?.(0) || state.tracks[0];
  const samples = 20;
  for (let i = 0; i < samples; i++) {
    track['trackTime' in track ? 'trackTime' : 'time'] = track.animation.duration * (i + 0.5) / samples;
    if (skeleton.setupPose) skeleton.setupPose();
    else skeleton.setToSetupPose();
    state.apply(skeleton);
    const visible = skeleton.slots.some(slot => {
      const pose = slot.pose || slot, attachment = pose.attachment;
      // Clipping, paths, points and bounding boxes have no texture coordinates.
      return attachment && (attachment.uvs || attachment.regionUVs || attachment.region || attachment.sequence)
        && (pose.color?.a ?? pose.a ?? 1) > 0 && (attachment.color?.a ?? attachment.a ?? 1) > 0;
    });
    if (visible) return true;
  }
  return false;
}

function chooseAnimationName(names, animations = [], player = null, runtime = null) {
  const animated = new Set(animations.filter(animation=>animation.duration>0).map(animation=>animation.name));
  if(animated.size)names=names.filter(name=>animated.has(name));
  const preferred = ['idle', 'run', 'walk', 'attack', 'jump', 'dance', 'skill', 'hit']
    .map(key => names.find(name => name.toLowerCase() === key)).filter(Boolean);
  const candidates = [...new Set([...preferred, ...names])];
  return (player && candidates.find(name => showsArtwork(player, name, runtime))) || candidates[0] || null;
}

async function setupPreview(project) {
  if (!project) { clearPreview(); return; }
  const request = ++previewRequest;
  const current = () => request === previewRequest;
  disposePlayer();
  const bookmarkCollection=activeBookmarkMap();
  if(bookmarkCollection?.[project.id]) {
    const record=await window.spineApi.inspectFavorite(project.fullPath);
    if(!current())return;
    if(record.unavailable){bookmarkCollection[project.id]={...project,...record,id:project.id};saveWorkspace();renderProjectList(filteredProjects());assignPreviewText(favoritesOnly.checked?'Favorite unavailable':'Category asset unavailable',`${record.unavailableReason} ${project.fullPath}`);return;}
  }
  assignPreviewText(project.name, 'Loading animation…');
  const failed = message => {
    if (!current()) return;
    disposePlayer();
    assignPreviewText('Preview failed', message);
  };
  try {
    const assets = await window.spineApi.resolveSpineAssets(project.fullPath);
    if (!current()) return;
    if (!assets.skeletonPath || !assets.atlasPath) {
      assignPreviewText(project.isDirectSpineFile ? 'Spine editor project' : 'No matching atlas',
        `${assets.reason || 'No matching export was found.'} ${project.isDirectSpineFile ? 'Open this project in Spine, or add its exported skeleton and atlas for playback.' : 'Place the matching atlas beside this export.'}`);
      return;
    }
    const preview = await window.SpinePreviewAssets.load(assets, current);
    if (!current() || !preview) return;
    const { version, runtime, options } = preview;
    if (version.mismatch) {
      assignPreviewText('Unsupported Spine version', `${version.fileVersion ? `This export uses Spine ${version.fileVersion}.` : 'The export version could not be identified.'} Supported versions: ${version.supportedVersions.join(', ')}.`);
      return;
    }
    let playerOptions;
    const success = (player, name) => {
      if (!current()) return;
      let animation = name || chooseAnimationName(player.skeleton.data.animations.map(a => a.name),player.skeleton.data.animations,player,runtime);
      if (version.kind === 'player' && animation) {
        playerOptions.animation = animation;
        player.setAnimation(animation, true);
        player.play();
      }
      playbackControls?.dispose();
      const displayVersion = version.inferredLegacy ? '2.x (unversioned JSON; 2.1 compatibility)' : version.fileVersion;
      const exportNote = version.fileVersion === '3.8.75' ? ' · Legacy export: best-effort preview' : '';
      const fallbackNote=assets.fallbackReason?' · '+assets.fallbackReason:'';
      playbackControls=window.attachPlaybackControls(player,project,workspace,saveWorkspace,(chosen,paused)=>{
        assignPreviewText(project.name,(paused?'Paused: ':'Playing: ')+chosen+' · Spine '+displayVersion+exportNote+fallbackNote);
      });
      animation=(player.animationState.getCurrent?.(0)||player.animationState.getTrack?.(0))?.animation.name || animation;
      scheduleThumbnail(project,player,current);
      assignPreviewText(project.name, (animation ? `Playing: ${animation} · Spine ${displayVersion}` : `Preview loaded · Spine ${displayVersion} · No animations`)+exportNote+fallbackNote);
    };
    const error = (_player, message) => {
      // Runtime callbacks can occur within their render loop; clean up after that stack returns.
      queueMicrotask(() => failed(message));
    };
    if (version.kind === 'legacy') {
      const player = new window.LegacySpinePlayer(playerHost, { ...options,
        premultipliedAlpha: true, chooseAnimation: chooseAnimationName, success, error });
      activePlayer = player;
      await player.ready;
    } else {
      playerOptions = { ...options,
        showControls: false, showLoading: true, backgroundColor: '#0d0d0d', alpha: false, premultipliedAlpha: true, defaultMix: 0.2,
        success: player => success(player), error };
      activePlayer = window.SpinePreviewAssets.createPlayer(runtime, playerHost, playerOptions);
    }
  } catch (error) {
    if (current()) { console.error(error); failed(describeError(error)); }
  }
}

async function selectProject(project, keepList = false) {
  cancelNavigation();
  selectedProject = project;
  saveWorkspace();
  updateDetailPanel(project);
  if (keepList) highlightProject();
  else renderProjectList(filteredProjects());
  await setupPreview(project);
}

function setScannedFolder(folder, { projects, warnings }) {
  currentFolder=folder;
  workspace.recent=[folder,...workspace.recent.filter(f=>f!==folder)].slice(0,10);renderRecentFolders();
  allProjects = projects;
  for(const collection of [workspace.favorites,...workspace.categories.map(c=>c.assets)])for(const project of projects)if(collection[project.id])collection[project.id]=bookmark(project);
  scanWarnings = warnings;
  summary.title = warnings.map(w => `${w.path}: ${w.message}`).join('\n');
}

async function chooseFolder(folderOverride) {
  const restoreSelection=workspace.selected, restoreScroll=workspace.scroll || 0;
  const restoreLocation=workspace.browseLocations[browsingCategory],restoreCategoryRequest=categoryRequest;
  const request = ++scanRequest;
  chooseFolderBtn.disabled = true;
  try {
    const folder = typeof folderOverride === 'string' ? folderOverride : await window.spineApi.selectFolder();
    if (!folder || request !== scanRequest) return;
    summary.textContent = 'Scanning folder…';
    summary.title = '';
    hasScannedFolder = false;
    allProjects = [];
    await selectProject(null);
    const library = await window.spineApi.scanLibrary(folder);
    if (request !== scanRequest) return;
    setScannedFolder(folder, library);
    await refreshFavorites();
    if(request!==scanRequest)return;
    hasScannedFolder = true;
    updateSummary();
    await selectProject(filteredProjects().find(p=>p.id===restoreSelection) || filteredProjects()[0] || null);
    if(restoreCategoryRequest===categoryRequest)restoreBrowseLocation(restoreLocation?.folder===folder?restoreLocation:{scroll:restoreScroll},restoreCategoryRequest);
    saveWorkspace();
  } catch (error) {
    if (request !== scanRequest) return;
    allProjects = [];
    await selectProject(null);
    summary.textContent = 'Folder scan failed';
    assignPreviewText('Folder scan failed', describeError(error));
  } finally { if (request === scanRequest) chooseFolderBtn.disabled = false; }
}

function refreshProjectList() {
  cancelNavigation();
  updateSummary();
  const projects = filteredProjects();
  if (!projects.some(p => p.id === selectedProject?.id)) selectProject(projects[0] || null);
  else renderProjectList(projects);
}
searchInput.addEventListener('input',()=>{refreshProjectList();saveWorkspace();});
hideSkelCheckbox.addEventListener('change', () => {
  try { localStorage.setItem('hideSkelFiles', String(hideSkelCheckbox.checked)); }
  catch { /* Keep the current session's choice if saving is unavailable. */ }
  updateSummary();
  refreshProjectList();
});
chooseFolderBtn.addEventListener('click',()=>chooseFolder());
favoritesOnly.onchange=()=>selectCategory(favoritesOnly.checked?'favorites':'all');
const viewButtons = document.querySelectorAll('[data-view]');
function syncViewButtons() {
  for (const button of viewButtons) button.setAttribute('aria-pressed',String(button.dataset.view===libraryView.value));
}
for (const button of viewButtons) button.onclick=()=>{
  libraryView.value=button.dataset.view;
  libraryView.dispatchEvent(new Event('change'));
};
syncViewButtons();
libraryView.onchange=()=>{cancelNavigation();syncViewButtons();renderProjectList(filteredProjects());saveWorkspace();};
document.addEventListener('keydown',event=>{
  if (event.ctrlKey && event.key.toLowerCase()==='f' && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});
recentFolders.onchange=()=>{if(recentFolders.value)chooseFolder(recentFolders.value);};
document.getElementById('rescanBtn').onclick=()=>{if(currentFolder)chooseFolder(currentFolder);};
window.addEventListener('beforeunload',()=>{rememberBrowseLocation();saveWorkspace();});
projectList.tabIndex = 0;
projectList.setAttribute('aria-label', 'Files. Use arrow keys to browse.');
document.addEventListener('keydown', event => {
  if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (document.querySelector('dialog[open]') || target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
  if (target.closest('button,a,[role="slider"]') && !projectList.contains(target)) return;
  const { projects, columns, indices } = projectViewport;
  if (!projects.length) return;
  event.preventDefault();
  let index = indices.get((navigationProject || selectedProject)?.id);
  if (index === undefined) index = 0;
  else if (event.key === 'ArrowLeft') index = Math.max(0, index - 1);
  else if (event.key === 'ArrowRight') index = Math.min(projects.length - 1, index + 1);
  else if (event.key === 'ArrowUp' && index >= columns) index -= columns;
  else if (event.key === 'ArrowDown' && (Math.floor(index / columns) + 1) * columns < projects.length) {
    index = Math.min(projects.length - 1, index + columns);
  }
  clearTimeout(navigationTimer);
  navigationProject = projects[index];
  projectViewport.reveal(index);
  highlightProject();
  projectList.focus({preventScroll:true});
  const pending = navigationProject;
  navigationTimer = setTimeout(()=>{
    if (document.querySelector('dialog[open]') || pending.id===selectedProject?.id) { cancelNavigation();highlightProject();return; }
    if (navigationProject===pending && projectViewport.indices.has(pending.id)) selectProject(pending, true);
  },200);
});
playerHost.title = 'Drag left or right to scrub the animation. Click to pause or resume playback.';

async function openSelected(method, title, message) {
  const project = selectedProject;
  if (!project) return;
  try {
    const ok = await window.spineApi[method](project.fullPath);
    if (!ok && selectedProject === project) assignPreviewText(title, message);
  } catch (error) { if (selectedProject === project) assignPreviewText(title, describeError(error)); }
}
openExplorerBtn.addEventListener('click', () => openSelected('openInExplorer', 'Explorer issue', 'The file could not be shown in Explorer.'));
openSpineBtn.addEventListener('click', () => openSelected('openInSpine', 'Spine launch failed', 'The editor could not be launched. Check your Spine installation and file association.'));
initializeCategories();
updateDetailPanel(null);
clearPreview();
renderProjectList([]);
window.spineApi.onAppendListChanged(()=>refreshAppendList());
refreshAppendList();
if(workspace.folder)chooseFolder(workspace.folder);
else refreshFavorites().then(()=>{refreshProjectList();saveWorkspace();});
