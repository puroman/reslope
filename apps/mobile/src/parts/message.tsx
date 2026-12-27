import { Bubble } from "./bubble";
import { useMessageEnd } from "./message-end";

export interface MessageProps {
  /** A new text takes the place of the one shown. To show the same text again, give the message a new `key`. */
  text: string;
  action?: { label: string; onPress: () => void };
  /** It stays until it is left out, instead of going by itself. */
  stays?: boolean;
  /** It is over. A message ends once, with this or with its action: leave it out then. */
  onDone: () => void;
}

/** A short message over the bottom of the page. An iPhone has no part of its own for this, so it is drawn here. */
export function Message(message: MessageProps) {
  const end = useMessageEnd(message), { text, action } = message;
  return <Bubble text={text} action={action && { ...action, onPress: () => end(action.onPress) }} />;
}
