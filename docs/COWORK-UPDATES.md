# Form5472 Prep: system updates for Claude Cowork

**Cowork: read this file first.** It says what is live now, what to tell customers and what changed lately. Claude Code adds to it with every release that changes what customers or staff see.

- Latest copy: `docs/COWORK-UPDATES.md` on the `main` branch of `sumyeungai-eng/form5472prep`. If you are reading a local folder, run `git pull` first.
- `main` is what the live site runs.
- Details of each release: `docs/sessions/`, newest date first.
- If this file and the code disagree, the code is right. Tell the owner.
- **This file is public.** Never add customer names, emails, tax numbers, keys, or notes about security weaknesses.

---

## Live now (last updated 22 December 2026)

| Item | Now |
|---|---|
| New order (`/start`) | Standard $149, ready in 5-7 business days. Express $199, ready to sign in under 3 days |
| Extra tax year or amended return (`/pay/additional-year`) | $99, for returning customers |
| Tax years that can be finished now | 2025 and earlier |
| Tax year 2026 | **Pre-order**: pay now, finish in January |
| When customers see their forms | Only after our team has checked and released them |
| PDF generator | 2.6.0 |
| Video guides | https://www.youtube.com/channel/UCaSAnHKR537MpDSxqrH4HrA. Fine to send to customers. The videos give general information, not tax advice |

## 2026 pre-orders

**Why they wait:** the IRS has not released the 2026 Form 1120, and the tax year is not over.

### Tell customers
1. **Returning customer:** pay $99 at https://www.form5472prep.com/pay/additional-year. Use the same email and LLC name as the last order, then choose "An extra tax year" and 2026. We copy the details into a new draft and email the link. The email is called "Your 2026 pre-order is confirmed".
2. **New customer:** start at https://www.form5472prep.com/start and choose 2026.
3. We email in January, once the IRS releases the 2026 form. The customer confirms the final figures. There is nothing more to pay.
4. We prepare and check the return, the customer signs, and we fax it to the IRS.

**LLC closed before 31 December 2026?** No need to wait. In the draft, tick final return, add the closing date and submit. A closing date of 31 December waits for January like the others.

**2025 and 2026 together?** Order 2025 first, then add 2026 for $99. If the LLC closed before 31 December 2026 and the closing date is filled in, both years can go in one order.

**No email after paying $99?** Check spam, then reply to us with the LLC name. The payment is safe.

### Staff
- These orders show as "Pre-order 2026" in admin. Leave them until the customer submits.
- The turnaround clock starts when the customer submits, not when they pay.

| Alert | Meaning | What to do |
|---|---|---|
| `preorder_mixed_years` | Paid for 2026 together with a year we can do now | Split the order: 2026 cannot be prepared yet |
| `extra_payment_unmatched` | A $99 payment could not be linked to an earlier order, or was for an amended return | Link it by hand |
| `duplicate_charge` | A second payment arrived for the same order | Check Stripe. The owner decides on a refund |
| `prepaid_year_mismatch`, `prepaid_identity_changed`, `prepaid_tier_changed` | The customer changed the tax year, the EIN or the service level after paying | Look at the order before faxing |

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

### 22 December 2026
- **YouTube videos:** two guides are public on our channel (Form5472 Prep): "How to File Form 5472" and "Late Form 5472". They also play on `/file-form-5472` and `/late-form-5472`. Eight more go public by 21 January 2027, on Tuesdays and Thursdays, and each then appears on its guide page by itself.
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
