# Analítica

Sección `/analytics` (menú «Analítica»). Lee los registros ya guardados del espacio de trabajo; no usa IA ni modifica nada.

## Módulos

| Pieza | Qué hace |
|---|---|
| `lib/analytics/data.ts` | Carga (solo lectura) facturas, líneas, empresas, suministros, consumos y líneas de teléfono (máx. 5000 por tabla, avisa si hay más) y las relaciones que las unen. |
| `lib/analytics/compute.ts` | Cálculo puro y testeable: panel (`computeDashboard`) y tablas útiles (`buildTable`). |
| `components/analytics/*` | Gráfico de barras agrupadas (SVG, leyenda, tooltip, vista tabla), rankings, tabla, navegación. |
| `lib/analytics/table-view.ts` · `table-view.service.ts` | Vista de cada tabla por persona (columnas ocultas, agrupar por, orden, filas por página): validación y agrupado puros; guardado en `user_table_views`. |
| `lib/analytics/tables-overview.ts` | Vista general de Tablas: qué necesita revisión y las tarjetas de tablas (puro). |
| `app/(app)/analytics/page.tsx` | Página: `?view=panel` (por defecto), `?view=tablas` (vista general), `?view=tablas&table=…` o `?view=tablas&sintabla=…`. |

## Panel

- **Gasto por mes y categoría**: barras agrupadas, una por categoría de gasto (`expense_category` de la factura: suministros, compras, servicios, alquiler, rectificativas, otros). Importe = `total_amount` o, si falta, `net_amount`. Mes = `issue_date`. Últimos 12 meses con datos, sin saltarse meses vacíos. Las facturas emitidas (`direction` = emitida/venta) no son gasto.
- **KPIs**: gasto del periodo, media mensual, último mes frente al anterior, nº de facturas y de proveedores.
- **Proveedores con más gasto** (relación `invoice_issuer`).
- **Productos con más gasto**: líneas de factura que no son de suministros, agrupadas por descripción; fecha = `source_ticket_date` o la de la factura; importe con impuestos si existe.
- **Consumo eléctrico**: kWh por mes de fin de periodo; si la factura imprime un total se usa ese, si no la suma de periodos. El enlace lleva a Suministros (kWh de cada recibo).

Las facturas sin fecha o importe no se inventan: se cuentan y se avisa debajo del gráfico.

## Tablas

Es el único sitio de tablas de la app (el antiguo apartado «Tablas» del motor, `/engine/tables`, se quitó del menú y
redirige aquí). Solo tablas de utilidad, con nombres legibles y los nombres de las relaciones ya resueltos: Facturas,
Productos comprados, Empresas, Suministros, Ventas, más las creadas desde tus documentos (plantillas). No se muestran tablas de
relaciones ni de impuestos.

**Reglas de toda tabla** (el objetivo es poder analizar el negocio en el tiempo):
1. La **primera columna es el identificador** del registro (nº de factura, producto, empresa, trabajador…).
2. **Un registro por documento o cobro, nunca totales.** Los totales salen de agrupar o del Panel; una tabla de
   sumas por mes no es una tabla (por eso ya no existe la tabla «Consumo eléctrico»: los kWh van en cada recibo de Suministros).
3. **Fechas del registro**: emisión y cobro/pago cuando existan.
4. **Enlace al documento original** de cada registro.

**Ventas**: las facturas que emite el negocio (las de «Facturas» con Tipo «Ingreso»), con Cliente, Base imponible,
IVA (€), Total y documento. Va en su propio grupo del menú; una fila añadida aquí nace como factura emitida.

**Descargar Excel** (todas las tablas, `components/analytics/export-excel.ts`): baja las filas tal como se ven (búsqueda,
filtros y orden, todas las páginas) con las columnas visibles y sus títulos; números y fechas como tales, autofiltro en
la cabecera y «Ver» enlazado a cada documento. Sustituye a copiar y pegar (la cabecera y la primera columna fija no se copian).

**Productos comprados** en pantalla muestra solo las columnas que pidió el negocio (`buildTable(..., { screen: true })`);
el asistente sigue leyendo todas. «Envases» se puede corregir: se guarda como la cantidad de la factura (en envases) y
la línea vuelve a cuadrar como envases × contenido × precio. Un regalo leído en kilos o litros («1,25» de un cubo de
1,25 kg) cuenta como envases enteros. Cifras: 2 decimales; solo por debajo de 0,10 se ven hasta 5 (servilletas).

**Suministros** (`lib/analytics/supplies.ts`): un recibo por fila de luz, gas, agua y teléfono e internet. Sale de las
facturas de categoría «suministros» (o enlazadas a un punto de suministro) y, si el negocio no las sube, de los cargos de
su tabla de movimientos bancarios cuyo concepto nombra una compañía de suministros (origen «Banco»). Un cargo que paga
una factura ya listada (mismo tipo, importe ±1 %, de 10 días antes a 75 después de la emisión) no es otro recibo: da la
«Fecha cobro» de esa factura. Columnas: Nº factura / concepto, Empresa, Tipo, Fecha emisión, Fecha cobro, importes,
Periodo de consumo (días de consumo que cobra el recibo, distinto de emisión y cobro), Días, kWh, Coste por día,
Contrato, Origen y enlace a la factura.

- **Vista general** (`?view=tablas`): cifras (tablas, filas, avisos), «Necesita revisión» (tipos sin tabla, documentos
  de plantilla con error o nuevos, facturas sin emisor/receptor, sin total o con líneas repetidas; cada uno enlaza donde
  se resuelve) y todas las tablas como tarjetas.
- **Una tabla**: migas «Analítica › Tablas» y la tabla como título. Botón **Ajustes** en la cabecera: columnas visibles
  y «Agrupar por» (p. ej. facturas por receptor: cada grupo con su número de filas y la suma de los importes,
  desplegable). Orden y filas por página también se recuerdan. Se guarda por persona, espacio y tabla en
  `user_table_views` (Neon: `scripts/neon/20261028_user_table_views.sql` + `npx prisma generate`; sin la tabla, la
  vista funciona pero no se recuerda).

## Colores

Paleta categórica fija (el color sigue a la categoría, nunca a su posición): suministros #0A58FF (azul corporativo), compras #eb6834, servicios #1baf7a, alquiler #eda100, rectificativas #e87ba4, otros #008300.

## Tests

`npm run test:analytics` (datos sintéticos).

## Ingresos y «Mi empresa» (2026-10-27)

Una factura es **ingreso** si está marcada «emitida», **gasto** si está marcada «recibida» y, si no está marcada, ingreso
cuando su emisor es una empresa con «Mi empresa» (`company.is_own_company`). Se corrige desde Tablas:

- **Empresas**: corregir el nombre (`legal_name`) y marcar «Mi empresa».
- **Facturas**: «Tipo» (Gasto/Ingreso → `invoice.direction`) y «Categoría» (`expense_category`).

Solo esos campos (`lib/analytics/edit.ts`); cada cambio es una revisión nueva del registro (`updateEngineRecord`).
Las tablas de facturas y compras enlazan al **documento original** (`GET /api/knowledge/intake/files/<id>`, a partir de
la evidencia `intake:<lote>/<archivo>/…` de la factura).

## Pestañas del panel

`?tab=general|costes|ingresos|productos` y `?periodo=<año>|12m`.
- **Visión general**: ingresos, gastos, resultado y margen; ingresos y gastos por mes; gasto por categoría; proveedores; últimas facturas.
- **Costes**: gasto por mes y categoría, reparto, detalle por tipo (subcategoría), proveedores, consumo eléctrico, últimos gastos.
- **Ingresos**: por mes, clientes, ingresos frente a gastos, últimas facturas emitidas.
- **Productos**: más gasto, más unidades, cambios de precio unitario (primera y última compra), a quién se compra.

## Unir empresas duplicadas

Tablas → Empresas → «Unir con…» en la duplicada (`lib/analytics/merge.ts`, una transacción con el mismo bloqueo que el
guardado de importaciones): sus relaciones (facturas como emisor o cliente, suministros…) pasan a la que se queda; las
repetidas o entre ambas se descartan; la que se queda conserva sus valores y recibe solo los que le faltan; la duplicada
se **archiva** (no se borra: conserva historial y evidencias). Si el resultado daría dos dueños a algo que admite uno, no se hace nada.

## Corregir emisor y receptor, y líneas leídas dos veces

- Tablas → Facturas: «Emisor» y «Receptor» son desplegables con las empresas guardadas, «— Ninguna» y «+ Nueva
  empresa…» (nombre y NIF/CIF opcional; si el NIF ya existe se reutiliza esa empresa). Cambia la relación
  `invoice_issuer`/`invoice_customer` (`lib/analytics/parties.ts`).
- Facturas cuyas líneas suman exactamente el doble de la base, todas por parejas (original y copia en el mismo PDF):
  aviso arriba de Facturas y Productos comprados, y «Quitar las copias» archiva la segunda de cada pareja (se recalcula
  en el servidor). Al importar, `writer/duplicates.ts` ya no guarda la mitad repetida (con subtotal: si suman el doble;
  sin subtotal: solo con 4 líneas o más).

## Tablas: buscar, filtrar, ordenar y páginas

`components/analytics/data-table.tsx` + `lib/analytics/table-query.ts` (puro, con tests), en el navegador:
- **Buscador**: busca en todo lo visible, sin tildes, todas las palabras («telefonica 01/2026», «1.234,50»).
- **Filtros** en las columnas marcadas `filter: true` (Facturas: emisor, receptor, tipo, categoría; Productos:
  proveedor; Empresas: mi empresa; Suministros: tipo), con buscador si hay más de 8 valores.
- **Ordenar** pulsando la cabecera (asc → desc → sin orden; los vacíos siempre al final).
- **Páginas** de 25, 50 o 100 filas.
- Todos los desplegables usan `components/ui/combobox.tsx` (Popover de Radix, mismo estilo que los menús), con
  buscador opcional y lista corta («escribe para afinar»). Emisor/receptor y «Es la misma que…» lo usan con buscador.
