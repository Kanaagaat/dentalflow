import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { installDemoClinic, signedInCookie } from "./fixtures";
import { GET as prepare, POST as reset } from "@/app/api/agent/reset/route";
import { POST as message } from "@/app/api/agent/route";
import { dentalRepository } from "@/lib/data/repository";
import { agentSandboxClinicId, PRIMARY_CLINIC_ID, SANDBOX_CLINIC_ID } from "@/lib/data/clinic";
import { listBusyAppointments, prepareAgentSandbox } from "@/lib/agent/sandbox";

const OTHER = "clinic_demo_isolation";
beforeEach(() => {
  const data = installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  data.clinics.push({ ...data.clinics[0], id: OTHER, name: "Демонстрация" });
  data.agentSettings.push({ ...data.agentSettings[0], clinicId: OTHER });
  data.services.push({ ...data.services[0], id: "other_consult", clinicId: OTHER,
    name: "Консультация демо", aliases: ["консультация"], priceType: "fixed", priceFrom: 7000, priceTo: null });
  data.availability.push(...data.availability.filter(r => r.clinicId === PRIMARY_CLINIC_ID)
    .map(r => ({ ...r, id: `other_${r.id}`, clinicId: OTHER })));
});

test("отдельный демо-логин готовит и использует только свою песочницу", async () => {
  await prepareAgentSandbox(true);
  await dentalRepository.ensureConversation(SANDBOX_CLINIC_ID, "keep_main", "Основной тест", "masked");
  const cookie = await signedInCookie(OTHER);
  const prepared = await prepare(new Request("https://example.test/api/agent/reset", { headers: { cookie } }));
  assert.equal(prepared.status, 200);
  assert.equal((await prepared.json()).services, 1);
  const response = await message(new Request("https://example.test/api/agent", {
    method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ message: "Сколько стоит консультация?", conversationId: "tenant_demo" }),
  }));
  assert.equal(response.status, 200);
  assert.match((await response.json()).text.replace(/\s/g, ""), /7000/);
  const sandbox = agentSandboxClinicId(OTHER);
  assert.equal((await dentalRepository.listServices(sandbox))[0].priceFrom, 7000);
  assert.ok(await dentalRepository.getConversation(sandbox, "tenant_demo"));
  assert.equal(await dentalRepository.getConversation(SANDBOX_CLINIC_ID, "tenant_demo"), undefined);
  await reset(new Request("https://example.test/api/agent/reset", { method: "POST", headers: { cookie } }));
  assert.equal((await dentalRepository.listConversations(sandbox)).length, 0);
  assert.ok(await dentalRepository.getConversation(SANDBOX_CLINIC_ID, "keep_main"));
});

test("занятость и очистка демо не затрагивают другую клинику", async () => {
  await prepareAgentSandbox(true, OTHER);
  const appointment = await dentalRepository.createAppointment(OTHER, {
    serviceId: "other_consult", patientName: "Не раскрывать имя", patientPhone: "masked",
    startsAt: "2030-06-10T10:00:00+05:00", endsAt: "2030-06-10T11:00:00+05:00", staffId: null, source: "admin",
  });
  const busy = await listBusyAppointments(agentSandboxClinicId(OTHER));
  assert.equal(busy.length, 1);
  assert.equal(busy[0].id, `sandbox_busy_${appointment.id}`);
  assert.equal(busy[0].patientName, "");
  assert.equal(busy[0].patientPhone, "");
  await assert.rejects(() => dentalRepository.resetSandbox(SANDBOX_CLINIC_ID,
    { id: OTHER } as never, {} as never, { clearActivity: true }), /только для клиники-песочницы/);
});
