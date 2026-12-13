"use client";

import Link from "next/link";
import { useLocale } from "@/components/locale-provider";

export default function PrivacyPage() {
  const { locale } = useLocale();
  const fa = locale === "fa";

  return <>
    <section className="page-hero">
      <span className="eyebrow">{fa ? "نماکات / داده‌های تو" : "NAMACUT / YOUR DATA"}</span>
      <h1>{fa ? "حریم خصوصی" : "Privacy notice"}</h1>
      <p>{fa ? "داده‌های حساب، نوشته‌های عمومی و فایل‌های محلی هرکدام جای متفاوتی نگهداری می‌شوند. این اطلاعیه وضعیت فعلی نسخهٔ آزمایشی را توضیح می‌دهد." : "Account data, public posts, and local media are stored in different places. This notice describes the current beta."}</p>
    </section>
    <article className="content-wrap" style={{ maxWidth: 860 }}>
      <div className="about-copy">
        <p>{fa ? "تاریخ این نسخه: ۲۹ نوامبر ۲۰۲۶" : "Version date: November 29, 2026"}</p>
        <section><h2>{fa ? "۱. اطلاعات حساب" : "1. Account information"}</h2><p>{fa ? "وقتی اتصال حساب فعال باشد، ایمیل و اطلاعات احراز هویت برای ورود و بازیابی حساب در Supabase پردازش می‌شوند. نام کاربری، کشور و بازهٔ سنی انتخابی نیز آنجا ذخیره می‌شوند. کشور و بازهٔ سنی اختیاری‌اند و در نمای عمومی پروفایل نمایش داده نمی‌شوند." : "When account services are configured, Supabase processes your email and authentication information for sign-in and account recovery. Your username and optional country and age range are also stored there. Country and age range are not exposed in the public profile."}</p></section>
        <section><h2>{fa ? "۲. محتوای عمومی و رأی‌ها" : "2. Public content and votes"}</h2><p>{fa ? "نام کاربری و محتوای مجله، همراه با زمان انتشار و مجموع رأی‌ها، عمومی هستند. رأی هر کاربر برای اجرای محدودیت یک رأی و محاسبهٔ امتیاز به حساب او متصل می‌شود. ایمیل در نوشته‌های مجله نمایش داده نمی‌شود." : "Usernames and journal posts, including publication time and vote totals, are public. Individual votes are associated with your account to enforce one vote per user and calculate scores. Journal posts do not display your email."}</p></section>
        <section><h2>{fa ? "۳. پروژه‌ها و رسانه‌های محلی" : "3. Local projects and media"}</h2><p>{fa ? "ادیتور محلی فایل‌های انتخاب‌شده و اطلاعات پروژه را در مرورگر همین دستگاه، از جمله IndexedDB، نگه می‌دارد. این فایل‌ها برای تدوین یا خروجی گرفتن به Supabase فرستاده نمی‌شوند. ذخیرهٔ مرورگر جای نسخهٔ پشتیبان را نمی‌گیرد و پاک‌کردن داده‌های سایت می‌تواند پروژه‌های محلی را حذف کند." : "The local editor keeps selected files and project information in this device’s browser, including IndexedDB. These files are not sent to Supabase for editing or export. Browser storage is not a backup; clearing site data can delete local projects."}</p></section>
        <section><h2>{fa ? "۴. کوکی و تنظیم زبان" : "4. Cookies and language preference"}</h2><p>{fa ? "برای نگه‌داشتن نشست ورود از کوکی‌های حساب استفاده می‌شود. زبان انتخابی در حافظهٔ محلی مرورگر ذخیره می‌شود. پاک‌کردن این داده‌ها می‌تواند باعث خروج از حساب یا بازگشت زبان به فارسی شود." : "Account cookies maintain your signed-in session. Your chosen language is stored in the browser’s local storage. Clearing these values may sign you out or reset the language to Persian."}</p></section>
        <section><h2>{fa ? "۵. منابع بیرونی" : "5. External resources"}</h2><p>{fa ? "بعضی تصاویر سایت از Unsplash و قلم‌ها از Google Fonts بارگیری می‌شوند. هنگام دریافت این منابع، مرورگر مستقیماً به سرویس مربوط متصل می‌شود و اطلاعات معمول درخواست شبکه، از جمله نشانی IP، برای آن سرویس قابل مشاهده است." : "Some site images load from Unsplash and fonts load from Google Fonts. Your browser contacts these services directly, making normal network request information, including your IP address, visible to them."}</p></section>
        <section><h2>{fa ? "۶. کنترل داده‌ها در نسخهٔ فعلی" : "6. Data controls in this version"}</h2><p>{fa ? "می‌توانی اطلاعات اختیاری پروفایل و نوشته‌های خودت را از حساب مدیریت کنی. پاک‌کردن داده‌های مرورگر فقط داده‌های محلی را حذف می‌کند و حساب یا نوشته‌های ذخیره‌شده در Supabase را حذف نمی‌کند. حذف کامل حساب هنوز در رابط این نسخه ارائه نشده است." : "You can manage optional profile information and your own posts from your account. Clearing browser data removes local data, not your Supabase account or published posts. Full account deletion is not yet available in this version’s interface."}</p></section>
        <Link className="arrow-link" href="/terms">{fa ? "خواندن شرایط استفاده" : "Read the terms of use"}<span aria-hidden="true">↗</span></Link>
      </div>
    </article>
  </>;
}
