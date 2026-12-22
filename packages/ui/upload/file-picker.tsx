import { useRef } from "react";
import { Input } from "../design";
import { pickedFiles, type Picked } from "./core/files";

export const PAGES = ".html,.htm", DOCUMENTS = ".pdf,.pptx,.ppt,.docx,.doc", ARCHIVES = ".zip,.rar,.7z,.tar,.tar.gz,.tgz";

/** One hidden input for every way to choose files. */
export function useFilePicker(picked: (files: Picked) => void) {
  const input = useRef<HTMLInputElement>(null);
  function browse(accept: string, folder = false) {
    Object.assign(input.current!, { accept, multiple: folder, webkitdirectory: folder });
    input.current!.click();
  }
  return {
    browseFiles: (...accept: string[]) => browse(accept.join()),
    browseFolder: () => browse("", true),
    picker: <Input ref={input} type="file" hidden onChange={({ currentTarget }) => {
      if (currentTarget.files?.length) picked(pickedFiles(currentTarget.files, currentTarget.webkitdirectory));
      // Otherwise the browser stays silent when a corrected file with the same name is chosen.
      currentTarget.value = "";
    }} />,
  };
}
