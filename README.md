# Dinner vote

A family app for picking the week's dinners. Each week a ballot is drawn from the meal library: parent pins, forgotten favourites, family favourites and something never tried. Everyone swipes to rate each meal. A short drag right is **Yes** and a long one is **Love it**; a short drag left is **Meh** and a long one is **Nope**. When voting closes, the app suggests a plan from the results, and a parent tweaks and locks it. Home Assistant shows voting progress while the vote is open, and tonight's dinner once the plan is locked.

## How it works

| When (default) | What happens |
|---|---|
| Thu 18:00 | Voting opens for next week (Mon–Fri). A ballot of 10 is built from the library. |
| Thu → Sun | Everyone rates on their phone. HA shows who's done and what's leading. |
| Sun 12:00 | Voting closes, and the app suggests a plan from the best-rated meals. |
| Sun | A parent swaps meals if needed and **locks** the plan. Phones and HA show the plan. |
| After dinner | A parent taps **Eaten** or **Skipped**. Eaten dinners feed "forgotten favourites". |

- **Ratings** are Nope 0, Meh 1, Yes 2 and Love it 3. Meals are ranked by **average** rating, so a meal doesn't pull ahead just because more people have reached it. A Nope is not a veto: it scores 0 and shows 🙅 next to the meal.
- **Ballot mix** (Settings): pins first, then 3 forgotten favourites (well liked, not eaten for 8+ weeks), 4 favourites (not eaten for 3+ weeks), and 1 never-tried meal. Best-rated meals fill any spots left. Anything eaten in the last 14 days is left out.
- **Identity:** each person has a personal QR card. Scanning it once signs that phone in for good. After that, the shared fridge code just opens the app. Lost card or phone: Family → New card. The old card stops working and that phone is signed out.
- **Parents** can open or close voting by hand, edit the ballot, plan, lock, run the library and the family, and print cards. Kids can only vote.

The weekly schedule is **off** on a fresh install, so a half-built library doesn't get a vote. Add meals, then turn the schedule on in Settings, or use "Open voting now".

## Run it

```bash
npm install
npm test            # domain + full-week API tests
npm run dev         # http://localhost:8080, data in ./data
```

With Docker (this is how it's meant to run on the LAN):

```bash
docker compose up -d --build
```

Settings (environment):

| Var | Default | |
|---|---|---|
| `TZ` | system | Voting opens and closes on local time. **Set this.** |
| `PUBLIC_URL` | request origin | The base URL the QR cards point to, e.g. `https://dinner.lan.example.com`. Set it once you have a stable hostname, then print the cards. |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | |
| `DATA_DIR` | `./data` (`/data` in Docker) | The SQLite database lives here. Back up this folder. |

In the homelab it runs as the `dinner` Stack on its own LXC, at `https://dinner.int.home.gregfroese.com` (reachable on home Wi-Fi and the tailnet). The image is built by Komodo from a `vX.Y.Z` tag on this repo. See `stacks/dinner/` in gregfroese/infrastructure.

`/qr.svg` is the shared "scan to vote" code (no sign-in needed), for a fridge sign or a wall dashboard.

First visit: you're asked to set up the first parent. Then go to **Family**, add everyone, and use **Print all cards + fridge code**.

## Home Assistant

Copy the YAML from **Settings → Home Assistant** (it includes your token) into `configuration.yaml` and restart HA. That gives you:

- `sensor.dinner_tonight`: tonight's meal. Attributes are `tonight` and `this_week` (the plan with eaten flags).
- `sensor.dinner_vote`: `voting`, `closed`, `locked` or `none`. The `vote` attribute has `done`, `family`, `percent`, `closes_in_hours`, `voters[]` (rated / of / done), `waiting_on[]`, `leaderboard[]` (avg, nopes, in_plan) and `plan`.

### Dashboard: voting progress

```yaml
type: markdown
title: 🗳️ Dinner vote
content: >-
  {% set v = state_attr('sensor.dinner_vote', 'vote') %}
  {% if v and v.state == 'voting' %}
  **{{ v.done }}/{{ v.family }} done** · {{ v.percent }}% of ratings in · closes in {{ v.closes_in_hours }}h

  {% for p in v.voters %}
  - {{ p.avatar }} **{{ p.name }}** {% if p.done %}✅{% else %}`{{ '█' * (p.rated * 10 // p.of) }}{{ '░' * (10 - p.rated * 10 // p.of) }}` {{ p.rated }}/{{ p.of }}{% endif %}
  {% endfor %}

  **Leading so far**
  {% for l in v.leaderboard %}
  {{ l.rank }}. {{ l.emoji }} {{ l.meal }} · {{ l.avg if l.avg is not none else '–' }}{{ ' 🙅' if l.nopes else '' }}{{ '' if l.in_plan else ' _(below the cut)_' }}
  {% endfor %}
  {% elif v %}
  Voting's closed{{ ' and the plan is locked 🔒' if v.state == 'locked' else ': waiting for a parent to lock the plan' }}.
  {% else %}
  No vote open.
  {% endif %}
```

### Dashboard: tonight and this week

```yaml
type: markdown
content: >-
  {% set t = state_attr('sensor.dinner_tonight', 'tonight') %}
  {% set w = state_attr('sensor.dinner_tonight', 'this_week') %}
  ## Tonight: {{ t.emoji ~ ' ' ~ t.meal if t else 'nothing planned' }}

  {% if w %}{% for d in w.plan %}
  - **{{ d.day }}** {{ d.emoji }} {% if d.eaten %}~~{{ d.meal }}~~{% else %}{{ d.meal }}{% endif %}
  {% endfor %}{% endif %}
```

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

## Code map

- `src/domain/`: pure logic with no I/O. `calendar.ts` handles weeks and the schedule, `ballot.ts` the weekly mix, `ranking.ts` the leaderboard and suggested plan.
- `src/dinner.ts`: everything the app does (people and cards, library, week lifecycle, read models for phones, parents and HA). It's backed by SQLite (`src/db.ts`, built into Node).
- `src/server.ts`: the HTTP layer (Hono): cookies, parent-only routes, the HA bearer token and printable cards.
- `public/`: Preact + htm pages served as-is, with no build step. `vote.js` is the swipe screen and `admin.js` the parent pages.
- `test/`: `domain.test.ts` and `flow.test.ts` (a whole week through the HTTP API on a fake clock).

Needs Node 24+, which runs the TypeScript directly.
