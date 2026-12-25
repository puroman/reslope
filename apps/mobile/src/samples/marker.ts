import { useWindowDimensions } from "react-native";

/** The id that `scripts/shots.mjs` waits for, with the width it reads. An Android dialog hides the page, so a state that opens one gives it this id too. */
export function useMarker(state: string) {
  return `sample-state:${state}:${useWindowDimensions().width}`;
}
