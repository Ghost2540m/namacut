"use client";

import Link from "next/link";
import { useLocale } from "@/components/locale-provider";

export function SiteFooter() {
  const { locale } = useLocale();
  const fa = locale === "fa";
  return (
    <footer className="site-footer">
      <div className="footer-main">
        <div className="footer-brand">
          <Link className="brand" href="/"><span className="brand-mark"><span /><span /><span /></span><span>nama<span className="brand-accent">cut</span></span></Link>
          <p>{fa ? "هر قصه، یک قاب تازه." : "Every story deserves a new frame."}</p>
        </div>
        <div className="footer-links"><span>{fa ? "نماکات" : "NamaCut"}</span><Link href="/about">{fa ? "دربارهٔ ما" : "About us"}</Link><Link href="/blog">{fa ? "مجلهٔ سازندگان" : "Creator journal"}</Link><Link href="/register">{fa ? "ساخت حساب" : "Create account"}</Link></div>
        <div className="footer-note"><span className="eyebrow">{fa ? "برای سازنده‌ها، با عشق." : "Made for makers."}</span><p>{fa ? "از اولین کات تا آخرین فریم، اینجا خانهٔ روایت توست." : "From first cut to final frame, make this your home for stories."}</p></div>
      </div>
      <div className="footer-bottom"><span>© 2026 NamaCut</span><Link href="/terms">{fa ? "شرایط استفاده" : "Terms"}</Link><Link href="/privacy">{fa ? "حریم خصوصی" : "Privacy"}</Link><span>{fa ? "ساخته‌شده برای قصه‌هایی که هنوز گفته نشده‌اند." : "For the stories still waiting to be told."}</span></div>
    </footer>
  );
}
