# Petals

A weekly seven-letter word puzzle for the whole family. Six petals surround a golden
center letter; find as many words as you can, then see how everyone else did.

![A puzzle in play, and the family scoreboard](docs/screenshots.png)

I built it as a Christmas gift, along with a [3D-printed NFC token](token/README.md):
tap a phone on it and the game opens. It's a TypeScript web app with a small serverless
backend on AWS (API Gateway, Lambda, DynamoDB, Cognito), deployed with CDK and built
with Claude Code.

This is a cleaned-up copy of the private repo that runs our family's game, so its
history starts here. Account IDs, domains and names are placeholders.

## Rules

- Words are 4+ letters, use only the seven letters, and must include the center letter.
- Letters can repeat. No proper nouns, hyphens, or rude words.
- 4-letter words score 1 point; longer words score 1 point per letter.
- A word using all seven letters (a pangram) earns 7 bonus points.

## Family mode

Everyone in a family shares a scoreboard for each weekly puzzle.

- **Joining:** an invite link asks for your email and sends an 8-digit code. That code
  is also how you sign in on a new phone: "⋯ → Sign in with email". No passwords.
- **Staying signed in:** a 400-day HttpOnly session cookie, renewed on every visit.
- **Inviting:** any player can tap "⋯ → Invite someone" and share the one-time link
  (valid 30 days). The very first invites come from the command line:

```sh
npm run invite -- Bella                       # on your computer (alpha); codes print in the server log
npm run invite -- --stage beta Bella       # beta
npm run invite -- --stage prod --welcome data/welcome-bella.txt Bella
npm run invite -- --stage prod --list         # who is playing in prod
```

- **Scoreboard:** each player's score, rank and word count. Before revealing, you see
  only words you found yourself, with a dot for each other player who found it too.
- **Reveal answers** (⋯ menu) is irreversible: it ends that puzzle for you and shows
  every answer with who found it.
- **Past weeks** stay playable forever, also for people who join later. Words found
  after a puzzle's week are marked "later" and still count. Future weeks are refused
  by the API.

Petals can't be played without signing in, so nobody plays a week without realizing their
words aren't on the family scoreboard. Each device keeps a per-player copy of progress
(sent to the server whenever it's reachable), so a second person signing in on the same
phone never inherits someone else's words.

## Develop

```sh
npm install
npm run api        # API on :8787, data in data/petals.json (gitignored)
npm run dev        # http://localhost:5173, proxies /api to :8787
npm test           # game-rule, API and store tests
npm run test:dynamo  # same, plus the DynamoDB store against DynamoDB Local (Docker)
PETALS_API=<beta ApiUrl> npm run dev   # local UI against a deployed API
npm run build      # static site in dist/
npm run serve      # API + built site together on :8787
npm run puzzles    # regenerate public/puzzles.json from /usr/share/dict/american-english
```

Definitions (tap a found word) are generated once per puzzle into `public/defs/` from
WordNet 3.0 by `scripts/build_definitions.py` (setup notes at its top); WordNet's
license is in `public/defs/WORDNET-LICENSE.txt`. Definitions we wrote ourselves are in
`scripts/our_definitions.json`.

Junk answers (abbreviations, Roman numerals, jargon, typos) are removed by
`scripts/clean_answers.py`: an answer stays if the ENABLE word-game list or WordNet
knows it, or it's in `scripts/keep_words.txt`. Letters never change; a puzzle left
without a pangram is replaced.

Good words the system list lacks go in `scripts/add_words.txt`; `scripts/add_words.py`
adds them to every upcoming puzzle they fit. A word belongs there if it's in the
Scrabble dictionary (looked up by hand) and one of us would actually use it.

A puzzle's `retired` words in `puzzles.json` used to count. Whoever had found one keeps
its points, but nobody can play it now.

Puzzle generation lives in `scripts/build_puzzles.py`; words to exclude go in
`scripts/blocklist.txt`. The weekly puzzle is chosen by the weeks since `start` in
`puzzles.json`, so everyone sees the same puzzle on the same date.

## Layout

- `src/game.ts` – pure game rules (scoring, validation, ranks), no DOM
- `src/main.ts` – UI
- `src/sync.ts` – API client and invite-link handling
- `server/api.ts` – framework-free API handler (box and Lambda)
- `server/store.ts` – storage interface, JSON file and in-memory stores
- `server/dynamo-store.ts` – DynamoDB store (single-table design)
- `server/auth.ts` – email codes: Cognito on AWS, printed in the terminal on your computer
- `server/lambda.ts` – Lambda entry point for API Gateway
- `infra/` – AWS CDK app (beta and prod stages)
- `server/local.ts` – Node HTTP server for running it on your own computer
- `scripts/invite.ts` – create invite links
- `src/style.css` – styles
- `public/puzzles.json` – generated puzzles (committed)

## Deploy (AWS CDK)

Stages: **alpha** (your computer, `npm run dev`) → **beta** → **prod**, each in its own AWS
account (`petals-beta`, `petals-prod`). The infrastructure
lives in `infra/`, its own small npm project. Each stage gets the same two stacks:

- `petals-api` (`infra/lib/api-stack.ts`): DynamoDB table, the Lambda running
  `server/lambda.ts`, and an HTTP API in front of it.
- `petals-site` (`infra/lib/site-stack.ts`): the built site in a private S3 bucket,
  served over HTTPS by CloudFront, which also forwards `/api/*` to the API.

Each stage picks how the page is served (`hosting` in `infra/lib/stages.ts`):

- `cloudfront`: the `petals-site` stack above.
- `apigateway`: no `petals-site` stack; API Gateway also serves the page from a small
  Lambda (`server/static.ts`) that holds the built files. Same address for page and API.
  Both stages use this since AWS declined CloudFront for the new accounts (Dec 2026);
  switching back is a one-word change once it's approved.

```sh
aws sso login --profile <your-sso-profile>   # when the session has expired
npm run build                          # infra deploys whatever is in dist/
cd infra
npm install
npm test                               # checks the stack's key settings
npm run diff:beta                      # what would change in beta
npm run deploy:beta                    # ship to beta; prints the site URL
npm run deploy:prod                    # same build, once it looks good on beta
```

Before the first deploy, put your own account IDs, domain and DNS role in
`infra/lib/stages.ts` and `infra/package.json`. Then, once per new account: `npm run bootstrap:beta` (or `:prod`).

## Roadmap to AWS

1. ~~**Static hosting**: `dist/` to S3 behind CloudFront, deployed with CDK.~~ Built; waiting on CloudFront account verification.
2. ~~**Accounts**: Cognito passwordless email sign-in, replacing invite tokens.~~ Live in beta.
3. ~~**API**: `server/api.ts` behind API Gateway + Lambda, `Store` backed by DynamoDB.~~ Live in beta.
4. **Friends**: invite by email via SES instead of copy-paste links.
5. **Server-side answers**: stop shipping answers to the browser.

## License

[MIT](LICENSE). The definitions in `public/defs/` come from WordNet, under
[its own license](public/defs/WORDNET-LICENSE.txt).
