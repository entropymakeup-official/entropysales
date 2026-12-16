'use strict';
// 처음 한 번(또는 세션 만료 때) 실행: 브라우저로 회사 구글 계정 로그인 → 세션을 DPAPI로 저장.
// 사용: npm run mcp:login   /   로그아웃: npm run mcp:login -- --logout
const http = require('http');
const { execFile } = require('child_process');
const { createDb } = require('./client.cjs');
const { LOGIN_PORT, REDIRECT_URL, COMPANY_DOMAIN } = require('./config.cjs');

async function main() {
  const db = createDb();
  if (process.argv.includes('--logout')) {
    await db.auth.signOut({ scope: 'local' });
    console.log('로그아웃했습니다. 저장된 세션을 지웠습니다.');
    return;
  }
  const { data, error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: REDIRECT_URL, skipBrowserRedirect: true, queryParams: { hd: COMPANY_DOMAIN, prompt: 'select_account' } },
  });
  if (error) throw error;

  const done = new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, REDIRECT_URL);
      if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
      const code = u.searchParams.get('code');
      const finish = (ok, msg) => {
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<meta charset="utf-8"><p style="font-family:sans-serif">${msg}</p>`);
        server.close();
        ok ? resolve(msg) : reject(new Error(msg));
      };
      if (!code) return finish(false, '로그인 코드가 없습니다: ' + (u.searchParams.get('error_description') || '알 수 없는 오류'));
      const ex = await db.auth.exchangeCodeForSession(code);
      if (ex.error) return finish(false, '로그인 실패: ' + ex.error.message);
      const email = ex.data.session.user.email || '';
      if (email.split('@')[1]?.toLowerCase() !== COMPANY_DOMAIN) {
        await db.auth.signOut({ scope: 'local' });
        return finish(false, '회사 계정이 아닙니다. 다시 실행해 회사 계정으로 로그인해 주세요.');
      }
      finish(true, `${email} 로그인 완료. 이 창은 닫아도 됩니다.`);
    });
    server.on('error', reject);
    server.listen(LOGIN_PORT, '127.0.0.1');
  });

  console.log('브라우저에서 회사 구글 계정으로 로그인해 주세요. 창이 안 열리면 아래 주소를 여세요.\n' + data.url);
  execFile('cmd.exe', ['/c', 'start', '""', data.url.replace(/&/g, '^&')], { windowsHide: true });
  console.log(await done);
}

main().catch(err => { console.error('로그인 실패:', err.message); process.exit(1); });
