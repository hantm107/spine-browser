'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { isAppPage } = require('./app-page');
const { DAY, references, scanSessions, recycleSessions } = require('./import-cleanup');

function size(bytes) {
  if (bytes < 1024) return bytes + ' bytes';
  const power = Math.min(3, Math.floor(Math.log2(bytes) / 10));
  return (bytes / 1024 ** power).toFixed(2) + ' ' + ['B','KiB','MiB','GiB'][power];
}

// Read both copies. A failed localStorage write must not lose an in-memory
// bookmark, and a restore/reload may have changed the persisted library.
function libraryReferences() {
  if (databaseBusy || appendPending.size || chooseFolderBtn.disabled) {
    throw Error('Wait for the library update to finish and try again.');
  }
  const saved = localStorage.getItem('workspaceV1');
  return [workspace, saved === null ? {} : JSON.parse(saved), currentFolder, selectedProject, navigationProject];
}

function createCleanupMenuAction({userData,activeSession,appendList,importService,isImportOpen,
  databaseBackup,dialog,shell,BrowserWindow}) {
  const library = path.join(__dirname, 'index.html');
  const title = 'Clear obsolete import sessions';
  let busy = false;
  async function protectedSessions(win) {
    if (isImportOpen() || importService.isBusy()) throw Error('Finish importing and close the Import animation window first.');
    if (databaseBackup.isBusy()) throw Error('Wait for the library backup operation to finish.');
    if (win.isDestroyed() || !isAppPage(win.webContents.getURL(),library)) throw Error('Open the library first.');
    const live = await win.webContents.executeJavaScript('(' + libraryReferences.toString() + ')()');
    if (!Array.isArray(live) || !live[0] || !live[1]) throw Error('Cannot verify the current library.');
    const append = await appendList.snapshot();
    const saved = await fs.readFile(path.join(userData,'append-list.json'),'utf8').catch(error=>{
      if (error.code !== 'ENOENT') throw error;
    });
    const disk = saved === undefined ? {version:1,projects:[]} : JSON.parse(saved);
    if (disk.version !== 1 || !Array.isArray(disk.projects) ||
        !disk.projects.every(entry=>typeof entry?.fullPath === 'string' && path.isAbsolute(entry.fullPath))) {
      throw Error('Cannot verify the saved Append list.');
    }
    return references(userData,[activeSession,importService.sourceProjects(),live,append,disk.projects]);
  }

  async function run() {
    if (busy) return;
    const win = BrowserWindow.getAllWindows().find(w=>isAppPage(w.webContents.getURL(),library));
    if (!win) return;
    busy = true;
    const show = (message,detail,type='info') => dialog.showMessageBox(win,{
      title,message,detail,type,buttons:['OK'],noLink:true
    });
    try {
      const cutoff = Date.now() - DAY;
      win.setProgressBar(2);
      const keep = await protectedSessions(win);
      const { candidates, skipped } = await scanSessions(userData,keep,cutoff);
      if (win.isDestroyed()) return;
      win.setProgressBar(-1);
      const summary = 'Kept ' + skipped + ' recent, referenced, active or unrecognized folders.';
      if (!candidates.length) return await show('No obsolete import sessions found.',summary);
      const total = size(candidates.reduce((sum,entry)=>sum+entry.bytes,0));
      const count = candidates.length;
      const answer = await dialog.showMessageBox(win,{
        type:'warning',title,buttons:['Cancel','Move to Recycle Bin'],defaultId:0,cancelId:0,noLink:true,
        message:'Move ' + count + ' obsolete import session' + (count===1?'':'s') + ' (' + total + ') to the Recycle Bin?',
        detail:[
          'Only sessions inactive for at least 24 hours are eligible. ' + summary,
          'This includes previews, temporary exports and unreferenced reconstructed working projects. Links in this library, its Append list and automatic recovery backups are protected.',
          'Check any projects used outside this library or in other profiles first. Backups saved elsewhere are not checked.',
          path.join(userData,'import-workspace')
        ].join('\n\n')
      });
      if (answer.response !== 1 || win.isDestroyed()) return;
      // Re-read references after confirmation. Keep the library stable until
      // all eligible directories have been rechecked and sent to the OS.
      win.setEnabled(false);
      let result;
      try {
        const refreshed = await protectedSessions(win);
        let completed = 0;
        result = await recycleSessions(userData,candidates,refreshed,cutoff,async file=>{
          if (win.isDestroyed()) throw Error('Library closed.');
          win.setProgressBar(++completed/count);
          await shell.trashItem(file);
        });
      } finally {
        if (!win.isDestroyed()) { win.setEnabled(true); win.setProgressBar(-1); }
      }
      if (!win.isDestroyed()) await show('Import session cleanup finished.',
        'Moved to the Recycle Bin: ' + result.moved + ' (' + size(result.bytes) + ').\n' +
        'Kept: ' + (skipped + result.skipped) + '. Could not move: ' + result.failed + '.\n\n' +
        'Disk space is reclaimed when you empty the Recycle Bin.', result.failed?'warning':'info');
    } catch (error) {
      if (!win.isDestroyed()) await show('Could not complete import session cleanup.',error.message,'error');
    } finally {
      busy=false;
      if (!win.isDestroyed()) win.setProgressBar(-1);
    }
  }
  return {run,isBusy:()=>busy};
}

module.exports={createCleanupMenuAction};
