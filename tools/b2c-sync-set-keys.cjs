#!/usr/bin/env node
'use strict';
// 글로벌 B2C 자동 업데이트 비밀값을 이 PC의 Windows 사용자 암호화 저장소(DPAPI) 파일에 넣는다.
// 값은 화면에 보이지 않게 입력받고, 채팅·저장소·로그에 남기지 않는다.
// 쓰는 법(저장소 폴더에서): node tools/b2c-sync-set-keys.cjs <이름>
//  이름: SHOPIFY_CLIENT_ID | SHOPIFY_CLIENT_SECRET | SHOPIFY_ACCESS_TOKEN | AMAZON_ENTROPY_US_REFRESH_TOKEN | AMAZON_ENTROPY_US_CLIENT_ID | AMAZON_ENTROPY_US_CLIENT_SECRET
const readline=require('node:readline'),{execFileSync}=require('node:child_process');
const S=require('./b2c-sync.cjs');
const NAMES=['SHOPIFY_CLIENT_ID','SHOPIFY_CLIENT_SECRET','SHOPIFY_ACCESS_TOKEN','AMAZON_ENTROPY_US_REFRESH_TOKEN','AMAZON_ENTROPY_US_CLIENT_ID','AMAZON_ENTROPY_US_CLIENT_SECRET'];

function askHidden(q){
 return new Promise(res=>{
  const rl=readline.createInterface({input:process.stdin,output:process.stdout,terminal:true});
  const w=rl._writeToOutput.bind(rl);rl._writeToOutput=s=>{if(s.startsWith(q))w(q);else if(/\r|\n/.test(s))w(s);};
  rl.question(q,a=>{rl.close();process.stdout.write('\n');res(String(a||'').trim());});
 });
}
// 기존 파일의 다른 값은 그대로 두고 하나만 바꾼다. 값은 환경변수로만 넘긴다(명령줄에 안 보이게).
function saveSecret(file,name,value,exec=execFileSync){
 const ps="$ErrorActionPreference='Stop';$f=$env:B2C_DPAPI_FILE;$h=@{};if(Test-Path -LiteralPath $f){$h=Import-Clixml -LiteralPath $f};"
  +"$h[$env:B2C_SECRET_NAME]=ConvertTo-SecureString $env:B2C_SECRET_VALUE -AsPlainText -Force;$h|Export-Clixml -LiteralPath $f;'SAVED'";
 const out=exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{env:{...process.env,B2C_DPAPI_FILE:file,B2C_SECRET_NAME:name,B2C_SECRET_VALUE:value},encoding:'utf8',windowsHide:true});
 if(!String(out).includes('SAVED'))throw new Error('저장하지 못했어요');
}

if(require.main===module)(async()=>{
 const name=String(process.argv[2]||'').toUpperCase();
 if(!NAMES.includes(name)){console.log('이름을 붙여 실행해 주세요: '+NAMES.join(' | '));process.exitCode=2;return;}
 const {config,created}=S.loadConfig(S.defaultDir());
 if(created||!config.secretsFile){console.log('설정 파일이 아직 없어요. Claude에게 알려 주세요.');process.exitCode=1;return;}
 const v=await askHidden(`${name} 붙여넣고 Enter (화면에 안 보여요): `);
 if(v.length<8){console.log('값이 비었거나 너무 짧아 저장하지 않았어요.');process.exitCode=1;return;}
 saveSecret(config.secretsFile,name,v);
 console.log(`저장했어요(${name}, ${v.length}자). Claude에게 "넣었어"라고 알려 주세요.`);
})().catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
module.exports={saveSecret,NAMES};
