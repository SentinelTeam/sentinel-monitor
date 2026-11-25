// The name the terminal reader gives when it asks for a sign-in code, and the only one the API gives a code to (api/auth/auth.ts). In a
// file of its own so that tui/login.ts can use it without loading the API's login, which opens the database.
export const TUI_CLIENT_ID = 'sentinel-tui';
