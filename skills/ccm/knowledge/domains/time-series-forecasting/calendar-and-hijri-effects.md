# Calendar effects: Ramadan, Eid, Hijri dates, weekends and holidays

> Read when: series react to Ramadan, Eid al-Fitr, Eid al-Adha or other Islamic dates; building holiday features or Prophet holiday tables; forecasting for Algeria or other Muslim-majority markets; Friday-Saturday weekends; moving events in general.

## Why Gregorian features fail
The Hijri year is about 354-355 days, so Ramadan and both Eids start about 10-11 days earlier each Gregorian year and cross every Gregorian month in about 33 years. Features like `month == 3` or "same week last year" point at the wrong days. Lag-364 or lag-365 seasonal naive also misses: last year's Ramadan was 11 days later.

Umm al-Qura dates from `hijridate` 2.6.0 (checked by running it, 2026-12):
| Hijri year | 1 Ramadan | 1 Shawwal (Eid al-Fitr) | 10 Dhu al-Hijjah (Eid al-Adha) |
|---|---|---|---|
| 1447 | 2026-02-18 | 2026-03-20 | 2026-05-27 |
| 1448 | 2027-02-08 | 2027-03-09 | 2027-05-16 |
| 1449 | 2028-01-28 | 2028-02-26 | 2028-05-05 |
These are astronomical calendar dates. Algeria (and many countries) start the month on the national moon-sighting announcement, which can differ by one day. Treat calendar-derived dates as estimates, and override them with the announced dates once known, in a small table under version control.

## Sources of dates
- `hijridate` (MIT): Umm al-Qura conversion for 1343-1500 AH (1924-2077); its own README says it is not meant where crescent sighting is required, which is exactly the forecasting caveat above.
- `holidays` 0.111: `holidays.country_holidays("DZ", years=[2026, 2027], language="en_US")` returns Algeria's public holidays, with Islamic ones labelled "(estimated)" (Arabic default labels end with "(تقديري)"); Eid al-Fitr and Eid al-Adha appear as 3 days in 2026-2027 output. Use it for public-holiday flags; still override with announced dates.
- Prophet: `m.add_country_holidays(country_name="DZ")` uses the same `holidays` package; supply your own table when you need Ramadan (Ramadan is a month, not a public holiday, so it is not in public-holiday lists).
- Never hand-type a list of past dates without a test; keep a generated table plus an overrides file.

## Feature set for Ramadan-sensitive series
Build daily flags and counters from the Hijri date of each day:
| Feature | Definition | Captures |
|---|---|---|
| `is_ramadan` | Hijri month 9 | level shift (food up, restaurants daytime down) |
| `ramadan_day` | 1..30, 0 outside | trend inside the month (first days stock-up, mid-month dip) |
| `ramadan_last10` | Ramadan day >= 21 | Eid clothing, gifts, sweets peak |
| `days_to_eid_fitr` | -14..+7 window, else sentinel | pre-Eid rush, post-Eid slump |
| `eid_fitr_day` | 1..3 (public holiday days) | closures, demand collapse in B2B, spikes in leisure |
| `days_to_eid_adha` | -21..+5 | sheep/livestock, spices, freezers, travel |
| `is_mawlid`, `is_ashura`, `is_hijri_new_year` | from Hijri date | smaller local effects |
| `post_ramadan_week` | 1..7 after Eid | recovery |
Also hour-of-day changes: during Ramadan, retail and delivery demand shifts toward the evening after iftar and late night; intraday models need `is_ramadan x hour` interactions or separate daily profiles.

Implementation sketch (pandas, vectorised via a lookup table):
```python
from hijridate import Gregorian
days = pd.DataFrame({"ds": pd.date_range("2022-01-01", "2028-12-31", freq="D")})
h = [Gregorian(d.year, d.month, d.day).to_hijri() for d in days.ds.dt.date]
days["h_month"] = [x.month for x in h]; days["h_day"] = [x.day for x in h]
days["is_ramadan"] = days.h_month.eq(9)
days["ramadan_day"] = days.h_day.where(days.is_ramadan, 0)
eid = days.loc[days.h_month.eq(10) & days.h_day.eq(1), "ds"]          # 1 Shawwal
days = apply_overrides(days, "calendar_overrides.csv")                 # announced dates win
```
Convert once into a calendar table (2,500 rows for 7 years), join on `ds`. The table must extend through the end of the forecast horizon, or the future rows silently get zeros.

## Prophet holiday table
```python
rows = [{"holiday": "eid_fitr", "ds": d, "lower_window": -7, "upper_window": 3} for d in eid_fitr_dates]
rows += [{"holiday": "ramadan_start", "ds": d, "lower_window": -3, "upper_window": 29} for d in ramadan_starts]
m = Prophet(holidays=pd.DataFrame(rows), holidays_prior_scale=10)
m.add_seasonality(name="weekly_ramadan", period=7, fourier_order=3, condition_name="is_ramadan")
```
Prophet needs the holiday rows for past and future dates; the conditional seasonality column (`is_ramadan`) must exist in both the training frame and the future frame (Prophet docs). A Ramadan window of 30 days as one "holiday" gives each day its own coefficient: with only 2-4 Ramadans in history that overfits; prefer a few phase indicators (`ramadan_week`, `last10`) as regressors.

## Weekends and working days in Algeria
- Weekend is Friday-Saturday; Friday midday prayer closes many shops; Sunday is a working day. Day-of-week effects learned from European data are wrong.
- Public holidays include fixed dates (1 January, 12 January Yennayer, 1 May, 5 July, 1 November) and the Islamic estimated ones; use `holidays` for the list rather than memory.
- Bridges: when a holiday falls next to the weekend, adjacent working days lose activity; add `is_bridge` when history shows it.
- School calendar and the summer season (June-August, coastal tourism, diaspora returns) are strong regional effects; get dates from the ministry calendar per year.
- Paydays: public-sector salaries and pensions drive spikes in some categories; add `days_since_payday` when the client can supply the schedule.

## Short history problem
A store with 2 years of data has seen Ramadan twice. Options:
1. Pool across series in a global model: Ramadan effect learned from all stores, scaled per store.
2. Hierarchical/top-down for the event window: forecast the category-region Ramadan profile, distribute by store shares.
3. Multiplicative uplift factors per category from history (ratio of Ramadan weeks to surrounding weeks), applied to a baseline, reviewed by a business owner.
4. Backtest with a cutoff just before last Ramadan to measure event-window error explicitly.

## Other moving events
- Easter, Diwali, Chinese New Year, Hanukkah: same pattern (lunar or lunisolar); use `holidays` or a dedicated table with windows.
- Black Friday: fixed rule (day after US Thanksgiving); in Algeria its effect is mostly e-commerce promos; use promo calendars, not the date alone.
- Sporting events (AFCON, World Cup matches with Algeria) move food delivery and TV sales; add as known-future events when scheduled.

## Tests to keep
- For 3 years, `is_ramadan` days count 29 or 30 and the first day matches the overrides table.
- Calendar table covers `max(ds) + horizon`.
- Holiday features for the forecast horizon are non-null.
- Backtest has a cutoff before at least one Ramadan and one Eid al-Adha; event-window errors reported.

## Sources
- https://pypi.org/project/hijridate/
- https://python-holidays.readthedocs.io/en/latest/_autosummary/holidays.countries.algeria.html
- https://meta.github.io/prophet/docs/seasonality,_holiday_effects,_and_regressors.html
- hijridate 2.6.0 and holidays 0.111 outputs checked by running them (2026-12-19)
