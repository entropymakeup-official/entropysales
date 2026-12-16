'use strict';
// 대시보드 읽기 전용 도구 12개. 쓰기·삭제 RPC와 자유 SQL은 없다.
// 계산은 화면 모듈(dashboard-model.js 등)을 그대로 불러 써서 화면과 같은 숫자를 낸다.
const DashboardModel = require('../dashboard-model.js');
const InvoiceAmounts = require('../invoice-amounts.js');
const KrB2c = require('../kr-b2c-model.js');
const UsB2c = require('../us-b2c-model.js');
const Logistics = require('../logistics-model.js');
const Support = require('../support-model.js');
const Overview = require('../sales-overview-model.js');
const { SITE } = require('./config.cjs');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const PAGE = 1000;
// 독촉 대상에서 빼는 미입금(결제 조건 예외)은 거래 조건이라 공개 레포에 두지 않는다.
// 레포 밖 %LOCALAPPDATA%\\entropysales-mcp\\unpaid-exceptions.json 에 {"거래처 이름 일부": "사유"}로 둔다.
function loadUnpaidExceptions() {
  try { return JSON.parse(require('fs').readFileSync(require('path').join(require('./config.cjs').dataDir(), 'unpaid-exceptions.json'), 'utf8')); }
  catch (_) { return {}; }
}
const CONTRACT_FIELDS = ['name', 'contract_type', 'status', 'start_date', 'end_date', 'notice_date', 'auto_renewal', 'renewal_terms', 'territory',
  'channels', 'exclusive', 'price_terms', 'minimum_order', 'incoterms', 'currency', 'payment_terms', 'foc_terms', 'special_terms'];

// ── 공통 ──
const won = v => { const x = Math.round(Number(v) * 100) / 100; const w = Math.sign(x) * Math.round(Math.abs(x)); return w === 0 ? 0 : w; };
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const kstToday = (now = Date.now()) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
const kstStamp = (now = Date.now()) => new Date(now + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') + ' KST';
const who = email => String(email || '').split('@')[0];
const clampLimit = v => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_LIMIT) : DEFAULT_LIMIT; };
const like = s => '%' + String(s).replace(/[\\%_]/g, m => '\\' + m) + '%';

function period(args, today) {
  const start = args.start ?? today.slice(0, 4) + '-01-01';
  const end = args.end ?? today;
  if (!isDate(start) || !isDate(end) || start > end) throw new Error('기간은 YYYY-MM-DD 형식이고 시작일이 종료일보다 늦으면 안 됩니다.');
  return { start, end };
}

// 결과 목록을 limit으로 자르고 잘린 건수를 알려 준다.
function cut(rows, limit) {
  const n = clampLimit(limit);
  return { rows: rows.slice(0, n), total: rows.length, more: Math.max(0, rows.length - n) };
}

async function must(q) { const { data, error } = await q; if (error) throw new Error(error.message); return data; }
async function fetchAll(make) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = await must(make().range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
async function itemsFor(db, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...await must(db.from('invoice_items').select('*').in('invoice_id', ids.slice(i, i + 100))));
  return out;
}

// B2C 실적 RPC는 1년치를 한 번에 부르면 DB 시간 제한(약 8초)에 걸린다(2026-12-15 국내 B2C).
// 화면 '영업 전체'와 같이 분기로 나눠 차례로 부르고 합친다.
async function fetchB2c(db, fn, p) {
  const parts = [];
  for (const r of Overview.splitRange(p.start, p.end)) parts.push(await must(db.rpc(fn, r)));
  return Overview.mergeParts(parts, p.start, p.end);
}
// 자료가 조회 끝날짜까지 안 들어온 경우의 안내. 합계는 들어온 날까지의 값이다.
const coverageNote = (end, last) => last && last < end ? `자료는 ${last}까지 들어와 있다. 그 뒤 날짜는 합계에 없다.` : null;

// 미국 B2C 월별: 화면 계산(s.monthly)은 끝날짜까지 자료가 없는 채널을 빼서 모든 달이 $0이 됐다.
// 영업 전체 화면처럼 들어온 일별 자료를 채널 구분 없이 월로 더한다.
function usMonthly(data, channel) {
  const by = {};
  for (const r of data.daily || []) {
    if (channel && r.ch !== channel) continue;
    const m = String(r.d).slice(0, 7); by[m] = (by[m] || 0) + Math.round(Number(r.rev || 0) * 100);
  }
  return Object.keys(by).sort().map(k => [k, by[k]]);
}

function paidAmount(lines) { return won(lines.filter(x => x.sales_type === 'Paid').reduce((a, x) => a + InvoiceAmounts.amount(x), 0)); }
function orderRow(inv, lines) {
  return { 인보이스: inv.no, 거래처: inv.customer, 담당: inv.mgr, 발주일: inv.order_date, 상태: inv.status, 출고: inv.ship_status,
    입금일: inv.pay_date, 출고일: inv.ship_date, 유상금액_원: paidAmount(lines) };
}

// ── 순수 계산 (시험 대상) ──
const REGION_LABEL = { kr: '국내 B2B', global: '해외 B2B' };
// region: 'kr'(거래처 마스터 국가가 South Korea) · 'global'(그 밖) · 없음(둘 다). 화면 '영업 전체'와 같은 구분.
function shapeSales(invoices, items, customers, p, region) {
  const s = DashboardModel.summarizeSupply(DashboardModel.invoicesInRegion(invoices, customers, region), items, p, customers);
  const reg = r => won(DashboardModel.summarizeSupply(DashboardModel.invoicesInRegion(invoices, customers, r), items, p, customers).recordedRevenue);
  // 월별·거래처별은 등록금액(공급가액 + 확인필요) 기준. byMonth·byCustomer는 확인필요를 빼서
  // 국내 B2B(전부 과세 → 확인필요)가 0으로 보였다(2026-12-16).
  const byMonth = {}, byCustomer = {};
  for (const r of s.rows) {
    const m = String(r.invoice.order_date || '').slice(0, 7), c = r.invoice.customer || '미지정';
    byMonth[m] = (byMonth[m] || 0) + r.recordedRevenue; byCustomer[c] = (byCustomer[c] || 0) + r.recordedRevenue;
  }
  const top = Object.entries(byCustomer).map(([k, v]) => ({ 거래처: k, 등록금액_원: won(v) })).sort((a, b) => b.등록금액_원 - a.등록금액_원);
  return {
    기간: { start: p.start, end: p.end }, 거래처: p.customer || '전체', 구분: region ? REGION_LABEL[region] : '국내+해외 B2B',
    등록금액_원: won(s.recordedRevenue),
    ...(region ? {} : { 국내_B2B_등록금액_원: reg('kr'), 해외_B2B_등록금액_원: reg('global') }),
    공급가액_집계_원: won(s.revenue), 확인필요_원: won(s.pendingRevenue), 확인필요_건수: s.pendingCount,
    FOC_원: won(s.foc), Lost_원: won(s.lost),
    월별_등록금액_원: Object.fromEntries(Object.keys(byMonth).sort().map(k => [k, won(byMonth[k])])),
    거래처별: top, 제외: { 취소: s.cancelledCount, 가발주: s.provisionalCount, 가발주_금액_원: won(s.provisionalRevenue), 발주일_없음: s.missingDates },
    기준: '등록금액 = 공급가액 집계 + 확인필요(화면 영업 전체 카드와 같음). Paid 품목만, 취소·가발주 제외. 과세·세금 메모 건은 확인필요로 분리. 국내·해외는 거래처 마스터 국가로 나눔.',
  };
}

function shapeUnpaid(invoices, items, exceptions = {}) {
  const by = new Map();
  items.forEach(x => { if (!by.has(x.invoice_id)) by.set(x.invoice_id, []); by.get(x.invoice_id).push(x); });
  return invoices.filter(i => i.status === 'Ordered').map(inv => {
    const row = orderRow(inv, by.get(inv.id) || []);
    const ex = Object.keys(exceptions).find(k => String(inv.customer || '').includes(k));
    row.구분 = ex ? '예외: ' + exceptions[ex] : (String(inv.ship_status || '').startsWith('출고완료') ? '출고 후 미입금' : '출고 전 미입금');
    row.예외 = !!ex;
    return row;
  }).sort((a, b) => (a.예외 - b.예외) || String(a.발주일 || '').localeCompare(String(b.발주일 || '')));
}

// ── 도구 정의 ──
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const date = d => str(d + ' (YYYY-MM-DD)', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
const limitProp = { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `최대 건수(기본 ${DEFAULT_LIMIT})` };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const TOOLS = [
  {
    name: 'find_orders',
    description: 'B2B 주문(인보이스, 국내·해외)을 거래처·발주일 기간·상태로 찾는다. 유상(Paid) 금액은 화면과 같은 계산.',
    inputSchema: schema({ customer: str('거래처 이름 일부'), start: date('발주일 시작'), end: date('발주일 끝'),
      status: str('주문 상태', { enum: ['Ordered', 'Paid', 'Closed', 'Cancelled', 'Provisional'] }), limit: limitProp }),
    async run(db, a) {
      let q = () => { let x = db.from('invoices').select('*').order('order_date', { ascending: false });
        if (a.customer) x = x.ilike('customer', like(a.customer)); if (a.start) x = x.gte('order_date', a.start);
        if (a.end) x = x.lte('order_date', a.end); if (a.status) x = x.eq('status', a.status); return x; };
      const invs = await fetchAll(q);
      const c = cut(invs, a.limit);
      const items = await itemsFor(db, c.rows.map(i => i.id));
      return { 주문: c.rows.map(i => orderRow(i, items.filter(x => x.invoice_id === i.id))), 전체건수: c.total, 더있음: c.more, 링크: SITE + 'index.html' };
    },
  },
  {
    name: 'get_order',
    description: '인보이스 번호로 주문 한 건의 품목·금액·입금/출고 확인 기록·연결된 증빙을 본다.',
    inputSchema: schema({ no: str('인보이스 번호(예: ABC_20261020)') }, ['no']),
    async run(db, a) {
      const invs = await must(db.from('invoices').select('*').ilike('no', a.no.replace(/[\\%_]/g, m => '\\' + m)));
      if (!invs.length) return { 결과: '해당 번호의 주문이 없습니다.', 번호: a.no };
      const inv = invs[0];
      const [items, docs] = await Promise.all([itemsFor(db, [inv.id]),
        must(db.from('invoice_drive_documents').select('name,type,drive_file_id,created_at').eq('invoice_id', inv.id))]);
      return { ...orderRow(inv, items), 비고: inv.note, 운송장: inv.tracking_num,
        입금확인: inv.pay_verified_by ? `${who(inv.pay_verified_by)} ${String(inv.pay_verified_at).slice(0, 10)}` : '기록 없음',
        출고확인: inv.ship_verified_by ? `${who(inv.ship_verified_by)} ${String(inv.ship_verified_at).slice(0, 10)}` : '기록 없음',
        품목: items.map(x => ({ 품목: x.name, 바코드: x.barcode, 유형: x.sales_type, 수량: Number(x.qty), 단가: Number(x.price), 금액_원: won(InvoiceAmounts.amount(x)), 운송: InvoiceAmounts.shipModeLabel(x.ship_mode) })),
        증빙: docs.map(d => ({ 이름: d.name, 유형: d.type, 링크: 'https://drive.google.com/file/d/' + d.drive_file_id + '/view' })),
        링크: SITE + 'index.html' };
    },
  },
  {
    name: 'sales_summary',
    description: 'B2B 매출 합계(국내·해외 구분, 대시보드 영업 전체 카드와 같은 계산). 기간 기본값은 올해 1월 1일부터 오늘까지.',
    inputSchema: schema({ start: date('발주일 시작'), end: date('발주일 끝'), customer: str('거래처 이름(정확히)'),
      region: str('kr=국내 B2B, global=해외 B2B. 비우면 둘 다', { enum: ['kr', 'global'] }) }),
    async run(db, a, ctx) {
      const p = period(a, ctx.today);
      const [invoices, items, customers] = await Promise.all([
        fetchAll(() => db.from('invoices').select('*').order('id')), fetchAll(() => db.from('invoice_items').select('*').order('id')),
        must(db.from('customers').select('*'))]);
      return { ...shapeSales(invoices, items, customers, { ...p, customer: a.customer || '' }, a.region), 링크: SITE + 'index.html' };
    },
  },
  {
    name: 'unpaid_orders',
    description: '입금 전(Ordered) 주문 목록. 로컬 설정의 결제 조건 예외 거래처는 예외로 표시하고 맨 뒤에 둔다.',
    inputSchema: schema({ customer: str('거래처 이름 일부'), limit: limitProp }),
    async run(db, a, ctx) {
      let q = db.from('invoices').select('*').eq('status', 'Ordered');
      if (a.customer) q = q.ilike('customer', like(a.customer));
      const invs = await must(q);
      const rows = shapeUnpaid(invs, await itemsFor(db, invs.map(i => i.id)), ctx.unpaidExceptions);
      const c = cut(rows, a.limit);
      return { 미입금: c.rows, 전체건수: c.total, 더있음: c.more,
        예외_제외_합계_원: won(rows.filter(r => !r.예외).reduce((s, r) => s + r.유상금액_원, 0)), 링크: SITE + 'index.html' };
    },
  },
  {
    name: 'customer_info',
    description: '거래처 기본 정보(국가·세금 구분·공급률·상태)와 계약 조건 요약, 최근 주문 5건. 개인 연락처는 주지 않는다.',
    inputSchema: schema({ name: str('거래처 이름 일부') }, ['name']),
    async run(db, a) {
      const cs = await must(db.from('customers').select('id,name,code,mgr,country,tax,tax_status,biz_type,supply_rate,status,note').ilike('name', like(a.name)));
      if (!cs.length) return { 결과: '해당 거래처가 없습니다.', 검색어: a.name };
      const out = [];
      for (const c of cs.slice(0, 5)) {
        const [contracts, recent] = await Promise.all([
          must(db.from('contracts').select(CONTRACT_FIELDS.join(',')).eq('customer_id', c.id).order('start_date', { ascending: false })),
          must(db.from('invoices').select('no,order_date,status,ship_status').eq('customer', c.name).order('order_date', { ascending: false }).limit(5))]);
        const { id, ...info } = c;
        out.push({ ...info, 담당: c.mgr, 계약: contracts, 최근주문: recent });
      }
      return { 거래처: out, 더있음: Math.max(0, cs.length - 5) };
    },
  },
  {
    name: 'kr_b2c_sales',
    description: '국내 B2C 판매처별 관리 실적(주문일 기준, 결산 매출 아님). 기간 기본값은 올해 1월 1일부터 오늘까지.',
    inputSchema: schema({ start: date('시작일'), end: date('끝일'), seller: str('판매처 코드(지정하면 그 판매처만)') }),
    async run(db, a, ctx) {
      const p = period(a, ctx.today);
      const data = await fetchB2c(db, 'get_kr_b2c_sales', p);
      const s = KrB2c.summarize(data, a.seller ? 'SELLER:' + a.seller : 'ALL', 'month');
      return { 기간: p, 합계_원: won(s.total?.rev), 주문수: s.total?.orders,
        판매처별: (s.included || []).map(r => ({ 코드: r.code, 판매처: r.name, 유형: r.typeLabel, 매출_원: won(r.metrics.rev), 주문수: r.metrics.orders, 비중_퍼센트: r.sharePct })),
        합계에서_뺀_판매처: (s.excluded || []).map(r => ({ 판매처: r.name, 이유: r.reason, 매출_원: won(r.metrics.rev) })),
        월별_원: (s.monthly || []).map(m => ({ 월: m.key, 매출_원: won(m.total) })),
        기간전체적재: !!s.covered, 자료끝: s.coverageEnd, 주의: s.covered ? null : coverageNote(p.end, s.coverageEnd), 마지막반영: data?.loaded_at || null, 기준: '이지어드민 주문 상품행 기준 관리 실적', 링크: SITE + 'index.html' };
    },
  },
  {
    name: 'us_b2c_sales',
    description: '미국 B2C(아마존 등) 채널별 매출(USD). 합계는 채널별로 들어온 자료를 모두 더한 값(영업 전체 화면과 같음). 기간 기본값은 올해 1월 1일부터 오늘까지.',
    inputSchema: schema({ start: date('시작일'), end: date('끝일'), channel: str('채널 코드', { enum: UsB2c.CHANNELS }) }),
    async run(db, a, ctx) {
      const p = period(a, ctx.today);
      const data = await fetchB2c(db, 'get_us_b2c_sales', p);
      const s = UsB2c.summarize(data, a.channel || 'ALL', 'month');
      // 화면 계산은 기간 끝까지 자료가 없는 채널을 합계에서 뺀다. 마지막 하루이틀이 비는 일이 잦아
      // 합계가 $0이 되므로, 들어온 자료를 모두 더하고 채널별 자료 끝날짜를 함께 준다.
      const cards = s.cards;
      const sum = k => cards.reduce((t, c) => t + (c.metrics[k] || 0), 0);
      const notes = cards.filter(c => !c.covered).map(c => `${c.label}: ${coverageNote(p.end, c.coverageEnd) || '조회 기간 일부 자료 없음'}`);
      return { 기간: p, 합계: UsB2c.usd(sum('revCents')), 주문수: sum('orders'), 주의: notes.length ? notes : null,
        채널별: cards.map(c => ({ 채널: c.label, 매출: UsB2c.usd(c.metrics.revCents), 주문수: c.metrics.orders, 기간전체자료: c.covered, 자료끝: c.coverageEnd })),
        월별: usMonthly(data, a.channel).map(([k, c]) => ({ 월: k, 매출: UsB2c.usd(c) })), 링크: SITE + 'index.html' };
    },
  },
  {
    name: 'logistics_requests',
    description: '물류 요청(출고·샘플·퀵 등) 목록. 기본은 진행 중(요청·접수·준비중·보류) 건.',
    inputSchema: schema({ status: str('상태: open(진행 중, 기본)·all 또는 상태 코드', { enum: ['open', 'all', ...Object.keys(Logistics.STATUSES)] }),
      type: str('유형 코드', { enum: Object.keys(Logistics.TYPES) }), since: date('요청일 이후'), q: str('제목·상대처 검색어'), limit: limitProp }),
    async run(db, a) {
      const st = a.status || 'open';
      let q = () => { let x = db.from('logistics_requests').select('id,type_code,title_text,counterparty_text,requester_email,want_date,ship_mode_code,status_code,status_note_text,shipped_on,fassto_order_no,created_at').order('created_at', { ascending: false });
        if (st === 'open') x = x.in('status_code', Logistics.OPEN); else if (st !== 'all') x = x.eq('status_code', st);
        if (a.type) x = x.eq('type_code', a.type); if (a.since) x = x.gte('created_at', a.since);
        if (a.q) x = x.or(`title_text.ilike.${like(a.q)},counterparty_text.ilike.${like(a.q)}`); return x; };
      const c = cut(await fetchAll(q), a.limit);
      return { 요청: c.rows.map(r => ({ 제목: r.title_text, 유형: Logistics.TYPES[r.type_code] || r.type_code, 상태: Logistics.STATUSES[r.status_code] || r.status_code,
        상대처: r.counterparty_text, 요청자: who(r.requester_email), 희망일: r.want_date, 출고일: r.shipped_on, 상태메모: r.status_note_text,
        파스토주문: r.fassto_order_no, 요청일: String(r.created_at).slice(0, 10), 링크: SITE + 'logistics.html?id=' + r.id })), 전체건수: c.total, 더있음: c.more };
    },
  },
  {
    name: 'stock',
    description: '파스토 창고 가용 재고를 품목명·바코드·상품코드로 찾는다. 마지막 동기화 시각을 함께 준다.',
    inputSchema: schema({ q: str('품목명·바코드·상품코드 일부') }, ['q']),
    async run(db, a) {
      const p = like(a.q);
      const [rows, sync] = await Promise.all([
        must(db.from('logistics_fassto_stock').select('product_code,barcode,product_name,lot_text,expires_on,available_qty').or(`product_name.ilike.${p},barcode.ilike.${p},product_code.ilike.${p}`).limit(300)),
        must(db.from('logistics_fassto_sync').select('synced_at,error_text').order('synced_at', { ascending: false }).limit(1))]);
      const by = new Map();
      rows.forEach(r => { const k = r.product_code; const g = by.get(k) || { 상품코드: k, 품목: r.product_name, 바코드: r.barcode, 가용수량: 0, 로트: [] };
        g.가용수량 += Number(r.available_qty) || 0; g.로트.push({ 로트: r.lot_text, 유통기한: r.expires_on, 수량: r.available_qty }); by.set(k, g); });
      return { 재고: [...by.values()], 마지막동기화: sync[0]?.synced_at || null, 동기화오류: sync[0]?.error_text || null };
    },
  },
  {
    name: 'support_requests',
    description: '경영지원 요청(세금계산서·구매확인서·지급 등) 목록. 기본은 진행 중 건.',
    inputSchema: schema({ status: str('상태: open(진행 중, 기본)·all 또는 상태 코드', { enum: ['open', 'all', ...Object.keys(Support.STATUSES)] }),
      type: str('유형 코드', { enum: Object.keys(Support.TYPES) }), limit: limitProp }),
    async run(db, a) {
      const st = a.status || 'open';
      let q = () => { let x = db.from('support_requests').select('id,type_code,title_text,counterparty_text,requester_email,due_date,amount_text,status_code,status_note_text,flex_url,created_at').order('created_at', { ascending: false });
        if (st === 'open') x = x.in('status_code', Support.OPEN); else if (st !== 'all') x = x.eq('status_code', st);
        if (a.type) x = x.eq('type_code', a.type); return x; };
      const c = cut(await fetchAll(q), a.limit);
      return { 요청: c.rows.map(r => ({ 제목: r.title_text, 유형: Support.TYPE_LABELS[r.type_code] || r.type_code, 상태: Support.STATUSES[r.status_code] || r.status_code,
        상대처: r.counterparty_text, 금액: r.amount_text, 기한: r.due_date, 요청자: who(r.requester_email), 상태메모: r.status_note_text, Flex: r.flex_url ? '있음' : '없음',
        요청일: String(r.created_at).slice(0, 10), 링크: SITE + 'support.html?id=' + r.id })), 전체건수: c.total, 더있음: c.more };
    },
  },
  {
    name: 'tax_invoices',
    description: '매출 세금계산서 금액 원장(작성일 기준)과 거래처별 월 발행 상태. 기간 기본값은 올해 1월 1일부터 오늘까지.',
    inputSchema: schema({ start: date('작성일 시작'), end: date('작성일 끝'), customer: str('거래처 이름 일부'), limit: limitProp }),
    async run(db, a, ctx) {
      const p = period(a, ctx.today);
      const customers = await must(db.from('customers').select('id,name'));
      const names = Object.fromEntries(customers.map(c => [c.id, c.name]));
      const ids = a.customer ? customers.filter(c => c.name.includes(a.customer)).map(c => c.id) : null;
      if (ids && !ids.length) return { 결과: '해당 거래처가 없습니다.', 검색어: a.customer };
      let q = () => { let x = db.from('tax_invoice_amounts').select('approval_number,customer_id,written_date,issued_date,record_kind,currency,supply_amount,vat_amount,gross_amount')
        .gte('written_date', p.start).lte('written_date', p.end).order('written_date', { ascending: false });
        if (ids) x = x.in('customer_id', ids); return x; };
      const rows = await fetchAll(q);
      let r = db.from('tax_records').select('customer_id,month,status').gte('month', p.start.slice(0, 7)).lte('month', p.end.slice(0, 7));
      if (ids) r = r.in('customer_id', ids);
      const records = await must(r);
      const sum = k => won(rows.reduce((s, x) => s + Number(x[k] || 0), 0));
      const c = cut(rows, a.limit);
      return { 기간: p, 건수: rows.length, 공급가액_원: sum('supply_amount'), 세액_원: sum('vat_amount'), 합계_원: sum('gross_amount'),
        내역: c.rows.map(x => ({ 거래처: names[x.customer_id] || '미연결', 작성일: x.written_date, 발급일: x.issued_date, 구분: x.record_kind,
          공급가액_원: won(x.supply_amount), 세액_원: won(x.vat_amount), 합계_원: won(x.gross_amount), 승인번호_끝4: String(x.approval_number || '').slice(-4) })),
        더있음: c.more, 월별_발행상태: records.map(x => ({ 거래처: names[x.customer_id] || '미연결', 월: x.month, 상태: x.status })) };
    },
  },
  {
    name: 'pending_change_requests',
    description: '승인 대기 중인 변경 요청 목록(관리자는 전체, 그 외는 본인 요청만).',
    inputSchema: schema({ limit: limitProp }),
    async run(db, a) {
      const pending = [];
      for (let offset = 0; offset < 500; offset += 100) {
        const page = await must(db.rpc('list_change_requests', { p_limit: 100, p_offset: offset }));
        const reqs = page?.requests || [];
        pending.push(...reqs.filter(r => r.status === 'pending'));
        if (reqs.length < 100) break;
      }
      const c = cut(pending, a.limit);
      return { 대기: c.rows.map(r => ({ 요청자: who(r.requester_email), 요청일: String(r.created_at).slice(0, 10), 사유: r.reason, 버전: r.revision,
        작업수: Array.isArray(r.operations) ? r.operations.length : null, 수정요청됨: !!r.review_note })), 전체건수: c.total, 더있음: c.more, 링크: SITE + 'admin.html' };
    },
  },
];

async function runTool(db, name, args, now = Date.now(), unpaidExceptions = loadUnpaidExceptions()) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) throw new Error('없는 도구입니다: ' + name);
  const result = await tool.run(db, args || {}, { today: kstToday(now), unpaidExceptions });
  return { ...result, 조회시각: kstStamp(now) };
}

module.exports = { TOOLS, runTool, shapeSales, shapeUnpaid, cut, period, kstToday, kstStamp, won, loadUnpaidExceptions, DEFAULT_LIMIT, MAX_LIMIT };
