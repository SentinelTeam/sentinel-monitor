// The words of the /device page that do not need the page: how a code is shown, and what to say when one cannot be approved.

// "ABCDEFGH" as the terminal prints it: "ABCD-EFGH". A code of another length is shown as it is.
export function shownCode(code: string): string {
  const plain = code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return plain.length === 8 ? `${plain.slice(0, 4)}-${plain.slice(4)}` : plain;
}

// Why a code cannot be approved, or '' when it can. `error` is what the API said when it refused to show the code (RFC 8628's names),
// `status` what the code is when it did show it.
export function codeProblem(error: string | null, status: string | undefined): string {
  if (error === 'expired_token') return 'That code has run out. Ask the terminal for a new one (pnpm tui login).';
  if (error === 'invalid_request') return 'There is no such code. Check it against the one your terminal shows.';
  if (error) return 'The code could not be checked. Try again in a moment.';
  if (status === 'approved') return 'That code was already approved.';
  if (status === 'denied') return 'That code was refused. Ask the terminal for a new one (pnpm tui login).';
  return '';
}
