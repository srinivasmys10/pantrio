// Shared by the root layout (server) and lib/theme.ts (browser). Keep this file free of browser-only code.

import { DEFAULT_PALETTE, PAGE_BACKGROUNDS } from "./palettes";

export const THEME_KEY = "pantrio:theme"; // light / dark / (unset = Auto). Saved per device, survives signing out
export const PALETTE_KEY = "pantrio:palette"; // colour theme id. Unset = Spruce

/**
 * Runs in <head> before the page is drawn, so a saved mode or colour theme never flashes the wrong colours.
 * Plain ES5 on purpose: it runs before any app code loads.
 */
export const themeScript = `(function(){try{
var bgs=${JSON.stringify(PAGE_BACKGROUNDS)};
var p=localStorage.getItem(${JSON.stringify(THEME_KEY)});
var c=localStorage.getItem(${JSON.stringify(PALETTE_KEY)});
if(!Object.prototype.hasOwnProperty.call(bgs,c))c=${JSON.stringify(DEFAULT_PALETTE)};
var d=p==="dark"||(p!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);
var r=document.documentElement;
r.classList.toggle("dark",d);
r.style.colorScheme=d?"dark":"light";
if(c!==${JSON.stringify(DEFAULT_PALETTE)})r.setAttribute("data-palette",c);
document.addEventListener("DOMContentLoaded",function(){
var m=document.querySelectorAll('meta[name="theme-color"]');
for(var i=0;i<m.length;i++)m[i].setAttribute("content",bgs[c][d?"dark":"light"]);
});
}catch(e){}})();`;
