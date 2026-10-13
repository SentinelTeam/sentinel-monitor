// What the parser finds on a day page: one event per leaf bullet.
export interface WikiSource {
  url: string;
  name: string; // the outlet as the page writes it: "Reuters", "AFP via France 24"
}

export interface WikiEvent {
  day: string; // YYYY-MM-DD, the day page it is on
  section: string; // "Armed conflicts and attacks"
  topics: string[]; // the bullets above it: ["Yemeni civil war", "Houthi–Saudi conflict", ...]
  text: string; // the event, as plain text, without the source links
  sources: WikiSource[];
}
