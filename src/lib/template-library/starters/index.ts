import { activity } from "./activity";
import { budget } from "./budget";
import { crm } from "./crm";
import { erm } from "./erm";
import { erp } from "./erp";
import { intake } from "./intake";
import { linear } from "./linear";
import { dashboard } from "./metrics";
import type { Starter } from "./page";
import { incident, meeting } from "./reviews";
import { roadmap } from "./roadmap";
import { deck, report } from "./stories";
import { tracker } from "./tracker";

export type { Starter } from "./page";

export const starters: Starter[] = [
  deck, report, crm, erm, erp, tracker, dashboard,
  roadmap, meeting, incident, budget, intake, linear, activity,
];
