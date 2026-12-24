import { useWindowDimensions } from "react-native";

/** The id that `scripts/shots.mjs` waits for, with the width it reads. An Android dialog hides the page, so a state that opens one gives it this id too.
    `tap` names a button to press before the picture and what has to appear then: no code can open an iPhone's menu. */
export function useMarker(state: string, tap: [button: string, item: string] | [] = []) {
  return `sample-state:${state}:${useWindowDimensions().width}:${tap.join(">")}`;
}
