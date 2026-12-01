"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

const STORAGE = "analytics:nav-closed";
const readClosed = (): string[] => { try { const v = JSON.parse(localStorage.getItem(STORAGE) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

/**
 * A section of the tables menu that folds (animated), any of them, the one of the open table too. Remembered in this
 * browser.
 */
export function NavGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => { setClosed(readClosed().includes(title)); }, [title]);
  const open = !closed;
  const toggle = () => {
    const next = !closed;
    setClosed(next);
    try {
      const list = readClosed().filter(t => t !== title);
      localStorage.setItem(STORAGE, JSON.stringify(next ? [...list, title] : list));
    } catch { /* not remembered: still folds now */ }
  };
  return <div className="pt-2">
    <button type="button" onClick={toggle} aria-expanded={open}
      className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[13px] font-semibold text-slate-600 hover:bg-[#F0F4FC] hover:text-slate-900">
      <ChevronDown className={cn("size-3.5 shrink-0 text-slate-400 transition-transform duration-200", !open && "-rotate-90")} />
      <span className="flex-1">{title}</span>
      <span className={cn("text-[11px] font-medium tabular-nums text-slate-400 transition-opacity duration-200", open ? "opacity-0" : "opacity-100")}>{count}</span>
    </button>
    {/* Folds smoothly: the rows animate from their height to none. */}
    <div className={cn("grid transition-[grid-template-rows,opacity] duration-200 ease-out", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  </div>;
}
