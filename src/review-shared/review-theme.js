import fs from "node:fs";
export const REVIEW_THEME = fs.readFileSync(new URL("./review-theme.css", import.meta.url), "utf8");
export const REVIEW_THEME_SCRIPT = "<script>(()=>{const root=document.documentElement;const set=theme=>{root.dataset.theme=theme===\"dark\"?\"dark\":\"light\"};set(window.matchMedia?.(\"(prefers-color-scheme: dark)\")?.matches?\"dark\":\"light\");addEventListener(\"message\",event=>{if(event.source===window.parent&&event.data?.type===\"hr:theme\")set(event.data.theme)});})();</script>";
