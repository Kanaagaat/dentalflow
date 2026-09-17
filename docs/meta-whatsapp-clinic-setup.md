# Подключение клиники к Meta WhatsApp Coexistence в DentalFlow

Руководство для владельца клиники и администратора проекта. Версия: 16 сентября 2026 года.

> В этом документе под «Meta dev account» имеется в виду Meta for Developers + WhatsApp Business Platform (Cloud API). Coexistence позволяет оставить один и тот же номер в WhatsApp Business App и одновременно подключить его к Cloud API DentalFlow. Это не отдельный Meta AI/Llama API.

## Важное предупреждение

Если номер уже используется в WhatsApp Business App, **не запускайте** для него обычную SMS/voice-регистрацию Cloud API:

```bash
npm run whatsapp:register
```

Этот сценарий предназначен для отдельного Cloud API-номера. Для уже работающего номера нужен официальный **Coexistence onboarding** через Embedded Signup или одобренного Meta Solution Partner/Tech Provider. Неправильная регистрация может отключить номер от приложения.

## Что получится в конце

- номер клиники продолжит работать в WhatsApp Business App;
- тот же номер будет доступен в WhatsApp Cloud API;
- входящие сообщения пациентов попадут в DentalFlow и запустят агента;
- ручные сообщения сотрудника из приложения будут отражаться в API как события `smb_message_echoes`;
- ответы DentalFlow будут видны сотрудникам в WhatsApp Business App;
- для нескольких клиник один webhook будет маршрутизировать сообщения по `phone_number_id`;
- статусы `sent`, `delivered`, `read` и `failed` будут возвращаться в DentalFlow.

## Как работает Coexistence

```text
WhatsApp Business App (тот же номер)
          ↕ синхронизация и ручные ответы
Meta WhatsApp Cloud API
          ↓ HTTPS POST
https://ваш-домен/api/whatsapp/webhook
          ↓
DentalFlow: clinic_id ← phone_number_id
```

Ограничения, которые нужно объяснить клинике:

- группы, звонки и часть функций приложения не становятся Cloud API-сообщениями;
- после входящего сообщения действует стандартное 24-часовое окно свободного текста; за его пределами нужны approved templates;
- передача истории и контактов - одноразовая операция, только после согласия владельца и в пределах окна, которое показывает Meta;
- текущий DentalFlow принимает обычные `messages`, статусы и `smb_message_echoes`, но не импортирует старую историю и контакты автоматически: webhook-поля `history` и `smb_app_state_sync` пока не сохраняются в доменную модель.

## Что требуется для Coexistence

Подготовьте до начала подключения:

1. Meta Business Portfolio клиники и пользователя с ролью администратора.
2. Meta App с продуктом WhatsApp Business Platform.
3. Право использовать Embedded Signup для onboarding WhatsApp Business App (обычно статус Meta Solution Partner или Tech Provider либо работа через такого партнёра).
4. Номер с активным WhatsApp Business App. Для Coexistence Meta также проверяет страну и версию приложения; ориентир из текущих требований Meta - WhatsApp Business App версии 2.24.17 или новее.
5. Публичный HTTPS-домен DentalFlow. `http://localhost:3000` Meta для webhook не принимает.
6. Доступ к production-секретам проекта. Токены и App Secret не пересылайте в чат.

Если у аккаунта нет доступа к Embedded Signup, остановитесь на этом шаге и подключите клинику через текущего Meta-партнёра. Создание обычного Cloud API-номера не является заменой Coexistence.

## 1. Создать Meta Business Portfolio и Meta App

Открывайте страницы в аккаунте владельца бизнеса:

- [Meta Business Suite](https://business.facebook.com/)
- [Meta for Developers: My Apps](https://developers.facebook.com/apps/)
- [WhatsApp Manager](https://business.facebook.com/wa/manage/)

### Business Portfolio

1. Создайте Business Portfolio для клиники или выберите существующий.
2. В Business settings проверьте роль администратора и привязку владельца бизнеса.
3. При необходимости пройдите Business Verification. Meta может запросить сайт, юридическое название и документы.

### Meta App

1. В My Apps нажмите Create App и выберите бизнес-сценарий.
2. Назовите приложение, например `DentalFlow WhatsApp`.
3. Добавьте продукт **WhatsApp Business Platform**.
4. В App settings -> Basic сохраните `App ID` и `App Secret` в менеджер секретов.
5. Запишите WABA клиники только после того, как Coexistence onboarding вернёт окончательный WABA ID.

Официальная коллекция Meta подтверждает базовую модель Cloud API: Business Portfolio, WABA, бизнес-номер, `phone_number_id`, токен и подписка WABA: [WhatsApp Cloud API collection by Meta](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api).

## 2. Настроить Embedded Signup для Coexistence

Этот раздел нужен, если вы делаете собственную страницу подключения «Подключить клинику». Для единичного подключения можно использовать страницу одобренного партнёра, но результат должен быть тем же.

1. В Meta App включите сценарий WhatsApp Embedded Signup.
2. В настройках signup выберите onboarding существующего пользователя WhatsApp Business App (в интерфейсе Meta это может называться `WhatsApp Business App onboarding` или `Coexistence`).
3. Включите session logging и сохраните конфигурацию только после проверки домена и redirect-настроек.
4. Запросите у Meta необходимые расширенные разрешения и пройдите App Review, если они требуются для вашего типа приложения.
5. В callback вашего signup сохраните:
   - WABA ID;
   - `phone_number_id`;
   - exchangeable code, который Meta выдаёт по завершении onboarding;
   - событие завершения `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`.

Текущий репозиторий не содержит UI и server-side обмена exchangeable code для Embedded Signup. Поэтому доработчик или Meta-партнёр должен обменять код на access token по официальной схеме Meta, а в DentalFlow передаётся уже итоговый токен. Не вставляйте exchangeable code в `WHATSAPP_ACCESS_TOKEN` и не вводите его в `clinic:add`.

Официальные точки входа: [Embedded Signup overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview) и [onboarding WhatsApp Business App users](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users).

## 3. Пройти Coexistence onboarding для номера клиники

Выполняйте этот сценарий на странице Embedded Signup или в интерфейсе одобренного партнёра:

1. Владелец клиники выбирает подключение существующего WhatsApp Business App.
2. Вводит номер, который уже работает в приложении WhatsApp Business.
3. Подтверждает код, который показывает Meta.
4. В приложении приходит официальное сообщение от Facebook Business; владелец нажимает **Connect**.
5. Владелец нажимает **Confirm**, если согласен передать историю и контакты, затем вводит показанный код.
6. После успешного завершения сохраните WABA ID, `phone_number_id` и exchangeable code из callback.
7. Обменяйте code на access token на серверной стороне партнёра или своей интеграции.
8. В течение окна, которое показывает Meta (обычно 24 часа), запустите одноразовую синхронизацию истории и контактов, если клиника дала согласие. В текущем DentalFlow эти события нужно либо обработать отдельной доработкой, либо оставить синхронизацию только на стороне партнёра.

**Не выполняйте после Coexistence:** добавление номера через `whatsapp:register`, SMS/voice-подтверждение Cloud API и повторную регистрацию с PIN. Для номера, уже подключённого к приложению, это другой и потенциально опасный поток.

Для нескольких клиник повторяйте этот раздел отдельно для каждого номера. Один Meta App и один callback URL можно использовать повторно.

## 4. Выпустить и сохранить токен

Coexistence Embedded Signup сначала выдаёт exchangeable code. После его server-side обмена используйте итоговый access token с правами:

- `whatsapp_business_messaging`;
- `whatsapp_business_management`;
- `business_management` - только если операции с Business Portfolio этого требуют.

Для постоянной эксплуатации предпочтителен System User token, назначенный на Meta App и WABA клиники. Временный user token из API Setup обычно живёт около 24 часов.

В Business settings -> Users -> System users:

1. создайте System User с нужной ролью;
2. назначьте ему Meta App, WABA и номер как активы;
3. сгенерируйте token для приложения;
4. выберите WhatsApp permissions;
5. сохраните токен один раз в менеджер секретов.

Проверьте его в проекте:

```bash
npm run whatsapp:token -- --check
```

## 5. Подготовить DentalFlow

В корне проекта создайте или обновите `.env.local`. Файл не коммитьте.

### Общие настройки Meta App и webhook

```dotenv
# Произвольная длинная строка; это же значение укажите в Meta webhook settings.
WHATSAPP_VERIFY_TOKEN=придумайте-длинную-строку

# Итоговый access token после обмена Embedded Signup code.
WHATSAPP_ACCESS_TOKEN=вставьте_итоговый_токен_из_Meta

WHATSAPP_APP_SECRET=вставьте_app_secret
WHATSAPP_APP_ID=123456789012345
WHATSAPP_GRAPH_VERSION=v23.0
WHATSAPP_WEBHOOK_URL=https://dentalflow.example.com/api/whatsapp/webhook
```

`WHATSAPP_PHONE_NUMBER_ID` и `WHATSAPP_BUSINESS_ACCOUNT_ID` остаются legacy fallback для одной клиники. При нескольких клиниках их реальные значения хранятся в реестре каналов через `clinic:add`.

### Шифрование токенов клиник

До запуска `clinic:add` задайте отдельный ключ:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

```dotenv
WHATSAPP_TOKEN_KEY=сгенерированный_base64_ключ
```

DentalFlow хранит per-clinic tokens в базе в виде AES-256-GCM шифротекста. Сохраните `WHATSAPP_TOKEN_KEY` отдельно от базы. Если ключ потерян, токены каналов нельзя восстановить.

### База данных

Перед подключением новой клиники примените текущую схему:

```bash
npm run db:migrate
```

Это особенно важно после обновления кода с полем `message_kind`; без миграции дашборд может падать с `column "message_kind" does not exist`.

## 6. Настроить webhook и Coexistence-поля

### Callback URL и подпись

В Meta App откройте WhatsApp -> Configuration:

- Callback URL: `https://dentalflow.example.com/api/whatsapp/webhook`;
- Verify token: ровно значение `WHATSAPP_VERIFY_TOKEN`;
- App Secret: значение `WHATSAPP_APP_SECRET` на сервере.

Нажмите **Verify and save**. Endpoint должен быть публичным HTTPS без логина, Basic Auth и Vercel Deployment Protection.

### Подписки WABA

Подпишите приложение на WABA клиники и включите не только стандартное поле `messages`, но и Coexistence-поля:

- `smb_message_echoes` - ручные исходящие сообщения из WhatsApp Business App;
- `history` - одноразовая передача истории;
- `smb_app_state_sync` - синхронизация состояния приложения и контактов.

В зависимости от версии интерфейса путь выглядит как App Dashboard -> WhatsApp -> Configuration -> Webhook fields -> Manage или Use cases -> Customize -> Configuration. Для каждой WABA повторите подписку. Официально webhook-подписка WABA направляет события на настроенный endpoint: [Meta WhatsApp Cloud API collection](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api).

Текущий DentalFlow уже разбирает `messages`, статусы и `message_echoes`/`smb_message_echoes`, чтобы ручной ответ сотрудника не вызвал повторный ответ агента. События `history` и `smb_app_state_sync` пока не импортируются в диалоги автоматически - это известное ограничение MVP.

## 7. Добавить клинику в DentalFlow

Только после успешного Coexistence onboarding и обмена code на итоговый token запустите:

```bash
npm run clinic:add
```

Заполните поля:

1. название клиники;
2. идентификатор, например `clinic_aina`;
3. `phone_number_id` из Coexistence callback;
4. WABA ID;
5. номер для показа;
6. итоговый access token этой клиники;
7. логин владельца;
8. пароль владельца.

Если `WHATSAPP_TOKEN_KEY` задан, токен сохранится зашифрованным в `whatsapp_channels`. Пустой ответ на запрос токена означает использование общего `WHATSAPP_ACCESS_TOKEN`.

Не вводите сюда exchangeable code, App Secret или PIN. PIN для Coexistence onboarding в DentalFlow не нужен.

Сообщения маршрутизируются по `phone_number_id`. Незнакомый номер DentalFlow намеренно пропускает, чтобы переписка одной клиники не попала другой.

## 8. Проверить Cloud API-состояние номера

В Graph API для каждого `phone_number_id` проверьте поля `is_on_biz_app` и `platform_type` (значения зависят от версии Graph API):

```text
is_on_biz_app = true
platform_type = CLOUD_API
```

Секреты не вставляйте в историю shell; используйте `whatsapp:doctor` или защищённый менеджер секретов.

```bash
npm run whatsapp:doctor -- --url https://dentalflow.example.com
npm run whatsapp:doctor -- --server https://dentalflow.example.com
```

Ожидаемые проверки:

- token действителен и имеет WhatsApp permissions;
- номер имеет статус `CONNECTED` и Cloud API-платформу;
- WABA подписана на нужное приложение;
- webhook возвращает challenge;
- App Secret настроен для проверки подписи;
- канал клиники имеет статус `active`.

## 9. Сквозной тест Coexistence

1. Напишите с тестового номера пациента на номер клиники.
2. Убедитесь, что диалог появился в `/dashboard/conversations` и агент ответил.
3. Ответьте сотрудником вручную из WhatsApp Business App.
4. Убедитесь, что это сообщение пришло как `smb_message_echoes` и агент не ответил поверх сотрудника.
5. Отправьте ответ из DentalFlow и проверьте, что он виден в WhatsApp Business App.
6. Создайте запись и проверьте напоминание approved template.
7. Если включали историю/контакты, отдельно зафиксируйте, что текущий MVP не импортировал эти события в базу.

Для первого исходящего сообщения вне 24-часового окна нужен approved Meta template:

```dotenv
WHATSAPP_REMINDER_TEMPLATE_NAME=appointment_reminder_ru
WHATSAPP_REMINDER_LANGUAGE=ru
```

Шаблон по умолчанию использует три body-параметра: имя пациента, название клиники, дата и время записи. При ошибке `132001` проверьте точные `NAME`, `LANGUAGE` и статус `approved` в WhatsApp Manager.

## Быстрое устранение проблем

| Симптом | Причина | Что сделать |
|---|---|---|
| В Embedded Signup нет Coexistence | Нет статуса Tech Provider/Solution Partner, неподдерживаемая страна или старая версия WhatsApp Business App | Используйте одобренного партнёра, обновите приложение и не запускайте обычную регистрацию номера |
| `Number already in use` при SMS/voice-регистрации | Запущен неправильный Cloud API flow | Вернитесь в Embedded Signup Coexistence; не удаляйте аккаунт приложения |
| Нет `smb_message_echoes` | Поле не подписано или подключён другой WABA | Проверьте webhook fields и `phone_number_id` |
| Нет `history` или `smb_app_state_sync` в диалогах | Эти события пока не реализованы в MVP DentalFlow | Добавьте обработчики/хранилище или оставьте sync у Meta-партнёра |
| Пришёл `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, но канал не работает | Не сохранены IDs или code, либо code не обменян на token | Повторите callback-обмен на сервере и заново выполните `clinic:add` |
| `403` при сохранении webhook | Verify token не совпадает | Сверьте `WHATSAPP_VERIFY_TOKEN` посимвольно |
| `401 Invalid signature` | Неверный или пустой App Secret | Возьмите App Secret из App settings -> Basic и обновите секреты |
| `190` или истёк token | Используется временный user token | Выпустите System User token и проверьте `npm run whatsapp:token -- --check` |
| Входящее сообщение не появляется | Нет подписки WABA, неверный `phone_number_id` или channel paused | Запустите `whatsapp:doctor` и проверьте `whatsapp_channels` |
| `column "message_kind" does not exist` | Код новее схемы базы | Выполните `npm run db:migrate` |
| `131047` на свободном тексте | Прошло более 24 часов после сообщения пациента | Отправьте approved template |
| Ответ записан как draft | Глобально включён `draft` или `paused` | Включите «Автоответы» и проверьте `AGENT_DEFAULT_MODE` |

## Чек-лист перед передачей клинике

- [ ] Business Portfolio принадлежит клинике или есть явное разрешение владельца.
- [ ] Meta App добавлен в этот Business Portfolio и имеет WhatsApp Business Platform.
- [ ] У аккаунта есть Embedded Signup Coexistence или одобренный Meta Tech Provider/Solution Partner.
- [ ] WhatsApp Business App обновлён (ориентир: версия 2.24.17 или новее) и номер поддерживается Meta.
- [ ] Пройден Coexistence onboarding; сохранены WABA ID и `phone_number_id`.
- [ ] Exchangeable code обменян на итоговый access token на сервере.
- [ ] Не запускался `npm run whatsapp:register` для существующего номера.
- [ ] Включены `messages`, `smb_message_echoes`, `history`, `smb_app_state_sync`.
- [ ] Graph API показывает `is_on_biz_app=true` и `platform_type=CLOUD_API`.
- [ ] `WHATSAPP_APP_ID`, `WHATSAPP_APP_SECRET`, verify token и webhook URL настроены.
- [ ] `WHATSAPP_TOKEN_KEY` сохранён отдельно от базы.
- [ ] Выполнен `npm run db:migrate`.
- [ ] Канал создан через `npm run clinic:add` и имеет статус `active`.
- [ ] Проверен входящий message, ручной echo из приложения и ответ DentalFlow.
- [ ] Approved template для первого сообщения вне 24-часового окна.
- [ ] Владелец получил только свой логин, но не токены и App Secret.

## Официальные ссылки

- [Meta for Developers](https://developers.facebook.com/)
- [WhatsApp Cloud API: Get Started](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/)
- [Embedded Signup overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview)
- [Embedded Signup: onboarding WhatsApp Business App users](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)
- [Access tokens for WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens/)
- [WhatsApp webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/)
- [WhatsApp Manager](https://business.facebook.com/wa/manage/)
- [Официальная коллекция Cloud API от Meta в Postman](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api)

## Команды DentalFlow в одном месте

```bash
# База
npm run db:migrate

# Проверка итогового токена
npm run whatsapp:token -- --check

# Подключение клиники после Coexistence onboarding
npm run clinic:add

# Диагностика
npm run whatsapp:doctor -- --url https://ваш-домен
npm run whatsapp:doctor -- --server https://ваш-домен
```

Обычная команда `npm run whatsapp:register` в этот список намеренно не включена: для существующего номера WhatsApp Business App она не используется.
