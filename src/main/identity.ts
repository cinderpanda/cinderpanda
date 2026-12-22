// Cinderpanda's own name and icon in Windows. Until Cinderpanda is packaged it runs in Cinderpanda.exe, a copy of
// electron.exe with other names inside (scripts/brand.mjs). It still has Electron's icon inside, which
// Windows would show in the taskbar.
import { app, shell, type BrowserWindow } from 'electron';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FIRST_NAME } from '../shared/first-name.ts';

const APP = 'cinderpanda.desktop';
const FIRST = 'ember.desktop'; // under the app's first name
const ACTIVATOR = '{5E0B6F53-6C0D-4C1B-9B8E-3B1C7B0E5D21}'; // stays the same, or Electron makes its shortcut anew each time

// Electron counts every program that isn't called electron.exe as packaged, so app.isPackaged is no help here.
const packaged = () => !process.defaultApp;
const command = (root: string) => ({ target: process.execPath, args: packaged() ? '' : `"${root}"` });
export const iconOf = (root: string) => join(root, 'assets', 'icon.ico');

export function introduce() {
  app.setAppUserModelId(APP);
  app.setToastActivatorCLSID(ACTIVATOR);
}

// The taskbar looks for a shortcut with the identity of a window, and takes the icon from there.
// Electron makes such a shortcut for notifications, with its own icon. So the window gets an identity
// that only it has, and says itself which icon to use and how to start it again once it is pinned.
export function dress(win: BrowserWindow, root: string) {
  const { target, args } = command(root);
  win.setAppDetails({ appId: `${APP}.window`, appIconPath: iconOf(root), appIconIndex: 0, relaunchCommand: `"${target}" ${args}`.trim(), relaunchDisplayName: 'Cinderpanda' });
}

// The shortcut Electron makes in the start menu for notifications. Windows, and with it Task Manager,
// calls the app by the name of that file, so it has to be Cinderpanda.lnk and there may be no second one.
// It also gets Cinderpanda's icon, and starts Cinderpanda instead of an empty Electron. Only Cinderpanda's own is touched.
export function mendShortcut(root: string, programs = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')): boolean {
  if (packaged()) return false;
  const path = join(programs, 'Cinderpanda.lnk');
  const others = ['Electron.lnk', `${FIRST_NAME}.lnk`].map((n) => join(programs, n));
  const { target, args } = command(root);
  // Shortcuts from before Cinderpanda.exe start electron.exe, which lies next to it.
  const ours = [target, join(dirname(target), 'electron.exe'), join(dirname(target), `${FIRST_NAME}.exe`)].map((p) => p.toLowerCase());
  const read = (file: string) => {
    if (!existsSync(file)) return undefined;
    const link = shell.readShortcutLink(file);
    return ours.includes(link.target.toLowerCase()) && ([APP, FIRST].includes(link.appUserModelId ?? '') || (file === path && link.args === args)) ? link : undefined;
  };
  try {
    for (const old of others) if (read(old)) { if (!existsSync(path)) renameSync(old, path); else if (read(path)) rmSync(old); }
    const now = read(path);
    if (!now) return false;
    if (now.target.toLowerCase() === ours[0] && now.icon === iconOf(root) && now.args === args && now.appUserModelId === APP && now.toastActivatorClsid === ACTIVATOR) return true;
    return shell.writeShortcutLink(path, 'update', { target, args, cwd: root, description: 'Cinderpanda', icon: iconOf(root), iconIndex: 0, appUserModelId: APP, toastActivatorClsid: ACTIVATOR });
  } catch { return false; } // only looks are at stake
}
