'use strict';
// 대시보드 MCP 서버 공통 설정. 키는 화면(app.js)에 이미 공개된 anon 키만 쓴다.
// service_role 키는 어디에서도 읽지 않는다(승인·열람 제한을 우회하기 때문).
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SITE = 'https://entropymakeup-official.github.io/entropysales/';
const LOGIN_PORT = 53682;
const REDIRECT_URL = `http://localhost:${LOGIN_PORT}/callback`;
const COMPANY_DOMAIN = 'entropymakeup.com';

function supabaseConfig() {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const url = /const SURL\s*=\s*"([^"]+)"/.exec(src)?.[1];
  const key = /const SKEY\s*=\s*"([^"]+)"/.exec(src)?.[1];
  if (!url || !key) throw new Error('app.js에서 Supabase 주소·공개 키를 찾지 못했습니다.');
  const role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role;
  if (role !== 'anon') throw new Error('공개(anon) 키가 아닙니다. 서버는 anon 키만 씁니다.');
  return { url, key };
}

function dataDir() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share');
  const dir = path.join(base, 'entropysales-mcp');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = { ROOT, SITE, LOGIN_PORT, REDIRECT_URL, COMPANY_DOMAIN, supabaseConfig, dataDir };
