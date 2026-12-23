import { BRAND_MARK } from "@reslope/contracts/brand-card";

export const BrandSparkle = ({ size = 13 }: { size?: number }) =>
  <svg className="brand-sparkle" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={BRAND_MARK} /></svg>;
