"use client";

import Link from "next/link";
import Image from "next/image";
import { useLocale } from "@/components/locale-provider";

const heroImage = "https://images.unsplash.com/photo-1695429994385-fab50c7744b3?auto=format&fit=crop&w=1800&q=88";
const stills = [
  "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=900&q=82",
  "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=900&q=82",
  "https://images.unsplash.com/photo-1500534623283-312aade485b7?auto=format&fit=crop&w=900&q=82",
];

export default function HomePage() {
  const { locale } = useLocale();
  const fa = locale === "fa";
  return (
    <>
      <section className="hero-section">
        <div className="hero-glow hero-glow-one" /><div className="hero-glow hero-glow-two" />
        <div className="hero-copy">
          <div className="hero-kicker"><span className="live-dot" />{fa ? "برای آدم‌هایی که با تصویر فکر می‌کنند" : "For the ones who think in pictures"}</div>
          <h1>{fa ? <>قصه‌ات را<br /><span className="gradient-text">قاب بگیر.</span></> : <>Make room<br />for your <span className="gradient-text">story.</span></>}</h1>
          <p className="hero-description">{fa ? "از اولین برداشت تا آخرین رنگ. نماکات جایی‌ست که ایده‌هایت به ویدیوهایی تبدیل می‌شوند که آدم‌ها تا آخر تماشا می‌کنند." : "From the first take to the final grade. NamaCut is where your ideas become the videos people stay to watch."}</p>
          <div className="hero-actions"><Link className="button button-primary" href="/workspace">{fa ? "شروع تدوین رایگان" : "Start editing for free"}<span aria-hidden="true">↗</span></Link><Link className="text-link" href="/about"><span className="play-icon">▷</span>{fa ? "نماکات را کشف کن" : "Discover NamaCut"}</Link></div>
          <div className="hero-social-proof"><div className="avatar-stack"><span>م</span><span>ر</span><span>آ</span><span>+</span></div><span>{fa ? "برای قصه‌هایی که هنوز ساخته نشده‌اند." : "For stories still waiting to be made."}</span></div>
        </div>
        <div className="hero-visual" aria-label={fa ? "پیش‌نمایش میز تدوین نماکات" : "NamaCut editing workspace preview"}>
          <div className="hero-frame"><Image src={heroImage} alt={fa ? "تدوین‌گر در فضای کاری تاریک و سینمایی" : "An editor working in a cinematic dark studio"} fill sizes="(max-width: 760px) 92vw, 54vw" priority unoptimized />
            <div className="frame-vignette" />
            <div className="frame-topline"><span className="frame-label"><i />{fa ? "پیش‌نمایش فضای کار" : "WORKSPACE PREVIEW"}</span><span className="frame-time">00:48:12:08</span></div>
            <div className="frame-bottom"><span className="frame-caption">{fa ? "یک قصه، چندین جهان." : "One story. A thousand worlds."}</span><span className="sound-mark">♫</span></div>
          </div>
          <div className="floating-note floating-note-top"><span className="note-icon">✦</span><span><b>{fa ? "رنگ، با حس خودت" : "Color, your way"}</b><small>{fa ? "قاب‌ها را زنده کن" : "Bring every frame to life"}</small></span></div>
          <div className="floating-note floating-note-bottom"><span className="note-wave">▂▅▃▆▂▇</span><span><b>{fa ? "موج صدا آماده‌ست" : "Sound is in sync"}</b><small>{fa ? "ریتمی که قصه می‌خواهد" : "A rhythm that moves your story"}</small></span></div>
          <div className="hero-side-label">NAMACUT / 001</div>
        </div>
        <div className="hero-scroll"><span>{fa ? "کمی پایین‌تر" : "A little further"}</span><i /></div>
      </section>

      <section className="intro-section section-pad">
        <div className="section-label"><span>01</span>{fa ? "یک استودیو، یک داستان" : "ONE STUDIO, ONE STORY"}</div>
        <div className="intro-grid"><h2>{fa ? <>همه‌چیز برای<br />ساختن <em>یک حس.</em></> : <>Everything to<br />make them <em>feel.</em></>}</h2><div className="intro-copy"><p>{fa ? "ابزارهای تو باید پشت قصه‌ات بایستند، نه سر راهش. نماکات برای تدوین، طراحی و جان‌دادن به تصویر ساخته می‌شود — کنار هم، در یک فضای روشن و آرام." : "Your tools should serve the story, never get in its way. NamaCut starts with local editing and is growing toward design and motion in one considered creative space."}</p><Link className="arrow-link" href="/about">{fa ? "آشنایی با نماکات" : "Meet NamaCut"}<span>↗</span></Link></div></div>
        <div className="feature-grid">
          <article className="feature-card feature-card-dark"><div className="feature-symbol symbol-timeline"><span /><span /><span /><span /></div><span className="feature-index">01 / EDIT</span><h3>{fa ? "تدوین، با ریتم تو" : "Editing, in your rhythm"}</h3><p>{fa ? "ایده‌هایت را روی یک تایم‌لاین روان بچین. برای ویدیوهای بلند، کوتاه و هر چیزی میان این دو." : "Shape your ideas on a timeline that flows. For long-form, short-form, and everything between."}</p><span className="feature-arrow">↗</span></article>
          <article className="feature-card feature-card-image" style={{ backgroundImage: `linear-gradient(180deg,rgba(17,19,27,.08),rgba(13,14,19,.95)),url(${stills[0]})` }}><span className="feature-index">02 / COLOR · {fa ? "به‌زودی" : "COMING SOON"}</span><span className="feature-spark">✳</span><h3>{fa ? "رنگی که امضای توست" : "A grade that feels like you"}</h3><p>{fa ? "فضای احساسی قصه را با رنگ پیدا کن. از حس نرم صبح تا درخشش یک شب بلند." : "Find the feeling of a scene through color. From a soft morning to the glow of a long night."}</p><span className="feature-arrow">↗</span></article>
          <article className="feature-card feature-card-lilac"><div className="feature-symbol symbol-motion"><span>✦</span><i /><b /><em /></div><span className="feature-index">03 / MOTION · {fa ? "به‌زودی" : "COMING SOON"}</span><h3>{fa ? "حرکت، با معنا" : "Motion with meaning"}</h3><p>{fa ? "عنوان‌ها، ترنزیشن‌ها و جزئیات گرافیکی را طوری اضافه کن که بخشی از روایت باشند." : "Add titles, transitions, and graphic details that feel like part of the story."}</p><span className="feature-arrow">↗</span></article>
        </div>
      </section>

      <section className="showcase-section">
        <div className="showcase-copy"><div className="section-label"><span>02</span>{fa ? "قصه‌ات، هر جا که هستی" : "YOUR STORY, WHEREVER IT IS"}</div><h2>{fa ? <>یک ایده<br />از هر <em>زاویه.</em></> : <>One idea.<br />Every <em>angle.</em></>}</h2><p>{fa ? "از حال‌وهوای یک مستند تا انرژی یک ریلز. با ابزارهایی کار کن که برای شکل‌های مختلف روایت، دستت را باز می‌گذارند." : "From the mood of a documentary to the energy of a reel. Find the tools to tell your story in the shape it deserves."}</p><div className="format-list"><div><span className="format-icon">▰</span><span><b>{fa ? "فیلم و یوتیوب" : "Film & YouTube"}</b><small>{fa ? "برای قصه‌های طولانی و عمیق" : "For the long and layered stories"}</small></span><span className="format-ratio">16:9</span></div><div><span className="format-icon format-icon-tall">▯</span><span><b>{fa ? "ریلز و ویدیوهای کوتاه" : "Reels & short-form"}</b><small>{fa ? "برای لحظه‌هایی که می‌مانند" : "For moments that stay with you"}</small></span><span className="format-ratio">9:16</span></div></div><Link className="button button-dark" href="/register">{fa ? "شروع روایت" : "Start creating"}<span>↗</span></Link></div>
        <div className="showcase-collage"><div className="collage-main"><Image src={stills[1]} alt={fa ? "نمای کوهستان در نور طلایی" : "Mountain scene in warm golden light"} fill sizes="(max-width: 760px) 70vw, 44vw" unoptimized /><span className="collage-chip">{fa ? "فیلم‌برداری / ۰۱" : "SHOT / 01"}</span></div><div className="collage-small"><Image src={stills[2]} alt={fa ? "چشم‌انداز سینمایی طبیعت" : "Cinematic landscape"} fill sizes="(max-width: 760px) 42vw, 25vw" unoptimized /><span className="collage-play">▷</span></div><div className="collage-caption"><span className="caption-dot" />{fa ? "قاب‌های واقعی، قصه‌های واقعی." : "Real frames. Real stories."}</div><div className="collage-orbit">N<span>•</span>C</div></div>
      </section>

      <section className="community-section section-pad">
        <div className="community-visual"><div className="community-photo"><Image src="https://images.unsplash.com/photo-1531058020387-3be344556be6?auto=format&fit=crop&w=1000&q=84" alt={fa ? "یک رویداد خلاق برای فیلم‌سازها" : "A creative gathering for filmmakers"} fill sizes="(max-width: 760px) 75vw, 36vw" unoptimized /><div className="photo-stamp">NC<br />COMMUNITY</div></div><div className="community-bubble"><span>“</span><p>{fa ? "گاهی یک نکتهٔ کوچک، مسیر تمام تدوین را عوض می‌کند." : "Sometimes one small tip changes the whole edit."}</p><small>— {fa ? "از یکی از سازنده‌ها" : "from a fellow maker"}</small></div></div>
        <div className="community-copy"><div className="section-label"><span>03</span>{fa ? "یادگیری و الهام" : "LEARN & INSPIRE"}</div><h2>{fa ? <>به قصه‌های<br /><em>هم‌مسیر.</em></> : <>Find your<br /><em>people.</em></>}</h2><p>{fa ? "در مجلهٔ نماکات، تجربه‌ها و ایده‌ها را با هم ردوبدل می‌کنیم؛ چون پشت هر قاب خوب، یک جامعهٔ کنجکاو ایستاده." : "In the NamaCut journal, we trade ideas and hard-won lessons. Every great frame can start with a curious community."}</p><Link className="arrow-link" href="/blog">{fa ? "رفتن به مجلهٔ سازندگان" : "Explore the creator journal"}<span>↗</span></Link><div className="community-tags"><span>{fa ? "تدوین" : "EDITING"}</span><span>{fa ? "رنگ" : "COLOR"}</span><span>{fa ? "روایت" : "STORYTELLING"}</span></div></div>
      </section>

      <section className="closing-cta"><div className="cta-orb" /><span className="eyebrow">{fa ? "فریم اول، همین‌جاست" : "YOUR FIRST FRAME STARTS HERE"}</span><h2>{fa ? <>بیا قصه‌ای<br /><em>بسازیم.</em></> : <>Let’s make<br /><em>something.</em></>}</h2><Link className="button button-primary" href="/register">{fa ? "شروع رایگان" : "Get started for free"}<span>↗</span></Link><p>{fa ? "رایگان شروع کن. هر وقت آماده بودی، ادامه بده." : "Start for free. Pick up whenever you're ready."}</p></section>
    </>
  );
}
