import { hasState, lockHolder, readState } from "./state.ts";

/** `resume`'s exit code when it stops because a person has to look first. */
export const NEEDS_A_PERSON = 3;

/** How a real-time run is doing, as `status` reports it. */
export type Health =
  | { state: "running"; alive: string }
  | { state: "finished" }
  /** It stopped while the platform was making something, and a person has to look. */
  | { state: "waiting-for-you"; why: string }
  /** Its process is gone, or it has shown no sign of life for too long. */
  | { state: "quiet"; why: string; alive: string | null; minutes: number | null };

/**
 * How a run in a folder is doing: from its state and its lock, never from the platform, so it
 * answers even when the platform doesn't.
 */
export async function health(
  dir: string,
  opts: { now: Date; quietMinutes: number },
): Promise<Health> {
  if (!(await hasState(dir))) {
    throw new Error(`${dir} has no state.json, so it isn't a run made by launch or live.`);
  }
  const state = await readState(dir);
  if (state.finished) return { state: "finished" };
  const minutes =
    state.alive === null
      ? null
      : Math.floor((opts.now.getTime() - Date.parse(state.alive)) / 60_000);
  const holder = await lockHolder(dir);
  if (holder === null) {
    const open = state.making;
    if (open && open.what !== "link") {
      const what = `${open.what} ${open.key}${open.index !== undefined ? ` resident ${open.index + 1}` : ""}`;
      return {
        state: "waiting-for-you",
        why: `it stopped while making ${what}. Look in the platform's admin, then run commons resume with --made-nothing or --made <id>.`,
      };
    }
    return { state: "quiet", why: "its process isn't running.", alive: state.alive, minutes };
  }
  if (minutes === null || minutes > opts.quietMinutes) {
    return {
      state: "quiet",
      why:
        minutes === null
          ? "it has shown no sign of life yet."
          : `it has shown no sign of life for ${minutes} minutes.`,
      alive: state.alive,
      minutes,
    };
  }
  return { state: "running", alive: state.alive ?? "" };
}

/** One line on how a run is doing. It names nothing from inside a world. */
export function describe(found: Health): string {
  switch (found.state) {
    case "running":
      return `running, last sign of life at ${found.alive}.`;
    case "finished":
      return "finished: every world has closed.";
    case "waiting-for-you":
      return `waiting for you: ${found.why}`;
    case "quiet":
      return `not running: ${found.why}${found.alive ? ` Last sign of life at ${found.alive}.` : ""}`;
  }
}

/**
 * Posts a line to a webhook, in the shape a Slack incoming webhook takes. A post the webhook
 * refuses throws, so whatever runs `status` hears that the alert didn't go.
 */
export async function alert(
  url: string,
  text: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) {
    throw new Error(`The webhook refused the alert: ${response.status} ${response.statusText}`);
  }
}

/**
 * A systemd unit that keeps a run going: it runs `resume`, and starts it again when it fails or the
 * machine restarts. Not when it finished, nor when it stopped because a person has to look first. Stopping the unit stops the run after
 * the turn in hand, as ctrl-c does.
 */
export function systemdUnit(opts: {
  dir: string;
  /** The repository, where `pnpm commons` runs. */
  repo: string;
  /** How to run the command line, such as `/usr/bin/pnpm commons`. */
  command: string;
  user: string;
  /** Flags resume needs, such as --platform-url and --minds. */
  flags?: string;
  /** A file of environment variables: the grant and the model keys. Kept out of the unit. */
  environmentFile?: string;
}): string {
  const flags = opts.flags ? ` ${opts.flags}` : "";
  return [
    "[Unit]",
    `Description=Long Commons run ${opts.dir}`,
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    `User=${opts.user}`,
    `WorkingDirectory=${opts.repo}`,
    `EnvironmentFile=${opts.environmentFile ?? "/etc/long-commons/commons.env"}`,
    `ExecStart=${opts.command} resume ${opts.dir}${flags}`,
    // A crash restarts it. A finished run exits 0 and stays down. A reboot starts it, as it's
    // wanted by the machine's normal start.
    "Restart=on-failure",
    "RestartSec=30",
    `RestartPreventExitStatus=${NEEDS_A_PERSON}`,
    // Only the run itself is told to stop, once, so it finishes the turn in hand.
    "KillSignal=SIGINT",
    "KillMode=mixed",
    "TimeoutStopSec=300",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}
