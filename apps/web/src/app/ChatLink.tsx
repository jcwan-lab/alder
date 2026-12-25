import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, type LinkProps } from "react-router-dom";
import { Pencil, Trash2 } from "lucide-react";
import { useDesk } from "./Workspace";
import { chatTitle, hasSavedMessages, titleLimit } from "../core/preview/recentChats";
import type { Chat } from "../core/preview/workspace";
import { DeleteChatDialog } from "../features/workspaces/DeleteDialogs";

export type Point = { x: number; y: number };

// Keep the menu attached to the conversation ID, even if a new turn reorders the list.
export function ChatLink({ chat, ...props }: LinkProps & { chat?: Chat }) {
  const { say } = useDesk();
  const link = useRef<HTMLAnchorElement>(null);
  const [action, setAction] = useState<Point | "rename" | "delete">();
  if (!chat) return <Link {...props} />;
  const sending = chat.turns.some((t) => t.phase === "sending");
  function close() {
    setAction(undefined);
    link.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <Link
        {...props}
        ref={link}
        aria-haspopup="menu"
        onContextMenu={(event) => {
          event.preventDefault();
          setAction({ x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          setAction({ x: rect.left + 12, y: rect.bottom });
        }}
      />
      {action === "delete" && <DeleteChatDialog chat={chat} close={close} />}
      {action && action !== "delete" &&
        createPortal(
          action === "rename" ? (
            <RenameDialog chat={chat} close={close} />
          ) : (
            <ActionMenu
              point={action}
              label={say("Chat actions", "会话操作")}
              close={close}
              dismiss={() => setAction(undefined)}
            >
              <button role="menuitem" onClick={() => setAction("rename")}>
                <Pencil size={15} />
                {say("Rename", "重命名")}
              </button>
              <button
                role="menuitem"
                className="delete-project"
                disabled={sending}
                onClick={() => setAction("delete")}
              >
                <Trash2 size={15} />
                {say("Delete chat", "删除会话")}
              </button>
            </ActionMenu>
          ),
          document.body,
        )}
    </>
  );
}

export function ActionMenu({
  point,
  label,
  close,
  dismiss,
  children,
}: {
  point: Point;
  label: string;
  close: () => void;
  dismiss: () => void;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = menu.current!;
    node.style.left = Math.max(6, Math.min(point.x, window.innerWidth - node.offsetWidth - 6)) + "px";
    node.style.top = Math.max(6, Math.min(point.y, window.innerHeight - node.offsetHeight - 6)) + "px";
    (node.querySelector<HTMLButtonElement>("button:enabled") ?? node).focus({ preventScroll: true });
  }, [point]);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (e.target instanceof Node && !menu.current?.contains(e.target)) dismiss();
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [dismiss]);
  return (
    <div
      className="chat-menu"
      tabIndex={-1}
      role="menu"
      ref={menu}
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else if (e.key === "Tab") dismiss();
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const options = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
          );
          const current = options.findIndex((b) => b === e.target);
          options[
            (current + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length
          ]?.focus();
        }
      }}
    >
      {children}
    </div>
  );
}

function RenameDialog({ chat, close }: { chat: Chat; close: () => void }) {
  const { say, label, reports, renameChat } = useDesk();
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(() => label(chat.title));
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const title = chatTitle(value);
  const heading = say("Rename chat", "重命名会话");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector("input")?.select();
    return () => node.close();
  }, []);
  async function save() {
    if (!title || pending) return;
    if (title === label(chat.title)) return close();
    setPending(true);
    setFailed(false);
    try {
      await renameChat(chat.id, title);
      close();
    } catch {
      setPending(false);
      setFailed(true);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog rename-chat"
      aria-label={heading}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2>{heading}</h2>
        <label className="profile-field">
          {say("Chat name", "会话名称")}
          <input
            type="text"
            autoComplete="off"
            readOnly={pending}
            placeholder={say("Enter a new name", "输入新名称")}
            aria-invalid={!title}
            aria-describedby="rename-hint"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setFailed(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.nativeEvent.isComposing) e.preventDefault();
            }}
          />
        </label>
        <small id="rename-hint" role={!title || failed ? "alert" : undefined}>
          {failed
            ? say("Could not save the name. Try again.", "名称保存失败，请重试。")
            : !title
              ? say(
                  `Use 1–${titleLimit} characters on one line.`,
                  `请输入 1 至 ${titleLimit} 个字符，不能只输入空格或换行。`,
                )
              : hasSavedMessages(chat, reports)
                ? say("The new name will be saved on this device.", "新名称将保存在本机。")
                : say("The new name lasts only for this window.", "新名称仅在当前窗口有效。")}
        </small>
        <div className="row">
          <button type="button" className="subtle" disabled={pending} onClick={close}>
            {say("Cancel", "取消")}
          </button>
          <button type="submit" className="primary" disabled={!title || pending}>
            {pending ? say("Saving…", "保存中…") : say("Save", "保存")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
