"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

const STORAGE = "analytics:nav-closed";
const readClosed = (): string[] => { try { const v = JSON.parse(localStorage.getItem(STORAGE) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

/**
 * A section of the tables menu that folds. Remembered in this browser; the section holding the open table is always
 * shown, so the current table is never hidden.
 */
export function NavGroup({ title, count, active, children }: { title: string; count: number; active: boolean; children: ReactNode }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => { setClosed(readClosed().includes(title)); }, [title]);
  const open = active || !closed;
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
      className="flex w-full items-center gap-1 rounded-md px-3 pb-1 text-left text-[11px] font-medium text-slate-400 hover:text-slate-600">
      <ChevronDown className={cn("size-3 transition-transform", !open && "-rotate-90")} />
      <span className="flex-1">{title}</span>
      {!open && <span className="tabular-nums">{count}</span>}
    </button>
    {open && children}
  </div>;
}
