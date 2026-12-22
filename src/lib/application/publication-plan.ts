import { AsyncLocalStorage } from "node:async_hooks";
import type { PublicationEffects } from "./publication-effects";

export const publicationPlan = new AsyncLocalStorage<PublicationEffects>();
