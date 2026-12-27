import { ActivityIndicator, Pressable, Text, View } from "react-native";

interface Props {
  label: string;
  onPress: () => void;
  /** `quiet` is the way out beside a button that goes on. */
  quiet?: boolean;
  /** It is at work: with a spinner, and it cannot be pressed. */
  busy?: boolean;
  /** How much is done, in percent. It fills the button then, in place of the spinner. */
  part?: number;
  disabled?: boolean;
}

/** A button as wide as its page. */
export function Button({ label, onPress, quiet, busy, part, disabled }: Props) {
  return (
    <Pressable
      accessibilityRole="button"
      // Without it, Android names the button "busy" while it works, and an iPhone reads the spinner first.
      accessibilityLabel={label}
      android_ripple={{ borderless: false }}
      // Android goes on saying "busy" if this only goes away.
      aria-busy={Boolean(busy)}
      className={`min-h-12.5 flex-row items-center justify-center gap-2.5 self-stretch overflow-hidden rounded-full px-6 py-2 ${part === undefined ? "disabled:opacity-64" : ""} ${quiet ? "ios:active:opacity-60" : "bg-primary ios:active:opacity-80"}`}
      disabled={disabled || busy}
      // Without this, Android dims the label a second time.
      needsOffscreenAlphaCompositing
      onPress={onPress}
    >
      {part !== undefined ? <Filled part={part} /> : busy && <ActivityIndicator colorClassName="accent-primary-foreground" />}
      <Text className={`shrink text-center text-base font-medium ${quiet ? "text-foreground" : "text-primary-foreground"}`}>{label}</Text>
    </Pressable>
  );
}

/** What is done of the button around it. React Native takes the padding of the button off before it counts the percent, so a box without one is between them. */
export const Filled = ({ part }: { part: number }) => <View className="absolute inset-0"><View className="h-full bg-primary-foreground/28" style={{ width: `${part}%` }} /></View>;
