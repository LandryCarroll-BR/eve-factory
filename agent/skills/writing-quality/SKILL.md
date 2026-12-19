---
description: Use when writing prose people will read, such as a pull request description, a commit message body, an issue or PR comment, or a reply. It keeps the prose plain and free of AI-sounding phrasing. Not needed for code or tool calls.
---

# Writing quality

Adapted from Foreman's `writing-quality` skill (vercel-labs/eve-software-factory-template, MIT). These rules apply to anything a person reads. Project conventions in `AGENTS.md` take precedence.

## Core rules

1. **Remove AI tells.** These include em dashes, "delve", "leverage", "it's not just X, it's Y", padding things out to groups of three, and the other patterns in `references/ai-phrases-to-avoid.md`.
2. **Use plain English.** Replace bloated or vague wording with the shorter, concrete word. `references/plain-english-alternatives.md` lists the swaps.
3. **Put the point first.** Start each sentence, paragraph and section with its conclusion. Readers skim.
4. **Be concrete.** Name the file, command, grade or number. Cut hedges such as "just", "simply", "very" and "really".
5. **Keep the existing voice.** When you edit existing text, keep its register and conventions.

## Pull request descriptions

The person reviewing reads the description before the diff. Keep it short, and give it these four parts in this order:

1. **What changed and why.** Lead with the user-visible effect. One short paragraph, or a few bullets.
2. **How you verified it.** Say which `verify` steps passed, and name any Story or test you added.
3. **What to check by hand.** Cover what tests can't show, such as how a screen looks on a phone, or a decision you weren't sure about.
4. **`Closes #N`**, when an issue started the work.

Leave out headings for empty sections, restatements of the diff, and closing summaries.

## References

- `references/ai-phrases-to-avoid.md`: words, phrases and punctuation that make text read as AI-written, with replacements.
- `references/plain-english-alternatives.md`: plain-English replacements for corporate, padded or vague wording.
