"""Run with Python and z3-solver. Inductive obligations for the models in docs/INVARIANTS.md."""
from z3 import And, Bool, If, Implies, Ints, Not, Or, Solver, unsat


def prove(name, assumptions, claim):
    solver = Solver()
    solver.add(*assumptions, Not(claim))
    result = solver.check()
    if result != unsat:
        raise RuntimeError(f"{name}: {result} {solver.model() if str(result) == 'sat' else ''}")
    print("proved", name)


# Replay. For arbitrary positive x, seen and gap describe the processed prefix.
limit = 2**63 - 1
p, s, x = Ints("previous sequence witness")
seen, gap = Bool("seen"), Bool("gap")


def replay(high, present, missing):
    return And(Implies(present, x <= high), missing == And(x <= high, Not(present)))


prove("empty replay", [x > 0], replay(0, False, False))
step = [x > 0, 0 <= p, p <= s, s <= limit, s > 0, replay(p, seen, gap),
        Implies(p == x, seen)]
prove("signed arithmetic", step + [s > p], And(p + 1 <= limit, s - 1 >= 0))
emit = And(s > p, s > p + 1, p + 1 <= x, x <= s - 1)
prove("exact replay gaps", step, replay(s, Or(seen, x == s), Or(gap, emit)))
prove("no repeated gap", step, Not(And(emit, gap)))

# First-match lookup for an arbitrary key. -1 represents no matching position.
n, index, first = Ints("length index first")
matches = Bool("matches")
valid = [n >= 0, first >= -1, first < n, index == first]
new_index = If(And(index == -1, matches), n, index)
new_first = If(first >= 0, first, If(matches, n, -1))
prove("first match preserved", valid, And(new_index == new_first, new_index < n + 1))

# In a sorted prefix, a tie has the same strictly-better set as its predecessor.
# Otherwise all i previous rows are strictly better.
i, better, rank = Ints("position better rank")
tie = Bool("tie")
prove("competition ranking", [i >= 1, better >= 0, better < i, rank == better + 1],
      If(tie, rank, i + 1) == 1 + If(tie, better, i))
