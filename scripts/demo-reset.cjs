#!/usr/bin/env node
// LOCAL DEMO ONLY: xóa dữ liệu nghiệp vụ của cơ sở demo NM-HD để chạy lại `npm run demo:flow` (hoặc bấm tay) từ đầu.
//
//   npm run demo:reset               # xóa rồi chạy lại: npm run demo:flow
//   npm run demo:reset -- --dry-run  # chỉ liệt kê số dòng sẽ xóa theo bảng
//
// Giữ lại (bước setup của demo:flow vốn idempotent): cơ sở, cơ cấu tổ chức, chính sách cơ sở, nhân sự, phân công, hợp đồng,
// hồ sơ thuế, phương án lương, tài khoản tt.hd1/tt.hd2/qd.hd/kt.hd và quyền của họ. Giữ cả nhật ký kiểm toán: audit_log
// nối chuỗi băm, xóa một dòng là làm hỏng kiểm tra toàn vẹn của cả hệ thống.
// Xóa: mọi dòng còn lại trỏ (trực tiếp hoặc qua chuỗi khóa ngoại) tới cơ sở, đơn vị hay nhân sự NM-HD: kỳ công, lịch ca,
// mẫu xoay ca, OT, file và lượt chấm công, công ngày, giải trình, xác nhận/chốt/khóa, kỳ lương, bảng lương, phiếu lương,
// CCCD mô phỏng, thông báo… Không đụng tới dữ liệu của các nhà máy khác.
//
// Dữ liệu kỳ đã khóa được trigger bảo vệ bất biến, nên phần xóa chạy với session_replication_role = replica (cần
// superuser, như cụm demo local). Khi đó khóa ngoại cũng không được kiểm tra, nên script tự dò đồ thị khóa ngoại tới mức
// cố định và dừng lại nếu một bảng được giữ còn trỏ tới dòng sắp xóa.
const { createHash } = require('node:crypto');
const { existsSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const root = resolve(__dirname, '..');
for (const file of [resolve(root, '.env'), resolve(root, 'backend/.env')]) if (existsSync(file)) process.loadEnvFile(file);
const dryRun = process.argv.includes('--dry-run');
function fail(message) { console.error('demo:reset: ' + message); process.exit(1); }

// Phải khớp scripts/demo-flow.cjs: mã đơn vị, nhân sự HD00001…HD00016 và cách sinh UUID ổn định.
const SITE_CODE = 'NM-HD';
const UNIT_CODES = ['NM-HD', 'NM-HD-BLOCK', 'NM-HD-D1', 'NM-HD-D1-T1', 'NM-HD-D1-T2'];
const EMPLOYEE_CODES = Array.from({ length: 16 }, (_, i) => 'HD' + String(i + 1).padStart(5, '0'));
function id(name) {
  const bytes = createHash('sha256').update('hrtp-demo-flow:' + name).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Bảng gốc: không xóa, nhưng mọi dòng trỏ tới các dòng gốc này đều thuộc dữ liệu demo.
const ROOTS = {
  site: { codes: [SITE_CODE], id: code => id('site:' + code) },
  org_unit: { codes: UNIT_CODES, id: code => id('org:' + code) },
  employee: { codes: EMPLOYEE_CODES, id: code => id('employee:' + code) },
};
// Dữ liệu nền do bước setup tạo (hoặc dùng chung): giữ nguyên, không lần theo.
const KEEP = new Set([
  'site', 'org_unit', 'employee', 'org_unit_version', 'site_policy', 'org_assignment', 'employment_contract', 'tax_profile',
  'employee_pay_plan', 'employee_pay_plan_version', 'user_account', 'role_assignment', 'password_history', 'web_session',
  'audit_log', 'audit_integrity_check', 'cache_version',
]);

const databaseUrl = process.env.POSTGRES_PASSWORD
  ? `postgresql://hrtp_demo:${encodeURIComponent(process.env.POSTGRES_PASSWORD)}@127.0.0.1:${process.env.DB_PORT || 5434}/hrtp_demo?schema=public&connection_limit=1&connect_timeout=5`
  : process.env.DATABASE_URL;
if (!databaseUrl) fail('không tìm thấy POSTGRES_PASSWORD (.env) hoặc DATABASE_URL (backend/.env).');
const dbUrl = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost'].includes(dbUrl.hostname) || dbUrl.pathname !== '/hrtp_demo') fail('chỉ chạy với CSDL demo local hrtp_demo, không phải ' + dbUrl.hostname + dbUrl.pathname + '.');
const db = new PrismaClient({ datasourceUrl: dbUrl.href });

const q = name => '"' + name.replaceAll('"', '""') + '"';
const tuple = (alias, cols) => '(' + cols.map(c => alias + '.' + q(c)).join(', ') + ')';

(async () => {
  await db.$transaction(async tx => {
    const [{ rolsuper }] = await tx.$queryRawUnsafe('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
    if (!rolsuper) fail('cần tài khoản PostgreSQL superuser (cụm demo local) để bỏ qua trigger bảo vệ kỳ đã khóa.');

    // Gốc: chỉ nhận đúng các dòng demo:flow tạo (mã và UUID ổn định cùng khớp), để không bao giờ chạm dữ liệu khác.
    for (const [table, spec] of Object.entries(ROOTS)) {
      const rows = await tx.$queryRawUnsafe(`SELECT id::text AS id, code FROM ${q(table)} WHERE code = ANY($1::text[])`, spec.codes);
      for (const row of rows) if (row.id !== spec.id(row.code)) fail(`${table} ${row.code} không do demo:flow tạo (khác UUID), không xóa.`);
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE ${q('root_' + table)} ON COMMIT DROP AS SELECT * FROM ${q(table)} WHERE id = ANY($1::uuid[])`, rows.map(r => r.id));
    }
    const [{ n: rootCount }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM root_org_unit`);
    if (!rootCount) { console.log('Chưa có cơ sở demo ' + SITE_CODE + ': không có gì để xóa.'); return; }

    const edges = await tx.$queryRawUnsafe(`
      SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
             array_agg(a.attname::text ORDER BY k.ord) AS cols, array_agg(af.attname::text ORDER BY k.ord) AS pcols
      FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey, c.confkey) WITH ORDINALITY AS k(attnum, fattnum, ord)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = k.fattnum
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
      GROUP BY c.oid, c.conrelid, c.confrelid`);
    const pkRows = await tx.$queryRawUnsafe(`
      SELECT i.indrelid::regclass::text AS tbl, array_agg(a.attname::text ORDER BY k.ord) AS cols
      FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      JOIN pg_class t ON t.oid = i.indrelid AND t.relnamespace = 'public'::regnamespace
      WHERE i.indisprimary GROUP BY i.indrelid`);
    const pk = Object.fromEntries(pkRows.map(r => [r.tbl, r.cols]));

    // Tập dòng sẽ xóa của từng bảng, mở rộng tới mức cố định theo khóa ngoại (kể cả khóa tự tham chiếu).
    const sets = {}; // table -> temp table name
    const setOf = table => (ROOTS[table] ? 'root_' + table : sets[table]);
    for (let changed = true; changed;) {
      changed = false;
      for (const e of edges) {
        const parentSet = setOf(e.parent);
        if (!parentSet || KEEP.has(e.child)) continue;
        if (!pk[e.child]) fail('bảng ' + e.child + ' không có khóa chính, không xóa an toàn được.');
        if (!sets[e.child]) {
          sets[e.child] = 'del_' + e.child;
          await tx.$executeRawUnsafe(`CREATE TEMP TABLE ${q(sets[e.child])} ON COMMIT DROP AS SELECT * FROM ${q(e.child)} LIMIT 0`);
        }
        const added = await tx.$executeRawUnsafe(`
          INSERT INTO ${q(sets[e.child])} SELECT c.* FROM ${q(e.child)} c
          WHERE ${tuple('c', e.cols)} IN (SELECT ${tuple('p', e.pcols)} FROM ${q(setOf(e.parent))} p)
            AND NOT EXISTS (SELECT 1 FROM ${q(sets[e.child])} d WHERE ${tuple('d', pk[e.child])} = ${tuple('c', pk[e.child])})`);
        if (added) changed = true;
      }
    }

    // Bảng được giữ không được trỏ tới dòng sắp xóa (khóa ngoại sẽ không được kiểm tra trong lúc xóa).
    for (const e of edges) {
      if (!sets[e.parent] || !(KEEP.has(e.child))) continue;
      const [{ n }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${q(e.child)} c WHERE ${tuple('c', e.cols)} IN (SELECT ${tuple('p', e.pcols)} FROM ${q(sets[e.parent])} p)`);
      if (n) fail(`${n} dòng của bảng giữ lại ${e.child} trỏ tới ${e.parent} sắp xóa; thêm/bớt bảng trong KEEP rồi chạy lại.`);
    }

    const counts = [];
    for (const [table, temp] of Object.entries(sets)) {
      const [{ n }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${q(temp)}`);
      if (n) counts.push([table, n]);
    }
    counts.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const total = counts.reduce((sum, [, n]) => sum + n, 0);
    console.log(`Dữ liệu nghiệp vụ của cơ sở demo ${SITE_CODE}: ${total} dòng ở ${counts.length} bảng`);
    for (const [table, n] of counts) console.log('  ' + String(n).padStart(7) + '  ' + table);
    if (dryRun) { console.log('\n--dry-run: không xóa gì.'); return; }
    if (!total) { console.log('Không có gì để xóa.'); return; }

    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    for (const [table] of counts)
      await tx.$executeRawUnsafe(`DELETE FROM ${q(table)} t USING ${q(sets[table])} d WHERE ${tuple('t', pk[table])} = ${tuple('d', pk[table])}`);
    console.log(`\n✓ Đã xóa ${total} dòng.`);
  }, { timeout: 600000, maxWait: 10000 });

  if (!dryRun) {
    rmSync(resolve(root, '.local/demo-flow'), { recursive: true, force: true });
    console.log('  Đã xóa file sinh ra ở .local/demo-flow. Chạy lại: npm run demo:flow (có thể kèm --until attendance|lock).');
  }
})().catch(error => fail(error.message)).finally(() => db.$disconnect());
