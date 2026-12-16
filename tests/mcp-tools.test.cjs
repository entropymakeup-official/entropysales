'use strict';
// 대시보드 MCP 서버(읽기 전용) 시험. 가상 자료만 쓰고 운영 DB에 붙지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const DashboardModel = require('../dashboard-model.js');
const { TOOLS, runTool, shapeSales, shapeUnpaid, period, won, MAX_LIMIT } = require('../mcp/tools.cjs');
const { supabaseConfig } = require('../mcp/config.cjs');
const { createServer } = require('../mcp/server.cjs');

// ── 최소한의 가짜 Supabase 클라이언트 ──
function fakeDb(tables, rpcs = {}) {
  const calls = [];
  function builder(name) {
    let rows = (tables[name] || []).slice();
    const q = {
      select() { return q; },
      order(col, o = {}) { const d = o.ascending === false ? -1 : 1; rows.sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')) * d); return q; },
      eq(c, v) { rows = rows.filter(r => r[c] === v); return q; },
      in(c, vs) { rows = rows.filter(r => vs.includes(r[c])); return q; },
      gte(c, v) { rows = rows.filter(r => String(r[c] ?? '') >= v); return q; },
      lte(c, v) { rows = rows.filter(r => String(r[c] ?? '') <= v); return q; },
      ilike(c, p) { const re = new RegExp('^' + p.replace(/\\([\\%_])|%|_/g, (m, e) => e ? e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : m === '%' ? '.*' : '.') + '$', 'i'); rows = rows.filter(r => re.test(String(r[c] ?? ''))); return q; },
      or() { return q; },
      limit(n) { rows = rows.slice(0, n); return q; },
      range(a, b) { rows = rows.slice(a, b + 1); return q; },
      then(res, rej) { return Promise.resolve({ data: rows, error: null }).then(res, rej); },
    };
    return q;
  }
  return { calls, from(n) { calls.push(['from', n]); return builder(n); }, rpc(n, a) { calls.push(['rpc', n, a]); return Promise.resolve({ data: rpcs[n] ? rpcs[n](a) : null, error: null }); } };
}

const customers = [{ id: 'c1', name: '가상거래처A', tax: '영세' }, { id: 'c2', name: '가상거래처B', tax: '과세' }, { id: 'c3', name: '가상거래처C', tax: '영세' }];
const invoices = [
  { id: 'i1', no: 'A_1', customer: '가상거래처A', mgr: '갑', order_date: '2026-03-02', status: 'Paid', ship_status: '출고완료', foc: 0 },
  { id: 'i2', no: 'B_1', customer: '가상거래처B', mgr: '을', order_date: '2026-04-10', status: 'Ordered', ship_status: '출고완료', foc: 0 },
  { id: 'i3', no: 'A_2', customer: '가상거래처A', mgr: '갑', order_date: '2026-05-01', status: 'Cancelled', ship_status: '준비중', foc: 0 },
  { id: 'i4', no: 'C_1', customer: '가상거래처C', mgr: '갑', order_date: '2026-02-01', status: 'Ordered', ship_status: '출고완료', foc: 0 },
  { id: 'i5', no: 'A_3', customer: '가상거래처A', mgr: '갑', order_date: '2026-06-01', status: 'Provisional', ship_status: '준비중', foc: 0 },
];
const items = [
  { id: 't1', invoice_id: 'i1', sales_type: 'Paid', qty: 10, price: 1000.4 },
  { id: 't2', invoice_id: 'i1', sales_type: 'FOC', qty: 2, price: 1000 },
  { id: 't3', invoice_id: 'i2', sales_type: 'Paid', qty: 5, price: 2000 },
  { id: 't4', invoice_id: 'i3', sales_type: 'Paid', qty: 1, price: 9999 },
  { id: 't5', invoice_id: 'i4', sales_type: 'Paid', qty: 1, price: 50000, amount_override: 45000 },
  { id: 't6', invoice_id: 'i5', sales_type: 'Paid', qty: 1, price: 7000 },
];
const NOW = Date.parse('2026-12-15T01:00:00Z');

test('도구는 12개이고 모두 읽기 전용 이름이다', () => {
  const names = TOOLS.map(t => t.name);
  assert.equal(names.length, 12);
  assert.equal(new Set(names).size, 12);
  names.forEach(n => assert.doesNotMatch(n, /create|insert|update|delete|submit|save|review|revise|approve|send/i));
  TOOLS.forEach(t => { assert.equal(t.inputSchema.type, 'object'); assert.equal(t.inputSchema.additionalProperties, false); });
});

test('서버 코드는 쓰기 호출을 하지 않고 정해진 조회 함수만 부른다', () => {
  const dir = path.join(__dirname, '..', 'mcp');
  const src = fs.readdirSync(dir).filter(f => f.endsWith('.cjs') && f !== 'login.cjs').map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.doesNotMatch(src, /\.(from|schema)\([^)]*\)[\s\S]{0,200}?\.(insert|update|upsert|delete)\s*\(/);
  assert.doesNotMatch(src, /\.(insert|update|upsert)\s*\(/);
  assert.doesNotMatch(src, /SERVICE_ROLE|process\.env\.[A-Z_]*KEY/);
  const rpcs = [...src.matchAll(/(?:\.rpc\(|fetchB2c\(db, )'([a-z0-9_]+)'/g)].map(m => m[1]).sort();
  assert.doesNotMatch(src, /\.rpc\((?!'|fn,)/);
  assert.deepEqual([...new Set(rpcs)], ['get_kr_b2c_sales', 'get_us_b2c_sales', 'list_change_requests']);
});

test('공개(anon) 키만 쓴다', () => {
  const { url, key } = supabaseConfig();
  assert.match(url, /^https:\/\/.+\.supabase\.co$/);
  assert.equal(JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role, 'anon');
});

test('sales_summary는 대시보드 화면 계산과 같은 값을 낸다', async () => {
  const p = { start: '2026-01-01', end: '2026-12-15', customer: '' };
  const expected = DashboardModel.summarizeSupply(invoices, items, p, customers);
  const out = await runTool(fakeDb({ invoices, invoice_items: items, customers }), 'sales_summary', {}, NOW, {});
  assert.equal(out.공급가액_집계_원, won(expected.revenue));
  assert.equal(out.확인필요_원, won(expected.pendingRevenue));
  assert.equal(out.등록금액_원, won(expected.recordedRevenue));
  assert.equal(out.등록금액_원, out.공급가액_집계_원 + out.확인필요_원);
  assert.equal(out.국내_B2B_등록금액_원 + out.해외_B2B_등록금액_원, out.등록금액_원);
  assert.equal(out.제외.취소, 1);
  assert.equal(out.제외.가발주, 1);
  assert.equal(out.공급가액_집계_원, 55004); // A_1 10×1000.4 + C 금액 지정 45,000 (영세, 미입금도 발주 기준 매출)
  assert.equal(out.확인필요_원, 10000); // B_1 과세 → 확인필요
  assert.equal(out.조회시각, '2026-12-15 10:00 KST');
  assert.deepEqual(out.기간, { start: '2026-01-01', end: '2026-12-15' });
});

const kr_months = r => r.월별_등록금액_원;

test('국내·해외 구분은 거래처 마스터 국가를 따른다', () => {
  const cs = customers.map(c => c.id === 'c2' ? { ...c, country: 'South Korea' } : c);
  const all = shapeSales(invoices, items, cs, { start: '2026-01-01', end: '2026-12-31', customer: '' });
  const kr = shapeSales(invoices, items, cs, { start: '2026-01-01', end: '2026-12-31', customer: '' }, 'kr');
  assert.equal(all.국내_B2B_등록금액_원, 10000);
  assert.deepEqual(kr_months(kr), { '2026-04': 10000 }); // 과세(확인필요)여도 월별에 나온다
  assert.equal(kr.등록금액_원, 10000);
  assert.equal(kr.구분, '국내 B2B');
  assert.equal(kr.국내_B2B_등록금액_원, undefined);
  assert.deepEqual(kr.거래처별, [{ 거래처: '가상거래처B', 등록금액_원: 10000 }]);
});

test('shapeSales는 거래처별 합계를 큰 순서로 준다', () => {
  const out = shapeSales(invoices, items, customers, { start: '2026-01-01', end: '2026-12-31', customer: '' });
  assert.equal(out.거래처별[0].거래처, '가상거래처C');
  assert.equal(out.거래처별[1].거래처, '가상거래처A');
});

test('미입금은 예외 거래처를 표시하고 맨 뒤에 둔다', async () => {
  const out = await runTool(fakeDb({ invoices, invoice_items: items }), 'unpaid_orders', {}, NOW, { '가상거래처C': '가상 결제 조건' });
  assert.equal(out.미입금[1].구분, '예외: 가상 결제 조건');
  assert.deepEqual(out.미입금.map(r => r.인보이스), ['B_1', 'C_1']);
  assert.equal(out.미입금[1].예외, true);
  assert.equal(out.미입금[1].유상금액_원, 45000); // 금액 지정 우선
  assert.equal(out.예외_제외_합계_원, 10000);
  assert.equal(shapeUnpaid(invoices, items)[0].구분, '출고 후 미입금');
});

test('목록은 건수 제한을 지키고 남은 건수를 알려 준다', async () => {
  const out = await runTool(fakeDb({ invoices, invoice_items: items }), 'find_orders', { limit: 2 }, NOW);
  assert.equal(out.주문.length, 2);
  assert.equal(out.전체건수, 5);
  assert.equal(out.더있음, 3);
  const big = await runTool(fakeDb({ invoices, invoice_items: items }), 'find_orders', { limit: 99999 }, NOW);
  assert.ok(big.주문.length <= MAX_LIMIT);
});

test('주문 상세는 증빙 링크와 확인 기록을 준다', async () => {
  const db = fakeDb({ invoices: [{ ...invoices[0], pay_verified_by: 'x@entropymakeup.com', pay_verified_at: '2026-03-10T00:00:00Z' }], invoice_items: items,
    invoice_drive_documents: [{ invoice_id: 'i1', name: '입금증', type: '입금증빙', drive_file_id: 'FILE1' }] });
  const out = await runTool(db, 'get_order', { no: 'a_1' }, NOW);
  assert.equal(out.인보이스, 'A_1');
  assert.equal(out.입금확인, 'x 2026-03-10');
  assert.equal(out.출고확인, '기록 없음');
  assert.equal(out.증빙[0].링크, 'https://drive.google.com/file/d/FILE1/view');
  const none = await runTool(db, 'get_order', { no: 'ZZ' }, NOW);
  assert.match(none.결과, /없습니다/);
});

test('국내·미국 B2C는 화면과 같은 RPC를 기간 인자로 부른다', async () => {
  const db = fakeDb({}, {
    get_kr_b2c_sales: a => ({ range: { start: a.p_start, end: a.p_end }, sellers: [{ code: 'S1', name: '가상몰', type: 'own' }], daily: [], products: [], coverage: [] }),
    get_us_b2c_sales: a => ({ range: { start: a.p_start, end: a.p_end }, daily: [], products: [], coverage: [] }),
  });
  const kr = await runTool(db, 'kr_b2c_sales', { start: '2026-11-01', end: '2026-11-30' }, NOW);
  const us = await runTool(db, 'us_b2c_sales', { start: '2026-11-01', end: '2026-11-30' }, NOW);
  assert.deepEqual(db.calls.filter(c => c[0] === 'rpc').map(c => [c[1], c[2]]), [
    ['get_kr_b2c_sales', { p_start: '2026-11-01', p_end: '2026-11-30' }], ['get_us_b2c_sales', { p_start: '2026-11-01', p_end: '2026-11-30' }]]);
  assert.equal(kr.합계_원, 0);
  assert.equal(us.합계, '$0.00');
});

test('승인 대기 목록은 pending만 준다', async () => {
  const db = fakeDb({}, { list_change_requests: () => ({ is_admin: true, requests: [
    { status: 'pending', requester_email: 'a@entropymakeup.com', created_at: '2026-12-01T00:00:00Z', reason: '수정', revision: 1, operations: [{}] },
    { status: 'approved', requester_email: 'b@entropymakeup.com', created_at: '2026-11-01T00:00:00Z' }] }) });
  const out = await runTool(db, 'pending_change_requests', {}, NOW);
  assert.equal(out.전체건수, 1);
  assert.equal(out.대기[0].요청자, 'a');
});

test('기간 형식이 틀리면 거절한다', () => {
  assert.throws(() => period({ start: '2026-13-01' }, '2026-12-15'));
  assert.throws(() => period({ start: '2026-12-10', end: '2026-12-01' }, '2026-12-15'));
  assert.deepEqual(period({}, '2026-12-15'), { start: '2026-01-01', end: '2026-12-15' });
});

test('없는 도구 이름은 거절하고, 서버는 만들어진다', async () => {
  await assert.rejects(runTool(fakeDb({}), 'delete_order', {}), /없는 도구/);
  assert.ok(createServer(fakeDb({})));
});

test('B2C는 1년 기간을 분기로 나눠 부르고 합친다', async () => {
  const day = (d, ch) => ({ d, ch, rev: 10, orders: 1 });
  const db = fakeDb({}, {
    get_kr_b2c_sales: a => ({ range: { start: a.p_start, end: a.p_end }, sellers: [], daily: [], products: [], coverage: [{ start: '2026-01-01', end: '2026-12-14' }] }),
    get_us_b2c_sales: a => ({ range: { start: a.p_start, end: a.p_end }, daily: [], products: [], coverage: [] }),
  });
  const kr = await runTool(db, 'kr_b2c_sales', { start: '2026-01-01', end: '2026-12-15' }, NOW);
  const calls = db.calls.filter(c => c[0] === 'rpc').map(c => c[2]);
  assert.deepEqual(calls.map(c => c.p_start + '~' + c.p_end), ['2026-01-01~2026-03-31', '2026-04-01~2026-06-30', '2026-07-01~2026-09-30', '2026-10-01~2026-12-15']);
  assert.equal(kr.자료끝, '2026-12-14');
  assert.match(kr.주의, /2026-12-14까지/);
});

test('미국 B2C 합계는 마지막 며칠 자료가 비어도 들어온 자료를 더한다', async () => {
  const db = fakeDb({}, { get_us_b2c_sales: a => ({ range: { start: a.p_start, end: a.p_end },
    daily: [{ d: '2026-11-02', ch: 'AMAZON', rev: 100, orders: 2 }, { d: '2026-11-03', ch: 'SHOPIFY', rev: 50.5, orders: 1 }],
    products: [], coverage: [{ channel: 'AMAZON', start: '2026-01-01', end: '2026-11-28' }, { channel: 'SHOPIFY', start: '2026-01-01', end: '2026-11-30' }] }) });
  const us = await runTool(db, 'us_b2c_sales', { start: '2026-11-01', end: '2026-11-30' }, NOW);
  assert.equal(us.합계, '$150.50');
  assert.deepEqual(us.월별, [{ 월: '2026-11', 매출: '$150.50' }]);
  assert.equal(us.주문수, 3);
  assert.equal(us.주의.length, 2); // 아마존(11/28까지)과 자료가 아예 없는 틱톡
  assert.ok(us.주의.some(n => /Amazon: .*2026-11-28까지/.test(n)));
});
