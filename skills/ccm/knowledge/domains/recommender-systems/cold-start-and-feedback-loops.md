# Cold start, exploration, popularity bias and feedback loops

> Read when: new users or new items get bad or empty recommendations, the feed collapses onto bestsellers, metrics degrade with each retrain, adding bandits or exploration, small shops with little data, seasonal catalogues (Ramadan, back-to-school, Eid).

## Cold users
Order of fallbacks, each tested:
1. Context without history: surface, referrer, search query that brought them, landing category, device, region, time. A visitor from a "smartphones" ad should not see a global bestseller list of groceries.
2. Session-based: after 1-3 interactions, item-to-item neighbours of the last viewed items (co-visitation), weighted by recency inside the session.
3. Onboarding signals: 3-5 category or item picks; use them as pseudo-interactions in the CF input.
4. Segment popular: popular in region x category x last 7-14 days.
5. Global popular, time-decayed.
Switch from fallback to the personal model by evidence (e.g. >= 5 interactions), not by account age.

## Cold items
- Content-based neighbours from metadata (category, brand, price band, text embedding of title/description, image embedding) to place the item near similar established items.
- Two-tower with content features on the item side: new items get vectors from features alone; zero or drop the id embedding below a support threshold.
- Exploration budget for new items: reserve slots (or boost by an upper confidence bound) until each new item reaches a minimum number of impressions (e.g. 200-1000 depending on traffic), then let performance decide.
- For marketplaces, cap exposure per seller so one seller's catalogue flood does not crowd out others.
- Arabic/French catalogues: titles mix scripts; normalise text before embedding (see `../arabic-nlp/MODULE.md`) or near-duplicates in two scripts look unrelated.

## Small shops (few hundred users)
- CF is noise below roughly a few thousand interactions; use rules and content: same category + price band, frequently bought together by explicit co-occurrence with minimum support 3, and editorial lists.
- Seasonal and regional popularity beats any model at this size. Measure it anyway on a time split so the upgrade decision later is data-driven.

## Popularity bias
Why it happens: CF factors learn the head first; implicit weighting by raw counts and in-batch negatives without correction amplify it; serving top-K by score shows the head everywhere.
Measure: popularity lift (mean popularity of recommended / consumed), exposure Gini, share of impressions going to the top 1 % of items, coverage over 7 days.
Mitigate in this order:
1. Weighting: BM25 or log1p on counts; cap per-user contribution.
2. Training correction: logQ for sampled softmax; regularise item bias terms.
3. Re-ranking: calibrated lists (match the user's historical category mix), MMR diversity, popularity penalty on the score (score - beta * log popularity, tune beta on the business metric).
4. Exploration slots for the tail.
Do not over-correct: users do want popular items; tune against the online primary metric and watch conversion, not only diversity.

## Feedback loops
Recommenders train on data their own recommendations generated. Each retrain narrows: items shown get clicks, items not shown get none, the model concludes the unshown are bad.
Controls:
- Exploration: epsilon-greedy on a few slots (1-5 % of impressions) or Thompson sampling over candidate scores; log the probability of each shown item.
- Propensity logging at serve time (probability under the serving policy), stored in the impression log.
- Counterfactual training/evaluation with IPS/SNIPS weights (see `evaluation-and-experiments.md`).
- Hold-out users: a small, stable random slice that gets a non-personalised or exploration-heavy policy, giving unbiased data and a long-term baseline.
- Retrain cadence: frequent retrains with no exploration accelerate collapse; monitor coverage and popularity lift per model version.

## Bandits in practice
| Use | Method | Notes |
|---|---|---|
| Few arms (banner variants, 5-20 curated lists) | Thompson sampling with Beta priors on conversion | simple, self-tuning, logs probabilities naturally |
| Many items with features | contextual bandit (linear UCB/TS on item and user features) or epsilon-greedy over the ranker | needs feature logging and propensities |
| Slate (whole page) | rank by model, explore a slot or two | full slate bandits are research-heavy |
Delayed rewards (purchase days later): attribute with a window and update in batches; do not treat "no purchase yet" as failure in real time.

## Repeat consumption
- Groceries, pharmacy, food delivery, music: the best recommendation is often "buy again". Model repeat probability per item from inter-purchase intervals (e.g. median days between purchases of the item by this user) and show "time to restock" items.
- Durable goods (phones, furniture): filter the bought category for a period and recommend accessories instead.
- Decide per category, store the rule in config, test both cases.

## Seasonality and events
- Ramadan, Eid al-Fitr and Eid al-Adha move about 11 days earlier each Gregorian year; popularity windows that span last year's Ramadan mislead in the new year. Compute season flags from a Hijri-aware calendar (see `../time-series-forecasting/MODULE.md`, file `calendar-and-hijri-effects.md`) and use season-matched popularity (this season last year + recent days) during the event.
- During Ramadan, activity shifts to evening and late night in many markets; hour-of-day features and cache TTLs that assume daytime peaks underperform.
- Back-to-school, summer, Black Friday and national holidays: same approach, flags and season-matched baselines.

## Fairness and trust
- Explanations ("because you viewed X") raise trust and expose bugs; show only explanations derived from the user's own history.
- Sensitive categories (health, religion, adult): do not infer interest from a single view; exclude from email and push recommendations unless the user opted in.
- Give users control: "not interested", hide item, reset history; treat these as strong negative signals and as filters, and honour them across devices.

## Sources
- https://research.google/pubs/on-sampled-metrics-for-item-recommendation/
- https://arxiv.org/abs/2507.09331
- https://arxiv.org/abs/1907.06902
