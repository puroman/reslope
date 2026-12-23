import { config } from "@/lib/config";
import { emailDomainAllowed } from "@/lib/email-domain";
import { policy } from "@/lib/settings";

export type SignInMode = "open" | "restricted";
export type SignInVerdict = "member" | "guest" | "refused";
export interface SignInIdentity { email?: string | null; emailVerified?: boolean }

export interface SignInRules {
  mode: SignInMode;
  companyDomains: readonly string[];
  domains: readonly string[];
  emails: readonly string[];
}

export function signInRules(): SignInRules {
  const p = policy.signIn;
  return { mode: p.mode, companyDomains: config.allowedEmailDomains, domains: [...p.domains], emails: [...p.emails] };
}

export function judgeSignIn(identity: SignInIdentity | null | undefined, rules: SignInRules): SignInVerdict {
  const email = identity?.email?.trim().toLowerCase() ?? "";
  const verified = Boolean(identity?.emailVerified) && email.includes("@");
  const company = rules.companyDomains;
  if (company.length > 0 && verified && emailDomainAllowed(email, company)) return "member";
  const listed = verified && (rules.emails.includes(email) || (rules.domains.length > 0 && emailDomainAllowed(email, rules.domains)));
  if (rules.mode === "restricted" && !listed) return "refused";
  if (company.length === 0) return rules.mode === "open" || listed ? "member" : "refused";
  return verified ? "guest" : "refused";
}

export function outsidersMaySignIn(rules = signInRules()): boolean {
  if (rules.companyDomains.length === 0) return false;
  return rules.mode === "open" || rules.domains.length > 0 || rules.emails.length > 0;
}

export function signInRulesKey(rules = signInRules()): string {
  return [rules.mode, rules.companyDomains.join(","), rules.domains.join(","), rules.emails.join(",")].join("|");
}

export function signInRefusal(rules = signInRules()): string {
  const team = rules.companyDomains.length ? rules.companyDomains.map((d) => `@${d}`).join(", ") : null;
  if (rules.mode === "restricted") {
    return team
      ? `Sign-in is limited to ${team} accounts and addresses an administrator has allowed. Sign in with your ${team} account, or ask an administrator to add your verified address. A passcode link opens a shared artifact without an account.`
      : "Sign-in is limited to addresses an administrator has allowed. Ask an administrator to add your verified address. A passcode link opens a shared artifact without an account.";
  }
  return team
    ? `Sign-in needs a verified e-mail address. Team members sign in with ${team}; anyone else can sign in as a guest with a verified account.`
    : "Sign-in needs a verified e-mail address.";
}
