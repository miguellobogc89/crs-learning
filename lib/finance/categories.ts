// lib/finance/categories.ts
// Categorías y «significado económico» (kind) de CRS Finance. Sin dependencias: lo usan servidor y cliente.

/**
 * Significado económico de un movimiento:
 * - gasto: dinero que sale de verdad (cuenta para el gasto y el presupuesto).
 * - ingreso: ingreso ordinario (nómina, intereses…).
 * - regalo: dinero recibido que no es un ingreso ordinario (se muestra aparte y no se proyecta).
 * - devolucion: reembolso de un gasto; resta del gasto de su categoría.
 * - interna: entre cuentas propias (recarga de Revolut, traspaso para la hipoteca…). No es gasto ni ingreso.
 * - ahorro: aportación a ahorro o inversión (bróker, exchange, fondo). Es ahorro, no gasto.
 * - prestamo: préstamo temporal entre personas (25/11/2026): lo que te prestan no es ingreso y lo que devuelves no
 *   es gasto; la app lleva la cuenta de lo que debes a cada persona. El gasto real es lo que compras con ese dinero.
 */
export const KINDS = ["gasto", "ingreso", "regalo", "devolucion", "interna", "ahorro", "prestamo"] as const;
/** Lo que la IA puede proponer al clasificar (un préstamo temporal solo lo marca el usuario). */
export const AI_KINDS = KINDS.filter((k) => k !== "prestamo");
export type Kind = (typeof KINDS)[number];

export const KIND_LABEL: Record<Kind, string> = {
  gasto: "Gasto",
  ingreso: "Ingreso",
  regalo: "Regalo recibido",
  devolucion: "Devolución",
  interna: "Entre mis cuentas",
  ahorro: "Ahorro / inversión",
  prestamo: "Préstamo temporal",
};

export type CategoryDef = { key: string; label: string; kind: Kind; color: string; family: string; hint: string };

/**
 * Árbol de categorías (23/11/2026): familias como ayuda para encontrar la categoría (no son los grupos de Mi plan)
 * y, dentro, categorías descriptivas con una pista de lo que entra. Las claves antiguas se conservan (algunas con
 * otro nombre: «vivienda» es «Alquiler o hipoteca», «ocio» es «Otros de ocio»…) para no tocar lo ya guardado.
 * `color` es el tono de la familia (pastillas y gráficos); `tab`, la pestaña del selector.
 */
export type FamilyDef = { key: string; label: string; color: string; tab: "gasto" | "ingreso" | "no_computable" | "evento"; cats: { key: string; label: string; hint: string; kind?: Kind }[] };

export const FAMILIES: FamilyDef[] = [
  { key: "casa", label: "Casa", color: "blue", tab: "gasto", cats: [
    { key: "vivienda", label: "Alquiler o hipoteca", hint: "Cuota de tu vivienda, garaje o trastero." },
    { key: "comunidad", label: "Comunidad", hint: "Cuota de la comunidad de vecinos." },
    { key: "seguro_hogar", label: "Seguro del hogar", hint: "Multirriesgo, alarma…" },
    { key: "mantenimiento_hogar", label: "Mantenimiento del hogar", hint: "Fontanero, electricista, reformas, jardín…" },
    { key: "limpieza_hogar", label: "Limpieza del hogar", hint: "Asistenta, productos de limpieza, tintorería…" },
    { key: "muebles_decoracion", label: "Muebles y decoración", hint: "Ikea, menaje, textil del hogar…" },
  ] },
  { key: "suministros", label: "Suministros", color: "teal", tab: "gasto", cats: [
    { key: "luz", label: "Luz", hint: "Factura de la electricidad." },
    { key: "gas", label: "Gas", hint: "Gas natural, butano…" },
    { key: "agua", label: "Agua", hint: "Factura del agua." },
    { key: "internet_fijo", label: "Internet y teléfono", hint: "Fibra, fijo y paquetes con móvil." },
    { key: "movil", label: "Móvil", hint: "Facturas y recargas del móvil." },
    { key: "suministros", label: "Otros suministros", hint: "Lo que no encaja en lo anterior." },
  ] },
  { key: "alimentacion", label: "Alimentación", color: "green", tab: "gasto", cats: [
    { key: "alimentacion", label: "Supermercado", hint: "La compra de casa, mercado, panadería…" },
    { key: "comida_domicilio", label: "Comida a domicilio", hint: "Glovo, Just Eat, Uber Eats…" },
  ] },
  { key: "ocio", label: "Ocio", color: "orange", tab: "gasto", cats: [
    { key: "restaurantes", label: "Restaurantes", hint: "Comidas y cenas fuera, cafeterías." },
    { key: "bares_copas", label: "Bares y copas", hint: "Cañas, copas, discotecas…" },
    { key: "conciertos_espectaculos", label: "Conciertos y espectáculos", hint: "Cine, teatro, conciertos, partidos…" },
    { key: "viajes", label: "Escapadas y viajes", hint: "Hoteles, vuelos, apartamentos…" },
    { key: "hobbies", label: "Hobbies", hint: "Libros, música, manualidades, fotografía…" },
    { key: "videojuegos", label: "Videojuegos", hint: "Juegos, consolas y suscripciones de juego." },
    { key: "ocio", label: "Otros de ocio", hint: "Lo que no encaja en lo anterior." },
  ] },
  { key: "transporte", label: "Transporte", color: "indigo", tab: "gasto", cats: [
    { key: "gasolina", label: "Gasolina", hint: "Y diésel, recarga eléctrica…" },
    { key: "transporte", label: "Transporte público y taxi", hint: "Bus, metro, tren, taxi, VTC…" },
    { key: "parking_peaje", label: "Parking y peaje", hint: "Aparcamientos, zona azul, autopistas…" },
    { key: "mantenimiento_vehiculo", label: "Mantenimiento del vehículo", hint: "ITV, taller, lavado, neumáticos…" },
    { key: "seguro_coche", label: "Seguro del coche", hint: "Seguro de coche o moto." },
  ] },
  { key: "compras", label: "Compras", color: "pink", tab: "gasto", cats: [
    { key: "moda", label: "Moda", hint: "Ropa, calzado y complementos." },
    { key: "electronica", label: "Electrónica", hint: "Móviles, ordenadores, gadgets…" },
    { key: "regalos", label: "Regalos", hint: "Lo que compras para otras personas." },
    { key: "compras", label: "Otras compras", hint: "Amazon, bazar y demás." },
  ] },
  { key: "salud", label: "Salud y cuidado", color: "red", tab: "gasto", cats: [
    { key: "farmacia", label: "Farmacia", hint: "Y parafarmacia, herbolario…" },
    { key: "salud", label: "Médico, dentista u óptica", hint: "Consultas, gafas, ortodoncia, fisio…" },
    { key: "deporte", label: "Deporte y gimnasio", hint: "Cuotas, clases, material deportivo…" },
    { key: "cuidado_personal", label: "Cuidado personal", hint: "Peluquería, estética, perfumería…" },
  ] },
  { key: "servicios", label: "Servicios", color: "purple", tab: "gasto", cats: [
    { key: "suscripciones", label: "Suscripciones", hint: "Netflix, Spotify, apps, la nube…" },
    { key: "educacion", label: "Educación", hint: "Colegio, cursos, academias…" },
    { key: "mascotas", label: "Mascotas", hint: "Veterinario, pienso, accesorios…" },
    { key: "hijos", label: "Hijos", hint: "Guardería, canguro, extraescolares…" },
  ] },
  { key: "finanzas", label: "Finanzas", color: "sky", tab: "gasto", cats: [
    { key: "prestamos", label: "Préstamos", hint: "Cuotas de préstamos y tarjetas." },
    { key: "comisiones", label: "Comisiones", hint: "Las que te cobra el banco." },
    { key: "impuestos", label: "Impuestos", hint: "IBI, IRPF, multas, tasas…" },
    { key: "seguros", label: "Otros seguros", hint: "Vida, salud, decesos…" },
    { key: "efectivo", label: "Efectivo", hint: "Lo que sacas del cajero." },
  ] },
  { key: "otros", label: "Otros", color: "gray", tab: "gasto", cats: [
    { key: "solidaridad", label: "Solidaridad", hint: "ONG, donaciones…" },
    { key: "otros_gastos", label: "Otros gastos", hint: "¿Seguro que no encaja en otra?" },
  ] },
  // Solo para eventos (30/11/2026): la categoría de un evento (previsto) para su icono y su nombre. No se usan para
  // clasificar movimientos (ni la IA ni el selector de los movimientos las ofrecen): sus gastos van en las de siempre.
  { key: "eventos", label: "Eventos", color: "violet", tab: "evento", cats: [
    { key: "ev_escapada", label: "Escapada", hint: "Un fin de semana fuera, una casa rural…" },
    { key: "ev_viaje", label: "Viaje", hint: "Vacaciones, un viaje largo." },
    { key: "ev_cumpleanos", label: "Cumpleaños", hint: "Tu cumpleaños o el de alguien." },
    { key: "ev_aniversario", label: "Aniversario", hint: "Una cena especial, un detalle." },
    { key: "ev_despedida", label: "Despedida", hint: "De soltero, de un compañero…" },
    { key: "ev_boda", label: "Boda", hint: "Regalo, traje, viaje, alojamiento…" },
    { key: "ev_celebracion", label: "Bautizo o comunión", hint: "Celebraciones familiares." },
    { key: "ev_navidad", label: "Navidad", hint: "Regalos, cenas y compras de Navidad." },
    { key: "ev_comida_empresa", label: "Comida o cena de empresa", hint: "La del trabajo." },
    { key: "ev_cena_amigos", label: "Cena con amigos", hint: "Una cena o quedada especial." },
    { key: "ev_concierto", label: "Concierto o festival", hint: "Entradas, viaje y lo que se gasta allí." },
    { key: "ev_fiesta", label: "Fiesta", hint: "Una fiesta que organizas o a la que vas." },
    { key: "ev_vuelta_cole", label: "Vuelta al cole", hint: "Libros, uniformes, material…" },
    { key: "ev_mudanza", label: "Mudanza", hint: "Cajas, transporte, cosas de la casa nueva." },
    { key: "ev_otro", label: "Otro evento", hint: "Lo que no encaje en lo anterior." },
  ] },
  // Solo para proyectos (09/12/2026): el tipo de un proyecto (gastos de varios meses hasta que se cierra), para su
  // icono y su nombre. Como los de eventos, no se usan para clasificar movimientos.
  { key: "proyectos", label: "Proyectos", color: "indigo", tab: "evento", cats: [
    { key: "pr_negocio", label: "Negocio o proyecto propio", hint: "Una app, una tienda online, un emprendimiento: hosting, herramientas, IA…" },
    { key: "pr_reforma", label: "Reforma u obra", hint: "Obras, materiales, profesionales." },
    { key: "pr_casa", label: "Casa nueva", hint: "Amueblar y equipar una casa." },
    { key: "pr_formacion", label: "Estudios o formación", hint: "Un máster, unas oposiciones, un curso largo." },
    { key: "pr_vehiculo", label: "Coche o moto", hint: "Ponerlo a punto, restaurarlo, sacarse el carné." },
    { key: "pr_bebe", label: "Bebé", hint: "Lo que se gasta en la llegada de un bebé." },
    { key: "pr_mascota", label: "Mascota", hint: "Una mascota nueva: veterinario, comida, cosas." },
    { key: "pr_salud", label: "Tratamiento", hint: "Ortodoncia, fisio, un tratamiento largo." },
    { key: "pr_boda", label: "Preparar una boda", hint: "Los meses de preparativos de tu boda." },
    { key: "pr_aficion", label: "Reto o afición", hint: "Preparar un maratón, aprender un instrumento…" },
    { key: "pr_otro", label: "Otro proyecto", hint: "Lo que no encaje en lo anterior." },
  ] },
  { key: "ingresos", label: "Ingresos", color: "emerald", tab: "ingreso", cats: [
    { key: "nomina", label: "Nómina", hint: "Tu sueldo.", kind: "ingreso" },
    { key: "intereses", label: "Intereses y rendimientos", hint: "Intereses, dividendos…", kind: "ingreso" },
    { key: "otros_ingresos", label: "Otros ingresos", hint: "Ventas, alquileres, trabajos extra…", kind: "ingreso" },
    { key: "regalo_recibido", label: "Regalo recibido", hint: "Dinero que te regalan.", kind: "regalo" },
  ] },
  { key: "no_computable", label: "Ni gasto ni ingreso", color: "slate", tab: "no_computable", cats: [
    { key: "transferencia_interna", label: "Entre mis cuentas", hint: "Traspasos entre tus cuentas.", kind: "interna" },
    { key: "ahorro_inversion", label: "Ahorro e inversión", hint: "Aportaciones a ahorro, fondos, bróker…", kind: "ahorro" },
    { key: "prestamo_personal", label: "Préstamo temporal", hint: "Dinero que te presta alguien (o que le devuelves).", kind: "prestamo" },
  ] },
];

export const CATEGORIES: CategoryDef[] = [
  ...FAMILIES.flatMap((f) => f.cats.map((c) => ({ key: c.key, label: c.label, kind: c.kind ?? ("gasto" as Kind), color: f.color, family: f.key, hint: c.hint }))),
  { key: "sin_clasificar", label: "Sin clasificar", kind: "gasto", color: "gray", family: "otros", hint: "" },
];

const BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));
const FAMILY_BY_KEY = new Map(FAMILIES.map((f) => [f.key, f]));
export const categoryOf = (key: string): CategoryDef => BY_KEY.get(key) ?? BY_KEY.get("otros_gastos")!;
export const categoryLabel = (key: string) => categoryOf(key).label;
export const familyOf = (key: string) => FAMILY_BY_KEY.get(categoryOf(key).family) ?? FAMILIES[0];
export const isCategory = (key: unknown): key is string => typeof key === "string" && BY_KEY.has(key);
export const isKind = (v: unknown): v is Kind => typeof v === "string" && (KINDS as readonly string[]).includes(v);

/** Opciones compartidas por los selectores de categorías, siempre en orden alfabético. */
/** Categorías de eventos: solo para los eventos, no para clasificar movimientos. */
export const isEventCategory = (key: string) => categoryOf(key).family === "eventos";
export const EVENT_CATEGORIES = CATEGORIES.filter((c) => c.family === "eventos");
/** Tipos de proyecto: solo para los proyectos, no para clasificar movimientos. */
export const isProjectCategory = (key: string) => BY_KEY.get(key)?.family === "proyectos";
export const PROJECT_CATEGORIES = CATEGORIES.filter((c) => c.family === "proyectos");
/** Familias que no clasifican movimientos (las de eventos y proyectos). */
export const isTagFamily = (family: string) => family === "eventos" || family === "proyectos";
export const SELECTABLE_CATEGORIES = CATEGORIES.filter((c) => c.key !== "sin_clasificar" && !isTagFamily(c.family))
  .sort((a, b) => a.label.localeCompare(b.label, "es", { sensitivity: "base" }));

/** Categorías de gasto (para presupuestos y devoluciones). */
export const EXPENSE_CATEGORIES = SELECTABLE_CATEGORIES.filter((c) => c.kind === "gasto");

/** Color HEX de cada tono, para los gráficos SVG y los iconos (tonos vivos). */
export const HEX: Record<string, string> = {
  blue: "#3478f6", teal: "#14b8a6", emerald: "#10b981", green: "#22c55e", orange: "#ff8a00", violet: "#8b5cf6", amber: "#f59e0b",
  rose: "#f43f5e", fuchsia: "#d946ef", lime: "#84cc16", slate: "#64748b", red: "#ef4444", stone: "#78716c",
  indigo: "#6366f1", sky: "#0ea5e9", pink: "#ec4899", purple: "#a855f7", zinc: "#71717a", neutral: "#737373",
  gray: "#94a3b8", cyan: "#06b6d4",
};
export const categoryHex = (key: string) => HEX[categoryOf(key).color] ?? HEX.gray;
