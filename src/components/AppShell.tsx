"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useState } from "react";
import { FilterProvider } from "./filters";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/warehouses", label: "Warehouses" },
  { href: "/shipments", label: "Shipments" },
  { href: "/routes", label: "Route Optimization" },
  { href: "/bottlenecks", label: "Bottleneck Analysis" },
  { href: "/costs", label: "Cost Analytics" },
  { href: "/reports", label: "Reports" },
  { href: "/settings", label: "Settings" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const nav = (
    <nav className="flex flex-col gap-0.5 px-3" aria-label="Primary">
      {NAV.map((n) => {
        const active = n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={() => setOpen(false)}
            aria-current={active ? "page" : undefined}
            className={`rounded-md px-3 py-2 text-sm font-medium ${active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
          >
            {n.label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <FilterProvider>
      <div className="min-h-screen lg:flex">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
          <div className="px-6 py-5">
            <p className="text-sm font-semibold leading-tight text-slate-900">Supply Chain Optimizer</p>
            <p className="text-xs text-slate-500">Efficiency &amp; cost reduction</p>
          </div>
          {nav}
          <p className="mt-auto px-6 py-5 text-[11px] leading-snug text-slate-400">
            Demo data is synthetic (seeded generator). Metrics are computed from the database.
          </p>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
            <p className="text-sm font-semibold text-slate-900">Supply Chain Optimizer</p>
            <button onClick={() => setOpen((o) => !o)} className="rounded border border-slate-300 px-2.5 py-1 text-sm" aria-expanded={open} aria-label="Toggle navigation">
              Menu
            </button>
          </header>
          {open && <div className="border-b border-slate-200 bg-white py-2 lg:hidden">{nav}</div>}
          <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
        </div>
      </div>
    </FilterProvider>
  );
}
