const { app, BrowserWindow, dialog, ipcMain, shell, Menu, screen } = require('electron');
const { version } = require('../package.json');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { registerPreviewFiles } = require('./preview-files');
const { createHash } = require('node:crypto');
const { groupAssets } = require('./asset-groups');
const { scanDirectory, findSkeletonAssetPair } = require('./project-assets');
const {createImportService} = require('./import-service');
const {isAppPage} = require('./app-page');
// Multi-size .ico on Windows keeps the title bar and taskbar sharp; PNG elsewhere.
const APP_ICON = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const {randomUUID} = require('node:crypto');
const {createAppendListStore}=require('./append-list-store');
const {createWindowStateStore}=require('./window-state');
const {registerDatabaseBackup}=require('./database-backup-ipc');
const {createCleanupMenuAction}=require('./import-cleanup-menu');
let cleanup;
let importWindow, importService, appendList, windowState, databaseBackup, pendingAppendSource=null;

function openImportWindow(source) {
  if(databaseBackup?.isBusy() || cleanup?.isBusy())return;
  if(typeof source==='string')pendingAppendSource=source;
  if(importWindow && !importWindow.isDestroyed()) { importWindow.focus();if(pendingAppendSource)importWindow.webContents.send('import-append-source-ready');return; }
  importWindow = new BrowserWindow({title:'Animation Import — Spine Browser',icon:APP_ICON,backgroundColor:'#292b27',
    ...windowState.options('import',{width:1480,height:960,minWidth:1100,minHeight:740},screen.getPrimaryDisplay().workAreaSize),
    webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false}});
  windowState.track(importWindow,'import');
  importWindow.loadFile(path.join(__dirname,'import.html'));
  importWindow.on('closed',()=>{importWindow=null;pendingAppendSource=null;});
}

function createWindow() {
  const win = new BrowserWindow({
    icon: APP_ICON, backgroundColor:'#292b27',
    ...windowState.options('main',{width:1200,height:850,minWidth:980,minHeight:640},screen.getPrimaryDisplay().workAreaSize),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  windowState.track(win,'main');
  win.loadFile(path.join(__dirname, 'index.html'));
}

function createMenu() {
  const menu = Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { label:'Import', submenu:[
      {label:'Import animation…',click:openImportWindow},
      {type:'separator'},
      {label:'Clear obsolete import sessions…',click:cleanup.run}
    ] },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{
      label: 'About Spine Browser',
      click: (_item, window) => dialog.showMessageBox(window || BrowserWindow.getAllWindows()[0], {
        type: 'info', title: 'About Spine Browser', message: 'Spine Browser',
        detail: `Version ${version}\nAuthor: Han Tuan\n\nBrowse and preview Spine animations from local folders. Play animations across supported runtime versions, group related files, and organize assets with favorites and custom categories.`,
        buttons: ['Close'], noLink: true,
      }),
    }] },
  ]);
  Menu.setApplicationMenu(menu);
}

async function openInSpine(filePath) {
  if (!filePath) return false;
  try {
    await fs.access(filePath);
    const spineExe = 'C:\\Program Files\\Spine\\Spine.exe';
    const installed = await fs.access(spineExe).then(() => true, () => false);
    if (!installed) return (await shell.openPath(filePath)) === '';
    return await new Promise(resolve => {
      const child = spawn(spineExe, [filePath], { windowsHide: true, stdio: 'ignore' });
      child.once('error', () => resolve(false));
      child.once('spawn', () => { child.unref(); resolve(true); });
    });
  } catch (error) { console.error(error); return false; }
}

app.whenReady().then(() => {
  windowState=createWindowStateStore(path.join(app.getPath('userData'),'window-state.json'));
  appendList=createAppendListStore(path.join(app.getPath('userData'),'append-list.json'));
  const userData=app.getPath('userData'), activeSession=path.join(userData,'import-workspace',randomUUID());
  const isImportOpen=()=>!!importWindow&&!importWindow.isDestroyed();
  databaseBackup=registerDatabaseBackup({ipcMain,dialog,BrowserWindow,appendList,userData,appVersion:version,
    isImportOpen,isCleaning:()=>cleanup?.isBusy()});
  importService=createImportService({root:activeSession,cacheRoot:path.join(userData,'import-workspace'),onProgress:message=>{
    if(importWindow&&!importWindow.isDestroyed())importWindow.webContents.send('import-progress',message);
  }});
  cleanup=createCleanupMenuAction({userData,activeSession,appendList,importService,isImportOpen,
    databaseBackup,dialog,shell,BrowserWindow});
  ipcMain.handle('append-list-get',()=>appendList.list());
  ipcMain.handle('append-list-set',async(_event,file,enabled)=>{
    if(cleanup.isBusy())throw Error('Wait for import session cleanup to finish.');
    if(databaseBackup.isBusy())throw Error('Wait for the library backup operation to finish.');
    const records=await appendList.set(file,enabled===true);
    for(const window of BrowserWindow.getAllWindows())if(!window.isDestroyed())window.webContents.send('append-list-changed');
    return records;
  });
  ipcMain.handle('open-import-workspace',async(_event,file)=>{
    if(file){const entry=await appendList.find(file);if(!entry||entry.unavailable)throw Error('This Append list source is unavailable.');openImportWindow(entry.fullPath);}
    else openImportWindow();
  });
  const importOnly=(fn)=>(event,...args)=>{
    if(!isAppPage(event.sender.getURL(),path.join(__dirname,'import.html')))throw Error('Open the Import workspace first.');
    return fn(...args);
  };
  ipcMain.handle('import-take-append-source',importOnly(()=>{const file=pendingAppendSource;pendingAppendSource=null;return file;}));
  ipcMain.handle('import-select-project',importOnly(async()=>{
    const r=await dialog.showOpenDialog(importWindow,{title:'Choose a project folder containing a .spine file and images',properties:['openDirectory']});
    return r.canceled?null:r.filePaths[0];
  }));
  ipcMain.handle('import-select-cli',importOnly(async()=>{
    const r=await dialog.showOpenDialog(importWindow,{title:'Choose the installed Spine command-line executable',filters:[{name:'Spine CLI',extensions:['com','exe']}],properties:['openFile']});
    return r.canceled?null:r.filePaths[0];
  }));
  ipcMain.handle('import-inspect',importOnly((...args)=>importService.inspect(...args)));
  ipcMain.handle('import-reconstruct',importOnly((...args)=>importService.reconstruct(...args)));
  ipcMain.handle('import-preview',importOnly((...args)=>importService.preview(...args)));
  ipcMain.handle('import-plan',importOnly((...args)=>importService.plan(...args)));
  ipcMain.handle('import-preview-plan',importOnly((...args)=>importService.previewPlan(...args)));
  ipcMain.handle('import-save',importOnly(async planId=>{
    if(importService.appendsToMain(planId))return importService.execute(planId);
    const r=await dialog.showOpenDialog(importWindow,{title:'Choose a parent folder for the new merged project',properties:['openDirectory','createDirectory']});
    return r.canceled?null:importService.execute(planId,r.filePaths[0]);
  }));
  ipcMain.handle('select-folder', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  ipcMain.handle('scan-directory', (_, folderPath) => scanDirectory(folderPath));
  ipcMain.handle('inspect-favorite', async (_, filePath) => {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('A favorite must use an absolute file path.');
    const metadata = { id:filePath, fullPath:filePath, fileName:path.basename(filePath), name:path.basename(filePath,path.extname(filePath)),
      folder:path.dirname(filePath), relativePath:filePath, isDirectSpineFile:path.extname(filePath).toLowerCase()==='.spine' };
    try {
      const stat=await fs.stat(filePath);
      if(!stat.isFile()) throw new Error('The bookmarked path is no longer a file.');
      return {...metadata,size:stat.size,modified:stat.mtimeMs,unavailable:false};
    } catch(error) { return {...metadata,unavailable:true,unavailableReason:error.code==='ENOENT'?'File moved or deleted.':error.message}; }
  });
  ipcMain.handle('scan-library', async (_, folderPath) => {
    const result = await scanDirectory(folderPath);
    return { ...result, projects: groupAssets(result.projects) };
  });
  const thumbnailFile = key => path.join(app.getPath('userData'), 'thumbnails', createHash('sha256').update(String(key)).digest('hex') + '.png');
  ipcMain.handle('load-thumbnail', async (_, key) => {
    try { return 'data:image/png;base64,' + (await fs.readFile(thumbnailFile(key))).toString('base64'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  });
  ipcMain.handle('capture-thumbnail', async (event, key, rect) => {
    const image = await event.sender.capturePage({ x: Math.max(0,Math.round(rect.x)), y: Math.max(0,Math.round(rect.y)), width: Math.max(1,Math.round(rect.width)), height: Math.max(1,Math.round(rect.height)) });
    const thumbnail = image.resize({width:160});
    const target = thumbnailFile(key);
    await fs.mkdir(path.dirname(target), {recursive:true});
    await fs.writeFile(target, thumbnail.toPNG());
    return thumbnail.toDataURL();
  });
  ipcMain.handle('resolve-spine-assets', (_, filePath) => findSkeletonAssetPair(filePath));
  registerPreviewFiles(ipcMain);
  ipcMain.handle('open-file-in-explorer', async (_, filePath) => {
    try { await fs.access(filePath); shell.showItemInFolder(filePath); return true; }
    catch (error) { console.error(error); return false; }
  });
  ipcMain.handle('open-file-in-spine', (_, filePath) => openInSpine(filePath));
  createMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
