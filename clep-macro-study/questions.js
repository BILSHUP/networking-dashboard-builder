// CLEP Macroeconomics practice bank.
// Q(section, question, options, correctIndex, explanation, kind)
// Sections: S stabilization, F financial, M measurement, N national income, B basic, G growth, O open economy
// kind: "calc" (math), "graph" (model/shift), "concept"
var BANK = [];
function Q(s, q, o, a, e, k) { BANK.push({ s: s, q: q, o: o, a: a, e: e, k: k || "concept" }); }

/* ============ INFLATION, UNEMPLOYMENT & STABILIZATION POLICY ============ */
Q("S", "The economy is in a recession with high unemployment. Which fiscal policy is most appropriate?",
  ["Raise taxes and cut government spending", "Raise government spending and/or cut taxes", "Sell government bonds on the open market", "Raise the discount rate", "Raise the reserve requirement"], 1,
  "Expansionary fiscal policy = more G and/or lower taxes. Selling bonds, raising the discount rate and raising reserve requirements are monetary policy tools (and contractionary). Watch for fiscal vs. monetary mix-ups: Congress/President = fiscal, the Fed = monetary.", "concept");
Q("S", "To reduce inflation, the Federal Reserve would most likely",
  ["buy government securities", "lower the discount rate", "sell government securities", "lower the reserve requirement", "increase government spending"], 2,
  "Selling bonds pulls reserves out of banks, so the money supply falls, interest rates rise, investment and AD fall. 'Increase government spending' is fiscal policy, not the Fed.", "concept");
Q("S", "The short-run Phillips curve shows",
  ["a positive relationship between inflation and unemployment", "an inverse relationship between inflation and unemployment", "a vertical line at the natural rate of unemployment", "an inverse relationship between interest rates and investment", "an inverse relationship between bond prices and interest rates"], 1,
  "Short-run Phillips curve: downward sloping, so lower unemployment comes with higher inflation (and vice versa). The long-run Phillips curve is the vertical one.", "graph");
Q("S", "In the long run, the Phillips curve is",
  ["downward sloping", "upward sloping", "horizontal at the expected inflation rate", "vertical at the natural rate of unemployment", "vertical at zero unemployment"], 3,
  "LRPC is vertical at the natural rate of unemployment, just as LRAS is vertical at potential (full-employment) output. No long-run trade-off between inflation and unemployment.", "graph");
Q("S", "Stagflation (rising prices AND rising unemployment) is most likely caused by",
  ["an increase in consumer confidence", "a sharp rise in oil prices", "an increase in the money supply", "a cut in personal income taxes", "an increase in government spending"], 1,
  "A negative supply shock (oil prices) shifts SRAS LEFT: price level up, real GDP down, unemployment up. On the Phillips curve it shifts the SRPC up/right. The other choices shift AD right.", "graph");
Q("S", "'Crowding out' refers to",
  ["imports replacing domestic goods", "deficit-financed government spending raising interest rates and reducing private investment", "the Fed buying bonds and lowering interest rates", "consumers saving more during a recession", "automation replacing workers"], 1,
  "When the government borrows to cover a deficit, demand for loanable funds rises, the real interest rate rises, and private investment (interest-sensitive spending) falls. This weakens the fiscal multiplier.", "graph");
Q("S", "Which of the following is an automatic stabilizer?",
  ["A tax cut passed by Congress", "A new highway construction bill", "Unemployment insurance payments", "The Fed buying bonds", "A tariff on imported steel"], 2,
  "Automatic stabilizers kick in without any new law: unemployment insurance, welfare, and progressive income taxes. They rise in recessions and fall in booms automatically.", "concept");
Q("S", "Compared with monetary policy, discretionary fiscal policy typically has",
  ["shorter implementation lags because Congress acts quickly", "longer inside (decision and implementation) lags", "no effect on aggregate demand", "no effect on interest rates", "effects only in the long run"], 1,
  "Fiscal policy requires Congress and the President to agree, debate and pass laws: long recognition, decision, and implementation lags. The FOMC can change policy at its next meeting.", "concept");
Q("S", "The natural rate of unemployment is made up of",
  ["cyclical unemployment only", "frictional and structural unemployment", "structural and cyclical unemployment", "frictional and cyclical unemployment", "discouraged workers only"], 1,
  "Natural rate = frictional + structural. Full employment means cyclical unemployment = 0, not zero unemployment.", "concept");
Q("S", "An autoworker who loses her job because of a recession is",
  ["frictionally unemployed", "structurally unemployed", "cyclically unemployed", "seasonally unemployed", "not in the labor force"], 2,
  "Job loss caused by a downturn in the business cycle = cyclical unemployment. This is the type expansionary policy aims to fix.", "concept");
Q("S", "A typesetter whose skill is made obsolete by new software is",
  ["frictionally unemployed", "structurally unemployed", "cyclically unemployed", "a discouraged worker", "underemployed only"], 1,
  "Structural = mismatch between workers' skills (or location) and the jobs available, often from technological change. Long-lasting; needs retraining.", "concept");
Q("S", "A recent college graduate searching for her first job is",
  ["frictionally unemployed", "structurally unemployed", "cyclically unemployed", "a discouraged worker", "not counted as unemployed"], 0,
  "Frictional = between jobs or searching (new graduates, people who quit to find better jobs). Short-term, normal, even healthy.", "concept");
Q("S", "Unanticipated inflation is most likely to benefit",
  ["lenders who made fixed-rate loans", "people living on fixed pensions", "savers holding cash", "borrowers who took out fixed-rate loans", "workers with fixed multiyear wage contracts"], 3,
  "Unexpected inflation lets borrowers repay with dollars worth less: borrowers win, lenders lose. Fixed-income earners and savers also lose.", "concept");
Q("S", "Demand-pull inflation is best illustrated by",
  ["a leftward shift of SRAS", "a rightward shift of AD when the economy is near full employment", "a rightward shift of LRAS", "a leftward shift of AD", "a rightward shift of SRAS"], 1,
  "Demand-pull = 'too much money chasing too few goods': AD shifts right. Cost-push = SRAS shifts left (input prices rise).", "graph");
Q("S", "Cost-push inflation results from",
  ["an increase in consumer spending", "an increase in the money supply", "an increase in production costs such as wages or energy", "a decrease in taxes", "an increase in exports"], 2,
  "Rising input costs shift SRAS left: higher prices and lower output at the same time.", "graph");
Q("S", "If the Fed increases the money supply, which sequence is correct in the short run?",
  ["Interest rates rise, investment falls, AD falls", "Interest rates fall, investment rises, AD rises", "Interest rates fall, investment falls, AD falls", "Interest rates rise, investment rises, AD rises", "Interest rates are unchanged, AD rises"], 1,
  "THE chain to memorize: MS up, interest rate down, investment (I) up, AD right, real GDP up and price level up, unemployment down.", "graph");
Q("S", "The economy is at full employment and the government increases spending. In the long run, the result is",
  ["higher real GDP and the same price level", "higher real GDP and a higher price level", "the same real GDP and a higher price level", "lower real GDP and a lower price level", "the same real GDP and a lower price level"], 2,
  "In the long run output returns to potential (LRAS is vertical). Wages and input prices adjust up, SRAS shifts left, so only the price level ends up higher.", "graph");
Q("S", "Without government action, how does a recessionary gap close in the long run (classical view)?",
  ["Wages and input prices fall, SRAS shifts right", "Wages rise, SRAS shifts left", "AD shifts right on its own", "LRAS shifts left", "The Fed automatically lowers rates"], 0,
  "Self-correction: high unemployment pushes nominal wages down, SRAS shifts right, output returns to potential at a LOWER price level. Keynesians say this is slow because wages are 'sticky'.", "graph");
Q("S", "Supply-side economists argue that cutting marginal tax rates will",
  ["shift AD left", "increase incentives to work, save and invest, shifting AS right", "reduce the natural rate of growth", "cause crowding in of exports", "have no effect on output"], 1,
  "Supply-siders (Laffer curve) focus on incentives: lower marginal tax rates leads to more work, saving and investment, so AS/LRAS shifts right. Growth with less inflation.", "concept");
Q("S", "The federal budget deficit is",
  ["the total amount the government owes", "the amount by which government spending exceeds tax revenue in one year", "the amount imports exceed exports", "the same as the national debt", "money owed to foreign governments only"], 1,
  "Deficit = annual shortfall (a flow). National debt = accumulation of all past deficits minus surpluses (a stock). Each deficit adds to the debt.", "concept");
Q("S", "Which combination of policies would most reduce an inflationary gap?",
  ["Fed buys bonds; Congress cuts taxes", "Fed sells bonds; Congress raises taxes", "Fed lowers the discount rate; Congress raises spending", "Fed buys bonds; Congress raises taxes", "Fed lowers reserve requirements; Congress cuts spending"], 1,
  "Both policies must be contractionary: Fed sells bonds (or raises rates), Congress raises taxes/cuts G. Mixed policies partly cancel out.", "concept");
Q("S", "If workers and firms come to expect higher inflation, the short-run Phillips curve will",
  ["shift down (left)", "shift up (right)", "become vertical", "become horizontal", "not change"], 1,
  "Higher expected inflation shifts the SRPC up/right: each unemployment rate now comes with more inflation. Corresponds to SRAS shifting left.", "graph");
Q("S", "A movement along the short-run Phillips curve is caused by",
  ["a change in aggregate demand", "a supply shock", "a change in expected inflation", "a change in the natural rate of unemployment", "a change in labor force size"], 0,
  "AD shifts move you ALONG the SRPC (e.g., AD right means lower unemployment, higher inflation). SRAS shifts / supply shocks / expectations SHIFT the SRPC.", "graph");
Q("S", "Which would shift the long-run Phillips curve to the right?",
  ["An increase in AD", "An increase in the natural rate of unemployment", "A decrease in the money supply", "Lower expected inflation", "A cut in income taxes"], 1,
  "The LRPC sits at the natural rate. If the natural rate rises (e.g., more structural unemployment), the LRPC moves right.", "graph");
Q("S", "If the economy has an inflationary gap, the appropriate discretionary fiscal policy is to",
  ["increase government spending", "decrease taxes", "decrease government spending or increase taxes", "buy government bonds", "increase transfer payments"], 2,
  "Inflationary gap = output above potential. Contractionary fiscal policy (cut G, raise T) shifts AD left.", "concept");
Q("S", "Expansionary monetary policy is most effective when",
  ["investment is very sensitive to interest rates", "investment does not respond to interest rates", "the economy is already above full employment", "banks hold all new reserves as excess reserves", "money demand is perfectly elastic (liquidity trap)"], 0,
  "Monetary policy works through interest rates: if I is interest-sensitive, a rate cut boosts spending a lot. In a liquidity trap or if banks sit on reserves, it is weak.", "concept");
Q("S", "Monetarists believe that in the long run, an increase in the money supply mainly",
  ["increases real GDP", "increases the price level", "reduces unemployment permanently", "lowers velocity", "raises real interest rates"], 1,
  "Monetarists (Milton Friedman) use MV = PY with stable V and Y fixed at potential: more M means proportionally higher P. 'Inflation is always and everywhere a monetary phenomenon.'", "concept");
Q("S", "Keynesian economists generally believe that",
  ["markets self-correct quickly, so policy is unnecessary", "wages and prices are sticky, so active fiscal policy can shorten recessions", "only the money supply matters", "the AS curve is always vertical", "government deficits have no effect on output"], 1,
  "Keynes: insufficient AD causes recessions, prices/wages are sticky downward, so the government should use fiscal policy (spending) to boost AD. Classical economists: markets self-correct; LRAS vertical.", "concept");
Q("S", "Which policy combination would definitely increase real GDP but has an uncertain effect on interest rates?",
  ["Expansionary fiscal and contractionary monetary", "Expansionary fiscal and expansionary monetary", "Contractionary fiscal and contractionary monetary", "Contractionary fiscal and expansionary monetary", "No policy change"], 1,
  "Expansionary fiscal raises rates (crowding out); expansionary monetary lowers rates. Both raise AD, so GDP rises for sure but the interest-rate effect is ambiguous.", "graph");
Q("S", "The economy is in a recession. Which action by the Fed is NOT expansionary?",
  ["Buying Treasury securities", "Lowering the discount rate", "Lowering the reserve requirement", "Lowering the interest rate paid on reserves", "Selling Treasury securities"], 4,
  "Selling securities drains reserves: contractionary. Easy-money tools: buy bonds, lower discount rate, lower reserve requirement, lower interest on reserves (gives banks less reason to hold reserves).", "concept");

/* ============ FINANCIAL SECTOR ============ */
Q("F", "The reserve requirement is 10 percent. Someone deposits $1,000 in currency into a checking account. What is the MAXIMUM increase in the money supply from new lending by the banking system?",
  ["$100", "$900", "$1,000", "$9,000", "$10,000"], 3,
  "Required reserves = $100, so excess reserves = $900. Money multiplier = 1/0.10 = 10. New loans can create $900 x 10 = $9,000. The $1,000 deposit itself does NOT change M1 (cash just became a checking balance). Classic trap: picking $10,000.", "calc");
Q("F", "The reserve requirement is 20 percent. The Fed buys $5,000 of government bonds from a commercial bank. What is the maximum change in the money supply?",
  ["$1,000", "$4,000", "$5,000", "$20,000", "$25,000"], 4,
  "When the Fed buys from a BANK, all $5,000 is new excess reserves (no deposit created, so no required reserves). Multiplier = 1/0.20 = 5. $5,000 x 5 = $25,000.", "calc");
Q("F", "If the required reserve ratio is 25 percent, the simple money multiplier is",
  ["0.25", "2.5", "4", "5", "25"], 2,
  "Money multiplier = 1 / reserve ratio = 1 / 0.25 = 4.", "calc");
Q("F", "A bank has $200,000 in checkable deposits and $50,000 in reserves. The reserve requirement is 20 percent. How much can THIS bank lend?",
  ["$0", "$10,000", "$40,000", "$50,000", "$200,000"], 1,
  "Required reserves = 20% x $200,000 = $40,000. Excess reserves = $50,000 - $40,000 = $10,000. A single bank can lend only its excess reserves. (The whole banking system could create $10,000 x 5 = $50,000.)", "calc");
Q("F", "When a shopper compares the prices of two TVs in dollars, money is serving as a",
  ["medium of exchange", "unit of account", "store of value", "standard of deferred payment", "commodity"], 1,
  "Three functions: medium of exchange (used to buy things), unit of account (measuring/comparing value, prices), store of value (holding wealth over time).", "concept");
Q("F", "Keeping $500 in a drawer to spend next year uses money as a",
  ["medium of exchange", "unit of account", "store of value", "factor of production", "barter good"], 2,
  "Holding money to use later = store of value. Inflation erodes money's store-of-value function.", "concept");
Q("F", "Which of the following is NOT included in M1?",
  ["Currency held by the public", "Checkable (demand) deposits", "Traveler's checks", "Small-denomination certificates of deposit (CDs)", "Coins held by the public"], 3,
  "M1 = currency + checkable deposits (+ since 2020, savings deposits). Small CDs (time deposits) and money market mutual funds are in M2 but not M1. Credit cards are not money at all.", "concept");
Q("F", "Credit cards are",
  ["part of M1", "part of M2 but not M1", "not money; they are a short-term loan", "a store of value", "fiat money"], 2,
  "Using a credit card creates a loan from the card issuer. Money changes hands only when you pay the bill. Credit cards are not in M1 or M2.", "concept");
Q("F", "If market interest rates rise, the price of existing bonds will",
  ["rise", "fall", "stay the same", "rise only for long-term bonds", "become zero"], 1,
  "Bond prices and interest rates move in OPPOSITE directions. If new bonds pay more, old lower-rate bonds are worth less.", "concept");
Q("F", "The federal funds rate is the interest rate",
  ["the Fed charges banks for discount-window loans", "banks charge one another for overnight loans of reserves", "banks charge their best corporate customers", "the Treasury pays on 30-year bonds", "paid on savings accounts"], 1,
  "Federal funds rate = bank-to-bank overnight lending of reserves; it is the Fed's main policy TARGET. The discount rate is what the Fed charges banks directly.", "concept");
Q("F", "The discount rate is the interest rate",
  ["that banks charge each other overnight", "the Federal Reserve charges commercial banks on loans", "on 10-year Treasury bonds", "that consumers pay on mortgages", "the Fed pays on reserves"], 1,
  "Discount rate = Fed lending to banks. Lowering it encourages bank borrowing (expansionary). Don't confuse it with the federal funds rate.", "concept");
Q("F", "Which Fed tool has traditionally been used most often to change the money supply (and is the one CLEP/AP questions focus on)?",
  ["Changing the reserve requirement", "Open market operations", "Changing the discount rate", "Changing income tax rates", "Printing currency directly for the Treasury"], 1,
  "Open market operations (buying/selling government securities) are the classic, most-used tool. Today the Fed also steers rates by setting the interest it pays on reserves (IORB), and the reserve requirement has been 0% since March 2020, but exam questions still use reserve ratios for multiplier math.", "concept");
Q("F", "In the money market graph, an increase in the money supply will",
  ["raise the nominal interest rate", "lower the nominal interest rate", "shift money demand right", "raise the price of goods immediately", "not affect interest rates"], 1,
  "Money supply is vertical (set by the Fed). Shift MS right, then the nominal interest rate falls. Money demand slopes down (higher rate = higher opportunity cost of holding money).", "graph");
Q("F", "Which would shift the money DEMAND curve to the right?",
  ["A decrease in the price level", "An increase in nominal GDP", "Fed purchases of bonds", "A decrease in real income", "A lower interest rate"], 1,
  "People need more money for transactions when prices or real output rise (higher nominal GDP), so MD shifts right and the interest rate rises. A change in the interest rate is a movement along MD, not a shift.", "graph");
Q("F", "In the loanable funds market, an increase in government borrowing to finance a deficit will",
  ["lower the real interest rate and raise investment", "raise the real interest rate and reduce private investment", "lower both the real interest rate and investment", "raise both the real interest rate and investment", "have no effect"], 1,
  "Government borrowing increases demand for loanable funds (or reduces national saving/supply), so the real interest rate rises and private investment falls. This is crowding out.", "graph");
Q("F", "If households decide to save more, in the loanable funds market",
  ["supply of loanable funds shifts left and real rates rise", "supply of loanable funds shifts right and real rates fall", "demand for loanable funds shifts right", "real interest rates rise", "investment falls"], 1,
  "More saving = more supply of loanable funds, so the real interest rate falls and investment rises (good for long-run growth).", "graph");
Q("F", "A bank charges a nominal interest rate of 7 percent and expected inflation is 3 percent. The real interest rate is",
  ["3 percent", "4 percent", "7 percent", "10 percent", "21 percent"], 1,
  "Fisher equation: real rate = nominal rate - expected inflation = 7 - 3 = 4%.", "calc");
Q("F", "If the money supply is $500 billion and velocity is 4, nominal GDP equals",
  ["$125 billion", "$504 billion", "$1,000 billion", "$2,000 billion", "$4,000 billion"], 3,
  "Equation of exchange: M x V = P x Y (nominal GDP). $500 x 4 = $2,000 billion.", "calc");
Q("F", "According to the quantity theory of money, if velocity and real output are constant and the money supply doubles, then",
  ["the price level doubles", "real GDP doubles", "the price level halves", "velocity halves", "interest rates double"], 0,
  "MV = PY. Hold V and Y constant: doubling M doubles P. This is the long-run monetarist view of inflation.", "calc");
Q("F", "When the Fed sells government securities to banks, bank reserves",
  ["increase and the money supply increases", "decrease and the money supply decreases", "increase and the money supply decreases", "decrease and the money supply increases", "do not change"], 1,
  "Banks pay the Fed with reserves, so reserves fall, lending falls, and the money supply shrinks. Interest rates rise. (Mnemonic: Buy = Big money supply, Sell = Small.)", "concept");
Q("F", "The actual money multiplier is usually SMALLER than 1/reserve ratio because",
  ["banks lend out all excess reserves", "people hold some cash and banks hold some excess reserves", "the Fed controls velocity", "interest rates are always positive", "the government runs deficits"], 1,
  "Leakages reduce deposit creation: people keep cash instead of depositing it, and banks may keep excess reserves instead of lending.", "concept");
Q("F", "The U.S. dollar is best described as",
  ["commodity money backed by gold", "fiat money", "representative money backed by silver", "a barter good", "near-money only"], 1,
  "Fiat money has value because the government declares it legal tender and people accept it, not because it's backed by gold.", "concept");
Q("F", "Which asset is the most liquid?",
  ["A house", "A 30-year corporate bond", "Currency", "A share of stock", "A certificate of deposit"], 2,
  "Liquidity = how easily an asset can be used to buy things without loss of value. Cash is perfectly liquid by definition.", "concept");
Q("F", "In a fractional reserve banking system, banks",
  ["keep 100 percent of deposits as reserves", "keep only a fraction of deposits as reserves and lend out the rest", "cannot make loans", "are owned by the Federal Reserve", "print their own currency"], 1,
  "Fractional reserve banking: banks keep a portion of deposits and lend the rest, which is how the banking system creates money.", "concept");
Q("F", "On a bank's balance sheet, which is a LIABILITY of the bank?",
  ["Loans to customers", "Reserves held at the Fed", "Government securities the bank owns", "Customers' checkable deposits", "The bank's building"], 3,
  "Deposits are money the bank owes to depositors, so they are liabilities. Loans, reserves and securities are assets (things the bank owns or is owed).", "concept");
Q("F", "Monetary policy in the United States is set primarily by the",
  ["U.S. Treasury", "Congress", "Federal Open Market Committee (FOMC)", "President's Council of Economic Advisers", "Office of Management and Budget"], 2,
  "The FOMC (the 7 Board governors + NY Fed president + 4 rotating Reserve Bank presidents) sets the federal funds rate target and directs open market operations.", "concept");
Q("F", "Which would cause the nominal interest rate to rise in the money market?",
  ["The Fed buys bonds", "The Fed lowers the reserve requirement", "Money demand increases while the money supply is unchanged", "The price level falls", "Real GDP falls"], 2,
  "MD shifts right with a fixed MS, so the interest rate rises. The other choices increase MS or decrease MD (lowering rates).", "graph");

/* ============ MEASUREMENT OF ECONOMIC PERFORMANCE ============ */
Q("M", "Gross domestic product (GDP) measures the",
  ["total value of all goods and services sold in a country, including used goods", "market value of all final goods and services produced within a country in a given year", "value of all goods produced by a country's citizens anywhere in the world", "total income of households after taxes", "value of all intermediate and final goods produced"], 1,
  "Key words: MARKET value, FINAL goods and services, produced WITHIN the borders, in a given TIME period.", "concept");
Q("M", "Which of the following is included in this year's U.S. GDP?",
  ["The purchase of a used car", "A Social Security payment to a retiree", "The purchase of 100 shares of stock", "A newly built house purchased by a family", "Flour bought by a bakery to make bread"], 3,
  "A new house counts (residential investment). Not counted: used goods (counted when first made), transfer payments, financial transactions (stocks/bonds), and intermediate goods (to avoid double counting).", "concept");
Q("M", "Which is NOT counted in GDP?",
  ["A haircut at a barbershop", "Government purchases of fighter jets", "Unemployment benefits paid to workers", "New machinery bought by a factory", "A U.S.-made tractor exported to Canada"], 2,
  "Unemployment benefits are transfer payments: no good or service is produced in exchange. Services, government purchases, investment and exports all count.", "concept");
Q("M", "Consumption = $500, investment = $150, government purchases = $200, exports = $50, imports = $80. GDP equals",
  ["$820", "$900", "$870", "$980", "$770"], 0,
  "GDP = C + I + G + (X - M) = 500 + 150 + 200 + (50 - 80) = 850 - 30 = $820.", "calc");
Q("M", "Nominal GDP is $1,200 billion and real GDP is $1,000 billion. The GDP deflator is",
  ["83", "100", "120", "200", "1,200"], 2,
  "GDP deflator = (nominal / real) x 100 = 1,200 / 1,000 x 100 = 120. Prices are 20% above the base year.", "calc");
Q("M", "Nominal GDP is $2,200 billion and the GDP deflator is 110. Real GDP is",
  ["$2,000 billion", "$2,420 billion", "$2,090 billion", "$1,980 billion", "$2,310 billion"], 0,
  "Real GDP = nominal / (deflator/100) = 2,200 / 1.10 = $2,000 billion.", "calc");
Q("M", "A market basket costs $250 in the base year and $275 this year. This year's CPI is",
  ["25", "90", "100", "110", "275"], 3,
  "CPI = (cost this year / cost in base year) x 100 = 275 / 250 x 100 = 110. The base year CPI is always 100.", "calc");
Q("M", "The CPI rises from 200 to 210. The inflation rate is",
  ["2 percent", "5 percent", "10 percent", "20 percent", "210 percent"], 1,
  "Inflation rate = (new - old) / old x 100 = (210 - 200) / 200 x 100 = 5%. Trap: answering 10 (that's the point change, not the percent).", "calc");
Q("M", "A country has 150 million employed, 10 million unemployed, and 40 million adults not in the labor force. The unemployment rate is",
  ["5.0 percent", "6.25 percent", "6.67 percent", "10.0 percent", "20.0 percent"], 1,
  "Labor force = employed + unemployed = 160 million. Unemployment rate = 10 / 160 = 6.25%. Trap: dividing by employed (6.67%) or by all adults (5%).", "calc");
Q("M", "Using the same numbers (150 million employed, 10 million unemployed, 40 million not in labor force), the labor force participation rate is",
  ["75 percent", "80 percent", "93.75 percent", "62.5 percent", "20 percent"], 1,
  "LFPR = labor force / adult population = 160 / (160 + 40) = 160 / 200 = 80%.", "calc");
Q("M", "Discouraged workers are",
  ["counted as unemployed", "counted as employed", "not counted in the labor force, which makes the unemployment rate understate joblessness", "counted as frictionally unemployed", "included in the natural rate"], 2,
  "Discouraged workers have stopped looking, so they are NOT in the labor force. If they start looking again, the measured unemployment rate can rise even as the economy improves.", "concept");
Q("M", "The CPI tends to OVERSTATE increases in the cost of living mainly because",
  ["it includes only services", "consumers substitute toward cheaper goods and quality improvements are not fully counted", "it includes investment goods", "it excludes food and energy", "it is measured only every ten years"], 1,
  "CPI biases: substitution bias (fixed basket), quality-change bias, new-product bias. All push measured inflation above true cost-of-living increases.", "concept");
Q("M", "Which is counted as 'investment' (I) in GDP?",
  ["Buying shares of Apple stock", "Buying a government bond", "A firm's purchase of new equipment", "Putting money in a savings account", "Buying a used delivery truck"], 2,
  "In GDP, investment = business spending on capital goods, new residential construction, and changes in inventories. Financial 'investments' like stocks and bonds are NOT investment in GDP.", "concept");
Q("M", "A Japanese-owned automobile plant in Kentucky produces cars. The value of those cars is counted in",
  ["Japan's GDP only", "U.S. GDP", "neither country's GDP", "U.S. GDP only if sold in the U.S.", "U.S. GNP but not U.S. GDP"], 1,
  "GDP is about WHERE production happens (inside U.S. borders), not who owns the factory. It would count in Japan's GNP/GNI.", "concept");
Q("M", "The best single measure of a country's average standard of living is",
  ["nominal GDP", "real GDP", "real GDP per capita", "the CPI", "the unemployment rate"], 2,
  "Real (inflation-adjusted) GDP divided by population. Nominal GDP can rise just from inflation; total GDP ignores population size.", "concept");
Q("M", "Nominal GDP grows by 8 percent and the price level rises by 3 percent. Real GDP grew by approximately",
  ["3 percent", "5 percent", "8 percent", "11 percent", "24 percent"], 1,
  "% change real GDP is about % change nominal GDP - inflation = 8 - 3 = 5%.", "calc");
Q("M", "Goods produced this year but not sold by year's end are",
  ["excluded from GDP", "counted in GDP as inventory investment", "counted in next year's GDP", "counted as government purchases", "counted as consumption"], 1,
  "Unsold output is counted as a change in inventories (part of I), so GDP measures production, not just sales.", "concept");
Q("M", "The correct order of the phases of a business cycle is",
  ["peak, trough, contraction, expansion", "expansion, peak, contraction, trough", "trough, peak, expansion, contraction", "contraction, expansion, peak, trough", "peak, expansion, trough, contraction"], 1,
  "Expansion (recovery), peak, contraction (recession), trough, then expansion again.", "concept");
Q("M", "Which of the following is a weakness of GDP as a measure of well-being?",
  ["It includes all government transfer payments", "It excludes household production, leisure, and environmental damage", "It double-counts intermediate goods", "It counts used goods sold this year", "It counts only exports"], 1,
  "GDP ignores non-market activity (housework, volunteering), the underground economy, leisure, income distribution, and pollution costs.", "concept");
Q("M", "Real GDP differs from nominal GDP because real GDP",
  ["includes only goods, not services", "is adjusted for changes in the price level", "excludes government purchases", "is measured in current-year prices", "includes transfer payments"], 1,
  "Real GDP uses constant (base-year) prices, so it changes only when actual output changes. Nominal uses current prices.", "concept");

/* ============ NATIONAL INCOME & PRICE DETERMINATION ============ */
Q("N", "If the marginal propensity to consume (MPC) is 0.8, the spending multiplier is",
  ["0.2", "0.8", "1.25", "4", "5"], 4,
  "Spending multiplier = 1 / (1 - MPC) = 1 / MPS = 1 / 0.2 = 5.", "calc");
Q("N", "The MPC is 0.75. Government spending increases by $100 billion. The MAXIMUM change in real GDP is",
  ["$75 billion", "$100 billion", "$300 billion", "$400 billion", "$750 billion"], 3,
  "Multiplier = 1 / 0.25 = 4. Change in GDP = 4 x $100 billion = $400 billion.", "calc");
Q("N", "The MPC is 0.8. Taxes are cut by $50 billion. The maximum increase in real GDP is",
  ["$40 billion", "$50 billion", "$200 billion", "$250 billion", "$400 billion"], 2,
  "Tax multiplier = MPC / MPS = 0.8 / 0.2 = 4 (negative for tax increases). $50 x 4 = $200 billion. A tax change is weaker than the same G change ($250 billion) because part of the tax cut is saved.", "calc");
Q("N", "Government spending AND taxes both increase by $100 billion. With an MPC of 0.9, real GDP changes by",
  ["$0", "+$100 billion", "+$900 billion", "+$1,000 billion", "-$100 billion"], 1,
  "Balanced-budget multiplier = 1. Spending effect: +10 x 100 = +1,000; tax effect: -9 x 100 = -900. Net = +$100 billion.", "calc");
Q("N", "There is a recessionary gap of $400 billion and the MPC is 0.75. By how much should the government INCREASE SPENDING to close the gap?",
  ["$100 billion", "$133 billion", "$300 billion", "$400 billion", "$1,600 billion"], 0,
  "Multiplier = 4. Needed change in G = gap / multiplier = 400 / 4 = $100 billion.", "calc");
Q("N", "There is a recessionary gap of $400 billion and the MPC is 0.75. By how much should the government CUT TAXES to close the gap?",
  ["$100 billion", "$133.3 billion", "$300 billion", "$400 billion", "$75 billion"], 1,
  "Tax multiplier = 0.75 / 0.25 = 3. Tax cut needed = 400 / 3 = about $133.3 billion. Bigger than the G change because the tax multiplier is smaller.", "calc");
Q("N", "If the marginal propensity to save is 0.25, the marginal propensity to consume is",
  ["0.25", "0.5", "0.75", "1.25", "4"], 2,
  "MPC + MPS = 1, so MPC = 1 - 0.25 = 0.75.", "calc");
Q("N", "Disposable income rises by $1,000 and consumption rises by $900. The MPC is",
  ["0.1", "0.9", "1.1", "9", "10"], 1,
  "MPC = change in consumption / change in disposable income = 900 / 1,000 = 0.9. MPS = 0.1. Multiplier = 10.", "calc");
Q("N", "Which is NOT a reason the aggregate demand curve slopes downward?",
  ["The wealth (real balances) effect", "The interest rate effect", "The foreign trade (exchange rate) effect", "Consumers substituting one good for another when its relative price changes", "All of the above explain the slope"], 3,
  "AD slopes down because of the wealth effect, interest-rate effect, and net-export effect. Substitution between individual goods is a MICRO demand idea, not a reason for AD's slope.", "graph");
Q("N", "Which would shift the aggregate demand curve to the right?",
  ["An increase in the price level", "A decrease in consumer confidence", "An increase in income in foreign countries that buy our exports", "An increase in personal income taxes", "The Fed selling bonds"], 2,
  "Higher foreign incomes mean more of our exports are bought: NX up, AD right. A change in the price level moves along AD (no shift). The others shift AD left.", "graph");
Q("N", "Which would shift the short-run aggregate supply curve to the LEFT?",
  ["A decrease in nominal wages", "An improvement in technology", "An increase in the price of oil", "An increase in consumer spending", "A decrease in business taxes"], 2,
  "Higher input costs (oil, wages, raw materials) shift SRAS left. Lower input costs, better technology, and lower business taxes shift it right. Consumer spending shifts AD, not AS.", "graph");
Q("N", "The long-run aggregate supply curve is",
  ["horizontal at the current price level", "upward sloping", "downward sloping", "vertical at the full-employment (potential) level of output", "vertical at zero output"], 3,
  "LRAS is vertical at potential GDP: in the long run, output depends on resources and technology, not the price level.", "graph");
Q("N", "If AD increases while SRAS is unchanged, in the short run",
  ["price level and real GDP both rise", "price level rises and real GDP falls", "price level falls and real GDP rises", "both fall", "only the price level changes"], 0,
  "AD right along an upward-sloping SRAS: higher price level AND higher real GDP; unemployment falls.", "graph");
Q("N", "If SRAS decreases while AD is unchanged, in the short run",
  ["price level and real GDP both rise", "price level rises and real GDP falls", "price level falls and real GDP rises", "both fall", "nothing changes"], 1,
  "SRAS left: price level up, real GDP down, unemployment up. That's stagflation.", "graph");
Q("N", "An inflationary gap exists when",
  ["actual real GDP is below potential GDP", "actual real GDP is above potential GDP", "the price level is falling", "unemployment is above the natural rate", "AD equals LRAS"], 1,
  "Inflationary (positive output) gap: economy is producing beyond full employment, unemployment is below the natural rate, and there is upward pressure on prices.", "graph");
Q("N", "On a Keynesian aggregate supply curve, in the horizontal range an increase in AD will",
  ["raise only the price level", "raise only real output, with little or no inflation", "lower both output and prices", "raise interest rates only", "shift LRAS left"], 1,
  "With lots of unemployed resources (deep recession), firms can expand output without raising prices. That's why Keynes favored spending in depressions.", "graph");
Q("N", "The 'paradox of thrift' says that if everyone tries to save more during a recession,",
  ["total saving and income will rise", "AD falls, income falls, and total saving may not rise", "interest rates will rise sharply", "investment will boom", "the government budget will balance"], 1,
  "Saving more means spending less, so AD falls, income falls, and people end up unable to save more in total. A Keynesian idea.", "concept");
Q("N", "Which component of GDP is the largest in the United States?",
  ["Investment", "Government purchases", "Net exports", "Consumption", "Inventories"], 3,
  "Consumption is roughly two-thirds to 70 percent of U.S. GDP. U.S. net exports are negative (trade deficit).", "concept");
Q("N", "In the short run, an increase in AD will cause unemployment to",
  ["rise", "fall", "stay the same", "rise, then fall immediately", "become zero"], 1,
  "More output requires more workers, so unemployment falls (movement up/left along the SRPC).", "graph");

/* ============ BASIC ECONOMIC CONCEPTS ============ */
Q("B", "The basic economic problem that all societies face is",
  ["inflation", "unemployment", "scarcity: unlimited wants and limited resources", "government regulation", "international trade deficits"], 2,
  "Scarcity forces choices; every choice has an opportunity cost.", "concept");
Q("B", "The opportunity cost of attending college is",
  ["the tuition only", "the value of the next best alternative given up, such as wages you could have earned", "zero if you have a scholarship", "the total of all alternatives given up", "the money spent on books"], 1,
  "Opportunity cost = the value of the single NEXT BEST alternative forgone, not all alternatives combined.", "concept");
Q("B", "A point inside the production possibilities curve represents",
  ["efficient use of resources", "an unattainable combination", "unemployed or underused resources", "economic growth", "comparative advantage"], 2,
  "Inside = inefficient (unemployment, idle factories). On the curve = efficient. Outside = unattainable with current resources and technology.", "graph");
Q("B", "A production possibilities curve is bowed outward (concave) because",
  ["resources are equally suited to producing all goods", "of increasing opportunity costs, since resources are not perfectly adaptable", "of decreasing opportunity costs", "the economy has unemployment", "of comparative advantage"], 1,
  "As you produce more of one good, you must use resources less suited to it, so each extra unit costs more of the other good. A straight-line PPC means constant opportunity cost.", "graph");
Q("B", "Which would shift a country's production possibilities curve outward?",
  ["A reduction in unemployment", "An improvement in technology", "A decrease in the labor force", "A natural disaster destroying capital", "Moving resources from one good to another"], 1,
  "More or better resources or better technology shift the PPC out. Reducing unemployment moves a point from inside the curve TO the curve; it does not shift it.", "graph");
Q("B", "In one hour, Country A can produce 10 wheat or 20 cloth; Country B can produce 6 wheat or 6 cloth. Which is true?",
  ["A has a comparative advantage in both goods", "A has a comparative advantage in wheat and B in cloth", "A has a comparative advantage in cloth and B in wheat", "Neither country gains from trade", "B has an absolute advantage in wheat"], 2,
  "Opportunity cost of 1 wheat: A = 2 cloth, B = 1 cloth, so B is the low-cost wheat producer. 1 cloth costs A 0.5 wheat vs. B 1 wheat, so A has comparative advantage in cloth. A has ABSOLUTE advantage in both.", "calc");
Q("B", "Using the same table (A: 10 wheat or 20 cloth; B: 6 wheat or 6 cloth), which terms of trade would benefit BOTH countries?",
  ["1 wheat for 0.5 cloth", "1 wheat for 1.5 cloth", "1 wheat for 2.5 cloth", "1 wheat for 3 cloth", "1 wheat for 0.25 cloth"], 1,
  "Mutually beneficial terms lie BETWEEN the two opportunity costs: 1 wheat for between 1 and 2 cloth. 1.5 cloth works.", "calc");
Q("B", "Absolute advantage means a country",
  ["has the lowest opportunity cost of producing a good", "can produce more of a good with the same resources", "should export every good", "has a trade surplus", "uses tariffs"], 1,
  "Absolute advantage = more output (more productive). Comparative advantage = lower opportunity cost, and comparative advantage is what determines trade.", "concept");
Q("B", "A government sets a price ceiling below the equilibrium price. The result is",
  ["a surplus", "a shortage", "no change", "higher prices", "a shift in demand"], 1,
  "A binding price ceiling (e.g., rent control) keeps price too low: quantity demanded > quantity supplied, so there is a shortage. A binding price floor (minimum wage) causes a surplus.", "graph");
Q("B", "If demand increases and supply increases at the same time, equilibrium",
  ["price rises; quantity is indeterminate", "quantity rises; price is indeterminate", "price and quantity both fall", "price falls; quantity falls", "nothing changes"], 1,
  "Both shifts raise quantity. Demand pushes price up, supply pushes it down, so the price change depends on which shift is larger.", "graph");
Q("B", "In economics, 'capital' refers to",
  ["money in a bank account", "stocks and bonds", "tools, machinery, and buildings used to produce goods", "natural resources", "the risk-taking of business owners"], 2,
  "Factors of production: land (natural resources), labor, capital (man-made tools used in production), entrepreneurship. Money itself is NOT economic capital.", "concept");
Q("M", "In the circular flow model, households",
  ["buy resources from firms in the factor market", "sell land, labor, and capital to firms in the factor (resource) market", "sell goods in the product market", "only interact with the government", "receive no income"], 1,
  "Households sell factors in the resource market and buy goods in the product market. Firms do the reverse.", "concept");
Q("B", "An increase in the price of a good causes",
  ["demand to increase", "demand to decrease", "a decrease in quantity demanded (movement along the demand curve)", "the demand curve to shift right", "supply to decrease"], 2,
  "Own-price changes cause MOVEMENTS along the curve (change in quantity demanded). Shifts come from income, tastes, prices of related goods, expectations, number of buyers.", "graph");

/* ============ ECONOMIC GROWTH & PRODUCTIVITY ============ */
Q("G", "If real GDP per capita grows at 2 percent per year, it will double in about",
  ["2 years", "14 years", "35 years", "50 years", "70 years"], 2,
  "Rule of 70: doubling time = 70 / growth rate = 70 / 2 = 35 years.", "calc");
Q("G", "An economy's real GDP doubles in about 10 years. Its approximate annual growth rate is",
  ["2 percent", "5 percent", "7 percent", "10 percent", "70 percent"], 2,
  "Rule of 70 rearranged: growth rate = 70 / doubling time = 70 / 10 = 7%.", "calc");
Q("G", "The most important source of long-run growth in living standards is",
  ["increases in the money supply", "growth in labor productivity", "government budget deficits", "higher tariffs", "rising prices"], 1,
  "Productivity (output per worker or per hour) drives long-run growth in real GDP per capita. It rises with physical capital, human capital, technology, and natural resources.", "concept");
Q("G", "Long-run economic growth is best shown by",
  ["a movement along the PPC", "a rightward shift of the LRAS curve (and an outward PPC shift)", "a rightward shift of AD", "a leftward shift of SRAS", "a movement down the Phillips curve"], 1,
  "Growth = increase in potential output: LRAS right, PPC out. AD shifts are short-run demand changes.", "graph");
Q("G", "Which government policy would most likely increase long-run economic growth?",
  ["Raising tariffs on capital goods", "Subsidizing education and job training", "Raising taxes on saving", "Limiting research and development", "Reducing patent protection"], 1,
  "Growth policies: invest in human capital (education), infrastructure, R&D/technology, encourage saving and investment, protect property rights and rule of law.", "concept");
Q("G", "Country X devotes more resources to capital goods today than Country Y. In the future, Country X will most likely",
  ["have a PPC that shifts outward more than Y's", "have lower productivity than Y", "have a PPC that shifts inward", "consume more today than Y", "have the same growth as Y"], 0,
  "Sacrificing consumer goods now to build capital goods means more productive capacity later: faster outward PPC shifts.", "graph");
Q("G", "Human capital refers to",
  ["machines that replace workers", "the knowledge and skills workers gain through education, training, and experience", "the number of people in the labor force", "money invested in businesses", "natural resources"], 1,
  "Human capital = skills and knowledge embodied in workers. Raising it raises productivity.", "concept");
Q("G", "Poorer countries can sometimes grow faster than rich ones (the catch-up effect) because",
  ["of diminishing returns to capital: each new unit of capital adds more where capital is scarce", "they have larger trade deficits", "they print more money", "their populations are smaller", "they have higher tax rates"], 0,
  "Where capital is scarce, an extra machine raises output a lot. In rich countries, extra capital adds less (diminishing returns).", "concept");
Q("G", "An increase in national saving is likely to promote growth because it",
  ["raises the real interest rate and reduces investment", "lowers the real interest rate and increases investment in capital", "increases government deficits", "reduces the supply of loanable funds", "lowers productivity"], 1,
  "More saving means more supply of loanable funds, a lower real interest rate, more investment, a bigger capital stock, and higher productivity.", "graph");
Q("G", "Labor productivity is measured as",
  ["total population divided by GDP", "real output per worker (or per hour worked)", "nominal GDP divided by the price level", "number of workers divided by capital", "wages divided by prices"], 1,
  "Productivity = real GDP / hours worked (or per worker).", "concept");

/* ============ OPEN ECONOMY: INTERNATIONAL TRADE & FINANCE ============ */
Q("O", "If the U.S. dollar appreciates against the euro, then",
  ["U.S. exports to Europe become cheaper for Europeans", "U.S. exports to Europe become more expensive for Europeans and U.S. net exports fall", "European goods become more expensive for Americans", "U.S. net exports rise", "nothing happens to trade"], 1,
  "Stronger dollar: U.S. goods cost more abroad (exports fall) and foreign goods are cheaper for Americans (imports rise), so NX falls and AD shifts left.", "concept");
Q("O", "If U.S. interest rates rise relative to interest rates abroad, the most likely result is",
  ["financial capital flows out of the U.S. and the dollar depreciates", "financial capital flows into the U.S. and the dollar appreciates", "U.S. exports increase", "the demand for dollars decreases", "the U.S. current account moves toward surplus"], 1,
  "Higher U.S. rates attract foreign savers, who need dollars to buy U.S. assets: demand for dollars up, dollar appreciates, so U.S. NX fall.", "concept");
Q("O", "Which transaction is recorded in the U.S. CURRENT account?",
  ["A U.S. citizen buys shares of a German company", "A Japanese firm builds a factory in Ohio", "The U.S. imports Korean televisions", "A French bank buys U.S. Treasury bonds", "A U.S. firm buys a factory in Mexico"], 2,
  "Current account = trade in goods and services, investment income, and transfers. Buying stocks, bonds, factories and real assets goes in the financial (capital) account.", "concept");
Q("O", "If a country has a current account deficit, it must have",
  ["a financial (capital) account surplus", "a financial account deficit", "a government budget surplus", "a trade surplus", "an appreciating currency"], 0,
  "The balance of payments must balance: current account + financial/capital account = 0. A trade deficit is paid for by net inflows of foreign investment.", "concept");
Q("O", "Americans increase their purchases of Japanese cars. In the foreign exchange market,",
  ["demand for yen falls and the yen depreciates", "supply of dollars increases, the dollar depreciates, and the yen appreciates", "the dollar appreciates", "demand for dollars increases", "there is no effect"], 1,
  "To buy Japanese cars Americans need yen: they supply dollars and demand yen. The yen appreciates; the dollar depreciates.", "graph");
Q("O", "The exchange rate changes from 1 dollar = 100 yen to 1 dollar = 120 yen. The dollar has",
  ["depreciated", "appreciated", "been devalued by the Fed", "stayed the same in value", "become a fixed currency"], 1,
  "One dollar now buys MORE yen, so the dollar appreciated (and the yen depreciated). U.S. goods are now pricier for Japanese buyers.", "calc");
Q("B", "A tariff on imported steel is most likely to",
  ["lower the domestic price of steel", "raise the domestic price of steel and help domestic steel producers at consumers' expense", "increase the quantity of steel imported", "benefit steel-using industries", "have no effect on prices"], 1,
  "Tariff = tax on imports. Domestic price rises, domestic producers gain, consumers and steel-using firms lose, government collects revenue, there is a deadweight loss. A quota limits the quantity instead.", "concept");
Q("O", "In an open economy, expansionary monetary policy will tend to",
  ["raise interest rates and appreciate the currency", "lower interest rates, depreciate the currency, and increase net exports", "lower interest rates and appreciate the currency", "reduce net exports", "have no effect on exchange rates"], 1,
  "Lower rates mean capital flows out and less demand for dollars, so the dollar depreciates and NX rise. This REINFORCES the AD increase.", "concept");
Q("O", "In an open economy, expansionary fiscal policy financed by borrowing tends to",
  ["lower interest rates and raise net exports", "raise interest rates, appreciate the currency, and reduce net exports", "depreciate the currency", "increase the money supply", "eliminate the trade deficit"], 1,
  "Borrowing raises interest rates, attracts foreign capital, the dollar appreciates, NX fall. This partly offsets the fiscal stimulus (international crowding out).", "concept");
Q("O", "If the inflation rate in the U.S. is higher than in its trading partners, over time the dollar will tend to",
  ["appreciate", "depreciate", "remain fixed", "become the world's reserve currency", "be unaffected"], 1,
  "U.S. goods become relatively expensive, foreigners buy fewer of them, demand for dollars falls, so the dollar depreciates.", "concept");
Q("O", "A U.S. resident buys a bond issued by a British company. In the U.S. balance of payments, this is recorded in the",
  ["current account as an import", "current account as an export", "financial (capital) account as an outflow", "financial account as an inflow", "government budget"], 2,
  "Buying a foreign asset = financial (capital) account; money flows OUT of the U.S. to buy it.", "concept");
Q("B", "A quota differs from a tariff in that a quota",
  ["taxes imports", "limits the quantity of a good that can be imported", "always raises government revenue", "lowers domestic prices", "encourages more imports"], 1,
  "Quota = physical limit on import quantity. Tariff = tax. Both raise domestic prices and protect domestic producers.", "concept");
Q("O", "Which group would be HURT by a depreciation of the U.S. dollar?",
  ["U.S. exporters", "Foreign tourists visiting the U.S.", "U.S. tourists traveling abroad", "U.S. firms competing with imports", "Foreigners buying U.S. goods"], 2,
  "A weaker dollar buys less foreign currency, so American travelers and importers lose. U.S. exporters and foreign tourists in the U.S. gain.", "concept");
Q("O", "A trade deficit occurs when",
  ["government spending exceeds tax revenue", "a country's imports exceed its exports", "a country's exports exceed its imports", "the currency appreciates", "the financial account is in deficit"], 1,
  "Trade deficit = imports > exports (net exports negative). Don't confuse it with the BUDGET deficit (G > T).", "concept");

/* ============ ADDED: topics named on the current official outline ============ */
Q("F", "At a 10 percent annual interest rate, what is the present value of $1,100 received one year from now?",
  ["$990", "$1,000", "$1,010", "$1,100", "$1,210"], 1,
  "Present value = future value / (1 + r)^n = 1,100 / 1.10 = $1,000. Money today is worth more than the same money later because it can earn interest.", "calc");
Q("F", "You deposit $1,000 at 5 percent interest compounded annually. After 2 years you will have",
  ["$1,050.00", "$1,100.00", "$1,102.50", "$1,150.00", "$1,200.00"], 2,
  "Future value = PV x (1 + r)^n = 1,000 x 1.05 x 1.05 = $1,102.50. Compounding earns interest on interest.", "calc");
Q("F", "Buying a corporate bond means you",
  ["own a share of the company", "have lent money to the company in exchange for interest", "hold money in its most liquid form", "receive dividends that vary with profits", "become a member of the Federal Reserve"], 1,
  "Bond = an IOU (debt): you are a lender and get interest. Stock = ownership (equity): you may get dividends and capital gains.", "concept");
Q("M", "The cost a restaurant pays to reprint its menus because of rising prices is an example of",
  ["shoe-leather costs", "menu costs", "the substitution bias", "structural unemployment", "crowding out"], 1,
  "Costs of inflation: menu costs (changing prices), shoe-leather costs (extra trips to the bank to avoid holding cash), uncertainty, and arbitrary redistribution from lenders to borrowers.", "concept");
Q("N", "The short-run aggregate supply curve slopes upward mainly because",
  ["the money supply is fixed", "nominal wages and some prices are sticky and slow to adjust", "consumers feel wealthier when prices rise", "interest rates fall when prices rise", "potential output rises with the price level"], 1,
  "With sticky wages, a higher price level raises firms' profits per unit, so they produce more in the short run. In the long run wages adjust and LRAS is vertical.", "graph");
Q("N", "The aggregate supply curve is horizontal (Keynesian case) and the MPC is 0.75. Government spending rises by $25 million. Real GDP will rise by",
  ["$18.75 million", "$25 million", "$75 million", "$100 million", "$133 million"], 3,
  "Multiplier = 1 / (1 - 0.75) = 4. With a horizontal AS curve there is no price effect, so the full multiplier works: 4 x $25 million = $100 million. (Modeled on an official sample question.)", "calc");
Q("S", "The economy moves along the short-run Phillips curve from a point of low unemployment and high inflation to a point of higher unemployment and lower inflation. Which action could cause this?",
  ["The Fed buys government bonds", "The Fed sells government bonds", "Congress cuts income taxes", "Oil prices fall sharply", "Expected inflation rises"], 1,
  "Moving down/right along the SRPC = AD shifted LEFT. A Fed bond sale (tight money) does that. Oil prices and expectations would SHIFT the curve, not move along it. (Modeled on an official sample question.)", "graph");
Q("B", "Country A needs 4 hours of labor to make a car and 2 hours to make a TV. Country B needs 6 hours to make a car and 2 hours to make a TV. Which is true?",
  ["A has a comparative advantage in TVs", "A has a comparative advantage in cars and B in TVs", "B has a comparative advantage in cars", "Neither country should specialize", "B has an absolute advantage in cars"], 1,
  "This is an INPUT table (hours per unit), so lower hours = more productive. Opportunity cost of 1 car: A = 4/2 = 2 TVs; B = 6/2 = 3 TVs. A gives up fewer TVs, so A has the comparative advantage in cars; B in TVs (B's TV costs 1/3 car vs. A's 1/2 car).", "calc");
Q("B", "Country X can produce 800 cotton or 1,600 wheat; Country Y can produce 1,600 cotton or 800 wheat. If they trade, Country Y should",
  ["export wheat and import cotton", "export cotton and import wheat", "produce both goods itself", "export both goods", "not trade, because trade won't help either"], 1,
  "Y's opportunity cost of 1 cotton is 0.5 wheat; X's is 2 wheat. Y makes cotton more cheaply, so Y exports cotton and imports wheat. (Modeled on an official sample question.)", "calc");
Q("B", "Buyers and sellers both expect the price of a good to rise next month. This month, equilibrium",
  ["price falls and quantity rises", "price rises and the change in quantity is indeterminate", "price and quantity both fall", "quantity rises and price is unchanged", "nothing changes"], 1,
  "Buyers buy more now (demand right); sellers hold goods back for the higher future price (supply left). Both push price UP; the quantity effects cancel, so quantity is indeterminate. (Modeled on an official sample question.)", "graph");
Q("B", "A price floor is set at $2. At $2, consumers want to buy 300 units and producers want to sell 500 units. The result is",
  ["a shortage of 200 units", "a surplus of 200 units", "a surplus of 500 units", "a shortage of 300 units", "equilibrium at 400 units"], 1,
  "Surplus = quantity supplied - quantity demanded = 500 - 300 = 200. A floor above equilibrium creates a surplus (like the minimum wage creating unemployment).", "calc");
Q("O", "The real interest rate is 8 percent in the U.S. and 5 percent in Europe, and financial capital moves freely. The most likely result is",
  ["capital flows from the U.S. to Europe, raising U.S. rates", "capital flows from Europe to the U.S., lowering U.S. rates and raising European rates", "no capital flows, because rates are fixed", "the dollar depreciates", "U.S. net exports rise"], 1,
  "Financial capital flows toward the HIGHER interest rate. Supply of loanable funds rises in the U.S. (rate falls) and falls in Europe (rate rises). Demand for dollars rises, so the dollar appreciates.", "graph");
Q("O", "Spending by foreign tourists visiting the United States is recorded in the U.S. balance of payments as",
  ["an import of services in the current account", "an export of services in the current account", "an inflow in the financial account", "an outflow in the financial account", "a government transfer"], 1,
  "Foreigners buying U.S. services (hotels, meals) = U.S. service EXPORTS, in the current account. It brings foreign currency in, just like selling goods abroad.", "concept");
Q("O", "Interest that the U.S. government pays to foreign holders of U.S. Treasury bonds appears in the",
  ["financial account as an inflow", "current account as an investment income payment", "capital account as a transfer of assets", "balance of trade in goods", "it is not recorded"], 1,
  "Trap: BUYING the bond is a financial-account transaction, but the INTEREST paid on it is investment income in the current account.", "concept");
Q("O", "A country keeps its currency pegged at a fixed rate to the dollar, but market pressure is pushing its currency down. To defend the peg, its central bank would",
  ["sell its own currency and buy dollars", "buy its own currency using its dollar reserves", "lower domestic interest rates", "print more of its own currency", "impose a tax on exports"], 1,
  "To hold the price up, the central bank creates demand for its currency: it sells foreign reserves (dollars) and buys its own currency. Raising its interest rates would also help.", "concept");
Q("M", "Which statement about the GDP deflator and the CPI is correct?",
  ["Both measure only consumer goods", "The CPI uses a fixed basket of consumer goods; the deflator covers all goods and services in GDP", "The deflator uses a fixed basket; the CPI covers all goods", "Both include imported goods equally", "Neither is used to measure inflation"], 1,
  "CPI = fixed basket of what a typical urban household buys (includes imports). GDP deflator = all domestically produced final goods and services, with the mix changing each year.", "concept");
Q("F", "If the Fed raises the interest rate it pays banks on their reserves (IORB), the most likely short-run effects are",
  ["banks lend more, interest rates fall, AD rises", "banks hold more reserves, market interest rates rise, AD falls", "the money multiplier rises", "bond prices rise", "the dollar depreciates"], 1,
  "Paying banks more to hold reserves makes lending less attractive: market rates (like the federal funds rate) rise, existing bond prices fall, investment and AD fall. This is how the Fed mainly steers rates today.", "concept");
Q("F", "The Federal Reserve's 'dual mandate' from Congress is to pursue",
  ["a balanced budget and low taxes", "maximum employment and stable prices", "a strong dollar and a trade surplus", "high stock prices and low interest rates", "full employment and a zero national debt"], 1,
  "Congress gave the Fed two goals: maximum employment and stable prices (low, steady inflation, about 2%). Budgets and taxes are fiscal policy, set by Congress.", "concept");
Q("F", "Members of the Federal Reserve Board of Governors serve 14-year terms mainly to",
  ["match the length of a Senate term", "protect monetary policy from short-term political pressure", "let each President appoint the whole board", "align with the business cycle", "allow the Treasury to control interest rates"], 1,
  "Long, staggered terms keep the Fed independent, so it can make unpopular choices (like raising rates to fight inflation) without election pressure.", "concept");

/* ============ CONCEPT TAGS (used by the drill page to find weak spots) ============ */
var CONCEPT_IDX = {
  "fiscal":[0,19,24], "monetary":[1,15,25,29], "policymix":[20,28], "phillips":[2,3,21,22,23,139],
  "unemp-types":[8,9,10,11], "inflation":[4,12,13,14], "crowding":[5,6,7], "longrun":[16,17], "schools":[18,26,27],
  "mm":[30,31,32,33,50,53,54], "money-basics":[34,35,36,37,51,52], "bonds":[38,133,134,135], "fed-tools":[39,40,41,49,149],
  "fed-structure":[55,150,151], "money-market":[42,43,56], "loanable":[44,45,46], "qtm":[47,48],
  "gdp-count":[57,58,59,69,70,73,75], "gdp-calc":[60,61,62,71,72,76], "price-index":[63,64,68,136,148], "unemp-rate":[65,66,67], "cycle":[74,107],
  "multipliers":[77,78,79,80,81,82,83,84,93,138], "ad-shifts":[85,86,94], "as-shifts":[87,88,92,137], "adas-outcomes":[89,90,91,95],
  "scarcity-ppc":[96,97,98,99,100,106], "comp-adv":[101,102,103,140,141], "supply-demand":[105,108,142], "price-controls":[104,125,130,143],
  "rule70":[109,110], "growth":[111,112,113,114,115,116,117,118],
  "fx":[119,123,124,128,131,147], "bop":[121,122,129,132,145,146], "capital-flows":[120,126,127,144]
};
for (var ck in CONCEPT_IDX) CONCEPT_IDX[ck].forEach(function (i) { BANK[i].c = ck; });
