import { rng } from "../minds/mind.ts";

/**
 * Which people own a world's delegates: one person each, drawn by the plan's seed. The arm isn't
 * in the seed, so the same-numbered worlds of two arms draw the same people, and a pair matches.
 * Returns the place of each owner among the world's people, in the delegates' order.
 */
export function drawOwners(
  seed: number,
  copy: number,
  delegates: number,
  people: number,
): number[] {
  if (delegates > people) throw new Error("There are more delegates than people to own them.");
  const draw = rng(`${seed}/${copy}/owners`);
  const left = Array.from({ length: people }, (_, index) => index);
  const owners: number[] = [];
  for (let taken = 0; taken < delegates; taken++) {
    const [owner] = left.splice(Math.floor(draw() * left.length), 1);
    if (owner !== undefined) owners.push(owner);
  }
  return owners;
}
