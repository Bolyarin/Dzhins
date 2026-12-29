import type { HeldClan } from "../api/clans";
import type { FamilyData } from "../api/families";
import type { Sex } from "../api/people";

/** What the clans of a tree depend on. */
export interface ClanTree {
  people: ReadonlyMap<number, { sex: Sex }>;
  families: ReadonlyMap<number, FamilyData>;
  /** "person:clan" -> given by hand (true) or taken away (false). */
  clanMarks: Map<string, boolean>;
}

interface FatherLink {
  key: string;
  father: number;
  child: number;
  inherits: boolean;
}

/** Every link of a child to a man, as in `Lines::load`. */
function fatherLinks(tree: ClanTree): FatherLink[] {
  return [...tree.families].flatMap(([familyId, family]) =>
    family.children.flatMap((child) =>
      (
        [
          [family.partner1, child.relation1, child.inherit1],
          [family.partner2, child.relation2, child.inherit2],
        ] as const
      ).flatMap(([father, relation, inherit]) =>
        father === null || tree.people.get(father)?.sex !== "male"
          ? []
          : [
              {
                key: `${familyId}:${child.personId}:${father}`,
                father,
                child: child.personId,
                inherits:
                  inherit === "on" ||
                  (inherit === "auto" && (relation === "biological" || relation === "unknown")),
              },
            ],
      ),
    ),
  );
}

/** Who has which clan, like `Lines::holders` on the Rust side. */
export function clanHolders(tree: ClanTree): Map<number, HeldClan[]> {
  const sons = new Map<number, number[]>();
  for (const { father, child, inherits } of fatherLinks(tree)) {
    if (inherits) sons.set(father, [...(sons.get(father) ?? []), child]);
  }
  const marks = [...tree.clanMarks].map(([key, granted]) => {
    const [person, clan] = key.split(":").map(Number) as [number, number];
    return { person, clan, granted };
  });
  const holders = new Map<number, HeldClan[]>();
  for (const clanId of [...new Set(marks.map((mark) => mark.clan))].sort((a, b) => a - b)) {
    const granted = marks
      .filter((mark) => mark.clan === clanId && mark.granted && tree.people.has(mark.person))
      .map((mark) => mark.person)
      .sort((a, b) => a - b);
    const seen = new Map<number, number | null>(granted.map((person) => [person, null]));
    const queue = [...granted];
    for (let head = 0; head < queue.length; head++) {
      const man = queue[head] as number;
      for (const child of sons.get(man) ?? []) {
        if (seen.has(child) || tree.clanMarks.get(`${child}:${clanId}`) === false) continue;
        seen.set(child, seen.get(man) ?? man);
        queue.push(child);
      }
    }
    for (const [person, founder] of seen) {
      holders.set(person, [...(holders.get(person) ?? []), { clanId, founder }]);
    }
  }
  return holders;
}

const has = (holders: Map<number, HeldClan[]>, person: number, clan: number) =>
  holders.get(person)?.some((held) => held.clanId === clan) ?? false;

/**
 * Does a change that may take children from their fathers; the children keep the clans they
 * had through them, by hand (spec 5.13). Returns how many people would have lost one.
 */
export function keepingClans(tree: ClanTree, change: () => void): number {
  const before = clanHolders(tree);
  const links = fatherLinks(tree);
  change();
  const after = clanHolders(tree);
  const left = new Set(fatherLinks(tree).map((link) => link.key));
  for (const link of links) {
    if (left.has(link.key) || !link.inherits || !tree.people.has(link.child)) continue;
    for (const { clanId, founder } of before.get(link.child) ?? []) {
      if (founder !== null && has(before, link.father, clanId) && !has(after, link.child, clanId)) {
        tree.clanMarks.set(`${link.child}:${clanId}`, true);
      }
    }
  }
  const kept = clanHolders(tree);
  return [...kept].filter(([person, held]) =>
    held.some(({ clanId }) => !has(after, person, clanId)),
  ).length;
}
