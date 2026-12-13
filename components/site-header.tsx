"use client";

import Link from "next/link";
import { useLocale } from "@/components/locale-provider";

export function SiteHeader() {
  const { locale, toggleLocale } = useLocale();
  const fa = locale === "fa";
  return (
    <header className="site-header">
      <div className="header-inner">
        <Link className="brand" href="/" aria-label="NamaCut home">
          <span className="brand-mark"><span /><span /><span /></span>
          <span>nama<span className="brand-accent">cut</span></span>
        </Link>
        <nav className="main-nav" aria-label={fa ? "ناوبری اصلی" : "Main navigation"}>
          <Link href="/">{fa ? "خانه" : "Home"}</Link>
          <Link href="/blog">{fa ? "مجله" : "Journal"}</Link>
          <Link href="/workspace">{fa ? "میز تدوین" : "Editor"}</Link>
          <Link href="/about">{fa ? "دربارهٔ ما" : "About"}</Link>
        </nav>
        <div className="header-actions">
          <button className="locale-button" type="button" onClick={toggleLocale} aria-label={fa ? "Switch to English" : "تغییر به فارسی"}>
            <span className="globe-icon">◎</span>{fa ? "EN" : "فا"}
          </button>
          <Link className="header-login" href="/login">{fa ? "ورود" : "Log in"}</Link>
          <Link className="button button-small button-light" href="/register">{fa ? "شروع رایگان" : "Get started"}<span aria-hidden="true">↗</span></Link>
        </div>
      </div>
    </header>
  );
}
