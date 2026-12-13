"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { VideoEditor } from "@/components/editor/video-editor";

function isPhone() {
  const mobileFlag = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  return Boolean(mobileFlag) || window.matchMedia("(max-width: 767px)").matches || /iPhone|iPod|Android.*Mobile|Windows Phone/i.test(navigator.userAgent);
}

export function WorkspaceGate({ configured, phoneHint = false }: { configured: boolean; phoneHint?: boolean }) {
  const { locale } = useLocale();
  const fa = locale === "fa";
  const [phone, setPhone] = useState<boolean | null>(null);
  useEffect(() => {
    const check = () => setPhone(phoneHint || isPhone());
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [phoneHint]);

  if (phone === null) return <div className="mobile-block"><div className="mobile-block-card"><span className="live-dot" />{fa ? "در حال آماده‌سازی فضای کار…" : "Preparing your workspace…"}</div></div>;
  if (phone) return <main className="mobile-block"><section className="mobile-block-card"><div className="mobile-block-icon">▣</div><h1>{fa ? "میز تدوین به صفحهٔ بزرگ‌تری نیاز دارد." : "A bigger screen for the edit."}</h1><p>{fa ? "برای دسترسی به فضای تدوین نماکات از لپ‌تاپ یا رایانه استفاده کن. سایت، مجله و حساب کاربری روی گوشی در دسترس می‌مانند." : "Open NamaCut’s editing workspace on a laptop or desktop. The website, journal, and account pages remain available on your phone."}</p><Link className="button button-primary" href="/">{fa ? "بازگشت به سایت" : "Back to NamaCut"}<span>↗</span></Link></section></main>;
  return <VideoEditor localOnly={!configured} />;
}
