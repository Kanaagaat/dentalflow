import { NextResponse } from "next/server";
import { z } from "zod";
import { processPatientMessage } from "@/lib/agent/process-message";
import { agentSandboxClinicId } from "@/lib/data/clinic";
import { prepareAgentSandbox, sandboxExists } from "@/lib/agent/sandbox";
import { requireSession } from "@/lib/auth/guard";

export const runtime = "nodejs";

const requestSchema = z.object({
  message: z.string().max(2000).trim().min(1),
  conversationId: z.string().min(1).default("simulator_default"),
  patientName: z.string().min(1).default("Тестовый пациент"),
  patientPhone: z.string().min(1).default("+7 700 000 00 01"),
});

/**
 * Проверка агента.
 *
 * Сообщение проходит тот же обработчик, что и настоящее обращение из WhatsApp,
 * но в клинике-песочнице: услуги, цены и расписание там скопированы из рабочей,
 * а созданные записи и переписка в неё не попадают.
 *
 * Режим принудительно `automatic`, даже если клиника стоит в «Черновиках».
 * Иначе проверка показывала бы «сейчас ответит администратор» на каждое
 * сообщение, и увидеть настоящие ответы агента было бы невозможно.
 */
export async function POST(request: Request) {
  const { user, denied } = await requireSession(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Некорректный запрос." }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    const messageIssue = parsed.error.issues.find((issue) => issue.path[0] === "message");
    const error = messageIssue?.code === "too_big"
      ? "Сообщение не должно превышать 2000 символов."
      : messageIssue
        ? "Введите сообщение."
        : "Некорректный запрос.";
    return NextResponse.json({ error }, { status: 400 });
  }

  // Страница обычно готовит песочницу сама; эта ветка страхует прямой вызов
  // endpoint'а и первое сообщение после того, как песочницу кто-то удалил.
  if (!(await sandboxExists(user.clinicId))) await prepareAgentSandbox(false, user.clinicId);

  const reply = await processPatientMessage({
    clinicId: agentSandboxClinicId(user.clinicId),
    runtimeMode: "automatic",
    ...parsed.data,
  });
  // Пациенту в WhatsApp молчание агента и есть ответ, но на экране проверки
  // пустой пузырь выглядел бы как сбой. Здесь тишину нужно назвать словами.
  return NextResponse.json(
    reply.silent
      ? { ...reply, text: reply.silentReason ?? "Агент молчит: диалог уже ведёт администратор." }
      : reply,
  );
}
