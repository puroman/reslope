/** Where comments that were not sent yet are kept. Asking for it can throw, as a browser does that blocks its storage. The desktop app replaces this module. */
export const draftStorage = () => sessionStorage;
