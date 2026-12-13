import type { CSSProperties } from "react";

export function EditorIcon({ name, style }: { name: "upload" | "play" | "pause" | "cut" | "trash" | "undo" | "redo" | "download" | "film" | "plus" | "back" | "next" | "save"; style?: CSSProperties }) {
  const paths = {
    upload: <><path d="M12 16V3m-5 5 5-5 5 5"/><path d="M4 15v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/></>,
    play: <path d="m9 5 11 7-11 7z"/>,
    pause: <><path d="M8 5v14M16 5v14"/></>,
    cut: <><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8.2 8.2 12 12M8.2 15.8 20 4"/></>,
    trash: <><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></>,
    undo: <><path d="m8 4-5 5 5 5M3 9h10a7 7 0 0 1 7 7v4"/></>,
    redo: <><path d="m16 4 5 5-5 5m5-5H11a7 7 0 0 0-7 7v4"/></>,
    download: <><path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/></>,
    film: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4m10 0h4M3 16h4m10 0h4M7 12h10"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    back: <path d="m14 5-7 7 7 7"/>,
    next: <path d="m10 5 7 7-7 7"/>,
    save: <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></>,
  };
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={style}>{paths[name]}</svg>;
}
