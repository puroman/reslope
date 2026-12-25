export const sharingAudiences = ["private", "tenant", "login", "anyone", "public", "passcode"] as const;
type Audience = typeof sharingAudiences[number];
type Tenant = string | null | undefined;
export type SharingPolicy = { audience: Audience; comments: boolean };
/** What a signed-in person whom the main link admits may do with the content. */
export type ViewerAccess = "edit" | "view";
export const viewerAccessChoices = ["inherit", "edit", "view"] as const;
export type ViewerAccessChoice = typeof viewerAccessChoices[number];
export interface ViewerAccessState {
  choice: ViewerAccessChoice;
  effective: ViewerAccess;
  /** What "inherit" gives. */
  inherited: ViewerAccess;
  source: "artifact" | "organization" | "installation";
}
export type SharingSource = "default" | "manual" | "folder" | "all";

export const AUDIENCE_LABELS: Record<Audience, string> = {
  private: "Private",
  passcode: "People with the passcode",
  tenant: "Members of this workspace",
  login: "Signed-in users",
  anyone: "Anyone with the link",
  public: "Public (listed in Home — Discover sites)",
};

function organization(id: Tenant) {
  return !!id && id !== "init" && id !== "anonymous";
}

export function canSelectOrganization(account: Tenant, artifact: Tenant = account) {
  return organization(account) && organization(artifact);
}

// Public listing has a separate control.
export function accessAudiences(team: boolean, passcode = false) {
  const choices: Exclude<Audience, "public">[] = ["private"];
  if (team) choices.push("tenant");
  choices.push("login");
  if (passcode) choices.push("passcode");
  choices.push("anyone");
  return choices;
}

interface Origin {
  source: SharingSource;
  sourceName: string | null;
}
interface Scope {
  enabled: boolean;
  revision: number;
}

export interface SharingState extends Origin {
  sourceId: string | null;
  policy: SharingPolicy;
  pending: boolean;
  revision: number;
}
export interface SharingImpact extends Origin {
  slug: string;
  title: string;
  tenantName: string;
  changed: boolean;
  before: SharingPolicy;
  after: SharingPolicy;
}
export interface SharingPreview {
  items: SharingImpact[];
  unchanged: number;
  excluded: number;
  pending?: number;
  confirmation: string;
  applied?: boolean;
}
export interface ScopePreview extends SharingPreview {
  requiresConfirmation: boolean;
  scope: Scope;
}
export interface ScopeSettings extends Scope {
  name: string;
  folderId: string | null;
  url: string | null;
  policy: SharingPolicy;
  canSelectOrganization: boolean;
  emailDomains?: string[];
  folders: number;
  eligible: number;
  following: number;
  excluded: number;
  custom: number;
}
