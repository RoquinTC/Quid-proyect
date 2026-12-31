# Reglas del dinero en Quid

Una sola verdad para que dos pantallas no digan cosas distintas.
Si algo de Quid suma o resta plata, **tiene que seguir este documento**.

> Nació de un bug real: `Account.excludeFromAvailable` existía y **nadie lo
> usaba**, así que el tablero decía “tienes 4 millones” cuando 3 estaban
> apartados.

---

## 1. Los tres números de una cuenta

| Concepto | Qué es | Dónde se muestra |
|---|---|---|
| **total** | Todo el dinero: cuentas + subcuentas, con lo apartado incluido | Patrimonio neto, pantalla Cuentas |
| **disponible** | Solo lo que no está marcado `excludeFromAvailable` | “Dinero disponible” del tablero, Balance de Finanzas, Aura, límite de abonos |
| **apartado** | `total − disponible`: plata tuya que decidiste no contar | Debajo del disponible, como aclaración; colchón de emergencia |

**Fuente única:** `src/lib/finance/available.ts` → `balanceBreakdown(accounts)`.
Ninguna vista debe sumar `account.balance` por su cuenta.

Reglas del cálculo:

- Una cuenta con `excludeFromAvailable = true` **no suma** a disponible, pero
  **sí** a total.
- Cada subcuenta tiene su propia marca: una cuenta marcada puede tener
  subcuentas disponibles.
- Saldos inválidos o texto no numérico cuentan como 0 (nunca `NaN`).

---

## 2. Patrimonio neto

`total de todas las cuentas + ahorros + CDT (capital + interés) − deudas −
"debo" a personas + "me deben" a personas`.

Aquí **sí** entra lo apartado: patrimonio es cuánto tienes, no cuánto puedes
gastar hoy. Fuente: `src/lib/finance/net-worth.ts`.

---

## 3. Cuándo algo es gasto, cuándo es pago y cuándo es movimiento interno

| Situación | Tipo | ¿Afecta presupuesto? |
|---|---|---|
| Comprar comida | `expense` | Sí |
| Pagar la cuota de un crédito | `expense` (pago de deuda) | Sí, como cuota de deuda |
| Pagar la tarjeta de crédito | `transfer` | No |
| Mover plata entre tus cuentas | `transfer` | No |
| Prestar plata a alguien | `expense` marcado `sourceModule: "person_loan"` + `excludeFromBudget` | No |
| Cobrar un préstamo que hiciste | `income` marcado igual | No |
| Aportar a una meta de ahorro | No genera movimiento (solo avance de la meta) | No |
| Comprar un CDT | No genera gasto: es una inversión | No |

Regla general: **mover plata propia no es gasto**. Un gasto reduce tu
patrimonio; una transferencia solo lo cambia de bolsillo.

---

## 4. Cuotas de deuda

- `installmentAmount` = capital, `interestAmount` = interés,
  `otherChargesAmount` = seguros y otros cargos.
- `cuota = capital + interés + otros`, exacto.
- `paidAmount` de la cuota = total pagado de esa cuota.
- Al pagar: baja el capital pendiente, se marca la cuota y se registra el
  movimiento cuando corresponde.
- **Abono mayor que la cuota**: el excedente baja a las cuotas siguientes, en
  orden. Una cuota a medias queda con saldo pendiente visible (“parcial”).
- **Reversar** libera todas las cuotas que cubrió ese pago y restaura el saldo.

---

## 5. Dinero apartado y decisiones automáticas

- El **colchón de emergencia** son 3 meses de gastos (`gastos × 3`).
- Se calcula como `max(metas de ahorro + CDT, cuentas apartadas)` para no
  contar dos veces la misma plata.
- El **consejero del plan** (`lib/finance/plan-advisor.ts`) nunca propone
  aportar más que el excedente del mes (`ingresos − gastos − cuotas`).
- Un **abono extra** en el simulador no puede superar el dinero disponible.

---

## 6. Deudas entre personas

- "Me deben" suma como **activo**; "debo" suma como **pasivo**.
- Pagar la cuota genera movimiento real (ingreso si te deben, gasto si debes)
  y mueve el saldo de la cuenta elegida.
- Nunca toca presupuestos.

---

## 7. Planes de proyecto

- Las proyecciones usan **supuestos visibles y editables** (tasa, volatilidad).
- Con volatilidad se muestra un **rango**, nunca una cifra única.
- Cada escenario lleva su **fuente**; las que propone Aura son sugerencias
  **sin verificar**.
- Regla firme: **no se promete rendimiento**.

---

## 8. Ciclos y fechas

- Las fechas de negocio se manejan como `YYYY-MM-DD` y se construyen con
  `new Date(y, m-1, d)`: `new Date("2026-11-17")` se interpreta UTC y en
  Bogotá cae el 16.
- El corte de tarjeta y el ciclo de presupuesto usan el día del mes
  configurado, no el mes calendario.

---

## 8b. La proyección del saldo (F-41, F-67, F-68, F-69)

- **Vista (F-67)**: un solo número —**Disponible hoy**— y una línea de tiempo
  con un renglón por día con movimiento. Cada renglón agrupa los eventos de ese
  día, muestra el **neto** (`+ entra` / `− sale`) y el acumulado
  **“Quedas en $X”**. El titular es “No queda en negativo en los próximos N
  días” o, si hay déficit, la fecha del **primer día en negativo**. Se
  acabaron los KPIs repetidos, el desglose por cuenta, los mínimos por
  cuenta y los bloques “apartado/total”.
- **Un solo saldo global (F-68)**: la proyección parte de la suma de todo el
  **dinero disponible** en todas las cuentas y bolsillos no bloqueados (mismo
  criterio que `balanceBreakdown`; las tarjetas de crédito nunca son dinero).
  No se proyecta cuenta por cuenta. La API devuelve un único
  `startBalance`/`endBalance`/`days`; ya no expone `apartado`, `total` ni
  `buckets`.
- **Qué mueve el saldo global**:
  - **Ingreso real** (entra plata de afuera): suma.
  - **Gasto real** (sale plata hacia afuera): resta, se pague desde la cuenta o
    bolsillo que sea —incluida una cuenta marcada como excluida del disponible.
    Por eso el arriendo pagado desde una cuenta excluida y las cuotas que salen
    de bolsillos excluidos **sí aparecen** en la línea de tiempo.
  - **Transferencia entre cuentas propias disponibles**: no cambia el total y
    no se muestra.
  - **Excepción**: una transferencia que termina en una cuenta o bolsillo
    marcado como **“excluir de disponible”** saca esa plata del disponible y se
    considera **gasto** (caso Banco de Bogotá → Ualá). En sentido contrario,
    una transferencia desde una cuenta excluida hacia una disponible entra al
    disponible y **suma**.
  - **Aporte a un bolsillo propio, aporte a una meta de ahorro o traslado a un
    CDT propio**: se ignora en el total aunque el destino esté marcado como
    excluido. Se reconocen por `destinationSubAccountId`, `savingsGoalId`,
    categoría (`Ahorros`, `CDT`, `Inversión`) y descripción (`Aporte meta`,
    `CDT`).
- Los movimientos con efecto cero (transferencias internas) se excluyen de los
  días de la proyección. Un pago **sin cuenta asignada** se descuenta del
  disponible (conservador); una transferencia con destino desconocido se trata
  como salida del disponible.
- **Horizonte**: 30, 60 o 90 días. La API filtra por **día de negocio** dentro
  de `[hoy, hoy + days − 1]` y devuelve `horizonDays`; la vista ignora
  respuestas viejas (`requestIdRef`) y pide `cache: "no-store"` para que un
  cambio rápido 30 → 60 no deje la data anterior.
- **Fechas (F-67)**: una fecha de pago es un **día**, no un instante.
  `toBusinessDateKey()` trata `00:00Z` (medianoche UTC, filas viejas) y
  `05:00Z` (medianoche de Colombia) como el mismo día; una fecha con hora real
  se lee en hora de Bogotá. La ventana de consulta usa ±1 día de margen y el
  filtro real se hace por clave de día; las cuotas normalizan su
  `nextPaymentDate` con el mismo criterio.
- El motor es `lib/finance/projection.ts` (`buildProjectionBuckets` +
  `buildGlobalProjection`); la línea de tiempo se arma con funciones puras en
  `lib/finance/projection-timeline.ts` (`buildProjectionTimeline`,
  `firstNegativeDay`, `eventDelta`) y está probada. Cada evento guarda su
  `delta` real; la UI colorea según el signo de `delta`, no según el `type`.
- Las cuotas de una misma deuda y día se agrupan en una sola línea **aunque se
  paguen desde cuentas o bolsillos distintos**: la proyección es global.
- No se inventan ingresos futuros: solo entran los pagos programados que ya
  existen.
- Si una cuota vieja quedó guardada con `installmentAmount = 0` (por ejemplo,
  después de reversar un pago), se usa el capital programado de la compra
  (`totalAmount / totalInstallments`, vía `getScheduledCapital`) para que la
  proyección no la ignore.
- **Cuenta de pago de una compra en cuotas**: la API
  `/api/debts/[id]/installments` sí guarda `accountId`/`subAccountId`; el
  formulario se reforzó para leer el valor visible del `<select>` (ref + DOM)
  al enviar, además del estado de React. Una compra ya creada con
  `accountId = null` no se corrige sola: el detalle de la deuda muestra una
  acción **«Asignar cuenta»** en el aviso de cuotas sin origen y abre la
  edición de esa compra; al guardar, la proyección usa la cuenta elegida. La
  compra nueva sí nace con la cuenta visible del formulario.
- **Duplicados de pendientes (F-67)**: al confirmar una ocurrencia, la
  siguiente solo se crea si no hay ya una pendiente en el **mismo día de
  negocio** dentro de la misma serie o grupo de nómina
  (`hasPendingOccurrenceOnDate`). La nómina y los recurrentes deduplican por
  día al generar; al eliminar una serie (“esta y las futuras”) solo se
  cancelan fechas **posteriores** por clave de día, así que un duplicado real
  del mismo día no se borra junto con la elegida. El formulario impide dos
  quincenas en el mismo día.
- **Una ocurrencia por gasto recurrente y fecha (F-69)**:
  - En la proyección, las ocurrencias se deduplican por **identidad del
    movimiento**: día de negocio, tipo, monto, descripción normalizada,
    frecuencia, cuentas/bolsillo y deuda/meta/nómina. La **categoría y el
    `seriesId` no** forman parte de la clave, porque un reintento del alta pudo
    dejar dos series idénticas con distinta categoría. Las dos series suman una
    sola vez en el saldo global.
  - Los pagos **únicos** (`one_time`) no se deduplican entre sí: dos compras
    idénticas el mismo día pueden ser reales.
  - `POST /api/recurring` rechaza/retorna la ocurrencia existente
    (`deduplicated: true`, HTTP 200) si ya hay una pendiente recurrente con la
    misma identidad; no crea una segunda serie. El formulario avisa con un
    toast que el pago ya estaba programado.
  - El formulario de recurrente **permite guardar sin categoría** y lo indica
    (“Categoría (opcional)”). Los campos obligatorios y los errores de la API
    se muestran en un aviso dentro del diálogo; ante un error el diálogo no se
    cierra. Al guardar muestra un toast con la fecha programada, aunque la
    ocurrencia caiga en un mes futuro que la lista del mes en curso no pinta.
  - El resumen de costo del formulario usa
    `lib/finance/recurring-preview.ts`: un pago **único** muestra “Costo de la
    operación” (su monto, no ×12); un **anual** muestra su monto anual; un
    mensual estima ×12.

## 8c. Ingresos y gastos del período (F-66)

- Inicio, Cuentas, Planear (gráfico y balance) y el resultado de la cascada de
  Análisis leen **los mismos flujos reales del período**:
  `/api/budgets/spending-income?periodOffset=0`.
- Ingresos = transacciones de ingreso reales (sin transferencias entre cuentas
  propias). Gastos = transacciones de gasto + compras de tarjeta del período +
  aportes a metas sin cuenta de origen.
- El presupuesto de **Ahorros** muestra el **aporte del período**, no el saldo
  acumulado de la meta. Las fotos por vincular cuentas, desvinculaciones y
  traslados de CDT no cuentan como gasto mensual.
- El "Resultado del mes" de la cascada es ingreso − gasto del período; el saldo
  final de la cascada parte del saldo real de las cuentas.
- Un préstamo guarda su tasa como **NMV anual**; tarjetas y saldos abiertos la
  guardan como **mensual**. La unidad se muestra con `formatDebtRate` /
  `describeDebtRate` de `lib/debts/debt-types.ts`.

## 8d. Editar un movimiento del historial (F-70)

- **Una sola regla**: editar un movimiento es **revertir el efecto anterior y
  aplicar el nuevo**, dentro de una transacción de base de datos. Nunca se
  ajusta el saldo por la diferencia a mano. El `PUT /api/transactions/[id]`
  revierte saldo (cuenta o bolsillo) y presupuesto de la fila original y de su
  contraparte si es transferencia, y luego aplica los valores nuevos.
- **Cambiar cuenta o bolsillo**: el saldo se devuelve al lugar anterior y se
  carga al nuevo. Un bolsillo debe pertenecer a la cuenta elegida (se valida
  en servidor). Al cambiar de cuenta en el formulario, el bolsillo se limpia
  porque el anterior ya no aplica.
- **Transferencias**: gasto/ingreso ↔ transferencia crea o elimina la
  contraparte (`relatedTransactionId` + ingreso espejo con categoría `Otros` y
  `excludeFromBudget`). Cambiar el destino (cuenta o bolsillo) mueve ambas
  patas: se revierte el abono en el destino anterior y se abona en el nuevo.
  Origen y destino no pueden ser el mismo lugar.
- **Editar la pata de ingreso** de una transferencia conserva el par: monto,
  fecha y descripción base se sincronizan en ambas filas, y la cuenta elegida
  pasa a ser el destino. Si esa cuenta coincide con el origen (misma cuenta y
  mismo bolsillo), se rechaza.
- **Pagos de deuda** (`notes` contiene `installmentIds:` o la categoría es
  `Pago Tarjeta de Crédito`): monto y tipo están bloqueados porque la deuda ya
  se movió con ese pago. Para cambiarlos hay que reversar el pago en Deudas y
  registrarlo de nuevo. Se permite corregir cuenta/bolsillo, fecha,
  descripción, categoría/subcategoría y notas; el `excludeFromBudget` del pago
  se conserva.
- **Cuotas y compras en tarjeta**: una cuota pagada permite corregir
  descripción, cuenta, bolsillo, categoría, subcategoría y fecha de compra;
  monto y número de cuotas siguen bloqueados si `paidAmount > 0` o `isPaid`.
  El formulario no envía esos dos campos cuando la compra ya tiene pagos.
- **Agrupación por mes/año**: `lib/finance/month-groups.ts` (`monthKeyForDate`,
  `groupByMonth`, `groupTransactionsByMonth`) usa el mismo día de negocio
  (`toBusinessDateKey`) que la proyección, ordena los meses del más reciente al
  más viejo y deja los elementos sin fecha al final. Los totales/netos por mes
  (ingresos − egresos, con transferencias contadas como salida de la cuenta)
  salen de esa función, no de la vista.

### F-70b · reglas corregidas

- **Compra con pagos**: una compra en cuotas son varias filas (1/6 pagada, 2/6
  pendiente…). Se considera que **ya tiene pagos** si la fila tiene
  `paidAmount > 0`, `isPaid` o `currentInstallment > 1`
  (`purchaseHasRecordedPayments`). En ese caso `totalAmount` y
  `totalInstallments` no se pueden cambiar ni por UI ni por API; solo datos
  descriptivos y la cuenta/bolsillo. Cambiarlos descuadraría cuotas, saldo de
  la compra, deuda y presupuesto.
- **Total de "Cuotas Pagadas"**: se suma el capital de cada cuota pagada
  (`getEffectiveInstallmentCapital`), lo mismo que muestra la fila; no
  `paidAmount` (que puede incluir interés, otros cargos o un abono aplicado a
  la cuota).
- **Metadatos internos de pagos**: los `installmentIds` y el desglose de
  cuotas/abono se guardan en `Transaction.internalMeta` (JSON), nunca en
  `notes`. `notes` es solo para notas de la persona. Las filas viejas con el
  payload dentro de `notes` se leen con `lib/finance/payment-metadata.ts`, se
  ocultan y se migran a `internalMeta` al editarlas.
- **Cuenta de un pago**: cambiar la cuenta/bolsillo de un pago de deuda
  actualiza también la cuota pagada y las siguientes de la misma compra (para
  que "Paga desde" no muestre la cuenta vieja); en un abono actualiza el
  registro del abono y las cuotas abonadas.
- **Comprometido (safe-to-spend)**: solo cuentan los pagos pendientes con fecha
  de hoy en adelante hasta el fin del período. Los vencidos siguen visibles en
  Recurrentes, pero no se restan otra vez del período vigente.
- **Un solo período para Inicio, Presupuestos y análisis**: todos usan
  `getBudgetPeriod` (día de corte, modo quincenal, festivos). Al cambiar de
  período, `GET /api/budgets` recalcula `spent` desde los movimientos reales y
  actualiza `lastResetDate`; un movimiento con fecha de otro período no toca
  el `spent` vigente (`applyBudgetDelta` verifica la fecha). Las cuotas de
  tarjeta cuentan en el período en que **vencen** (`nextPaymentDate`), igual
  en `spending-income`, recálculo y `unbudgeted`.

---

## 9. Si vas a tocar cálculos de dinero

1. Busca si ya existe una función en `src/lib/finance/`. Si existe, úsala.
2. Si no existe, **créala ahí** con pruebas antes de usarla en una vista.
3. Nunca sumes saldos dentro de un componente de React.
4. Corre `npx tsc --noEmit` y `npx vitest run`.
