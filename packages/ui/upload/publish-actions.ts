export interface PublishActions {
  write: typeof fetch;
  published: (slug: string, asTemplate?: boolean) => void;
}
