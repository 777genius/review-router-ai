"use client";
import {
  createContext,
  cloneElement,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Button } from "@reviewrouter/ui";
import {
  FolderPlus,
  FolderMinus,
  MoreHorizontal,
  Pencil,
  RefreshCw,
} from "lucide-react";

export const accountMenuItemClass =
  "w-full justify-start rounded-xl px-3 text-left";

const MenuContext = createContext<{
  trigger: React.RefObject<HTMLButtonElement | null>;
  close(): void;
} | null>(null);
const IconActionsContext = createContext(false);
export function AccountIconActions({ children }: { children: ReactNode }) {
  return (
    <IconActionsContext.Provider value>{children}</IconActionsContext.Provider>
  );
}
export function useAccountMenuReturnFocus() {
  return useContext(MenuContext)?.trigger;
}
export function AccountMenuItem({
  children,
  iconAction,
}: {
  iconAction?:
    | { kind: "rename" | "reconnect" | "add" | "remove"; label: string }
    | undefined;
  children: React.ReactElement<{
    children?: ReactNode;
    title?: string;
    className?: string;
    "aria-label"?: string;
    disabled?: boolean;
  }>;
}) {
  const menu = useContext(MenuContext);
  const iconActions = useContext(IconActionsContext);
  if (iconActions && iconAction) {
    const { label, kind } = iconAction;
    const Icon = {
      rename: Pencil,
      reconnect: RefreshCw,
      add: FolderPlus,
      remove: FolderMinus,
    }[kind];
    const control = cloneElement(children, {
      "aria-label": label,
      className: "size-10 min-h-10 rounded-lg p-0",
      children: <Icon aria-hidden="true" className="size-4" />,
    });
    return (
      <Tooltip.Provider delayDuration={180}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            {children.props.disabled ? (
              <span
                tabIndex={0}
                aria-label={`${label}: ${children.props.title ?? "Unavailable"}`}
                className="inline-flex"
              >
                {control}
              </span>
            ) : (
              control
            )}
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              sideOffset={8}
              className="z-[80] rounded-lg border border-cyan-200/20 bg-[var(--rr-surface-menu)] px-3 py-2 text-xs text-slate-200 shadow-lg"
            >
              {children.props.title || label}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
    );
  }
  return menu ? (
    <DropdownMenu.Item
      asChild
      onSelect={(event) => {
        event.preventDefault();
        menu.close();
      }}
    >
      {children}
    </DropdownMenu.Item>
  ) : (
    children
  );
}
export function AccountActionsMenu({
  label,
  children,
  triggerContent,
}: {
  label: string;
  children: ReactNode;
  triggerContent?: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [dialogContainer, setDialogContainer] = useState<HTMLElement | null>(
    null,
  );
  return (
    <MenuContext.Provider value={{ trigger, close: () => setOpen(false) }}>
      <DropdownMenu.Root
        modal={false}
        open={open}
        onOpenChange={(value) => {
          if (value)
            setDialogContainer(
              trigger.current?.closest<HTMLElement>('[role="dialog"]') ?? null,
            );
          setOpen(value);
        }}
      >
        <Tooltip.Provider delayDuration={180}>
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <DropdownMenu.Trigger asChild>
                <Button
                  ref={trigger}
                  variant="ghost"
                  size="sm"
                  aria-label={triggerContent ? label : `Actions for ${label}`}
                >
                  {triggerContent ?? (
                    <MoreHorizontal aria-hidden="true" className="size-4" />
                  )}
                </Button>
              </DropdownMenu.Trigger>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                sideOffset={8}
                className="z-[80] rounded-lg border border-cyan-200/20 bg-[var(--rr-surface-menu)] px-3 py-2 text-xs text-slate-200 shadow-lg"
              >
                {triggerContent ? label : `Actions for ${label}`}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </Tooltip.Provider>
        <DropdownMenu.Portal
          container={dialogContainer ?? undefined}
          forceMount
        >
          <DropdownMenu.Content
            forceMount
            hidden={!open}
            onInteractOutside={(event) => {
              // Content stays mounted to preserve the action dialogs. Focusing
              // its own trigger during pointerdown must not dismiss the menu.
              const target = event.detail.originalEvent.target;
              if (target instanceof Node && trigger.current?.contains(target))
                event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              if (document.querySelector('[role="dialog"]'))
                event.preventDefault();
            }}
            align="end"
            {...(dialogContainer
              ? { collisionBoundary: dialogContainer, collisionPadding: 8 }
              : {})}
            sideOffset={8}
            className={`${dialogContainer ? "z-[70]" : "z-50"} data-[state=closed]:!hidden grid min-w-56 max-w-[min(20rem,calc(100vw-2rem))] gap-1 rounded-xl border border-cyan-200/20 bg-[var(--rr-surface-menu)] p-2 text-cyan-50 shadow-lg shadow-black/40`}
          >
            {children}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </MenuContext.Provider>
  );
}
