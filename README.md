# Dinner vote 🍽️

A small self-hosted web app for picking the family's dinners for the week. Every week it draws a short ballot from your own meal library. Everyone rates each meal on their phone with a swipe, and a parent turns the results into the week's plan. Kids get a say (and can suggest new meals), parents get the final word, and nobody has to answer "what's for dinner?" five times a day. A Home Assistant wall panel shows who has voted and what's for dinner tonight.

It's built for one household on a home network: no accounts, no passwords, no cloud. Each person signs in once by scanning their own QR card.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/media/voting.gif" alt="Rating dinners by swiping: a short drag right is Yes, further is Love it; left is Meh, further is Nope" width="100%"></td>
<td width="50%" valign="top"><img src="docs/media/library.gif" alt="A parent adding a meal to the library, picking its emoji, pinning a meal to the next ballot and logging a dinner" width="100%"></td>
</tr>
<tr>
<td align="center"><b>Voting</b>: swipe right for Yes, further for Love it. Left is Meh, further is Nope.</td>
<td align="center"><b>The meal library</b> (parents): add meals, pin one to next week's ballot, log what you ate.</td>
</tr>
</table>

<p align="center"><img src="docs/media/home-assistant.gif" alt="The Home Assistant Dinner view: a scan-to-vote QR, who has voted, the meals leading so far, and tonight's dinner" width="90%"><br>
<b>The Home Assistant wall panel</b> while a vote is open: who's voted, what's leading, tonight and the rest of the week.</p>

<sub>The clips use a made-up family and sample meals.</sub>

## How a week goes

| When (default) | What happens |
|---|---|
| Thu 18:00 | Voting opens for next week (Mon–Fri). A ballot of 10 meals is drawn from the library. |
| Thu → Sun | Everyone rates the ballot on their phone. Home Assistant shows who's done and what's leading. |
| Sun 12:00 | Voting closes, and the app suggests a plan from the best-rated meals. |
| Sun | A parent swaps meals if needed and **locks** the plan. Phones and Home Assistant show it. |
| After dinner | A parent taps **Eaten** or **Skipped**. What you've eaten decides what comes back on later ballots. |

All of these times and the number of nights are settings, and a parent can open or close voting by hand at any time.

- **Ratings:** Nope 0, Meh 1, Yes 2 and Love it 3. Meals are ranked by **average** rating, so a meal doesn't pull ahead just because more people have reached it. A Nope is not a veto: it scores 0, and the meal gets a 🙅 so the parent can see it.
- **The ballot mix:** pinned meals go on first. Then 3 forgotten favourites (well liked, not eaten for 8+ weeks), 4 favourites (not eaten for 3+ weeks) and 1 meal you've never tried. Best-rated meals fill any spots left. Anything eaten or planned in the last 14 days stays off, even if nobody tapped Eaten (a Skipped night doesn't count). Every number here is a setting.
- **Changing your mind:** votes can be changed until voting closes. Parents can edit the ballot while voting is open. Closing voting always plans the current winners; if a parent reopens voting and closes it again, the plan is made fresh from the votes.
- **Locking:** the Week tab lists the vote's winners first, with the night each one is planned on. Each night shows where its meal placed, or "not voted on". If the plan has drifted from the winners, **Use the winners** puts them back.

## The library and meal ideas

Everyone can open **📚 Library** from the top of the app to see every meal and when you last had it. It never shows ratings. One box finds a meal, and chips narrow the list:

- **😍 Favourites:** best-rated first. Only meals you've actually eaten count.
- **🕰️ Forgotten:** liked, but not had in two months.
- **🕐 Had lately**
- **✨ Never tried**
- **💡 Family ideas:** meals that came from someone's suggestion.

If what you typed isn't there, the last tile turns into **💡 Suggest "…"**. A suggestion has a name, an emoji and an optional note. As you type, the app says if something similar is already in the library, or if a matching meal is "resting" (archived).

- **Kids** can have 3 suggestions waiting at a time. A **parent's** suggestion goes straight into the library.
- **Parents** see the waiting ones in the **💡 Ideas** tab, with a count there and on **Parent ⚙️**. A parent can fix the name or emoji, then:
  - **Add** it;
  - **Add + next ballot**, which shows it on the next ballot as "Ava's pick";
  - **Bring back** the resting meal it matches;
  - or **Decline** it, with an optional reason that only the person who suggested it sees.
- Everyone sees what happened to their own suggestions under **My ideas**.

## Signing in: QR cards

There are no accounts or passwords. A parent adds each family member and prints a page of cards. Each person scans **their own card** once with their phone, which signs that phone in for good. After that, the shared fridge code (or a bookmark) just opens the app.

- **No printer, or they're away?** Family → tap the person → **Send link**. On a phone it opens the share sheet; on a computer it copies the link. The link is the same as their card: open it once in Chrome or Safari (not inside a chat app, which keeps its own sign-in) and that phone is signed in.
- **Lost card or phone:** Family → **New card**. The old card and link stop working, and the phone they signed in is signed out.
- **Parents** run the week, the library, the family and the settings, and decide on meal ideas. **Kids** vote, browse the library and suggest meals.

Because a card *is* the sign-in, keep cards somewhere private, and **don't put the app on the public internet**. It's meant for your home Wi-Fi, or a VPN such as Tailscale or WireGuard for when you're away.

## Run it

You need Docker, or Node 24+.

```bash
git clone https://github.com/gregfroese/dinner-vote.git
cd dinner-vote
# set TZ and PUBLIC_URL in compose.yaml first (see below)
docker compose up -d --build
```

Then open `http://<your-server>:8080`. The first visit asks you to set up the first parent. After that:

1. **Library:** add the meals your family eats (an emoji is suggested from the name) and roughly when you last had each one.
2. **Family:** add everyone, then **Print all cards + fridge code**. Cut out the cards and stick the fridge code somewhere handy.
3. **Week:** use **Open voting now** for a first try, or turn the weekly schedule on in Settings. The schedule starts **off**, so a half-built library doesn't get a vote.

Without Docker:

```bash
npm install
npm start           # http://localhost:8080, data in ./data
```

### Settings (environment)

| Variable | Default | |
|---|---|---|
| `TZ` | system | Voting opens and closes on local time, so **set this** (e.g. `America/Toronto`). |
| `PUBLIC_URL` | the request's own address | The address the QR cards point to, e.g. `https://dinner.home.example.com`. Set it before printing cards. With an `https` address, sign-in cookies are marked Secure. |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | |
| `DATA_DIR` | `./data` (`/data` in Docker) | The SQLite database lives here. **Back up this folder.** |

`/qr.svg` is the shared "scan to vote" code, which needs no sign-in. Use it on a fridge sign or a wall dashboard. The page footer and `/api/status` show the running version.

## Home Assistant

Copy the YAML from the app's **Settings → Home Assistant** page into `configuration.yaml` and restart Home Assistant. It includes a token the app creates for you. That gives you two sensors:

- `sensor.dinner_tonight`: tonight's meal. Its attributes are `tonight` and `this_week` (the plan, with what's been eaten).
- `sensor.dinner_vote`: `voting`, `closed`, `locked` or `none`. The `vote` attribute has:
  - `done`, `family`, `percent`, `closes_in_hours`
  - `voters[]` (rated / of / done) and `waiting_on[]`
  - `leaderboard[]` (avg, nopes, in_plan) and `plan`

  It also has a `suggestions_waiting` attribute: how many meal ideas are waiting for a parent. (If you added the sensor before v0.4.0, add `suggestions_waiting` to its `json_attributes`, or copy the YAML again.)

**The wall panel** in the clip above is [`docs/home-assistant-view.yaml`](docs/home-assistant-view.yaml). Paste it into a dashboard as a view; it uses only built-in cards. If you write your own markdown cards, use a literal block (`content: |`), not a folded one (`>-`). Folding joins the template's lines, which breaks lists and line breaks.

### Nudge whoever hasn't voted

```yaml
automation:
  - alias: Dinner vote nudge
    triggers:
      - trigger: time
        at: "09:00:00"
    conditions:
      - "{{ now().weekday() == 6 and states('sensor.dinner_vote') == 'voting' }}"
    actions:
      - repeat:
          for_each: "{{ state_attr('sensor.dinner_vote', 'vote').waiting_on }}"
          sequence:
            - action: notify.notify   # swap for each person's phone, a speaker, etc.
              data:
                message: "{{ repeat.item }}, the dinner vote closes at noon 🍽️"
```

## Troubleshooting

**"Local network permission missing", or a popup about "nearby devices" or "devices on your local network".** Newer Android and Chrome versions ask once before a browser talks to anything on your home network, and the app lives there. Tap **Allow**. If someone tapped Don't allow, the page won't load until it's turned back on:

- **Android:** long-press Chrome → App info → Permissions → **Nearby devices** → Allow.
- **Chrome:** tap the icon left of the address bar → Permissions → **Local network access** → Allow.

Then scan the card again. A card works any number of times until a parent makes a new one. If the camera opened the link in the Google app or Lens instead of Chrome, that app needs the permission too. It's easier to open Chrome and scan or type the address there.

**"That card's been replaced."** A parent made a new card for that person. Print it from Family and scan it.

**A phone shows old screens after an update.** Check the version in the page footer, then reload.

## Development

```bash
npm install
npm test            # domain rules + a whole week through the HTTP API on a fake clock
npm run typecheck
npm run dev         # restarts on change
```

The stack is Node 24, which runs the TypeScript directly, with Hono, the built-in `node:sqlite`, and Preact + htm. There's no front-end build step.

- `src/domain/`: pure logic with no I/O. `calendar.ts` handles weeks and the schedule, `ballot.ts` the weekly mix, `ranking.ts` the leaderboard and suggested plan, and `library.ts` the favourites and forgotten filters.
- `src/dinner.ts`: everything the app does (people and cards, the library, the week's lifecycle, and what phones, parents and Home Assistant see). It's backed by SQLite (`src/db.ts`).
- `src/server.ts`: the HTTP layer: cookies, parent-only routes, the Home Assistant bearer token and printable cards.
- `public/`: the pages, served as-is. `vote.js` is the swipe screen, `library.js` the library screen and suggestions, `admin.js` the parent pages, and `emoji.js` the emoji picker.
- `test/`: `domain.test.ts`, `flow.test.ts` and `emoji.test.ts`.

**Releasing:** bump `version` in `package.json`, commit, and push a matching `vX.Y.Z` tag. GitHub Actions then builds the image for `linux/amd64` and `linux/arm64` and publishes it to `ghcr.io/<owner>/<repo>` as `X.Y.Z`, `X.Y`, `X` and `latest`. A pre-release tag such as `v0.5.0-rc.1` is published under that exact version only, and leaves `latest` alone. Every push to `main` publishes `dev`.

## License

[MIT](LICENSE)
