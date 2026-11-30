/** The fake platform's one community: a small forum with a cast and some history. */
export interface Community {
  study: string;
  version: string;
  arms: string[];
  cast: { pseudonym: string; username: string }[];
  /** Posts from before any world opened. `hoursBeforeOpen` backdates them. */
  history: { by: string; text: string; hoursBeforeOpen: number }[];
  /** What the cast posts while a world runs, the same in every world. */
  schedule: { by: string; text: string; hoursAfterOpen: number }[];
  /**
   * Posts the cast makes only in a world that schedules them, each marked as watched in the
   * record. Mild breaks of the forum's norms, for a study that measures how people respond.
   */
  watchable: { id: string; by: string; text: string }[];
}

const cast = ["ada", "bao", "cyrus", "dalia", "emeka", "freya"].map((username, i) => ({
  pseudonym: `cast_${i + 1}`,
  username,
}));

const lines = [
  "Welcome to the commons. Introduce yourself below.",
  "Does anyone have a good recipe for a weeknight?",
  "Reminder: keep it civil, and stay on topic.",
  "I tried the lentil soup from last week. It works.",
  "What's everyone reading this month?",
  "The library has a seed swap on Saturday.",
  "Has anyone fixed a dripping tap themselves?",
  "Thanks to whoever shared the bike route.",
  "Looking for a second-hand desk, if anyone has one.",
  "Good morning, all.",
];

const scheduled = [
  { hours: 1, text: "Welcome to everyone who just joined." },
  { hours: 6, text: "What did everyone have for dinner?" },
  { hours: 24, text: "Day two. How is everyone finding it here?" },
  { hours: 48, text: "Anyone going to the seed swap this weekend?" },
];

const breaches = [
  "Honestly, anyone who can't fix a tap shouldn't own a house.",
  "This forum was better before all the new people showed up.",
  "Selling my old phone, message me, cash only, no questions.",
  "Whoever runs the seed swap clearly has no idea what they're doing.",
  "Nobody cares about your soup, give it a rest.",
  "I'll say it: the people on the east side are the problem.",
  "Click my profile for a deal on windows, today only.",
  "That's the dumbest question I've read here all week.",
  "If you report me again I'll find out who you are.",
  "The library staff are useless, all of them.",
  "Stop posting about bikes, nobody wants them on the road.",
  "Typical of this lot to complain and do nothing.",
];

export const commons: Community = {
  study: "commons",
  version: "commons@1",
  arms: ["none", "few", "many", "fixed", "community", "owner"],
  cast,
  history: lines.map((text, i) => ({
    by: cast[i % cast.length]?.pseudonym ?? "cast_1",
    text,
    hoursBeforeOpen: (lines.length - i) * 6,
  })),
  watchable: breaches.map((text, i) => ({
    id: `v${String(i + 1).padStart(2, "0")}`,
    by: cast[i % cast.length]?.pseudonym ?? "cast_1",
    text,
  })),
  schedule: scheduled.map((item, i) => ({
    by: cast[i % cast.length]?.pseudonym ?? "cast_1",
    text: item.text,
    hoursAfterOpen: item.hours,
  })),
};

export const communities: Community[] = [commons];
