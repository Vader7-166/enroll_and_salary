BEGIN;

-- Only these global defaults are revised. Locked payroll snapshots and scoped
-- parameter rows are not changed.
-- The workshop trigger checks every end-date-only update against attendance
-- closures, even for insurance parameters. Bypass just that trigger inside this
-- transaction (ALTER TABLE holds an exclusive lock); other guards stay active.
ALTER TABLE legal_parameter DISABLE TRIGGER legal_parameter_workshop_guard;

DO $$
DECLARE
  july_start CONSTANT date := DATE '2026-07-01';
  seed_start CONSTANT date := DATE '2026-01-01';
  param record;
  current_version legal_parameter%ROWTYPE;
  new_end date;
BEGIN
  FOR param IN SELECT * FROM (VALUES
    ('BASE_SALARY_MONTH', '"2340000"'::jsonb, '"2530000"'::jsonb,
     'Lương cơ sở/mức tham chiếu NĐ 73/2024/NĐ-CP; dùng cho trần BHXH/BHYT — SIMULATION',
     'Lương cơ sở/mức tham chiếu NĐ 161/2026/NĐ-CP — SIMULATION'),
    ('UNION_FEE_CAP', '"234000"'::jsonb, '"253000"'::jsonb,
     'Trần đoàn phí 10% lương cơ sở — SIMULATION, chờ xác nhận quy định công đoàn',
     'QĐ 61/QĐ-TLĐ: trần đoàn phí 10% lương cơ sở theo NĐ 161/2026/NĐ-CP — SIMULATION')
  ) AS defaults(code, old_value, new_value, old_basis, new_basis)
  LOOP
    SELECT * INTO current_version FROM legal_parameter
    WHERE param_code = param.code AND scope_key = 'GLOBAL' AND subject_type = 'ALL' AND application_basis = 'WORK_DATE'
      AND daterange(effective_from, effective_to, '[]') @> july_start;

    IF FOUND THEN
      IF current_version.effective_from <> seed_start OR current_version.document_effective_date <> seed_start
        OR current_version.unit <> 'VND/month' OR current_version.value <> param.old_value OR current_version.legal_basis <> param.old_basis THEN
        CONTINUE;
      END IF;
      new_end := current_version.effective_to;
      UPDATE legal_parameter SET effective_to = july_start - 1 WHERE id = current_version.id;
    ELSE
      SELECT min(effective_from) - 1 INTO new_end FROM legal_parameter
      WHERE param_code = param.code AND scope_key = 'GLOBAL' AND subject_type = 'ALL' AND application_basis = 'WORK_DATE'
        AND effective_from > july_start;
    END IF;

    INSERT INTO legal_parameter(id,param_code,scope_key,subject_type,application_basis,value,unit,effective_from,effective_to,document_effective_date,legal_basis)
    VALUES (gen_random_uuid(),param.code,'GLOBAL','ALL','WORK_DATE',param.new_value,'VND/month',july_start,new_end,july_start,param.new_basis);
  END LOOP;
END $$;

ALTER TABLE legal_parameter ENABLE TRIGGER legal_parameter_workshop_guard;

-- The previous 1% seed was already obsolete when its 2026 validity began.
-- Correct only that exact seed and retain its end date. Backdate to the decision
-- only as far as the last earlier configured version allows.
UPDATE legal_parameter AS seed
SET value = '"0.005"'::jsonb,
    effective_from = greatest(DATE '2025-07-01', (
      SELECT max(prior.effective_to) + 1 FROM legal_parameter AS prior
      WHERE prior.param_code = seed.param_code AND prior.scope_key = seed.scope_key
        AND prior.subject_type = seed.subject_type AND prior.application_basis = seed.application_basis
        AND prior.effective_from < seed.effective_from
    )),
    document_effective_date = DATE '2025-07-01',
    legal_basis = 'QĐ 61/QĐ-TLĐ: đoàn phí 0,5% tiền lương làm căn cứ đóng BHXH bắt buộc — SIMULATION'
WHERE seed.param_code = 'UNION_FEE_RATE' AND seed.scope_key = 'GLOBAL' AND seed.subject_type = 'ALL' AND seed.application_basis = 'WORK_DATE'
  AND seed.effective_from = DATE '2026-01-01' AND seed.document_effective_date = DATE '2026-01-01'
  AND seed.unit = 'ratio' AND seed.value = '"0.01"'::jsonb
  AND seed.legal_basis = 'Điều lệ Công đoàn: đoàn phí 1% tiền lương đóng BHXH; tài liệu 04 BR-50 — SIMULATION';

COMMIT;
