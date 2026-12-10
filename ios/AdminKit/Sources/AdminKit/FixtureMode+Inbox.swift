import Foundation

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// `-AdminFixtures` data for the Inbox and the review queue. Every shape
// mirrors the route named beside it; PATCH and reply answers apply the
// request to the fixture row (nothing is stored between requests).
extension FixtureURLProtocol {
    static func inboxFixtureResponse(
        method: String,
        path: String,
        query: [URLQueryItem],
        request: URLRequest
    ) -> (status: Int, contentType: String, body: Data)? {
        let questionsPrefix = "/api/admin/v1/questions"
        let faxesPrefix = "/api/admin/v1/faxes"
        guard path.hasPrefix(questionsPrefix) || path.hasPrefix(faxesPrefix) else { return nil }
        let filter = query.first(where: { $0.name == "filter" })?.value

        switch (method, path) {
        // src/app/api/admin/v1/questions/route.ts
        case ("GET", questionsPrefix):
            let view = filter ?? "open"
            let rows = questionFixtures.filter { $0.matches(view) }
            return json(#"{"data":{"items":[\#(rows.map(\.rowJSON).joined(separator: ","))],"nextCursor":null}}"#)

        // src/app/api/admin/v1/questions/[id]/reply/route.ts: { ...result, replayed }
        case ("POST", let replyPath) where replyPath.hasPrefix(questionsPrefix + "/") && replyPath.hasSuffix("/reply"):
            let id = replyPath.split(separator: "/").dropLast().last.map(String.init) ?? ""
            guard questionFixtures.contains(where: { $0.id == id }) else { return notFound("Question not found") }
            let body = (requestJSONObject(request)["body"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !body.isEmpty else {
                return (400, "application/json", Data(#"{"error":{"code":"reply_empty","message":"Write a reply first."}}"#.utf8))
            }
            return json(
                #"{"data":{"questionId":\#(FixtureURLProtocol.jsonString(id)),"repliedAt":"2026-12-10T09:30:00.000Z","recorded":true,"reply":{"id":"fixture_reply_\#(UUID().uuidString)","createdAt":"2026-12-10T09:30:00.000Z","body":\#(FixtureURLProtocol.jsonString(body)),"fromVisitor":false,"source":"admin","sentBy":"admin@example.com"},"replayed":false}}"#
            )

        // src/app/api/admin/v1/questions/[id]/route.ts: GET and PATCH -> { question }
        case ("GET", let detailPath) where detailPath.hasPrefix(questionsPrefix + "/"),
             ("PATCH", let detailPath) where detailPath.hasPrefix(questionsPrefix + "/"):
            let id = String(detailPath.dropFirst(questionsPrefix.count + 1))
            guard var question = questionFixtures.first(where: { $0.id == id }) else {
                return notFound("Question not found")
            }
            if method == "PATCH" {
                guard let action = requestJSONObject(request)["action"] as? String,
                      question.apply(action) else {
                    return (400, "application/json", Data(#"{"error":{"code":"invalid_action","message":"action must be one of read, unread, answered, unanswered, archive, unarchive"}}"#.utf8))
                }
            }
            return json(#"{"data":{"question":\#(question.detailJSON)}}"#)

        // src/app/api/admin/v1/faxes/route.ts
        case ("GET", faxesPrefix):
            let view = filter ?? "unread"
            let rows = faxFixtures.filter { $0.matches(view) }
            return json(#"{"data":{"items":[\#(rows.map { $0.json(detail: false) }.joined(separator: ","))],"nextCursor":null}}"#)

        // src/app/api/admin/v1/faxes/link-search/route.ts
        case ("GET", faxesPrefix + "/link-search"):
            let q = (query.first(where: { $0.name == "q" })?.value ?? "").trimmingCharacters(in: .whitespaces).lowercased()
            let results = q.count < 2 ? [] : linkTargets.filter {
                $0.label.lowercased().contains(q) || $0.sublabel.lowercased().contains(q) || $0.id.lowercased().contains(q)
            }
            return json(#"{"data":{"results":[\#(results.map(\.json).joined(separator: ","))]}}"#)

        // src/app/api/admin/v1/faxes/[id]/pdf/route.ts
        case ("GET", let pdfPath) where pdfPath.hasPrefix(faxesPrefix + "/") && pdfPath.hasSuffix("/pdf"):
            let id = pdfPath.split(separator: "/").dropLast().last.map(String.init) ?? ""
            guard let fax = faxFixtures.first(where: { $0.id == id }) else { return notFound("Fax not found") }
            if fax.pdfAccess == "web_only" {
                return (403, "application/json", Data(#"{"error":{"code":"web_admin_only","message":"This fax is linked to an order with the owner's SSN on file. Open it on the admin website."}}"#.utf8))
            }
            guard fax.hasPdf else {
                return (404, "application/json", Data(#"{"error":{"code":"pdf_not_found","message":"No PDF on file for this fax"}}"#.utf8))
            }
            return (200, "application/pdf", tinyPDFData())

        // src/app/api/admin/v1/faxes/[id]/route.ts: GET and PATCH -> { fax }
        case ("GET", let detailPath) where detailPath.hasPrefix(faxesPrefix + "/"),
             ("PATCH", let detailPath) where detailPath.hasPrefix(faxesPrefix + "/"):
            let id = String(detailPath.dropFirst(faxesPrefix.count + 1))
            guard var fax = faxFixtures.first(where: { $0.id == id }) else { return notFound("Fax not found") }
            if method == "PATCH" {
                if let failure = fax.apply(requestJSONObject(request)) {
                    return failure
                }
            }
            return json(#"{"data":{"fax":\#(fax.json(detail: true))}}"#)

        default:
            return notFound("No fixture")
        }
    }

    private static func notFound(_ message: String) -> (status: Int, contentType: String, body: Data) {
        (404, "application/json", Data(#"{"error":{"code":"not_found","message":\#(FixtureURLProtocol.jsonString(message))}}"#.utf8))
    }

    private static func nullable(_ value: String?) -> String {
        value.map(jsonString) ?? "null"
    }

    // MARK: Questions

    private struct FixtureQuestion {
        let id: String
        let createdAt: String
        let name: String?
        let email: String
        let topic: String?
        let pageUrl: String?
        let message: String
        var readAt: String?
        var repliedAt: String?
        var archivedAt: String?
        let replies: [String]
        let paidOrders: Int
        let draftOrders: Int
        let hasAccount: Bool
        let orders: [String]
        let earlier: [String]

        func matches(_ view: String) -> Bool {
            switch view {
            case "open": repliedAt == nil && archivedAt == nil
            case "answered": repliedAt != nil && archivedAt == nil
            case "archived": archivedAt != nil
            default: true
            }
        }

        mutating func apply(_ action: String) -> Bool {
            let now = "2026-12-10T09:30:00.000Z"
            switch action {
            case "read": readAt = now
            case "unread": readAt = nil
            case "answered": repliedAt = now
            case "unanswered": repliedAt = nil
            case "archive": archivedAt = now
            case "unarchive": archivedAt = nil
            default: return false
            }
            return true
        }

        private var stateJSON: String {
            #""unread":\#(readAt == nil),"answered":\#(repliedAt != nil),"archived":\#(archivedAt != nil),"readAt":\#(FixtureURLProtocol.nullable(readAt)),"repliedAt":\#(FixtureURLProtocol.nullable(repliedAt)),"archivedAt":\#(FixtureURLProtocol.nullable(archivedAt))"#
        }

        private var preview: String {
            let flat = message.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            return flat.count > 280 ? String(flat.prefix(279)) + "…" : flat
        }

        var rowJSON: String {
            let staffReplies = replies.filter { $0.contains(#""fromVisitor":false"#) }.count
            return #"{"id":\#(FixtureURLProtocol.jsonString(id)),"createdAt":\#(FixtureURLProtocol.jsonString(createdAt)),"name":\#(FixtureURLProtocol.nullable(name)),"email":\#(FixtureURLProtocol.jsonString(email)),"topic":\#(FixtureURLProtocol.nullable(topic)),"preview":\#(FixtureURLProtocol.jsonString(preview)),\#(stateJSON),"staffReplyCount":\#(staffReplies),"paidOrders":\#(paidOrders),"draftOrders":\#(draftOrders)}"#
        }

        var detailJSON: String {
            #"{"id":\#(FixtureURLProtocol.jsonString(id)),"createdAt":\#(FixtureURLProtocol.jsonString(createdAt)),"name":\#(FixtureURLProtocol.nullable(name)),"email":\#(FixtureURLProtocol.jsonString(email)),"topic":\#(FixtureURLProtocol.nullable(topic)),"pageUrl":\#(FixtureURLProtocol.nullable(pageUrl)),"message":\#(FixtureURLProtocol.jsonString(message)),\#(stateJSON),"replies":[\#(replies.joined(separator: ","))],"hasAccount":\#(hasAccount),"orders":[\#(orders.joined(separator: ","))],"earlierQuestions":[\#(earlier.joined(separator: ","))]}"#
        }
    }

    private static let questionFixtures: [FixtureQuestion] = [
        FixtureQuestion(
            id: "fixture_question_001",
            createdAt: "2026-12-09T22:14:05.000Z",
            name: "Priya Nair",
            email: "priya.nair@example.com",
            topic: "Deadlines",
            pageUrl: "https://www.form5472prep.com/blog/form-5472-deadline",
            message: "Hi, my single-member LLC was formed in March 2025 and had no revenue. Do I still need to file Form 5472 for 2025, and what is the deadline if I want to file an extension?",
            readAt: nil,
            repliedAt: nil,
            archivedAt: nil,
            replies: [],
            paidOrders: 0,
            draftOrders: 1,
            hasAccount: true,
            orders: [
                #"{"id":"fixture_filing_011","llcName":"Silver Fern Commerce LLC","taxYears":[2024],"status":"DRAFT","paid":false,"createdAt":"2026-12-10T07:02:00.000Z","startedAfterQuestion":true}"#,
            ],
            earlier: []
        ),
        FixtureQuestion(
            id: "fixture_question_002",
            createdAt: "2026-12-08T15:41:30.000Z",
            name: nil,
            email: "kenji.watanabe@example.com",
            topic: "Pricing",
            pageUrl: "https://www.form5472prep.com/pricing",
            message: "Does the express tier include faxing to the IRS, or is that an extra charge? I need two tax years filed.",
            readAt: "2026-12-08T16:00:00.000Z",
            repliedAt: nil,
            archivedAt: nil,
            replies: [],
            paidOrders: 1,
            draftOrders: 0,
            hasAccount: true,
            orders: [
                #"{"id":"fixture_filing_007","llcName":"Redwood Global Services LLC","taxYears":[2024],"status":"FAXED","paid":true,"createdAt":"2026-07-05T10:00:00.000Z","startedAfterQuestion":false}"#,
            ],
            earlier: [
                #"{"id":"fixture_question_004","createdAt":"2026-06-30T09:00:00.000Z","preview":"Can you file for an LLC that has a foreign bank account only?"}"#,
            ]
        ),
        FixtureQuestion(
            id: "fixture_question_003",
            createdAt: "2026-12-05T11:20:00.000Z",
            name: "Lucía Fernández",
            email: "lucia.fernandez@example.com",
            topic: "Reasonable cause",
            pageUrl: nil,
            message: "I missed the 2023 filing. Will you write the reasonable cause statement for me?",
            readAt: "2026-12-05T12:00:00.000Z",
            repliedAt: "2026-12-05T13:10:00.000Z",
            archivedAt: nil,
            replies: [
                #"{"id":"fixture_qreply_001","createdAt":"2026-12-05T13:10:00.000Z","body":"Yes. Every late-year order includes a reasonable cause statement drafted from your answers, which you review before signing.","fromVisitor":false,"source":"admin","sentBy":"admin@example.com"}"#,
                #"{"id":"fixture_qreply_002","createdAt":"2026-12-06T08:45:00.000Z","body":"Thank you, I have placed the order.","fromVisitor":true,"source":"email","sentBy":null}"#,
            ],
            paidOrders: 2,
            draftOrders: 0,
            hasAccount: true,
            orders: [
                #"{"id":"fixture_filing_006","llcName":"Solstice Market Research LLC","taxYears":[2023],"status":"CONFIRMED","paid":true,"createdAt":"2026-12-06T09:00:00.000Z","startedAfterQuestion":true}"#,
                #"{"id":"fixture_filing_003","llcName":"Northstar Imports LLC","taxYears":[2023],"status":"PDF_GENERATED","paid":true,"createdAt":"2026-12-06T09:30:00.000Z","startedAfterQuestion":true}"#,
            ],
            earlier: []
        ),
        FixtureQuestion(
            id: "fixture_question_004",
            createdAt: "2026-06-30T09:00:00.000Z",
            name: "Tom Becker",
            email: "kenji.watanabe@example.com",
            topic: nil,
            pageUrl: "https://www.form5472prep.com/",
            message: "Can you file for an LLC that has a foreign bank account only?",
            readAt: "2026-06-30T10:00:00.000Z",
            repliedAt: "2026-06-30T11:00:00.000Z",
            archivedAt: "2026-07-15T08:00:00.000Z",
            replies: [
                #"{"id":"fixture_qreply_003","createdAt":"2026-06-30T11:00:00.000Z","body":"Yes, a foreign bank account does not change the Form 5472 requirement.","fromVisitor":false,"source":"admin","sentBy":"admin@example.com"}"#,
            ],
            paidOrders: 1,
            draftOrders: 0,
            hasAccount: false,
            orders: [],
            earlier: []
        ),
    ]

    // MARK: Faxes

    private struct FixtureLinkTarget {
        let type: String
        let id: String
        let label: String
        let sublabel: String

        var json: String {
            #"{"type":\#(FixtureURLProtocol.jsonString(type)),"id":\#(FixtureURLProtocol.jsonString(id)),"label":\#(FixtureURLProtocol.jsonString(label)),"sublabel":\#(FixtureURLProtocol.jsonString(sublabel))}"#
        }
    }

    private static let linkTargets: [FixtureLinkTarget] = [
        FixtureLinkTarget(type: "filing", id: "fixture_filing_006", label: "Solstice Market Research LLC", sublabel: "Form 5472 - aisha.khan@example.com - CONFIRMED"),
        FixtureLinkTarget(type: "filing", id: "fixture_filing_003", label: "Northstar Imports LLC", sublabel: "Form 5472 - diego@northstar-imports.example.com - PDF_GENERATED"),
        FixtureLinkTarget(type: "filing", id: "fixture_filing_004", label: "Harbor & Pine Consulting LLC", sublabel: "Form 5472 - nadia.rahman@example.com - SIGNATURE_PENDING"),
        FixtureLinkTarget(type: "ein", id: "fixture_application_ein_002", label: "Grace Okafor", sublabel: "EIN - grace.okafor@example.com - IN_REVIEW"),
        FixtureLinkTarget(type: "itin", id: "fixture_application_itin_002", label: "Mateo Rossi", sublabel: "ITIN - mateo.rossi@example.com - W7_SUBMITTED"),
    ]

    private struct FixtureFax {
        let id: String
        let receivedAt: String
        let fromNumber: String?
        let fromDisplay: String
        let pageCount: Int?
        var readAt: String?
        var archivedAt: String?
        var note: String?
        let hasPdf: Bool
        let downloadError: String?
        var link: FixtureLinkTarget?
        let pdfBytes: Int?

        /// v1FaxRow: web_only when linked to the filing whose owner has an SSN on file.
        var pdfAccess: String {
            guard hasPdf else { return "none" }
            return link?.id == "fixture_filing_003" ? "web_only" : "app"
        }

        func matches(_ view: String) -> Bool {
            switch view {
            case "unread": readAt == nil && archivedAt == nil
            case "archived": archivedAt != nil
            default: true
            }
        }

        /// nil = applied; otherwise the route's error answer.
        mutating func apply(_ body: [String: Any]) -> (status: Int, contentType: String, body: Data)? {
            let now = "2026-12-10T09:30:00.000Z"
            let invalid = (400, "application/json", Data(#"{"error":{"code":"invalid_action","message":"invalid action"}}"#.utf8))
            switch body["action"] as? String {
            case "read": readAt = now
            case "unread": readAt = nil
            case "archive": archivedAt = now
            case "unarchive": archivedAt = nil
            case "note":
                guard let raw = body["note"] as? String else { return invalid }
                let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.utf16.count > 1000 {
                    return (400, "application/json", Data(#"{"error":{"code":"note_too_long","message":"Note is longer than 1000 characters"}}"#.utf8))
                }
                note = trimmed.isEmpty ? nil : trimmed
            case "link":
                if body["target"] is NSNull {
                    link = nil
                } else if let target = body["target"] as? [String: Any],
                          let type = target["type"] as? String,
                          let id = target["id"] as? String {
                    guard let found = FixtureURLProtocol.linkTargets.first(where: { $0.type == type && $0.id == id }) else {
                        return (404, "application/json", Data(#"{"error":{"code":"link_target_not_found","message":"record not found"}}"#.utf8))
                    }
                    link = found
                } else {
                    return invalid
                }
            default:
                return invalid
            }
            return nil
        }

        func json(detail: Bool) -> String {
            let downloadFailed = downloadError != nil && !hasPdf
            var fields = #""id":\#(FixtureURLProtocol.jsonString(id)),"receivedAt":\#(FixtureURLProtocol.jsonString(receivedAt)),"fromNumber":\#(FixtureURLProtocol.nullable(fromNumber)),"fromDisplay":\#(FixtureURLProtocol.jsonString(fromDisplay)),"toNumber":"+13075550100","pageCount":\#(pageCount.map(String.init) ?? "null"),"unread":\#(readAt == nil),"archived":\#(archivedAt != nil),"readAt":\#(FixtureURLProtocol.nullable(readAt)),"archivedAt":\#(FixtureURLProtocol.nullable(archivedAt)),"note":\#(FixtureURLProtocol.nullable(note)),"hasPdf":\#(hasPdf),"downloadFailed":\#(downloadFailed),"pdfAccess":"\#(pdfAccess)","link":\#(link?.json ?? "null")"#
            if detail {
                fields += #","telnyxFaxId":"fixture-telnyx-\#(id)","downloadError":\#(FixtureURLProtocol.nullable(downloadError)),"pdfBytes":\#(pdfBytes.map(String.init) ?? "null"),"createdAt":\#(FixtureURLProtocol.jsonString(receivedAt))"#
            }
            return "{\(fields)}"
        }
    }

    private static let faxFixtures: [FixtureFax] = [
        FixtureFax(
            id: "fixture_fax_001",
            receivedAt: "2026-12-10T08:12:44.000Z",
            fromNumber: "+13125550147",
            fromDisplay: "+1 (312) 555-0147",
            pageCount: 3,
            readAt: nil,
            archivedAt: nil,
            note: nil,
            hasPdf: true,
            downloadError: nil,
            link: linkTargets[0],
            pdfBytes: 184_320
        ),
        FixtureFax(
            id: "fixture_fax_002",
            receivedAt: "2026-12-09T19:03:10.000Z",
            fromNumber: "+18015550199",
            fromDisplay: "+1 (801) 555-0199",
            pageCount: nil,
            readAt: nil,
            archivedAt: nil,
            note: nil,
            hasPdf: false,
            downloadError: "Media download returned HTTP 410",
            link: nil,
            pdfBytes: nil
        ),
        FixtureFax(
            id: "fixture_fax_003",
            receivedAt: "2026-12-07T14:30:00.000Z",
            fromNumber: "+18595550123",
            fromDisplay: "+1 (859) 555-0123",
            pageCount: 2,
            readAt: "2026-12-07T15:00:00.000Z",
            archivedAt: nil,
            note: "IRS CP575 EIN confirmation letter.",
            hasPdf: true,
            downloadError: nil,
            link: linkTargets[3],
            pdfBytes: 96_512
        ),
        FixtureFax(
            id: "fixture_fax_004",
            receivedAt: "2026-11-28T10:00:00.000Z",
            fromNumber: nil,
            fromDisplay: "Unknown sender",
            pageCount: 1,
            readAt: "2026-11-28T11:00:00.000Z",
            archivedAt: "2026-11-30T09:00:00.000Z",
            note: nil,
            hasPdf: true,
            downloadError: nil,
            link: linkTargets[1],
            pdfBytes: 51_200
        ),
    ]

    // MARK: Review queue

    // GET /filings?queue=1 (src/app/api/admin/v1/filings/route.ts + v1Queue.ts):
    // the normal row keys plus queueGroup, dueAt, dueLabel, overdue, showDue,
    // notReleased, expressChip; one page, nextCursor null.
    static let filingQueueJSON = #"""
    {
      "data": {
        "items": [
          {
            "id": "fixture_filing_002", "llcName": "Blue Lantern Ventures LLC", "status": "PAID",
            "taxYears": [2024], "amountPaid": 14900, "updatedAt": "2026-07-20T09:15:14.123Z",
            "customerEmail": "marina.chen@example.com", "tier": "express",
            "paidAt": "2026-07-20T09:10:00.000Z", "reviewApprovedAt": null, "inReview": true,
            "queueGroup": {"key": "staff", "label": "Your turn", "hint": "review and release, fax a signed package, or fix a failed fax"},
            "dueAt": "2026-07-23T09:10:00.000Z", "dueLabel": "overdue 5h", "overdue": true,
            "showDue": true, "notReleased": false, "expressChip": true
          },
          {
            "id": "fixture_filing_003", "llcName": "Northstar Imports LLC", "status": "PDF_GENERATED",
            "taxYears": [2023], "amountPaid": 19900, "updatedAt": "2026-07-19T18:42:08.123Z",
            "customerEmail": "diego@northstar-imports.example.com", "tier": "standard",
            "paidAt": "2026-07-18T08:00:00.000Z", "reviewApprovedAt": null, "inReview": true,
            "queueGroup": {"key": "staff", "label": "Your turn", "hint": "review and release, fax a signed package, or fix a failed fax"},
            "dueAt": "2026-07-25T08:00:00.000Z", "dueLabel": "due in 20h", "overdue": false,
            "showDue": true, "notReleased": true, "expressChip": false
          },
          {
            "id": "fixture_filing_008", "llcName": "Extraordinarily Long Legal Company Name Holdings International LLC",
            "status": "FAILED", "taxYears": [2024], "amountPaid": 16900, "updatedAt": "2026-07-15T08:19:53.123Z",
            "customerEmail": "operations@ellcname.example.com", "tier": "standard",
            "paidAt": "2026-07-01T10:00:00.000Z", "reviewApprovedAt": null, "inReview": false,
            "queueGroup": {"key": "staff", "label": "Your turn", "hint": "review and release, fax a signed package, or fix a failed fax"},
            "dueAt": "2026-07-08T10:00:00.000Z", "dueLabel": "overdue 9d", "overdue": true,
            "showDue": true, "notReleased": true, "expressChip": false
          },
          {
            "id": "fixture_filing_004", "llcName": "Harbor & Pine Consulting LLC", "status": "SIGNATURE_PENDING",
            "taxYears": [2022, 2023, 2024], "amountPaid": 29900, "updatedAt": "2026-07-19T15:33:21.123Z",
            "customerEmail": "an.extremely.long.customer.email.address.for.testing.layout@some-long-domain-name.example.com",
            "tier": "standard", "paidAt": "2026-07-02T08:30:00.000Z",
            "reviewApprovedAt": "2026-07-19T14:30:00.000Z", "inReview": false,
            "queueGroup": {"key": "client", "label": "Waiting on the client", "hint": "released, they need to check and sign"},
            "dueAt": "2026-07-09T08:30:00.000Z", "dueLabel": "overdue 11d", "overdue": true,
            "showDue": false, "notReleased": false, "expressChip": false
          },
          {
            "id": "fixture_filing_009", "llcName": "Juniper Coast Media LLC", "status": "PAID",
            "taxYears": [2022], "amountPaid": 14900, "updatedAt": "2026-07-14T20:41:17.123Z",
            "customerEmail": "lucas@junipercoast.example.com", "tier": "express",
            "paidAt": "2026-07-14T20:30:00.000Z", "reviewApprovedAt": null, "inReview": false,
            "queueGroup": {"key": "other", "label": "Everything else", "hint": "drafts, faxing, delivered"},
            "dueAt": "2026-07-17T20:30:00.000Z", "dueLabel": "due in 2d", "overdue": false,
            "showDue": true, "notReleased": false, "expressChip": true
          }
        ],
        "nextCursor": null
      }
    }
    """#
}
