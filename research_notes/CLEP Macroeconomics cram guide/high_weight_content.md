# High-Yield Content Brief: The Four Heaviest-Weighted CLEP Principles of Macroeconomics Sections (Stabilization Policy, Financial Sector, Measurement, National Income & Price Determination)

Research date: 2026-12-19. Primary anchors: the official CLEP exam page (current outline), the official CLEP sample questions, the College Board AP Macroeconomics Course and Exam Description (CED, 2022 edition, which includes sample MC/FRQ items with answer keys), Federal Reserve / St. Louis Fed pages for the current operating framework, BLS for labor definitions, and OpenStax for textbook definitions. Worked numeric examples were written for this brief using the sourced formulas; all arithmetic was rechecked by running the numbers in Python.

---

## Exam blueprint: how much each section weighs, which graphs come up, and typical question stems

### Takeaway
On the current official CLEP outline, the four target sections add up to about 62–81% of the exam: Inflation, Unemployment & Stabilization Policies 20–25%, Financial Sector 15–20%, National Income & Price Determination 15–20%, and Measurement of Economic Performance 12–16%. The test has about 80 multiple-choice questions in 90 minutes, some of them unscored pretest items. The listed skills include graph interpretation and manipulation, so a student needs to know the AD/AS, money market, loanable funds, and Phillips curve graphs well.

### Cited Findings
- Format: "approximately 80 questions" in "90 minutes," and some are unscored pretest questions. The page says nothing about calculator use. — [CLEP Principles of Macroeconomics](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)
- Skills tested (no percentages given): "Understanding of important economic terms and concepts"; "Interpretation and manipulation of economic graphs"; "Interpretation and evaluation of economic data"; "Application of simple economic models." — [CLEP Principles of Macroeconomics](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)
- Current official weights: Basic Economic Concepts 12–15%; Measurement of Economic Performance 12–16%; National Income and Price Determination 15–20%; Financial Sector 15–20%; Inflation, Unemployment, and Stabilization Policies 20–25%; Economic Growth and Productivity 5–10%; Open Economy: International Finance 5–10%. — [CLEP Principles of Macroeconomics](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)
  - Conflict: Peterson's still lists Basic Economic Concepts at 8–12% and Open Economy at 9–13%, which looks like an older version of the outline. Use the College Board page. — [Peterson's](https://testprep.petersons.com/clep-principles-of-macroeconomics)
- Official sub-topics for each target section (verbatim from the CLEP outline):
  - **Measurement (12–16%)**: National income accounts (circular flow; GDP; components of GDP; real vs nominal GDP); inflation measurement and adjustment (price indices; nominal and real values; demand-pull vs cost-push inflation; costs of inflation); unemployment (definition and measurement; types of unemployment; natural rate of unemployment).
  - **National Income & Price Determination (15–20%)**: Aggregate demand (determinants of AD; multiplier and crowding-out effects); aggregate supply (short-run and long-run analyses; sticky vs flexible wages and prices; determinants of AS); macroeconomic equilibrium (real output and price level; short and long run; actual vs full-employment output; business cycle and economic fluctuations).
  - **Financial Sector (15–20%)**: Money, banking, and financial markets (definition of financial assets: money, stocks, and bonds; time value of money (present and future value); measures of money supply; banks and creation of money; money demand; money market; loanable funds market); central bank and control of the money supply (tools of central bank policy; quantity theory of money; real vs nominal interest rates).
  - **Stabilization Policies (20–25%)**: Fiscal and monetary policies (demand-side effects; supply-side effects; policy mix; government deficits and debt); inflation and unemployment (the Phillips curve: short run vs long run; role of expectations).
  - — [CLEP Principles of Macroeconomics](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)
- The official CLEP sample-question set has 12 items. Topics and keys: Q4 what shifts SRAS right (D); Q5 cause of a movement along the SRPC from point R to point S (A); Q6 computing a 2015 price index from a 2010 base-year basket (C); Q7 change in government spending needed to raise GDP by $100 million when MPC = 0.75 (B); Q8 what lowers the real interest rate in the loanable funds market (C); Q9 which Fed action fights inflation (C). The other items cover comparative advantage, supply and demand, price floors, growth policy, depreciation, and capital flows. — [CLEP Sample Questions: Macroeconomics](https://clep.collegeboard.org/prepare-for-an-exam/practice-questions-study-guides/sample-questions-principles-macroeconomics)
  - Q7 solved: multiplier = 1/(1−0.75) = 4, so ΔG = $100M ÷ 4 = **$25 million**. (Computed for this brief; it matches the standard spending-multiplier formula below.)
- The AP Macro CED includes 15 sample MC items with an answer key. Stems that also fit CLEP:
  - "Which of the following is accounted for in the calculation of a country's GDP?" Answer: **changes in inventories**. Distractors: sales of stocks and bonds, changes in product quality, the underground economy, nonmarket activities.
  - "Population 250,000, labor force 200,000, employed 175,000; unemployment rate?" Answer: **12.5%**.
  - "Government raises both taxes and spending by $100 million, MPC 0.8." Answer: **real GDP increases by a maximum of $100 [million]** (balanced-budget multiplier = 1).
  - "Which would lead to an increase in nominal interest rates?" Answer: **contractionary monetary policy accompanied by an increase in money demand**.
  - Economy at point H with output beyond full employment (graph); "most effective to reduce the price level in the short run?" Answer: **increasing interest on reserves**.
  - "Output below potential; central bank decreases its administered interest rates; effect on cyclical unemployment and real income?" Answer: **cyclical unemployment decreases, real income increases**.
  - "Increase in demand for loanable funds best explained by…" Answer: **increase in firms' optimism about the future**.
  - "Both contractionary monetary and contractionary fiscal policy." Answer: **real GDP decreases; change in interest rates indeterminate**.
  - "Recessionary gap; increase real GDP in the SR and decrease the price level in the LR?" Answer: **increase in productivity of resources**.
  - "Business tax credit." Answer: **investment ↑, capital stock ↑, real output ↑**.
  - "Technology improvement." Answer: **PPC and LRAS both shift outward**.
  - "US budget deficit increases; effect on dollar?" Answer: **appreciates because interest rates increase**.
  - — [AP Macroeconomics CED excerpt (©2022), sample questions pp. 134–140](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
- Graphs the AP CED says students must be able to draw and analyze: the PPC; demand and supply; AD-AS (with LRAS and YF); balance sheets (T-accounts); the money market; the **reserve market** (policy-rate vs quantity-of-reserves graph, used for the ample-reserves framework); the loanable funds market; the Phillips curve model (SRPC and LRPC); the foreign exchange market. Graphs to analyze but not draw: business cycle, circular flow, aggregate production function. — [AP Macroeconomics CED excerpt](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
- The AP CED gives the Financial Sector unit an "18–23% AP EXAM WEIGHTING," about the same share CLEP gives it (15–20%). — [AP Macroeconomics CED excerpt](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)

### Inferences
- Stabilization policy, the AD/AS model, and the financial sector are tightly linked; most policy questions run through all three: tool → interest rate → I and C → AD → output and price level → unemployment and SRPC. If the student masters the AD-AS graph, the money market and loanable funds graphs, and the SRPC/LRPC pair, they cover the core of roughly two-thirds of the exam.
- The CLEP sample set and the AP sample set overlap heavily in style: short applied stems ("Which of the following would…"), one-step calculations (multiplier, CPI, unemployment rate), and "effect on X and Y" two-variable answer grids. The AP CED items are a good proxy for CLEP item style. CLEP items use five answer choices (A–E), as the CLEP sample keys run through E.

### Gaps
- The College Board does not publish per-concept frequency data for CLEP, so "most frequently tested" rests on the official outline, the official sample items, and AP alignment.
- The CLEP exam page says nothing about calculator availability. (Exam logistics are covered by other research threads.)

---

## What are the formulas needed, with a worked example of each?

### Takeaway
About 15 formulas cover nearly every calculation in these sections. All of them are one- or two-step arithmetic. The highest-yield ones are the spending, tax, and balanced-budget multipliers; the money multiplier (multiply excess reserves, not the deposit); CPI/deflator and inflation rate; nominal → real conversion; unemployment rate and LFPR; Fisher (real = nominal − inflation); and MV = PY.

### Cited Findings

**Formula sheet.** Each formula is sourced. The worked numbers were written for this brief and verified.

1. **GDP (expenditure approach): GDP = C + I + G + NX, where NX = X − M.** Transfer payments are excluded from G. In OpenStax's US data, C is about 67% of GDP and is the largest component; net exports are negative (about −3%). — [OpenStax Macro 3e §6.1](https://openstax.org/books/principles-macroeconomics-3e/pages/6-1-measuring-the-size-of-the-economy-gross-domestic-product)
   - *Example:* C = 700, I = 200, G = 150, X = 80, M = 100 → NX = −20 → GDP = **1,030**.
2. **Real GDP = Nominal GDP ÷ (GDP deflator/100); deflator = (Nominal ÷ Real) × 100.** The AP scoring guideline computes Fehran's 2012 real GDP as "($225,000/125) × 100 = $180,000." — [AP CED FRQ 2 scoring](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
   - *Example (two goods, base year = Year 1):* Year 1: 10 apples at $1 and 5 oranges at $2, so nominal = real = $20. Year 2: 12 apples at $1.50 and 6 oranges at $2.50, so nominal = $18 + $15 = **$33**. Real (Year 1 prices) = $12 + $12 = **$24**. Deflator = 33/24 × 100 = **137.5**. Real growth = 24/20 − 1 = **20%**. Nominal growth = 65%, but most of that is price increases.
3. **Inflation rate = (Index_new − Index_old) ÷ Index_old × 100.** AP scoring: "[(125−100)/100] × 100 = 25%." — [AP CED FRQ 2 scoring](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
   - *Example:* CPI goes from 120 to 126 → (126 − 120)/120 = **5%**. Trap: a 6-point change is not 6%.
4. **Price index (CPI) = (Cost of fixed basket in current year ÷ Cost of same basket in base year) × 100.** CLEP sample Q6 asks for exactly this calculation. — [CLEP Sample Questions](https://clep.collegeboard.org/prepare-for-an-exam/practice-questions-study-guides/sample-questions-principles-macroeconomics)
   - *Example:* The basket costs $50 in the base year and $60 now → CPI = **120**, meaning prices are 20% above the base year. The base year's index is always 100.
5. **Real value = Nominal value ÷ (Price index/100).**
   - *Example:* $50,000 income when CPI = 125 → **$40,000** in base-year dollars.
6. **Real GDP per capita = Real GDP ÷ population** (standard of living). The AP scoring guideline concludes that Fehran's standard of living "stayed the same" because real GDP per capita "stayed at $1,500" ($150,000/100 in 2011 and $180,000/120 in 2012). — [AP CED FRQ 2 scoring](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
7. **Unemployment rate = Unemployed ÷ Labor force × 100; Labor force = Employed + Unemployed** (civilian noninstitutional population, age 16+). — [BLS: How the Government Measures Unemployment](https://www.bls.gov/cps/cps_htgm.htm). **LFPR = Labor force ÷ civilian noninstitutional population (16+) × 100.** — [BLS CPS Definitions](https://www.bls.gov/cps/definitions.htm)
   - *Example:* Adult population 200M, employed 150M, unemployed 10M → LF = 160M; UR = 10/160 = **6.25%**; LFPR = 160/200 = **80%**.
   - *Discouraged-worker twist:* 2M of the unemployed stop looking. Unemployed falls to 8M and LF to 158M, so UR = 8/158 ≈ **5.06%** (it falls, which is misleading) and LFPR = **79%**.
   - *AP item:* employed 175,000, LF 200,000 → unemployed 25,000 → **12.5%**. Population (250,000) is a distractor. — [AP CED Q4](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
8. **MPC + MPS = 1; MPC = ΔC/ΔYd; spending (expenditure) multiplier = 1/MPS = 1/(1 − MPC).** — [Albert.io Multipliers review](https://www.albert.io/blog/multipliers-ap-macroeconomics-review-2/)
   - *Example:* Disposable income rises $1,000 and consumption rises $800 → MPC = 0.8, MPS = 0.2, multiplier = **5**. A $10B rise in G (or in I, or in autonomous C) → max ΔGDP = **$50B**.
   - *Consumption function:* C = a + b·Yd, for example C = 200 + 0.75Yd. At Yd = 1,000: C = **950** and saving S = Yd − C = **50**. Here a is autonomous consumption and b is the MPC.
9. **Tax multiplier = −MPC/MPS.** Example from source: MPC 0.8 → tax multiplier **−4** vs spending multiplier **5**. The spending multiplier is always 1 larger in absolute value because part of a tax change is saved, not spent, in the first round. — [Albert.io Multipliers review](https://www.albert.io/blog/multipliers-ap-macroeconomics-review-2/); [Khan Academy summary via LessonPlanet](https://lessonplanet.com/teachers/khan-academy-tax-multiplier-mpc-and-mps)
   - *Example:* MPC 0.8, $10B tax cut → ΔGDP = −4 × (−10) = **+$40B**.
   - *Closing a gap:* A recessionary gap of $200B with MPC 0.8 needs ΔG = 200/5 = **$40B**, or a tax cut of 200/4 = **$50B**, or transfers of $50B (transfers use the tax multiplier).
10. **Balanced-budget multiplier = 1:** an equal rise in G and T raises GDP by the amount of the rise. — [Albert.io](https://www.albert.io/blog/multipliers-ap-macroeconomics-review-2/); [BU ECI Study Guide Ch. 10](https://www.bu.edu/eci/files/2020/08/SSG_Ch-10.pdf)
    - *Example (AP CED Q5):* G and T both rise $100M, MPC 0.8 → +$500M from G and −$400M from T → net **+$100M**. — [AP CED Q5, key C](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
11. **Required reserves = rr × demand deposits; excess reserves = total reserves − required reserves; max money multiplier = 1/rr; maximum new money = excess reserves × (1/rr).** "Only excess reserves get multiplied." From a $1,000 cash deposit at rr = 10%, excess reserves are $900 and "the most new money the banking system can create is $900 × 10 = $9,000." — [Albert.io Unit 4 cheat sheet](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/). The CED says: "The money multiplier is the ratio of the money supply to the monetary base"; "The maximum value of the money multiplier can be calculated as the reciprocal of the required reserve ratio"; and the simple multiplier "may be overstated because it does not take into account a bank's desire to hold excess reserves or the public holding more currency." — [AP CED POL-2.A.5–8](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
    - *CED T-account example:* Bank A has deposits of $100,000, required reserves of $10,000 (so rr = 10%), and excess reserves of $5,000. A single bank can lend **$5,000**, its excess reserves. The banking system can create up to $5,000 × 10 = **$50,000**. — [AP CED Appendix](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf) (computation added)
    - *Fed open-market purchase of $1,000, rr = 10%:*
      - If the Fed buys from a bank, excess reserves rise $1,000 → max ΔMs = **$10,000**.
      - If it buys from the public, the $1,000 deposit is itself new money (bonds aren't money). The bank then has $900 in excess reserves → +$9,000, so total max ΔMs = **$10,000**.
      - A cash deposit of $1,000 creates at most **$9,000** of new money, because the cash was already counted in M1.
    - Other ratios: rr = 20% → multiplier 5; rr = 12.5% → multiplier 8.
12. **Quantity theory / equation of exchange: M × V = P × Y** (some sources write MV = PQ). It is an identity that defines velocity as nominal output ÷ money. Holding V constant, if M grows faster than real output, P must rise. — [Wikipedia: Quantity theory](https://www.wikipedia.org/wiki/Quantity_theory); [St. Louis Fed On the Economy](https://www.stlouisfed.org/on-the-economy/2014/september/what-does-money-velocity-tell-us-about-low-inflation-in-the-us)
    - *Level example:* M = $2T, V = 5 → nominal GDP (PY) = **$10T**. If P = 2, real output Y = **5T**.
    - *Growth-rate version:* %ΔM + %ΔV ≈ %ΔP + %ΔY. Money grows 6%, V is constant, real GDP grows 2% → inflation ≈ **4%**.
13. **Fisher relation:** nominal rate ≈ expected real rate + expected inflation; after the fact, real rate = nominal − actual inflation. — [Albert.io Unit 4](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
    - *Example:* A loan at 7% nominal with 3% expected inflation → expected real rate **4%**. If inflation turns out to be 5%, the realized real rate is **2%**, so the borrower gains and the lender loses (see the inflation-redistribution section).
14. **Present value: PV = FV/(1 + r)^n; future value: FV = PV(1 + r)^n.** As r rises, PV falls. — [Math Is Fun: Present Value](https://mathsisfun.com/money/present-value.html); [LibreTexts: Present and Future Value](https://biz.libretexts.org/Bookshelves/Finance/Book%3A_Finance_Banking_and_Money/04%3A_Interest_Rates/4.02%3A_Present_and_Future_Value). Time value of money is on the CLEP outline. — [CLEP outline](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)
    - *Examples:* $1,100 received in 1 year at 10% → PV = **$1,000**. $1,000 due in 2 years at 6% → 1,000/1.1236 ≈ **$890**.
15. **Bond price vs interest rate:** "Rates and bond prices always move in opposite directions." — [Albert.io Unit 4](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
    - *Example:* A bond paying $1,100 in one year costs $1,000 when market rates are 10%. If market rates rise to 12%, its price falls to 1,100/1.12 ≈ **$982.14**.
    - *Perpetual-bond example:* a bond paying $50/yr is worth $50/0.05 = **$1,000** at 5% and $50/0.10 = **$500** at 10%.
16. **Rule of 70: doubling time ≈ 70 ÷ growth rate (in %).** At 5% growth the rule gives 14 years; the exact figure is about 13.86. — [MRU / textbook Rule-of-70 handout (McGraw-Hill)](https://highered.mheducation.com/sites/dl/free/0077337727/883828/8_1_Rule_of_70.pdf); [Marginal Revolution University](https://mruniversity.com/dictionary-economics/rule-of-70-definition)
    - *Examples:* 2% growth → **35 years**; 3.5% → **20 years**.

### Inferences
- The multiplier formulas assume a simple closed economy with no income taxes and no imports. CLEP/AP questions say "maximum" change for that reason, as the CED Q5 wording does. Real-world multipliers are smaller because of leakages and crowding out.
- Transfer payments (unemployment benefits, Social Security) and tax changes work through the tax multiplier (MPC/MPS), not the spending multiplier. Questions often test that difference.
- If an item gives "MPS = 0.25," students should compute 1/0.25 = 4 directly. Questions sometimes give MPS and not MPC to catch people who use 1/MPC.

### Gaps
- No CLEP-specific formula sheet is published. This list is assembled from the outline plus AP/textbook sources.
- The OpenStax CPI section (§9.2) could not be fetched, so the CPI-bias discussion (substitution, quality, new goods) is unsourced here. It is listed under the trick-question section as standard content to verify.

---

## What is and isn't counted in GDP?

### Takeaway
GDP counts the market value of final goods and services newly produced inside the country this year. Excluded: intermediate goods, used/secondhand sales, transfer payments, purely financial transactions (stocks, bonds), nonmarket household production, and the underground/illegal economy (which should count but isn't measured). Inventory changes are counted in I. On the AP sample item, "changes in inventories" was the correct answer.

### Cited Findings
- Definition: GDP is "the value of all final goods and services produced within a country in a given year." — [OpenStax Macro 3e §6.1](https://openstax.org/books/principles-macroeconomics-3e/pages/6-1-measuring-the-size-of-the-economy-gross-domestic-product)
- Excluded: intermediate goods ("goods that go into producing other goods"); used goods ("produced in a previous year"); transfer payments ("payment by the government to individuals, are not included"); buying stocks and bonds, which is not investment in the GDP sense; household production, because it isn't sold in a market; and the underground and illegal economy, which is hard to track (Schneider estimated it at about 6.6% of US GDP in 2013). — [OpenStax Macro 3e §6.1](https://openstax.org/books/principles-macroeconomics-3e/pages/6-1-measuring-the-size-of-the-economy-gross-domestic-product)
- Investment (I) includes "business purchases of new capital goods, residential construction, and inventories." — [OpenStax Macro 3e §6.1](https://openstax.org/books/principles-macroeconomics-3e/pages/6-1-measuring-the-size-of-the-economy-gross-domestic-product)
- AP sample item: "Which of the following is accounted for in the calculation of a country's GDP?" Answer: **(B) Changes in inventories**. Distractors: sales of stocks and bonds, changes in product quality, the underground economy, nonmarket activities. — [AP CED Q3](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
- Measurement sub-topics include the circular flow, components of GDP, and real vs nominal GDP. — [CLEP outline](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)

### Inferences
- High-frequency "is it in GDP?" cases:
  - **A new house** counts in I (residential investment).
  - **A used car** is not counted, though a dealer's commission or markup on it is a current service and does count.
  - **A share of stock** is not counted, though a broker's fee is a service and does count.
  - **Social Security checks** are not counted (transfer).
  - **A government-paid teacher's salary** counts in G (purchase of services).
  - **Tires bought by Ford for new cars** are not counted separately (intermediate). Tires bought by a consumer for their own car count in C (final).
  - **A US-owned factory abroad**: its output is not in US GDP (GDP is about location; GNP is about ownership).
  - **An unsold car produced this year** counts in I as an inventory increase.
  - **An imported good**: it shows up in C, I, or G and is subtracted again in M, so its net effect on US GDP is zero.
- "Investment" in macro means new physical capital, construction, and inventories. It does not mean buying financial assets, a classic wording trap.

### Gaps
- An income-approach worked example (wages + rent + interest + profit + adjustments) was not sourced in this session. It is lower-yield on CLEP than the expenditure approach.

---

## Types of unemployment, natural rate, discouraged workers; types of inflation; who is helped/hurt by unanticipated inflation

### Takeaway
The natural rate is frictional plus structural unemployment, the rate the economy has at full employment. Cyclical unemployment is the recession part and is zero at full employment. Discouraged workers are not in the labor force, so their exit lowers the measured unemployment rate. Unanticipated inflation redistributes from lenders, savers, and people on fixed incomes to borrowers.

### Cited Findings
- To be unemployed you must have no job, "have actively looked for work in the prior 4 weeks, and [be] currently available for work." Workers expecting recall from temporary layoff count as unemployed. Anyone who "did any work at all for pay or profit" counts as employed, including part-time and temporary workers and unpaid family workers putting in 15+ hours/week in a family business. The population counted is the "civilian noninstitutional population 16 years and over." — [BLS: How the Government Measures Unemployment](https://www.bls.gov/cps/cps_htgm.htm)
- Discouraged workers "are a subset of the marginally attached." They want a job and are available but have stopped searching because they believe no jobs exist. The marginally attached are "people who say they want a job, but who have recently stopped looking for work." People working part-time for economic reasons are counted as employed and feed into U-6. — [BLS CPS Definitions](https://www.bls.gov/cps/definitions.htm); [BLS HTGM](https://www.bls.gov/cps/cps_htgm.htm)
- The natural rate is "the rate of unemployment that the economic, social, and political forces in the economy would cause even when the economy is not in a recession." The economy is at full employment "when the actual unemployment rate is equal to the natural unemployment rate." Frictional unemployment occurs "as workers move between jobs." Structural unemployment occurs when individuals lack skills valued by employers, or when demand shifts permanently away from a type of skill. The natural rate is "not a physical and unchanging law of nature." — [OpenStax Principles of Economics 3e §21.4](https://openstax.org/books/principles-economics-3e/pages/21-4-what-causes-changes-in-unemployment-over-the-long-run) (OpenStax 2e wording via search results)
- A CUNY open text says plainly that frictional plus structural equals the natural rate. — [CUNY Pressbooks Macroeconomics](https://pressbooks.cuny.edu/macroeconomics/?p=274)
- Unanticipated inflation: "when interest rates are fixed, rises in the rate of inflation tend to penalize suppliers of financial capital" while "demanders of financial capital end up better off"; "the borrower's benefit from inflation is the lender's loss." It hurts "anyone who has financial assets invested in a way that the nominal return does not keep up with inflation." Wage increases "may lag behind inflation for a year or two," and minimum-wage workers lose purchasing power. — [OpenStax Macro 3e §9.4](https://openstax.org/books/principles-macroeconomics-3e/pages/9-4-the-confusion-over-inflation)
- The CLEP outline lists "Demand-pull versus cost-push inflation" and "Costs of inflation" by name. — [CLEP outline](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)
- Supply shocks, "like the mid-1970s oil crisis," brought "stagflation" into the vocabulary. — [OpenStax Macro 3e §12.3](https://openstax.org/books/principles-macroeconomics-3e/pages/12-3-the-phillips-curve)

### Inferences
These are standard principles-level classifications, not separately sourced this session.
- **Frictional** examples: a new graduate searching for work; someone who quit to find a better job.
- **Structural** examples: a coal miner displaced by automation or a shift away from coal; a typist replaced by software; a skills or location mismatch.
- **Cyclical** example: a factory worker laid off in a recession because AD fell.
- **Seasonal**, if offered as a choice, is usually grouped with frictional.
- **Demand-pull** inflation: AD shifts right, so the price level and real GDP both rise (in the short run). Causes include excess money growth, a government spending boom, and consumer optimism.
- **Cost-push** inflation: SRAS shifts left because of higher input costs (an oil shock, wage increases), so the price level rises while real GDP falls. That combination is stagflation.
- Hurt by unanticipated inflation: lenders at fixed rates, savers, people on fixed (non-indexed) pensions or incomes, holders of cash. Helped: borrowers at fixed rates, including the government as a debtor.
- Anticipated inflation is largely built into nominal rates through Fisher, so redistribution comes mainly from the unanticipated part.
- Costs of inflation include menu costs (reprinting prices), shoe-leather costs (effort to hold less cash), and uncertainty that distorts planning.
- Natural rate ≠ 0%. When actual unemployment is below the natural rate, the economy is past full employment (inflationary gap). When it is above, there is a recessionary gap with positive cyclical unemployment.

### Gaps
- Primary-source definitions of menu and shoe-leather costs and of COLA/indexing were not retrieved (OpenStax §9.5 was not fetched).

---

## SR vs LR Phillips curve, stagflation, supply shocks; crowding out; automatic stabilizers; lags; Keynesian vs classical; supply-side/Laffer

### Takeaway
The short-run Phillips curve (SRPC) slopes downward, a tradeoff between inflation and unemployment. The long-run Phillips curve (LRPC) is vertical at the natural rate.
- **AD shifts** cause movements along the SRPC.
- **SRAS shifts** (supply shocks, changes in inflation expectations) shift the SRPC. A negative supply shock moves the SRPC right/up, which is stagflation.

Fiscal expansion can crowd out private investment through higher real interest rates in the loanable funds market. Automatic stabilizers act with no new legislation. Discretionary fiscal policy suffers from recognition, legislative, and implementation lags.

### Cited Findings
- "A Phillips curve illustrates a tradeoff between the unemployment rate and the inflation rate." When policymakers tried to exploit the tradeoff in the 1970s, "the result was an increase in both inflation and unemployment." Supply shocks ("the mid-1970s oil crisis") and changes in inflation expectations "cause the aggregate supply curve, and thus the Phillips curve, to shift." The tradeoff can seem to exist when people expect no inflation, but "when they realize inflation is occurring, the tradeoff disappears." The downward-sloping curve is valid only for the short run. — [OpenStax Macro 3e §12.3](https://openstax.org/books/principles-macroeconomics-3e/pages/12-3-the-phillips-curve)
- The CLEP outline lists "The Phillips curve: short run versus long run" and "Role of expectations," and CLEP sample Q5 asks what causes a movement from R to S along the SRPC. — [CLEP outline](https://clep.collegeboard.org/clep-exams/principles-macroeconomics); [CLEP samples](https://clep.collegeboard.org/prepare-for-an-exam/practice-questions-study-guides/sample-questions-principles-macroeconomics)
- The AP CED's Phillips curve model shows the SRPC crossing a vertical LRPC. Sample Q14 asks for the unemployment rate on the SRPC at a given inflation rate (inflation 6% → unemployment 2%, key B). FRQ 1 gives expected inflation 4%, actual unemployment 5%, natural rate 6% (an inflationary gap). The scoring guideline credits "short-run aggregate supply will decrease in the long run as a result of an increase in nominal wages, input prices, and/or inflationary expectations." — [AP CED](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
- AP Chief Reader reports name these common errors:
  - Missing or incorrect axis labels on the Phillips curve graph.
  - Wrong SRPC/LRPC relationships.
  - (2016) Being unable to explain how the SRPC shifts when actual unemployment exceeds the natural rate.
  - (2023) Confusing the tax multiplier with the government spending multiplier.
  - — [AP16 Student Performance Q&A](https://secure-media.collegeboard.org/digitalServices/pdf/ap/ap16_macroeconomics_student_performance_qa.pdf); [AP17 Chief Reader Report](https://secure-media.collegeboard.org/digitalServices/pdf/ap/ap17-chief-reader-report-macroeconomics.pdf); [AP23 CR Report Set 1](https://apcentral.collegeboard.org/media/pdf/ap23-cr-report-macro-set-1.pdf) / [Set 2](https://apcentral.collegeboard.org/media/pdf/ap23-cr-report-macro-set-2.pdf) (findings from search-result summaries; I did not read the reports in full)
- Crowding out: "If an expansionary fiscal policy also causes higher interest rates, then firms and households are discouraged from borrowing and spending, reducing aggregate demand." OpenStax 2e names "implementation lag, legislative lag, and recognition lag" as reasons for wariness about discretionary fiscal policy. — [OpenStax Macro 2e Ch.17 Key Concepts](https://openstax.org/books/principles-macroeconomics-2e/pages/17-key-concepts-and-summary). The recognition lag is "the time it takes to determine that a recession has occurred." — [OpenStax Econ 3e §30.6](https://openstax.org/books/principles-economics-3e/pages/30-6-practical-problems-with-discretionary-fiscal-policy)
- Automatic stabilizers shift "in response to economic events without any further legislation." — [OpenStax Macro AP 2e Ch.17 key terms](https://openstax.org/books/principles-macroeconomics-ap-courses-2e/pages/17-key-terms)
- In loanable funds, a "larger government deficit" raises the real interest rate, "and higher rates can reduce private investment." An investment tax credit shifts loanable-funds demand right, raising both the real rate and quantity. — [Albert.io Unit 4](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
- AP sample Q15: a larger US budget deficit makes the dollar **appreciate because interest rates increase**. Q10: contractionary monetary plus contractionary fiscal policy → real GDP falls and the interest-rate change is **indeterminate** (monetary pushes rates up while fiscal surpluses push them down). — [AP CED](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
- The CLEP outline includes "Sticky versus flexible wages and prices," "Supply-side effects," "Policy mix," and "Government deficits and debt." — [CLEP outline](https://clep.collegeboard.org/clep-exams/principles-macroeconomics)
- Deficit vs debt: when outlays exceed taxes, "a government adds to the national debt when it runs a budget deficit" (AP FRQ 2(d) scoring). — [AP CED](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)

### Inferences
**Cause-and-effect chains.** These are built from the sourced chains in the CED and Albert.io; directions are standard.

- **Expansionary fiscal policy** (G↑, T↓, or transfers↑): AD → right; real GDP↑, price level↑, unemployment↓; the economy moves up and to the left along the SRPC. The budget deficit grows, government borrowing↑, loanable-funds demand↑ (or national-savings supply↓), real r↑, and private I↓ (crowding out). That partly offsets the AD increase. In an open economy: r↑ → capital inflows → currency appreciates → NX↓.
- **Contractionary fiscal policy** (G↓, T↑): the reverse.
- **Demand shocks**: a negative demand shock (AD left) moves the economy down and to the right along the SRPC (unemployment↑, inflation↓).
- **Negative supply shock** (oil price↑): SRAS → left; price level↑ and real GDP↓ (stagflation); SRPC → right/up.
- **Positive supply shock or productivity↑**: SRAS → right; price level↓ and real GDP↑; SRPC → left/down. A lasting productivity gain also shifts LRAS right.
- **Long-run self-correction (no policy):**
  - Inflationary gap (Y > YF, unemployment < natural rate): nominal wages and expected inflation rise → SRAS left → back to YF at a higher price level. The SRPC shifts up/right; the economy returns to the LRPC at a higher inflation rate.
  - Recessionary gap: wages and input prices fall → SRAS right → back to YF at a lower price level. The SRPC shifts down/left.
- **LRPC and LRAS**: both are vertical, at the natural rate and at full-employment output YF respectively. Each is the other's mirror image. Only supply-side changes (labor force, capital, technology, institutions) shift them.
- **Automatic stabilizers** (standard examples, not separately sourced): progressive income tax revenue falls automatically in recessions; unemployment insurance and SNAP payments rise automatically. They dampen the business cycle with no lag from Congress.
- **Policy lags**: discretionary fiscal policy has long inside lags (recognition and legislation). Monetary policy is faster to decide but has long outside (impact) lags.
- **Schools of thought** (standard textbook framing, not separately sourced):
  - **Keynesians**: prices and wages are sticky, so AD drives short-run output, and active fiscal and monetary policy can close gaps.
  - **Classical / new classical**: wages and prices are flexible and the economy self-corrects to YF. Policy mainly affects prices in the long run; LRAS is vertical.
  - **Monetarists**: "money supply growth drives inflation" (MV = PY with stable V), and they prefer steady money-growth rules.
  - **Supply-siders**: tax cuts raise incentives to work, save, and invest, shifting AS and LRAS right. The Laffer curve claims that at very high tax rates a cut can raise revenue. On CLEP, expect only a definitional supply-side or Laffer question.
- **Policy mix**: if a question pairs expansionary fiscal with contractionary monetary policy, the effect on interest rates is clear (↑) and the effect on output is ambiguous. If it pairs contractionary of both, the effect on output is clear (↓) and on rates ambiguous (AP Q10).

### Gaps
- No primary source fetched in this session lays out Keynesian vs classical vs monetarist positions or the Laffer curve; these lines are standard textbook content for the report writer to check.
- The exact wording of the automatic-stabilizer examples comes from standard texts, not a fetched page.

---

## Fed tools and the chain of effects; bond prices vs interest rates; M1 vs M2 (2020 change); functions of money; how the current Fed framework differs from textbook treatment

### Takeaway
Exams still teach the three classic tools: open market operations, the discount rate, and the reserve requirement (with the money multiplier 1/rr). But since March 26, 2020 the Fed's reserve requirement has been **0%**, and the Fed now runs an **ample-reserves** framework. In it, the main tool is the **interest on reserve balances (IORB)** rate, with the overnight reverse repo (ON RRP) rate as a supplementary floor. The 2022 AP CED now teaches both regimes and says plainly that the US has ample reserves and that interest on reserves is the Fed's key tool. CLEP-style items may use either framing.

M1 has included savings deposits since May 2020. On a strict current definition, "in M2 but not M1" means small time deposits (CDs) and retail money market funds.

### Cited Findings
- Reserve requirement: the Board lowered reserve requirement ratios to **zero percent effective March 26, 2020** (announced March 15, 2020), which "eliminated reserve requirements for all depository institutions" and cut required reserves by about $200 billion. Before that, net transaction accounts had a 0% exemption tier, a 3% low-reserve tranche, and 10% above that. — [Federal Reserve: Reserve Requirements](https://www.federalreserve.gov/monetarypolicy/reservereq.htm)
- Current implementation: "Today, the Fed implements monetary policy with ample reserves and relies on one of its administered rates." IORB is "the primary tool." The ON RRP rate "acts like a floor for the FFR." Open market operations are now "an important tool for ensuring that reserves remain ample" rather than daily fine-tuning. The discount rate is set above the target range and acts as a ceiling (weakened by the stigma of borrowing). "As of March 26, 2020, reserve requirements have been set to zero." — [St. Louis Fed, "The Fed's New Monetary Policy Tools"](https://www.stlouisfed.org/publications/page-one-economics/2020/08/03/the-feds-new-monetary-policy-tools)
- Why this differs from the textbook model: with scarce (limited) reserves, the vertical supply curve crosses the steep part of reserve demand, so OMOs that shift supply move the federal funds rate. With ample reserves, supply crosses the flat part, and "small shifts of the supply curve have little or no effect on the FFR." Banks won't lend reserves for less than the risk-free IORB, and arbitrage keeps the FFR from falling far below it. So "the Federal Reserve can steer the FFR into the target range set by the FOMC by adjusting the IORB rate." — [St. Louis Fed](https://www.stlouisfed.org/publications/page-one-economics/2020/08/03/the-feds-new-monetary-policy-tools). The Fed has used the ample-reserves framework since 2019, and reserve demand "flattens out near the administered rates." — [Brookings](https://www.brookings.edu/articles/the-feds-ample-reserves-framework/) (via search summary)
- The AP CED's official language (POL-1.D.2): "The tools of monetary policy may include the central bank's discount rate and other administered interest rates (e.g., interest on reserves), open market operations, and the required reserve ratio. The tools used and the way in which they are implemented differ between economies that have limited reserves… and economies that have ample reserves… (The banking system in the United States has ample reserves, and the Federal Reserve's key policy tool is interest on reserves.)"
  - POL-1.D.3–4: an open-market purchase (sale) raises (lowers) reserves and the monetary base. With limited reserves, the effect on the money supply is larger than on the base because of the money multiplier.
  - POL-1.D.5: central banks target an overnight interbank rate (in the US, the federal funds rate).
  - POL-1.D.6: "In an economy with limited reserves, the central bank can influence the nominal interest rate by changing the money supply. In an economy with ample reserves, changes in the money supply do not effectively change the nominal interest rate; instead, the central bank can influence the nominal interest rate by changing its administered interest rates."
  - — [AP Macroeconomics CED (©2022)](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
- AP still tests the reserve requirement: sample Q7 offers both "Increasing interest on reserves" (correct, to lower the price level) and "Decreasing the required reserve ratio" (expansionary, wrong). The CED appendix T-account uses a 10% requirement. FRQ 1 (ample reserves, fighting inflation) is scored as "increase its administered interest rates (e.g., increase interest on reserves)," and its effects are: price of previously issued bonds **decreases**; real output **decreases** because higher nominal rates reduce interest-sensitive C and I and so AD; net financial capital **inflows**; the currency **appreciates**; exports fall. — [AP CED](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)
- Monetary-policy chains (Albert.io AP Unit 4):
  - Limited reserves, open-market purchase: reserves up, money supply shifts right by more than the monetary base, interest rate falls.
  - Ample reserves, recessionary gap: IORB↓ → fed funds and mortgage rates↓ → investment and interest-sensitive consumption↑ → AD right → real GDP↑, unemployment↓.
  - A Fed bond sale shifts Ms left and raises the nominal rate.
  - Money market: Ms is vertical because "the central bank sets it regardless of the interest rate." Money demand slopes down (higher opportunity cost of holding money) and shifts right when the price level or real GDP rises.
  - The money market uses the **nominal** rate; loanable funds uses the **real** rate.
  - Loanable funds supply comes from households, government surpluses, and foreign lenders. National saving = private + public saving.
  - — [Albert.io Unit 4 Cheat Sheet](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
- M1/M2:
  - Current H.6 treatment: beginning May 2020, M1 = currency + demand deposits + **other liquid deposits (including savings deposits)**. The February 2021 H.6 release merged "Savings deposits" into M1 retroactively to May 2020. — [Federal Reserve H.6 release, Feb. 2021](https://www.federalreserve.gov/releases/H6/20210223/) (wording from a search-result snippet of the H.6 releases; the H.6 technical Q&A page returned 404)
  - Albert.io: "savings deposits have been counted in M1 since 2020"; M2 = M1 + small time deposits (CDs under $100,000) + retail money market funds; monetary base = currency in circulation + bank reserves. — [Albert.io Unit 4](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
- Functions of money: medium of exchange, unit of account, store of value. — [Albert.io Unit 4](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
- Bond prices and interest rates move in opposite directions. When rates rise, existing bonds lose value. — [Albert.io Unit 4](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
- CLEP sample Q9 asks which Fed action addresses inflation (key C), and Q8 asks what lowers the real interest rate in the loanable funds market (key C). — [CLEP samples](https://clep.collegeboard.org/prepare-for-an-exam/practice-questions-study-guides/sample-questions-principles-macroeconomics)

### Inferences
**Master chain to memorize:**
- **Expansionary monetary policy** has four exam answer choices:
  - Buy bonds (OMO purchase).
  - Lower the discount rate.
  - Lower the reserve requirement.
  - Lower IORB.
  - Then: reserves and Ms↑ (limited-reserves model) or administered rates↓ (ample) → nominal interest rate↓ (and bond prices↑) → investment and interest-sensitive consumption↑ → AD right → real GDP↑, price level↑, unemployment↓.
  - Open economy: r↓ → capital outflow → currency depreciates → exports↑ (NX↑), which reinforces the AD shift.
- **Contractionary monetary policy** is the exact reverse: sell bonds, raise the discount rate, raise rr, or raise IORB.
- "Which tool is used most often?" Older textbook answer: OMOs. Current US answer: IORB (the administered rate). If both appear as choices, read the stem for "ample reserves," which signals IORB. A plain "most commonly used" stem in an older-style bank likely expects OMOs.
- Reserve-requirement questions remain fair game on CLEP and AP. They test the logic (higher rr → smaller multiplier → less lending), not the current US setting. If a question says "the reserve requirement is 20%," compute with 1/0.20 = 5 regardless of the real-world 0%.
- M1/M2 trap: older CLEP prep materials may still list "savings deposits" as the classic "in M2 but not M1" answer. Under the post-2020 definition, savings deposits are in M1. The safest current answers for "in M2 but not M1" are **small-denomination time deposits (CDs) and retail money market mutual funds**. Students should pick these if offered; if only "savings accounts" fits, the item is using the pre-2020 definition.
- Credit cards are not money. A credit card is a loan, and the later payment uses money.
- The Fed is not fiscal policy. Congress and the President control G and T; the Fed controls interest rates and reserves. Mixing these up is a listed trap.

### Gaps
- I did not verify the federal funds target range, IORB rate, or balance-sheet policy (QT ending, reserve-management purchases) as of December 2026. They don't matter for answering CLEP items but would matter for any "current events" framing. The St. Louis Fed (Feb 2026) and Brookings (Feb 2026) both have pieces on the ample-reserves balance sheet; they were seen in search results but not read.
- Whether the live CLEP item bank has been updated to the post-2020 M1 definition and ample-reserves framing could not be confirmed. The College Board publishes no CLEP-specific statement on it.

---

## What are the most common "trick" questions in each section?

### Takeaway
Most traps come from three things:
- **Moving along vs shifting a curve**: a price-level change moves along AD; it does not shift AD.
- **Using the wrong multiplier or base**: the tax vs spending multiplier, a cash deposit vs excess reserves, and population vs labor force.
- **Getting the direction or timing of an effect backwards**: bond prices vs rates, short run vs long run, and real vs nominal.

### Cited Findings
- Albert.io's list of top financial-sector mistakes:
  - Saying bond prices rise when interest rates rise.
  - Multiplying a cash deposit by the money multiplier (multiply excess reserves).
  - Using the real rate on the money market graph (it is the nominal rate; loanable funds uses the real rate).
  - Letting a single bank lend the full deposit (it can lend only its excess reserves).
  - Mixing up fiscal and monetary policy.
  - Also: depositing cash into checking does not change M1 immediately.
  - — [Albert.io Unit 4](https://www.albert.io/blog/ap-macroeconomics-unit-4-cheat-sheet/)
- AP Chief Reader reports flag these errors:
  - Setting up the tax multiplier and spending multiplier problems wrongly (2023).
  - Phillips curve axis and label errors (2017).
  - Not explaining the SRPC shift when unemployment exceeds the natural rate (2016).
  - — [AP23 CR Set 1](https://apcentral.collegeboard.org/media/pdf/ap23-cr-report-macro-set-1.pdf); [AP17 CR](https://secure-media.collegeboard.org/digitalServices/pdf/ap/ap17-chief-reader-report-macroeconomics.pdf); [AP16 SPQA](https://secure-media.collegeboard.org/digitalServices/pdf/ap/ap16_macroeconomics_student_performance_qa.pdf) (via search summaries)
- Tutoring-company summary (less authoritative): students confuse shifting a curve with moving along it, mix up real and nominal GDP and short-run vs long-run outcomes (forgetting wages adjust in the long run), reverse expansionary and contractionary policy, and assume lower interest rates always mean lower inflation. — [K12 Tutoring: Common AP Macro Mistakes](https://tutoring.k12.com/resources/tutoring-help/social-studies/ap-macroeconomics/common-ap-macroeconomics-mistakes-students-make/)
- Distractor patterns in official items:
  - Population given alongside the labor force in the unemployment-rate item (AP Q4).
  - "Sales of stocks and bonds" and "underground economy" as GDP distractors (AP Q3).
  - "Decreasing the required reserve ratio" offered next to "increasing interest on reserves" (AP Q7).
  - Answers of $400 or $500 next to the correct $100 for the balanced-budget item (AP Q5).
  - "Indeterminate" as the correct answer when two policies push the same variable in opposite directions (AP Q10).
  - — [AP CED](https://apcentral.collegeboard.org/media/pdf/ap-macroeconomics-ced-monetary-policy.pdf)

### Inferences
These traps are compiled from the sourced items above plus standard textbook content.

**Measurement**
- CPI going from 120 to 126 is 5% inflation, not 6%.
- A base-year index is always 100. In the base year, nominal GDP = real GDP.
- Nominal GDP can rise while real GDP falls, if prices rise faster.
- Discouraged workers leaving the labor force lower the unemployment rate.
- A full-time student or retiree who isn't looking for work is not unemployed; they are not in the labor force.
- Part-time workers who want full-time work count as employed.
- Full employment ≠ 0% unemployment.
- CPI tends to overstate inflation because of substitution bias, quality improvement, and new goods. This is standard content; the OpenStax §9.2 page was not retrieved.
- The GDP deflator covers all domestically produced final goods. The CPI covers a consumer basket that includes imports. So an imported-car price increase raises the CPI but not the deflator.

**National income / AD-AS**
- A change in the price level moves the economy along AD. It does not shift AD.
- AD slopes down because of the wealth (real-balances), interest-rate, and exchange-rate effects, not for the microeconomic substitution reason.
- Higher expected inflation or higher nominal wages shift SRAS left.
- Productivity or technology gains shift SRAS and LRAS right.
- Higher wealth, consumer confidence, or business optimism shift AD right.
- Higher interest rates reduce I and so shift AD left.
- In the long run, AD shifts change only the price level; output returns to YF.
- The multiplier works on any change in autonomous spending (I, G, autonomous C, X), not just G.
- MPC + MPS = 1, not MPC × MPS.

**Financial sector**
- Interest rates and bond prices move inversely.
- When the Fed buys bonds, bond prices rise and rates fall.
- Higher money demand (from higher income or a higher price level) raises the nominal rate if Ms is unchanged.
- Holding money has an opportunity cost: the interest forgone.
- The money multiplier uses excess reserves, and a single bank can lend only its own excess reserves.
- When the Fed buys from the public, the initial deposit is new money. A cash deposit is not.
- The money market uses the nominal interest rate; loanable funds uses the real rate.
- Government deficits shift loanable-funds demand right (or supply left), so real r rises and crowding out follows.

**Stabilization policy**
- The SRPC and LRPC are the AD/AS model in mirror image: unemployment is on the x-axis.
- AD shifts → move along the SRPC. SRAS shifts or expectations → shift the SRPC.
- The LRPC sits at the natural rate and shifts only when the natural rate changes.
- Stagflation (inflation and unemployment both rising) comes from a supply shock (SRAS left), not from demand.
- The tax multiplier is smaller than the spending multiplier, and an equal G and T increase is not neutral: it raises GDP by ΔG.
- Crowding out reduces the size of fiscal expansion through higher real rates.
- Automatic stabilizers require no new legislation.
- A budget deficit (a flow) adds to the national debt (a stock). Running a smaller deficit still increases the debt.
- If two policies push one variable in opposite directions, the answer is "indeterminate."

### Gaps
- I found no first-person accounts (Reddit and similar) in this sub-scope. Test-taker experience reports are covered by another research thread.
- The full text of the AP Chief Reader reports was not read; only search-result summaries were used.
