# IRS Form SS-4: AcroForm field map

**Template:** `public/forms/fss4.pdf`, Form SS-4 (Rev. December 2026), footer `(Rev. 12-2026) Created 11/17/26`,
Cat. No. 16055N, downloaded from irs.gov on 2026-12-22. All 91 fields (46 text, 45 checkboxes) are on page 1;
page 2 has none.

**The IRS reuses field names between revisions.** Compared with December 2025 (89 fields), `c1_1` was line 8a and
is now the minor box on 7a, every checkbox group moved up by one, and `f1_10` onwards shifted (from `f1_30`
the numbers are unchanged). Never swap the template without rebuilding this map.

**How it was built:** every text field was filled with its own name and every box ticked, the page was rendered
and read by eye, then checked against widget coordinates. `src/lib/pdf/ss4.test.ts` ("template positions") ties
each field the code uses to the printed label beside it and fails if a future template moves them.

Full names start with `topmostSubform[0].Page1[0].`. Rects are PDF points from the bottom-left corner.

| Line | Field | Type | Rect (x, y, w, h) | Max length |
|---|---|---|---|---|
| EIN box, top right (IRS use; never fill) | `PgHeader[0].f1_1[0]` | Text | 440.2, 708.0, 135.8, 26.1 | 10 |
| 1 Legal name | `f1_2[0]` | Text | 51.4, 684.0, 524.6, 14.0 |  |
| 2 Trade name | `f1_3[0]` | Text | 51.4, 660.0, 243.1, 14.0 |  |
| 3 Care of | `f1_4[0]` | Text | 296.2, 660.0, 279.8, 14.0 |  |
| 4a Mailing address | `Line4ReadOrder[0].f1_5[0]` | Text | 51.4, 636.0, 243.1, 14.0 |  |
| 4b Mailing city, state, ZIP | `Line4ReadOrder[0].f1_6[0]` | Text | 51.4, 612.0, 243.1, 14.0 |  |
| 5a Street address | `f1_7[0]` | Text | 296.2, 636.0, 279.8, 14.0 |  |
| 5b Street city, state, ZIP | `f1_8[0]` | Text | 296.2, 612.0, 279.8, 14.0 |  |
| 6 County and state | `f1_9[0]` | Text | 51.4, 588.0, 243.8, 14.0 |  |
| 7a Applicant is a minor (never tick) | `Line7aReadOrder[0].c1_1[0]` | Checkbox (on=`1`) | 462.8, 590.0, 8.0, 8.0 |  |
| 7b Minor's SSN or ITIN (never fill) | `f1_10[0]` | Text | 476.2, 588.0, 99.8, 14.0 | 11 |
| 7c Name of responsible party | `f1_11[0]` | Text | 51.4, 564.0, 243.1, 14.0 |  |
| 7d SSN, ITIN, or EIN | `f1_12[0]` | Text | 296.2, 564.0, 279.8, 14.0 | 11 |
| 8a Yes | `c1_2[0]` | Checkbox (on=`1`) | 255.2, 542.5, 8.0, 8.0 |  |
| 8a No | `c1_2[1]` | Checkbox (on=`2`) | 298.4, 542.5, 8.0, 8.0 |  |
| 8b Number of LLC members | `f1_13[0]` | Text | 496.8, 540.0, 79.2, 12.0 |  |
| 8c Yes | `c1_3[0]` | Checkbox (on=`1`) | 492.8, 530.0, 8.0, 8.0 |  |
| 8c No | `c1_3[1]` | Checkbox (on=`2`) | 543.2, 530.0, 8.0, 8.0 |  |
| 9a Sole proprietor | `c1_4[0]` | Checkbox (on=`1`) | 60.8, 506.0, 8.0, 8.0 |  |
| 9a Sole proprietor SSN | `f1_14[0]` | Text | 158.4, 504.0, 100.8, 12.0 | 11 |
| 9a Estate | `c1_4[1]` | Checkbox (on=`8`) | 334.4, 506.0, 8.0, 8.0 |  |
| 9a Estate SSN | `f1_15[0]` | Text | 446.4, 504.0, 129.6, 12.0 | 11 |
| 9a Partnership | `c1_4[2]` | Checkbox (on=`2`) | 60.8, 494.0, 8.0, 8.0 |  |
| 9a Plan administrator | `c1_4[3]` | Checkbox (on=`9`) | 334.4, 494.0, 8.0, 8.0 |  |
| 9a Plan administrator TIN | `f1_16[0]` | Text | 439.2, 492.0, 136.8, 12.0 | 11 |
| 9a Corporation | `c1_4[4]` | Checkbox (on=`3`) | 60.8, 482.0, 8.0, 8.0 |  |
| 9a Corporation form number | `f1_17[0]` | Text | 237.6, 480.0, 86.4, 12.0 |  |
| 9a Trust | `c1_4[5]` | Checkbox (on=`10`) | 334.4, 482.0, 8.0, 8.0 |  |
| 9a Trust TIN | `f1_18[0]` | Text | 432.0, 480.0, 144.0, 12.0 | 11 |
| 9a Personal service corporation | `c1_4[6]` | Checkbox (on=`4`) | 60.8, 470.0, 8.0, 8.0 |  |
| 9a Military/National Guard | `c1_4[7]` | Checkbox (on=`11`) | 334.4, 470.0, 8.0, 8.0 |  |
| 9a State/local government | `c1_4[8]` | Checkbox (on=`14`) | 442.4, 470.0, 8.0, 8.0 |  |
| 9a Church | `c1_4[9]` | Checkbox (on=`5`) | 60.8, 458.0, 8.0, 8.0 |  |
| 9a Farmers' cooperative | `c1_4[10]` | Checkbox (on=`12`) | 334.4, 458.0, 8.0, 8.0 |  |
| 9a Federal government | `c1_4[11]` | Checkbox (on=`15`) | 442.4, 458.0, 8.0, 8.0 |  |
| 9a Other nonprofit | `c1_4[12]` | Checkbox (on=`6`) | 60.8, 446.0, 8.0, 8.0 |  |
| 9a Other nonprofit, specify | `f1_19[0]` | Text | 216.0, 444.0, 108.0, 12.0 |  |
| 9a REMIC | `c1_4[13]` | Checkbox (on=`13`) | 334.4, 446.0, 8.0, 8.0 |  |
| 9a Indian tribal | `c1_4[14]` | Checkbox (on=`16`) | 442.4, 446.0, 8.0, 8.0 |  |
| 9a Other | `c1_4[15]` | Checkbox (on=`7`) | 60.8, 434.0, 8.0, 8.0 |  |
| 9a Other, specify | `f1_20[0]` | Text | 144.0, 432.0, 180.0, 12.0 |  |
| 9a Group Exemption Number | `f1_21[0]` | Text | 473.0, 432.0, 103.0, 12.0 |  |
| 9b State | `f1_22[0]` | Text | 274.6, 408.0, 127.9, 14.0 |  |
| 9b Foreign country | `f1_23[0]` | Text | 404.2, 408.0, 171.8, 14.0 |  |
| 10 Started new business | `c1_5[0]` | Checkbox (on=`1`) | 60.8, 386.0, 8.0, 8.0 |  |
| 10 Started new business, specify (first blank) | `f1_24[0]` | Text | 208.8, 384.0, 57.6, 12.0 |  |
| 10 Started new business, specify (second blank) | `f1_25[0]` | Text | 57.6, 372.0, 208.8, 12.0 |  |
| 10 Changed type of organization | `c1_5[1]` | Checkbox (on=`6`) | 276.8, 385.0, 8.0, 8.0 |  |
| 10 Changed type, specify | `f1_26[0]` | Text | 468.0, 384.0, 108.0, 12.0 |  |
| 10 Purchased going business | `c1_5[2]` | Checkbox (on=`7`) | 276.8, 373.0, 8.0, 8.0 |  |
| 10 Hired employees | `c1_5[3]` | Checkbox (on=`2`) | 60.8, 361.0, 8.0, 8.0 |  |
| 10 Created a trust | `c1_5[4]` | Checkbox (on=`8`) | 276.8, 361.0, 8.0, 8.0 |  |
| 10 Created a trust, specify | `f1_27[0]` | Text | 403.2, 360.0, 172.8, 12.0 |  |
| 10 Compliance with IRS withholding | `c1_5[5]` | Checkbox (on=`3`) | 60.8, 349.0, 8.0, 8.0 |  |
| 10 Created a pension plan | `c1_5[6]` | Checkbox (on=`9`) | 276.8, 349.0, 8.0, 8.0 |  |
| 10 Created a pension plan, specify | `f1_28[0]` | Text | 432.0, 348.0, 144.0, 12.0 |  |
| 10 Other | `c1_5[7]` | Checkbox (on=`4`) | 60.8, 338.0, 8.0, 8.0 |  |
| 10 Banking purpose | `c1_5[8]` | Checkbox (on=`5`) | 276.8, 397.0, 8.0, 8.0 |  |
| 10 Banking purpose, specify | `f1_29[0]` | Text | 424.8, 396.0, 151.2, 12.0 |  |
| 10 Other, specify | `f1_30[0]` | Text | 136.8, 336.0, 439.2, 12.0 |  |
| 11 Date started | `f1_31[0]` | Text | 57.6, 312.0, 273.6, 14.0 |  |
| 12 Closing month | `f1_32[0]` | Text | 353.6, 312.0, 222.4, 14.8 |  |
| 13 Agricultural | `f1_33[0]` | Text | 57.6, 252.0, 86.4, 14.0 |  |
| 13 Household | `f1_34[0]` | Text | 144.0, 252.0, 86.4, 14.0 |  |
| 13 Other | `f1_35[0]` | Text | 230.4, 252.0, 100.8, 14.0 |  |
| 14 Form 944 | `c1_6[0]` | Checkbox (on=`1`) | 563.6, 254.0, 8.0, 8.0 |  |
| 15 First date wages paid | `f1_36[0]` | Text | 396.0, 228.0, 180.0, 12.0 |  |
| 16 Health care | `c1_7[0]` | Checkbox (on=`7`) | 320.0, 218.0, 8.0, 8.0 |  |
| 16 Wholesale agent/broker | `c1_7[1]` | Checkbox (on=`10`) | 449.6, 218.0, 8.0, 8.0 |  |
| 16 Construction | `c1_7[2]` | Checkbox (on=`1`) | 60.8, 206.0, 8.0, 8.0 |  |
| 16 Rental & leasing | `c1_7[3]` | Checkbox (on=`3`) | 125.6, 206.0, 8.0, 8.0 |  |
| 16 Transportation | `c1_7[4]` | Checkbox (on=`5`) | 204.8, 206.0, 8.0, 8.0 |  |
| 16 Accommodation & food | `c1_7[5]` | Checkbox (on=`8`) | 320.0, 206.0, 8.0, 8.0 |  |
| 16 Wholesale other | `c1_7[6]` | Checkbox (on=`11`) | 449.6, 206.0, 8.0, 8.0 |  |
| 16 Retail | `c1_7[7]` | Checkbox (on=`12`) | 536.0, 206.0, 8.0, 8.0 |  |
| 16 Real estate | `c1_7[8]` | Checkbox (on=`2`) | 60.8, 194.0, 8.0, 8.0 |  |
| 16 Manufacturing | `c1_7[9]` | Checkbox (on=`4`) | 125.6, 194.0, 8.0, 8.0 |  |
| 16 Finance & insurance | `c1_7[10]` | Checkbox (on=`6`) | 204.8, 194.0, 8.0, 8.0 |  |
| 16 Other | `c1_7[11]` | Checkbox (on=`9`) | 320.0, 194.0, 8.0, 8.0 |  |
| 16 Other, specify | `f1_37[0]` | Text | 396.0, 192.0, 180.0, 12.0 |  |
| 17 Principal line | `f1_38[0]` | Text | 57.6, 168.0, 518.4, 14.0 |  |
| 18 Yes | `c1_8[0]` | Checkbox (on=`1`) | 356.0, 158.0, 8.0, 8.0 |  |
| 18 No | `c1_8[1]` | Checkbox (on=`2`) | 399.2, 158.0, 8.0, 8.0 |  |
| 18 Previous EIN | `f1_39[0]` | Text | 177.1, 144.0, 103.7, 12.0 | 10 |
| Designee name | `f1_40[0]` | Text | 87.4, 108.0, 343.8, 14.0 |  |
| Designee telephone | `f1_41[0]` | Text | 433.0, 108.0, 143.0, 14.0 |  |
| Designee address and ZIP | `f1_42[0]` | Text | 87.4, 84.0, 343.8, 14.0 |  |
| Designee fax | `f1_43[0]` | Text | 433.0, 84.0, 143.0, 14.0 |  |
| Applicant name and title | `f1_44[0]` | Text | 151.0, 60.0, 280.3, 12.0 |  |
| Applicant telephone | `f1_45[0]` | Text | 433.0, 60.0, 143.0, 14.0 |  |
| Applicant fax | `f1_46[0]` | Text | 433.0, 36.0, 143.0, 14.0 |  |

## Notes
- Groups 8a, 8c, 9a, 10, 16 and 18 are independent checkboxes, not radio groups. Code must tick at most one each.
- There is no field for the signature or its date. The labels "Signature" (x 36) and "Date" (x 331) sit at
  y 37.5, exactly as on the December 2025 form.
