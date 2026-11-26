// The two letters that stand for a person in the menu: of their name ("Ada Lovelace" is AL), or of their address when there is no name.
export function initials(name: string | null | undefined, email: string): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  if (first && last) return (first.charAt(0) + last.charAt(0)).toUpperCase();
  return (first ?? email).slice(0, 2).toUpperCase();
}
