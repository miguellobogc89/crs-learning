import type { CellValue, Table } from "@/lib/analytics/compute";
import { catalog, QueryError, runQuery, type Query, type ResultColumn } from "./query";

/**
 * The assistant's access to the workspace's data: the tables of Analítica (base ones and those made from the
 * person's documents), described in the prompt, and one read-only tool to query them. What the model asks to show
 * comes back to the chat as a data block (a table under the answer).
 */
export type DataBlock = {
  id: string;
  titulo: string;
  columnas: ResultColumn[];
  filas: Record<string, CellValue>[];
  total: number;
  truncado: boolean;
  tablas: string[];
};

/** Rows of a result the model reads (enough to reason); a shown result keeps up to DISPLAY_ROWS (all of them go to
 * its Excel download; the chat lists the first ones). */
const MODEL_ROWS = 100;
const DISPLAY_ROWS = 2000;
export const DATA_TOOL_NAME = "consultar_datos";

export const CHANGES_TOOL_NAME = "proponer_cambios";

export const dataTool = {
  type: "function" as const,
  name: DATA_TOOL_NAME,
  strict: false,
  description: "Consulta (solo lectura) las tablas de datos del espacio de trabajo: filtrar, cruzar dos tablas, agrupar y calcular sumas, medias, recuentos, mínimos y máximos. Úsala para cualquier pregunta sobre facturas, gastos, ingresos, proveedores, clientes, productos, suministros, consumos o las tablas creadas desde documentos. Puedes llamarla varias veces.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["titulo", "consulta"],
    $defs: {
      join: {
        type: "object", required: ["tabla", "columna_local"],
        properties: {
          tabla: { type: "string" }, columna_local: { type: "string" }, columna_otra: { type: "string" },
          tipo: { type: "string", enum: ["interior", "izquierda"], description: "interior (por defecto): solo filas con pareja; izquierda: todas las de la tabla principal." },
        },
      },
    },
    properties: {
      titulo: { type: "string", description: "Título corto del resultado, en español, para mostrarlo al usuario (p. ej. «Gasto por proveedor en 2026»)." },
      mostrar: { type: "boolean", description: "true si el resultado debe mostrarse al usuario como tabla debajo de la respuesta (listados, rankings, desgloses). false para consultas intermedias o cuando basta con una cifra." },
      consulta: {
        type: "object",
        required: ["tabla"],
        properties: {
          tabla: { type: "string", description: "Clave de la tabla principal (campo «tabla» del catálogo)." },
          cruzar: {
            description: "Cruza con otra tabla (objeto) o con varias en cadena (lista, hasta 4). Une filas cuyo valor coincide (sin distinguir mayúsculas ni tildes); si «columna_local» es una columna de enlace que apunta a esa tabla, se cruza por el propio enlace y «columna_otra» sobra. Las columnas cruzadas se llaman «<tabla>.<columna>» y una tabla posterior puede cruzar por ellas (p. ej. «tabla:equivalencias.producto»).",
            anyOf: [{ $ref: "#/$defs/join" }, { type: "array", items: { $ref: "#/$defs/join" } }],
          },
          filtros: {
            type: "array",
            items: {
              type: "object", required: ["columna", "op"],
              properties: {
                columna: { type: "string", description: "Columna; para fechas también «<columna>:mes» (AAAA-MM), «:trimestre» (AAAA-T1) o «:año» (AAAA)." },
                op: { type: "string", enum: ["=", "!=", "contiene", "no_contiene", ">", ">=", "<", "<=", "entre", "en", "vacio", "no_vacio"] },
                valor: { description: "Valor a comparar. Fechas en formato AAAA-MM-DD." },
                valores: { type: "array", items: {}, description: "Para «entre» [desde, hasta] (incluidos) y para «en» la lista de valores." },
              },
            },
          },
          formulas: {
            type: "array", description: "Columnas calculadas fila a fila (tras cruzar), en orden (una puede usar las anteriores): a op b, con b otra columna o «valor» (p. ej. coste = cantidad * precio); o el formato del envase leído del nombre de un producto: {nombre, medida: <columna de texto>, dato: \"cantidad\" | \"unidad\"} («KEN LECHE ENTERA 10 LTS» → 10 y \"L\"; «B/1,25 KGS» → 1,25 y \"Kg\"; «50CL» → 0,5 \"L\"; «CJ/1000 U» → 1000 \"ud\"; null si no se puede leer).",
            items: { type: "object", required: ["nombre"], properties: { nombre: { type: "string" }, a: { type: "string" }, op: { type: "string", enum: ["+", "-", "*", "/", "o"], description: "«o»: el valor de «a» y, si está vacío, el de «b» (o «valor»)." }, b: { type: "string" }, valor: { type: "number" }, importe: { type: "boolean" },
              medida: { type: "string", description: "Columna de texto (nombre del producto) de la que leer el formato del envase." }, dato: { type: "string", enum: ["cantidad", "unidad"] } } },
          },
          agrupar_por: { type: "array", items: { type: "string" }, description: "Columnas por las que agrupar (admite «fecha:mes», «fecha:año»…)." },
          calcular: {
            type: "array",
            items: {
              type: "object", required: ["funcion"],
              properties: {
                funcion: { type: "string", enum: ["suma", "media", "mediana", "cuenta", "cuenta_distintos", "min", "max", "ultimo", "primero", "del_minimo", "del_maximo"], description: "«ultimo»/«primero»: el valor de la fila más reciente/antigua según «segun» (p. ej. último precio pagado). «del_minimo»/«del_maximo»: el de la fila con «segun» mínimo/máximo (p. ej. el proveedor más barato). «mediana»: el valor típico, para detectar precios fuera de lo normal." },
                columna: { type: "string" },
                segun: { type: "string", description: "Columna de fecha para «ultimo» y «primero»." },
                nombre: { type: "string", description: "Nombre de la columna resultado." },
              },
            },
          },
          columnas: { type: "array", items: { type: "string" }, description: "Sin agrupar: columnas a devolver (por defecto todas las de la tabla principal)." },
          ordenar: { type: "array", items: { type: "object", required: ["columna"], properties: { columna: { type: "string" }, direccion: { type: "string", enum: ["asc", "desc"] } } } },
          limite: { type: "number", description: "Máximo de filas (por defecto 50, máximo 500)." },
        },
      },
    },
  },
};


export const changesTool = {
  type: "function" as const,
  name: CHANGES_TOOL_NAME,
  strict: false,
  description: "Propone cambios en los DATOS del usuario (solo el propietario del negocio): corregir filas existentes, añadir filas a las tablas creadas con el asistente (catálogo, materias primas…) y enlazar filas. NO crea tablas ni columnas. NO aplica nada: devuelve una vista previa y el usuario la aplica con un botón. Si hay errores, corrígelos y vuelve a proponer.",
  parameters: {
    type: "object", additionalProperties: false, required: ["titulo", "operaciones"],
    properties: {
      titulo: { type: "string", description: "Título corto del cambio, en lenguaje sencillo (p. ej. «Corregir la cantidad de la leche del 17/02»)." },
      explicacion: { type: "string", description: "Una frase corta y sencilla: qué se cambia y por qué (se muestra en la tarjeta)." },
      operaciones: {
        type: "array", description: "Se aplican en orden; las siguientes pueden usar tablas y filas creadas por las anteriores.",
        items: {
          type: "object", required: ["op", "tabla"],
          properties: {
            op: { type: "string", enum: ["actualizar_filas", "crear_filas", "enlazar"] },
            tabla: { type: "string", description: "Clave de la tabla afectada (campo «tabla» del catálogo)." },
            filas: { type: "array", items: { type: "object" }, description: "crear_filas: filas {columna: valor}. En columnas de enlace, el nombre de la fila enlazada." },
            clave: { type: "array", items: { type: "string" }, description: "crear_filas: columnas que identifican una fila; si ya existe, se actualiza en vez de duplicarse." },
            donde: { type: "array", items: { type: "object" }, description: "actualizar_filas: filtros como los de consultar_datos que eligen las filas a corregir." },
            valores: { type: "object", description: "actualizar_filas: {columna: valor nuevo}. Fuera de las tablas creadas con el asistente, solo columnas con «se_puede_corregir»." },
            columna: { type: "string", description: "enlazar: la columna de enlace." },
            pares: { type: "array", items: { type: "object", properties: { fila: { type: "string" }, con: { type: "string" } } }, description: "enlazar: pares {fila: nombre de la fila, con: nombre de la fila enlazada}." },
            por: { type: "object", properties: { columna_origen: { type: "string" }, columna_destino: { type: "string" },
              modo: { type: "string", enum: ["exacto", "contiene", "parecido"], description: "exacto: mismo texto. contiene: todas las palabras del origen están en el destino (p. ej. «leche entera» → «LECHE ENTERA P6»). parecido: la mayoría de las palabras. Para nombres escritos a mano frente a descripciones de factura usa «contiene» y, para los que queden sin pareja, «parecido»." } },
              description: "enlazar: enlaza automáticamente comparando columna_origen con columna_destino de la tabla enlazada (sin distinguir mayúsculas ni tildes)." },
            solo_sin_enlace: { type: "boolean", description: "enlazar: no toca las filas que ya tienen enlace." },
          },
        },
      },
    },
  },
};

export function dataPrompt(tables: Table[], editable: Set<string> = new Set(), canChange = false) {
  return `
# Datos del espacio de trabajo

Además del conocimiento documental, tienes acceso a las tablas de datos del usuario (las mismas de Analítica) mediante la herramienta «${DATA_TOOL_NAME}».

Normas para los datos:
- Sé breve y cercano: respuestas cortas, en prosa, sin títulos ni listas salvo que el usuario pida detalle.
- Para cualquier pregunta sobre cifras, facturas, gastos, ingresos, proveedores, clientes, productos, suministros o consumos, consulta las tablas: nunca inventes ni estimes cifras.
- Puedes cruzar tablas (p. ej. facturas.emisor con empresas.empresa, compras.factura con facturas.numero) y hacer varias consultas seguidas: sumas, medias, recuentos, por mes, por proveedor…
- Usa los valores exactos que aparecen en «ejemplos» o en resultados anteriores para filtrar.
- Importes en euros con formato español (1.234,56 €). Fechas como DD/MM/AAAA.
- Si un resultado sale truncado, dilo e indica el total de filas.
- Las afirmaciones basadas en datos no llevan citas [F…]; las citas son solo para el conocimiento documental.
- Si la consulta devuelve un error, corrígela según el mensaje y vuelve a intentarlo.

Tablas y Excel:
- NUNCA creas tablas nuevas en Analítica: las tablas de la app no se cambian desde el chat.
- Si el usuario pide una tabla, un listado, un ranking, un desglose o «un Excel», haz la consulta con mostrar=true: aparece bajo tu respuesta con un botón «Descargar Excel». Dile en una frase que puede descargarla. No la repitas en markdown; comenta lo relevante (totales, mayores, tendencias) en pocas frases.

${canChange ? `Cambiar datos (herramienta «${CHANGES_TOOL_NAME}»; este usuario es el propietario del negocio y puede hacerlo):
- Corregir filas existentes («actualizar_filas»): en las tablas creadas con el asistente, cualquier columna; en el resto, solo las columnas con «se_puede_corregir» (las mismas que se corrigen a mano en Analítica). Elige las filas con «donde» (filtros como los de la consulta).
- Añadir filas («crear_filas»): solo en las tablas «creada_con_asistente» (catálogo, materias primas…). Usa «clave» para no duplicar.
- Enlazar filas («enlazar»): rellenar una columna de enlace (p. ej. la materia prima de un producto del catálogo).
- No borres filas ni crees tablas o columnas: no está permitido.
- Antes de proponer, consulta las filas afectadas para estar seguro. Si hay dudas (qué filas, qué valor), pregunta en una frase.
- Proponer NO aplica nada. Di en una o dos frases qué vas a cambiar y que se aplica con «Aplicar» en la tarjeta (se puede deshacer). Nunca digas que está hecho.
- Una propuesta SOLO existe si en esta respuesta has llamado a «${CHANGES_TOOL_NAME}» y ha devuelto «propuesta mostrada». Si devuelve errores, corrígela y vuelve a proponer.` : `Cambiar datos:
- Este usuario solo puede consultar. Si pide cambiar, añadir o corregir datos, dile con amabilidad que eso lo hace el propietario del negocio; puedes decirle qué cambiaría exactamente para que se lo pase.`}

Sobre qué tablas existen:
- Las tablas que existen son exactamente las del catálogo de abajo. Las preguntas sobre tablas, Analítica o datos se responden con este catálogo, nunca con el conocimiento documental.
- Si el usuario busca una tabla que no está en el catálogo, no existe todavía. Si en la conversación hubo una propuesta «pendiente» que la creaba, dile que pulse «Aplicar» en la tarjeta de ese mensaje (o vuelve a proponerla); si fue «descartada» o «deshecha», ofrécete a proponerla de nuevo.
- Cuando menciones una tabla, enlázala así: [Nombre de la tabla](/analytics?view=tablas&table=<clave de la tabla>).

Catálogo de tablas (JSON):
${JSON.stringify(catalog(tables, editable))}
`.trim();
}

/** Runs one tool call: the text for the model and, when asked to show it, the block for the chat. */
export function executeDataTool(tables: Table[], rawArguments: string, blockId: string): { output: string; block?: DataBlock } {
  let args: { titulo?: string; mostrar?: boolean; consulta?: Query };
  try { args = JSON.parse(rawArguments); } catch { return { output: JSON.stringify({ error: "Argumentos no válidos (JSON)." }) }; }
  if (!args.consulta || typeof args.consulta !== "object") return { output: JSON.stringify({ error: "Falta «consulta»." }) };
  try {
    const result = runQuery(tables, args.consulta);
    const output = JSON.stringify({
      columnas: result.columnas.map(c => ({ columna: c.key, nombre: c.label, tipo: c.kind ?? "text" })),
      filas: result.filas.slice(0, MODEL_ROWS),
      total: result.total,
      ...(result.filas.length > MODEL_ROWS || result.truncado ? { aviso: `Se muestran ${Math.min(result.filas.length, MODEL_ROWS)} de ${result.total} filas.` } : {}),
      ...(args.mostrar ? { mostrado_al_usuario: true } : {}),
    });
    const block = args.mostrar ? {
      id: blockId, titulo: String(args.titulo ?? "Resultado").slice(0, 120), columnas: result.columnas,
      filas: result.filas.slice(0, DISPLAY_ROWS), total: result.total,
      truncado: result.truncado || result.filas.length > DISPLAY_ROWS, tablas: result.tablas,
    } : undefined;
    return { output, block };
  } catch (error) {
    if (error instanceof QueryError) return { output: JSON.stringify({ error: error.message }) };
    throw error;
  }
}

/** Data blocks saved with a message (sources_json.dataBlocks), validated when read back. */
export function extractDataBlocks(value: unknown): DataBlock[] {
  const blocks = value && typeof value === "object" ? (value as { dataBlocks?: unknown }).dataBlocks : undefined;
  if (!Array.isArray(blocks)) return [];
  return blocks.filter((b): b is DataBlock => !!b && typeof b === "object" && typeof (b as DataBlock).id === "string"
    && Array.isArray((b as DataBlock).columnas) && Array.isArray((b as DataBlock).filas));
}
