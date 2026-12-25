import { View } from "react-native";

/** Where a row stands in its list. A list that has more to come has no last row yet. */
export interface Ends { first: boolean; last: boolean }

export const endsOf = (index: number, count: number, more = false): Ends => ({ first: index === 0, last: !more && index === count - 1 });

/** What the rows of a list share: they go from side to side on an iPhone, and are one block with round ends on Android. */
export const rowClass = ({ first, last }: Ends) =>
  `flex-row items-center gap-3 px-4 active:bg-bg-active android:mx-4 android:rounded-[4px] android:bg-tone ${first ? "android:rounded-t-[20px]" : ""} ${last ? "android:rounded-b-[20px]" : ""}`;

/** Between two rows. */
export const RowGap = () => <View className="h-px bg-border android:h-0.5 android:bg-transparent" />;
