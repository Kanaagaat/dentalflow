/** Creates a new, isolated sales demo. No existing clinical records are replaced. */
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFiles } from "./cli";
import { pool, transaction } from "@/lib/db/client";
import { hashPassword } from "@/lib/auth/password";

const CLINIC = "clinic_sales_demo";
const LOGIN = "demo.dentalflow";
const PHONE_ID = "1230126500193464";
const SOURCE = "https://mbdentostudio.kz/prices";
const CHECKED = "2026-09-14";
// Amounts and the distinction between fixed and 'from' are from the public
// price list. Durations, doctors and availability are illustrative, not clinical advice.
const SERVICES = [
  ["consult", "Консультация стоматолога", 7000, false, 30, "therapy", ["консультация", "осмотр", "тексеру"]],
  ["consult_ct", "Консультация стоматолога + КТ", 15000, false, 45, "therapy", ["консультация с кт", "компьютерная томография"]],
  ["caries", "Лечение среднего кариеса", 35000, true, 60, "therapy", ["лечение кариеса", "пломба", "тіс емдеу", "тис емдеу"]],
  ["deep_caries", "Лечение глубокого кариеса", 45000, true, 90, "therapy", ["глубокий кариес"]],
  ["canal", "Первичная обработка одного корневого канала", 16500, true, 60, "therapy", ["лечение канала", "обработка канала"]],
  ["re_canal", "Повторное лечение одного корневого канала", 22000, true, 90, "therapy", ["перелечивание канала"]],
  ["dio", "Имплантация DIO (Корея)", 210000, true, 90, "surgery", ["имплантация", "имплант", "дио"]],
  ["straumann", "Имплантация Straumann (Швейцария)", 450000, true, 90, "surgery", ["штрауман", "straumann"]],
  ["metal_crown", "Металлокерамическая коронка на импланте", 190000, false, 60, "surgery", ["металлокерамика"]],
  ["zirconia", "Циркониевая коронка на импланте", 290000, false, 60, "surgery", ["цирконий", "циркониевая коронка"]],
  ["emax", "Керамическая коронка E-max", 150000, false, 60, "surgery", ["коронка", "е макс", "emax"]],
  ["extraction", "Простое удаление зуба", 19800, true, 45, "surgery", ["удаление зуба", "тіс жұлу", "тис жулу"]],
  ["complex_extraction", "Сложное удаление зуба", 38500, true, 60, "surgery", ["сложное удаление"]],
  ["wisdom", "Удаление ретинированного зуба мудрости", 71500, true, 90, "surgery", ["зуб мудрости", "восьмерка", "восьмёрка"]],
  ["child_caries", "Лечение кариеса молочного зуба", 27500, true, 45, "children", ["детский кариес", "молочный зуб", "ребенку", "ребёнку"]],
  ["child_pulpitis", "Лечение пульпита молочного зуба", 38500, true, 60, "children", ["детский пульпит"]],
  ["boost", "Кабинетное отбеливание Boost", 99000, false, 90, "therapy", ["отбеливание", "буст"]],
  ["opalescence", "Отбеливание Opalescence", 66000, false, 60, "therapy", ["опалесценс"]],
  ["braces", "Установка брекет-системы", 140000, true, 90, "ortho", ["брекеты", "брекет", "исправление прикуса"]],
  ["aligners", "Лечение элайнерами", 1350000, true, 60, "ortho", ["элайнеры", "каппы"]],
  ["hygiene", "Профессиональная гигиена (УЗ + AirFlow, лёгкий налёт)", 25300, false, 60, "therapy", ["чистка", "гигиена", "airflow", "тіс тазалау", "тис тазалау"]],
] as const;
const DOCTORS = [
  { id: "therapy", name: "Айдана", last: "Демо", specialty: "Стоматолог-терапевт (демо)", groups: ["therapy"] },
  { id: "surgery", name: "Арман", last: "Демо", specialty: "Хирург-имплантолог, ортопед (демо)", groups: ["surgery"] },
  { id: "ortho", name: "Дана", last: "Демо", specialty: "Ортодонт, детский стоматолог (демо)", groups: ["ortho", "children"] },
];

async function main() {
  loadEnvFiles();
  const apply = process.argv.includes("--apply");
  console.log(JSON.stringify({ clinic: CLINIC, login: LOGIN, services: SERVICES.length,
    doctors: DOCTORS.length, patients: 8, appointments: 8, conversations: 4,
    priceSource: SOURCE, checked: CHECKED, whatsapp: "+7 706 631 4030", apply }, null, 2));
  if (!apply) return;
  const password = `Df9-${randomBytes(12).toString("base64url")}`;
  const passwordHash = await hashPassword(password);
  // Write credentials before committing, so an interrupted process cannot lose
  // the only copy. This ignored local file must never be uploaded or committed.
  const accessPath = resolve(".env.demo-access.local");
  writeFileSync(accessPath, `DEMO_URL=https://dentalflow-five-zeta.vercel.app\nDEMO_LOGIN=${LOGIN}\nDEMO_PASSWORD=${password}\n`, { mode: 0o600, flag: "wx" });
  const now = new Date();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const future = (offset: number, hour: number) => {
    const date = new Date(`${day}T12:00:00+05:00`);
    date.setUTCDate(date.getUTCDate() + offset);
    while (date.getUTCDay() === 0) date.setUTCDate(date.getUTCDate() + 1);
    return new Date(`${date.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00+05:00`);
  };
  await transaction(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext($1))", [CLINIC]);
    const existing = await db.query("select id from clinics where id=$1", [CLINIC]);
    if (existing.rowCount) throw new Error("Демо-клиника уже существует; повторная загрузка не заменяет данные.");
    const channel = await db.query("select clinic_id from whatsapp_channels where phone_number_id=$1", [PHONE_ID]);
    if (channel.rowCount) throw new Error("Номер уже привязан в реестре; автоматическое переназначение запрещено.");
    await db.query(`insert into clinics(id,name,timezone,currency,phone,address,pricing_mode)
      values($1,$2,'Asia/Almaty','KZT',$3,$4,'shared')`, [CLINIC, "DentalFlow · Демо-стоматология", "+7 706 631 4030", "Алматы · учебная клиника, реального приёма нет"]);
    await db.query(`insert into clinic_settings(clinic_id,mode,language,tone,greeting,emergency_text,reminders_enabled,reminder_lead_hours)
      values($1,'automatic','ru_kk','warm',$2,$3,false,2)`, [CLINIC,
      "Здравствуйте! Это демонстрация DentalFlow: цены взяты из публичного прайса, врачи и записи учебные. Реальный приём не проводится. Помогу проверить цены, запись, перенос и отмену.",
      "Это учебная клиника. Передаю разговор администратору демо. При угрозе жизни обратитесь за экстренной помощью."]);
    for (const [key, name, amount, from, minutes, , aliases] of SERVICES) {
      const source = key === "hygiene" ? "https://mbdentostudio.kz/" : SOURCE;
      await db.query(`insert into services(id,clinic_id,name,aliases,description,agent_notes,price_type,price_from,price_to,duration_minutes,is_active)
        values($1,$2,$3,$4,$5,$6,$7,$8,null,$9,true)`, [
        `demo_${key}`, CLINIC, name, [...aliases],
        `Демонстрационная услуга. Цена по публичному прайсу MB Dental Studio (${CHECKED}): ${source}. Итоговая стоимость определяется после осмотра.`,
        "Демо DentalFlow: реальный приём не проводится. Длительность и расписание учебные. Не обещать полный курс лечения по цене отдельной услуги; сложные процедуры требуют предварительного осмотра.",
        from ? "range" : "fixed", amount, minutes,
      ]);
    }
    for (let weekday = 0; weekday < 7; weekday++) {
      await db.query(`insert into availability_rules(id,clinic_id,day_of_week,enabled,start_time,end_time,break_start,break_end,slot_minutes)
        values($1,$2,$3,$4,'10:00','19:00','13:00','14:00',15)`, [`demo_day_${weekday}`, CLINIC, weekday, weekday !== 0]);
    }
    for (const doctor of DOCTORS) {
      await db.query(`insert into staff(id,clinic_id,first_name,last_name,specialty,schedule_mode)
        values($1,$2,$3,$4,$5,'clinic')`, [`demo_staff_${doctor.id}`, CLINIC, doctor.name, doctor.last, doctor.specialty]);
      for (const service of SERVICES.filter(s => doctor.groups.includes(s[5]))) {
        await db.query("insert into staff_services(staff_id,service_id,clinic_id) values($1,$2,$3)", [`demo_staff_${doctor.id}`, `demo_${service[0]}`, CLINIC]);
      }
    }
    const people = ["Айгерим", "Данияр", "Алия", "Тимур", "Жанна", "Ерлан", "Сауле", "Марат"];
    const serviceKeys = ["consult", "extraction", "braces", "caries", "child_caries", "hygiene", "emax", "boost"];
    for (const [i, person] of people.entries()) {
      const phone = `+7 *** *** 00 0${i + 1}`;
      const name = `${person} · Демо`;
      await db.query(`insert into patients(id,clinic_id,name,phone,phone_key,notes,source)
        values($1,$2,$3,$4,$5,$6,'simulator')`, [`demo_patient_${i + 1}`, CLINIC, name, phone, `7000${i + 1}`, "Вымышленный пациент для демонстрации. Номер замаскирован и не предназначен для отправки сообщений."]);
      const service = SERVICES.find(s => s[0] === serviceKeys[i])!;
      const doctor = DOCTORS.find(d => d.groups.includes(service[5]))!;
      // Different days/times let reviewers see occupied and free slots.
      const start = future(i + 1, i % 2 ? 15 : 10);
      const end = new Date(start.getTime() + service[4] * 60_000);
      await db.query(`insert into appointments(id,clinic_id,service_id,patient_name,patient_phone,starts_at,ends_at,status,source,notes,staff_id)
        values($1,$2,$3,$4,$5,$6,$7,$8,'simulator',$9,$10)`, [
        `demo_appointment_${i + 1}`, CLINIC, `demo_${service[0]}`, name, phone, start, end,
        i === 6 ? "cancelled" : i === 7 ? "pending" : "confirmed",
        "Учебная запись. Реального пациента и приёма нет.", `demo_staff_${doctor.id}`,
      ]);
    }
    const examples = [
      { person: 0, status: "agent_active", intent: "Запись на консультацию", question: "Здравствуйте! Сколько стоит консультация?", answer: "Здравствуйте! Консультация стоматолога — 7 000 ₸. Это демо DentalFlow, запись учебная. Подобрать свободное время?" },
      { person: 1, status: "agent_active", intent: "Вопрос о цене", question: "Тісті тазалау қанша тұрады?", answer: "Кәсіби тіс тазалау (УЗ + AirFlow) — 25 300 ₸. Бұл DentalFlow демосы, қабылдау оқу мақсатында ғана. Уақыт таңдаймыз ба?" },
      { person: 2, status: "waiting_human", intent: "Передача администратору", question: "Хочу поговорить с администратором", answer: "Передаю разговор администратору демонстрации." },
      { person: 6, status: "resolved", intent: "Отмена записи", question: "Отмените мою учебную запись", answer: "Учебная запись отменена. При необходимости поможем выбрать другое время." },
    ];
    for (const [i, sample] of examples.entries()) {
      const id = `demo_conversation_${i + 1}`;
      await db.query(`insert into conversations(id,clinic_id,patient_name,phone_masked,status,intent,unread_count,handoff_reason)
        values($1,$2,$3,$4,$5,$6,$7,$8)`, [id, CLINIC, `${people[sample.person]} · Демо`, `+7 *** *** 00 0${sample.person + 1}`, sample.status, sample.intent, sample.status === "waiting_human" ? 1 : 0,
        sample.status === "waiting_human" ? "Учебный пример: пациент попросил человека" : null]);
      for (const [j, body] of [sample.question, sample.answer].entries()) {
        await db.query(`insert into messages(id,clinic_id,conversation_id,role,body,delivery_status,created_at)
          values($1,$2,$3,$4,$5,$6,$7)`, [`demo_message_${i}_${j}`, CLINIC, id, j ? "agent" : "patient", body, j ? "draft" : null, new Date(now.getTime() - (10 - i * 2 - j) * 60_000)]);
      }
    }
    await db.query(`insert into admin_users(id,clinic_id,email,password_hash,role) values($1,$2,$3,$4,'admin')`, [randomUUID(), CLINIC, LOGIN, passwordHash]);
    // Explicit request: test on both the site and the existing project number.
    // This adds registry routing; existing clinic_main data remains intact.
    await db.query(`insert into whatsapp_channels(phone_number_id,clinic_id,waba_id,display_phone,status)
      values($1,$2,$3,$4,'active')`, [PHONE_ID, CLINIC, "2065241757408556", "+7 706 631 4030"]);
  });
  console.log("Демо создано; текущий WhatsApp направлен в clinic_sales_demo. Данные clinic_main сохранены.");
  console.log(`Доступ сохранён в ${accessPath}; пароль не выводится в лог.`);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Ошибка загрузки демо"); process.exitCode = 1; })
  .finally(async () => { if (globalThis.dentalFlowPool) await pool().end(); });
