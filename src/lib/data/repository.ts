import { hasDatabase } from "@/lib/db/client";
import { MemoryDentalRepository } from "@/lib/data/memory-repository";
import { PostgresDentalRepository } from "@/lib/data/postgres-repository";
import type { DentalRepository } from "@/lib/data/repository-contract";

export type StorageMode = "postgres" | "memory";

let chosenMode: StorageMode = "memory";

/**
 * Какое хранилище действительно работает.
 *
 * Значение фиксируется в момент выбора реализации, а не читается из окружения
 * заново: репозиторий создаётся один раз при загрузке модуля, и переменная,
 * выставленная позже, показала бы «Postgres» там, где на деле работает память.
 */
export function storageMode(): StorageMode {
  return chosenMode;
}

function pickRepository(): DentalRepository {
  if (hasDatabase()) {
    chosenMode = "postgres";
    return new PostgresDentalRepository();
  }

  // Именно этот случай и стирал переписки: без базы состояние живёт в памяти
  // инстанса, а Vercel поднимает новый инстанс на каждый деплой и держит их
  // несколько одновременно. Молчать об этом нельзя — снаружи это выглядит как
  // «данные сами исчезли».
  if (process.env.NODE_ENV === "production") {
    console.error(
      "[storage] DATABASE_URL не задан: данные хранятся в памяти инстанса и будут " +
        "потеряны при следующем деплое. Задайте DATABASE_URL в переменных окружения.",
    );
  }
  chosenMode = "memory";
  return new MemoryDentalRepository();
}

/**
 * Хранилище выбирается по наличию `DATABASE_URL`: Postgres в проде, память в
 * тестах и при локальной разработке без базы.
 *
 * Конструктор ничего не открывает — пул соединений создаётся лениво при первом
 * запросе, поэтому вычисление на уровне модуля безопасно и на этапе сборки.
 */
export const dentalRepository: DentalRepository = pickRepository();

export type { DentalRepository } from "@/lib/data/repository-contract";
