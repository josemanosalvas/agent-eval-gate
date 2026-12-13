# agent-eval-gate

A command-line tool that reads JSONL result records of a baseline and a candidate coding-agent setup and prints one verdict: better, worse, or only different.

Before finishing, `npm run check` must pass.

Never commit absolute paths, user or host names, session or thread ids, provider logs or real result records. Test fixtures are synthetic.
