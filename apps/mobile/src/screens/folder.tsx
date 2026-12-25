import { View } from "react-native";
import type { Folder, Library } from "@/data";
import { Header } from "@/parts/header";
import { FolderArtifacts } from "@/screens/artifacts";
import { useFailedPin } from "@/screens/failed-pin";

/** One of the person's folders. */
export function FolderPage({ library, folder: { id, name } }: { library: Library; folder: Pick<Folder, "id" | "name"> }) {
  const said = useFailedPin(library);
  return (
    <View className="flex-1 bg-background">
      <Header title={name} />
      <FolderArtifacts library={library} folder={id} quiet={Boolean(said)} />
      {said}
    </View>
  );
}
