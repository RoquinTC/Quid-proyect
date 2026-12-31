# AGENTS.md — Quid

Guía para quien retome este proyecto. Léela completa antes de tocar código:
son ~200 líneas que ahorran horas de redescubrimiento.

---

## 1. Qué es esto

**Quid** es una app de finanzas personales (Colombia). Web + Android.

| | |
|---|---|
| Stack | Next.js 16 (App Router), React 19, TypeScript strict, Prisma 6, Tailwind v4, Zustand, Zod 4, Vitest 4 |
| Móvil | Capacitor 8 (requiere Node ≥ 22) |
| Producción | `https://quid.roquintc.app` (túnel Cloudflare) |
| Servidor | Oracle `ubuntu@157.137.231.170`, repo en `~/proyectos/quid-proyect` |
| Local | Docker: `quid-app` (:3000), `quid-cron`, `quid-postgres` |
| Repo | `github.com/RoquinTC/Quid-proyect` |

**La app móvil es un shell remoto:** `capacitor.config.json` apunta
`server.url` a producción. El contenido (pantallas, lógica) siempre viene del
servidor; la APK solo aporta el contenedor y los plugins nativos. Por eso una
APK vieja sigue mostrando la versión nueva.

---

## 2. Orden de lectura (lo que importa, en orden)

1. **Este archivo.**
2. `docs/finanzas-backlog-mapa.md` — el mapa maestro de 51 ideas (F-01…F-51)
   con prioridad, tamaño, dependencias y estado. **Está sin rastrear en git
   a propósito** (ver §7). Si no existe en tu copia, pídelo al usuario.
3. `docs/finanzas-rea-maestro-v3.md` — análisis de apps de la competencia.
   **Solo inspiración**, nunca clonar.
4. `prisma/schema.prisma` — la verdad del modelo de datos (y sus gemelos
   `schema.postgres.prisma`, `schema.sqlite.prisma`, ver §6).
5. `src/lib/modules/registry.ts` — fuente única de módulos, acciones y
   secciones de ajustes.
6. `src/components/finance/finance-page.tsx` — las pestañas del módulo.

No empieces por los componentes grandes sin leer lo anterior:
`finance-overview.tsx` y `accounts-view.tsx` pasan de 1.500 líneas.

---

## 3. Arrancar

```bash
cd Quid-App
npm install
docker compose up --build -d quid-app     # local en http://localhost:3000
npx vitest run                            # 785 pruebas
npx tsc --noEmit                          # tipos
```

**Cada cambio de versión se hace con el script, nunca a mano:**

```bash
node scripts/sync-version.mjs --bump patch --notes "texto|otra línea"
```

Ese script actualiza `package.json`, `sw.js`, `release-notes.json`,
`version.json` y `android/app/build.gradle`.

---

## 4. Desplegar

```bash
# 1. bump de versión (obligatorio si cambió el front)
cd Quid-App && node scripts/sync-version.mjs --bump patch --notes "..."

# 2. commit + push
cd .. && git add Quid-App/ && git commit -m "..." && git push origin main

# 3. servidor
ssh -i ~/.ssh/quid_oracle_codex.key ubuntu@157.137.231.170 \
  'cd ~/proyectos/quid-proyect && git pull --ff-only && docker compose up --build -d quid-app'

# 4. verificar
curl -s https://quid.roquintc.app/version.json | head -c 40
```

**Sin el bump de versión el service worker sirve JS viejo.** No es opcional.

**La APK se publica sola:** el workflow `.github/workflows/android-apk.yml`
compara la versión de `package.json` con los releases y publica el que falte
en cada push a `main`. No hace falta crear tags.

---

## 5. Trampas que ya costaron tiempo

Las cinco que más duelen; la tabla completa está en
`Quid-App/docs/arquitectura.md` §7.

| Trampa | Qué pasa | Prevención |
|---|---|---|
| **Editar JSX a ciegas** | Bloques pegados en el componente equivocado, o ítems de menú que no aparecen | `edit` con anclas exactas; `npx tsc --noEmit` tras cada cambio; **verificar en pantalla** |
| **`@unique` nuevo en Prisma** | `db push` se niega y el contenedor entra en bucle (**tumba producción**) | Nunca en columnas existentes; índice simple + validación en código |
| **Tablas sueltas en Postgres** | Igual: bucle de reinicio | Respaldo a **archivo** (`pg_dump` a `backups/`); nunca a una tabla temporal |
| **Rutas nuevas en `/api`** | El proxy responde 401 antes del handler | Agregarlas a `PUBLIC_ROUTES` si se autentican solas |
| **Datos de dinero** | En producción hay transacciones reales | Nunca borrar sin respaldo; informar el antes y el después |
## 6. Reglas de datos

**Tres esquemas Prisma en paralelo** (`schema.prisma`,
`schema.postgres.prisma`, `schema.sqlite.prisma`): se cambian juntos.

Modelo nuevo ⇒ además `src/lib/data-registry.ts` y el par en
`scripts/migrate-sqlite-to-postgres.mjs`. Hay prueba que falla si se olvida.

Sin carpeta `migrations/`: el entrypoint corre `db push` y migraciones
idempotentes en Node. Detalle y trampas: `Quid-App/docs/arquitectura.md`.

**Todos los cálculos de dinero** viven en `src/lib/finance/` y están probados;
ninguna vista suma saldos. Reglas completas: `Quid-App/docs/reglas-dinero.md`.
## 7. `docs/` está sin rastrear a propósito

Contiene el análisis REA de APKs de terceros (competencia). **No lo subas a
GitHub.** Al `git add`, usa rutas concretas:

```bash
git add Quid-App/            # sí
git add .                    # NO — arrastra docs/
```

---

## 8. Principios de trabajo del dueño

- Trabajo **por fases**, con verificación local antes de desplegar.
- Quiere saber **el comando exacto** y **qué cambio visible** esperar.
- Prefiere explicaciones en texto plano, honestas: si algo falló, decirlo.
- **Nunca** borrar datos en silencio.
- Nunca publicar montos o nombres de cuentas reales en resúmenes.
- La inspiración de otras apps es para **mejorar**, no para copiar.

---

## 9. Estado al 2026-11-07

| | |
|---|---|
| Versión producción | ver `/version.json` (al cierre de esta sesión: **1.1.43**) |
| Último commit | ver `git log -1` (no lo fijes aquí, se desactualiza) |
| Pruebas | 804 en 47 archivos |

**Fases 0, 1 y 2 completas.** Fase 3 en curso.

Entregado en las últimas sesiones:
- F-49 Bandeja de capturas (SMS, correo, pegado) con clasificador y duplicados
- F-01 Captura por SMS opt-in · F-22 Captura por correo con token
- F-36 Reglas texto → categoría/cuenta
- F-41 Proyección del saldo (punto más ajustado)
- F-51 Decimales + F-51b máscara de miles en los montos
- Reestructura: 19 widgets duplicados → Resumen (3) + Cuentas (4) + Análisis (nuevo)
- Ajustes agrupados en GENERAL / MÓDULOS / SISTEMA
- `src/lib/modules/registry.ts` creado
- Recordatorios: un solo motor (`src/lib/reminders/engine.ts`). Las fechas se
  comparan por clave `YYYY-MM-DD` (nunca restando milisegundos) y cada aviso
  suena al cambiar de tramo —30 · 7 · 1 · 0 · vencido—, no todos los días.
- **F-10 · hallazgos del período**: `src/lib/finance/insights.ts` (reglas puras)
  + `/api/finance/insights` + panel en Análisis. Seis tarjetas accionables:
  tasa de ahorro, ritmo de gasto, categoría que subió, presupuestos, gasto más
  grande y categoría que bajó.
- **F-09 · reporte mensual**: `lib/finance/monthly-report.ts` (modelo y
  narrativa) + `/api/finance/monthly-report` + hoja en Análisis. KPIs con
  cambio, evolución de 6 meses, dona de distribución, tablas de gasto e
  ingreso y los hallazgos de F-10. Se comparte como texto y como **imagen PNG**
  (`html-to-image`, cargado en diferido: comparte el archivo o lo descarga).
- **F-23 · suscripciones**: `lib/finance/subscription-detector.ts` (cobros
  mensuales repetidos: mismo comercio normalizado, intervalo 25–35 días y monto
  estable) + `/api/finance/subscriptions/detect` y `/dismiss` + cápsula en
  Análisis. Al crear se elige gasto / ingreso / transferencia y se reusa
  `POST /api/recurring`. El descarte vive en `subscription_suggestion_dismissals`
  (base, no dispositivo) para que valga en todos los equipos.
- **Aura con más herramientas (base de F-21)**: **59 herramientas** en
  `lib/aura/tools/` (32 lectura, 27 escritura), cubriendo los cuatro módulos y
  los datos transversales (listas, recetas, salud, logros, compartidas,
  movimientos de despensa, autorizaciones). Todas las escrituras van por
  propuesta + confirmación. El `userId` lo resuelve el servidor (sesión o
  `x-aura-token` + `telegramId`) y nunca se acepta del cliente; hay test de
  aislamiento entre usuarios. **Único flujo sin exponer a propósito:** pagar la
  cuota de una tarjeta con interés/ciclo (vive en `/api/debts/[id]/pay`).
- **Chat de Aura en la app** (`components/aura/aura-chat.tsx`): botón flotante
  sobre la barra inferior, hoja de conversación con preguntas rápidas, y las
  propuestas de escritura llegan como tarjeta con **Confirmar / Cancelar**.
  Usa el mismo motor que Telegram (`/api/aura/chat`) y el mismo gateway de
  confirmación (`/api/aura/tools/confirm`), así que no hay un segundo camino de
  escritura.
- **Aura en Telegram (radar diario)**: `GET /api/aura/digest` arma el mensaje
  del día (pagos pendientes + citas) y devuelve `items` con el **id** de cada
  pago, para que el bot pueda pintar botones. Es idempotente por día
  (`appNotification` tipo `aura_daily_digest`). La confirmación desde Telegram
  usa `POST /api/recurring/{id}/confirm` con `x-aura-token` + `telegramId`: el
  usuario se resuelve en la base y la lógica de dinero es **la misma** de la app
  (no hay un segundo camino). Ese cambio además corrigió un `Decimal` que
  entraba como `any` en `confirmedAmount`.

- **F-30 · privacidad de montos (parcial)**: botón de ojo en el encabezado,
  `lib/privacy-mode.ts` (estado en `localStorage`) y la clase `quid-money` que
  el CSS difumina cuando `<html>` tiene `quid-hide-amounts`. Ya aplicada al
  tablero (balance, ingresos, gastos). **Pendiente:** marcarla en el resto de
  pantallas (cuentas, deudas, presupuestos, análisis, reporte).

- **F-17 · respaldo cifrado**: `lib/backup-crypto.ts` cifra el export completo
  con AES-256-GCM y llave derivada por PBKDF2-SHA256 (200.000 vueltas, sal e IV
  por archivo). El archivo `.quid` se descarga o se comparte desde el menú de
  usuario; la contraseña nunca se guarda ni sale del dispositivo. El descifrado
  para **restaurar** ocurre en el teléfono y el import pide confirmación en dos
  toques (reemplaza los datos de la cuenta).
- **F-16 · bloqueo con PIN**: `lib/pin-lock.ts` guarda solo el **hash** SHA-256
  del PIN en el dispositivo (nunca en la base ni en el servidor) y bloquea al
  abrir la app o tras 3 minutos de inactividad. El menú de usuario abre
  "Bloqueo con PIN". La biometría queda pendiente: exige instalar un plugin
  nativo y reconstruir la APK.
- **Catálogo de tipos de deuda** (`lib/debts/debt-types.ts`): ocho tipos —
  tarjeta de crédito, tarjeta de tienda, personal/libre inversión, vehículo,
  hipoteca, educativo, informal y "otra"— y cada uno declara su
  **comportamiento**: `revolving` (corte, pago = transferencia), `installment`
  (cuotas, interés, pago = gasto) u `open_balance` (saldo sin cuotas). El resto
  del código pregunta por el comportamiento (`isInstallmentDebt`,
  `isRevolvingDebt`), no por el nombre; los valores históricos `loan` y `other`
  siguen funcionando por alias. Sin migración: `debt.type` es texto.

**Bugs corregidos:**

- **Reverso de pago en deudas** (`/api/debts/[id]/reverse-pay`): el pago deja
  `remainingBalance = 0`, y el reverso no lo restauraba; la cuota volvía como
  "pagada" con pendiente $0 y no se podía cobrar otra vez (solo se notaba en
  préstamos, donde el capital pendiente vive en ese campo). Ahora el reverso
  devuelve el capital, y en préstamos lo iguala al saldo de la deuda.
  `reverse-abono` ya lo hacía bien.

**Pendiente técnico (importante):**

1. **Extraer el pago de cuota de deuda** a `lib/finance/debt-payment.ts` para
   que la ruta `/api/debts/[id]/pay` y Aura usen el mismo código. Hoy ese flujo
   (606 líneas, intereses, ciclos, presupuestos) **no tiene pruebas** y no se
   expuso a Aura a propósito. Plan acordado: pruebas de caracterización primero,
   extracción mecánica después, y verificar que las pruebas pasan **sin
   cambios**.

**Pendiente funcional, en este orden:**

1. ✅ **Hamburguesa cableada al registro** (2026-11-07) — `app-sidebar.tsx`
   ya hace `.map()` sobre `QUID_MODULES`; cada módulo abre con "Abrir ⟨módulo⟩"
   y sus acciones agrupadas por verbo (CREAR / REGISTRAR / GESTIONAR). El
   registro ahora tipa `id` contra `ModuleType` y `SidebarAction`, así que una
   acción nueva no compila si ninguna página la atiende.
2. ✅ **Ajustes cableado al registro** (2026-11-07) — `settings-page.tsx`
   arma las 7 tarjetas con `.map()` sobre `APP_SETTINGS_SECTIONS` agrupado por
   `group`. La tarjeta (icono, gradiente, borde, ancho, solo-admin) vive en el
   registro, y `Record<SettingsSectionId, …>` obliga a que toda sección nueva
   tenga su pantalla.
3. ✅ **Ajustes plegados** (2026-11-07) — Finanzas pasa de 4 filas (una con 8
   bloques dentro) a **7 filas de un tema cada una**: Ciclo y fechas ·
   Presentación · Captura automática · Corte y reinicio · Cuentas · Categorías
   · Importación. Generales: "Personalización" (5 tarjetas) se parte en
   "Apariencia" y "Alertas en la app"; quedan 7 filas. Transporte ya tenía una
   fila por tema (5). Salud 3, Despensa 2, Aura 4.
4. **Portada de Análisis** — el donut de "dónde se va la plata", en pesos.
5. **Consejos con IA** — Aura redacta sobre cifras que Quid calcula
   (nunca al revés). Puente existente: `/api/aura/tools` con `x-aura-token`.

---

## 10. Verificar antes de decir "listo"

```bash
cd Quid-App
npx tsc --noEmit          # obligatorio
npx vitest run            # obligatorio
git status --porcelain    # que no queden restos
```

Y si el cambio es visual, **míralo**: el teléfono del dueño se conecta por
USB (`adb`) y produce capturas reales. No declares una pantalla arreglada sin
haberla visto.

---

## 11. Roadmap por fases

Del mapa (`docs/finanzas-backlog-mapa.md` §4). **Ya no inventes el orden: está fijado.**

### ✅ FASE 0 — "Una tarde cada una" · COMPLETA
`F-29` edición solo-este/futuros · `F-42` ciclo presupuestal + quincena ·
`F-03` calculadora en el alta · `F-45` saldo corrido · `F-51` preferencias
(decimales, inicio de semana)

### ✅ FASE 1 — "El núcleo del HOY" · COMPLETA
`F-39` separar Gasto de Pago · `F-28` instancias de recurrentes ·
`F-06` vencidos vs próximos · `F-43` grupos de categorías ·
`F-05` Safe to Spend · `F-38` anatomía del disponible

### ✅ FASE 2 — "Captura sin fricción" · COMPLETA
`F-49` bandeja unificada · `F-01` SMS opt-in · `F-22` correo con token ·
`F-36` reglas texto→categoría · `F-41` proyección del saldo ·
`F-02` voz → **ya cubierta por Aura** (Whisper en Telegram, verificado)

Pendiente menor de esta fase: `F-04` onboarding de permisos.

### 🔄 FASE 3 — "Que valga volver" · EN CURSO
Añadido por el dueño, fuera del mapa: **rediseño de menús** (§12).
Después, en el orden del mapa:

| | Idea | Nota |
|---|---|---|
| 1 | ✅ `F-10` Insights | Hecho: 6 hallazgos accionables en Análisis (`lib/finance/insights.ts`) |
| 2 | ✅ `F-09` Reporte mensual | Hecho: KPIs, 6 meses, dona, tablas y narrativa; compartir texto o **imagen PNG** |
| 3 | ✅ `F-23` Suscripciones | Hecho: cápsula en Análisis con candidatos detectados; crea el recurrente eligiendo gasto/ingreso/transferencia; descarte en base |
| 4 | 🔄 `F-21` Chat IA con acciones | **Chat + 32 lecturas + 27 escrituras**. Solo falta exponer el pago de cuota de tarjeta con interés/ciclo |
| 5 | 🔄 `F-30` Privacidad de montos | Hecho en tablero, deudas, cuentas y presupuestos. **Análisis y reporte no aplican bien**: los montos van dentro de frases y del PNG exportado, donde el CSS no llega |
| 6 | ✅ `F-16` PIN | Bloqueo con PIN local (`lib/pin-lock.ts`), se activa desde el menú de usuario. Biometría **no**: falta plugin nativo y recompilar APK |
| 7 | ✅ `F-17` Respaldo cifrado | `lib/backup-crypto.ts` (AES-256-GCM + PBKDF2 200k); crear y **restaurar** `.quid` desde el menú de usuario (el restore pide confirmación en dos toques) |

Sueltos al final de la fase: `F-32` portapapeles · `F-44` bolsillos ·
`F-47` naturalezas de cuenta. **`F-33` hecho**: `components/layout/release-notes.tsx`
lee `public/release-notes.json` y muestra las novedades; se abre una sola vez
por versión (marca en `localStorage`) y desde el menú de usuario.

**Nota de esa entrega:** los ítems del menú de usuario para PIN y respaldo se
habían agregado solo como imports, sin la entrada visible. En 1.1.57 el menú
quedó completo (Novedades · Respaldo cifrado · Bloqueo con PIN · Cerrar sesión).
Si se agrega una opción ahí, **verificar en pantalla** que aparece.

### ⏳ FASE 4 — "Diferenciación"
`F-24` patrimonio neto → `F-25` préstamos/me deben → `F-26`/`F-27` pareja y
workspaces → `F-50` viajes → `F-13` recurrencia granular → `F-12` multi-moneda
→ `F-14` ledger verificable → `F-11` widgets de inicio

**F-24 · patrimonio neto (hecho)**: `lib/finance/net-worth.ts` (función pura),
`/api/finance/net-worth` y tarjeta en Análisis + tablero. Activos = cuentas +
ahorros + CDT (capital + interés); pasivos = deudas; el neto se muestra con
"Tienes" y "Debes". Falta el histórico (evolución mes a mes).

**F-25 · préstamos entre personas (hecho)**: modelos `PersonLoan`
(`person_loans`) y `PersonLoanInstallment` (`person_loan_installments`), con
`direction` (`lent` = me deben · `borrowed` = debo), cuotas y abonos.
API: `/api/person-loans` (listar con cuotas y crear con N cuotas),
`/[id]/pay` (registra movimiento real, mueve la cuenta, no toca presupuestos) y
`/[id]/reverse` (borra el movimiento y reabre la cuota). UI: `+ → Préstamo a
persona` y tarjeta en Análisis con cuotas, **Pagar** y **Revertir**. Suma al
patrimonio neto (activo/pasivo). **Falta**: editar/eliminar el movimiento desde
la lista de transacciones y el historial por persona.

### ⏳ FASE 5 — "Largo plazo"
`F-19` contrato de datos para agentes · `F-34` simulación premium ·
`F-37` infra de producto

**F-53 · disponible vs. apartado (auditoría 2026-11-17)**: `Account` tiene
`excludeFromAvailable`, pero **no se usaba en ningún cálculo**: el tablero sumaba
todo y decía "tienes 4 millones" aunque 3 estuvieran apartados. Ahora
`lib/finance/available.ts` (`balanceBreakdown`) es la única fuente y devuelve
`{ total, available, apartado }`; el tablero ("Dinero disponible") y el widget
Balance de Finanzas usan `available`, y bajo el monto se aclara cuánto está
apartado. `accounts-view` ya lo hacía bien y se mantiene. El consejero del plan
también lo respeta: el colchón es `max(metas + CDT, cuentas apartadas)` para no
contar dos veces la misma plata. **Ampliado 2026-11-18**: Aura responde con
"disponible" y "apartado" (`getBalanceSnapshot` devuelve los tres números y
`AccountChoice` lleva `available`), y el simulador de deudas avisa y bloquea un
abono extra mayor que el dinero disponible, mostrando "Disponible hoy: X · lo
apartado no cuenta".

**F-52 · planes de proyecto (en curso, pedido del dueño)**: "quiero la casa en
5 años" con escenarios de ahorro/CDT/ETF. Hecho: modelos `project_plans` y
`plan_scenarios`, motor `lib/finance/project-plan.ts` (aporte necesario, meses,
valor futuro, rango con volatilidad), API `/api/finance/plans` (+ `/[id]` y
`/[id]/apply` que crea la meta real), **pantalla en Análisis**
(`components/finance/project-plans-card.tsx`: crear, **editar**, **eliminar**,
ver proyección y rango por escenario, editar la tasa y recalcular, botón "Crear
meta") y **4 herramientas de Aura**: `crear_plan_proyecto`,
`consultar_planes_proyecto`, `simular_plan_proyecto`,
`investigar_opciones_ahorro` (usa `lib/ai/llm.ts` → FreeLlmAPI; las tasas que
devuelve son **sugerencias sin verificar**). Regla firme: nunca prometer
rendimientos; siempre rango + supuesto editable + fuente.

**F-52b · el consejero (`lib/finance/plan-advisor.ts`)**: el dueño pidió no
preguntar "¿cuánto aportarás?" sino **proponer** un aporte real. Toma ingresos y
gastos promedio de 3 meses, cuotas de deudas activas y el colchón apartado
(metas + CDT) y decide: `not_yet` (no queda excedente), `pay_debt_first`
(cuotas > 30% del ingreso → 20% del excedente), `build_emergency_first` (falta
colchón de 3 meses → 40% al plan y el resto al colchón) o `start` (50%). Nunca
propone más que el excedente. Endpoint `/api/finance/plans/suggestion` y botón
"¿Cuánto puedo aportar? Que Quid lo calcule" en la tarjeta.
**Falta**: seguimiento mensual (proyectado vs real), que la investigación de
Aura llene los escenarios desde el chat, y que el consejero también alimente a
Aura por chat.

### Decisión cerrada
`F-15` unidades menores → **no migrar**. Los montos se guardan como están.

---

## 12. Rediseño de menús (en curso, pedido del dueño)

**Motivo:** el menú hamburguesa y los ajustes se armaban con listas escritas
a mano en cada archivo, y se desincronizaron. Finanzas terminó dentro de
"TU CUENTA" aunque es un módulo completo. Además, la hamburguesa solo ofrece
acciones de *crear*, sin ninguna de *ir al módulo*.

**Principio:** una sola fuente de verdad, abierta a futuro. Agregar un módulo
(Viajes, Inversiones, Pareja) debe ser **agregar una entrada**, no editar tres
archivos.

### Hecho
- `src/lib/modules/registry.ts` — 5 módulos, 18 acciones (con icono y verbo),
  7 secciones de ajustes, 9 pruebas de invariantes.
- Ajustes agrupado: **GENERAL** (generales, Aura) · **MÓDULOS** (Finanzas,
  Transporte, Salud, Despensa) · **SISTEMA** (administración).
- Finanzas salió de "tu cuenta" y quedó donde corresponde.
- **Hamburguesa cableada al registro** (`app-sidebar.tsx`, 2026-11-07): se
  borraron las ~130 líneas de lista escrita a mano. Cada módulo abre con
  "Abrir ⟨módulo⟩" y sus acciones agrupadas por verbo. El registro tipa `id`
  contra `ModuleType` y `SidebarAction`: una acción nueva no compila si ninguna
  página la atiende.
- **Ajustes cableado al registro** (`settings-page.tsx`, 2026-11-07): las 7
  tarjetas se pintan con `.map()` sobre `APP_SETTINGS_SECTIONS` agrupado por
  `group`. Icono, gradiente, borde, ancho y "solo admin" viven en el registro.
  El título y el subtítulo de cada pantalla salen de `label`/`hint` (ya no hay
  ocho ternarios ni un `if` por pestaña). `Record<SettingsSectionId, …>` impide
  agregar una sección sin pantalla: no compila.
- **Ajustes plegados** (`finance-settings.tsx`, `general-settings.tsx`,
  2026-11-07): cada tema tiene su propia fila plegable.
  Finanzas: 4 filas → **7** (Ciclo y fechas · Presentación · Captura automática
  · Corte y reinicio · Cuentas · Categorías · Importación). La fila "Ciclo"
  tenía 8 tarjetas dentro; ahora ninguna fila pasa de tres.
  Generales: "Personalización" (5 tarjetas) → "Apariencia" + "Alertas en la
  app"; quedan 7 filas. Transporte ya estaba bien (5 filas); Salud 3,
  Despensa 2, Aura 4.

### Pendiente (cosmético, no urgente)
1. **Quitar la tarjeta anidada** dentro de cada fila: al abrir una fila se ve
   una `Card` dentro de la `Card` del acordeón (borde doble). Recortarlo no
   cambia la estructura, solo el acabado.

### Objetivo visual
Cada pestaña de módulo con la misma estructura:

```
▸ Ciclo y fechas
▸ Captura automática       (SMS · correo · reglas)
▸ Presentación             (decimales · inicio de semana)
▸ Cuentas e importación
▸ Categorías
```

Y la hamburguesa:

```
Finanzas ▸
   CREAR       Nueva Transacción · Cuenta · Presupuesto · Meta · Deuda · CDT · Pago
   GESTIONAR   Categorías
```

### Lo que NO se toca
El dueño decidió **mantener dos menús** (hamburguesa = trabajar, ajustes =
configurar). No unificar en uno. Solo hay que hacer evidente la diferencia.
---

## 13. Reorganización pendiente (decisión del dueño, 2026-11-18)

El dueño lo pidió explícito: **"al final tenemos que darle un nuevo orden a
todo y reorganizar"**. No es cosmético; hay deuda estructural acumulada:

| Problema | Dónde se siente | Qué haría falta |
|---|---|---|
| Archivos gigantes | `finance-overview.tsx` (1.500+), `accounts-view.tsx` (1.500+), `finance-page.tsx`, `lib/aura/index.ts` (2.000+) | Partir por responsabilidad (datos, cálculo, vista) y dejar el componente solo pintando |
| Cálculos de dinero dispersos | Cada tarjeta suma saldos a su manera (el bug de F-53 nació así) | **Una sola capa `lib/finance/`** como fuente; ninguna vista suma saldos por su cuenta |
| "Disponible" con varios nombres | tablero, cuentas, Aura, simulador, planes | Un concepto único documentado (`available` / `apartado` / `total`) y usarlo en todos lados |
| Pestañas de Finanzas desordenadas | Resumen, Cuentas, Deudas, Ahorros, CDT, Presupuestos, Recurrentes, Análisis, Simulador | Reagrupar: **HOY** (disponible, próximo, hallazgos) · **PLANEAR** (presupuestos, metas, planes, CDT) · **DEUDAS** · **ANÁLISIS** |
| Aura con 59 herramientas planas | `lib/aura/tools/` | Agrupar por dominio y documentar cuáles son de lectura/escritura en un índice legible |
| Documentación regada | `AGENTS.md` crece por secciones | Dividir: `docs/arquitectura.md`, `docs/dinero.md` (reglas de cálculo), `docs/aura.md` |

**Hecho (2026-11-18):** `Quid-App/docs/reglas-dinero.md` escrito (disponible/apartado/total, patrimonio, cuándo es gasto, cuotas, colchón, préstamos entre personas, planes, fechas) y **todos los cálculos de saldos unificados en `lib/finance/available.ts`** — tablero, Finanzas y Cuentas ya usan `balanceBreakdown`; no quedan sumas de saldos sueltas en vistas. **Pestañas reagrupadas (F-54)**: Finanzas pasa de 9 a **4 bloques** — HOY (`overview`, `inbox`, `accounts`) · PLANEAR (`budgets`, `savings`, `cdts`, `recurring`) · DEUDAS (`debts`) · ANÁLISIS (`analysis`) — con barra de bloques arriba y las pestañas del bloque debajo; el `FinanceSubView` interno no cambió, y el deslizamiento solo cambia entre pestañas del mismo bloque.

**Documentación dividida (2026-11-18):** `Quid-App/docs/arquitectura.md`
(stack, mapa de carpetas, datos, cálculos, navegación, despliegue, trampas) y
`Quid-App/docs/aura.md` (dos cerebros, 59 herramientas por dominio,
propuesta + confirmación, canales, límites). §5 y §6 quedaron resumidos con
enlaces.

**Aura dividida (F-55, 2026-11-18):** `lib/aura/index.ts` bajó de 2.181 a
**1.631 líneas**; lo extraído quedó en `lib/aura/utils.ts` (ayudantes puros:
fechas, texto, `DateRange`) y `lib/aura/snapshots.ts` (lecturas de base de
datos: saldos, movimientos, deudas, metas, radar, vehículos, salud, despensa).
El corte se hizo con emparejado de llaves, no por números de línea, y las 852
pruebas pasaron **sin cambios**.

**Resumen de Finanzas dividido (F-56, 2026-11-18)**:
`finance-overview.tsx` bajó de 1.567 a **1.299 líneas**; los widgets visuales
(`CircularProgress`, los dos tooltips de gráficas, `WidgetCustomizationDialog`)
y la configuración de widgets (`WidgetConfig`, `DEFAULT_WIDGETS`,
`FULL_MONTH_NAMES`) viven ahora en `components/finance/overview-widgets.tsx`
(317 líneas). Mismo criterio: emparejado de llaves, sin cambios de
comportamiento y con las 852 pruebas intactas.

**Cuentas separada (F-57, 2026-11-18)**: `accounts-view.tsx` bajó de 1.723 a
**1.620 líneas**; el tooltip de la gráfica, la mini-línea de tendencia y
`computeBalanceHistory` viven en `components/finance/accounts-view-parts.tsx`
(125 líneas). **Corte conservador a propósito**: las tarjetas ordenables
(drag & drop) y la configuración de widgets siguen en la vista porque dependen
de tipos y constantes locales; moverlas exige separar antes ese estado.

**F-58 · seguimiento del plan (hecho 2026-11-18)**: `lib/finance/plan-progress.ts`
compara lo que deberías tener hoy (aporte + tasa supuesta) contra lo apartado de
verdad, y devuelve `ahead` / `on_track` / `behind` / `unknown`, con el aporte
mensual necesario si vas atrasado. Se muestra en la tarjeta del plan con color.
Sin dato real (`actualAmount = null`) no inventa estado. Lo "de verdad" sale de
la meta vinculada (`goalId`); si no hay meta, se toma el monto del plan.

**F-59 · cuotas de deuda en la proyección (hecho 2026-12-11)**: la proyección
del saldo (`/api/finance/projection`) solo aplicaba pagos recurrentes, así que
la cuota del crédito o de la tarjeta no bajaba el saldo y el resultado salía
**inflado**. Ahora `lib/finance/projection.ts` expone `installmentTotal` y
`installmentEvents`, la ruta suma las cuotas pendientes (`nextPaymentDate <= fin
de ventana`, repitiendo cada mes hasta agotar `totalInstallments`) y, para
tarjetas de crédito sin cuotas, el `monthlyPayment` en el día `paymentDate`.
Las cuotas **vencidas** se corren en meses completos hasta caer en la ventana
(sin duplicar ni inventar una extra). Producción tenía 18 cuotas pendientes, las
18 dentro de la ventana de 60 días.

**F-60 · la cuota registra el total real (hecho 2026-12-11)**: en un préstamo de
**cuota variable** el cliente enviaba capital, interés y otros cargos, pero
`if (isLoanFixed)` los descartaba: el gasto quedaba solo con el capital
($210.986 en vez de $286.166). Ahora las tres cifras se envían para cualquier
préstamo, la ruta usa los valores guardados de la cuota como respaldo (no 0) y
acepta `confirmedTotals` (total real pagado) para que el movimiento sea
exactamente lo que salió de la cuenta. Además, la lista de cuotas mostraba la
**fecha de compra**; ahora muestra la fecha de la cuota (`nextPaymentDate`).
La proyección **agrupa por deuda y día**: si una tarjeta tiene tres compras que
vencen el mismo día, se ve una sola línea con la suma.

**F-61 · capital fijo + interés sobre el saldo (hecho 2026-12-11)**: el crédito
del dueño es de **capital fijo** (`monthlyPayment` = cuota de capital) con
**interés variable**, porque se calcula sobre el saldo del momento. El
formulario rellenaba "cuota − interés" como capital (modelo de cuota fija total)
y por eso el capital salía recalculado. Ahora, cuando `paymentType = "variable"`,
el formulario propone **capital fijo del plan + interés del mes sobre el saldo**
y envía la tasa, para que el servidor calcule el interés si se deja vacío. El
gasto registrado es la suma real (capital + interés + otros).

**F-62 · dos fechas en cada cuota (hecho 2026-12-14)**: el cambio de F-60
(mostrar `nextPaymentDate`) dejó al dueño sin poder identificar qué compra era
cada cuota. Ahora la tarjeta muestra **las dos**: `Compra dd/mm` (azul) y
`Paga dd/mm` / `Venció dd/mm` (rojo/ámbar/gris según estado). La agrupación por
fecha vuelve a ser por **fecha de compra** (el encabezado dice "N compras") y el
orden dentro del estado también.

**F-63 · tarjetas de cuotas compactas y una sola fecha de pago (2026-12-14)**:
la fecha de pago quedó **una sola vez**, arriba a la derecha (`Paga` / `Venció`
+ fecha) para todos los estados — antes salía en la esquina solo en las futuras
y F-62 la duplicó en la fila de datos. La fila de datos conserva `Compra
dd/mm` y los montos. Se redujo el alto: `p-2.5`, `mb-1.5` entre tarjetas,
márgenes `mt-1`/`mt-0.5` y barra de progreso de `h-0.5`.

**F-64 · la cuota siguiente no se pierde (hecho 2026-12-22)**: una compra en
tarjeta de 3 cuotas (RappiCard) mostraba solo la cuota 1; la 2/3 no existía.
Causa: al **reversar** el pago de una compra en cuotas, `reverse-pay` devolvía
`remainingBalance = capitalPaid` (solo el capital de esa cuota) en vez del
pendiente de toda la compra, y al volver a pagar `balanceAfterPayment` daba 0:
no se creaba la siguiente cuota. Arreglos: (1) `reverse-pay` restaura
`capitalPaid + pendiente de la cuota siguiente` (o reconstruye desde el plan si
ya no existe); (2) `lib/installment-payment.ts` gana
`getPurchaseRemainingCapital` — si una fila perdió su `remainingBalance` pero
tiene cuotas por delante, se reconstruye con `totalAmount − cuotas anteriores ×
cuota`; se usa en `pay`, `reverse-pay` y los filtros de cuotas de las pantallas;
(3) reparación de datos en producción: se creó la cuota 2/3 pendiente
(`cmxf64repair00000000000002`, vence 2027-01-03) y se restauró el pendiente de
la cuota 1. Respaldo previo: `backups/installments_before_f64.sql`. Ojo: el
saldo de la deuda ya incluía esos $102.666,67; la reparación no lo cambió.

**F-65 · proyección por cuenta y bolsillo (hecho 2026-12-29)**:
`/api/finance/projection` ya no suma solo las cuentas principales ni resta
todos los pagos de ese total. `lib/finance/projection.ts` añade
`buildProjectionBuckets` (cuentas + bolsillos, respetando `excludeFromAvailable`
y sin tarjetas de crédito) y `buildAccountProjection`: cada evento se carga a
la cuenta/bolsillo que lo paga (`accountId`/`subAccountId`; en transferencias
sale del origen y entra al destino); los pagos de cuentas/bolsillos apartados
no tocan el disponible. La respuesta trae `available` (campos de siempre),
`apartado` y `total` (cada uno con sus días), y `buckets` con saldo inicial,
mínimo y pagos por cuenta/bolsillo. `ProjectionView` muestra el desglose y el
día con saldo disponible y apartado. El evento de cuota lleva la cuenta y el
bolsillo, y las cuotas de una misma tarjeta solo se agrupan si salen del mismo
lugar. Tests: `finance-projection-buckets.test.ts` (10).

**F-66 · revisión de 9 bugs (hecho 2026-12-29)**:
- **Inicio/Cuentas**: ingresos y gastos salen de
  `/api/budgets/spending-income?periodOffset=0`, no de `budget.spent`. Un
  ingreso manual sin presupuesto de ingreso ya se cuenta.
- **Ahorros**: `syncSavingsBudget` guarda en `spent` solo los aportes del
  período (helper `lib/finance/savings-budget.ts`); el saldo de la meta sigue
  siendo `currentAmount`. `/api/budgets` y `/api/savings` refrescan al listar.
- **Análisis/Planear**: `lib/finance/period-actuals.ts` (`summarizePeriodFlows`,
  `periodInitialBalance`) unifica los flujos reales; la cascada muestra como
  "Resultado del mes" ingreso − gasto del período y parte del saldo real.
- **Proyección**: si una cuota tiene `installmentAmount = 0`, usa
  `getScheduledCapital` (total / cuotas) como el flujo de pago. Era el caso de
  una compra de tarjeta con cuota vencida que la proyección ignoraba.
- **CDT → meta**: `POST /api/cdts` sincroniza la meta al crear un CDT vinculado;
  `GET /api/savings` refresca saldos al listar.
- **Aporte a meta**: `savingsContributeSchema.description` acepta `null` (el
  formulario lo enviaba vacío y fallaba con "Datos inválidos").
- **Cuentas**: los botones Ingreso/Gasto abren `TransactionForm` con su
  `defaultType`; al abrir manda el botón que lo abrió.
- **Formularios**: `FormField`/labels marcan obligatorios y muestran qué falta
  en cita médica, CDT y meta (helpers en `lib/forms/required-fields.ts`).
- **Tasas**: `formatDebtRate`/`describeDebtRate` en `lib/debts/debt-types.ts`
  unifican la etiqueta (préstamo = NMV anual; tarjeta = mensual).
- Tests nuevos: `finance-period-actuals`, `finance-savings-budget`,
  `savings-cdt-sync` (rutas con base local), `ui-bugfixes` y caso F-66 en
  `projection`.

**F-67 · proyección simple y cuatro bugs de fechas/recurrentes (hecho 2026-12-30)**:
- **Rediseño de Proyección** (`components/finance/projection-view.tsx`): un
  solo número (**Disponible hoy**) y una **línea de tiempo** con un renglón
  por día con movimiento. Cada renglón agrupa los eventos del día, muestra el
  neto y el acumulado “Quedas en $X”. Titular: “No queda en negativo en los
  próximos N días” o la fecha del primer día en negativo. Se eliminaron los
  KPIs repetidos, el desglose por cuenta, los mínimos por cuenta y el bloque
  Apartado. Usa **solo** `startBalance` y `days` (disponible): lo apartado se
  calcula en la API pero no se pinta; la nota al pie lo aclara. Funciones
  puras en `lib/finance/projection-timeline.ts` con pruebas.
- **Horizonte 30/60/90**: la API filtra por día de negocio dentro de
  `[hoy, hoy + days − 1]` y devuelve `horizonDays`. La vista descarta
  respuestas viejas (`requestIdRef`) y pide `cache: "no-store"`; muestra
  skeleton mientras carga.
- **Fechas sin corrimiento**: `toBusinessDateKey()` en `lib/finance/projection.ts`
  trata `00:00Z` y `05:00Z` como el mismo día (medianoche UTC vs medianoche de
  Colombia) y lee fechas con hora real en Bogotá. La ruta de proyección usa
  margen de ±1 día al consultar y filtra por clave de día; las cuotas
  normalizan su `nextPaymentDate`. `recurringDateKey()` usa el mismo criterio.
  Los POST/PUT de recurrentes guardan fechas sin hora con `createColombiaDate`
  (05:00Z), no con `new Date("YYYY-MM-DD")` (00:00Z).
- **Cuota en compra guardaba `accountId = null`**: la API
  `/api/debts/[id]/installments` sí lo guarda; el formulario
  (`installment-form.tsx`) ahora lee también el valor visible del `<select>`
  (ref + `onInput`) al enviar. Una compra ya creada sin cuenta no se corrige
  sola: hay que editarla y elegir cuenta. `installment-plan.tsx` muestra
  “Paga desde: …”.
- **Pendientes recurrentes duplicados**: al confirmar una ocurrencia,
  `recurring/[id]/confirm` consulta pendientes de la misma serie/grupo y solo
  crea la siguiente si no existe ese día (`hasPendingOccurrenceOnDate`).
  `payroll/route.ts` y `payroll/[id]/route.ts` deduplican por día al generar.
  DELETE `scope=series` compara días de negocio y solo cancela fechas
  **posteriores** (un duplicado real del mismo día permanece). El formulario
  de recurrentes bloquea dos quincenas en el mismo día.
- Tests nuevos: `finance-projection-timeline.test.ts`,
  `projection-api.test.ts` (base local: cuenta de cuota, horizonte, fecha sin
  corrimiento, DELETE con duplicado del mismo día),
  `recurring-confirm-duplicates.test.ts` (base local); ampliados
  `projection.test.ts` y `recurring-regeneration.test.ts`. **920 pruebas en 64
  archivos.**

**F-68 · proyección global única (hecho 2026-12-30)**:
- **Un solo saldo global**, no por cuenta: `buildGlobalProjection` en
  `lib/finance/projection.ts` parte de la suma del **disponible** (cuentas y
  bolsillos no bloqueados; sin tarjetas) y devuelve un único `ProjectionResult`.
  Se eliminó `buildAccountProjection`, los bloques `apartado`/`total`/`buckets`
  de la API y `mergeProjections`. La vista ya solo consumía `startBalance` y
  `days`.
- **Regla de movimiento**:
  - Ingreso real → suma.
  - Gasto real → resta, **se pague desde la cuenta o bolsillo que sea**
    (incluidas cuentas/bolsillos marcados como “excluir de disponible”). El
    arriendo pagado desde Ualá y las cuotas de RappiCard que salen de Bold ya
    no desaparecen de la proyección.
  - Transferencia entre cuentas propias disponibles → se ignora (no cambia el
    total y no se muestra).
  - Transferencia a una cuenta/bolsillo marcado como “excluir de disponible” →
    se considera **gasto** (sale del disponible). Caso Bogotá → Ualá. La
    inversa (excluida → disponible) suma.
  - Aporte a bolsillo propio (`destinationSubAccountId`), aporte a meta
    (`savingsGoalId`) o traslado a CDT (categoría `Ahorros`/`CDT`/`Inversión` o
    descripción `Aporte meta`/`CDT`) → se ignora aunque el destino esté
    excluido.
  - Movimientos con efecto cero se excluyen de los días. `eventDelta` usa
    `event.delta`; la UI colorea por signo de `delta`.
- Las cuotas de la misma deuda y día se agrupan sin separar por
  cuenta/bolsillo (F-60 manda; la proyección es global).
- Tests: `finance-projection-buckets.test.ts` reescrito para la regla global;
  `projection-api.test.ts` añade caso con base local (transferencia a cuenta
  excluida, gasto real desde cuenta excluida, bolsillo/meta/transferencia
  interna ignorados). **929 pruebas en 64 archivos.**

**Orden restante:** extraer el pago de cuota de deuda a
`lib/finance/debt-payment.ts` (con pruebas de caracterización primero) y luego
F-26/F-27 (pareja y workspaces).

**F-69 · cuatro bugs de proyección, recurrentes y cuotas (hecho 2026-12-30)**:
- **Gasto recurrente duplicado**: la proyección deduplica ocurrencias por
  identidad del movimiento —día de negocio, tipo, monto, descripción
  normalizada, frecuencia, cuentas/bolsillo, deuda/meta/nómina—; la categoría y
  el `seriesId` **no** entran en la clave (un reintento del alta dejaba dos
  series con distinta categoría). Los `one_time` no se deduplican entre sí.
  `POST /api/recurring` devuelve la ocurrencia existente
  (`deduplicated: true`) si ya hay una pendiente recurrente idéntica y no crea
  otra serie. El caso 1.500.000 − 800.000 − 400.000 = 300.000 está probado en
  `projection-api.test.ts` y en el motor (`projection.test.ts`).
- **Formulario de recurrente sin categoría**: la categoría es opcional y el
  formulario lo dice; antes el alta sí se guardaba, pero la lista del mes en
  curso no mostraba una ocurrencia de un mes futuro y no había aviso, así que
  se reintentaba. Ahora muestra toast con la fecha programada, banner de error
  si falta un dato o falla la API (el diálogo no se cierra), y toast
  “ya estaba programado; no se duplicó” ante un reintento.
- **Compra en cuotas sin cuenta**: el detalle de deuda muestra **«Asignar
  cuenta»** en el aviso de cuotas sin origen y abre la edición de esa compra;
  el grupo “Sin cuenta” de ciclos se expande por defecto. El `PUT
  /api/installments/[id]` persiste `accountId` (probado). El alta nueva también
  guarda la cuenta (prueba F-67 + verificación UI).
- **Costo anual del pago único**: se creó `lib/finance/recurring-preview.ts`
  (`recurringPreviewCost`): `one_time` muestra “Costo de la operación” con su
  monto; `yearly` muestra “Costo anual” (sin ×12); `monthly` estima ×12.
  `finance-recurring-preview.test.ts` lo cubre.
- Archivos tocados: `lib/finance/projection.ts`,
  `lib/finance/recurring-preview.ts`, `api/finance/projection/route.ts`,
  `api/recurring/route.ts`, `components/finance/recurring-form.tsx`,
  `components/finance/debt-detail.tsx`,
  `components/finance/installment-plan.tsx`, tests y docs.
  **940 pruebas en 65 archivos.**

**F-70 · edición completa de historiales y agrupación por mes (hecho 2026-12-31)**:
- **Editar todo el historial** (petición del dueño): el botón *Editar* del
  historial de cuentas, bolsillos, cuotas, compras de tarjeta y préstamos abre
  el formulario completo. Antes la edición estaba partida entre un formulario
  inline antiguo y un modal parcial.
- **`PUT /api/transactions/[id]` reescrito**: revierte y reaplica saldos y
  presupuestos; permite cambiar cuenta/bolsillo, descripción, monto, fecha,
  categoría/subcategoría, notas y recibo; convierte **gasto ↔ transferencia ↔
  ingreso** creando o eliminando la contraparte, y permite cambiar el destino
  (cuenta y bolsillo) de una transferencia. Al editar la pata de **ingreso**
  de una transferencia se sincronizan monto, fecha y descripción base de ambas
  patas; el origen y el destino no pueden quedar en el mismo lugar.
  `GET /api/transactions` enriquece `transferToAccountId`,
  `transferToSubAccountId` y `relatedTransaction` para precargar el formulario.
- **Pagos de deuda** (`notes` con `installmentIds:` o categoría *Pago Tarjeta
  de Crédito*): bloquean en servidor y en formulario el cambio de monto o tipo
  (hay que reversar el pago desde Deudas y registrarlo de nuevo); sí permiten
  corregir cuenta, fecha, categoría, descripción y notas. El formulario lo
  explica en un aviso azul y deshabilita los controles.
- **Cuotas**: una cuota **pagada** ya se puede editar en descripción, cuenta,
  bolsillo, categoría y fecha; monto y número de cuotas siguen bloqueados si
  hay pagos registrados. El formulario deja de enviar `totalAmount` y
  `totalInstallments` en una compra con pagos.
- **Historiales agrupados por mes/año** (`lib/finance/month-groups.ts`, con
  pruebas): cuentas, bolsillos, cuotas vencidas/próximas de préstamos, cuotas
  pagadas y **Historial de Abonos** se dividen en secciones desplegables
  (`Enero 2027`, `Diciembre 2026`…). En el historial de cuentas el último mes
  arranca abierto; en próximas cuotas de préstamos solo el mes más cercano; en
  pagos confirmados recurrentes los meses arrancan cerrados (ya existía). Los
  totales/netos por mes salen de `groupTransactionsByMonth`, no de la vista.
- **Bolsillos**: “Movimientos recientes” (solo 8) se reemplazó por el
  **Historial del bolsillo** completo (hasta 200 movimientos del ciclo),
  agrupado por mes y editable con el lápiz o tocando la fila.
- Archivos tocados: `api/transactions/route.ts`,
  `api/transactions/[id]/route.ts`, `api/installments/[id]/route.ts`,
  `lib/validations.ts`, `lib/types/finance.ts`,
  `lib/finance/month-groups.ts`, `components/finance/account-detail.tsx`,
  `components/finance/transaction-form.tsx`,
  `components/finance/installment-plan.tsx`,
  `components/finance/installment-form.tsx`,
  `components/finance/debt-detail.tsx`, tests y docs.
  Tests nuevos: `finance-month-groups.test.ts` (4), `transaction-edit.test.ts`
  (7). **951 pruebas en 67 archivos.** Verificado en pantalla: convertir un
  gasto en transferencia, reasignar un gasto de bolsillo a otra cuenta y
  bolsillo, corregir un pago de deuda, editar una cuota pagada, agrupar
  tarjeta/crédito/abonos y expandir los meses de recurrentes.

**F-70b · correcciones de la 1.1.88 (hecho 2026-12-31)**:
- **Compra con pagos: monto y cuotas bloqueados de verdad.** Una compra en
  cuotas son varias filas: la pagada (1/6) y la siguiente pendiente (2/6, con
  `currentInstallment > 1`). `purchaseHasRecordedPayments()` (en
  `lib/installment-payment.ts`) considera que la compra ya tiene pagos si
  `paidAmount > 0`, `isPaid` o `currentInstallment > 1`. Lo usan el formulario
  *Editar Compra* (inputs deshabilitados + aviso) y `PUT /api/installments/[id]`
  (HTTP 400 si llega `totalAmount` o `totalInstallments`). Antes solo miraba
  `paidAmount` de esa fila: editar la cuota 2/6 (aún sin pagos propios) rompía
  monto, cuotas, saldo de la compra y presupuesto. Solo quedan editables
  descripción, cuenta, bolsillo, categoría, subcategoría y fecha de compra.
- **Total de "Cuotas Pagadas"**: el encabezado y el mes suman el **capital de
  cada cuota pagada** (`getEffectiveInstallmentCapital`, lo mismo que muestra
  cada fila) en vez de `paidAmount`. `paidAmount` puede incluir intereses,
  otros cargos o un abono aplicado a la cuota (p. ej. $200.000 pagados sobre
  una cuota de $100.000) y hacía ver el total duplicado. **Ya existía este
  desfase de datos** cuando había abono + pago sobre la misma cuota; el total
  ahora es coherente con la cuota mostrada.
- **Payload interno de pagos fuera de Notas**: `Transaction.internalMeta`
  (String? JSON, nuevo en los 3 esquemas Prisma) guarda `installmentIds` y el
  desglose de cuotas/abono. Los pagos nuevos (`pay`, `abono`) ya no escriben
  `notes`; `notes` queda para notas de la persona. `lib/finance/payment-metadata.ts`
  centraliza lectura/escritura, detecta filas viejas (payload dentro de
  `notes`), las oculta y las migra a `internalMeta` al editarlas. Se sigue
  mostrando el desglose amigable "Cuotas pagadas" en el historial (no el JSON
  crudo) y la lista de abonos. `reverse-pay` lee `internalMeta` y también
  `notes` viejas; los respaldos (`backup/import`, `backup/server-restore`)
  conservan `internalMeta`.
- **Aviso del pago de deuda**: para pagos de tarjeta (tipo transferencia, sin
  campo de categoría) el aviso ya no promete cambiar la categoría; dice
  cuenta, fecha, descripción o notas. Para préstamos/abonos (gasto, con
  categoría visible) sí incluye categoría.
- **"Paga desde" tras cambiar la cuenta del pago**: `PUT /api/transactions/[id]`
  actualiza `accountId`/`subAccountId` de la cuota pagada, de las siguientes
  de la misma compra (misma descripción, total de cuotas y fecha de compra) y,
  en abonos, del registro `Abono` y las cuotas abonadas.
- **Botón "Confirmar Pago" del diálogo Tasa de Interés**: el pie del diálogo
  queda pegado abajo (`sticky bottom-0`) con fondo, y el botón permite varias
  líneas (`whitespace-normal h-auto`) para que no se salga del cuadro en
  pantallas angostas.
- **"Ver de dónde sale este número"**: el `comprometido` de safe-to-spend solo
  suma pagos pendientes con fecha **de hoy en adelante** dentro del período
  (`isCommittedPayment(payment, periodEnd, from)`). Los vencidos siguen en
  Recurrentes pero no descuentan dos veces el período vigente.
- **Mismo período y mismo criterio en Inicio, Presupuestos y proyección de
  presupuesto**: al cambiar el período presupuestal, `GET /api/budgets`
  recalcula `spent` automáticamente desde los movimientos reales
  (`syncBudgetsForCurrentPeriod` / `recalculateBudgetsForUser` en
  `lib/finance/budget-recalculate.ts`) y marca `lastResetDate`; antes el botón
  "Recalcular" era manual y `spent` arrastraba el período anterior. Además,
  `applyBudgetDelta` ignora movimientos con fecha fuera del período vigente, y
  `/api/budgets/spending-income` cuenta las cuotas de tarjeta por
  `nextPaymentDate` en el período (igual que Presupuestos), no por
  `purchaseDate` (que además podía sumar dos filas de la misma compra).
- Tests nuevos: `debt-payment-metadata.test.ts` (6),
  `budget-period-sync.test.ts` (1); ampliados `safe-to-spend.test.ts` y
  `transaction-edit.test.ts`. **959 pruebas en 69 archivos.** Verificado en
  pantalla: notas ya no muestran payload; paga desde cambia de cuenta;
  "Cuotas Pagadas" de una cuota de $100.000 muestra $100.000; "Editar Compra"
  bloquea monto/cuotas en la cuota pagada y en la siguiente; botón de
  Confirmar Pago dentro del cuadro; anatomy sin pagos vencidos; Inicio y
  Presupuestos coinciden en el gasto del período.
