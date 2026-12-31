import { useUi } from "../runtime";

export const BrandSparkle = ({ size = 13 }: { size?: number }) =>
  <svg className="brand-sparkle" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={useUi().mark} /></svg>;
