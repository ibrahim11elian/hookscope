---
version: 1
slug: "src-pages-landingpage-tsx"
primary_target: "src/pages/LandingPage.tsx"
related_targets: []
---

# Landing page

Scope: the public landing route (LandingPage.tsx). Visitor mode: Persuade.
Audience: developers debugging a webhook; portfolio reviewers judge the same page. Action: create an inbox (working form in the first viewport).
Proof: the product's real mechanism shown working with labelled synthetic data. No invented users, metrics or claims.

## Direction contract

THESIS: Follow one webhook all the way to localhost. The page refuses the split hero (copy left, screenshot right, logo row, three cards); the mechanism itself is the picture.

OWN-WORLD: the approved app world. Ink #0f0f0e / paper #f4f4f3 grounds, panel surfaces, hairline rules, IBM Plex Sans with Condensed display and Mono only for request data. Colour only for signal: orange live/in-flight, red failure, green success.

STORY: see the exact request, understand why its signature fails, replay it to localhost with no inbound port, then create an inbox.

FIRST VIEWPORT: headline and Create inbox form across the top; below, a full-width sequence diagram with four lifelines (Stripe, Hookscope, agent, localhost:3000). The request card travels along timestamped arrows: captured, signature flagged, agent dials out, replay, 200 OK. On phones the lifelines become a vertical timeline.

FORM: "The request travels", position 3 of the grounded list in round one, locked after two re-rolls with the user's steer: polished, not gimmicky; more visual and motion. seed:3778ad258fcf9f07

SIGNATURE INTERACTION: one orchestrated, looping timeline animation of the request's journey; full final state under reduced motion.
