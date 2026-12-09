// Esqueletos de carga: la forma de la pantalla en gris mientras llegan los datos (en vez de un panel
// vacío con un círculo girando). Sin estado: valen para el servidor (loading.tsx) y para el cliente.

const bar = "animate-pulse rounded-md bg-slate-100";

/** Una caja gris de alto y ancho dados. */
export function Bone({ className = "" }: { className?: string }) {
  return <span className={`block ${bar} ${className}`} />;
}

/** Lista de filas de dos líneas (móvil y tablas). */
export function SkeletonList({ rows = 6 }: { rows?: number }) {
  return (
    <ul className="divide-y divide-slate-100">
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-3.5">
          <Bone className="h-8 w-8 shrink-0 !rounded-full" />
          <span className="min-w-0 flex-1 space-y-2">
            <Bone className="h-3.5 w-2/5" />
            <Bone className="h-3 w-3/5" />
          </span>
          <span className="w-16 space-y-2">
            <Bone className="ml-auto h-3.5 w-14" />
            <Bone className="ml-auto h-3 w-10" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Bloque de cifras (2 × 2 en móvil, 4 en fila en pantallas anchas). */
export function SkeletonStats({ items = 4 }: { items?: number }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {Array.from({ length: items }).map((_, i) => (
        <div key={i} className="space-y-2 rounded-xl bg-slate-50 px-3 py-3">
          <Bone className="h-2.5 w-16" />
          <Bone className="h-5 w-20" />
        </div>
      ))}
    </div>
  );
}

/**
 * Pantalla de Trading cargando, a pantalla completa y sin marco: arriba la barra de pestañas y cifras,
 * debajo la tabla (cabecera y filas) ocupando todo el ancho, como el contenido real.
 */
export function TradingSkeleton({ rows = 12 }: { rows?: number }) {
  return (
    <div className="flex h-full min-h-[70dvh] w-full flex-col overflow-hidden" aria-busy="true" aria-label="Cargando">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <Bone className="h-9 w-56 !rounded-lg" />
        <div className="hidden items-center gap-6 sm:flex">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="space-y-1.5">
              <Bone className="h-2.5 w-16" />
              <Bone className="h-4 w-24" />
            </span>
          ))}
        </div>
      </div>
      <div className="hidden items-center gap-4 border-b border-slate-100 px-2 pb-3 md:flex">
        <Bone className="h-3 w-24" />
        <Bone className="ml-auto h-3 w-16" />
        <Bone className="h-3 w-16" />
        <Bone className="h-3 w-16" />
        <Bone className="h-3 w-20" />
      </div>
      <ul className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, i) => (
          <li key={i} className="flex items-center gap-3 px-2 py-3.5">
            <Bone className="h-8 w-8 shrink-0 !rounded-full" />
            <span className="min-w-0 flex-1 space-y-2">
              <Bone className="h-3.5 w-1/3 max-w-xs" />
              <Bone className="h-3 w-1/2 max-w-md" />
            </span>
            <span className="hidden gap-8 md:flex">
              <Bone className="h-3.5 w-16" />
              <Bone className="h-3.5 w-16" />
              <Bone className="h-3.5 w-20" />
            </span>
            <span className="w-16 space-y-2 md:hidden">
              <Bone className="ml-auto h-3.5 w-14" />
              <Bone className="ml-auto h-3 w-10" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Esqueletos con la forma exacta de cada pantalla (9/12/2026): mismos bloques, alturas y separaciones que el
// contenido real, para que al llegar los datos nada salte. Usan las mismas clases de bloque (sin tarjeta en el
// móvil, en tarjeta desde sm) que las pantallas.
// ---------------------------------------------------------------------------------------------------------
const cardCls = "sm:rounded-2xl sm:border sm:border-slate-100 sm:bg-white sm:shadow-[0_1px_3px_rgba(15,23,42,0.04),0_8px_24px_rgba(15,23,42,0.04)]";
const blk = `min-w-0 ${cardCls} sm:px-5 sm:py-4`;

/** Selector (Real/Virtual, Día/Semana…): 32 px de alto. */
function SegBone({ full = false, items = 2 }: { full?: boolean; items?: number }) {
  return (
    <span className={`${full ? "flex w-full" : "inline-flex"} gap-1 rounded-lg bg-slate-100 p-0.5`}>
      {Array.from({ length: items }).map((_, i) => (
        <span key={i} className={`${full ? "flex-1" : "w-16"} h-7 rounded-md ${i === 0 ? "bg-white" : ""}`} />
      ))}
    </span>
  );
}

/** Cifra pequeña (etiqueta + valor), como Stat. */
function StatBone() {
  return (
    <div className="min-w-0 space-y-1.5 sm:rounded-xl sm:bg-slate-50 sm:px-3 sm:py-2.5">
      <Bone className="h-2.5 w-16" />
      <Bone className="h-4 w-20 sm:h-5" />
    </div>
  );
}

/** Fila de operación: icono, moneda y precios; a la derecha resultado y %. */
export function OperationRowsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <ul className="divide-y divide-slate-100">
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} className="flex items-center gap-3 px-1 py-3">
          <Bone className="h-6 w-6 shrink-0 !rounded-full" />
          <span className="min-w-0 flex-1 space-y-1.5">
            <Bone className="h-4 w-24" />
            <Bone className="h-3 w-48 max-w-full" />
          </span>
          <span className="w-16 shrink-0 space-y-1.5">
            <Bone className="ml-auto h-4 w-14" />
            <Bone className="ml-auto h-3 w-10" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Saldo, gráfica, periodo y cifras: el bloque de arriba de Inicio y de Mi cartera. */
function BalanceSkeleton({ stats, right }: { stats: number; right: "seg" | "button" }) {
  return (
    <section className={blk}>
      <div className="flex items-end justify-between gap-3">
        <Bone className="h-10 w-48" />
        {right === "seg" ? <SegBone /> : <Bone className="mb-1 h-9 w-9 !rounded-xl" />}
      </div>
      <Bone className="mt-4 h-[170px] w-full !rounded-xl" />
      <div className="mt-3">
        <SegBone full items={stats === 2 ? 4 : 2} />
      </div>
      <div className={`mt-3 grid gap-3 sm:gap-2 ${stats === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
        {Array.from({ length: stats }).map((_, i) => (
          <StatBone key={i} />
        ))}
      </div>
    </section>
  );
}

/** Inicio: saldo y gráfica, selector Recientes/Abiertas con su lista y «Más indicadores». */
export function HomeSkeleton() {
  return (
    <div className="space-y-4 pb-6" aria-busy="true" aria-label="Cargando">
      <BalanceSkeleton stats={2} right="seg" />
      <section className={blk}>
        <SegBone full />
        <div className="mt-2">
          <OperationRowsSkeleton rows={6} />
        </div>
      </section>
      <section className={`${cardCls} flex items-center justify-between px-4 py-3.5 sm:px-5`}>
        <Bone className="h-4 w-44" />
        <Bone className="h-4 w-4" />
      </section>
    </div>
  );
}

/** Mi cartera: saldo, gráfica y cifras; debajo tus agentes y la actividad (en web, en dos columnas). */
export function CarteraSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Cargando">
      <BalanceSkeleton stats={3} right="button" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <section className={`${blk} order-2 lg:order-1`}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3">
            <Bone className="h-5 w-44" />
            <SegBone items={3} />
          </div>
          <OperationRowsSkeleton rows={6} />
        </section>
        <section className={`${blk} order-1 lg:order-2 lg:self-start`}>
          <Bone className="mx-1 mb-3 h-4 w-32" />
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2">
              <Bone className="h-8 w-8 shrink-0 !rounded-full" />
              <span className="min-w-0 flex-1 space-y-1.5">
                <Bone className="h-3.5 w-28" />
                <Bone className="h-3 w-20" />
              </span>
              <Bone className="h-4 w-14" />
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

/** Tarjeta de agente: avatar y nombre, patrimonio con su curva y el pie con «Ver» y «Copiar». */
function AgentCardSkeleton() {
  return (
    <div className="flex flex-col rounded-2xl border border-slate-100 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04),0_8px_24px_rgba(15,23,42,0.04)]">
      <div className="flex items-start gap-3 px-5 pt-5">
        <Bone className="h-10 w-10 shrink-0 !rounded-full" />
        <span className="min-w-0 flex-1 space-y-2">
          <Bone className="h-4 w-32" />
          <Bone className="h-3 w-full max-w-[16rem]" />
        </span>
      </div>
      <div className="mt-4 flex items-center gap-3 px-5 pb-3">
        <span className="min-w-0 flex-1 space-y-2">
          <Bone className="h-7 w-28" />
          <Bone className="h-3 w-44 max-w-full" />
        </span>
        <Bone className="h-[54px] w-24 shrink-0 sm:w-28" />
      </div>
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
        <Bone className="h-3 w-32" />
        <Bone className="h-7 w-20 !rounded-lg" />
      </div>
    </div>
  );
}

/** Agentes: buscador con filtros, el recuento y la rejilla de tarjetas. */
export function AgentsSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Cargando">
      <div className="flex items-center gap-3">
        <Bone className="h-10 flex-1 !rounded-xl" />
        <Bone className="h-10 w-10 !rounded-xl" />
        <Bone className="h-10 w-10 !rounded-xl" />
      </div>
      <Bone className="h-3 w-20" />
      <div className="grid gap-3 md:grid-cols-2 md:gap-5 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <AgentCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

/** Mercado (Resumen): gráfico de Bitcoin, la lectura del mercado con el precio al lado y los indicadores. */
export function MarketSkeleton({ chart = true }: { chart?: boolean }) {
  return (
    <div className="space-y-6 pb-6" aria-busy="true" aria-label="Cargando">
      {chart && <Bone className="h-64 w-full !rounded-2xl" />}
      <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <div className="min-w-0 space-y-3">
          <Bone className="h-6 w-64 max-w-full" />
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex gap-2.5">
              <Bone className="h-4 w-4 shrink-0" />
              <Bone className={`h-4 ${i % 2 ? "w-3/4" : "w-full"}`} />
            </div>
          ))}
        </div>
        <div className="space-y-2 rounded-2xl bg-slate-50 px-5 py-4 lg:min-w-[240px]">
          <Bone className="h-3 w-14 bg-slate-200/70" />
          <Bone className="h-8 w-36 bg-slate-200/70" />
          <Bone className="h-3 w-48 bg-slate-200/70" />
        </div>
      </section>
      <div className="grid gap-x-10 gap-y-8 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Bone className="h-4 w-32" />
            <Bone className="h-3 w-full" />
            <Bone className="h-8 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Mercado con sus pestañas encima. */
export function MarketPageSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Cargando">
      <div className="flex gap-6 border-b border-slate-200 pb-3 pt-1">
        {["w-16", "w-14", "w-16", "w-14"].map((w, i) => (
          <Bone key={i} className={`h-4 ${w}`} />
        ))}
      </div>
      <MarketSkeleton />
    </div>
  );
}

/** Ficha de un agente: cabecera con avatar, cifras y gráfica, pestañas y lista. */
export function AgentPageSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Cargando">
      <div className="flex items-start gap-4">
        <Bone className="h-12 w-12 shrink-0 !rounded-full" />
        <span className="min-w-0 flex-1 space-y-2">
          <Bone className="h-6 w-40" />
          <Bone className="h-3.5 w-72 max-w-full" />
          <Bone className="h-3 w-48" />
        </span>
      </div>
      <Bone className="h-[200px] w-full !rounded-2xl" />
      <div className="flex gap-6 border-b border-slate-200 pb-3">
        <Bone className="h-4 w-16" />
        <Bone className="h-4 w-16" />
        <Bone className="h-4 w-20" />
      </div>
      <OperationRowsSkeleton rows={5} />
    </div>
  );
}
