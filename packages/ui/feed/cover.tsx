import { Folder, Globe, FileText } from "lucide-react";
import { illustrationSchema } from "@reslope/contracts/covers/input";
import { useIllustratedCovers } from "./cover-preference";
import { coverDesign, coverNames, coverType, withCoverDescription, type ArtworkName, type Illustration } from "@reslope/contracts/covers";
import { useUi } from "../runtime";
import type { CardSite } from "./model";

/** Text is always a React child. Neither file contents nor authored markup enter the page. */
export default function Cover({ site, plain }: { site: CardSite; plain?: boolean }) {
  const { t } = useUi();
  if (!useIllustratedCovers()) return <Plain site={site} />;
  const limited = plain || !!site.takenDownAt;
  const illustration = limited || site.kind === "document" || !site.illustration ? undefined : illustrationSchema.safeParse(site.illustration).data;
  const template = illustration?.template ?? coverType(limited ? { kind: site.kind } : site);
  const card = withCoverDescription(illustration ?? { template, useDescription: true }, limited ? undefined : site.description);
  const { layers } = coverDesign({ ...card, headline: card.headline || site.title }, site.slug, t(coverNames[template]));
  return <div aria-hidden="true" className="artifact-cover @container relative size-full overflow-hidden" data-cover={template}>
    <svg viewBox="0 0 384 240" className="block size-full drop-shadow-md" preserveAspectRatio="xMidYMin slice">
      <Layers items={layers} />
    </svg>
  </div>;
}

/** Show the exact drawing before it's scaled and placed on the cover.
 * Only predefined subjects reach the picker, never the text, facts or marks in a draft. */
export function ArtworkSample({ subject, colors, edition, slug }: {
  subject: ArtworkName; colors: Illustration["colors"]; edition?: number; slug: string;
}) {
  const { art, colors: inks } = coverDesign({ template: "generic", headline: "", artwork: subject, edition, colors }, slug);
  return <svg className="block w-full rounded-md" aria-hidden="true" viewBox="60 57 264 136">
    <rect x="60" y="57" width="264" height="136" fill={inks.paper} />
    <Layers items={art} />
  </svg>;
}

function Layers({ items }: { items: ReturnType<typeof coverDesign>["layers"] }) {
  return items.map((item, i) => "text" in item
    ? <text className="@max-[120px]:hidden" key={i} direction="ltr" x={item.x} y={item.y} fontWeight={item.weight} fontSize={item.size} letterSpacing={item.spacing} fill={item.color}>{item.text}</text>
    : <rect className={item.compact ? "@min-[120px]:hidden" : undefined} key={i} x={item.x} y={item.y} width={item.width} height={item.height} rx={item.radius} fill={item.color}
      transform={item.angle ? `rotate(${item.angle} ${item.x + item.width / 2} ${item.y + item.height / 2})` : undefined} />);
}

const coverClass = "artifact-cover box-border flex h-full flex-col items-start justify-between gap-2 overflow-hidden bg-muted p-4 text-(--color-text-secondary) sm:gap-4 sm:p-6";

const symbols = { single: Globe, folder: Folder, document: FileText };
function Plain({ site: { kind, title } }: { site: Pick<CardSite, "kind" | "title"> }) {
  const Symbol = symbols[kind];
  return <div aria-hidden="true" className={coverClass}><Symbol size={20} />
    <span className="line-clamp-2 text-[17px]/6 font-semibold wrap-anywhere max-sm:flex-none sm:line-clamp-3 sm:text-[15px]/[22px]">{title}</span></div>;
}
