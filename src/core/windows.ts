// Windows' own programs, by their full path. With only a name, Windows looks in the folder a program
// starts in first, so a file called powershell.exe lying there would be started instead.
import { isAbsolute, join } from 'node:path';

const ROOT = process.env.SystemRoot && isAbsolute(process.env.SystemRoot) ? process.env.SystemRoot : 'C:\\Windows';
const own = (name: string) => join(ROOT, 'System32', name);

export const POWERSHELL = own('WindowsPowerShell\\v1.0\\powershell.exe');
export const NVIDIA_SMI = own('nvidia-smi.exe');
export const TASKKILL = own('taskkill.exe');
export const TASKLIST = own('tasklist.exe');
export const CMD = own('cmd.exe');
