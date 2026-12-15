'use strict';
// 본인 로그인 세션으로만 Supabase에 붙는 클라이언트. RLS·RPC 권한은 화면과 같다.
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { supabaseConfig, dataDir, COMPANY_DOMAIN } = require('./config.cjs');
const { createDpapiStore } = require('./secure-store.cjs');

function createDb({ storage } = {}) {
  const { url, key } = supabaseConfig();
  return createClient(url, key, {
    auth: {
      flowType: 'pkce',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storage: storage || createDpapiStore(path.join(dataDir(), 'session.bin')),
    },
  });
}

// 세션이 없거나 회사 계정이 아니면 안내 문구와 함께 실패한다.
async function requireUser(db) {
  const { data, error } = await db.auth.getSession();
  const email = data?.session?.user?.email || '';
  if (error || !data?.session) throw new Error('로그인이 필요합니다. 터미널에서 `npm run mcp:login`을 실행해 회사 구글 계정으로 로그인해 주세요.');
  if (email.split('@')[1]?.toLowerCase() !== COMPANY_DOMAIN) throw new Error('회사 계정(@' + COMPANY_DOMAIN + ')으로 로그인해 주세요.');
  return email.toLowerCase();
}

module.exports = { createDb, requireUser };
