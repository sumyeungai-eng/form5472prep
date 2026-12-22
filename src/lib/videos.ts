import { ORG_REF, SITE_URL } from "@/lib/seo";

// The YouTube walkthrough for each guide page, also shown on its own watch page
// (/videos/<slug>). A video appears anywhere only once its uploadDate has passed, which must match the release time scheduled in YouTube
// Studio: if the schedule moves, change it here too. Its thumbnail must exist at
// public/videos/<slug>.jpg (1280x720). Transcripts are the recorded captions.
export type Video = {
  path: string;
  slug: string;
  youtubeId: string;
  /** ISO 8601 with a time zone, e.g. "2027-01-05T09:00:00Z". */
  uploadDate: string;
  durationSeconds: number;
  title: string;
  description: string;
  /** 3 to 5 takeaways for the watch page. Only what this video's transcript says, qualifiers included. */
  keyPoints: string[];
  /** onScreen: text the narration points at but does not read out. */
  chapters: { start: number; title: string; transcript: string; onScreen?: string }[];
};

export const VIDEOS: Video[] = [
  {
    path: "/file-form-5472",
    slug: "how-to-file-form-5472",
    youtubeId: "5dH5Mh3N1Bk",
    uploadDate: "2026-12-22T06:10:27-08:00",
    durationSeconds: 319,
    title: "How to File Form 5472 for a Foreign-Owned US LLC",
    description: "A foreign-owned US disregarded LLC with reportable transactions files Form 5472 attached to a pro forma Form 1120, by fax or mail.",
    keyPoints: [
      "This covers a US LLC with one owner who is a foreign person, where the LLC has not chosen to be taxed as a corporation. It must file for any year with a reportable transaction with a related party, and the owner is a related party.",
      "The package is Form 5472 attached to a mostly blank (pro forma) Form 1120. It goes to the IRS by fax or mail, not online.",
      "Prepare a separate Form 5472 for each related party that has reportable transactions.",
      "For a calendar year, the filing is generally due April 15. Sending Form 7004 by the original deadline generally gives 6 more months.",
      "If you do not file, or do not keep the required records, the penalty starts at $25,000 per affected related party, per tax year. A substantially incomplete form counts as missing.",
    ],
    chapters: [
      { start: 0, title: "How do you file Form 5472?", transcript: "How do you file Form 5472? Attach it to a mostly blank corporate tax return called Form 1120 and send both to the IRS by fax or mail. This is for a US LLC with just 1 owner. That owner is a foreign person, and the LLC hasn't chosen to be taxed as a corporation." },
      { start: 20, title: "Does your LLC need to file this year?", transcript: "Does your LLC need to file this year? Yes, if it had a reportable transaction with a related party. As the owner, you're a related party. Step 1. Check this year's transactions. Say you paid to set up our fictional company, Tarnwick Ridge LLC. That alone means it must file. Money you invest or withdraw as the owner counts too. So do closing costs you pay personally. You can skip the form only if the LLC had no reportable transactions with any related party that year, foreign or US." },
      { start: 55, title: "What goes on Form 1120?", transcript: "What goes on Form 1120? Start with the LLC's name and address and items B and E on page 1. Step 2. Prepare this mostly blank return, called a pro forma 1120. Use the address where you run the LLC. Don't use your registered agent's address. In B, enter the company's employer identification number, or EIN. In E, check Initial return for the company's first return. Check Final return for its last return if the company will no longer exist. Write “Foreign-owned U.S. DE” across the top." },
      { start: 94, title: "Whose details go on Form 5472?", transcript: "Whose details go on Form 5472? List the LLC, its owner and the related party. Step 3. Prepare a separate form for each related party with reportable transactions. Use English and US dollars. In Part I, enter the total value of what the LLC owns at year-end. Add its business activity and transaction totals. On line 1g, count all of this year's forms, including this one. Check 1j the first year you file this form. For Tarnwick Ridge, check boxes 2 and 3. Enter the foreign owner's details in Part II. Use the owner's US tax ID if they have one. Otherwise, give them a reference number. Use the same reference number each year. Put it in Part III only when the owner is the related party. Also enter their foreign tax ID in Part II, or write “None” if they don't have one. Complete Part III even if the related party is the owner." },
      { start: 154, title: "Where do you report each transaction?", transcript: "Where do you report each transaction? Step 4. Match each transaction to its section. If you check “foreign person” in Part III, complete Part IV even if both totals are 0. Report loans from the owner here, along with sales and rent paid entirely in money. If you can't determine the exact amount, use a reasonable estimate and check the estimates box. Part V covers other transactions outside Part IV. Examples include owner investments, withdrawals and setup costs you paid yourself. Check the box and attach a note describing them. For noncash deals or deals below full value with a foreign related party, also check Part VI. Attach a description with the approximate value. Attach a list of any exchange rates you used. Complete Part VII on every form. Check whether Parts VIII and IX apply." },
      { start: 207, title: "When is Form 5472 due?", transcript: "When is Form 5472 due? Generally April 15 for a calendar year. Step 5. Check your Form 1120 deadline. Use the owner's US tax year, or the calendar year if they have none. If the deadline falls on a weekend or legal holiday, use the next business day. Need more time? Send Form 7004 to the same fax number or mailing address by the original deadline. Write “Foreign-owned U.S. DE” across the top. Enter 12 on line 1. That generally gives you 6 more months to file. If you fail to file or keep required records, the penalty starts at $25,000 per affected related party per tax year. A substantially incomplete form counts as missing." },
      { start: 254, title: "Who signs the forms?", transcript: "Who signs the forms? Whoever has authority to sign for the LLC. Step 6. Have them sign and date Form 1120. A paid preparer generally fills in and signs their section too, including their preparer tax identification number, or PTIN. Step 7. Fax at 300 dpi or higher, or mail to the special IRS address in Ogden, Utah. You can't file this package online. Step 8. Keep proof you sent it on time." },
      { start: 287, title: "Can Form5472 Prep help you file?", transcript: "Can Form5472 Prep help you file? Yes. We prepare Form 5472 and the pro forma 1120. A tax accountant who holds an IRS PTIN reviews the package. You check it and sign it. We fax it to the IRS and keep the receipt on your filing page." },
    ],
  },
  {
    path: "/form-5472-fax-number",
    slug: "fax-form-5472-to-irs",
    youtubeId: "p8tzcxGJTMQ",
    uploadDate: "2027-01-07T14:00:00Z",
    durationSeconds: 301,
    title: "How to Fax Form 5472 to the IRS (and Keep Proof You Sent It)",
    description: "Fax the signed pro forma 1120 and attached Form 5472 to the IRS's dedicated number at 300 DPI or higher, and save the transmission report.",
    keyPoints: [
      "For a US LLC with one foreign owner that has not chosen to be taxed as a corporation, fax the signed pro forma Form 1120, each Form 5472 and the required attachments together, at 300 dpi or higher.",
      "The IRS lists 855-887-7737 for this filing. Check the number in the current Form 5472 instructions before you send.",
      "Someone with authority to sign for the LLC signs and dates Form 1120 first. A paid preparer generally completes and signs their own section too.",
      "For a calendar year, the deadline is generally April 15. Faxing Form 7004 to the same number by the original deadline generally gives 6 more months.",
      "A successful fax report shows that the fax went through, not that the IRS processed or accepted the filing. Keep it with an exact copy of everything you sent.",
    ],
    chapters: [
      { start: 0, title: "How do you fax Form 5472 to the IRS?", transcript: "How do you fax Form 5472 to the IRS? Fax it together with a signed, mostly blank corporate return called Form 1120. Use the special IRS fax number and send at 300 dpi or higher. This is for a US LLC with just 1 owner. That owner is a foreign person, and the LLC hasn't chosen to be taxed as a corporation." },
      { start: 24, title: "When does your LLC need to file?", transcript: "When does your LLC need to file? When it has a reportable transaction with a related party. You count as a related party. Others can qualify too, whether foreign or US. Say you invested in our fictional company, Tarnwick Ridge LLC. That alone means the LLC must file. The mostly blank 1120 is called a pro forma return. You can fax the forms or mail them. You can't file them online." },
      { start: 52, title: "When should you send the fax?", transcript: "When should you send the fax? By the deadline for Form 1120, including any extension. Step 1. Check your filing date. For a calendar year, it's generally April 15. If that falls on a weekend or legal holiday, you have until the next business day. Need more time? Fax Form 7004 to the same number by the original deadline. Write “Foreign-owned U.S. DE” across the top. In Part I, on line 1, enter 12. That's the code for Form 1120. The extension generally gives you 6 more months to file." },
      { start: 87, title: "What goes in the fax?", transcript: "What goes in the fax? The signed 1120, each Form 5472 and the statements you need to attach. Step 2. Prepare the pro forma 1120. Write “Foreign-owned U.S. DE” across the top. Enter the LLC's name and the address where you run it. Don't use your registered agent's address. Item B is for the company's employer identification number. In E, check the boxes that apply, like Initial return for a first return. Step 3. Add 1 Form 5472 for each related party with reportable transactions. Use English and US dollars. On line 1g of each form, enter the total number of these forms for the year. If you check “foreign person” in Part III, complete Part IV even if both totals are 0. Complete Part VII on every form. Step 4. Add the attachments. For Tarnwick Ridge, check Part V and attach a note describing the owner's investment. If the owner took money out as a distribution, describe that too. For noncash deals or deals below full value with a foreign related party, check Part VI. Attach a description with the approximate value. If you converted currencies, include a list of the exchange rates you used." },
      { start: 167, title: "Who signs before you fax?", transcript: "Who signs before you fax? Whoever has authority to sign for the LLC. Step 5. Have them sign and date Form 1120. If you paid someone to prepare it, they generally fill in and sign the paid preparer section too. They include their preparer tax identification number, or PTIN." },
      { start: 186, title: "Which fax number do you use?", transcript: "Which fax number do you use? The IRS lists 855-887-7737. Step 6. Check that number in the current Form 5472 instructions before sending. Step 7. Fax the whole signed package through a service that supports 300 dpi or higher. Prefer mail? Use the special IRS address in Ogden, Utah. Don't use the addresses in the 1120 instructions. With certain IRS-listed delivery services, mailing on time can count as filing on time. Ask the service for written proof of the mailing date." },
      { start: 225, title: "What does the fax receipt prove?", transcript: "What does the fax receipt prove? A successful report shows the fax went through. It doesn't tell you whether the IRS processed or accepted your filing. Step 8. Save that report with an exact copy of everything you sent. Keep enough records to show your return is correct. If you fail to file as required or don't keep required records, the penalty starts at $25,000 per affected related party per tax year. A substantially incomplete filing counts as missing. If you're asking the IRS to excuse a penalty, explain what went wrong and why. That's your case for reasonable cause. Show good faith by explaining how you tried to follow the rules. Put all the facts in writing and declare they're true under penalties of perjury." },
      { start: 272, title: "Can Form5472 Prep fax it for you?", transcript: "Can Form5472 Prep fax it for you? Yes. We prepare both forms. A tax accountant who holds an IRS PTIN reviews the package. You check it and sign it. Then we fax it to the IRS. Your receipt stays on your filing page." },
    ],
  },
  {
    path: "/late-form-5472",
    slug: "late-form-5472-past-years",
    youtubeId: "4pcBnF8CHww",
    uploadDate: "2026-12-22T06:09:57-08:00",
    durationSeconds: 302,
    title: "Late Form 5472: How to Catch Up on Past Years (Reasonable Cause)",
    description: "For each missed year requiring Form 5472, attach it to that year's pro forma 1120 and consider including a reasonable-cause statement.",
    keyPoints: [
      "This is for a US LLC with one foreign owner that has not chosen to be taxed as a corporation. Check each year for reportable transactions with a related party. For older years, the tax year must start on or after January 1, 2017, and end on or after December 13, 2017.",
      "Each missed year needs its own pro forma Form 1120, with a separate Form 5472 for each related party that had reportable transactions.",
      "Before you send anything, check whether you already filed for that year or heard from the IRS. If so, find out how to correct the problem first.",
      "You can attach a reasonable-cause statement to each late return, giving all the facts under penalties of perjury. The IRS considers reasonable cause and good faith case by case. Relief from the initial penalty is never assured, and the IRS may charge it before considering your statement.",
      "For tax years starting in 2018 or later, the penalty starts at $25,000 per affected related party, per tax year. It can apply again if the problem continues beyond 90 days after the IRS mails notice.",
    ],
    chapters: [
      { start: 0, title: "How do I catch up on Form 5472?", transcript: "How do you catch up if you missed Form 5472? File separately for each year you missed a required form. This video is for you if you're the only owner of a US LLC, you're a foreign person, and your LLC hasn't chosen to be taxed as a corporation. Each year needs a pro forma Form 1120. That’s a mostly blank corporate return. Attach a separate Form 5472 for each related party with reportable transactions." },
      { start: 29, title: "Which years do I need to file for?", transcript: "Which years do you need to file for? Check each year for transactions the LLC must report with someone connected to it, like you, its owner. The IRS calls you a related party. For older years, check both dates. The tax year must start on or after January 1, 2017, and end on or after December 13, 2017. Take a fictional company, Tarnwick Ridge LLC. Its owner paid to set it up in year 1 and took money out in year 2. Both count as reportable transactions, so the LLC needs to file for both years. Money you invest or take out as an owner goes in Part V. Genuine owner loans go in Part IV. You can skip Form 5472 only if the LLC had no reportable transactions with any related party that year, foreign or US. Missing information can give the IRS more time to work out how much tax you owe. That window can stay open until at least 3 years after you supply the information." },
      { start: 91, title: "What should I check before sending anything?", transcript: "What should you check before filing? First, check whether you already filed for that year or heard from the IRS. If so, find out how to correct the problem before sending another package. The general IRS instructions apply if you're not under audit or criminal investigation. They don't apply if the IRS has contacted you about the missing forms. They generally say to attach the missing form to a corrected income tax return. But this type of LLC has no separate income tax return of its own. So check the specific instructions for Form 5472." },
      { start: 125, title: "How do I prepare each year's forms?", transcript: "How do you prepare each year's forms? Start with the forms for that tax year. On the 1120, enter the LLC's name and the address where you actually run it. Don't use your registered agent's address. Put the LLC's tax ID, called its EIN, in item B. In item E, check Initial return if this is the LLC's first return. On Form 5472, follow that year's instructions for marking the first filing year. Older forms use different line numbers. Use the owner’s US tax ID if they have one. Otherwise, assign them a reference number and keep it the same each year. In Part II, also enter their foreign tax ID. If they don't have one, write “None”. Report amounts in US dollars. Attach a list of the exchange rates you used." },
      { start: 175, title: "How do I explain why I was late?", transcript: "How do you explain why you were late? You can attach a written explanation to each late return you're asking the IRS to excuse. That's called a reasonable-cause statement. Give all the facts you rely on. Explain what happened, when it happened and how quickly you fixed it. Include a declaration that you're telling the truth under penalties of perjury. The IRS considers whether you had reasonable cause and acted in good faith, case by case. An honest misunderstanding can count if it was reasonable given your knowledge and experience. If you followed professional advice, explain why it was reasonable to rely on it. Small companies meeting all the conditions on screen get more generous consideration. The IRS may charge a penalty before it considers your statement. You may need to answer a letter and send your explanation again.", onScreen: "Small companies must meet all of these: gross receipts of $20 million or less that tax year; unaware of the requirements; limited US presence and contact; met all relevant IRS requests fully and promptly." },
      { start: 229, title: "How much could a late filing cost?", transcript: "How much could a late filing cost? For tax years starting in 2018 or later, the penalty starts at $25,000 per affected related party, per tax year. For earlier years covered by this rule, it was $10,000. It applies if you fail to file as required or don't keep the required records. A substantially incomplete form counts as missing. If the problem continues beyond 90 days after the IRS mails notice, the same amount can apply again for each affected related party. Each additional 30-day period counts, even if the problem lasts only part of that period." },
      { start: 267, title: "Can Form5472 Prep help me catch up?", transcript: "Can Form5472 Prep help you catch up? Yes. We prepare both forms for eligible years from 2018 onward. We include a reasonable-cause statement for missed years without an IRS penalty notice. A tax accountant who holds an IRS PTIN reviews your filing. You check and sign. We fax it to the IRS." },
    ],
  },
  {
    path: "/blog/final-form-5472-closing-foreign-owned-llc",
    slug: "final-form-5472-closing-llc",
    youtubeId: "O544ILXmfeA",
    uploadDate: "2027-01-19T14:00:00Z",
    durationSeconds: 284,
    title: "Final Form 5472 When You Close a Foreign-Owned LLC: Step by Step",
    description: "If your foreign-owned LLC had reportable transactions in its final year, attach Form 5472 to a pro forma 1120 and check \"Final return\" on the 1120.",
    keyPoints: [
      "A US LLC with one foreign owner that has not chosen to be taxed as a corporation still files Form 5472 for its closing year if it had a reportable transaction. A final withdrawal by the owner counts.",
      "The final filing is generally due on the 15th day of the 4th month after the LLC legally closes. In the video's example, closing on August 31 means a December 15 deadline.",
      "Check Final return in item E of the pro forma Form 1120, even if the LLC closes on December 31. If the final year is shorter than usual, enter its start and end dates at the top.",
      "The LLC's EIN is permanent, but you can ask the IRS to deactivate it. First file any outstanding returns and pay any taxes owed.",
      "Keep required records for as long as they might matter for taxes, and at least until the IRS deadlines for assessing and collecting tax have both passed.",
    ],
    chapters: [
      { start: 0, title: "Do I need a final Form 5472 when I close my LLC?", transcript: "Does closing your LLC mean filing Form 5472? Yes, if the LLC had a reportable transaction that year, like a final withdrawal by you as owner. This video is for you if you're the only owner of a US LLC, you're a foreign person, and your LLC hasn't chosen to be taxed as a corporation. You can skip Form 5472 only if the LLC had no reportable transactions with any related party that year, foreign or US." },
      { start: 31, title: "Which payments count in the final year?", transcript: "Which payments count in the final year? Money you invest or take out as an owner counts. As the owner, you're what the IRS calls a related party. Complete a separate Form 5472 for each related party with reportable transactions. Take a fictional company, Tarnwick Ridge LLC. Its owner withdraws the remaining balance. So Tarnwick Ridge must file. Include payments between the LLC and a related party to legally close the business." },
      { start: 62, title: "When is the final Form 5472 due?", transcript: "When is the final filing due? Generally, it's due on the 15th day of the 4th month after the LLC legally closes. If Tarnwick Ridge closes on August 31, count September, October, November, December. That puts the deadline on December 15, well before April. If the deadline falls on a weekend or legal holiday, you have until the next business day. Need more time? Send Form 7004 by the regular deadline. Use the fax number or mailing address in the Form 5472 instructions. That generally gives you 6 more months to file." },
      { start: 99, title: "Where do I mark the return as final?", transcript: "Where do you mark the return as final? Check Final return in item E on Form 1120, even if the LLC closes on December 31. You use a mostly blank version called a pro forma return. It carries Form 5472. If your final year is shorter than usual, enter its start and end dates at the top. Use your US tax year, or the calendar year if you don't have a US tax year. Enter the LLC's name and the address where you run it. Don't use your registered agent's address. In item B, enter the company's federal tax ID, called its EIN." },
      { start: 138, title: "What goes on Form 5472?", transcript: "What goes on Form 5472? Fill in the LLC’s details in Part I. Check both boxes 2 and 3. Enter the owner's details in Part II. Fill out Part III even if it's the same person. If you check “foreign person” in Part III, complete Part IV even if the totals are 0. Include genuine owner loans here. Use US dollars and attach a list of any exchange rates you used. For the owner’s final withdrawal from Tarnwick Ridge, check Part V and attach a description. Include any owner investments in that description. Then answer Part VII. Have the person with authority to sign for the LLC sign and date the 1120. A paid preparer generally signs their section too and enters their preparer tax ID. Fax or mail the package using the Form 5472 instructions." },
      { start: 192, title: "What happens to the LLC's EIN?", transcript: "What happens to the LLC's EIN? It's permanent, but you can ask the IRS to deactivate it when you no longer need it. First, file any outstanding returns and pay any taxes you owe. Write a letter with the LLC's legal name, EIN, business address and reason for the request. Include the letter assigning the EIN if you have it. Check the current mailing address on the IRS website. Check your state's closing rules too." },
      { start: 220, title: "What records should I keep after closing?", transcript: "What records should you keep after closing? Keep your books, transaction records, filed forms and proof you sent them. Keep required records as long as they might matter for taxes. At a minimum, wait until the IRS deadlines for assessing and collecting tax have both passed. If you don't file as required or keep required records, penalties start at $25,000 per affected related party per tax year. A substantially incomplete form counts as missing." },
      { start: 250, title: "Can Form5472 Prep help with my final return?", transcript: "Can we help with your final return? Yes. At Form5472 Prep, we prepare both forms for eligible final years, including short years ending on the date your LLC closes. A tax accountant who holds an IRS PTIN reviews them. You check and sign. Then we fax the package to the IRS." },
    ],
  },
  {
    path: "/blog/form-5472-dormant-llc-no-income",
    slug: "form-5472-no-income",
    youtubeId: "qvUmW36YupE",
    uploadDate: "2027-01-14T14:00:00Z",
    durationSeconds: 195,
    title: "Form 5472 With No Income: Does Your Foreign-Owned LLC Still File?",
    description: "A foreign-owned US disregarded LLC must file Form 5472 if it had a reportable related-party transaction, even if it earned no income.",
    keyPoints: [
      "A US LLC with one foreign owner that has not chosen to be taxed as a corporation must file Form 5472 for any year with a reportable related-party transaction, even if it earned nothing.",
      "Formation costs the owner paid, money the owner put in to open the bank account and money the owner takes back out are all reportable transactions.",
      "The LLC can skip the form only if it had no reportable transactions at all that year. Keep your records either way, because there is a penalty for not keeping the required ones too.",
      "A no-income year uses the same package as any other: Form 5472 attached to a pro forma Form 1120, sent by fax or mail.",
      "For a calendar year, the filing is generally due April 15. If you do not file on time, the penalty starts at $25,000 per affected related party, per tax year.",
    ],
    chapters: [
      { start: 0, title: "Do I need to file Form 5472 if my LLC had no income?", transcript: "Do you need to file Form 5472 if your LLC had no income? If you're the only owner of a US LLC, you're a foreign person, and you put money in or took money out, then yes. A US LLC with one foreign owner must file Form 5472 for any year it has a reportable transaction with a related party, even if it earned nothing." },
      { start: 24, title: "What counts as a reportable transaction when there’s no income?", transcript: "This video covers a US LLC with one owner, where that owner is a foreign person, and the LLC hasn't chosen to be taxed as a corporation. As the owner, you count as a related party. Take a fictional company, Tarnwick Ridge LLC. It earned nothing this year. But its owner paid the formation costs, and put in money to open the bank account. Both are reportable transactions. So is any money the owner takes back out. Sales, rent, services, and loans between the LLC and a related party can count too. And if there's more than one related party with reportable transactions, each one needs its own Form 5472." },
      { start: 65, title: "When can a no-income LLC skip Form 5472?", transcript: "So when can a no-income LLC skip the form? Only when it had no reportable transactions at all that year. On the form, that means nothing to report in Part IV, Part V, or Part VI. Before you skip a year, ask yourself four questions. Did you put money in, or take money out? Did you pay any of the company's bills yourself? Is there a loan between you and the LLC that's still open? Did you and the LLC exchange services or property, even for free? A yes to any of these is a strong sign you need to file. Either way, keep your records. There's a penalty for not keeping the required records, too." },
      { start: 106, title: "What do you file for a no-income year?", transcript: "So what do you actually file? The same package as any other year: a pro forma Form 1120, with Form 5472 attached. Pro forma just means the 1120 is mostly blank. Its job is to carry the 5472. You fill in the LLC's name and address, plus items B and E, and write \"Foreign-owned U.S. DE\" across the top. If it's the first year the LLC is filing, check \"Initial return\" in item E, and box 1j on the 5472. You can't e-file this package. It goes to the IRS by fax or mail. For a calendar year, it's generally due April 15. If you don't file on time, the penalty starts at $25,000, for each related party, for each tax year. And a form that's substantially incomplete counts as not filed." },
      { start: 159, title: "Can Form5472 Prep handle a no-income year for you?", transcript: "Can we handle a no-income year for you? Yes. We prepare the Form 5472 and the pro forma 1120, including the statement that lists money in and money out. A tax accountant who holds an IRS PTIN reviews it. You check it and sign it. Then we fax it to the IRS. You can start at form5472prep.com." },
    ],
  },
  {
    path: "/blog/form-5472-reportable-transactions-examples",
    slug: "reportable-transactions",
    youtubeId: "29gDjAbb6Sc",
    uploadDate: "2027-01-12T14:00:00Z",
    durationSeconds: 186,
    title: "Form 5472 Reportable Transactions: What Counts (Contributions Too)",
    description: "Form 5472 covers specified related-party transactions, including owner contributions and distributions for a foreign-owned US disregarded LLC.",
    keyPoints: [
      "For a US LLC with one foreign owner that has not chosen to be taxed as a corporation, money the owner invests or takes out counts as a reportable transaction.",
      "The owner is a related party. People or companies connected to the owner or the LLC may qualify too, but a payment from an unrelated customer does not count.",
      "Capital contributions and distributions go in Part V, with a note describing each one. Money the owner lends to the LLC goes in Part IV.",
      "Property, rights and services can count even when no money changes hands. For noncash deals or deals below full value with a foreign related party, also check Part VI and attach a description.",
      "You cannot leave out small amounts. The form can be skipped only if the LLC had no reportable transactions with any related party that year, foreign or US.",
    ],
    chapters: [
      { start: 0, title: "What counts as a reportable transaction on Form 5472?", transcript: "What counts as a reportable transaction on Form 5472? Money you invest or take out as the owner counts. This is for a US LLC with just 1 owner. That owner is a foreign person, and the LLC hasn't chosen to be taxed as a corporation." },
      { start: 17, title: "Who counts as a related party?", transcript: "Who counts as a related party? You do. Use Part II for your details. People or companies connected to you or the LLC may qualify too. A payment from an unrelated customer doesn't count. File a separate Form 5472 for each related party with reportable transactions that year. Attach the forms to a mostly blank corporate return called a pro forma 1120. For a US related party, you still file. You can leave individual transactions out of Parts IV–VI." },
      { start: 50, title: "Is money you put in always an investment?", transcript: "Is money you put in always an investment? No. It could be a loan. Say you invest in our fictional company, Tarnwick Ridge LLC. That's a capital contribution. If you lend the company money, report it in Part IV under amounts borrowed. Include loans the company still owed at the start of the year. Part IV also covers sales, rent and services paid entirely in money with a foreign related party. Report the capital contribution in Part V. Money the owner takes out as a distribution goes there too. Check the box and attach a note describing each transaction. If you check “foreign person” in Part III, complete Part IV even if both totals are 0. If the contribution was your only transaction, enter 0 for both totals." },
      { start: 98, title: "What if no money changed hands?", transcript: "What if no money changed hands? Property, rights and services can still count, even without a written agreement. For noncash deals or deals below full value with a foreign related party, also check Part VI. Attach a description of what each side gave or received. Estimate what it was worth on the open market. If you can't, give another reasonable indication of its value." },
      { start: 123, title: "Can you leave out small amounts?", transcript: "Can you leave out small amounts? No. For a Part IV transaction or series totaling up to $50,000, you can write “$50,000 or less.” If you can't determine the amount, use a reasonable estimate and check the estimates box. You can skip the form only if the LLC had no reportable transactions with any related party that year, foreign or US." },
      { start: 148, title: "How can Form5472 Prep help?", transcript: "How can Form5472 Prep help? For eligible LLCs, we prepare both forms and the statement describing owner contributions and distributions. A tax accountant who holds an IRS PTIN reviews the package. That's a preparer tax identification number. You check it and sign it. We fax it to the IRS. Go to form5472prep.com/start." },
    ],
  },
  {
    path: "/form-5472-penalty",
    slug: "form-5472-penalty",
    youtubeId: "F-WUP8lXKws",
    uploadDate: "2026-12-29T14:00:00Z",
    durationSeconds: 196,
    title: "Form 5472 Penalty: $25,000 Explained — Triggers and How to Avoid It",
    description: "For tax years starting in 2018 or later, the Form 5472 penalty starts at $25,000 per affected related party per year.",
    keyPoints: [
      "For tax years starting in 2018 or later, the penalty starts at $25,000 per affected related party, per tax year.",
      "Missing a required filing, filing late, using the wrong method or failing to keep required records can all trigger it. A substantially incomplete form counts as missing.",
      "For those same years, if the problem continues beyond 90 days after the IRS mails a notice, another $25,000 per affected related party applies for each additional 30-day period or part of one. There is no fixed maximum.",
      "The IRS may excuse the initial late-filing penalty if you show reasonable cause and good faith. Explain all the facts in writing under penalties of perjury. The IRS decides case by case, so relief is never assured.",
      "To avoid the penalty, file correctly and on time and keep records of each transaction. For a calendar year, the deadline is generally April 15.",
    ],
    chapters: [
      { start: 0, title: "How much is the Form 5472 penalty?", transcript: "How much is the Form 5472 penalty? For tax years starting in 2018 or later, it starts at $25,000 per affected related party, per tax year. A related party is someone connected to the LLC, like you, its owner. This video is for you if you're the only owner of a US LLC, you're a foreign person, and your LLC hasn't chosen to be taxed as a corporation." },
      { start: 25, title: "What triggers the penalty?", transcript: "What triggers the penalty? Missing a required filing, filing late, using the wrong method or failing to keep required records can all trigger it. A substantially incomplete form counts as missing. You need to file for any year the LLC has a transaction it must report with a related party. Money you invest in the LLC or take out as an owner counts. For years starting before 2018, the penalty was $10,000." },
      { start: 54, title: "Can the penalty grow after an IRS notice?", transcript: "Can the penalty grow after an IRS notice? Yes, if the problem continues beyond 90 days after the IRS mails the notice. For years starting in 2018 or later, that's another $25,000 per affected related party for each additional 30-day period or part of one. There's no fixed maximum. In one example in the regulations, a company filed on day 135. It owed $75,000 for 1 year. That's the starting penalty plus 2 more charges. Failing to provide information or giving false or fraudulent information can also lead to criminal penalties." },
      { start: 95, title: "Can the IRS excuse a late filing?", transcript: "Can the IRS excuse a late filing? Sometimes, if you show you acted in good faith and had a valid reason, called reasonable cause. Explain all the facts in writing. Include a declaration that you're telling the truth under penalties of perjury. Following professional advice doesn't automatically qualify. The IRS decides case by case. Small companies meeting all the conditions on screen get more generous consideration.", onScreen: "Small companies must meet all of these: gross receipts of $20 million or less that tax year; unaware of the requirements; limited US presence and contact; met all relevant IRS requests fully and promptly." },
      { start: 125, title: "How can I avoid the penalty?", transcript: "How can you avoid the penalty? File correctly and on time, and keep records of each transaction. For a calendar year, the deadline is generally April 15. Need more time? Send Form 7004 by the regular deadline. Complete every section that applies and attach all required statements. Prepare 1 Form 5472 for each related party with reportable transactions. Attach each one to a pro forma Form 1120. That’s a mostly blank corporate return. Fax or mail them together. You can't file electronically." },
      { start: 163, title: "How can Form5472 Prep help?", transcript: "How can we help? At Form5472 Prep, we prepare both forms. For eligible missed years without an IRS penalty notice, we include a reasonable-cause statement. A tax accountant who holds an IRS PTIN reviews your filing. You check and sign it. Then we fax it to the IRS." },
    ],
  },
  {
    path: "/form-5472-deadline",
    slug: "form-5472-deadline-extension",
    youtubeId: "I81N-G0tk34",
    uploadDate: "2027-01-05T14:00:00Z",
    durationSeconds: 184,
    title: "Form 5472 Deadline and Extension: April 15 and Form 7004 Explained",
    description: "For calendar-year LLCs, Form 5472 is usually due April 15, and a timely, correctly completed Form 7004 generally adds six months.",
    keyPoints: [
      "For a calendar year, Form 5472 and the pro forma Form 1120 it is attached to are usually due together the following April 15. If the deadline falls on a weekend or legal holiday, you can file the next business day.",
      "The LLC follows its owner's US tax year. If the owner does not have one, use January through December.",
      "For a short first year, the deadline is usually the 15th of the 4th month after that year ends. If you legally close the LLC, count from the closing date.",
      "Form 7004, completed correctly and filed by the regular deadline, generally gives 6 more months. The IRS usually does not confirm approval, but it notifies you if it denies the request.",
      "Once the deadline has passed, it is too late to use Form 7004 for that return. If you do not file as required, the penalty starts at $25,000 per affected related party, per tax year.",
    ],
    chapters: [
      { start: 0, title: "When is Form 5472 due?", transcript: "When is Form 5472 due? For a calendar year, it's usually due the following April 15. This is for you if you're the only owner of a US LLC, you're a foreign person, and the LLC hasn't chosen to be taxed as a corporation." },
      { start: 16, title: "Does my LLC have to file?", transcript: "Does your LLC have to file? Yes, if your LLC had a reportable transaction with you or another related party. For example, investing your own money counts, even if the LLC earned nothing. File a separate Form 5472 for each related party with reportable transactions. Attach Form 5472 to a mostly blank corporate tax return called a pro forma 1120. Both are due together." },
      { start: 44, title: "Which tax year does my LLC use?", transcript: "Which tax year does your LLC use? It follows your US tax year. If you don't have one, use January through December. For 2026, that puts the deadline on April 15, 2027. For a short first year, it's usually the 15th of the 4th month after that year ends. If you legally close your LLC, count from the closing date. If a deadline falls on a weekend or legal holiday, you can file the next business day." },
      { start: 73, title: "How do I get more time to file?", transcript: "How do you get more time to file? File Form 7004 by the regular deadline. Use a separate form for each return. Write “Foreign-owned U.S. DE” across the top. In Part I, on line 1, enter 12. That's the code for Form 1120. Enter the tax year on line 5a. If it's shorter than 12 months, give the reason on line 5b. Use the special fax number or mailing address in the Form 5472 instructions. If you complete it correctly and file on time, you generally get 6 more months. In our example, that's October 15. The IRS usually doesn't confirm approval. It notifies you if it denies the request." },
      { start: 116, title: "What if I missed the deadline?", transcript: "What if you missed the deadline? It's too late to use Form 7004 for that return. If you don't file as required or keep the required records, the penalty starts at $25,000 per affected related party, per tax year. Leaving out substantial information counts as failing to file. If the problem continues more than 90 days after the IRS mails a notice, penalties can grow. The IRS decides case by case whether your reason justifies penalty relief." },
      { start: 148, title: "How can Form5472 Prep help?", transcript: "How can we help? We can prepare and fax Form 7004 for eligible calendar-year filings. We also prepare Form 5472 and the pro forma 1120. A tax accountant who holds an IRS PTIN reviews them. You check and sign. We fax them to the IRS. Start at form5472prep.com." },
    ],
  },
  {
    path: "/form-5472-instructions",
    slug: "common-form-5472-mistakes",
    youtubeId: "EbKchtqVXXA",
    uploadDate: "2026-12-31T14:00:00Z",
    durationSeconds: 213,
    title: "Form 5472 Mistakes: 7 Errors Foreign-Owned LLCs Should Avoid",
    description: "Avoid address errors, missed transactions in zero-income years, omitted contributions, e-filing, wrong destinations, currency errors and late filing.",
    keyPoints: [
      "Use the address of the main office where you run the LLC, not your registered agent's address.",
      "A US LLC with one foreign owner that has not chosen to be taxed as a corporation still files in a year with no income if it had a reportable transaction with a related party. Money the owner invests counts.",
      "Owner contributions and distributions go in Part V with a statement describing the transfer. A genuine loan between you and the LLC goes in Part IV.",
      "You cannot file online. Fax or mail Form 5472 and the pro forma Form 1120 together, using the number or address in the Form 5472 instructions.",
      "Report Part IV amounts in US dollars and attach a list of the exchange rates you used. For a calendar year, the filing is usually due the following April 15.",
    ],
    chapters: [
      { start: 0, title: "What Form 5472 mistakes should you avoid?", transcript: "What Form 5472 mistakes should you avoid? Don't use the wrong address or overlook money you invested when your LLC earned nothing. These 7 checks are for you if you're the only owner of a US LLC, you're a foreign person, and the LLC hasn't chosen to be taxed as a corporation. As the owner, you count as a related party. If you don't file as required or keep the required records, the penalty starts at $25,000 per affected related party, per tax year. A form with substantial information missing counts as unfiled." },
      { start: 36, title: "Can you use your registered agent's address?", transcript: "Can you use your registered agent's address? No. The instructions for Form 1120, the corporate tax return, say to use the main office where you run the LLC. If someone else gets your mail, write C/O, meaning “care of,” on the street address line, followed by their name and address. For a foreign address on Form 5472, line 1a, spell out the country name." },
      { start: 63, title: "Do I file if my LLC earned nothing?", transcript: "Do you still file if your LLC earned nothing? Yes, if your LLC had a reportable transaction with you or another related party. Money you invest in the LLC counts, even with no sales. File a separate Form 5472 for each related party with reportable transactions. If your LLC had no reportable transactions with any related party that year, US or foreign, you can skip the form." },
      { start: 90, title: "Where do I report money going in or out?", transcript: "Where do you report money going in or out? Money you invest is a contribution. Money the LLC pays out to you as an owner is a distribution. For either one, check the box in Part V and attach a statement describing the transfer. A genuine loan between you and the LLC goes in Part IV. If you check “foreign person” in Part III, complete Part IV even if the totals are 0." },
      { start: 117, title: "Can I e-file Form 5472, and where does it go?", transcript: "Can you file online? No. You have to fax or mail both forms together. Attach Form 5472 to a pro forma 1120. Pro forma means you leave most of the return blank. Write “Foreign-owned U.S. DE” across the top of the 1120. Where do you send them? Use the special fax number or mailing address in the Form 5472 instructions." },
      { start: 145, title: "What currency should I use?", transcript: "What currency should you use in Part IV? Use US dollars and attach a list of the exchange rates you used. If you can't work out the exact amount, use a reasonable estimate. Check the estimates box in Part IV." },
      { start: 160, title: "When is Form 5472 due?", transcript: "When is Form 5472 due? For a calendar year, it's usually due the following April 15. If that's a weekend or legal holiday, you have until the next business day. To ask for more time, complete Form 7004 correctly. Send it by that deadline to the same IRS fax number or mailing address." },
      { start: 181, title: "How can Form5472 Prep help?", transcript: "How can we help? We prepare Form 5472, the pro forma 1120 and the Part V statement. A tax accountant who holds an IRS PTIN reviews the package. You check it and sign it. Then we fax it to the IRS. Start at form5472prep.com." },
    ],
  },
  {
    path: "/wyoming-llc-form-5472",
    slug: "wyoming-delaware-llc-non-resident",
    youtubeId: "moRT2GyJHw0",
    uploadDate: "2027-01-21T14:00:00Z",
    durationSeconds: 193,
    title: "Wyoming LLC Non-Resident Tax Filing: Same Form 5472 as Delaware?",
    description: "The same federal Form 5472 rules apply whether you formed your LLC in Wyoming, Delaware or another US state.",
    keyPoints: [
      "The same Form 5472 rules apply in Wyoming, Delaware and every other US state. The video covers a US LLC with one foreign owner that has not chosen to be taxed as a corporation.",
      "US citizens and US tax residents do not become foreign owners just by living abroad.",
      "Generally, the LLC files if it had a reportable transaction with you or another related party. Money you invest counts, even with no sales.",
      "The return uses the address of the main office where you run the LLC, even if that is abroad. The Form 1120 instructions rule out your registered agent's address.",
      "Paying state fees does not cover Form 5472. Send any required forms to the IRS separately.",
    ],
    chapters: [
      { start: 0, title: "Does Form 5472 work differently in Wyoming and Delaware?", transcript: "Does Form 5472 work differently in Wyoming and Delaware? No. The same rules apply nationwide. This is for you if you're the only owner of a US LLC, you're a foreign person, and the LLC hasn't chosen to be taxed as a corporation." },
      { start: 17, title: "Does living abroad make me a foreign owner?", transcript: "Does living abroad make you a foreign owner? No. US citizens and US tax residents don't qualify just by living abroad. For income tax, the IRS generally treats you and the LLC as one. For this reporting rule, it treats the LLC as a separate corporation." },
      { start: 36, title: "When does my LLC need to file?", transcript: "When does your LLC need to file? Generally, file if your LLC had a reportable transaction with you or another related party. Money you invest in the LLC counts, even with no sales. File a separate Form 5472 for each related party with reportable transactions. If your LLC had no reportable transactions with any related party that year, US or foreign, you can skip the form." },
      { start: 63, title: "What do I send to the IRS?", transcript: "What do you send to the IRS? Attach Form 5472 to a pro forma 1120. That's a mostly blank corporate tax return. You can't file online. Use the dedicated IRS fax number or mailing address. If you don't file as required or keep the required records, the penalty starts at $25,000 per affected related party, per tax year. If you leave out substantial information, the form counts as unfiled." },
      { start: 92, title: "When is Form 5472 due?", transcript: "When is Form 5472 due? For a calendar year, it's usually due the following April 15. Your LLC follows your US tax year. If you don't have one, use January through December. If the deadline falls on a weekend or legal holiday, you can file the next business day. File Form 7004 correctly by that deadline and you generally get 6 more months." },
      { start: 116, title: "Which address goes on the return?", transcript: "Which address goes on the return? Use the address of the main office where you run the LLC. The instructions for Form 1120 rule out your registered agent's address. In the IRS example, a Delaware company uses its Little Rock, Arkansas address. Say you formed our fictional company, Tarnwick Ridge LLC, in Wyoming but run it from your office abroad. Give that full foreign address, including the postal code if there is one. Spell out the country." },
      { start: 145, title: "Does paying state fees cover Form 5472?", transcript: "Does paying state fees cover Form 5472? No. Send any required forms separately to the IRS. Delaware collects an LLC tax. Wyoming takes annual reports." },
      { start: 159, title: "How can Form5472 Prep help?", transcript: "How can we help? We prepare Form 5472 and the pro forma 1120 for eligible foreign-owned, single-member LLCs in any state. A tax accountant who holds an IRS PTIN reviews them. You check and sign. We fax them to the IRS. Start at form5472prep.com." },
    ],
  },
];

/** Newest first. The only release check: everything public must go through it. */
export function getReleasedVideos(now = Date.now()): Video[] {
  return VIDEOS.filter((v) => Date.parse(v.uploadDate) <= now).sort(
    (a, b) => Date.parse(b.uploadDate) - Date.parse(a.uploadDate),
  );
}

export function getVideoForPath(path: string, now = Date.now()): Video | null {
  return getReleasedVideos(now).find((v) => v.path === path) ?? null;
}

export function getVideoBySlug(slug: string, now = Date.now()): Video | null {
  return getReleasedVideos(now).find((v) => v.slug === slug) ?? null;
}

/** `path` is the page the markup is on: Google requires Clip URLs to point at that same page. */
export function videoJsonLd(video: Video, path = video.path) {
  const pageUrl = `${SITE_URL}${path}`;
  return {
    "@type": "VideoObject",
    "@id": `${pageUrl}#video`,
    name: video.title,
    description: video.description,
    thumbnailUrl: `${SITE_URL}/videos/${video.slug}.jpg`,
    uploadDate: video.uploadDate,
    duration: `PT${Math.floor(video.durationSeconds / 60)}M${video.durationSeconds % 60}S`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${video.youtubeId}`,
    publisher: ORG_REF,
    hasPart: video.chapters.map((chapter, i) => ({
      "@type": "Clip",
      name: chapter.title,
      startOffset: chapter.start,
      endOffset: video.chapters[i + 1]?.start ?? video.durationSeconds,
      url: `${pageUrl}?t=${chapter.start}`,
    })),
  };
}
