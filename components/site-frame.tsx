"use client";

import { usePathname } from "next/navigation";
import { LocaleProvider } from "@/components/locale-provider";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";

export function SiteFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isWorkspace = pathname.startsWith("/workspace");

  return (
    <LocaleProvider>
      {isWorkspace ? children : <><SiteHeader /><main>{children}</main><SiteFooter /></>}
    </LocaleProvider>
  );
}
