-- Synthetic BIS demo data. Apply after npm run db:migrate.
\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'dentalflow_bis_demo' THEN
    RAISE EXCEPTION 'Use a separate database named dentalflow_bis_demo';
  END IF;
END
$$;

UPDATE clinics SET name = 'DentalFlow Demo' WHERE id = 'clinic_main';

INSERT INTO services (id, clinic_id, name, aliases, price_type, price_from, duration_minutes)
VALUES
  ('bis_consultation', 'clinic_main', 'Консультация стоматолога',
   ARRAY['консультация', 'осмотр', 'тексеру', 'dental checkup'], 'fixed', 7000, 30),
  ('bis_cleaning', 'clinic_main', 'Чистка зубов',
   ARRAY['чистка', 'гигиена', 'тіс тазалау', 'teeth cleaning'], 'fixed', 15000, 45),
  ('bis_filling', 'clinic_main', 'Лечение кариеса',
   ARRAY['кариес', 'пломба', 'тіс емдеу', 'filling'], 'fixed', 22000, 60)
ON CONFLICT (id) DO NOTHING;

INSERT INTO staff (id, clinic_id, first_name, last_name, specialty)
VALUES
  ('bis_dentist', 'clinic_main', 'Айдана', 'Демо', 'Стоматолог'),
  ('bis_hygienist', 'clinic_main', 'Дана', 'Демо', 'Гигиенист')
ON CONFLICT (id) DO NOTHING;

INSERT INTO staff_services (clinic_id, staff_id, service_id)
VALUES
  ('clinic_main', 'bis_dentist', 'bis_consultation'),
  ('clinic_main', 'bis_dentist', 'bis_filling'),
  ('clinic_main', 'bis_hygienist', 'bis_cleaning')
ON CONFLICT (staff_id, service_id) DO NOTHING;

INSERT INTO patients (id, clinic_id, name, phone, phone_key, notes, source)
VALUES
  ('bis_patient_1', 'clinic_main', 'Алия Демо', '+7 000 000 09 01',
   '70000000901', 'Учебная карточка', 'manual'),
  ('bis_patient_2', 'clinic_main', 'Марат Демо', '+7 000 000 09 02',
   '70000000902', NULL, 'manual')
ON CONFLICT (clinic_id, phone_key) DO NOTHING;

WITH next_workday AS (
  SELECT MIN(day)::date AS day
  FROM generate_series(
    (now() AT TIME ZONE 'Asia/Almaty')::date + 1,
    (now() AT TIME ZONE 'Asia/Almaty')::date + 7,
    INTERVAL '1 day'
  ) AS days(day)
  WHERE EXTRACT(ISODOW FROM day) BETWEEN 1 AND 5
)
INSERT INTO appointments
  (id, clinic_id, staff_id, service_id, patient_name, patient_phone, starts_at, ends_at, status, source)
SELECT 'bis_appointment_1', p.clinic_id, 'bis_dentist', 'bis_consultation', p.name, p.phone,
       (d.day + TIME '11:00') AT TIME ZONE 'Asia/Almaty',
       (d.day + TIME '11:30') AT TIME ZONE 'Asia/Almaty', 'confirmed', 'admin'
FROM next_workday d CROSS JOIN patients p
WHERE p.id = 'bis_patient_1'
ON CONFLICT (id) DO NOTHING;

COMMIT;
