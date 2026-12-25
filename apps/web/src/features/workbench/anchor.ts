import { useEffect, useRef } from "react";

// Use the top layer to clear the scroll containers in projects and chats.
export function useComposerMenu(align: "left" | "right") {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const panel = dialog.current;
    const close = () => panel?.close();
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, []);
  function show() {
    const button = trigger.current;
    const panel = dialog.current;
    if (!button || !panel) return;
    const box = button.getBoundingClientRect();
    const above = box.top - 18;
    const below = window.innerHeight - box.bottom - 18;
    const up = above >= below;
    panel.style.bottom = up ? window.innerHeight - box.top + 8 + "px" : "auto";
    panel.style.top = up ? "auto" : box.bottom + 8 + "px";
    panel.style.maxHeight = Math.max(above, below) + "px";
    panel.showModal();
    const left = align === "left" ? box.left : box.right - panel.offsetWidth;
    panel.style.left = Math.max(10, Math.min(left, window.innerWidth - panel.offsetWidth - 10)) + "px";
    panel.scrollTop = 0;
  }
  return { trigger, dialog, show };
}
