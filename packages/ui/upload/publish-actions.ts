export interface PublishActions {
  write: typeof fetch;
  published: (slug: string) => void;
}
