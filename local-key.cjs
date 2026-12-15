'use strict';
const { execFileSync } = require('node:child_process');
const path = require('node:path');

// A long-running terminal may still have the environment from before setup.
function readWindowsUserKey(name) {
  if (process.platform !== 'win32' || !/^[A-Z_]+$/.test(name)) return null;
  try {
    const reg = path.join(process.env.SystemRoot, 'System32', 'reg.exe');
    const out = execFileSync(reg, ['query', 'HKCU\\Environment', '/v', name], {
      encoding:'utf8', timeout:3000, windowsHide:true, stdio:['ignore','pipe','ignore']
    });
    return out.match(/\sREG_(?:EXPAND_)?SZ\s+(\S+)/i)?.[1] || null;
  } catch { return null; }
}

function geminiKey() {
  return readWindowsUserKey('GEMINI_API_KEY') || process.env.GEMINI_API_KEY?.trim() || '';
}

module.exports = { readWindowsUserKey, geminiKey };
