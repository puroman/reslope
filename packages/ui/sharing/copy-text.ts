/** Reports whether the text was copied. Pages opened without HTTPS have no clipboard at all. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; }
}
