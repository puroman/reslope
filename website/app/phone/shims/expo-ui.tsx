import React, { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useState, type ReactNode } from "react";
import {
  Hash,
  User,
  AlertCircle,
  AlertTriangle,
  ArrowDownCircle,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpCircle,
  BadgeCheck,
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CloudOff,
  Download,
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  FileText,
  FileX,
  Folder,
  FolderMinus,
  Globe,
  Heart,
  History,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LayoutGrid,
  ListFilter,
  LockOpen,
  MailOpen,
  MessageCircle,
  MessageSquarePlus,
  Package,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  Share2,
  SmilePlus,
  Trash2,
  Users,
  X,
  type LucideIcon, SlidersHorizontal, Maximize2, Minimize2, Rows2, List
} from "lucide-react";

/** Maps every SF Symbol and Material Symbol used by apps/mobile/src/parts/icons.ts to crisp Lucide glyphs. */
const SYMBOL_MAP: Record<string, { Icon: LucideIcon; fill?: boolean }> = {
  // SF Symbols (iOS)
  plus: { Icon: Plus },
  "square.grid.2x2": { Icon: LayoutGrid },
  "chevron.left": { Icon: ChevronLeft },
  globe: { Icon: Globe },
  checkmark: { Icon: Check },
  "chevron.up.chevron.down": { Icon: ChevronsUpDown },
  xmark: { Icon: X },
  "square.stack.3d.up": { Icon: Layers },
  "plus.bubble": { Icon: MessageSquarePlus },
  bubble: { Icon: MessageCircle },
  trash: { Icon: Trash2 },
  "doc.text": { Icon: FileText },
  pencil: { Icon: Pencil },
  "face.smiling": { Icon: SmilePlus },
  shippingbox: { Icon: Package },
  "arrow.up.right.square": { Icon: ExternalLink },
  "line.3.horizontal.decrease": { Icon: ListFilter },
  folder: { Icon: Folder },
  "folder.badge.minus": { Icon: FolderMinus },
  "chevron.forward": { Icon: ChevronRight },
  "clock.arrow.circlepath": { Icon: History },
  "arrow.down.circle.fill": { Icon: ArrowDownCircle },
  key: { Icon: KeyRound },
  heart: { Icon: Heart },
  "heart.fill": { Icon: Heart, fill: true },
  "text.page.slash": { Icon: FileX },
  ellipsis: { Icon: Ellipsis },
  "icloud.slash": { Icon: CloudOff },
  bell: { Icon: Bell },
  "bell.badge": { Icon: BellRing },
  "checkmark.seal": { Icon: BadgeCheck },
  "arrow.down.to.line": { Icon: ArrowDownToLine },
  "arrow.down.circle.badge.xmark": { Icon: Download },
  "iphone.slash": { Icon: Download },
  "chevron.down": { Icon: ChevronDown },
  "arrow.up.circle": { Icon: ArrowUpCircle },
  photo: { Icon: ImageIcon },
  "person.2": { Icon: Users },
  person: { Icon: User },
  number: { Icon: Hash },
  tag: { Icon: Hash },
  pin: { Icon: Pin },
  "pin.slash": { Icon: PinOff },
  "exclamationmark.circle": { Icon: AlertCircle },
  "envelope.open": { Icon: MailOpen },
  magnifyingglass: { Icon: Search },
  "arrow.up": { Icon: ArrowUp },
  gearshape: { Icon: Settings },
  "server.rack": { Icon: Server },
  "square.and.arrow.up": { Icon: Share2 },
  "arrow.triangle.2.circlepath": { Icon: RefreshCw },
  "lock.open": { Icon: LockOpen },
  "exclamationmark.triangle": { Icon: AlertTriangle },
  "slider.horizontal.3": { Icon: SlidersHorizontal },
  "arrow.up.left.and.arrow.down.right": { Icon: Maximize2 },
  "arrow.down.right.and.arrow.up.left": { Icon: Minimize2 },
  "rectangle.grid.1x2": { Icon: Rows2 },
  "list.bullet": { Icon: List },
  // Material Symbols (Android)
  add: { Icon: Plus },
  grid_view: { Icon: LayoutGrid },
  arrow_back: { Icon: ChevronLeft },
  language: { Icon: Globe },
  check: { Icon: Check },
  arrow_drop_down: { Icon: ChevronDown },
  close: { Icon: X },
  layers: { Icon: Layers },
  add_comment: { Icon: MessageSquarePlus },
  chat_bubble: { Icon: MessageCircle },
  delete: { Icon: Trash2 },
  description: { Icon: FileText },
  edit: { Icon: Pencil },
  add_reaction: { Icon: SmilePlus },
  package_2: { Icon: Package },
  open_in_new: { Icon: ExternalLink },
  filter_list: { Icon: ListFilter },
  folder_off: { Icon: FolderMinus },
  chevron_right: { Icon: ChevronRight },
  history: { Icon: History },
  offline_pin: { Icon: ArrowDownCircle },
  favorite: { Icon: Heart },
  heart_check: { Icon: Heart, fill: true },
  scan_delete: { Icon: FileX },
  more_horiz: { Icon: Ellipsis },
  more_vert: { Icon: EllipsisVertical },
  cloud_off: { Icon: CloudOff },
  notifications: { Icon: Bell },
  notifications_unread: { Icon: BellRing },
  verified: { Icon: BadgeCheck },
  download: { Icon: ArrowDownToLine },
  file_download_off: { Icon: Download },
  arrow_circle_up: { Icon: ArrowUpCircle },
  image: { Icon: ImageIcon },
  group: { Icon: Users },
  keep: { Icon: Pin },
  keep_off: { Icon: PinOff },
  error: { Icon: AlertCircle },
  mark_email_read: { Icon: MailOpen },
  search: { Icon: Search },
  arrow_upward: { Icon: ArrowUp },
  settings: { Icon: Settings },
  dns: { Icon: Server },
  share: { Icon: Share2 },
  refresh: { Icon: RefreshCw },
  lock_open: { Icon: LockOpen },
  warning: { Icon: AlertTriangle },
};

export function renderGlyph(name: unknown, size = 20, color?: string) {
  const key = typeof name === "string" ? name : (name as any)?.default ?? "";
  if (typeof key === "string" && key.endsWith(".circle.fill") && key.length === 13) {
    return (
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: size,
          height: size,
          borderRadius: 999,
          background: "var(--color-avatar-2)",
          color: "var(--color-on-avatar)",
          fontSize: Math.max(10, Math.round(size * 0.56)),
          fontWeight: 600,
        }}
      >
        {key[0].toUpperCase()}
      </span>
    );
  }
  const entry = SYMBOL_MAP[key] ?? { Icon: FileText };
  const Comp = entry.Icon;
  return <Comp size={size} strokeWidth={1.85} color={color ?? "currentColor"} fill={entry.fill ? (color ?? "currentColor") : "none"} />;
}

// ---------- Modifier helper ----------
function mergeModifiers(modifiers?: any[]): Record<string, any> {
  const out: Record<string, any> = { style: {} };
  if (!Array.isArray(modifiers)) return out;
  for (const mod of modifiers) {
    if (!mod || typeof mod !== "object") continue;
    if (mod.style) Object.assign(out.style, mod.style);
    for (const [k, v] of Object.entries(mod)) {
      if (k !== "style") out[k] = v;
    }
  }
  return out;
}

// ---------- @expo/ui core ----------
export const Host = ({ children, style, colorScheme, pointerEvents }: any) => (
  <div
    data-host-scheme={colorScheme}
    data-theme={colorScheme || undefined}
    style={{
      display: "flex",
      flexDirection: "column",
      minWidth: 0,
      ...(pointerEvents ? { pointerEvents } : {}),
      ...(Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style),
    }}
  >
    {children}
  </div>
);

export const RNHostView = ({ children, matchContents }: any) => (
  <div style={{ display: "flex", flexDirection: "column", flex: matchContents ? undefined : 1, minHeight: 0, minWidth: 0, width: "100%" }}>
    {children}
  </div>
);

export const Text = ({ children, textStyle, style, color, modifiers, maxLines, overflow }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <span
      style={{
        display: "inline-block",
        color: color ?? textStyle?.color ?? style?.color,
        fontSize: textStyle?.fontSize ?? style?.fontSize,
        lineHeight: textStyle?.lineHeight ? `${textStyle.lineHeight}px` : style?.lineHeight ? `${style.lineHeight}px` : undefined,
        fontWeight: textStyle?.fontWeight ?? style?.fontWeight,
        ...(maxLines === 1 ? { whiteSpace: "nowrap", overflow: "hidden", textOverflow: overflow ?? "ellipsis" } : {}),
        ...m.style,
      }}
    >
      {children}
    </span>
  );
};

export const Icon = Object.assign(
  ({ name, systemName, size = 22, color, accessibilityLabel }: any) => (
    <span aria-label={accessibilityLabel} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: size, height: size, color, flexShrink: 0 }}>
      {renderGlyph(name ?? systemName, size, color)}
    </span>
  ),
  {
    select: ({ ios, android }: { ios?: string; android?: any }) => {
      // On web both map cleanly through SYMBOL_MAP!
      if (typeof ios === "string") return ios;
      return typeof android === "string" ? android : "doc.text";
    },
  },
);

// Material FieldGroup + ListItem (used by groups.android.tsx)
export const ListItem = ({ colors, modifiers, leading, supportingText, trailing, children }: any) => {
  const m = mergeModifiers(modifiers);
  const clickable = typeof m.onClick === "function";
  const Tag: any = clickable ? "button" : "div";
  return (
    <Tag
      type={clickable ? "button" : undefined}
      onClick={m.onClick}
      aria-label={m["aria-label"]}
      role={m.role}
      aria-checked={m["aria-checked"]}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        width: "100%",
        padding: "13px 16px",
        border: 0,
        textAlign: "left",
        background: colors?.containerColor ?? "var(--color-card)",
        color: "var(--color-foreground)",
        cursor: clickable ? "pointer" : "default",
        fontFamily: "inherit",
        ...m.style,
      }}
    >
      {leading}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        {children}
        {supportingText}
      </div>
      {trailing}
    </Tag>
  );
};

export const FieldGroup = {
  Section: ({ children }: any) => {
    const arr = React.Children.toArray(children);
    const header: ReactNode[] = [];
    const footer: ReactNode[] = [];
    const items: ReactNode[] = [];
    for (const child of arr) {
      if (React.isValidElement(child) && (child.type as any)?.__fgRole === "header") header.push(child);
      else if (React.isValidElement(child) && (child.type as any)?.__fgRole === "footer") footer.push(child);
      else items.push(child);
    }
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {header}
        <div style={{ display: "flex", flexDirection: "column", gap: 2, borderRadius: 20, overflow: "hidden" }}>
          {items}
        </div>
        {footer}
      </div>
    );
  },
  SectionHeader: Object.assign(({ children }: any) => <div style={{ padding: "0 12px 4px" }}>{children}</div>, { __fgRole: "header" }),
  SectionFooter: Object.assign(({ children }: any) => <div style={{ padding: "4px 12px 0" }}>{children}</div>, { __fgRole: "footer" }),
};

// ---------- @expo/ui/community/segmented-control ----------
export const SegmentedControl = ({ values = [], selectedIndex = 0, onChange }: any) => (
  <div
    role="tablist"
    style={{
      display: "flex",
      padding: 3,
      borderRadius: 10,
      background: "var(--color-bg-active)",
      gap: 2,
    }}
  >
    {values.map((label: string, idx: number) => {
      const selected = idx === selectedIndex;
      return (
        <button
          key={label}
          type="button"
          role="tab"
          aria-selected={selected}
          onClick={() => onChange?.({ nativeEvent: { selectedSegmentIndex: idx } })}
          style={{
            flex: 1,
            height: 30,
            border: 0,
            borderRadius: 8,
            background: selected ? "var(--color-card)" : "transparent",
            color: "var(--color-foreground)",
            fontSize: 13,
            fontWeight: selected ? 600 : 500,
            boxShadow: selected ? "var(--shadow-xs)" : "none",
            cursor: "pointer",
            transition: "all 140ms ease",
          }}
        >
          {label}
        </button>
      );
    })}
  </div>
);

// ---------- @expo/ui/swift-ui ----------
const MenuCloseCtx = createContext<(() => void) | null>(null);

export const Form = ({ children, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <div
      style={{
        flex: 1,
        overflowY: "auto",
        background: m.style?.background ?? "var(--color-grouped)",
        padding: "104px 16px 40px",
        display: "flex",
        flexDirection: "column",
        gap: 22,
      }}
    >
      {children}
    </div>
  );
};

export const Section = ({ title, header, footer, children }: any) => {
  const inMenu = useContext(MenuCloseCtx);
  if (inMenu) {
    return (
      <div style={{ display: "flex", flexDirection: "column", borderBottom: "1px solid var(--color-border)", padding: "4px 0" }}>
        {title && <div style={{ padding: "6px 14px 4px", fontSize: 12, color: "var(--color-muted-foreground)", fontWeight: 500 }}>{title}</div>}
        {children}
      </div>
    );
  }
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {(title || header) && (
        <div style={{ padding: "0 16px", fontSize: 13, fontWeight: 500, color: "var(--color-muted-foreground)", textTransform: "uppercase", letterSpacing: "0.02em" }}>
          {header ?? title}
        </div>
      )}
      <div style={{ borderRadius: 22, overflow: "hidden", background: "var(--color-card)", boxShadow: "var(--shadow-xs)" }}>
        {items.map((child, idx) => (
          <div key={idx} style={{ borderTop: idx > 0 ? "1px solid var(--color-border)" : undefined }}>
            {child}
          </div>
        ))}
      </div>
      {footer && <div style={{ padding: "2px 16px 0", fontSize: 13, lineHeight: "18px", color: "var(--color-muted-foreground)" }}>{footer}</div>}
    </div>
  );
};

export const HStack = ({ children, spacing = 8, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        gap: spacing,
        flex: 1,
        width: "100%",
        minWidth: 0,
        ...m.style,
      }}
    >
      {children}
    </div>
  );
};

export const VStack = ({ children, spacing = 4, alignment, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: alignment === "leading" ? "flex-start" : alignment === "trailing" ? "flex-end" : "stretch",
        gap: spacing,
        minWidth: 0,
        ...m.style,
      }}
    >
      {children}
    </div>
  );
};

export const Spacer = ({ modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return <div style={{ flex: m.style?.width ? undefined : 1, ...m.style }} />;
};

export const Image = ({ systemName, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  const size = m.fontSize ?? 18;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", ...m.style }}>
      {renderGlyph(systemName, size, m.style?.color)}
    </span>
  );
};

export const Button = ({ label, systemImage, role, onPress, onClick, modifiers, children }: any) => {
  const m = mergeModifiers(modifiers);
  const closeMenu = useContext(MenuCloseCtx);
  const isDanger = role === "destructive";
  const isGlass = m.buttonStyle === "glass" || m.buttonStyle === "bordered";
  const isCircle = m.buttonBorderShape === "circle";
  const isCapsule = m.buttonBorderShape === "capsule";
  const handle = () => {
    closeMenu?.();
    (onPress ?? onClick)?.();
  };
  if (closeMenu) {
    return (
      <button
        type="button"
        disabled={m.disabled}
        onClick={handle}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          width: "100%",
          padding: "10px 14px",
          border: 0,
          background: "transparent",
          color: isDanger ? "var(--color-destructive)" : "var(--color-foreground)",
          fontSize: 15,
          textAlign: "left",
          cursor: m.disabled ? "default" : "pointer",
          opacity: m.disabled ? 0.4 : 1,
        }}
      >
        <span style={{ display: "flex", flexDirection: "column", gap: 1, flex: 1 }}>{children ?? label}</span>
        {systemImage && renderGlyph(systemImage, 17, isDanger ? "var(--color-destructive)" : "var(--color-text-secondary)")}
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={m.disabled}
      aria-label={m["aria-label"]}
      onClick={handle}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: isCircle || isCapsule ? "center" : "flex-start",
        gap: 8,
        width: isCircle ? 38 : isCapsule ? "auto" : "100%",
        height: isCircle ? 38 : isCapsule ? 36 : undefined,
        padding: isCircle ? 0 : isCapsule ? "0 14px" : "13px 16px",
        border: isGlass ? "1px solid var(--color-border)" : 0,
        borderRadius: isCircle || isCapsule ? 999 : 0,
        background: isGlass ? "var(--color-bg-active)" : (m.listRowBackground ?? "transparent"),
        color: isDanger ? "var(--color-destructive)" : "var(--color-foreground)",
        fontSize: 16,
        fontWeight: isCapsule ? 600 : 500,
        textAlign: "left",
        cursor: m.disabled ? "default" : "pointer",
        opacity: m.disabled ? 0.45 : 1,
        ...m.style,
      }}
    >
      {children ?? label}
    </button>
  );
};

export const Toggle = ({ label, isOn, onIsOnChange, modifiers, children }: any) => {
  const m = mergeModifiers(modifiers);
  const closeMenu = useContext(MenuCloseCtx);
  if (closeMenu) {
    return (
      <button
        type="button"
        onClick={() => { closeMenu(); onIsOnChange?.(!isOn); }}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          width: "100%",
          padding: "10px 14px",
          border: 0,
          background: "transparent",
          color: "var(--color-foreground)",
          fontSize: 15,
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        <span style={{ width: 18, display: "inline-flex" }}>{isOn && <Check size={16} />}</span>
        <span style={{ display: "flex", flexDirection: "column", flex: 1 }}>{children ?? label}</span>
      </button>
    );
  }
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: "11px 16px",
        background: m.listRowBackground ?? "transparent",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 2, flex: 1 }}>{children ?? label}</div>
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(isOn)}
        onClick={() => onIsOnChange?.(!isOn)}
        style={{
          position: "relative",
          width: 48,
          height: 28,
          borderRadius: 999,
          border: 0,
          background: isOn ? "var(--system-green)" : "var(--color-bg-active)",
          cursor: "pointer",
          transition: "background 160ms ease",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 2,
            left: isOn ? 22 : 2,
            width: 24,
            height: 24,
            borderRadius: 999,
            background: "var(--color-paper)",
            boxShadow: "0 1px 3px color-mix(in srgb, var(--color-ink) 25%, transparent)",
            transition: "left 160ms ease",
          }}
        />
      </button>
    </div>
  );
};

export const Picker = ({ label, selection = 0, onSelectionChange, modifiers, children }: any) => {
  const m = mergeModifiers(modifiers);
  const closeMenu = useContext(MenuCloseCtx);
  const [open, setOpen] = useState(false);
  const options = React.Children.toArray(children);

  if (closeMenu) {
    return (
      <div style={{ display: "flex", flexDirection: "column" }}>
        {options.map((opt, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => { onSelectionChange?.(idx); closeMenu(); }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 14px",
              border: 0,
              background: "transparent",
              color: "var(--color-foreground)",
              fontSize: 15,
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <span style={{ width: 16, display: "inline-flex" }}>{idx === selection && <Check size={15} />}</span>
            <span>{opt}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          width: "100%",
          padding: "13px 16px",
          border: 0,
          background: m.listRowBackground ?? "transparent",
          color: "var(--color-foreground)",
          cursor: "pointer",
        }}
      >
        <span>{label}</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--color-muted-foreground)", fontSize: 15 }}>
          {options[selection]}
          <ChevronsUpDown size={14} />
        </span>
      </button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 90 }} />
          <div
            style={{
              position: "absolute",
              right: 12,
              top: "calc(100% - 4px)",
              zIndex: 95,
              minWidth: 190,
              borderRadius: 14,
              background: "var(--color-popover)",
              border: "1px solid var(--color-border)",
              boxShadow: "var(--shadow-lg)",
              padding: 4,
            }}
          >
            {options.map((opt, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => { onSelectionChange?.(idx); setOpen(false); }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  padding: "9px 12px",
                  border: 0,
                  borderRadius: 10,
                  background: idx === selection ? "var(--color-bg-active)" : "transparent",
                  color: "var(--color-foreground)",
                  fontSize: 15,
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <span style={{ width: 16, display: "inline-flex" }}>{idx === selection && <Check size={15} />}</span>
                <span>{opt}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export const LabeledContent = ({ label, children, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "13px 16px", background: m.listRowBackground ?? "transparent" }}>
      <span>{label}</span>
      <span>{children}</span>
    </div>
  );
};

export const Menu = ({ label, children, modifiers }: any) => {
  const [open, setOpen] = useState(false);
  const m = mergeModifiers(modifiers);
  const isRow = Boolean(m.listRowBackground);
  return (
    <div style={{ position: "relative", display: isRow ? "block" : "inline-flex", width: isRow ? "100%" : undefined }}>
      <button
        type="button"
        aria-label={m["aria-label"]}
        onClick={() => setOpen(v => !v)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: isRow ? "flex-start" : "center",
          border: 0,
          background: m.listRowBackground ?? "transparent",
          color: "var(--color-foreground)",
          padding: isRow ? "13px 16px" : 0,
          cursor: "pointer",
          width: isRow ? "100%" : undefined,
        }}
      >
        {label}
      </button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 90 }} />
          <div
            style={{
              position: "fixed",
              right: 16,
              top: 100,
              zIndex: 95,
              minWidth: 230,
              maxWidth: "calc(100vw - 32px)",
              borderRadius: 16,
              background: "var(--color-popover)",
              border: "1px solid var(--color-border)",
              boxShadow: "var(--shadow-lg)",
              overflow: "hidden",
            }}
          >
            <MenuCloseCtx.Provider value={() => setOpen(false)}>{children}</MenuCloseCtx.Provider>
          </div>
        </>
      )}
    </div>
  );
};

export const ControlGroup = ({ children }: any) => (
  <div style={{ display: "flex", flexDirection: "row", justifyContent: "space-around", padding: "6px 8px", borderBottom: "1px solid var(--color-border)" }}>
    {children}
  </div>
);

export const BottomSheet = ({ isPresented, onIsPresentedChange, fitToContents, children }: any) => {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (!isPresented) setExpanded(false); }, [isPresented]);
  if (!isPresented) return null;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 85, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
      <div onClick={() => onIsPresentedChange?.(false)} style={{ position: "absolute", inset: 0, background: "color-mix(in srgb, var(--color-ink) 28%, transparent)" }} />
      <div
        role="dialog"
        style={{
          position: "relative",
          zIndex: 1,
          display: "flex",
          flexDirection: "column",
          height: fitToContents ? "auto" : expanded ? "92%" : "64%",
          maxHeight: "92%",
          borderRadius: "24px 24px 0 0",
          background: "var(--color-sheet)",
          color: "var(--color-foreground)",
          boxShadow: "var(--shadow-lg)",
          overflow: "hidden",
        }}
      >
        {!fitToContents && (
          <button
            type="button"
            aria-label={expanded ? "Shrink sheet" : "Expand sheet"}
            onClick={() => setExpanded(v => !v)}
            style={{ alignSelf: "center", padding: "8px 24px 2px", border: 0, background: "transparent", cursor: "pointer" }}
          >
            <span style={{ display: "block", width: 38, height: 4, borderRadius: 99, background: "var(--color-border-strong)" }} />
          </button>
        )}
        <div className={fitToContents ? undefined : "sheet-body"} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>{children}</div>
      </div>
    </div>
  );
};

export const Alert = Object.assign(
  ({ title, isPresented, onIsPresentedChange, children }: any) => {
    if (!isPresented) return null;
    const parts = React.Children.toArray(children);
    const msg = parts.find((c: any) => c?.type?.__alertRole === "msg");
    const acts = parts.find((c: any) => c?.type?.__alertRole === "acts");
    return (
      <div style={{ position: "fixed", inset: 0, zIndex: 95, display: "grid", placeItems: "center", padding: 28, background: "var(--color-scrim)" }}>
        <div role="alertdialog" style={{ width: "100%", maxWidth: 300, borderRadius: 20, background: "var(--color-popover)", color: "var(--color-foreground)", boxShadow: "var(--shadow-lg)", overflow: "hidden", textAlign: "center" }}>
          <div style={{ padding: "20px 18px 16px" }}>
            <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>{title}</div>
            <div style={{ fontSize: 14, color: "var(--color-text-secondary)" }}>{msg}</div>
          </div>
          <div onClick={() => onIsPresentedChange?.(false)} style={{ display: "flex", borderTop: "1px solid var(--color-border)" }}>
            {acts}
          </div>
        </div>
      </div>
    );
  },
  {
    Trigger: () => null,
    Message: Object.assign(({ children }: any) => <>{children}</>, { __alertRole: "msg" }),
    Actions: Object.assign(({ children }: any) => <div style={{ display: "flex", width: "100%" }}>{children}</div>, { __alertRole: "acts" }),
  },
);

export const Overlay = Object.assign(({ children }: any) => <>{children}</>, { Content: ({ children }: any) => <>{children}</> });

// SwiftUI modifiers
export const swiftUiModifiers = {
  accessibilityAddTraits: () => ({}),
  accessibilityElement: () => ({}),
  accessibilityHidden: () => ({}),
  accessibilityHint: (h: string) => ({ "aria-description": h }),
  accessibilityLabel: (l: string) => ({ "aria-label": l }),
  background: (bg: string, shape?: any) => ({ style: { background: bg, ...(shape?.borderRadius ? { borderRadius: shape.borderRadius } : {}) } }),
  buttonBorderShape: (s: string) => ({ buttonBorderShape: s }),
  buttonStyle: (s: string) => ({ buttonStyle: s }),
  contentShape: () => ({}),
  controlSize: () => ({}),
  disabled: (d = true) => ({ disabled: d }),
  font: (opts: any) => ({
    fontSize: opts?.size ?? (opts?.textStyle === "headline" ? 17 : opts?.textStyle === "footnote" ? 13 : 16),
    style: {
      fontSize: opts?.size ?? (opts?.textStyle === "headline" ? 17 : opts?.textStyle === "footnote" ? 13 : 16),
      fontWeight: opts?.weight === "semibold" ? 600 : opts?.weight === "medium" ? 500 : opts?.textStyle === "headline" ? 600 : 400,
    },
  }),
  foregroundStyle: (color: string) => ({ style: { color } }),
  frame: (f: any) => ({
    style: {
      ...(f?.width ? { width: f.width } : {}),
      ...(f?.height ? { height: f.height } : {}),
      ...(f?.minWidth ? { minWidth: f.minWidth } : {}),
      ...(f?.minHeight ? { minHeight: f.minHeight } : {}),
      ...(f?.maxWidth === Infinity ? { width: "100%" } : f?.maxWidth ? { maxWidth: f.maxWidth } : {}),
      ...(f?.maxHeight === Infinity ? { height: "100%" } : f?.maxHeight ? { maxHeight: f.maxHeight } : {}),
    },
  }),
  glassEffect: ({ glass, cornerRadius }: any = {}) => ({
    style: {
      borderRadius: cornerRadius ?? 26,
      background: glass?.tint ?? "color-mix(in oklch, var(--color-card) 82%, transparent)",
      backdropFilter: "saturate(1.6) blur(18px)",
      boxShadow: "0 2px 14px color-mix(in srgb, var(--color-ink) 16%, transparent), inset 0 0 0 1px var(--color-border)",
    },
  }),
  ignoreSafeArea: () => ({}),
  labelStyle: () => ({}),
  lineLimit: (n: number) => (n === 1 ? { style: { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } } : {}),
  listRowBackground: (bg: string) => ({ listRowBackground: bg }),
  listRowInsets: () => ({}),
  menuOrder: () => ({}),
  menuStyle: () => ({}),
  multilineTextAlignment: () => ({}),
  offset: () => ({}),
  padding: (p: any) => ({
    style: typeof p === "number"
      ? { padding: p }
      : {
          paddingTop: p?.top ?? p?.vertical,
          paddingBottom: p?.bottom ?? p?.vertical,
          paddingLeft: p?.leading ?? p?.horizontal,
          paddingRight: p?.trailing ?? p?.horizontal,
        },
  }),
  pickerStyle: () => ({}),
  presentationBackground: (bg: string) => ({ style: { background: bg } }),
  presentationBackgroundInteraction: () => ({}),
  presentationDetents: () => ({}),
  presentationDragIndicator: () => ({}),
  scrollContentBackground: () => ({}),
  scrollEdgeEffectStyle: () => ({}),
  shapes: {
    rectangle: () => ({}),
    capsule: () => ({ borderRadius: 999 }),
    roundedRectangle: ({ cornerRadius }: any = {}) => ({ borderRadius: cornerRadius ?? 12 }),
  },
  tag: () => ({}),
  tint: () => ({}),
};

// ---------- @expo/ui/jetpack-compose ----------
export const Box = ({ children, modifiers, contentAlignment }: any) => {
  const m = mergeModifiers(modifiers);
  const clickable = typeof m.onClick === "function";
  const Tag: any = clickable ? "button" : "div";
  return (
    <Tag
      type={clickable ? "button" : undefined}
      onClick={m.onClick}
      aria-label={m["aria-label"]}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: contentAlignment === "center" ? "center" : undefined,
        justifyContent: contentAlignment === "center" ? "center" : undefined,
        border: 0,
        background: "transparent",
        padding: 0,
        cursor: clickable ? "pointer" : "default",
        ...m.style,
      }}
    >
      {children}
    </Tag>
  );
};

export const Row = ({ children, horizontalArrangement, verticalAlignment, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: verticalAlignment === "center" ? "center" : undefined,
        gap: horizontalArrangement?.spacedBy ?? 0,
        ...m.style,
      }}
    >
      {children}
    </div>
  );
};

export const LazyColumn = ({ children, verticalArrangement, contentPadding, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <div
      style={{
        flex: 1,
        overflowY: "auto",
        display: "flex",
        flexDirection: "column",
        gap: verticalArrangement?.spacedBy ?? 16,
        paddingTop: contentPadding?.top ?? 8,
        paddingBottom: contentPadding?.bottom ?? 24,
        paddingLeft: contentPadding?.start ?? 16,
        paddingRight: contentPadding?.end ?? 16,
        background: "var(--color-grouped)",
        ...m.style,
      }}
    >
      {children}
    </div>
  );
};

export const Switch = ({ value }: { value?: boolean }) => (
  <span
    style={{
      position: "relative",
      display: "inline-block",
      width: 48,
      height: 28,
      borderRadius: 999,
      background: value ? "var(--color-primary)" : "var(--color-bg-active)",
      border: value ? "2px solid var(--color-primary)" : "2px solid var(--color-muted-foreground)",
      transition: "all 150ms ease",
      flexShrink: 0,
    }}
  >
    <span
      style={{
        position: "absolute",
        top: value ? 2 : 4,
        left: value ? 22 : 4,
        width: value ? 20 : 16,
        height: value ? 20 : 16,
        borderRadius: 999,
        background: value ? "var(--color-primary-foreground)" : "var(--color-muted-foreground)",
        transition: "all 150ms ease",
      }}
    />
  </span>
);

export const IconButton = ({ onClick, children }: any) => (
  <button type="button" onClick={onClick} style={{ width: 44, height: 44, borderRadius: 999, border: 0, background: "transparent", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "var(--color-foreground)" }}>
    {children}
  </button>
);
export const FilledIconButton = IconButton;
export const TextButton = ({ onClick, colors, children, modifiers }: any) => {
  const m = mergeModifiers(modifiers);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={m["aria-label"]}
      style={{
        border: 0,
        background: "transparent",
        color: colors?.contentColor ?? "var(--color-accent-text)",
        padding: "8px 14px",
        borderRadius: 999,
        fontWeight: 500,
        fontSize: 15,
        cursor: "pointer",
        ...m.style,
      }}
    >
      {children}
    </button>
  );
};

export const DropdownMenuPopup = ({ expanded, onDismissRequest, children }: any) => {
  if (!expanded) return null;
  return (
    <>
      <div onClick={onDismissRequest} style={{ position: "fixed", inset: 0, zIndex: 90 }} />
      <div
        role="menu"
        style={{
          position: "fixed",
          right: 16,
          top: 92,
          zIndex: 95,
          minWidth: 224,
          maxWidth: "calc(100vw - 32px)",
          display: "flex",
          flexDirection: "column",
          gap: 3,
        }}
      >
        {children}
      </div>
    </>
  );
};

export const DropdownMenuGroup = ({ containerColor, children }: any) => (
  <div style={{ borderRadius: 16, background: containerColor ?? "var(--color-tone)", boxShadow: "var(--shadow-lg)", overflow: "hidden", padding: "4px 0" }}>
    {children}
  </div>
);

function renderMenuEntry({ onClick, enabled = true, selected, colors, children }: any) {
  const parts = React.Children.toArray(children);
  const leading = parts.find((c: any) => c?.type?.__miRole === (selected ? "selectedIcon" : "icon")) ?? parts.find((c: any) => c?.type?.__miRole === "icon");
  const text = parts.find((c: any) => c?.type?.__miRole === "text");
  const sub = parts.find((c: any) => c?.type?.__miRole === "sub");
  return (
    <button
      type="button"
      disabled={!enabled}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        width: "100%",
        padding: "11px 16px",
        border: 0,
        background: selected ? (colors?.selectedContainerColor ?? "var(--color-bg-active)") : "transparent",
        color: "var(--color-foreground)",
        textAlign: "left",
        cursor: enabled ? "pointer" : "default",
      }}
    >
      {leading}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
        {text}
        {sub}
      </div>
    </button>
  );
}

const miSlots = {
  Text: Object.assign(({ children }: any) => <>{children}</>, { __miRole: "text" }),
  SupportingText: Object.assign(({ children }: any) => <>{children}</>, { __miRole: "sub" }),
  LeadingIcon: Object.assign(({ children }: any) => <span style={{ display: "inline-flex", alignItems: "center" }}>{children}</span>, { __miRole: "icon" }),
  SelectedLeadingIcon: Object.assign(({ children }: any) => <span style={{ display: "inline-flex", alignItems: "center" }}>{children}</span>, { __miRole: "selectedIcon" }),
};

export const DropdownMenuItem = Object.assign(renderMenuEntry, miSlots);
export const SelectableDropdownMenuItem = Object.assign(renderMenuEntry, miSlots);

export const ModalBottomSheet = forwardRef<any, any>(function ModalBottomSheet({ onDismissRequest, containerColor, children }, ref) {
  useImperativeHandle(ref, () => ({ hide: async () => {} }), []);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 85, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
      <div onClick={onDismissRequest} style={{ position: "absolute", inset: 0, background: "color-mix(in srgb, var(--color-ink) 32%, transparent)" }} />
      <div
        role="dialog"
        style={{
          position: "relative",
          zIndex: 1,
          display: "flex",
          flexDirection: "column",
          maxHeight: "92%",
          borderRadius: "28px 28px 0 0",
          background: containerColor ?? "var(--color-sheet)",
          color: "var(--color-foreground)",
          boxShadow: "var(--shadow-lg)",
          overflow: "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
});

export const AlertDialog = Object.assign(
  ({ onDismissRequest, children }: any) => {
    const parts = React.Children.toArray(children);
    const title = parts.find((c: any) => c?.type?.__adRole === "title");
    const body = parts.find((c: any) => c?.type?.__adRole === "body");
    const dismiss = parts.find((c: any) => c?.type?.__adRole === "dismiss");
    const confirm = parts.find((c: any) => c?.type?.__adRole === "confirm");
    return (
      <div onClick={e => { if (e.target === e.currentTarget) onDismissRequest?.(); }} style={{ position: "fixed", inset: 0, zIndex: 95, display: "grid", placeItems: "center", padding: 24, background: "var(--color-scrim)" }}>
        <div role="alertdialog" style={{ width: "100%", maxWidth: 320, borderRadius: 28, background: "var(--color-tone)", color: "var(--color-foreground)", padding: 24, boxShadow: "var(--shadow-lg)" }}>
          <div style={{ fontSize: 22, fontWeight: 500, marginBottom: 12 }}>{title}</div>
          <div style={{ fontSize: 15, color: "var(--color-text-secondary)", marginBottom: 20 }}>{body}</div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>{dismiss}{confirm}</div>
        </div>
      </div>
    );
  },
  {
    Title: Object.assign(({ children }: any) => <>{children}</>, { __adRole: "title" }),
    Text: Object.assign(({ children }: any) => <>{children}</>, { __adRole: "body" }),
    DismissButton: Object.assign(({ children }: any) => <>{children}</>, { __adRole: "dismiss" }),
    ConfirmButton: Object.assign(({ children }: any) => <>{children}</>, { __adRole: "confirm" }),
  },
);

export const SnackbarHost = forwardRef<any, any>(function SnackbarHost({ children }, ref) {
  const [snack, setSnack] = useState<{ message: string; actionLabel?: string; resolve: (r: string) => void } | null>(null);
  useImperativeHandle(ref, () => ({
    showSnackbar: (opts: { message: string; actionLabel?: string; duration?: string }) =>
      new Promise<string>(resolve => {
        setSnack({ message: opts.message, actionLabel: opts.actionLabel, resolve });
        if (opts.duration !== "indefinite") {
          setTimeout(() => {
            setSnack(prev => {
              if (prev?.resolve === resolve) { resolve("dismissed"); return null; }
              return prev;
            });
          }, 3500);
        }
      }),
  }), []);
  if (!snack) return null;
  return (
    <div style={{ margin: "0 16px 14px", padding: "12px 16px", borderRadius: 12, background: "var(--color-tooltip)", color: "var(--color-on-tooltip)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, boxShadow: "var(--shadow-md)", fontSize: 14 }}>
      <span>{snack.message}</span>
      {snack.actionLabel && (
        <button type="button" onClick={() => { snack.resolve("actionPerformed"); setSnack(null); }} style={{ border: 0, background: "transparent", color: "var(--color-brand)", fontWeight: 600, cursor: "pointer" }}>
          {snack.actionLabel}
        </button>
      )}
      {children && null}
    </div>
  );
});

export const Snackbar = () => null;
export const BackHandler = () => null;
export const Badge = ({ children }: any) => <>{children}</>;
export const BadgedBox = Object.assign(({ children }: any) => <>{children}</>, { Badge });
export const HorizontalFloatingToolbar = ({ children }: any) => <div style={{ display: "flex", gap: 6 }}>{children}</div>;
export const Shape = { RoundedCorner: () => ({}) };

export const composeModifiers = {
  animateContentSize: () => ({}),
  fillMaxHeight: (fraction = 1) => ({ style: { height: `${Math.round(Math.min(fraction, 0.92) * 100)}vh`, display: "flex", flexDirection: "column" } }),
  fillMaxSize: () => ({ style: { flex: 1, width: "100%", height: "100%" } }),
  fillMaxWidth: () => ({ style: { width: "100%" } }),
  height: (h: number) => ({ style: { height: h } }),
  width: (w: any) => ({ style: typeof w === "number" ? { width: w } : {} }),
  size: (w: number, h?: number) => ({ style: { width: w, height: h ?? w } }),
  padding: (s: number, t = s, e = s, b = t) => ({ style: { padding: `${t}px ${e}px ${b}px ${s}px` } }),
  clickable: (onClick: () => void) => ({ onClick }),
  toggleable: (on: boolean, onClick: () => void, opts?: any) => ({ onClick, "aria-checked": on, role: opts?.role }),
  background: (bg: string) => ({ style: { background: bg } }),
  clip: (s: any) => ({ style: { borderRadius: s === "circle" ? 999 : 12, overflow: "hidden" } }),
  weight: (w: number) => ({ style: { flex: w } }),
  verticalScroll: () => ({ style: { overflowY: "auto" } }),
  testID: (id: string) => ({ "data-testid": id }),
  semantics: ({ contentDescription, role, heading }: any = {}) => ({ "aria-label": contentDescription, role: heading ? "heading" : role }),
  IntrinsicSize: { Max: "max-content", Min: "min-content" },
  Shapes: { Circle: "circle" },
};
