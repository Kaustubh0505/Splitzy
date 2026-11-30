"use client";
import { createContext, useLayoutEffect, useRef } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
export const DialogOpenContext = createContext(true);

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const previousFocus = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof document !== "undefined")
    previousFocus.current = document.activeElement as HTMLElement;
  wasOpen.current = open;
  // Radix keeps the panel mounted for its CSS exit. Retain the last open
  // contents so the panel doesn't collapse when the caller clears its modal.
  const lastOpen = useRef({ title, description, wide, children });
  useLayoutEffect(() => {
    if (open) lastOpen.current = { title, description, wide, children };
  }, [open, title, description, wide, children]);
  const panel = open
    ? { title, description, wide, children }
    : lastOpen.current;
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content
          className={cn("dialog-content", panel.wide && "dialog-wide")}
          inert={!open}
          onCloseAutoFocus={(e) => {
            if (wasOpen.current) {
              e.preventDefault();
              return;
            }
            lastOpen.current = {
              title: "",
              description: undefined,
              wide: false,
              children: null,
            };
            const previous = previousFocus.current;
            const visible =
              previous?.isConnected &&
              !previous.closest("[inert]") &&
              previous.getClientRects().length;
            const target = visible
              ? previous
              : document
                    .querySelector<HTMLElement>(
                      '[aria-label="Open navigation"]',
                    )
                    ?.getClientRects().length
                ? document.querySelector<HTMLElement>(
                    '[aria-label="Open navigation"]',
                  )
                : document.querySelector<HTMLElement>("[data-dialog-return]");
            if (target) {
              e.preventDefault();
              target.focus();
            }
          }}
        >
          <header className="dialog-header">
            <div>
              <DialogPrimitive.Title>{panel.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description>
                {panel.description ?? "Review the details below."}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              className="button button-ghost button-icon"
              aria-label="Close dialog"
            >
              <X size={20} />
            </DialogPrimitive.Close>
          </header>
          <DialogOpenContext.Provider value={open}>
            {panel.children}
          </DialogOpenContext.Provider>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
