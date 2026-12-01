# Asistente: consultar y cruzar datos

El asistente (chat flotante y `/assistant`) puede leer las tablas del espacio de trabajo — las mismas de Analítica:
Facturas, Productos comprados, Empresas, Suministros y las creadas desde tus documentos — además del conocimiento
documental de siempre.

**Qué puede hacer cada uno** (desde 01/12/2026):
- **Todos**: consultar y cruzar datos (cuánto he gastado en leche, por mes, por proveedor…). Si piden una tabla o un
  Excel, el resultado se muestra bajo la respuesta con «Descargar Excel» (todas las filas, hasta 2.000).
- **Solo el propietario del espacio** (`workspace_members.role = owner`): proponer cambios en los datos —corregir filas
  (en las tablas base y de documentos, solo las columnas que se corrigen a mano en Analítica, escritas en su propio
  campo y marcadas como corrección manual), añadir filas a las tablas creadas con el asistente y enlazar filas— y
  aplicarlos.
- **Nadie** crea tablas ni columnas desde el chat: `proponer_cambios` solo admite `actualizar_filas`, `crear_filas` y
  `enlazar` (`ALLOWED_OPS` en `lib/assistant/changes/service.ts`).

## Cómo funciona

1. `/api/assistant` carga las tablas del espacio activo (`lib/assistant/data/tools.ts → loadWorkspaceTables`, solo
   lectura) y añade al prompt un **catálogo**: cada tabla con sus columnas, tipos y algunos valores reales.
2. El modelo dispone de una herramienta, `consultar_datos`, con una consulta estructurada (no SQL):
   `tabla`, `cruzar` (otra tabla y las columnas que deben coincidir, sin distinguir mayúsculas ni tildes),
   `filtros` (`=`, `contiene`, `>`, `entre`, `en`, `vacio`…), `agrupar_por` (también `fecha:mes`, `:trimestre`,
   `:año`), `calcular` (suma, media, cuenta, distintos, mín., máx.), `ordenar`, `limite` (máx. 500).
3. La consulta se ejecuta en memoria (`lib/assistant/data/query.ts`, puro y testeado). Los errores vuelven al modelo
   como texto para que corrija la consulta. Hasta 6 rondas de consultas por mensaje.
4. Si el modelo pide `mostrar`, el resultado se guarda con el mensaje (`chat_messages.sources_json.dataBlocks`, hasta
   2.000 filas) y el chat lo pinta como tabla bajo la respuesta (`components/chat/data-block.tsx`, las 200 primeras):
   importes y fechas en formato español, descarga en Excel (todas) y enlace a la tabla en Analítica. El historial menciona los datos mostrados para
   que las preguntas de seguimiento tengan contexto.

Las respuestas basadas en datos no llevan citas `[F…]`; por eso no pasan por la «reparación de citas» del
conocimiento documental.

## Proponer cambios (crear tablas, columnas, filas y enlaces)

Segunda herramienta, `proponer_cambios`. El asistente **propone** y la persona **aplica** con un botón; nada se escribe
sin esa confirmación.

- Operaciones (`lib/assistant/changes/plan.ts`): `crear_tabla`, `añadir_columnas` (también de tipo `enlace`, que apunta
  a filas de otra tabla), `crear_filas` y `volcar_consulta` (con `clave`: si la fila ya existe se actualiza; así se
  refresca un catálogo sin duplicar), `actualizar_filas`, `enlazar` (por pares de nombres o por coincidencia de
  columnas, sin distinguir mayúsculas ni tildes) y `borrar_filas`.
- Solo las tablas creadas con el asistente admiten filas y columnas normales; a las de documentos y a las base solo se
  les pueden añadir columnas de enlace.
- El plan es una simulación pura contra las tablas actuales: errores (que el modelo corrige), avisos (filas sin
  pareja…), cifras y un ejemplo por paso. Se guarda con el mensaje (`sources_json.proposals`) y el chat lo muestra
  como tarjeta (`components/chat/proposal-card.tsx`) con «Aplicar» / «Descartar».
- Aplicar (`POST /api/assistant/proposals`, solo propietario o administrador) vuelve a calcular el plan con datos
  frescos y lo ejecuta en una transacción (`apply.ts`): tipos de objeto con `settings.origen = "asistente"`, columnas,
  relaciones `enlace:<tipo>:<columna>` (de la fila enlazada a las que apuntan, `one_to_many`), filas y enlaces. Cada
  cambio de fila es una revisión nueva.
- «Deshacer» usa el registro guardado al aplicar: filas como estaban (nueva revisión), enlaces restaurados, filas
  nuevas archivadas, tablas/columnas/relaciones retiradas (su clave se renombra para poder volver a crearlas).
- Analítica muestra estas tablas en Tablas («Creada con el asistente») y las columnas de enlace en cualquier tabla.

Ejemplo: «crea un catálogo con el último precio de cada producto por proveedor y enlaza los ingredientes de las
recetas con él» → `crear_tabla` + `volcar_consulta` (agrupar por producto y proveedor, `ultimo` precio según fecha)
+ `añadir_columnas` (enlace en Recetas) + `enlazar` por nombre. Después, el coste de una receta es una consulta con
`formulas` (cantidad × precio) cruzando con el catálogo.

## Construcción por pasos

- El asistente sigue un método general (no recetas por caso): objetivo → qué hace falta → tablas puente (resumen o
  catálogo, equivalencias, maestro) → calidad de datos (duplicados: el más reciente; ofertas: `precio_pagado` =
  importe ÷ cantidad; formatos y unidades; datos que faltan) → construcción por pasos.
- Para objetivos grandes explica el camino y propone solo el paso actual (`pasos_del_objetivo`, `paso_actual`); la
  tarjeta muestra «Paso N de M».
- Al aplicar (o deshacer), la app publica en la conversación un mensaje de seguimiento (`followUpText`): qué se hizo,
  enlaces a las tablas, filas por completar y el siguiente paso («Dime "adelante"»). El chat lo recibe con el evento
  `crs:assistant-message`.
- `calcular` admite `del_minimo` / `del_maximo` (p. ej. el proveedor más barato) además de `ultimo` / `primero`.

## El asistente como constructor

La app se construye a través del asistente, siempre de forma coherente y guiando a la persona:

- Antes de la tarjeta explica el diseño en palabras sencillas: qué tabla crea o toca y para qué, qué se rellena solo
  y qué tendrá que completar la persona (cuántas filas y dónde).
- Cuando dos listas nombran lo mismo de forma distinta (ingredientes frente a productos de factura…) crea una **tabla
  de equivalencias**: una fila por nombre distinto y una columna de enlace con `completar: true`. Enlaza sola las
  parejas seguras (`enlazar` por, modo `contiene`; también `parecido`) y deja el resto pendiente.
- Columnas `completar`: la tarjeta muestra «Tendrás que completar» (y, ya aplicada, «Completar ahora →»); la vista
  general de Tablas lo lista en «Necesita revisión»; la tabla se abre filtrada (`&pendiente=<columna>`) y las celdas
  vacías se marcan «Por completar».
- En Analítica se editan todas las columnas de las tablas creadas con el asistente (texto, número, fecha, sí/no) y
  las columnas de enlace de cualquier tabla (desplegable con buscador; `setTableLinkAction`, `lib/analytics/links.ts`).
- Consultas en cadena: `cruzar` admite una lista; una columna de enlace se cruza por el propio enlace (id), así
  receta → equivalencia → producto → precio no mezcla productos con el mismo nombre de otro proveedor.

## Seguridad

- Consultas de solo lectura. Los cambios solo se escriben al pulsar «Aplicar» (propietario o administrador) y se pueden deshacer.
- Solo el espacio de trabajo activo del usuario (mismo alcance que Analítica).
- No se exponen identificadores internos ni enlaces a ficheros al modelo.

## Tests

`npm run test:assistant`
