import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

declare const __MOBILE_PLATFORM__: "ios" | "android";
const OS: "ios" | "android" = typeof __MOBILE_PLATFORM__ !== "undefined" ? __MOBILE_PLATFORM__ : "ios";
const Version = OS === "ios" ? "26.0" : 35;

export const Platform = {
  OS,
  Version,
  isTV: false,
  isTesting: false,
  select<T>(specifics: { ios?: T; android?: T; web?: T; default?: T }): T | undefined {
    if (OS in specifics) return specifics[OS];
    return "default" in specifics ? specifics.default : specifics.web;
  },
};

function flattenStyle(input: unknown): Record<string, any> {
  if (!input) return {};
  if (!Array.isArray(input)) return typeof input === "object" ? (input as Record<string, any>) : {};
  const out: Record<string, any> = {};
  for (const item of input) {
    if (!item) continue;
    Object.assign(out, flattenStyle(item));
  }
  return out;
}

function rnStyleToCss(input: unknown, extra?: CSSProperties): CSSProperties | undefined {
  const flat = flattenStyle(input);
  const keys = Object.keys(flat);
  if (keys.length === 0 && !extra) return undefined;
  const css: Record<string, any> = {};
  for (const k of keys) {
    const v = flat[k];
    if (v === undefined || v === null) continue;
    if (k === "paddingHorizontal") { css.paddingLeft = v; css.paddingRight = v; }
    else if (k === "paddingVertical") { css.paddingTop = v; css.paddingBottom = v; }
    else if (k === "paddingStart") { css.paddingInlineStart = v; }
    else if (k === "paddingEnd") { css.paddingInlineEnd = v; }
    else if (k === "marginHorizontal") { css.marginLeft = v; css.marginRight = v; }
    else if (k === "marginVertical") { css.marginTop = v; css.marginBottom = v; }
    else if (k === "marginStart") { css.marginInlineStart = v; }
    else if (k === "marginEnd") { css.marginInlineEnd = v; }
    else if (k === "borderCurve" || k === "includeFontPadding" || k === "textAlignVertical" || k === "tintColor" || k === "resizeMode") {
      // RN-only props
    }
    else if (k === "shadowColor" || k === "shadowOffset" || k === "shadowOpacity" || k === "shadowRadius" || k === "elevation") {
      // handled below
    }
    else if (k === "transform" && Array.isArray(v)) {
      css.transform = v
        .map((step: Record<string, any>) =>
          Object.entries(step)
            .map(([tk, tv]) => {
              if (typeof tv === "number" && (tk.startsWith("translate") || tk === "perspective")) return `${tk}(${tv}px)`;
              return `${tk}(${tv})`;
            })
            .join(" "),
        )
        .join(" ");
    } else if (k === "lineHeight" && typeof v === "number") {
      css.lineHeight = `${v}px`;
    } else if (k === "flex" && typeof v === "number") {
      css.flex = v === 0 ? "0 0 auto" : `${v} 1 0%`;
    } else {
      css[k] = v;
    }
  }
  if (flat.elevation || flat.shadowOpacity) {
    const r = Number(flat.shadowRadius ?? (flat.elevation ? flat.elevation * 2 : 6));
    const y = Number(flat.shadowOffset?.height ?? Math.round(r / 2));
    const op = Number(flat.shadowOpacity ?? 0.14);
    css.boxShadow = `0 ${y}px ${r * 2}px color-mix(in srgb, var(--color-ink) ${op * 100}%, transparent)`;
  }
  if (extra) Object.assign(css, extra);
  return css;
}

function pointerStyle(pointerEvents?: string): CSSProperties | undefined {
  if (!pointerEvents || pointerEvents === "auto") return undefined;
  if (pointerEvents === "none" || pointerEvents === "box-none") return { pointerEvents: "none" };
  return undefined;
}

/** In React Native, a press goes through a "box-none" layer and still meets what is on it. In CSS "none" counts for everything inside: phone.css gives it back to the layer's own children. */
export const through = (pointerEvents?: string) => pointerEvents === "box-none" ? { "data-through": "" } : undefined;

function useMeasureLayout(onLayout: ((e: any) => void) | undefined) {
  const innerRef = useRef<HTMLElement | null>(null);
  const onLayoutRef = useRef(onLayout);
  onLayoutRef.current = onLayout;
  const lastRef = useRef("");
  const hasOnLayout = Boolean(onLayout);
  useLayoutEffect(() => {
    if (!hasOnLayout || !innerRef.current) return;
    const report = () => {
      const el = innerRef.current;
      if (!el || !onLayoutRef.current) return;
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width || window.innerWidth);
      const h = Math.round(r.height || window.innerHeight);
      const key = `${w}x${h}`;
      if (key === lastRef.current) return;
      lastRef.current = key;
      onLayoutRef.current({ nativeEvent: { layout: { x: r.left, y: r.top, width: w, height: h } } });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(innerRef.current);
    return () => ro.disconnect();
  }, [hasOnLayout]);
  return innerRef;
}

export const View = forwardRef<any, any>(function View(
  {
    className,
    style,
    onLayout,
    pointerEvents,
    accessibilityLabel,
    accessibilityRole,
    accessibilityHint: _ah,
    accessibilityState: _as,
    accessibilityElementsHidden: _aeh,
    importantForAccessibility: _ifa,
    accessible: _acc,
    onAccessibilityEscape: _oae,
    collapsable: _c,
    testID,
    children,
    ...rest
  },
  ref,
) {
  const innerRef = useMeasureLayout(onLayout);
  const setRef = (node: any) => {
    innerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as any).current = node;
  };
  return (
    <div
      ref={setRef}
      data-testid={testID}
      aria-label={accessibilityLabel}
      role={accessibilityRole === "header" ? "heading" : undefined}
      className={className ? `rn-view ${className}` : "rn-view"}
      style={rnStyleToCss(style, pointerStyle(pointerEvents))}
      {...through(pointerEvents)}
      {...rest}
    >
      {children}
    </div>
  );
});

export const Text = forwardRef<any, any>(function Text(
  {
    className,
    style,
    numberOfLines,
    ellipsizeMode: _em,
    selectable,
    maxFontSizeMultiplier: _m,
    allowFontScaling: _a,
    accessibilityLabel,
    accessibilityRole,
    accessibilityHint: _ah,
    accessible: _acc,
    testID,
    onPress,
    children,
    ...rest
  },
  ref,
) {
  const clamp: CSSProperties | undefined =
    numberOfLines === 1
      ? { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      : numberOfLines && numberOfLines > 1
        ? { display: "-webkit-box", WebkitLineClamp: numberOfLines, WebkitBoxOrient: "vertical", overflow: "hidden" }
        : undefined;
  const extra: CSSProperties | undefined = {
    ...(clamp ?? {}),
    ...(selectable ? { userSelect: "text" } : {}),
    ...(onPress ? { cursor: "pointer" } : {}),
  };
  return (
    <span
      ref={ref}
      data-testid={testID}
      aria-label={accessibilityLabel}
      role={accessibilityRole === "header" ? "heading" : undefined}
      onClick={onPress}
      className={className ? `rn-text ${className}` : "rn-text"}
      style={rnStyleToCss(style, Object.keys(extra).length ? extra : undefined)}
      {...rest}
    >
      {children}
    </span>
  );
});

export const Pressable = forwardRef<any, any>(function Pressable(
  {
    className,
    style,
    disabled,
    onPress,
    onLongPress,
    onPressIn,
    onPressOut,
    onContextMenu,
    onLayout,
    pointerEvents,
    accessibilityLabel,
    accessibilityRole,
    accessibilityHint: _ah,
    accessibilityState,
    accessibilityActions: _aa,
    onAccessibilityAction: _oa,
    android_ripple: _r,
    hitSlop: _h,
    testID,
    children,
    ...rest
  },
  ref,
) {
  const [pressed, setPressed] = useState(false);
  const innerRef = useMeasureLayout(onLayout);
  const setRef = (node: any) => {
    innerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as any).current = node;
  };
  const resolvedStyle = typeof style === "function" ? style({ pressed }) : style;
  const resolvedChildren = typeof children === "function" ? children({ pressed }) : children;
  return (
    <div
      ref={setRef}
      role={accessibilityRole === "button" ? "button" : undefined}
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || accessibilityState?.disabled || undefined}
      aria-selected={accessibilityState?.selected}
      aria-checked={accessibilityState?.checked}
      aria-label={accessibilityLabel}
      data-testid={testID}
      className={className ? `rn-pressable ${className}` : "rn-pressable"}
      style={rnStyleToCss(resolvedStyle, {
        ...(pointerStyle(pointerEvents) ?? {}),
        ...(disabled ? { opacity: 0.45, pointerEvents: "none" } : {}),
        ...(pressed ? { opacity: 0.72 } : {}),
      })}
      onPointerDown={e => {
        if (disabled) return;
        setPressed(true);
        onPressIn?.(e);
      }}
      onPointerUp={e => {
        setPressed(false);
        onPressOut?.(e);
      }}
      onPointerLeave={() => setPressed(false)}
      onClick={e => {
        if (disabled) return;
        onPress?.(e);
      }}
      onContextMenu={e => {
        if (onContextMenu) onContextMenu(e);
        else if (onLongPress) {
          e.preventDefault();
          onLongPress(e);
        }
      }}
      onKeyDown={e => {
        if (!disabled && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onPress?.(e);
        }
      }}
      {...rest}
    >
      {resolvedChildren}
    </div>
  );
});

export const ScrollView = forwardRef<any, any>(function ScrollView(
  {
    className,
    contentContainerClassName,
    style,
    contentContainerStyle,
    horizontal,
    pagingEnabled,
    scrollEnabled = true,
    onLayout,
    onScroll,
    onMomentumScrollEnd,
    contentInsetAdjustmentBehavior,
    automaticallyAdjustKeyboardInsets: _k1,
    alwaysBounceVertical: _b,
    keyboardDismissMode: _k,
    keyboardShouldPersistTaps: _kt,
    nestedScrollEnabled: _n,
    decelerationRate: _d,
    scrollEventThrottle: _st,
    showsHorizontalScrollIndicator: _sh,
    showsVerticalScrollIndicator: _sv,
    refreshControl: _rc,
    scrollIndicatorInsets: _sii,
    testID,
    children,
    ...rest
  },
  ref,
) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useMeasureLayout(onLayout);
  const setNode = (node: HTMLDivElement | null) => {
    elRef.current = node;
    measureRef.current = node;
  };
  useImperativeHandle(ref, () => ({
    scrollTo: ({ x = 0, y = 0, animated = true }: { x?: number; y?: number; animated?: boolean }) => {
      elRef.current?.scrollTo({ left: x, top: y, behavior: animated ? "smooth" : "auto" });
    },
    scrollToOffset: ({ offset = 0, animated = true }: { offset?: number; animated?: boolean }) => {
      elRef.current?.scrollTo({ top: offset, behavior: animated ? "smooth" : "auto" });
    },
  }), []);

  // On iOS, automatic content inset adjustment keeps scrollable pages clear of the translucent header + Dynamic Island
  const autoInsetTop = OS === "ios" && contentInsetAdjustmentBehavior === "automatic" && !horizontal ? 106 : 0;
  const contentFlat = flattenStyle(contentContainerStyle);
  const adjustedContentStyle = autoInsetTop
    ? [contentContainerStyle, { paddingTop: Number(contentFlat.paddingTop ?? 0) + autoInsetTop }]
    : contentContainerStyle;

  return (
    <div
      ref={setNode}
      data-testid={testID}
      className={`${horizontal ? "rn-scroll-h" : "rn-scroll"} ${className ?? ""}`}
      style={rnStyleToCss(style, {
        ...(horizontal && pagingEnabled ? { scrollSnapType: "x mandatory" } : {}),
        ...(!scrollEnabled ? { overflow: "hidden" } : {}),
      })}
      onScroll={e => {
        const t = e.currentTarget;
        const synthetic = {
          nativeEvent: {
            contentOffset: { x: t.scrollLeft, y: t.scrollTop },
            contentSize: { width: t.scrollWidth, height: t.scrollHeight },
            layoutMeasurement: { width: t.clientWidth, height: t.clientHeight },
          },
        };
        onScroll?.(synthetic);
        if (pagingEnabled && onMomentumScrollEnd) onMomentumScrollEnd(synthetic);
      }}
      {...rest}
    >
      <div
        className={`rn-view rn-scroll-content ${horizontal ? "flex-row" : ""} ${contentContainerClassName ?? ""}`}
        style={rnStyleToCss(adjustedContentStyle, horizontal ? { flexDirection: "row" } : undefined)}
      >
        {children}
      </div>
    </div>
  );
});

export const TextInput = forwardRef<any, any>(function TextInput(
  {
    className,
    style,
    value,
    defaultValue,
    placeholder,
    placeholderTextColor,
    multiline,
    editable = true,
    secureTextEntry,
    autoFocus,
    onChangeText,
    onSubmitEditing,
    onFocus,
    onBlur,
    placeholderTextColorClassName: _p,
    cursorColorClassName: _c,
    selectionColorClassName: _s,
    selectionHandleColorClassName: _sh,
    autoCapitalize: _ac,
    autoCorrect: _acr,
    keyboardType: _kt,
    returnKeyType: _rk,
    submitBehavior: _sb,
    clearButtonMode: _cbm,
    accessibilityLabel,
    testID,
    ...rest
  },
  ref,
) {
  const commonProps = {
    ref,
    value,
    defaultValue,
    placeholder,
    disabled: !editable,
    autoFocus,
    "aria-label": accessibilityLabel,
    "data-testid": testID,
    className: className ? `rn-input ${className}` : "rn-input",
    style: rnStyleToCss(style, placeholderTextColor ? ({ "--placeholder-color": placeholderTextColor } as any) : undefined),
    onChange: (e: any) => onChangeText?.(e.target.value),
    onFocus,
    onBlur,
    onKeyDown: (e: any) => {
      if (e.key === "Enter" && !multiline && onSubmitEditing) {
        onSubmitEditing({ nativeEvent: { text: e.currentTarget?.value ?? value ?? "" } });
      }
      rest.onKeyDown?.(e);
    },
  };
  if (multiline) return <textarea {...commonProps} rows={rest.numberOfLines ?? 3} />;
  return <input type={secureTextEntry ? "password" : "text"} {...commonProps} />;
});

export const Image = forwardRef<any, any>(function Image(
  { className, style, source, onError, onLoad, resizeMode, resizeMethod: _rm, fadeDuration: _fd, accessibilityLabel, ...props },
  ref,
) {
  let uri = typeof source === "string" ? source : source?.uri;
  if (typeof uri === "string" && uri.startsWith("file:///previews/")) {
    uri = "./" + uri.slice("file:///".length);
  }
  if (!uri) return <View ref={ref} className={className} style={style} />;
  return (
    <img
      ref={ref}
      src={uri}
      alt={accessibilityLabel ?? ""}
      draggable={false}
      onError={onError}
      onLoad={onLoad}
      className={className}
      style={rnStyleToCss(style, {
        display: "block",
        objectFit: resizeMode === "contain" ? "contain" : "cover",
      })}
      {...props}
    />
  );
});

export const FlatList = forwardRef<any, any>(function FlatList(
  {
    data = [],
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListFooterComponent,
    ListEmptyComponent,
    ItemSeparatorComponent,
    horizontal,
    numColumns = 1,
    columnWrapperStyle,
    columnWrapperClassName,
    className,
    contentContainerClassName,
    style,
    contentContainerStyle,
    onEndReached,
    onEndReachedThreshold: _t,
    refreshControl: _rc,
    showsHorizontalScrollIndicator: _sh,
    showsVerticalScrollIndicator: _sv,
    initialNumToRender: _in,
    windowSize: _ws,
    removeClippedSubviews: _rcs,
    ...props
  },
  ref,
) {
  const renderPart = (Part: any) => (typeof Part === "function" ? <Part /> : Part ?? null);
  const items = Array.isArray(data) ? data : [];

  const rows: any[] = [];
  if (numColumns > 1 && !horizontal) {
    for (let i = 0; i < items.length; i += numColumns) {
      const slice = items.slice(i, i + numColumns);
      if (i > 0 && ItemSeparatorComponent) rows.push(<ItemSeparatorComponent key={`sep-${i}`} />);
      rows.push(
        <View key={`row-${i}`} className={`flex-row ${columnWrapperClassName ?? ""}`} style={columnWrapperStyle}>
          {slice.map((item, c) => (
            <View key={keyExtractor ? keyExtractor(item, i + c) : i + c} style={{ flex: 1 }}>
              {renderItem({ item, index: i + c })}
            </View>
          ))}
          {slice.length < numColumns &&
            Array.from({ length: numColumns - slice.length }).map((_, k) => <View key={`pad-${k}`} style={{ flex: 1 }} />)}
        </View>,
      );
    }
  } else {
    items.forEach((item, index) => {
      if (index > 0 && ItemSeparatorComponent) rows.push(<ItemSeparatorComponent key={`sep-${index}`} />);
      rows.push(
        <React.Fragment key={keyExtractor ? keyExtractor(item, index) : index}>
          {renderItem({ item, index })}
        </React.Fragment>,
      );
    });
  }

  return (
    <ScrollView
      ref={ref}
      horizontal={horizontal}
      className={className}
      contentContainerClassName={contentContainerClassName}
      style={style}
      contentContainerStyle={contentContainerStyle}
      onScroll={(e: any) => {
        props.onScroll?.(e);
        if (onEndReached) {
          const t = e.nativeEvent;
          if (t && t.contentOffset.y + t.layoutMeasurement.height >= t.contentSize.height - 60) onEndReached();
        }
      }}
      {...props}
    >
      {renderPart(ListHeaderComponent)}
      {items.length === 0 ? renderPart(ListEmptyComponent) : rows}
      {renderPart(ListFooterComponent)}
    </ScrollView>
  );
});

export const ActivityIndicator = ({ color, size, colorClassName: _c, className }: any) => (
  <span
    className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className ?? ""}`}
    style={{ width: size === "large" ? 28 : 18, height: size === "large" ? 28 : 18, color: color ?? "var(--color-muted-foreground)" }}
  />
);

export const RefreshControl = () => null;
export const StatusBar = () => null;

export const Modal = ({ visible, transparent, onRequestClose, children }: any) => {
  useEffect(() => {
    if (!visible || !onRequestClose) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onRequestClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, onRequestClose]);
  if (!visible) return null;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 80, background: transparent ? "transparent" : "var(--color-background)", display: "flex", flexDirection: "column" }}>
      {children}
    </div>
  );
};

export function useWindowDimensions() {
  const [dims, setDims] = useState(() => ({ width: window.innerWidth || 393, height: window.innerHeight || 760, scale: window.devicePixelRatio || 2, fontScale: 1 }));
  useEffect(() => {
    const update = () => setDims({ width: window.innerWidth || 393, height: window.innerHeight || 760, scale: window.devicePixelRatio || 2, fontScale: 1 });
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return dims;
}

export function useColorScheme(): "light" | "dark" {
  const read = (): "light" | "dark" => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  const [scheme, setScheme] = useState<"light" | "dark">(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setScheme(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return scheme;
}

const backHandlers: Array<() => boolean> = [];
export const BackHandler = {
  exitApp() {},
  addEventListener(_event: string, fn: () => boolean) {
    backHandlers.push(fn);
    return {
      remove() {
        const i = backHandlers.indexOf(fn);
        if (i >= 0) backHandlers.splice(i, 1);
      },
    };
  },
  __triggerBack() {
    for (let i = backHandlers.length - 1; i >= 0; i--) {
      if (backHandlers[i]()) return true;
    }
    return false;
  },
};

export const Keyboard = {
  dismiss() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  },
  addListener(_event: string, _fn: any) {
    return { remove() {} };
  },
};

export const AppState = {
  currentState: "active" as const,
  addEventListener(_event: string, _fn: any) {
    return { remove() {} };
  },
};

export const AccessibilityInfo = {
  announceForAccessibilityWithOptions() {},
  announceForAccessibility() {},
  isScreenReaderEnabled: async () => false,
  isReduceMotionEnabled: async () => false,
  addEventListener: () => ({ remove() {} }),
  sendAccessibilityEvent() {},
};

export const Linking = {
  openURL: async (url: string) => {
    window.parent?.postMessage({ type: "site:toast", text: `Opened external link: ${url}` }, "*");
  },
  addEventListener: () => ({ remove() {} }),
  getInitialURL: async () => null,
};

export const Share = {
  sharedAction: "sharedAction",
  dismissedAction: "dismissedAction",
  async share(content: { title?: string; message?: string; url?: string }) {
    window.parent?.postMessage({ type: "site:toast", text: `Share sheet · ${content.title || content.message || content.url}` }, "*");
    return { action: "sharedAction" };
  },
};

export const PlatformColor = (name: string) => (name === "systemGreen" ? "var(--system-green)" : name);

const absoluteFillObject = { position: "absolute" as const, left: 0, right: 0, top: 0, bottom: 0 };
export const StyleSheet = {
  absoluteFill: absoluteFillObject,
  absoluteFillObject,
  hairlineWidth: 1,
  create: <T extends Record<string, any>>(styles: T): T => styles,
  flatten: flattenStyle,
  compose: (a: any, b: any) => [a, b],
};

export const Dimensions = {
  get: () => ({ width: window.innerWidth || 393, height: window.innerHeight || 760, scale: 2, fontScale: 1 }),
  addEventListener: () => ({ remove() {} }),
};

export const PanResponder = {
  create: () => ({ panHandlers: {} }),
};

class AnimatedValue {
  _v: number;
  constructor(v: number) { this._v = v; }
  setValue(v: number) { this._v = v; }
  interpolate() { return this; }
}
export const Animated = {
  View,
  Text,
  ScrollView,
  Image,
  Value: AnimatedValue,
  timing: (_v: any, _cfg: any) => ({ start: (cb?: any) => cb?.({ finished: true }), stop() {} }),
  spring: (_v: any, _cfg: any) => ({ start: (cb?: any) => cb?.({ finished: true }), stop() {} }),
  parallel: (anims: any[]) => ({ start: (cb?: any) => { anims.forEach(a => a.start()); cb?.({ finished: true }); }, stop() {} }),
};
export const Easing = { linear: (t: number) => t, ease: (t: number) => t, inOut: (f: any) => f, out: (f: any) => f, cubic: (t: number) => t };
export const PixelRatio = { get: () => window.devicePixelRatio || 2, getFontScale: () => 1, roundToNearestPixel: (n: number) => Math.round(n) };
export const I18nManager = { isRTL: false, allowRTL() {}, forceRTL() {} };
export const Appearance = {
  getColorScheme: () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"),
  addChangeListener: () => ({ remove() {} }),
};
export const TouchableOpacity = Pressable;
export const TouchableWithoutFeedback = Pressable;
export const SafeAreaView = View;
export const KeyboardAvoidingView = forwardRef<any, any>(({ behavior: _behavior, ...props }, ref) => <View {...props} ref={ref} />);
export const LayoutAnimation = {
  configureNext() {},
  Presets: { easeInEaseOut: {}, linear: {}, spring: {} },
  Types: { spring: "spring", linear: "linear", easeInEaseOut: "easeInEaseOut" },
  Properties: { opacity: "opacity", scaleXY: "scaleXY" },
};
export const UIManager = { setLayoutAnimationEnabledExperimental() {} };
export const InteractionManager = { runAfterInteractions: (cb: () => void) => { cb(); return { cancel() {} }; } };
export const Alert = { alert: (_t?: string, _m?: string) => {} };
