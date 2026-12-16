'use strict';
// 로그인 세션 저장소. Windows DPAPI(현재 사용자)로 암호화해 레포 밖 파일에 둔다.
// 콘솔 인코딩 문제를 피하려고 PowerShell과는 base64로만 주고받는다.
// supabase-js의 storage 어댑터(getItem/setItem/removeItem) 모양을 따른다.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PS = ['-NoProfile', '-NonInteractive', '-Command'];
const PROTECT = "Add-Type -AssemblyName System.Security;$i=[Console]::In.ReadToEnd().Trim();$b=[Convert]::FromBase64String($i);[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const UNPROTECT = "Add-Type -AssemblyName System.Security;$i=[Console]::In.ReadToEnd().Trim();$b=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($i),$null,'CurrentUser');[Console]::Out.Write([Convert]::ToBase64String($b))";

function dpapi(script, input) {
  return execFileSync('powershell.exe', [...PS, script], { input, encoding: 'utf8', windowsHide: true }).trim();
}

function createDpapiStore(file) {
  let cache = null;
  function load() {
    if (cache) return cache;
    cache = {};
    if (fs.existsSync(file)) {
      try { cache = JSON.parse(Buffer.from(dpapi(UNPROTECT, fs.readFileSync(file, 'utf8')), 'base64').toString('utf8')); }
      catch (_) { cache = {}; }
    }
    return cache;
  }
  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, dpapi(PROTECT, Buffer.from(JSON.stringify(cache || {}), 'utf8').toString('base64')), 'utf8');
  }
  return {
    getItem: key => (key in load() ? load()[key] : null),
    setItem: (key, value) => { load()[key] = value; save(); },
    removeItem: key => { if (key in load()) { delete cache[key]; save(); } },
  };
}

function createMemoryStore() {
  const map = new Map();
  return { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, v); }, removeItem: k => { map.delete(k); } };
}

module.exports = { createDpapiStore, createMemoryStore };
