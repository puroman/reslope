export function instanceIcons(instance: { mark: string; color?: string; displayName?: string }): {
  iconSvg: string;
  small(size: number): string;
  square(size: number): string;
  social: string;
  badge: string;
};
