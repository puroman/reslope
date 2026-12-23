export function Dot({ label }: { label?: string }) {
  return <span role={label ? "img" : undefined} aria-label={label} aria-hidden={!label}
    className="ds-dot inline-block size-1.5 flex-none rounded-full bg-brand shadow-[0_0_0_1px_var(--ring)] forced-colors:bg-current forced-colors:forced-color-adjust-none" />;
}
