// The team's contacts, kept on this phone. A payment can only go to an address the proposer picked here or pasted.
// Names are the proposer's own words: they go into the memo as a label, and other phones show them as such.
export interface Contact {
  name: string; // e.g. "Bob (designer)"
  address: string; // qor1…
}
const KEY = "argus-eye-contacts";

export function loadContacts(): Contact[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((c) => typeof c?.name === "string" && typeof c?.address === "string") : [];
  } catch {
    return [];
  }
}
export function saveContacts(cs: Contact[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cs));
  } catch {
    /* private mode: kept for this visit only */
  }
}
export const contactName = (cs: Contact[], address: string) => cs.find((c) => c.address === address)?.name;
