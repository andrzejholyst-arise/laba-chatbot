"use client";

import { useEffect } from "react";

// Sekcje z data-reveal wchodzą przy przewijaniu. Bez JS i przy ograniczonych
// animacjach wszystko jest od razu widoczne: ukrycie włącza dopiero ten skrypt.
export default function Reveal() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const items = [...document.querySelectorAll<HTMLElement>("[data-reveal]")];
    // Elementy już widoczne na ekranie nie są chowane, żeby nic nie mignęło.
    const fold = window.innerHeight;
    items.forEach(item => { if (item.getBoundingClientRect().top > fold * 0.92) item.dataset.wait = ""; });
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        delete (entry.target as HTMLElement).dataset.wait;
        observer.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.12 });
    items.forEach(item => { if ("wait" in item.dataset) observer.observe(item); });
    return () => { observer.disconnect(); items.forEach(item => delete item.dataset.wait); };
  }, []);
  return null;
}
