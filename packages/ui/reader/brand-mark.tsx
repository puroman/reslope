import { useUi } from "../runtime";

export function BrandSparkle({ size = 13 }: { size?: number }) {
  const { mark } = useUi();
  return <svg className="brand-sparkle" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    {typeof mark === "string" ? <path d={mark} /> : mark.map(({ path, color }) => <path key={path} d={path} fill={color} />)}
  </svg>;
}
