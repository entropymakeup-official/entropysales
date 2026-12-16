const {test, describe, before, after, beforeEach, afterEach} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createDatabase, harness, ADMIN, INVOICE} = require('./helpers/invoice-amount-db.cjs');

const MEMBER = '00000000-0000-0000-0000-000000000002';
const sql = name => fs.readFileSync(path.join(__dirname, '../sql', name), 'utf8');

// Production order: revisions → settlement evidence → self approval → free-order-closed → ship-no-evidence → provisional.
async function prepare() {
  const db = await createDatabase();
  await db.exec(`
    alter table public.invoice_drive_documents add column drive_file_id text, add column resource_key text,
      add column type text constraint invoice_drive_documents_type_check check (type in ('거래명세서','구매확인서','세금계산서','기타'));`);
  for (const file of ['request-revisions.sql', 'invoice-settlement-evidence.sql', 'settlement-self-approval.sql',
    'free-order-closed.sql', 'ship-no-evidence.sql', 'provisional-order-status.sql']) await db.exec(sql(file));
  return db;
}

describe('provisional order status (가발주)', () => {
  let db, h;
  before(async () => { db = await prepare(); h = harness(db); });
  after(async () => { if (db) await db.close(); });
  beforeEach(async () => { await db.exec('begin'); await h.login(MEMBER); });
  afterEach(async () => { await db.exec('rollback; reset role'); });

  const doc = (type, file = 'synthetic_file_0001') => ({table: 'invoice_drive_documents', action: 'insert', key: {}, before: null,
    values: {invoice_id: INVOICE, drive_file_id: file, name: `합성 ${type}`, type}});
  const statusOp = async values => ({table: 'invoices', action: 'update', key: {id: INVOICE}, before: await h.invoice(), values});
  const approve = async ops => {
    const pending = await h.submit(ops);
    await h.login(ADMIN);
    const r = (await h.query("select public.review_change_request_versioned($1::uuid,true,'합성 검토',1) r", [pending.id])).rows[0].r;
    await h.login(MEMBER);
    return r;
  };
  const header = {customer: 'Synthetic', mgr: 'M', order_date: '2026-12-07', pay_date: null, ship_date: null, foc: 0, note: ''};
  const lines = [{name: 'Synthetic A', barcode: '', sales_type: 'Paid', qty: 1, price: 10}];

  test('a new order can be registered as Provisional', async () => {
    const result = await approve([{action: 'invoice', id: null, before: null, invoice: {no: 'PROV_1', ...header, status: 'Provisional', ship_status: '준비중'}, items: lines}]);
    assert.equal(result.status, 'approved');
    await db.exec('reset role');
    const row = (await db.query("select status,ship_status from public.invoices where no='PROV_1'")).rows[0];
    assert.deepEqual(row, {status: 'Provisional', ship_status: '준비중'});
  });

  test('an existing order can move to Provisional and back to Ordered', async () => {
    assert.equal((await approve([await statusOp({status: 'Provisional'})])).status, 'approved');
    assert.equal((await h.invoice()).status, 'Provisional');
    assert.equal((await approve([await statusOp({status: 'Ordered'})])).status, 'approved');
    assert.equal((await h.invoice()).status, 'Ordered');
  });

  test('Provisional orders cannot carry a pay date, ship date or shipped status', async () => {
    await approve([await statusOp({status: 'Provisional'})]);
    await assert.rejects(async () => approve([await statusOp({pay_date: '2026-12-07'})]), /invoices_provisional_unsettled/);
    await assert.rejects(async () => approve([await statusOp({ship_status: '출고완료(증빙없음)', ship_date: '2026-12-07'})]), /invoices_provisional_unsettled/);
    await assert.rejects(async () => approve([doc('선적서류'), await statusOp({ship_status: '출고완료', ship_date: '2026-12-07'})]), /invoices_provisional_unsettled/);
  });

  test('payment still needs evidence when a Provisional order is confirmed as Paid', async () => {
    await approve([await statusOp({status: 'Provisional'})]);
    await assert.rejects(async () => h.submit([await statusOp({status: 'Paid', pay_date: '2026-12-07'})]), /EVIDENCE_REQUIRED/);
  });

  test('unknown status values are still rejected', async () => {
    await assert.rejects(async () => h.submit([await statusOp({status: 'Forecast'})]), /INVALID_STATUS/);
  });

  test('migration refuses to install twice', async () => {
    await db.exec('reset role');
    await assert.rejects(() => db.exec(sql('provisional-order-status.sql')), /already installed/);
  });

  test('rollback stops while Provisional orders remain', async () => {
    await approve([await statusOp({status: 'Provisional'})]);
    await db.exec('reset role');
    await assert.rejects(() => db.exec(sql('provisional-order-status-rollback.sql')), /Provisional invoices remain/);
  });
});

test('rollback restores the previous status rule', async () => {
  const db = await prepare();
  try {
    await db.exec(sql('provisional-order-status-rollback.sql'));
    const def = (await db.query("select pg_get_functiondef('approval_private.check_values(text,jsonb,boolean)'::regprocedure) d")).rows[0].d;
    assert.ok(!def.includes("'Provisional'"));
    assert.ok(def.includes("not in ('Ordered','Paid','Closed','Cancelled')"));
    const c = (await db.query("select count(*)::int n from pg_constraint where conname='invoices_provisional_unsettled'")).rows[0].n;
    assert.equal(c, 0);
  } finally { await db.close(); }
});
