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

export const commons: Community = {
  study: "commons",
  version: "commons@1",
  arms: ["none", "few", "many", "fixed", "community"],
  cast,
  history: lines.map((text, i) => ({
    by: cast[i % cast.length]?.pseudonym ?? "cast_1",
    text,
    hoursBeforeOpen: (lines.length - i) * 6,
  })),
  schedule: scheduled.map((item, i) => ({
    by: cast[i % cast.length]?.pseudonym ?? "cast_1",
    text: item.text,
    hoursAfterOpen: item.hours,
  })),
};

export const communities: Community[] = [commons];
