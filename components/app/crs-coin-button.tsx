// components/app/crs-coin-button.tsx

"use client";

import Image from "next/image";

// Moneda CRS (token del ecosistema Crussader). De momento solo el icono:
// el logo de Crussader dentro de una circunferencia. Más adelante abrirá
// el saldo de CRS y la recarga del chat.
export function CrsCoinButton() {
  return (
    <button
      type="button"
      aria-label="Moneda CRS"
      title="CRS"
      className="flex size-control-lg items-center justify-center rounded-xl border border-[#e5eaf5] bg-white text-[#0f172a] shadow-[0_2px_5px_rgba(30,64,175,0.05)] transition-colors hover:border-[#2563eb]"
    >
      <span className="flex size-7 items-center justify-center rounded-full border-[1.5px] border-current">
        <Image
          src="/logo/logo.png"
          alt="CRS"
          width={16}
          height={16}
          className="size-4 object-contain"
        />
      </span>
    </button>
  );
}
