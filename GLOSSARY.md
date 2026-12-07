# Dinner vote

One household picking its weekday dinners together: everyone rates a weekly ballot drawn from the family's meal library, and a parent turns the result into the plan.

## People

**Family member**:
Anyone in the household who has a card and can vote. Every family member is either a parent or a kid.
_Avoid_: User, member, account

**Parent**:
A family member who runs things: the week, the library, the family and the settings, and who approves suggestions.
_Avoid_: Admin

**Kid**:
A family member who isn't a parent. Kids vote, browse the library and make suggestions.
_Avoid_: Child, voter

**Card**:
A family member's personal sign-in, printed as a QR code or sent as a link. Scanning it once signs a phone in as them.
_Avoid_: Login, invite, token

## Meals

**Library**:
Every meal the family has agreed it eats, including archived ones that are kept out of ballots.
_Avoid_: Menu, catalogue, recipe list

**Meal**:
One dish in the library, named the way the family says it, with an emoji.
_Avoid_: Recipe, dish, item

**Suggestion**:
A meal a family member has asked to add to the library. It is waiting until a parent adds it or declines it. A parent's suggestion is added straight away.
_Avoid_: Request, submission, proposal, idea (fine on screen, not in the model)

**Declined**:
What a suggestion is when a parent says not this time, optionally with a reason only its suggester sees.
_Avoid_: Rejected, denied

**Favourite**:
A meal the family has eaten and rates Yes or better on average.
_Avoid_: Popular, top meal

**Forgotten favourite**:
A meal the family likes but hasn't had in two months or more.
_Avoid_: Lost meal, old favourite

**Never-tried**:
A meal in the library that the family hasn't eaten yet.
_Avoid_: New, fresh

## The week

**Ballot**:
The short list of meals the family rates for one week.
_Avoid_: Shortlist, poll

**Pick**:
A meal a family member has had put on the next ballot, shown on it as theirs ("Mom's pick").
_Avoid_: Pin (that's the button, not the thing)

**Plan**:
Which meal is on which night for one week. A parent locks it once voting closes.
_Avoid_: Schedule, menu
