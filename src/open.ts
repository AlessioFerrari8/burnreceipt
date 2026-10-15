/**
 * What: opens receipt.png with the system image viewer (--open).
 * Why: the only file allowed to use child_process (the offline test enforces it).
 * No shell is used on any platform: on Windows explorer.exe opens the file with its
 * default app, because cmd's `start` would parse `& | ^ %` inside the path.
 */
import { spawn } from 'node:child_process';

export function openCommand(path: string, platform: NodeJS.Platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [path]];
  if (platform === 'win32') return ['explorer.exe', [path]];
  return ['xdg-open', [path]];
}

export function openFile(path: string, platform: NodeJS.Platform = process.platform): void {
  const [command, args] = openCommand(path, platform);
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {
    // No viewer installed: the path is already printed, so stay quiet.
  });
  child.unref();
}
