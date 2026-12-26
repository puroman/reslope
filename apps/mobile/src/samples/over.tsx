import { useEffect, useState } from "react";
import { ScrollView, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Comments } from "@/screens/comment-list";
import { useComments } from "@/screens/comments";
import { team } from "./data";
import { useMarker } from "./marker";

/** The comments over a plain page. In the app nothing opens them yet. */
export function Reader({ state, height, resolved = false, tap }: { state: string; height?: "half" | "full"; resolved?: boolean; tap?: [button: string, item: string] }) {
  const comments = useComments(team, "q3-revenue-review", "v4"), [open, setOpen] = useState(true), inSheet = useMarker(state, tap);
  useEffect(() => comments.showResolved(resolved), [comments, resolved]);
  return (
    <>
      <Report />
      <Comments library={team} comments={comments} open={open} onClose={() => setOpen(false)} height={height} testID={inSheet} />
    </>
  );
}

/** A plain page with a line of text at every height, so that something lies behind each part. */
function Report() {
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ paddingTop: top + 56, paddingBottom: 160 }} contentContainerClassName="gap-4 px-5">
      <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Q3 revenue review</Text>
      {Array.from({ length: 12 }, (_, index) => <Text key={index} className="text-base text-foreground">Net revenue closed at $4.82M, 9% above plan. Expansion in existing accounts carried the quarter, while new business slipped two weeks on average.</Text>)}
    </ScrollView>
  );
}
