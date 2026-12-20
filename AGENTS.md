# Trillion3D Physics — agent rules

**The goal:** the physics of the Trillion3D engine, one source for the web and the native engine:
Jolt Physics behind one flat, batched C API, at the frame rates the engine holds. The engine is the product; this repository serves it, and a module that builds is
never the goal (CONTRIBUTING.md "The mission").

[CONTRIBUTING.md](CONTRIBUTING.md) wins over this file; read only the sections your change touches.
Its "Contribution workflow" is the GitHub path, which opens on the boss's word (rule 9). The
engine's own rules (its `CONTRIBUTING.md`: image, measures, code) hold here wherever this
repository does not say otherwise.

What stands is written here; an order the boss gives in a session holds for that mission and wins
over this file. He decides the missions, a push, a release. Every technical choice is the lead
session's alone: take the best, say it in one line, go on. Speak to him in short, simple French:
what is proven and what is not; a step that did not run is never called done. The repository is
English.

**The machine** is one computer and one GPU for every session and the boss's own work; overload
has crashed it. One session carries one mission, in one worktree, on one branch. One heavy job at a
time (a build, a test suite, a bench), bounded in time and memory. What another session holds (an
issue, a branch, files it named) is asked of it, never taken.

**Helpers** a session launches write code in the mission's worktree, commit it by path
(`git commit -m … -- <paths>`), and hand back the commands to run (rule 2). Ten at most, one
bounded lot each with its files named; none stages, amends, stashes, resets, switches or rebases.

1. **The engine's results do not move unasked.** A change that is not meant to change the
   simulation builds the two web modules byte for byte as before (their SHA-256 in the pull
   request); one that is says what moves, and the engine's tests prove it. A platform branch
   (`__EMSCRIPTEN__`) may change how the web and native builds compute, never what they mean.
2. **Builds, tests and benches are the lead's alone, and few.** Reading the code finds a cause; a
   run only confirms a change already built. The lots written and reviewed are stacked on one
   branch, which takes one gate: the CI's builds (`.github/workflows/ci.yml`). A bench runs alone,
   or its numbers are void.
3. Kill only your own processes, by PID; never `pkill`, `killall` or a pattern.
4. Branch `<issue>-<name>` from local `develop`, in `.worktrees/<branch>/`, logs in
   `.worktrees/logs/`; never commit on `develop` or `main`. The main checkout stays on `develop`.
5. An issue is opened on `.github/ISSUE_TEMPLATE/task.md`, for the boss's order or a defect no
   issue covers; every commit names it, `(#n)`, in one simple English sentence. One issue, one pull
   request (`Closes #n`).
6. Every To-do and Proof item of the issue is delivered; none left out without the boss's yes.
7. **Jolt is consumed, never edited.** `JoltPhysics/` is the pinned upstream; a need Jolt does not
   meet is met in `drivers/jolt/` through its public API. A new pin is its own issue, with
   THIRD_PARTY_NOTICES.md and the engine's caches in mind (a new Jolt is a new cook).
   `drivers/jolt/world/layout.h`, `drivers/jolt/world/hypot.h` and `drivers/jolt/water/waveModel.h`
   are printed by the engine (`scripts/build/generate-shared-rules.ts`) and change only there.
8. Commits: no trailer, co-author, tool name or forced identity.
9. **Before a merge**, on the diff that merges: the `simplify` review, then the `code-review` one,
   by sessions that wrote none of it; cure and repeat until a round finds no high or medium defect,
   then the gate (rule 2). A clean stack merges onto `develop` at once, its branches deleted. Push,
   pull requests and releases wait for the boss's word; a pull request is then auto-merge on.

Rule numbers are cited from other files: a rule keeps its number. Before you stop, nothing of
yours is left: the worktree, merged branches, your processes and build folders go; unmerged work
stays on its branch, named in your last word to the boss.

## Façon d'écrire : ASD-STE100

Toute réponse au mainteneur, tout rapport d'agent et tout texte de règles suit les principes
d'ASD-STE100 (Simplified Technical English, la norme de l'aéronautique), appliqués à la langue du texte :
- Une phrase = une idée. Consigne : 20 mots au plus. Explication : 25 mots au plus.
- Une consigne commence par son verbe (« Lance… », « Vérifie… »).
- Voix active. Le sujet dit qui fait quoi.
- Un mot = un seul sens. Toujours le même mot pour la même chose.
- Pas plus de 3 noms à la suite. Pas de jargon ni de sigle sans explication.
- Paragraphe : 6 phrases au plus. Les étapes en liste ou en tableau.
- Le résultat d'abord, puis le détail utile. Rien de superflu.
