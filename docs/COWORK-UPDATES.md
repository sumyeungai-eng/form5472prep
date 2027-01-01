# Form5472 Prep: system updates for Claude Cowork

**Cowork: read this file first.** It says what is live now, what to tell customers and what changed lately. Claude Code adds to it with every release that changes what customers or staff see.

- Latest copy: `docs/COWORK-UPDATES.md` on the `main` branch of `sumyeungai-eng/form5472prep`. If you are reading a local folder, run `git pull` first.
- `main` is what the live site runs.
- Details of each release: `docs/sessions/`, newest date first.
- If this file and the code disagree, the code is right. Tell the owner.
- **This file is public.** Never add customer names, emails, tax numbers, keys, or notes about security weaknesses.

---

## Live now (last updated 1 January 2027)

| Item | Now |
|---|---|
| New order (`/start`) | Standard $149, ready in 5-7 business days. Express $199, ready to sign in under 3 days |
| Extra return for an existing customer (`/pay/additional-year`) | $99. **For 2026: only when the LLC has closed or is closing.** Also for an earlier tax year or an amended return, when our team has confirmed it |
| Returning customer whose LLC is staying open | Normal price at `/start`. There is no returning-customer discount |
| Tax years that can be finished now | 2025 and earlier |
| Tax year 2026 | **Pre-order**: pay now, finish in January |
| When customers see their forms | Only after our team has checked and released them |
| PDF generator | 2.6.0 |
| Video guides | https://www.form5472prep.com/videos lists every video that is out. Each has its own page with the key points, chapters and full transcript. YouTube channel: https://www.youtube.com/channel/UCaSAnHKR537MpDSxqrH4HrA. Both are fine to send to customers. The videos give general information, not tax advice |

## 2026 pre-orders

**Why they wait:** the IRS has not released the 2026 Form 1120, and the tax year is not over.

### Tell customers
1. **LLC staying open (new or returning customer):** order at https://www.form5472prep.com/start and choose 2026. The price is $149 or $199.
2. **Existing customer closing their LLC in 2026:** pay $99 at https://www.form5472prep.com/pay/additional-year. Use the same email and LLC name as the last order, choose "An extra tax year" and 2026, and tick the box to confirm the LLC has closed or will close in 2026. We copy the details into a new draft and email the link. The email is called "Your 2026 pre-order is confirmed".
3. We email in January, once the IRS releases the 2026 form. The customer confirms the final figures. There is nothing more to pay.
4. We prepare and check the return, the customer signs, and we fax it to the IRS.

**LLC closed before 31 December 2026?** No need to wait. In the draft, tick final return, add the closing date and submit. A closing date of 31 December waits for January like the others.

**Never offer $99 for 2026 to a returning customer just because they ordered before.** The LLC must be closing.

**2025 and 2026 together?** Order 2025 first, then order 2026 separately at `/start`. If the LLC closed before 31 December 2026 and the closing date is filled in, both years can go in one order.

**No email after paying $99?** Check spam, then reply to us with the LLC name. The payment is safe.

### Staff
- These orders are in admin under **Filings → Pre-orders** (since 1 January 2027), no longer under Paid orders. Leave them until the customer submits; the order then moves to Paid orders by itself.
- The turnaround clock starts when the customer submits, not when they pay.

| Alert | Meaning | What to do |
|---|---|---|
| `preorder_mixed_years` | Paid for 2026 together with a year we can do now | Split the order: 2026 cannot be prepared yet |
| `extra_payment_unmatched` | A $99 payment could not be linked to an earlier order, or was for an amended return | Link it by hand |
| `duplicate_charge` | A second payment arrived for the same order | Check Stripe. The owner decides on a refund |
| `prepaid_year_mismatch`, `prepaid_identity_changed`, `prepaid_tier_changed` | The customer changed the tax year, the EIN or the service level after paying | Look at the order before faxing. If a $99 order was changed to 2026 and the LLC is staying open, ask the owner about the price difference |

## Wording rules for customers
- Say "January". Never promise an exact date for the 2026 form.
- Say "a tax accountant who holds an IRS PTIN". Never "IRS-approved" or "licensed".
- Never say "filed in X days". Turnaround means ready to check and sign.
- Never show staff email addresses. Use support@form5472prep.com.
- Only the customer signs. Staff never sign for them.

## Coming next
- **January 2027:** when the IRS releases the 2026 Form 1120, it is added and a finished sample is checked. Everyone waiting is then emailed. Until this file says 2026 is open, it is not.

---

## Update log (newest first)

### 1 January 2027
- **Admin: new Pre-orders section** under Filings, with a count. It lists orders that are paid but not submitted yet. They no longer appear under Paid orders or Unfinished drafts.
- "Unfinished drafts" now shows only people who never paid, with fewer columns and links.
- **"In review" unticks itself** when the fax is confirmed as delivered, so finished orders leave Needs review. Older delivered orders that are still ticked need one untick by hand.
- **Partners can't pay for tax year 2026 yet**, on the dashboard or through the API. They can prepare the draft and let the client fill it in, then pay once the IRS releases the 2026 Form 1120. Filings for an LLC that closed before 31 December 2026 can go ahead now. Partners get no email when 2026 opens, so tell them if they ask.
- Direct customers see no change. The 2026 Form 1120 is still not released, so 2026 stays a pre-order.

### 30 December 2026
- **When a partner's client finishes intake:** partners can get a notice on their server and see when the client last pressed Finish in the API. They can set a return address when they make the intake link so the client sees a button back to their site. The client can still edit the draft until it is paid. Partners still get the email and can try the notice with a test key.

### 28 December 2026
- **Follow-up after our error:** if an error in our own preparation causes a penalty, we write the follow-up response to the IRS at no charge, for you to sign and send. We do not represent customers before the IRS.
- **Company state:** Horizon Furness LLC is a Wyoming limited liability company. The terms, privacy policy, About page, press facts and llms company line use this owner-confirmed description.
- **Pricing and late-filing pages:** `/pricing` now targets Form 5472 filing cost, with a one/two/three-year price table. The late-service lead explains missed years, prices and the exclusion for years covered by an IRS penalty notice. The refund FAQ follows Terms section 6 and keeps the existing full refund after three failed transmission attempts. Prices and the terms themselves are unchanged. Released to main after an independent review. Handoff: `docs/sessions/2026-12-28-pricing-and-late-pages.md`.
- **Company name:** the terms, privacy policy, About page, press page and footer now say Form5472 Prep is operated by Horizon Furness LLC. Use exactly that wording if a customer asks who runs the service. The owner also confirmed Wyoming on 28 December 2026.
- **Terms of Service, section 1:** it now says Form5472 Prep is a done-for-you service that prepares the forms and faxes the signed package to the IRS. It used to say "self-service tool". Prices, refunds and responsibilities have not changed. Never describe us as do-it-yourself software.

### 27 December 2026
- **Form 7004 for partners:** a partner can order a Form 7004 extension for a client at https://www.form5472prep.com/partner/extensions, or through the API. $19 per LLC, per tax year. The client signs nothing and gets no email from us: the receipt, questions and fax confirmation go to the partner. On our order page, "Ordered by partner" shows who ordered it. The contact email on these orders is locked for that reason. Write to the partner, never to the client.
- **Partners can download their filings:** "Download all (CSV)" on the partner dashboard gives a spreadsheet of all their filings. It never contains an SSN.
- **Test keys for partners' developers:** a key that starts with f5p_test_ makes pretend filings, so a developer can try everything without paying or filing. Staff never see them in the filing lists. A partner who says "my API filing is not on the dashboard" is probably using a test key.
- **Status notices for partners:** a partner can now have their own system told when a filing's status changes, for example when it is ready to sign. They enter an address on their server at https://www.form5472prep.com/partner/api, copy the signing secret (shown once) and press "Send a test notice". A notice arrives within about 5 minutes and has the filing's number, status, LLC name and tax years, nothing else. If their server is down we keep trying for about a day; after that they can press "Send all undelivered again". Lost the secret? They save the address again to get a new one. Form 7004 orders send no notices.

### 26 December 2026
- **New homepage wording:** the homepage now says "Flat-rate Form 5472 Filing Service" and explains in one line that customers answer the questions, pay, then check and sign the forms we prepare. Prices, turnaround and the order steps have not changed.
- **2026 pre-order notice on the homepage:** it says the 2026 Form 1120 is expected in January and that an LLC closed before 31 December 2026 can file now. It goes away by itself when 2026 filing opens.
- **Bigger Form 5472 guide:** https://www.form5472prep.com/irs-form-5472 is now our main guide. It explains who must file, quiet years, late years and each part of the form, with a made-up example. Send it to customers who ask "do I need this form?". The shorter beginner article stays at https://www.form5472prep.com/blog/what-is-form-5472.
- **Late returns, wording corrected:** a reasonable cause statement *may* be attached to a late return. Do not tell customers the IRS requires one, and never say it will remove a penalty.
- **Footer names changed:** "Filing services by situation", "Form 5472 complete guide" and "Form 5472 for beginners". The links go to the same pages as before.

### 25 December 2026
- **Staff can see if an email arrived:** the Emails list on each order page now shows "delivered", "bounced" or "complained" (marked as spam) for emails sent from today. Earlier emails stay "sent". If a customer says they got nothing, look there first. Bounced: ask for another email address. Delivered: ask them to check spam.
- **Telegram alert for bounced emails:** staff now get a "Customer email bounced" message. It links to the Form 5472 order, or to the email in Resend when there is no such order (for example EIN and ITIN emails and reminders). Ask the customer for another address and send it again. The message never shows customer details. "Staff email bounced" means one of our own alerts did not arrive.
- **Partners can pay through the API:** a partner can save a card at https://www.form5472prep.com/partner/api and their system can then pay for and submit a filing at their partner price. They can still pay on their dashboard. Stripe keeps the card; we never see the number. If the card is refused, nothing is charged and the filing stays a draft. If a partner sees "This filing is being paid", ask them to wait 10 minutes and try again; they will not be charged twice.

### 24 December 2026
- Form5472 Prep now has a LinkedIn page: https://www.linkedin.com/company/form5472-prep/. It is ours and fine to share.

### 23 December 2026
- **Partner API (first version):** a partner can create a key at https://www.form5472prep.com/partner/api and use it to start client filings from their own system, follow the status, get client and sign links and download the filed return. The guide is on the same page. They still pay for each filing on their dashboard. Not available yet: paying through the API, automatic status notices (webhooks), test keys and Form 7004.
- **Only the client can sign a partner's filing:** partners now tick a box to confirm this before they get a sign link. If a client says the page tells them "Only the client can sign this filing", they are using a browser signed in to the partner's account: ask them to open the link in another browser or on their phone. A partner who files for their own LLC must sign with a different email address from their partner account. Staff see the partner's confirmation on the filing page, as "Sign link promise".

### 22 December 2026
- **Partner emails to clients (built, not switched on yet):** a partner will be able to turn on an "Email link" button that sends the intake or sign link to their client in the partner's name. It needs a separate sending address first, so no partner can see it today. Until this file says it is on, keep saying we never email a partner's clients.
- **Partner branding page:** partners can now set their own logo, name, button colour, contact email and phone at https://www.form5472prep.com/partner/branding (partner sign-in needed). Their clients see these on the intake and signing pages instead of our logo.
- **Partner's own web address:** on the same page a partner can enter an address on their own domain, such as sign.theirfirm.com. They add a DNS record, we add the address to our hosting, then they press "Check connection". Until it says Connected, their client links still open on form5472prep.com, so do not promise otherwise. We still never email a partner's clients about their filings.
- **Video pages:** there is now a page for each video at `/videos`, with the key points, chapters and full transcript. The website footer links to it. New videos appear there by themselves, usually within an hour or so of going public.
- **Privacy policy:** on the video pages, YouTube's player loads when the page opens, so YouTube receives data such as the visitor's IP address then. On all other pages, nothing goes to YouTube until the visitor presses play or picks a chapter. The privacy page now says this (owner decision).
- **YouTube videos:** two guides are public on our channel (Form5472 Prep): "How to File Form 5472" and "Late Form 5472". They also play on `/file-form-5472` and `/late-form-5472`. Eight more go public by 21 January 2027, on Tuesdays and Thursdays, and each then appears on its guide page by itself.
- **Correction, $99 price:** for 2026 it is only for an existing customer whose LLC has closed or is closing. The page now asks them to confirm this. Everyone else pays the normal price.
- **2026 pre-orders opened** (see above).
- **Order wording:** the order page and confirmation email now say our team checks the forms before the customer sees them.
- **Owner loans** now go in Part IV of Form 5472 (generator 2.6.0), no longer in the Part V total.
- **Form 5472 line 1j** ("initial year") now follows the first year the LLC files, not the year it was formed.
- **Form SS-4** (EIN applications) moved to the December 2026 IRS version.
- **Blog and service pages** refreshed for the 2027 filing season.

### 17 December 2026
- A $99 extra-year payment now creates a draft with the customer's earlier details already filled in.

### 15 December 2026
- New $99 page for an extra tax year or an amended return.

### 13 December 2026
- Tax years 2026 and later use the December 2026 version of Form 5472. Earlier years are unchanged.

<!-- Template for a new entry:
### <date>
- **<what changed>:** <what customers or staff will notice, in one plain sentence>.
Also update "Live now" and any instructions above that the change makes wrong.
-->
