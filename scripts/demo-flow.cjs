#!/usr/bin/env node
// LOCAL DEMO ONLY — dựng trọn luồng Chấm công → OT → Tính lương cho một cơ sở demo nhỏ, để trình diễn từ đầu đến cuối.
//
//   npm run demo:flow                       # chạy hết: dữ liệu nền → chấm công + OT → TT/QĐ chốt → KT khóa → tính lương → phiếu lương
//   npm run demo:flow -- --until attendance # dừng sau bước chấm công, để bấm tay các bước sau trên giao diện
//   npm run demo:flow -- --until lock       # khóa kỳ công và tạo sẵn kỳ lương: Kế toán bấm tính lương trực tiếp khi demo
//   npm run demo:flow -- --month 2026-11    # kỳ công/lương khác (mặc định: kỳ gần nhất đã chốt ngày 25)
//
// Vì sao một cơ sở riêng: khóa kỳ công đòi MỌI tổ/phân xưởng của cơ sở đã xác nhận và MỌI kỳ trước đã khóa. Dữ liệu lịch sử
// của các nhà máy có sẵn (Bắc Ninh ~1.100 người, từ tháng 8) không thể đi hết luồng đó trong một buổi demo. Cơ sở NM-HD
// chỉ có 1 phân xưởng, 2 tổ, 16 người và kỳ đầu tiên chính là kỳ demo, nên luồng chạy trọn vẹn qua đúng các API thật.
//
// Phần ghi thẳng CSDL (giống seed và các bộ test tích hợp): cơ cấu tổ chức, nhân sự, hợp đồng, hồ sơ thuế, phương án lương,
// tài khoản demo, và các đề xuất OT đã duyệt của những ngày đã qua — API cố ý cấm duyệt OT hồi tố.
// Mọi bước nghiệp vụ còn lại đi qua API: kỳ công, lịch ca (TT lập → QĐ duyệt), nhập file chấm công, giải trình (TT → QĐ),
// xác nhận tổ (TT), chốt phân xưởng (QĐ), khóa kỳ (KT), kỳ lương, tính lương, duyệt, khóa và xuất phiếu lương.
// Chạy lại an toàn: bước nào đã xong thì bỏ qua.
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');
const { HrtpApi, SHIFTS, rng, between } = require('../tools/punch-simulator/lib/core.cjs');

const root = resolve(__dirname, '..');
for (const file of [resolve(root, '.env'), resolve(root, 'backend/.env')]) if (existsSync(file)) process.loadEnvFile(file);

// ---------- tham số ----------
const STAGES = ['setup', 'attendance', 'confirm', 'lock', 'payroll', 'payslip'];
const STAGE_LABELS = {
  setup: 'Dữ liệu nền cơ sở demo', attendance: 'Lịch ca, OT, chấm công, giải trình', confirm: 'TT xác nhận tổ, QĐ chốt phân xưởng',
  lock: 'KT khóa kỳ công', payroll: 'Tính lương, duyệt và khóa bảng lương', payslip: 'Phát hành phiếu lương bảo mật',
};
const argv = process.argv.slice(2);
const option = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const until = option('--until') ?? 'payslip';
if (!STAGES.includes(until)) fail('--until phải là một trong: ' + STAGES.join(', '));
const runs = stage => STAGES.indexOf(stage) <= STAGES.indexOf(until);

const SITE = { code: 'NM-HD', name: 'Nhà máy Hải Dương', region: 'II', prefix: 'HD' };
const UNITS = [
  { code: 'NM-HD', name: 'Nhà máy Hải Dương', type: 'SITE', level: 2, parent: 'COMPANY' },
  { code: 'NM-HD-BLOCK', name: 'Khối Sản xuất trực tiếp', type: 'BLOCK', level: 3, parent: 'NM-HD' },
  { code: 'NM-HD-D1', name: 'Phân xưởng Lắp ráp', type: 'DEPARTMENT', level: 4, parent: 'NM-HD-BLOCK', costCenterCode: 'CC-HD-D1', accountingAccount: '622' },
  { code: 'NM-HD-D1-T1', name: 'Tổ Lắp ráp 1 (ca sáng)', type: 'TEAM', level: 5, parent: 'NM-HD-D1' },
  { code: 'NM-HD-D1-T2', name: 'Tổ Lắp ráp 2 (ca đêm)', type: 'TEAM', level: 5, parent: 'NM-HD-D1' },
];
const TEAMS = [
  { code: 'NM-HD-D1-T1', shift: 'A', tt: 'tt.hd1' },
  { code: 'NM-HD-D1-T2', shift: 'C', tt: 'tt.hd2' },
];
const ACCOUNTS = [
  { username: 'tt.hd1', role: 'TT', scope: 'NM-HD-D1-T1', name: 'Tổ trưởng Tổ Lắp ráp 1 — Hải Dương' },
  { username: 'tt.hd2', role: 'TT', scope: 'NM-HD-D1-T2', name: 'Tổ trưởng Tổ Lắp ráp 2 — Hải Dương' },
  { username: 'qd.hd', role: 'QD', scope: 'NM-HD-D1', name: 'Quản đốc Phân xưởng Lắp ráp — Hải Dương' },
  { username: 'kt.hd', role: 'KT', scope: 'NM-HD', name: 'Kế toán tiền lương — Hải Dương' },
];
const PER_TEAM = 8;
const PLAN_FROM = '2026-10-01'; // phiên bản đầu của cấu phần MP_LUONG_THOI_GIAN (npm run demo:payroll)
const TIME_COMPONENT = 'MP_LUONG_THOI_GIAN';

// ---------- tiện ích ----------
function fail(message) { console.error('demo:flow — ' + message); process.exit(1); }
const pad = n => String(n).padStart(2, '0');
const date = text => new Date(text + 'T00:00:00.000Z');
const key = value => value.toISOString().slice(0, 10);
const addDays = (text, days) => { const d = date(text); d.setUTCDate(d.getUTCDate() + days); return key(d); };
const weekday = text => date(text).getUTCDay(); // 0 = Chủ nhật
const at = (day, hhmm) => new Date(day + 'T' + hhmm + ':00+07:00');
const vnToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const vnDate = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const vnTime = ms => new Date(ms + 7 * 3600000).toISOString().slice(11, 19);
const iso = ms => new Date(ms).toISOString();
function id(name) { // UUID ổn định như seed, để chạy lại không nhân đôi
  const bytes = createHash('sha256').update('hrtp-demo-flow:' + name).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const step = title => console.log('\n▶ ' + title);
const info = text => console.log('  · ' + text);
const sleep = ms => new Promise(done => setTimeout(done, ms));

// ---------- kết nối ----------
const password = process.env.DEMO_PASSWORD;
if (!password) fail('đặt DEMO_PASSWORD trong .env rồi chạy npm run demo:setup trước.');
const databaseUrl = process.env.POSTGRES_PASSWORD
  ? `postgresql://hrtp_demo:${encodeURIComponent(process.env.POSTGRES_PASSWORD)}@127.0.0.1:${process.env.DB_PORT || 5434}/hrtp_demo?schema=public&connection_limit=5&connect_timeout=5&pool_timeout=30&socket_timeout=120`
  : process.env.DATABASE_URL;
if (!databaseUrl) fail('không tìm thấy POSTGRES_PASSWORD (.env) hoặc DATABASE_URL (backend/.env).');
const dbUrl = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost'].includes(dbUrl.hostname) || dbUrl.pathname !== '/hrtp_demo') fail('chỉ chạy với CSDL demo local hrtp_demo, không phải ' + dbUrl.hostname + dbUrl.pathname + '.');
const apiBase = `http://127.0.0.1:${process.env.API_PORT || process.env.PORT || '3000'}/api`;
const hrKey = Buffer.from(process.env.HR_DATA_KEY || '', 'base64');
if (hrKey.length !== 32) fail('thiếu HR_DATA_KEY 32 byte trong .env (phải trùng khóa backend đang dùng).');
if (!existsSync(resolve(root, 'backend/dist/common/data-crypto.js'))) {
  console.log('Build backend (cần hàm mã hóa dữ liệu lương)…');
  if (spawnSync('npm', ['run', 'build', '--workspace', 'backend'], { cwd: root, stdio: 'inherit' }).status !== 0) fail('build backend thất bại.');
}
const { cipherText } = require('../backend/dist/common/data-crypto.js');
const db = new PrismaClient({ datasourceUrl: dbUrl.href });
const sessions = {};
async function as(username) {
  if (!sessions[username]) { const api = new HrtpApi(apiBase); await api.login(username, password); sessions[username] = api; }
  return sessions[username];
}
/** API call that throws with the server message, so the demo stops at the first broken business rule. */
async function call(username, path, body, method) { return (await as(username)).must(path, body, method); }
async function attempt(username, path, body) { return (await as(username)).request(path, body); }
const list = items => items.map(item => '      - ' + (item.code ? item.code + ': ' : '') + item.message + (item.employeeCode ? ' (' + item.employeeCode + ')' : '') + (item.workDate ? ' ngày ' + item.workDate : '')).join('\n');

// ---------- kỳ ----------
function defaultMonth() {
  const today = vnToday();
  const [y, m, d] = today.split('-').map(Number);
  // Kỳ chốt ngày 25: lấy kỳ gần nhất đã kết thúc trước hôm nay.
  const month = d > 25 ? m : m - 1;
  return month === 0 ? `${y - 1}-12` : `${y}-${pad(month)}`;
}
const month = option('--month') ?? defaultMonth();
if (!/^\d{4}-\d{2}$/.test(month)) fail('--month phải có dạng YYYY-MM.');
const [year, monthNo] = month.split('-').map(Number);
const previousMonth = monthNo === 1 ? `${year - 1}-12` : `${year}-${pad(monthNo - 1)}`;
const nextMonth = monthNo === 12 ? `${year + 1}-01` : `${year}-${pad(monthNo + 1)}`;
const PERIOD = {
  from: previousMonth + '-26', to: month + '-25',
  attendanceCode: `GL-CC-${year}-${pad(monthNo)}-${SITE.prefix}`, payrollCode: `GL-PL-${year}-${pad(monthNo)}-${SITE.prefix}`,
  paymentDate: nextMonth + '-10',
};
if (PERIOD.to >= vnToday()) fail(`kỳ ${month} (${PERIOD.from} → ${PERIOD.to}) chưa kết thúc; chọn tháng trước bằng --month.`);
const days = []; for (let d = PERIOD.from; d <= PERIOD.to; d = addDays(d, 1)) days.push(d);
const workDays = days.filter(d => weekday(d) !== 0);
const sundays = days.filter(d => weekday(d) === 0);

// ---------- dữ liệu nhân sự mô phỏng (xác định theo mã) ----------
const FAMILIES = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Ngô', 'Dương', 'Đinh', 'Mai', 'Phan'];
const GIVEN = { FEMALE: ['Anh', 'Linh', 'Hương', 'Trang', 'Hà', 'Thảo', 'Ngọc', 'Lan', 'Yến', 'Hằng', 'Nhung', 'Phương'], MALE: ['Hùng', 'Minh', 'Tuấn', 'Dũng', 'Huy', 'Long', 'Nam', 'Sơn', 'Thành', 'Đức', 'Trung', 'Hải'] };
const MIDDLE = { FEMALE: ['Thị', 'Thu', 'Ngọc', 'Thanh', 'Mai'], MALE: ['Văn', 'Quang', 'Minh', 'Đức', 'Hữu'] };
function people() {
  const out = [];
  TEAMS.forEach((team, t) => {
    for (let n = 0; n < PER_TEAM; n++) {
      const serial = t * PER_TEAM + n + 1, code = SITE.prefix + String(serial).padStart(5, '0');
      const h = createHash('sha256').update('hrtp-demo-flow-person:' + code).digest();
      const gender = serial % 5 < 3 ? 'FEMALE' : 'MALE';
      const birthYear = 1985 + (h[3] % 17);
      out.push({
        code, team: team.code, index: n, gender,
        fullName: `${FAMILIES[h[0] % FAMILIES.length]} ${MIDDLE[gender][h[1] % MIDDLE[gender].length]} ${GIVEN[gender][h[2] % GIVEN[gender].length]}`,
        dob: `${birthYear}-${pad(1 + (h[4] % 12))}-${pad(1 + (h[5] % 28))}`,
        hireDate: `${2023 + (serial % 3)}-${pad(1 + (serial % 9))}-${pad(1 + (serial % 20))}`,
        salary: String(7200000 + (h[6] % 10) * 250000 + (n === 0 ? 1500000 : 0)),
        idNumber: '030' + (gender === 'FEMALE' ? '1' : '0') + String(birthYear).slice(2) + String(100000 + (h[7] * 251 + serial) % 900000),
      });
    }
  });
  return out;
}
const PEOPLE = people();

// ---------- kịch bản công + OT ----------
// Tổ 1 làm ca A (06–14), OT 14–16 thứ Ba/Năm cho 5 người, OT Chủ nhật thứ hai 07–11 cho 4 người (hệ số ngày nghỉ tuần)
// và OT đêm 22–24 thứ Bảy thứ ba cho 3 người (hệ số OT ngày thường + phụ cấp làm đêm).
// Tổ 2 làm ca C (22–06 hôm sau, ca đêm bắc cầu), OT nối tiếp 06–08 sáng thứ Năm cho 4 người.
// Ngoại lệ cố ý: 1 lượt quên quẹt ra (ERR → giải trình TT → QĐ duyệt), 2 lượt đi muộn (cảnh báo LATE).
function scenario() {
  const ot = [];
  const t1 = PEOPLE.filter(p => p.team === TEAMS[0].code), t2 = PEOPLE.filter(p => p.team === TEAMS[1].code);
  for (const d of workDays) {
    if ([2, 4].includes(weekday(d))) ot.push({ team: TEAMS[0].code, workDate: d, start: at(d, '14:00'), end: at(d, '16:00'), members: t1.slice(0, 5), title: 'Tăng ca hoàn thành đơn hàng lắp ráp', kind: 'after' });
    if (weekday(d) === 4 && d < addDays(PERIOD.to, -1)) ot.push({ team: TEAMS[1].code, workDate: d, start: at(addDays(d, 1), '06:00'), end: at(addDays(d, 1), '08:00'), members: t2.slice(0, 4), title: 'Tăng ca nối ca đêm — giao hàng sáng', kind: 'after' });
  }
  if (sundays[1]) ot.push({ team: TEAMS[0].code, workDate: sundays[1], start: at(sundays[1], '07:00'), end: at(sundays[1], '11:00'), members: t1.slice(0, 4), title: 'Tăng ca Chủ nhật — kiểm kê chuyền', kind: 'rest' });
  const nightDay = workDays.filter(d => weekday(d) === 6)[2];
  if (nightDay) ot.push({ team: TEAMS[0].code, workDate: nightDay, start: at(nightDay, '22:00'), end: at(addDays(nightDay, 1), '00:00'), members: t1.slice(5, 8), title: 'Tăng ca đêm — bảo trì chuyền lắp ráp', kind: 'separate' });
  const firstWeekday = wd => workDays.find(d => weekday(d) === wd && d > addDays(PERIOD.from, 2));
  const missingOut = { code: t1[2].code, workDate: firstWeekday(3) };
  const late = [{ code: t1[6].code, workDate: firstWeekday(5), minutes: 7 }, { code: t2[5].code, workDate: workDays.filter(d => weekday(d) === 1)[1], minutes: 9 }];
  return { ot, missingOut, late };
}
const PLAN = scenario();

// =====================================================================================================================
async function setup() {
  step(STAGE_LABELS.setup + ' (' + SITE.code + ' — ' + SITE.name + ')');
  const company = await db.orgUnit.findUnique({ where: { code: 'COMPANY' }, include: { versions: { orderBy: { effectiveFrom: 'asc' }, take: 1 } } });
  if (!company) fail('chưa có dữ liệu doanh nghiệp: chạy npm run demo:setup trước.');
  // Đơn vị con phải nằm trong hiệu lực của đơn vị cha (trigger check_org_tree): bắt đầu cùng ngày với công ty.
  const ORG_FROM = key(company.versions[0].effectiveFrom);
  const startOf = hire => (hire > ORG_FROM ? hire : ORG_FROM);
  const template = await db.userAccount.findUnique({ where: { username: 'ad.demo' } });
  if (!template) fail('chưa có tài khoản demo: chạy npm run demo:setup (hoặc npm run demo:accounts) trước.');
  const component = await db.salaryComponent.findFirst({ where: { code: TIME_COMPONENT } });
  if (!component) fail('chưa có cấu hình lương mẫu ' + TIME_COMPONENT + ': chạy npm run demo:payroll trước.');
  const job = await db.jobTitle.findFirst({ where: { code: 'JOB-F' } });
  const ktActor = await db.userAccount.findUnique({ where: { username: 'kt.all' } }) ?? template;
  const owner = await db.orgUnit.findUnique({ where: { code: SITE.code } });
  if (owner && owner.id !== id('org:' + SITE.code)) fail('mã đơn vị ' + SITE.code + ' đã có dữ liệu khác, không ghi đè.');

  await db.$transaction(async tx => {
    await tx.site.upsert({ where: { code: SITE.code }, update: {}, create: { id: id('site:' + SITE.code), code: SITE.code, name: SITE.name, address: 'Khu công nghiệp mô phỏng — địa điểm phục vụ đồ án', wageRegionCode: SITE.region } });
    const unitId = code => (code === 'COMPANY' ? company.id : id('org:' + code));
    for (const unit of UNITS) {
      await tx.orgUnit.upsert({ where: { id: unitId(unit.code) }, update: {}, create: { id: unitId(unit.code), code: unit.code } });
      await tx.orgUnitVersion.upsert({ where: { id: id('version:' + unit.code) }, update: {}, create: {
        id: id('version:' + unit.code), orgUnitId: unitId(unit.code), parentId: unitId(unit.parent), siteId: id('site:' + SITE.code), name: unit.name,
        type: unit.type, level: unit.level, costCenterCode: unit.costCenterCode ?? null, accountingAccount: unit.accountingAccount ?? null, effectiveFrom: date(ORG_FROM) } });
    }
    await tx.sitePolicy.upsert({ where: { id: id('policy:cutoff:' + SITE.code) }, update: {}, create: {
      id: id('policy:cutoff:' + SITE.code), orgUnitId: unitId(SITE.code), policyKey: 'CUTOFF_DAY', value: 25, status: 'SIMULATION', decisionReference: 'HRTP-SIM-2026-V1 / DEC-03', effectiveFrom: date(ORG_FROM) } });

    for (const p of PEOPLE) {
      const employeeId = id('employee:' + p.code);
      await tx.employee.upsert({ where: { id: employeeId }, update: {}, create: {
        id: employeeId, code: p.code, fullName: p.fullName, gender: p.gender, dob: date(p.dob), hireDate: date(p.hireDate),
        email: p.code.toLowerCase() + '@example.invalid', jobTitleId: job?.id ?? null } });
      await tx.orgAssignment.upsert({ where: { id: id('assignment:' + p.code) }, update: {}, create: {
        id: id('assignment:' + p.code), employeeId, orgUnitId: unitId(p.team), isPrimary: true, allocationRatio: '100', effectiveFrom: date(startOf(p.hireDate)) } });
      if (!(await tx.employmentContract.findUnique({ where: { id: id('contract:' + p.code) } })))
        await tx.employmentContract.create({ data: {
          id: id('contract:' + p.code), employeeId, number: 'HD-HD-' + p.code, type: 'INDEFINITE', status: 'ACTIVE', startDate: date(p.hireDate),
          signedDate: date(addDays(p.hireDate, -3)), salaryCipher: cipherText(hrKey, p.salary), salaryBasis: 'MONTHLY', insuranceEligible: true } });
      await tx.taxProfile.upsert({ where: { id: id('tax:' + p.code) }, update: {}, create: {
        id: id('tax:' + p.code), employeeId, residency: 'RESIDENT', reason: 'Hồ sơ thuế mô phỏng — cơ sở demo', dataStatus: 'SIMULATION', effectiveFrom: date(p.hireDate) } });
      if (!(await tx.employeePayPlan.findUnique({ where: { employeeId } })))
        await tx.employeePayPlan.create({ data: { id: id('payplan:' + p.code), employeeId, versions: { create: {
          name: 'Lương thời gian theo công', payMode: 'MONTHLY', status: 'SIMULATION', decisionReference: 'QĐ-LUONG-HD-2026', reason: 'Phương án lương mô phỏng cho cơ sở demo',
          effectiveFrom: date(PLAN_FROM), createdById: ktActor.id,
          lines: [{ componentId: component.id, role: 'BASE', sourceType: 'TIME', formulaCode: 'LUONG_TG', sourceReference: 'Hợp đồng lao động', allocation: 'INDIVIDUAL' }] } } } });
    }

    // Tài khoản dùng chung mật khẩu demo (sao băm từ ad.demo, như npm run demo:accounts).
    for (const account of ACCOUNTS) {
      const user = await tx.userAccount.upsert({ where: { username: account.username }, update: {}, create: { id: id('account:' + account.username), username: account.username, displayName: account.name, passwordHash: template.passwordHash } });
      const grant = await tx.roleAssignment.findFirst({ where: { userAccountId: user.id, roleCode: account.role, scopeOrgUnitId: unitId(account.scope) } });
      if (!grant) await tx.roleAssignment.create({ data: { userAccountId: user.id, roleCode: account.role, scopeOrgUnitId: unitId(account.scope), effectiveFrom: date(ORG_FROM) } });
    }
  }, { timeout: 60000 });
  info(`${UNITS.length} đơn vị, ${PEOPLE.length} nhân sự (2 tổ × ${PER_TEAM}), hợp đồng, hồ sơ thuế, phương án lương`);
  info('tài khoản: ' + ACCOUNTS.map(a => a.username + ' (' + a.role + ')').join(', '));
}

// =====================================================================================================================
async function context() {
  const units = Object.fromEntries((await db.orgUnit.findMany({ where: { code: { in: [...UNITS.map(u => u.code), 'COMPANY'] } } })).map(u => [u.code, u.id]));
  if (!units[SITE.code]) fail('chưa có cơ sở demo; chạy lại không kèm --until hoặc từ bước setup.');
  const site = await db.site.findUniqueOrThrow({ where: { code: SITE.code } });
  const employees = Object.fromEntries((await db.employee.findMany({ where: { code: { in: PEOPLE.map(p => p.code) } } })).map(e => [e.code, e]));
  const period = await db.businessPeriod.findFirst({ where: { periodType: 'ATTENDANCE', scopeOrgUnitId: units[SITE.code], dateFrom: date(PERIOD.from), dateTo: date(PERIOD.to) } });
  return { units, site, employees, period };
}

async function ensureShifts(companyId) {
  const existing = (await call('ad.demo', '/shifts/definitions?orgUnitId=' + companyId)).items.filter(item => item.orgUnitId === companyId);
  const ids = {};
  for (const keyName of ['A', 'C']) {
    const def = SHIFTS[keyName];
    let item = existing.find(row => row.code === def.code);
    if (!item) { item = (await call('ad.demo', '/shifts/definitions', { orgUnitId: companyId, ...def })).shift; info('tạo ca ' + def.code); }
    if (!item.active) fail('ca ' + def.code + ' đang bị vô hiệu; bật lại trước khi chạy.');
    ids[keyName] = { ...def, id: item.id };
  }
  return ids;
}

async function ensurePeriod(ctx) {
  if (ctx.period) return ctx.period;
  const created = (await call('ad.demo', '/periods', { scopeOrgUnitId: ctx.units[SITE.code], month, code: PERIOD.attendanceCode })).period;
  await call('ad.demo', '/periods/' + created.id + '/open', { revision: created.revision });
  info('tạo và mở kỳ công ' + PERIOD.attendanceCode + ' (' + PERIOD.from + ' → ' + PERIOD.to + ')');
  return db.businessPeriod.findUniqueOrThrow({ where: { id: created.id } });
}

async function attendance() {
  step(STAGE_LABELS.attendance + ' — kỳ ' + PERIOD.attendanceCode);
  let ctx = await context();
  const shifts = await ensureShifts(ctx.units.COMPANY);
  ctx.period = await ensurePeriod(ctx);
  if (ctx.period.status !== 'OPEN') { info('kỳ công đang ' + ctx.period.status + ' — bỏ qua bước nhập công.'); return; }

  // 1. Lịch ca: TT lập theo tổ, QĐ duyệt (một lịch/tổ cho cả kỳ, nghỉ Chủ nhật).
  for (const team of TEAMS) {
    const members = PEOPLE.filter(p => p.team === team.code).map(p => ctx.employees[p.code].id);
    const scheduled = await db.shiftSchedule.count({ where: { employeeId: { in: members }, workDate: { gte: date(PERIOD.from), lte: date(PERIOD.to) } } });
    if (scheduled) { info(`lịch ca ${team.code} đã có (${scheduled} ca) — bỏ qua`); continue; }
    let plan = (await call(team.tt, '/shifts/plans', { title: `Lịch ${SHIFTS[team.shift].name} — kỳ ${month}`, teamOrgUnitId: ctx.units[team.code],
      slots: workDays.map(d => ({ workDate: d, shiftId: shifts[team.shift].id, employeeIds: members })) })).plan;
    plan = (await call(team.tt, '/shifts/plans/' + plan.id + '/submit', { revision: plan.revision })).plan;
    await call('qd.hd', '/shifts/plans/' + plan.id + '/approve', { revision: plan.revision });
    info(`${team.tt} lập lịch ${SHIFTS[team.shift].code} cho ${members.length} người × ${workDays.length} ngày → qd.hd duyệt`);
  }

  // 2. OT đã duyệt của những ngày đã qua (API cấm gửi/duyệt khi đã đến giờ OT, nên ghi như fixture của bộ test).
  const tt = Object.fromEntries((await db.userAccount.findMany({ where: { username: { in: TEAMS.map(t => t.tt) } } })).map(u => [u.username, u.id]));
  let created = 0;
  for (const request of PLAN.ot) {
    const requestId = id('ot:' + request.team + ':' + request.workDate);
    if (await db.overtimeRequest.findUnique({ where: { id: requestId } })) continue;
    const team = TEAMS.find(t => t.code === request.team);
    await db.overtimeRequest.create({ data: {
      id: requestId, teamOrgUnitId: ctx.units[request.team], title: request.title, workDate: date(request.workDate), startAt: request.start, endAt: request.end,
      requestedMinutes: (request.end - request.start) / 60000, status: 'APPROVED', revision: 2, createdById: tt[team.tt],
      reason: 'Đơn hàng tháng ' + month + ' — dữ liệu demo: đề xuất đã duyệt trước ngày làm (ghi trực tiếp vì API cấm duyệt hồi tố)',
      members: { create: request.members.map(p => ({ employeeId: ctx.employees[p.code].id, consentReference: 'ĐỒNG-Ý-OT-' + p.code + '-' + request.workDate })) } } });
    created++;
  }
  const nightOt = PLAN.ot.find(r => r.kind === 'separate');
  info(`${PLAN.ot.length} đề xuất OT đã duyệt (${created} mới): tổ 1 OT 14–16h thứ Ba/Năm + OT Chủ nhật ${sundays[1] ?? '—'} + OT đêm 22–24h ${nightOt?.workDate ?? '—'}, tổ 2 OT 06–08h sau ca đêm thứ Năm`);

  // 3. Lượt quẹt theo lịch ca + OT, nhập qua API như máy chấm công.
  const schedules = await db.shiftSchedule.findMany({ where: { employeeId: { in: Object.values(ctx.employees).map(e => e.id) }, workDate: { gte: date(PERIOD.from), lte: date(PERIOD.to) } }, include: { employee: true }, orderBy: { startAt: 'asc' } });
  const otFor = (code, workDate) => PLAN.ot.find(r => r.workDate === workDate && r.members.some(m => m.code === code));
  const punches = [];
  for (const s of schedules) {
    const code = s.employee.code, workDate = key(s.workDate), r = rng(code + '|' + workDate + '|demo-flow');
    const late = PLAN.late.find(l => l.code === code && l.workDate === workDate);
    const inAt = s.startAt.getTime() + (late ? late.minutes * 60000 : -between(r, 3, 14) * 60000);
    const ot = otFor(code, workDate);
    const endAt = ot && ot.kind === 'after' && ot.start.getTime() === s.endAt.getTime() ? ot.end.getTime() : s.endAt.getTime();
    const outAt = endAt + between(r, 1, 9) * 60000;
    punches.push({ code, at: Math.round(inAt / 1000) * 1000, dir: 'IN' });
    if (!(PLAN.missingOut.code === code && PLAN.missingOut.workDate === workDate)) punches.push({ code, at: Math.round(outAt / 1000) * 1000, dir: 'OUT' });
  }
  for (const request of PLAN.ot.filter(r => r.kind !== 'after')) for (const p of request.members) { // OT tách rời ca: một cặp vào/ra riêng
    const r = rng(p.code + '|' + request.workDate + '|demo-flow-ot');
    punches.push({ code: p.code, at: Math.round((request.start.getTime() - between(r, 2, 9) * 60000) / 1000) * 1000, dir: 'IN' });
    punches.push({ code: p.code, at: Math.round((request.end.getTime() + between(r, 1, 6) * 60000) / 1000) * 1000, dir: 'OUT' });
  }
  punches.sort((a, b) => a.at - b.at);
  const csv = punches.map(p => [p.code, vnDate(p.at), vnTime(p.at), 'HD-MAY01', p.dir].join(',')).join('\n');
  const form = new FormData();
  form.set('file', new Blob([csv], { type: 'text/csv' }), `may-cham-cong-${SITE.code}-${month}.csv`);
  form.set('siteId', ctx.site.id); form.set('referencePeriodId', ctx.period.id);
  const { batch } = await call('ad.demo', '/attendance/imports', form);
  if (['ERROR', 'REJECTED'].includes(batch.status)) fail('nhập file chấm công bị từ chối: ' + JSON.stringify(batch.errors ?? batch).slice(0, 600));
  info(`nhập ${punches.length} lượt quẹt (${batch.summary?.inserted ?? 0} mới, ${batch.summary?.duplicates ?? 0} trùng bỏ qua) — trạng thái ${batch.status}`);
  await call('ad.demo', '/attendance/process', { siteId: ctx.site.id, referencePeriodId: ctx.period.id });

  // 4. Ngày công lỗi do quên quẹt ra: TT lập giải trình có biên bản, QĐ duyệt, xử lý lại công.
  const miss = PLAN.missingOut, employee = ctx.employees[miss.code];
  const correction = await db.attendanceCorrection.findFirst({ where: { periodId: ctx.period.id, items: { some: { employeeId: employee.id } } }, orderBy: { createdAt: 'desc' } }).catch(() => null);
  if (!correction) {
    const schedule = schedules.find(s => s.employee.code === miss.code && key(s.workDate) === miss.workDate);
    const team = TEAMS.find(t => t.code === PEOPLE.find(p => p.code === miss.code).team);
    const inPunch = punches.find(p => p.code === miss.code && p.dir === 'IN' && vnDate(p.at) === miss.workDate);
    let draft = (await call(team.tt, '/attendance/corrections', { periodId: ctx.period.id, kind: 'CORRECTION', reason: 'Công nhân quên quẹt thẻ ra; tổ trưởng xác nhận làm đủ ca theo sổ giao ca',
      evidenceReference: 'BB-GIAO-CA-' + miss.workDate, items: [{ employeeId: employee.id, orgUnitId: ctx.units[team.code], workDate: miss.workDate,
        intervals: [{ startAt: iso(Math.ceil(inPunch.at / 60000) * 60000), endAt: schedule.endAt.toISOString() }], excuseLateEarly: false }] })).correction;
    draft = (await call(team.tt, '/attendance/corrections/' + draft.id + '/submit', { revision: draft.revision })).correction;
    await call('qd.hd', '/attendance/corrections/' + draft.id + '/approve', { revision: draft.revision });
    await call('ad.demo', '/attendance/process', { siteId: ctx.site.id, referencePeriodId: ctx.period.id });
    info(`giải trình quên quẹt ra của ${miss.code} ngày ${miss.workDate}: ${team.tt} lập → qd.hd duyệt → xử lý lại công`);
  } else info('giải trình của ' + miss.code + ' đã có — bỏ qua');
}

// Một đề xuất OT của ngày mai để trình diễn duyệt trực tiếp (TT đã gửi, QĐ bấm duyệt khi demo).
// OT phải được duyệt trước giờ làm, nên đề xuất cũ đã qua ngày không dùng được: chạy lại script sẽ tạo đề xuất mới.
async function pendingOvertime(ctx) {
  let day = addDays(vnToday(), 1);
  while (weekday(day) === 0) day = addDays(day, 1);
  const title = 'Tăng ca đề xuất mới — chờ Quản đốc duyệt';
  const existing = await db.overtimeRequest.findFirst({ where: { teamOrgUnitId: ctx.units[TEAMS[0].code], title, status: { in: ['DRAFT', 'PENDING'] }, workDate: { gte: date(day) } } });
  if (existing) { info('đề xuất OT chờ duyệt đã có (' + key(existing.workDate) + ')'); return; }
  const members = PEOPLE.filter(p => p.team === TEAMS[0].code).slice(0, 3);
  const created = await attempt(TEAMS[0].tt, '/overtime/requests', { teamOrgUnitId: ctx.units[TEAMS[0].code], title, workDate: day,
    startAt: day + 'T17:00:00+07:00', endAt: day + 'T19:00:00+07:00', reason: 'Bổ sung sản lượng cho đơn hàng giao gấp',
    members: members.map(p => ({ employeeId: ctx.employees[p.code].id, consentReference: 'ĐỒNG-Ý-OT-' + p.code + '-' + day })) });
  if (!created.ok) { info('không tạo được đề xuất OT chờ duyệt (' + created.status + '): ' + (created.body?.message ?? '')); return; }
  // OT chỉ gửi được khi ngày công thuộc một kỳ công đã tạo (ví dụ chạy ngày 25 thì ngày mai thuộc kỳ sau, có thể chưa tạo).
  const submitted = await attempt(TEAMS[0].tt, '/overtime/requests/' + created.body.request.id + '/submit', { revision: created.body.request.revision });
  if (!submitted.ok) { info('đề xuất OT ngày ' + day + ' để ở trạng thái nháp, chưa gửi được (' + submitted.status + '): ' + (submitted.body?.message ?? '')); return; }
  info(`đề xuất OT ngày ${day} 17–19h cho 3 người: tt.hd1 đã gửi, chờ qd.hd duyệt trên giao diện`);
}

// =====================================================================================================================
async function confirm() {
  step(STAGE_LABELS.confirm);
  const ctx = await context();
  if (!ctx.period) fail('chưa có kỳ công ' + PERIOD.attendanceCode + '; chạy bước attendance trước.');
  if (ctx.period.status !== 'OPEN') { info('kỳ công đang ' + ctx.period.status + ' — đã chốt.'); return; }
  const periodId = ctx.period.id;
  for (const team of TEAMS) {
    const teamId = ctx.units[team.code], path = '/attendance/team-confirmations/review?periodId=' + periodId + '&teamOrgUnitId=' + teamId;
    let review = await call(team.tt, path);
    if (review.state === 'CONFIRMED') { info(team.code + ' đã xác nhận — bỏ qua'); continue; }
    if (review.coverage?.sourceHash !== review.collection.sourceHash) {
      await call('ad.demo', '/attendance/team-confirmations/coverage', { periodId, teamOrgUnitId: teamId, revision: review.coverage?.revision ?? 0, sourceHash: review.collection.sourceHash,
        coveredFrom: review.collection.from, coveredUntil: review.collection.until, batchIds: review.collection.requiredBatchIds,
        reference: 'Biên bản đối soát máy chấm công ' + SITE.code + ' kỳ ' + month, reason: 'AD xác nhận đã thu đủ file máy chấm công của kỳ' });
      review = await call(team.tt, path);
    }
    if (!review.canConfirm) fail(team.code + ' chưa đủ điều kiện xác nhận:\n' + list(review.blockers));
    await call(team.tt, '/attendance/team-confirmations', { periodId, teamOrgUnitId: teamId, revision: review.revision, sourceHash: review.sourceHash, reviewed: true, acknowledgeWarnings: true,
      note: 'Tổ trưởng đã rà soát công, OT và giải trình của tổ' });
    info(`${team.tt} xác nhận công ${team.code} (${review.warnings.length} cảnh báo đã rà soát)`);
  }
  const workshopId = ctx.units['NM-HD-D1'];
  const closure = await call('qd.hd', '/attendance/workshop-closures/review?periodId=' + periodId + '&workshopOrgUnitId=' + workshopId);
  if (closure.state === 'CLOSED') { info('phân xưởng đã chốt'); return; }
  if (!closure.canClose) fail('phân xưởng chưa đủ điều kiện chốt:\n' + list(closure.blockers));
  await call('qd.hd', '/attendance/workshop-closures', { periodId, workshopOrgUnitId: workshopId, revision: closure.revision, sourceHash: closure.sourceHash, reviewed: true, acknowledgeWarnings: true,
    note: 'Quản đốc đã đối chiếu công hai tổ' });
  info('qd.hd chốt Phân xưởng Lắp ráp → kỳ công chuyển sang Đã chốt');
}

async function lock() {
  step(STAGE_LABELS.lock);
  const ctx = await context();
  if (!ctx.period) fail('chưa có kỳ công ' + PERIOD.attendanceCode + '.');
  if (ctx.period.status === 'LOCKED') { info('kỳ công đã khóa'); return; }
  const review = await call('kt.hd', '/attendance/period-locks/review?periodId=' + ctx.period.id);
  if (!review.canLock) fail('kỳ công chưa đủ điều kiện khóa:\n' + list(review.blockers));
  await call('kt.hd', '/attendance/period-locks', { periodId: ctx.period.id, revision: review.revision, sourceHash: review.sourceHash, reviewed: true, acknowledgeWarnings: true,
    note: 'Kế toán đã đối chiếu tổng công và OT trước khi khóa' });
  const s = review.summary;
  info(`kt.hd khóa kỳ công: ${s.employees} người, ${Number(s.workUnits).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} công, OT đủ điều kiện ${Math.round(s.overtimeEligibleMinutes / 6) / 10} giờ`);
}

// =====================================================================================================================
async function ensurePayrollPeriod(ctx) {
  let period = (await call('kt.hd', '/payroll-inputs/periods')).items.find(item => item.code === PERIOD.payrollCode);
  if (!period) {
    period = (await call('kt.hd', '/payroll-inputs/periods', { code: PERIOD.payrollCode, siteOrgUnitId: ctx.units[SITE.code], dateFrom: PERIOD.from, dateTo: PERIOD.to,
      expectedPaymentDate: PERIOD.paymentDate, isInitial: true })).period;
    info(`tạo kỳ lương ${PERIOD.payrollCode} (chi trả dự kiến ${PERIOD.paymentDate}, kỳ đầu của cơ sở)`);
  }
  return period;
}

/** Số CCCD mô phỏng: phiếu lương PDF lấy 4 số cuối làm một phần mật khẩu mở file. */
async function ensureIdentities(ctx) {
  let added = 0;
  for (const p of PEOPLE) {
    const employee = ctx.employees[p.code];
    if (await db.employeeIdentity.findUnique({ where: { employeeId: employee.id } })) continue;
    await call('kt.hd', '/employees/' + employee.id + '/payroll-profile/identity', { revision: 0, documentType: 'CCCD', idNumber: p.idNumber, dataStatus: 'SIMULATION', reason: 'Số CCCD mô phỏng để tạo mật khẩu phiếu lương' });
    added++;
  }
  if (added) info(`bổ sung CCCD mô phỏng cho ${added} người (dùng để tạo mật khẩu mở phiếu lương)`);
}

function payslipPassword(person) {
  return db.legalParameter.findFirst({ where: { paramCode: 'PAYSLIP_PASSWORD_RULE' }, orderBy: { effectiveFrom: 'desc' } }).then(rule => {
    const [y, m, d] = person.dob.split('-');
    const tokens = String(rule?.value ?? 'EMPLOYEE_CODE+ID_LAST4+DOB_DDMMYYYY').split('+').map(t => t.trim());
    const value = tokens.map(t => t === 'EMPLOYEE_CODE' ? person.code : t === 'ID_LAST4' ? person.idNumber.slice(-4) : t === 'ID_LAST6' ? person.idNumber.slice(-6) : t === 'DOB_DDMMYYYY' ? d + m + y : t === 'DOB_DDMM' ? d + m : y).join('');
    return { tokens, value };
  });
}

async function payroll() {
  step(STAGE_LABELS.payroll);
  const ctx = await context();
  const period = await ensurePayrollPeriod(ctx);
  let view = await attempt('kt.hd', '/payroll/sheets?payrollPeriodId=' + period.id);
  if (view.ok && view.body.sheet?.status === 'LOCKED') { info('bảng lương đã khóa'); return; }
  if (!(view.ok && view.body.sheet?.status === 'APPROVED')) {
    const started = await call('kt.hd', '/payroll/runs', { payrollPeriodId: period.id });
    let run;
    for (let i = 0; i < 900; i++) { run = (await call('kt.hd', '/payroll/runs/' + started.run.id)).run; if (run.status !== 'RUNNING') break; await sleep(200); }
    if (run.status !== 'COMPLETED') fail('lần tính lương kết thúc ở trạng thái ' + run.status + ': ' + JSON.stringify(run).slice(0, 600));
    view = await attempt('kt.hd', '/payroll/sheets?payrollPeriodId=' + period.id);
    const errors = (view.body.items ?? []).filter(item => item.status === 'ERROR');
    if (errors.length) fail('có ' + errors.length + ' nhân viên lỗi khi tính lương:\n' + errors.map(e => '      - ' + e.employee.code + ': ' + JSON.stringify(e.errors).slice(0, 300)).join('\n'));
    info(`kt.hd tính lương ${view.body.items?.length ?? 0} người (lần tính #${view.body.sheet.calcCount})`);
    const sheetId = view.body.sheet.id;
    const compliance = await call('kt.hd', '/payroll/sheets/' + sheetId + '/compliance');
    for (const item of compliance.items.filter(row => row.code === 'CP-08')) for (const detail of item.details)
      await call('kt.hd', '/payroll/sheets/' + sheetId + '/compliance/acknowledge', { code: 'CP-08', employeeId: detail.employeeId, reason: 'Kỳ lương đầu tiên của cơ sở, không có kỳ trước để so sánh' });
    const blocking = compliance.items.filter(row => row.severity === 'BLOCKING' && row.violationCount > 0);
    if (blocking.length) fail('kiểm tra tuân thủ còn vi phạm chặn duyệt: ' + blocking.map(row => row.code + ' (' + row.violationCount + ')').join(', '));
    const revision = (await call('kt.hd', '/payroll/sheets/' + sheetId + '/history')).revision;
    await call('kt.hd', '/payroll/sheets/' + sheetId + '/approve', { revision });
    info('kiểm tra tuân thủ CP-01…CP-09 đạt → kt.hd duyệt bảng lương');
    view = await attempt('kt.hd', '/payroll/sheets?payrollPeriodId=' + period.id);
  }
  const sheet = view.body.sheet;
  const revision = (await call('kt.hd', '/payroll/sheets/' + sheet.id + '/history')).revision;
  const { token } = await call('kt.hd', '/auth/reauthenticate', { password });
  const locked = await call('kt.hd', '/payroll/sheets/' + sheet.id + '/lock', { revision, reauthToken: token });
  if (locked.drafted) fail('nguồn dữ liệu đã đổi nên bảng lương bị trả về nháp; chạy lại npm run demo:flow.');
  info('kt.hd nhập lại mật khẩu và khóa bảng lương (snapshot ' + locked.snapshot.contentHash.slice(0, 12) + '…)');
  const totals = view.body.totals;
  if (totals) info(`tổng thu nhập ${Number(totals.gross).toLocaleString('vi-VN')} đ, thực lĩnh ${Number(totals.net).toLocaleString('vi-VN')} đ`);
}

async function payslip() {
  step(STAGE_LABELS.payslip);
  const ctx = await context();
  const period = (await call('kt.hd', '/payroll-inputs/periods')).items.find(item => item.code === PERIOD.payrollCode);
  if (!period) fail('chưa có kỳ lương ' + PERIOD.payrollCode + '; chạy bước payroll trước.');
  const { sheet } = await call('kt.hd', '/payroll/sheets?payrollPeriodId=' + period.id);
  if (sheet.status !== 'LOCKED') fail('bảng lương chưa khóa; chạy bước payroll trước.');
  await ensureIdentities(ctx);
  const first = PEOPLE[0], employee = ctx.employees[first.code];
  const res = await fetch(apiBase + '/payroll/sheets/' + sheet.id + '/payslips/' + employee.id + '/pdf', { headers: { cookie: (await as('kt.hd')).cookie } });
  if (!res.ok) fail('xuất phiếu lương lỗi ' + res.status + ': ' + (await res.text()).slice(0, 300));
  const dir = resolve(root, '.local/demo-flow'); mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `phieu-luong-${first.code}-${month}.pdf`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const pdf = await payslipPassword(first);
  info(`phiếu lương PDF có mật khẩu của ${first.code} ${first.fullName}: ${file}`);
  info(`mật khẩu mở (quy tắc ${pdf.tokens.join(' + ')}): ${pdf.value} — lần xuất đã được ghi nhật ký`);
}

// =====================================================================================================================
// Phần để bấm trực tiếp khi demo: chạy sau mọi bước, kể cả khi đã chạy hết luồng.
//  - đề xuất OT ngày mai đang chờ Quản đốc duyệt;
//  - file máy chấm công của kỳ công sau: mọi ca (thứ Hai–thứ Bảy) đã kết thúc tính đến lúc chạy, để TT sao chép lịch
//    cả kỳ mà không ngày nào thành vắng mặt; cố ý thiếu 1 lượt quẹt ra và 1 lượt đi muộn;
//  - khi dừng ở --until lock: tạo sẵn kỳ lương và CCCD mô phỏng, để Kế toán bấm Tính lương ngay trên giao diện.
function liveCsv() {
  // Lịch kỳ sau là bản sao lịch kỳ này theo thứ trong tuần (nghỉ Chủ nhật), nên file phủ đúng các ngày đó.
  const from = addDays(PERIOD.to, 1), to = nextMonth + '-25', now = Date.now();
  const teamShift = code => SHIFTS[TEAMS.find(t => t.code === code).shift];
  const ended = (shift, d) => at(shift.crossesMidnight ? addDays(d, 1) : d, shift.endTime).getTime() < now;
  const allEnded = d => TEAMS.every(t => ended(SHIFTS[t.shift], d));
  const scheduled = []; for (let d = from; d <= to; d = addDays(d, 1)) if (weekday(d) !== 0) scheduled.push(d);
  const liveDays = scheduled.filter(d => TEAMS.some(t => ended(SHIFTS[t.shift], d)));
  if (!liveDays.length) return null;
  // Ngoại lệ cố ý rơi vào ngày làm việc thứ hai của tháng sau (02/12 với kỳ 12); chưa tới thì lấy ngày gần nhất đã xong.
  const monthDays = scheduled.filter(d => d.startsWith(nextMonth));
  const exceptionDay = monthDays[1] && allEnded(monthDays[1]) ? monthDays[1] : liveDays.filter(allEnded).at(-1);
  const t1 = PEOPLE.filter(p => p.team === TEAMS[0].code), t2 = PEOPLE.filter(p => p.team === TEAMS[1].code);
  const missing = exceptionDay && { code: t1[3].code, workDate: exceptionDay };
  const late = exceptionDay && { code: t2[5].code, workDate: exceptionDay, minutes: 11 };
  const punches = [];
  for (const p of PEOPLE) {
    const shift = teamShift(p.team);
    for (const d of liveDays) {
      if (!ended(shift, d)) continue;
      const r = rng(p.code + '|live|' + d);
      const earlyIn = Math.round(between(r, 6, 17) * 60) * 1000, lateOut = Math.round(between(r, 1, 8) * 60) * 1000;
      const start = at(d, shift.startTime).getTime(), end = at(shift.crossesMidnight ? addDays(d, 1) : d, shift.endTime).getTime();
      const isLate = late && late.code === p.code && late.workDate === d;
      punches.push({ code: p.code, at: isLate ? start + late.minutes * 60000 + 20000 : start - earlyIn, dir: 'IN' });
      if (!(missing && missing.code === p.code && missing.workDate === d)) punches.push({ code: p.code, at: end + lateOut, dir: 'OUT' });
    }
  }
  punches.sort((a, b) => a.at - b.at || a.code.localeCompare(b.code));
  const dir = resolve(root, '.local/demo-flow'); mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `may-cham-cong-${SITE.code}-${liveDays[0]}_${liveDays.at(-1)}.csv`);
  writeFileSync(file, punches.map(p => [p.code, vnDate(p.at), vnTime(p.at), 'HD-MAY01', p.dir].join(',')).join('\n') + '\n');
  return { file, from, to, liveDays, missing, late, count: punches.length };
}

/** Mẫu xoay ca của cơ sở (AD khai báo), để TT lập lịch kỳ đầu tiên theo mẫu khi chưa có kỳ trước nào để sao chép. */
const PATTERNS = [{ code: SITE.prefix + '-A-T2T7', shift: 'A', name: 'Ca A thứ Hai–thứ Bảy, nghỉ Chủ nhật' }, { code: SITE.prefix + '-C-T2T7', shift: 'C', name: 'Ca C thứ Hai–thứ Bảy, nghỉ Chủ nhật' }];
async function ensurePatterns(ctx) {
  const shifts = await ensureShifts(ctx.units.COMPANY);
  const existing = (await call('ad.demo', '/shifts/rotation-patterns')).items;
  for (const pattern of PATTERNS) {
    if (existing.some(item => item.code === pattern.code)) continue;
    // Chu kỳ 7 ngày viết từ thứ Hai; khi sinh lịch, giao diện tự đặt ngày bắt đầu đúng thứ trong tuần.
    await call('ad.demo', '/shifts/rotation-patterns', { siteOrgUnitId: ctx.units[SITE.code], code: pattern.code, name: pattern.name,
      sequence: [...Array(6).fill(shifts[pattern.shift].id), null], minRestMinutes: 720, effectiveFrom: PERIOD.from });
    info('tạo mẫu xoay ca ' + pattern.code);
  }
}

async function prepareLive() {
  step('Chuẩn bị phần làm trực tiếp khi demo');
  const ctx = await context();
  await pendingOvertime(ctx);
  await ensurePatterns(ctx);
  const kit = liveCsv();
  const [nextYear, nextNo] = nextMonth.split('-');
  const nextCode = `GL-CC-${nextYear}-${nextNo}-${SITE.prefix}`;
  if (!kit) info(`chưa có ca nào của kỳ ${nextCode} kết thúc — chạy lại lệnh này sau ca đầu tiên để sinh file máy chấm công`);
  else {
    info(`file máy chấm công kỳ ${nextCode} (${kit.count} lượt, ${kit.liveDays.length} ngày làm việc ${kit.liveDays[0]} → ${kit.liveDays.at(-1)}): ${kit.file}`);
    info(`  → khi demo: tạo kỳ ${nextCode}; TT bấm Sao chép lịch kỳ trước (${PERIOD.from} → ${PERIOD.to} sang ${kit.from} → ${kit.to}, theo thứ trong tuần), QĐ duyệt, rồi nhập file`);
    info(`  → nếu được hỏi về kỳ đầu tiên chưa có lịch trước: Lập lịch phân ca → Sinh theo mẫu xoay ca (${PATTERNS.map(p => p.code).join(', ')})`);
    if (kit.missing) info(`  → ngoại lệ cố ý: ${kit.missing.code} quên quẹt ra ngày ${kit.missing.workDate}, ${kit.late.code} đi muộn ${kit.late.minutes} phút ngày ${kit.late.workDate}`);
    info(`  → file chỉ phủ các ca đã kết thúc lúc chạy; demo vào ngày khác thì chạy lại npm run demo:flow sáng hôm đó để sinh lại file`);
  }
  if (until === 'lock' && ctx.period?.status === 'LOCKED') {
    const period = await ensurePayrollPeriod(ctx);
    await ensureIdentities(ctx);
    const pdf = await payslipPassword(PEOPLE[0]);
    info(`kỳ lương ${period.code} sẵn sàng — kt.hd bấm Tính lương trên giao diện; mật khẩu phiếu lương ${PEOPLE[0].code}: ${pdf.value}`);
  }
}

// =====================================================================================================================
(async () => {
  const health = await fetch(apiBase + '/health').then(r => r.ok).catch(() => false);
  if (!health) fail(`API chưa chạy ở ${apiBase}. Chạy: docker compose up -d --wait`);
  console.log(`Luồng demo ${SITE.code} — kỳ ${month}: ${PERIOD.from} → ${PERIOD.to}, chạy đến bước "${until}"`);
  try {
    if (runs('setup')) await setup();
    if (runs('attendance')) await attendance();
    if (runs('confirm')) await confirm();
    if (runs('lock')) await lock();
    if (runs('payroll')) await payroll();
    if (runs('payslip')) await payslip();
    if (runs('attendance')) await prepareLive();
  } finally { await db.$disconnect(); }
  const next = STAGES[STAGES.indexOf(until) + 1];
  console.log(`\n✓ Xong đến bước "${until}".` + (next ? ` Bước tiếp theo (${STAGE_LABELS[next]}) có thể bấm trên giao diện hoặc chạy lại không kèm --until.` : ''));
  console.log(`  Mở http://localhost:${process.env.WEB_PORT || 8080}, đăng nhập (mật khẩu chung DEMO_PASSWORD): ` + ACCOUNTS.map(a => a.username).join(', '));
})().catch(error => fail(error.message));
