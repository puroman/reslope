import type { TemplateSummary } from "@reslope/contracts/templates";
import { cn } from "../cn";

/** A small illustration of the layout. Nothing in a saved file is read to draw it. */
const shapes = {
  "builtin-activity-club": "chart",
  "builtin-crm": "board",
  "builtin-slide-deck": "deck",
  "builtin-report": "report",
  "builtin-project-tracker": "tasks",
  "builtin-kpi-dashboard": "chart",
  "builtin-erm": "matrix",
  "builtin-erp": "table",
  "builtin-meeting-notes": "report",
  "builtin-budget-planner": "chart",
  "builtin-product-roadmap": "timeline",
  "builtin-incident-review": "timeline",
  "builtin-service-intake": "tasks",
  "builtin-linear-triage": "board",
} as const;
const tones = {
  "builtin-activity-club": "text-(--color-avatar-5)",
  "builtin-crm": "text-(--color-avatar-2)",
  "builtin-slide-deck": "text-(--color-avatar-1)",
  "builtin-report": "text-(--color-avatar-3)",
  "builtin-project-tracker": "text-(--color-avatar-4)",
  "builtin-kpi-dashboard": "text-(--color-avatar-6)",
  "builtin-erm": "text-(--color-avatar-5)",
  "builtin-erp": "text-(--color-avatar-7)",
  "builtin-meeting-notes": "text-(--color-avatar-0)",
  "builtin-budget-planner": "text-(--color-avatar-2)",
  "builtin-product-roadmap": "text-(--color-avatar-3)",
  "builtin-incident-review": "text-(--color-avatar-5)",
  "builtin-service-intake": "text-(--color-avatar-6)",
  "builtin-linear-triage": "text-(--color-avatar-1)",
} satisfies Record<keyof typeof shapes, string>;

export function TemplateCover({ item }: { item: TemplateSummary }) {
  const id = item.scope === "builtin" && Object.hasOwn(shapes, item.id) ? item.id as keyof typeof shapes : undefined;
  const shape = id ? shapes[id] : item.kind === "folder" ? "board" : "report";
  const tone = id ? tones[id] : item.scope === "workspace" ? "text-(--color-avatar-6)" : "text-(--color-avatar-2)";
  return <svg viewBox="0 0 240 108" aria-hidden="true" className={cn("w-full bg-current/10 dark:bg-current/25", tone)} fill="currentColor">
    <rect x="37" y="16" width="166" height="86" rx="6" opacity=".12" />
    <rect x="37" y="13" width="166" height="86" rx="6" fill="var(--card)" />
    {shape === "deck" ? <>
      <rect x="37" y="13" width="166" height="86" rx="6" />
      <circle cx="158" cy="56" r="34" opacity=".22" fill="var(--color-on-avatar)" />
      <circle cx="158" cy="56" r="24" opacity=".45" fill="var(--color-on-avatar)" />
      <circle cx="158" cy="56" r="14" fill="var(--color-on-avatar)" />
      <path d="M53 40h19m-19 12h58m-58 9h41m-41 20h16" stroke="var(--color-on-avatar)" strokeWidth="4" />
    </> : <>
      <rect x="49" y="24" width="53" height="6" rx="2" />
      <rect x="169" y="24" width="22" height="6" rx="3" opacity=".5" />
      {shape === "board" ? [0, 1, 2].map(i => <g key={i} transform={`translate(${49 + i * 49} 39)`}>
        <rect width="44" height="50" rx="3" opacity=".09" />
        <rect width="44" height="5" rx="2" opacity={1 - i * .24} />
        {[0, 1].slice(0, i === 1 ? 1 : 2).map(j => <g key={j} transform={`translate(3 ${9 + j * 20})`}>
          <rect width="38" height="17" rx="2" fill="var(--card)" />
          <rect x="4" y="4" width={26 - 4 * i} height="3" rx="1" opacity=".65" />
          <circle cx="31" cy="12" r="2.5" /><rect x="4" y="10" width="12" height="3" opacity=".25" />
        </g>)}
      </g>) : shape === "report" || shape === "chart" ? <>
        <path d="M49 43h68M49 50h56M49 57h62M49 74h48M49 81h61M49 88h38" stroke="currentColor" strokeWidth="3" opacity=".36" />
        {[19, 27, 23, 37, 48].map((h, i) => <rect key={i} x={129 + i * 13} y={89 - h} width="10" height={h} rx="2" opacity={.25 + i * .18} />)}
        {shape === "chart" && <path d="M49 79l16-13 13 6 20-24 18 9" stroke="currentColor" strokeWidth="3" fill="none" />}
      </> : shape === "matrix" ? Array.from({ length: 24 }, (_, i) => <rect key={i} x={49 + i % 6 * 24} y={39 + Math.floor(i / 6) * 13}
        width="21" height="10" rx="2" opacity={.15 + .09 * (i % 6 + 3 - Math.floor(i / 6))} />)
        : [0, 1, 2, 3].map(i => <g key={i} transform={`translate(49 ${39 + i * 13})`}>
          <rect width="142" height="10" rx="2" opacity=".09" />
          <rect x="4" y="2" width="6" height="6" rx={shape === "tasks" ? 3 : 1} opacity={i > 1 ? .3 : 1} />
          <rect x="15" y="3" width={40 - 4 * i} height="4" rx="2" opacity=".36" />
          <rect x={shape === "timeline" ? 58 + 16 * i : 108} y="2" width={24 + 2 * i} height="6" rx="3" opacity={.9 - .16 * i} />
          {shape === "table" && <rect x="63" y="3" width="28" height="4" rx="2" opacity=".45" />}
        </g>)}
    </>}
  </svg>;
}
