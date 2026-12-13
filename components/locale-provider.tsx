"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";

export type Locale = "fa" | "en";
type LocaleContextValue = { locale: Locale; toggleLocale: () => void };
const LocaleContext = createContext<LocaleContextValue | null>(null);

function getLocaleSnapshot(): Locale {
  return window.localStorage.getItem("namacut-locale") === "en" ? "en" : "fa";
}

function getServerLocaleSnapshot(): Locale { return "fa"; }

function subscribeLocale(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("namacut-locale-change", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("namacut-locale-change", callback);
  };
}

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, getServerLocaleSnapshot);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "fa" ? "rtl" : "ltr";
  }, [locale]);

  const toggleLocale = useCallback(() => {
    const next = locale === "fa" ? "en" : "fa";
    window.localStorage.setItem("namacut-locale", next);
    window.dispatchEvent(new Event("namacut-locale-change"));
  }, [locale]);
  const value = useMemo(() => ({ locale, toggleLocale }), [locale, toggleLocale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const value = useContext(LocaleContext);
  if (!value) throw new Error("useLocale must be used inside LocaleProvider");
  return value;
}
