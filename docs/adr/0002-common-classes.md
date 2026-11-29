# 2. Common classes for actions

## Context

A forum has posts, replies, and votes. A chat has messages and reactions. The Long Commons doesn't
hard-code either: each platform publishes a catalog of what a seat can do, under its own names. But
a measure such as participation has to mean the same thing on every platform, and in human and
simulated worlds, or worlds can't be compared.

## Decision

Every action in a catalog, and every event in the record, carries one class from a fixed list. The
platform keeps its own name beside it.

| Class      | What counts                                                       |
| ---------- | ----------------------------------------------------------------- |
| `write`    | Starting something others can see: a post, a new thread           |
| `reply`    | Answering something: a comment, a reply in a thread               |
| `react`    | A like, an emoji, an upvote on someone's content                  |
| `report`   | Flagging something to moderators                                  |
| `vote`     | Voting in a poll or a ballot. Not an upvote, which is `react`     |
| `message`  | A message in a channel or to a person                             |
| `look`     | Any read: a feed, a thread, a profile                             |
| `answer`   | Answering a question the study asked                              |
| `join`     | Arriving in a world                                               |
| `leave`    | Leaving, while keeping what was written                           |
| `withdraw` | Withdrawing from the study. Their earlier events leave the record |
| `moderate` | Removing, warning, or banning                                     |

## Alternatives considered

- **Each measure maps each platform's actions itself.** No change to platforms, but the mapping is
  a research judgement made again in every measure, and two measures would disagree.
- **No fixed list, free-text classes.** Nothing to compare against.

## Consequences

- Whoever adds the contract to a platform makes this judgement once, for every action.
- Some actions fit badly. A chat message that starts a thread is `message`, not `write`. The guide
  says so, and a measure can still read the platform's own name.
- Adding a class is a change to the contract's version.
