// BEGIN LOCAL RUNTIME PANEL
;
/* Main-process IPC helper for opening terminal working directories safely. */
;(() => {
  'use strict';
  if (global.__agyRuntimePanelMainInstalled) return;
  global.__agyRuntimePanelMainInstalled = true;

  const { ipcMain, shell } = require('electron');
  const fs = require('fs');
  const path = require('path');

  function assertOrigin(event) {
    const sf = event?.senderFrame;
    const sender = event?.sender;
    if (
      !sf ||
      sf.parent ||
      (sender?.mainFrame && sf !== sender.mainFrame) ||
      sender?.getType?.() === 'webview' ||
      !/^https:\/\/127\.0\.0\.1:\d+\//.test(sf.url || '')
    ) {
      throw new Error('Unsupported runtime-panel origin');
    }
  }

  ipcMain.removeHandler('runtime-panel:open-cwd');
  ipcMain.handle('runtime-panel:open-cwd', async (event, payload) => {
    assertOrigin(event);
    const raw = String(payload?.cwd || '').trim();
    if (!raw) return { ok: false, error: 'Missing directory path' };
    const target = path.resolve(raw);
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      return { ok: false, error: 'Directory not found' };
    }
    const errMsg = await shell.openPath(target);
    return errMsg ? { ok: false, error: errMsg } : { ok: true, path: target };
  });
})();
// END LOCAL RUNTIME PANEL
