"use client";

import Link from "next/link";
import { useLocale } from "@/components/locale-provider";

export default function TermsPage() {
  const { locale } = useLocale();
  const fa = locale === "fa";

  return <>
    <section className="page-hero">
      <span className="eyebrow">{fa ? "نماکات / نسخهٔ آزمایشی" : "NAMACUT / BETA"}</span>
      <h1>{fa ? "شرایط استفاده" : "Terms of use"}</h1>
      <p>{fa ? "پیش از ساخت حساب یا کار با نماکات، این توضیح کوتاه دربارهٔ نسخهٔ آزمایشی را بخوان." : "Read these beta terms before creating an account or working with NamaCut."}</p>
    </section>
    <article className="content-wrap" style={{ maxWidth: 860 }}>
      <div className="about-copy">
        <p>{fa ? "تاریخ این نسخه: ۲۹ نوامبر ۲۰۲۶" : "Version date: November 29, 2026"}</p>
        <section><h2>{fa ? "۱. وضعیت نسخهٔ آزمایشی" : "1. Beta availability"}</h2><p>{fa ? "نماکات در حال توسعه است. قابلیت‌ها ممکن است تغییر کنند یا موقتاً در دسترس نباشند. برای کار مهم، همیشه نسخهٔ اصلی فایل‌ها و یک خروجی یا نسخهٔ پشتیبان مستقل نگه دار." : "NamaCut is in development. Features may change or become temporarily unavailable. For important work, keep your original files and an independent export or backup."}</p></section>
        <section><h2>{fa ? "۲. حساب و استفادهٔ مسئولانه" : "2. Accounts and responsible use"}</h2><p>{fa ? "اطلاعات ورودت را در اختیار دیگران نگذار و فقط محتوایی را بارگذاری یا منتشر کن که حق استفاده از آن را داری. از انتشار اطلاعات خصوصی دیگران، آزار، هرزنامه و تلاش برای دسترسی بدون اجازه به حساب‌ها یا سامانه خودداری کن." : "Keep your sign-in details private and only use or publish content you have permission to use. Do not expose other people’s private information, harass others, send spam, or attempt unauthorized access to accounts or systems."}</p></section>
        <section><h2>{fa ? "۳. نوشته‌های عمومی" : "3. Public community posts"}</h2><p>{fa ? "نام کاربری و نوشته‌هایی که در مجله منتشر می‌کنی برای بازدیدکنندگان قابل مشاهده‌اند. اطلاعات حساس یا فایل محرمانه را در یک نوشتهٔ عمومی قرار نده. مدیریت نوشته‌های خودت از بخش پروفایل انجام می‌شود." : "Your username and posts published in the journal are visible to visitors. Do not include sensitive information or confidential material in a public post. You can manage your own posts from your profile."}</p></section>
        <section><h2>{fa ? "۴. فایل‌های تدوین و ذخیرهٔ محلی" : "4. Editing files and local storage"}</h2><p>{fa ? "رسانه‌ها و پروژه‌های ادیتور محلی در مرورگر همین دستگاه نگهداری می‌شوند و همگام‌سازی ابری ندارند. پاک‌کردن داده‌های سایت، استفاده از حالت خصوصی یا تغییر دستگاه می‌تواند دسترسی به آن‌ها را از بین ببرد. پیش از بستن پروژه از فایل‌های لازم نسخهٔ مستقل نگه دار." : "Local editor media and projects are kept in this device’s browser and do not have cloud synchronization. Clearing site data, using private browsing, or changing devices can remove access. Keep independent copies of the files you need before closing a project."}</p></section>
        <section><h2>{fa ? "۵. حریم خصوصی" : "5. Privacy"}</h2><p>{fa ? <>نحوهٔ استفاده از اطلاعات حساب و داده‌های مرورگر در <Link href="/privacy">اطلاعیهٔ حریم خصوصی</Link> توضیح داده شده است. این متن وضعیت فعلی نسخهٔ آزمایشی را بیان می‌کند و با تغییر قابلیت‌ها به‌روزرسانی خواهد شد.</> : <>The <Link href="/privacy">privacy notice</Link> explains how account and browser data are used. These terms describe the current beta and will be updated as features change.</>}</p></section>
        <Link className="arrow-link" href="/register">{fa ? "بازگشت به ساخت حساب" : "Back to registration"}<span aria-hidden="true">↗</span></Link>
      </div>
    </article>
  </>;
}
