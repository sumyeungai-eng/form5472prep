import Foundation
import Testing
@testable import AdminKit

// Round 3: Inbox (questions + faxes), review queue, fax receipt, routing.
// JSON literals are derived from the route handlers named beside them.

private func freshDefaults() -> UserDefaults {
    UserDefaults(suiteName: "AdminKitTests.r3.\(UUID().uuidString)")!
}

@MainActor
private func freshKeyStore() -> PendingActionKeyStore {
    PendingActionKeyStore(defaults: freshDefaults(), storageKey: "keys")
}

private func method(_ request: URLRequest) -> String { request.httpMethod ?? "GET" }

// src/app/api/admin/v1/questions/route.ts — one list row.
private func questionRow(
    _ id: String,
    answered: Bool = false,
    archived: Bool = false,
    unread: Bool = true
) -> String {
    #"{"id":"\#(id)","createdAt":"2026-12-09T22:14:05.000Z","name":null,"email":"\#(id)@example.com","topic":"Deadlines","preview":"Preview \#(id)","unread":\#(unread),"answered":\#(answered),"archived":\#(archived),"readAt":\#(unread ? "null" : #""2026-12-09T23:00:00.000Z""#),"repliedAt":\#(answered ? #""2026-12-10T08:00:00.000Z""# : "null"),"archivedAt":\#(archived ? #""2026-12-10T08:00:00.000Z""# : "null"),"staffReplyCount":0,"paidOrders":1,"draftOrders":0}"#
}

private func questionPage(_ rows: [String], next: String? = nil) -> String {
    #"{"data":{"items":[\#(rows.joined(separator: ","))],"nextCursor":\#(next.map { #""\#($0)""# } ?? "null")}}"#
}

// loadV1QuestionDetail (src/lib/admin/websiteQuestionActions.ts).
private func questionDetail(_ id: String = "q_1", unread: Bool, answered: Bool = false) -> String {
    #"{"data":{"question":{"id":"\#(id)","createdAt":"2026-12-09T22:14:05.000Z","name":"Priya Nair","email":"priya@example.com","topic":"Deadlines","pageUrl":"https://www.form5472prep.com/blog/x","message":"When is it due?","unread":\#(unread),"answered":\#(answered),"archived":false,"readAt":\#(unread ? "null" : #""2026-12-10T08:00:00.000Z""#),"repliedAt":\#(answered ? #""2026-12-10T08:00:00.000Z""# : "null"),"archivedAt":null,"replies":[{"id":"r_1","createdAt":"2026-12-10T08:00:00.000Z","body":"April 15.","fromVisitor":false,"source":"admin","sentBy":"ops@example.com"}],"hasAccount":true,"orders":[{"id":"f_1","llcName":null,"taxYears":[2025],"status":"DRAFT","paid":false,"createdAt":"2026-12-10T07:00:00.000Z","startedAfterQuestion":true}],"earlierQuestions":[{"id":"q_0","createdAt":"2026-06-01T00:00:00.000Z","preview":"Earlier one"}]}}}"#
}

// src/app/api/admin/v1/questions/[id]/reply/route.ts: { ...result, replayed }.
private func replyResult(recorded: Bool = true, replayed: Bool = false, body: String = "Thanks") -> String {
    let reply = recorded
        ? #"{"id":"r_new","createdAt":"2026-12-10T09:00:00.000Z","body":"\#(body)","fromVisitor":false,"source":"admin","sentBy":"ops@example.com"}"#
        : "null"
    return #"{"data":{"questionId":"q_1","repliedAt":"2026-12-10T09:00:00.000Z","recorded":\#(recorded),"reply":\#(reply),"replayed":\#(replayed)}}"#
}

// v1FaxRow / v1FaxDetail (src/lib/admin/faxInbox.ts).
private func faxJSON(_ id: String, unread: Bool = true, archived: Bool = false, detail: Bool = false, link: String = "null", note: String = "null") -> String {
    var fields = #""id":"\#(id)","receivedAt":"2026-12-10T08:12:44.000Z","fromNumber":"+13125550147","fromDisplay":"+1 (312) 555-0147","toNumber":"+13075550100","pageCount":3,"unread":\#(unread),"archived":\#(archived),"readAt":\#(unread ? "null" : #""2026-12-10T09:00:00.000Z""#),"archivedAt":null,"note":\#(note),"hasPdf":true,"downloadFailed":false,"pdfAccess":"app","link":\#(link)"#
    if detail {
        fields += #","telnyxFaxId":"tx_1","downloadError":null,"pdfBytes":1024,"createdAt":"2026-12-10T08:12:45.000Z""#
    }
    return "{\(fields)}"
}

private func faxEnvelope(_ fax: String) -> String { #"{"data":{"fax":\#(fax)}}"# }

private func faxPage(_ rows: [String], next: String? = nil) -> String {
    #"{"data":{"items":[\#(rows.joined(separator: ","))],"nextCursor":\#(next.map { #""\#($0)""# } ?? "null")}}"#
}

private let filingLinkJSON = #"{"type":"filing","id":"f_6","label":"Solstice LLC","sublabel":"Form 5472 - a@example.com - CONFIRMED"}"#

// src/app/api/admin/v1/filings/route.ts queue=1 + src/lib/admin/v1Queue.ts.
private func queueRow(_ id: String, group: String, label: String, showDue: Bool = true, overdue: Bool = false, notReleased: Bool = false, express: Bool = false) -> String {
    #"{"id":"\#(id)","llcName":"\#(id) LLC","status":"PDF_GENERATED","taxYears":[2025],"amountPaid":14900,"updatedAt":"2026-12-01T10:00:00.000Z","customerEmail":null,"tier":"\#(express ? "express" : "standard")","paidAt":"2026-12-01T09:00:00.000Z","reviewApprovedAt":null,"inReview":false,"queueGroup":{"key":"\#(group)","label":"\#(label)","hint":"hint \#(group)"},"dueAt":"2026-12-03T09:00:00.000Z","dueLabel":"\#(overdue ? "overdue 5h" : "due in 20h")","overdue":\#(overdue),"showDue":\#(showDue),"notReleased":\#(notReleased),"expressChip":\#(express)}"#
}

private func plainFilingRow(_ id: String) -> String {
    #"{"id":"\#(id)","llcName":"\#(id) LLC","status":"PAID","taxYears":[2025],"amountPaid":14900,"updatedAt":"2026-12-01T10:00:00.000Z","customerEmail":null,"tier":"standard","paidAt":null,"reviewApprovedAt":null,"inReview":false}"#
}

private func itemsPage(_ rows: [String], next: String? = nil) -> String {
    #"{"data":{"items":[\#(rows.joined(separator: ","))],"nextCursor":\#(next.map { #""\#($0)""# } ?? "null")}}"#
}

// MARK: - Contract

@Suite("Round 3 API contract")
struct InboxContractTests {
    // src/app/api/admin/v1/questions/route.ts
    @Test func questionsList() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, questionPage([questionRow("q_1"), questionRow("q_2", answered: true, unread: false)], next: "cur_2"))
        }
        let page = try await client.questions(filter: "answered", cursor: "cur_1", limit: 25)
        let request = try #require(transport.requests.first)
        #expect(request.url?.path == "/api/admin/v1/questions")
        #expect(queryValue(request, "filter") == "answered")
        #expect(queryValue(request, "cursor") == "cur_1")
        #expect(queryValue(request, "limit") == "25")
        #expect(page.nextCursor == "cur_2")
        #expect(page.items.map(\.id) == ["q_1", "q_2"])
        #expect(page.items[0].unread && !page.items[0].answered)
        #expect(page.items[0].paidOrders == 1)
        #expect(page.items[0].displayName == "q_1@example.com")
        #expect(page.items[1].repliedAt != nil)
    }

    // src/app/api/admin/v1/questions/[id]/route.ts GET
    @Test func questionDetailDecodes() async throws {
        let (client, _, transport) = makeTestClient { _ in (200, questionDetail(unread: true)) }
        let detail = try await client.questionDetail(id: "q 1")
        #expect(transport.requests.first?.url?.path == "/api/admin/v1/questions/q 1")
        #expect(detail.displayName == "Priya Nair")
        #expect(detail.pageUrl == "https://www.form5472prep.com/blog/x")
        #expect(detail.replies.count == 1 && detail.repliesKnown)
        #expect(detail.replies[0].sentBy == "ops@example.com")
        #expect(detail.orders.first?.llcName == nil)
        #expect(detail.orders.first?.startedAfterQuestion == true)
        #expect(detail.earlierQuestions.first?.preview == "Earlier one")
        #expect(detail.hasAccount == true)
    }

    // src/app/api/admin/v1/questions/[id]/route.ts PATCH { action }
    @Test func updateQuestionSendsTheAction() async throws {
        let (client, _, transport) = makeTestClient { _ in (200, questionDetail(unread: false)) }
        let detail = try await client.updateQuestion(id: "q_1", action: "archive")
        let request = try #require(transport.requests.first)
        #expect(method(request) == "PATCH")
        #expect(try jsonObject(request)["action"] as? String == "archive")
        #expect(!detail.unread)
    }

    // src/app/api/admin/v1/questions/[id]/reply/route.ts
    @Test func replySendsHeaderKeyAndBody() async throws {
        let (client, _, transport) = makeTestClient { _ in (200, replyResult()) }
        let result = try await client.replyToQuestion(id: "q_1", body: "Thanks", idempotencyKey: "key-1")
        let request = try #require(transport.requests.first)
        #expect(method(request) == "POST")
        #expect(request.url?.path == "/api/admin/v1/questions/q_1/reply")
        #expect(request.value(forHTTPHeaderField: "Idempotency-Key") == "key-1")
        #expect(try jsonObject(request)["body"] as? String == "Thanks")
        #expect(result.recorded && !result.replayed)
        #expect(result.reply?.id == "r_new")
    }

    @Test func replyNotRecordedDecodes() async throws {
        let (client, _, _) = makeTestClient { _ in (200, replyResult(recorded: false)) }
        let result = try await client.replyToQuestion(id: "q_1", body: "Thanks", idempotencyKey: "k")
        #expect(!result.recorded)
        #expect(result.reply == nil)
    }

    @Test(arguments: [
        (502, "email_failed"), (404, "not_found"), (403, "identity_required"), (409, "operation_in_progress"),
    ])
    func replyErrorsKeepTheirCode(_ status: Int, _ code: String) async throws {
        let (client, _, _) = makeTestClient { _ in
            (status, #"{"error":{"code":"\#(code)","message":"m"}}"#)
        }
        do {
            _ = try await client.replyToQuestion(id: "q_1", body: "x", idempotencyKey: "k")
            Issue.record("expected an error")
        } catch let APIError.server(received, _, receivedStatus) {
            #expect(received == code)
            #expect(receivedStatus == status)
        }
    }

    // src/app/api/admin/v1/faxes/route.ts
    @Test func faxesList() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, faxPage([faxJSON("fx_1", link: filingLinkJSON), faxJSON("fx_2", unread: false)]))
        }
        let page = try await client.faxes(filter: "unread", cursor: nil, limit: 25)
        let request = try #require(transport.requests.first)
        #expect(request.url?.path == "/api/admin/v1/faxes")
        #expect(queryValue(request, "filter") == "unread")
        #expect(queryValue(request, "cursor") == nil)
        #expect(page.items.count == 2)
        #expect(page.items[0].link?.target == FaxLinkTarget(type: "filing", id: "f_6"))
        #expect(page.items[0].pdfUnavailableReason == nil)
        #expect(page.items[1].link == nil)
        #expect(page.items[0].telnyxFaxId == nil)
    }

    // src/app/api/admin/v1/faxes/[id]/route.ts GET
    @Test func faxDetailDecodesDetailKeys() async throws {
        let (client, _, _) = makeTestClient { _ in (200, faxEnvelope(faxJSON("fx_1", detail: true))) }
        let fax = try await client.faxDetail(id: "fx_1")
        #expect(fax.telnyxFaxId == "tx_1")
        #expect(fax.pdfBytes == 1024)
        #expect(fax.createdAt != nil)
    }

    @Test func faxPdfAccessReasons() throws {
        let decoder = APIClient.decoder
        let webOnly = try decoder.decode(ReceivedFax.self, from: Data(#"{"id":"a","receivedAt":"2026-12-10T08:12:44.000Z","fromDisplay":"x","hasPdf":true,"pdfAccess":"web_only","downloadFailed":false}"#.utf8))
        #expect(webOnly.pdfUnavailableReason?.contains("admin website") == true)
        let failed = try decoder.decode(ReceivedFax.self, from: Data(#"{"id":"b","receivedAt":"2026-12-10T08:12:44.000Z","fromDisplay":"x","hasPdf":false,"pdfAccess":"none","downloadFailed":true}"#.utf8))
        #expect(failed.pdfUnavailableReason?.contains("could not be downloaded") == true)
    }

    // PATCH { action } | { action: "note", note } | { action: "link", target }
    @Test func faxPatchBodies() async throws {
        let (client, _, transport) = makeTestClient { _ in (200, faxEnvelope(faxJSON("fx_1", detail: true))) }
        _ = try await client.updateFax(id: "fx_1", action: "archive")
        _ = try await client.saveFaxNote(id: "fx_1", note: "IRS letter")
        _ = try await client.linkFax(id: "fx_1", target: FaxLinkTarget(type: "ein", id: "ein_9"))
        _ = try await client.linkFax(id: "fx_1", target: nil)
        let bodies = try transport.requests.map { try jsonObject($0) }
        #expect(transport.requests.allSatisfy { method($0) == "PATCH" && $0.url?.path == "/api/admin/v1/faxes/fx_1" })
        #expect(bodies[0]["action"] as? String == "archive")
        #expect(bodies[1]["action"] as? String == "note")
        #expect(bodies[1]["note"] as? String == "IRS letter")
        #expect(bodies[2]["action"] as? String == "link")
        let target = try #require(bodies[2]["target"] as? [String: Any])
        #expect(target["type"] as? String == "ein")
        #expect(target["id"] as? String == "ein_9")
        #expect(bodies[3]["action"] as? String == "link")
        #expect(bodies[3]["target"] is NSNull)
    }

    @Test func faxPatchKeepsLinkTargetNotFound() async throws {
        let (client, _, _) = makeTestClient { _ in
            (404, #"{"error":{"code":"link_target_not_found","message":"record not found"}}"#)
        }
        do {
            _ = try await client.linkFax(id: "fx_1", target: FaxLinkTarget(type: "filing", id: "gone"))
            Issue.record("expected an error")
        } catch let APIError.server(code, _, status) {
            #expect(code == "link_target_not_found")
            #expect(status == 404)
        }
    }

    // src/app/api/admin/v1/faxes/link-search/route.ts
    @Test func linkSearch() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"results":[\#(filingLinkJSON),{"type":"itin","id":"it_1","label":"Mateo","sublabel":"ITIN - m@example.com - W7_SUBMITTED"}]}}"#)
        }
        #expect(try await client.faxLinkSearch(query: " a ").isEmpty)
        #expect(transport.requests.isEmpty)
        let results = try await client.faxLinkSearch(query: " sol ")
        #expect(queryValue(try #require(transport.requests.first), "q") == "sol")
        #expect(results.map(\.id) == ["filing:f_6", "itin:it_1"])
        #expect(results[1].typeTitle == "ITIN application")
    }

    // src/app/api/admin/v1/faxes/[id]/pdf/route.ts
    @Test func faxPdf() async throws {
        let (client, _, transport) = makeTestClient { request in
            if request.url?.path.contains("fx_web") == true {
                return (403, #"{"error":{"code":"web_admin_only","message":"Open it on the admin website."}}"#)
            }
            if request.url?.path.contains("fx_none") == true {
                return (404, #"{"error":{"code":"pdf_not_found","message":"No PDF on file for this fax"}}"#)
            }
            return (200, "%PDF-1.4 fake")
        }
        let data = try await client.faxPdf(id: "fx_1")
        #expect(data.starts(with: Data("%PDF".utf8)))
        #expect(transport.requests.first?.url?.path == "/api/admin/v1/faxes/fx_1/pdf")
        for (id, expected) in [("fx_web", "web_admin_only"), ("fx_none", "pdf_not_found")] {
            do {
                _ = try await client.faxPdf(id: id)
                Issue.record("expected an error")
            } catch let APIError.server(code, _, _) {
                #expect(code == expected)
            }
        }
    }

    // src/app/api/admin/v1/filings/route.ts queue=1
    @Test func filingQueueRequestAndDecoding() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, itemsPage([
                queueRow("a", group: "staff", label: "Your turn", overdue: true, notReleased: true, express: true),
                queueRow("b", group: "client", label: "Waiting on the client", showDue: false),
            ]))
        }
        let rows = try await client.filingQueue(status: "PAID", query: "acme")
        let request = try #require(transport.requests.first)
        #expect(request.url?.path == "/api/admin/v1/filings")
        #expect(queryValue(request, "queue") == "1")
        #expect(queryValue(request, "status") == "PAID")
        #expect(queryValue(request, "q") == "acme")
        #expect(queryValue(request, "cursor") == nil)
        #expect(queryValue(request, "limit") == nil)
        let first = try #require(rows.first?.queue)
        #expect(first.groupKey == "staff")
        #expect(first.groupLabel == "Your turn")
        #expect(first.groupHint == "hint staff")
        #expect(first.overdue && first.showDue && first.notReleased && first.expressChip)
        #expect(first.dueLabel == "overdue 5h")
        #expect(first.dueAt != nil)
        #expect(rows[1].queue?.showDue == false)
    }

    @Test func normalFilingRowHasNoQueueFields() throws {
        let row = try APIClient.decoder.decode(FilingSummary.self, from: Data(plainFilingRow("x").utf8))
        #expect(row.queue == nil)
    }

    // src/app/api/admin/v1/filings/[id]/route.ts hasFaxReceipt; pdf kind=receipt.
    @Test func faxReceiptFlagAndPdfKind() async throws {
        let client = APIClient(
            baseURL: testBaseURL,
            tokenStore: InMemoryTokenStore(initial: "fixture-token"),
            transport: FixtureTransport()
        )
        let confirmed = try await client.filingDetail(id: "fixture_filing_006")
        #expect(confirmed.filing.hasFaxReceipt == true)
        let pending = try await client.filingDetail(id: "fixture_filing_004")
        #expect(pending.filing.hasFaxReceipt == false)

        let (receiptClient, _, transport) = makeTestClient { _ in (200, "%PDF-1.4 receipt") }
        _ = try await receiptClient.filingPdf(id: "f_1", kind: "receipt")
        #expect(queryValue(try #require(transport.requests.first), "kind") == "receipt")
    }

    @Test func olderFilingDetailWithoutReceiptKeyDecodes() throws {
        let row = #"{"id":"f","status":"PAID","tier":"standard","amountPaid":1,"llcCountry":"US","taxYears":[],"isDiirsp":false,"faxService":false,"createdAt":"2026-12-01T00:00:00.000Z","updatedAt":"2026-12-01T00:00:00.000Z","yearData":[]}"#
        let record = try APIClient.decoder.decode(FilingRecord.self, from: Data(row.utf8))
        #expect(record.hasFaxReceipt == nil)
    }

    @Test func olderServerAnswers404OnInboxRoutes() async throws {
        let (client, _, _) = makeTestClient { _ in (404, "<html>Not found</html>") }
        await #expect(throws: APIError.self) { _ = try await client.questions(filter: "open", cursor: nil, limit: 25) }
        do {
            _ = try await client.faxes(filter: "unread", cursor: nil, limit: 25)
        } catch APIError.notFound {
            // expected
        }
    }

    @Test func everyInboxFixtureDecodes() async throws {
        let client = APIClient(
            baseURL: testBaseURL,
            tokenStore: InMemoryTokenStore(initial: "fixture-token"),
            transport: FixtureTransport()
        )
        for filter in QuestionFilter.allCases {
            let page = try await client.questions(filter: filter.rawValue, cursor: nil, limit: 25)
            #expect(page.items.allSatisfy { filter.matches(answered: $0.answered, archived: $0.archived) })
            for row in page.items {
                let detail = try await client.questionDetail(id: row.id)
                #expect(detail.id == row.id)
            }
        }
        let opened = try await client.updateQuestion(id: "fixture_question_001", action: "read")
        #expect(!opened.unread)
        let reply = try await client.replyToQuestion(id: "fixture_question_001", body: "Hello", idempotencyKey: "k")
        #expect(reply.recorded && reply.reply?.body == "Hello")

        for filter in FaxFilter.allCases {
            let page = try await client.faxes(filter: filter.rawValue, cursor: nil, limit: 25)
            #expect(!page.items.isEmpty)
            #expect(page.items.allSatisfy { filter.matches(unread: $0.unread, archived: $0.archived) })
        }
        let all = try await client.faxes(filter: "all", cursor: nil, limit: 25).items
        #expect(all.contains { $0.downloadFailed && $0.pdfAccess == "none" })
        #expect(all.contains { $0.pdfAccess == "web_only" })
        let fax = try await client.faxDetail(id: "fixture_fax_001")
        #expect(fax.telnyxFaxId != nil)
        let pdf = try await client.faxPdf(id: "fixture_fax_001")
        #expect(PdfValidation.isValidPDF(pdf))
        let noted = try await client.saveFaxNote(id: "fixture_fax_001", note: "  Note  ")
        #expect(noted.note == "Note")
        let unlinked = try await client.linkFax(id: "fixture_fax_001", target: nil)
        #expect(unlinked.link == nil)
        let results = try await client.faxLinkSearch(query: "northstar")
        #expect(results.first?.type == "filing")
        let linked = try await client.linkFax(id: "fixture_fax_002", target: try #require(results.first).target)
        #expect(linked.link?.targetID == "fixture_filing_003")

        let queue = try await client.filingQueue(status: nil, query: nil)
        #expect(queue.allSatisfy { $0.queue != nil })
        #expect(FilingQueueGrouping.sections(for: queue).map(\.label) == ["Your turn", "Waiting on the client", "Everything else"])
        let counters = try #require(try await client.counters())
        #expect(InboxBadgeModel.badgeCount(from: counters) == 4)
    }
}

// MARK: - View models

@Suite("Inbox view models")
@MainActor
struct InboxViewModelTests {
    @Test func filterSwitchDiscardsAStalePage() async throws {
        let started = Latch()
        let release = Latch()
        let (client, _, _) = makeTestClient { request in
            if queryValue(request, "filter") == "open" {
                await started.open()
                await release.wait()
                return (200, questionPage([questionRow("open_1")]))
            }
            return (200, questionPage([questionRow("arch_1", archived: true)]))
        }
        let list = QuestionsListViewModel.questions(client: client)
        let slow = Task { await list.load() }
        await started.wait()
        list.filter = QuestionFilter.archived.rawValue
        await list.load()
        await release.open()
        await slow.value
        #expect(list.items.map(\.id) == ["arch_1"])
        #expect(list.loadedFilter == "archived")
    }

    @Test func switchingFilterClearsRowsBeforeTheNewPageArrives() async throws {
        let release = Latch()
        let (client, _, _) = makeTestClient { request in
            if queryValue(request, "filter") == "all" {
                await release.wait()
            }
            return (200, faxPage([faxJSON("fx_\(queryValue(request, "filter") ?? "")")]))
        }
        let list = FaxesListViewModel.faxes(client: client)
        await list.load()
        #expect(list.items.map(\.id) == ["fx_unread"])
        list.filter = FaxFilter.all.rawValue
        let pending = Task { await list.load() }
        await Task.yield()
        #expect(list.items.isEmpty)
        await release.open()
        await pending.value
        #expect(list.items.map(\.id) == ["fx_all"])
    }

    @Test func loadMoreDeduplicates() async throws {
        let (client, _, _) = makeTestClient { request in
            if queryValue(request, "cursor") == "c2" {
                return (200, faxPage([faxJSON("fx_2"), faxJSON("fx_3")]))
            }
            return (200, faxPage([faxJSON("fx_1"), faxJSON("fx_2")], next: "c2"))
        }
        let list = FaxesListViewModel.faxes(client: client)
        await list.load()
        await list.loadMoreIfNeeded(currentID: "fx_2")
        #expect(list.items.map(\.id) == ["fx_1", "fx_2", "fx_3"])
        #expect(!list.hasMorePages)
    }

    @Test func applyRemovesARowThatLeftTheFilter() async throws {
        let (client, _, _) = makeTestClient { _ in
            (200, questionPage([questionRow("q_1"), questionRow("q_2")]))
        }
        let list = QuestionsListViewModel.questions(client: client)
        await list.load()
        let answered = WebsiteQuestionSummary(
            id: "q_1", createdAt: Date(), email: "x@example.com", preview: "p",
            unread: false, answered: true, archived: false
        )
        list.apply(answered)
        #expect(list.items.map(\.id) == ["q_2"])
        let stillOpen = WebsiteQuestionSummary(
            id: "q_2", createdAt: Date(), email: "x@example.com", preview: "p",
            unread: false, answered: false, archived: false
        )
        list.apply(stillOpen)
        #expect(list.items.first?.unread == false)
    }

    @Test func olderServerShowsUnavailableNotAnError() async throws {
        let (client, _, _) = makeTestClient { _ in (404, "") }
        let list = QuestionsListViewModel.questions(client: client)
        await list.load()
        #expect(list.isUnavailable)
        #expect(list.errorMessage == nil)
        #expect(list.items.isEmpty)
        #expect(list.hasLoaded)
    }

    // MARK: Mark read on open

    @Test func openingAnUnreadQuestionSendsExactlyOneReadPatch() async throws {
        let (client, _, transport) = makeTestClient { request in
            if method(request) == "PATCH" {
                return (200, questionDetail(unread: false))
            }
            return (200, questionDetail(unread: true))
        }
        var changes: [Bool] = []
        let model = QuestionDetailViewModel(
            questionID: "q_1", client: client, keyStore: freshKeyStore(), drafts: MessageDraftStore(),
            onChange: { changes.append($0.unread) }
        )
        await model.load()
        await model.load()
        let patches = transport.requests.filter { method($0) == "PATCH" }
        #expect(patches.count == 1)
        #expect(try jsonObject(try #require(patches.first))["action"] as? String == "read")
        #expect(changes.contains(false))
    }

    @Test func openingAReadQuestionSendsNoPatch() async throws {
        let (client, _, transport) = makeTestClient { _ in (200, questionDetail(unread: false)) }
        let model = QuestionDetailViewModel(
            questionID: "q_1", client: client, keyStore: freshKeyStore(), drafts: MessageDraftStore()
        )
        await model.load()
        #expect(transport.requests.allSatisfy { method($0) == "GET" })
    }

    @Test func markUnreadIsNotUndoneByAReload() async throws {
        let (client, _, transport) = makeTestClient { request in
            if method(request) == "PATCH" {
                let action = (try? jsonObject(request)["action"] as? String) ?? ""
                return (200, questionDetail(unread: action == "unread"))
            }
            return (200, questionDetail(unread: false))
        }
        let model = QuestionDetailViewModel(
            questionID: "q_1", client: client, keyStore: freshKeyStore(), drafts: MessageDraftStore()
        )
        await model.load()
        await model.perform(.unread)
        #expect(model.detail?.unread == true)
        await model.load()
        let actions = try transport.requests.filter { method($0) == "PATCH" }.map { try jsonObject($0)["action"] as? String }
        #expect(actions == ["unread"])
    }

    @Test func openingAnUnreadFaxSendsExactlyOneReadPatch() async throws {
        let patched = Counter()
        let (client, _, transport) = makeTestClient { request in
            if method(request) == "PATCH" {
                _ = patched.next()
                return (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true)))
            }
            return (200, faxEnvelope(faxJSON("fx_1", unread: patched.count == 0, detail: true)))
        }
        let model = FaxDetailViewModel(faxID: "fx_1", client: client)
        await model.load()
        await model.load()
        let patches = transport.requests.filter { method($0) == "PATCH" }
        #expect(patches.count == 1)
        #expect(try jsonObject(try #require(patches.first))["action"] as? String == "read")
        #expect(model.fax?.unread == false)
    }

    // MARK: Reply flow

    @Test func retryAfterAnUnknownOutcomeReusesTheKey() async throws {
        let attempts = Counter()
        let (client, _, transport) = makeTestClient { request in
            if request.url?.path.hasSuffix("/reply") == true {
                if attempts.next() == "1" { throw URLError(.networkConnectionLost) }
                return (200, replyResult(body: "Hello there"))
            }
            return (200, questionDetail(unread: false))
        }
        let keys = freshKeyStore()
        let drafts = MessageDraftStore()
        let model = QuestionDetailViewModel(questionID: "q_1", client: client, keyStore: keys, drafts: drafts)
        model.draft = "  Hello there  "
        #expect(drafts.draft(for: "question:q_1") == "  Hello there  ")

        await model.sendReply()
        #expect(model.replyError?.contains("never emailed twice") == true)
        #expect(model.draft == "  Hello there  ")
        #expect(model.hasPendingReply)

        await model.sendReply()
        let posts = transport.requests.filter { $0.url?.path.hasSuffix("/reply") == true }
        #expect(posts.count == 2)
        let firstKey = posts[0].value(forHTTPHeaderField: "Idempotency-Key")
        #expect(firstKey != nil)
        #expect(posts[1].value(forHTTPHeaderField: "Idempotency-Key") == firstKey)
        #expect(try jsonObject(posts[1])["body"] as? String == "Hello there")
        #expect(model.replyOutcome == .sent)
        #expect(model.draft.isEmpty)
        #expect(drafts.draft(for: "question:q_1").isEmpty)
        #expect(!model.hasPendingReply)
    }

    @Test func recordedFalseSaysSentAndNeverResends() async throws {
        let (client, _, transport) = makeTestClient { request in
            if request.url?.path.hasSuffix("/reply") == true { return (200, replyResult(recorded: false)) }
            return (200, questionDetail(unread: false))
        }
        let keys = freshKeyStore()
        let model = QuestionDetailViewModel(questionID: "q_1", client: client, keyStore: keys, drafts: MessageDraftStore())
        model.draft = "Thanks"
        await model.sendReply()
        #expect(model.replyOutcome == .sentNotRecorded)
        #expect(model.replyOutcome?.message.contains("WAS emailed") == true)
        #expect(model.draft.isEmpty)
        #expect(!model.hasPendingReply)
        #expect(!model.canSend)
        await model.sendReply()
        #expect(transport.requests.filter { $0.url?.path.hasSuffix("/reply") == true }.count == 1)
    }

    @Test func emailFailedKeepsTheDraftAndSaysNothingWasSent() async throws {
        let (client, _, _) = makeTestClient { _ in
            (502, #"{"error":{"code":"email_failed","message":"The email could not be sent. Nothing was saved; try again."}}"#)
        }
        let keys = freshKeyStore()
        let model = QuestionDetailViewModel(questionID: "q_1", client: client, keyStore: keys, drafts: MessageDraftStore())
        model.draft = "Thanks"
        await model.sendReply()
        #expect(model.draft == "Thanks")
        #expect(model.replyError?.contains("Nothing was sent") == true)
        #expect(model.replyOutcome == nil)
        #expect(!model.hasPendingReply)
    }

    @Test func definitiveRejectionDropsTheKey() async throws {
        let (client, _, _) = makeTestClient { _ in
            (400, #"{"error":{"code":"reply_too_long","message":"Reply is too long."}}"#)
        }
        let keys = freshKeyStore()
        let model = QuestionDetailViewModel(questionID: "q_1", client: client, keyStore: keys, drafts: MessageDraftStore())
        model.draft = "Thanks"
        await model.sendReply()
        #expect(!model.hasPendingReply)
        #expect(model.replyError?.contains("longer than") == true)
        #expect(model.draft == "Thanks")
    }

    @Test func concurrentSendsPostOnce() async throws {
        let started = Latch()
        let release = Latch()
        let (client, _, transport) = makeTestClient { request in
            if request.url?.path.hasSuffix("/reply") == true {
                await started.open()
                await release.wait()
                return (200, replyResult())
            }
            return (200, questionDetail(unread: false))
        }
        let model = QuestionDetailViewModel(questionID: "q_1", client: client, keyStore: freshKeyStore(), drafts: MessageDraftStore())
        model.draft = "Thanks"
        let first = Task { await model.sendReply() }
        await started.wait()
        #expect(model.isSending)
        #expect(!model.canSend)
        await model.sendReply()
        await release.open()
        await first.value
        #expect(transport.requests.filter { $0.url?.path.hasSuffix("/reply") == true }.count == 1)
    }

    @Test func replayedWithDifferentTextKeepsTheDraft() async throws {
        let (client, _, _) = makeTestClient { request in
            if request.url?.path.hasSuffix("/reply") == true { return (200, replyResult(replayed: true, body: "Old text")) }
            return (200, questionDetail(unread: false))
        }
        let model = QuestionDetailViewModel(questionID: "q_1", client: client, keyStore: freshKeyStore(), drafts: MessageDraftStore())
        model.draft = "New text"
        await model.sendReply()
        #expect(model.replyOutcome == .alreadySent(draftKept: true))
        #expect(model.draft == "New text")
        #expect(!model.hasPendingReply)
    }

    @Test func replyLengthRules() {
        #expect(!QuestionReplyRules.isSendable("   \n "))
        #expect(QuestionReplyRules.isSendable(String(repeating: "a", count: 10_000)))
        #expect(!QuestionReplyRules.isSendable(String(repeating: "a", count: 10_001)))
        #expect(QuestionReplyRules.isSendable("  " + String(repeating: "a", count: 10_000) + "  "))
    }

    // MARK: Fax note and link

    @Test func faxNoteLengthRules() {
        #expect(FaxNoteRules.isValid(String(repeating: "n", count: 1_000)))
        #expect(!FaxNoteRules.isValid(String(repeating: "n", count: 1_001)))
        #expect(FaxNoteRules.isValid(" " + String(repeating: "n", count: 1_000) + "\n"))
        #expect(FaxNoteRules.isValid(""))
    }

    @Test func overlongNoteIsNotSent() async throws {
        let (client, _, transport) = makeTestClient { _ in (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true))) }
        let model = FaxDetailViewModel(faxID: "fx_1", client: client)
        await model.load()
        model.beginEditingNote()
        model.noteDraft = String(repeating: "n", count: 1_001)
        #expect(!model.isNoteValid)
        await model.saveNote()
        #expect(transport.requests.allSatisfy { method($0) == "GET" })
        #expect(model.mutationError != nil)
    }

    @Test func noteSaveSendsTheTrimmedNote() async throws {
        let (client, _, transport) = makeTestClient { request in
            if method(request) == "PATCH" {
                return (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true, note: #""IRS letter""#)))
            }
            return (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true)))
        }
        let model = FaxDetailViewModel(faxID: "fx_1", client: client)
        await model.load()
        model.beginEditingNote()
        model.noteDraft = "  IRS letter \n"
        #expect(model.noteHasChanges)
        await model.saveNote()
        let patch = try #require(transport.requests.first { method($0) == "PATCH" })
        let body = try jsonObject(patch)
        #expect(body["action"] as? String == "note")
        #expect(body["note"] as? String == "IRS letter")
        #expect(model.noteDraft == nil)
        #expect(model.fax?.note == "IRS letter")
    }

    @Test func linkAndUnlinkRequests() async throws {
        let (client, _, transport) = makeTestClient { request in
            let body = (try? jsonObject(request)) ?? [:]
            if method(request) == "PATCH", body["target"] is NSNull {
                return (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true)))
            }
            if method(request) == "PATCH" {
                return (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true, link: filingLinkJSON)))
            }
            return (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true)))
        }
        let model = FaxDetailViewModel(faxID: "fx_1", client: client)
        await model.load()
        await model.link(to: FaxLinkTarget(type: "filing", id: "f_6"))
        #expect(model.fax?.link?.targetID == "f_6")
        await model.unlink()
        #expect(model.fax?.link == nil)
        let patches = try transport.requests.filter { method($0) == "PATCH" }.map { try jsonObject($0) }
        #expect(patches.count == 2)
        #expect((patches[0]["target"] as? [String: Any])?["id"] as? String == "f_6")
        #expect(patches[1]["target"] is NSNull)
        #expect(model.inFlight == nil)
    }

    @Test func linkTargetNotFoundExplains() async throws {
        let (client, _, _) = makeTestClient { request in
            if method(request) == "PATCH" {
                return (404, #"{"error":{"code":"link_target_not_found","message":"record not found"}}"#)
            }
            return (200, faxEnvelope(faxJSON("fx_1", unread: false, detail: true)))
        }
        let model = FaxDetailViewModel(faxID: "fx_1", client: client)
        await model.load()
        await model.link(to: FaxLinkTarget(type: "ein", id: "gone"))
        #expect(model.mutationError?.contains("no longer exists") == true)
    }

    @Test func linkSearchNeedsTwoCharacters() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"results":[\#(filingLinkJSON)]}}"#)
        }
        let search = FaxLinkSearchModel(client: client, debounce: .milliseconds(1))
        search.query = "s"
        search.queryDidChange()
        await search.search()
        #expect(transport.requests.isEmpty)
        search.query = "so"
        await search.search()
        #expect(transport.requests.count == 1)
        #expect(search.results.count == 1)
        #expect(search.resultsQuery == "so")
        search.query = "x"
        search.queryDidChange()
        #expect(search.results.isEmpty)
    }

    // MARK: Badge

    @Test func badgeArithmetic() {
        #expect(InboxBadgeModel.badgeCount(from: nil) == nil)
        #expect(InboxBadgeModel.badgeCount(from: AdminCounters(filingsInReview: 3)) == nil)
        #expect(InboxBadgeModel.badgeCount(from: AdminCounters(unreadFaxes: 0, openQuestions: 0)) == nil)
        #expect(InboxBadgeModel.badgeCount(from: AdminCounters(unreadFaxes: 2, openQuestions: 3)) == 5)
        #expect(InboxBadgeModel.badgeCount(from: AdminCounters(unreadFaxes: nil, openQuestions: 4)) == 4)
        #expect(InboxBadgeModel.badgeCount(from: AdminCounters(unreadFaxes: 1, openQuestions: nil)) == 1)
    }

    @Test func badgeHidesOnError() async throws {
        let fail = Counter()
        let (client, _, _) = makeTestClient { _ in
            if fail.next() == "1" {
                return (200, #"{"data":{"unreadFaxes":1,"openQuestions":2}}"#)
            }
            return (500, #"{"error":{"code":"internal","message":"boom"}}"#)
        }
        let badge = InboxBadgeModel(client: client)
        await badge.refresh()
        #expect(badge.count == 3)
        await badge.refresh()
        #expect(badge.count == nil)

        badge.apply(.success(AdminCounters(unreadFaxes: 0, openQuestions: 6)))
        #expect(badge.count == 6)
        badge.apply(.failure(APIError.notFound))
        #expect(badge.count == nil)
    }

    @Test func dashboardCountersFeedTheBadge() async throws {
        let (client, store, _) = makeTestClient { request in
            if request.url?.path == "/api/admin/v1/counters" {
                return (503, #"{"error":{"code":"unavailable","message":"down"}}"#)
            }
            return (200, #"{"data":{"revenueCents":{"period":0,"previousPeriod":0,"changePct":0},"orders":{"period":0,"previousPeriod":0,"changePct":0},"filingsByStatus":[],"applicationQueue":{"ein":{},"itin":{}},"needsAttention":[]}}"#)
        }
        let badge = InboxBadgeModel(client: nil)
        badge.apply(.success(AdminCounters(unreadFaxes: 1, openQuestions: 1)))
        let dashboard = DashboardViewModel(client: client, authManager: AuthManager(client: client, tokenStore: store))
        dashboard.onCountersResult = { badge.apply($0) }
        await dashboard.load()
        #expect(badge.count == nil)
    }
}

/// A thread-safe call counter returning "1", "2", …
private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    var count: Int { lock.withLock { value } }
    func next() -> String {
        lock.withLock {
            value += 1
            return String(value)
        }
    }
}

// MARK: - Review queue

@Suite("Review queue")
@MainActor
struct ReviewQueueTests {
    private func manager(_ client: APIClient, _ store: InMemoryTokenStore) -> AuthManager {
        AuthManager(client: client, tokenStore: store)
    }

    @Test func queueModeRequestsQueueAndRemembersTheMode() async throws {
        let (client, store, transport) = makeTestClient { request in
            if queryValue(request, "queue") == "1" {
                return (200, itemsPage([
                    queueRow("s1", group: "staff", label: "Your turn"),
                    queueRow("c1", group: "client", label: "Waiting on the client"),
                    queueRow("s2", group: "staff", label: "Your turn"),
                ]))
            }
            return (200, itemsPage([plainFilingRow("all_1")], next: "c2"))
        }
        let defaults = freshDefaults()
        let model = FilingsViewModel(client: client, authManager: manager(client, store), defaults: defaults)
        #expect(model.mode == .all)
        model.mode = .queue
        model.searchQuery = "acme"
        await model.load()
        let request = try #require(transport.requests.last)
        #expect(queryValue(request, "queue") == "1")
        #expect(queryValue(request, "q") == "acme")
        #expect(model.items.map(\.id) == ["s1", "c1", "s2"])
        #expect(model.showsQueueGroups)
        #expect(model.queueSections.map(\.label) == ["Your turn", "Waiting on the client"])
        #expect(model.queueSections[0].items.map(\.id) == ["s1", "s2"])
        #expect(!model.hasMorePages)

        await model.loadMoreIfNeeded(currentID: "s2")
        #expect(transport.requests.count == 1)

        let reopened = FilingsViewModel(client: client, authManager: manager(client, store), defaults: defaults)
        #expect(reopened.mode == .queue)
    }

    @Test func switchingModeNeverShowsRowsOfTheOtherMode() async throws {
        let release = Latch()
        let (client, store, _) = makeTestClient { request in
            if queryValue(request, "queue") == "1" {
                await release.wait()
                return (200, itemsPage([queueRow("q1", group: "staff", label: "Your turn")]))
            }
            return (200, itemsPage([plainFilingRow("all_1")]))
        }
        let model = FilingsViewModel(client: client, authManager: manager(client, store), defaults: freshDefaults())
        await model.load()
        #expect(model.items.map(\.id) == ["all_1"])
        model.mode = .queue
        let pending = Task { await model.load() }
        await Task.yield()
        #expect(model.items.isEmpty)
        await release.open()
        await pending.value
        #expect(model.items.map(\.id) == ["q1"])
        #expect(!model.showsQueueGroups)
    }

    @Test func olderServerIgnoringQueueIsFlagged() async throws {
        let (client, store, _) = makeTestClient { _ in
            (200, itemsPage([plainFilingRow("a"), plainFilingRow("b")], next: "c2"))
        }
        let model = FilingsViewModel(client: client, authManager: manager(client, store), defaults: freshDefaults())
        model.mode = .queue
        await model.load()
        #expect(model.queueUnsupported)
        #expect(!model.hasMorePages)
        #expect(!model.showsQueueGroups)
    }

    @Test func queueMarkersAndDueChipComeFromTheServer() throws {
        let decode = { (json: String) in try APIClient.decoder.decode(FilingSummary.self, from: Data(json.utf8)) }
        let overdue = try decode(queueRow("a", group: "staff", label: "Your turn", overdue: true, notReleased: true, express: true))
        #expect(FilingRowMarkers.markers(for: overdue) == [.express, .notReleased])
        #expect(FilingDueChip.chip(for: overdue) == FilingDueChip(text: "overdue 5h", overdue: true))

        let hidden = try decode(queueRow("b", group: "client", label: "Waiting on the client", showDue: false))
        #expect(FilingDueChip.chip(for: hidden) == nil)
        #expect(FilingRowMarkers.markers(for: hidden).isEmpty)

        let plain = try decode(plainFilingRow("c"))
        #expect(FilingDueChip.chip(for: plain) == nil)
    }

    @Test func groupingKeepsServerOrder() throws {
        let rows = try [
            queueRow("1", group: "other", label: "Everything else"),
            queueRow("2", group: "staff", label: "Your turn"),
            queueRow("3", group: "other", label: "Everything else"),
        ].map { try APIClient.decoder.decode(FilingSummary.self, from: Data($0.utf8)) }
        let sections = FilingQueueGrouping.sections(for: rows)
        #expect(sections.map(\.label) == ["Everything else", "Your turn"])
        #expect(sections[0].items.map(\.id) == ["1", "3"])
        #expect(sections[0].hint == "hint other")
        #expect(FilingQueueGrouping.showsGroups(for: rows))
        #expect(!FilingQueueGrouping.showsGroups(for: Array(rows.prefix(1))))
    }

    @Test func applyDetailKeepsQueueFields() async throws {
        let (client, store, _) = makeTestClient { _ in
            (200, itemsPage([queueRow("fixture_filing_006", group: "staff", label: "Your turn")]))
        }
        let model = FilingsViewModel(client: client, authManager: manager(client, store), defaults: freshDefaults())
        model.mode = .queue
        await model.load()
        let fixtureClient = APIClient(baseURL: testBaseURL, tokenStore: InMemoryTokenStore(initial: "t"), transport: FixtureTransport())
        let detail = try await fixtureClient.filingDetail(id: "fixture_filing_006")
        model.applyDetail(detail.filing)
        #expect(model.items.first?.queue?.groupKey == "staff")
        #expect(model.items.first?.status == "CONFIRMED")
    }

    @Test func resendFaxConfirmationUsesTheReceiptFlag() async throws {
        let client = APIClient(baseURL: testBaseURL, tokenStore: InMemoryTokenStore(initial: "t"), transport: FixtureTransport())
        let confirmed = try await client.filingDetail(id: "fixture_filing_006").filing
        #expect(ReviewActionRules.isAvailable(.resendFaxConfirmation, for: confirmed))
        let faxed = try await client.filingDetail(id: "fixture_filing_007").filing
        #expect(faxed.hasFaxReceipt == false)
        #expect(!ReviewActionRules.isAvailable(.resendFaxConfirmation, for: faxed))

        let receiptOnFaxed = FilingRecord(
            id: "x", status: "FAXED", tier: "standard", amountPaid: 1, llcName: nil, llcEin: nil,
            llcAddress: nil, llcCity: nil, llcState: nil, llcZip: nil, llcCountry: "US",
            llcDateIncorporated: nil, llcBusinessActivity: nil, llcBusinessCode: nil, ownerName: nil,
            ownerAddress: nil, ownerCountryCitizenship: nil, ownerCountryTaxResidence: nil,
            ownerCountryBusiness: nil, ownerFtin: nil, ownerItin: nil, ownerReferenceId: nil,
            taxYears: [], isDiirsp: false, reasonableCauseNarrative: nil, faxService: true,
            faxStatus: nil, faxedAt: nil, signedAt: nil, validationStatus: nil, validationCheckedAt: nil,
            createdAt: Date(), updatedAt: Date(), partnerId: nil,
            user: FilingUser(id: "u", email: "c@example.com"), yearData: [], hasFaxReceipt: true
        )
        #expect(ReviewActionRules.isAvailable(.resendFaxConfirmation, for: receiptOnFaxed))
    }
}

// MARK: - Push routing

@Suite("Round 3 push routing")
@MainActor
struct InboxPushRoutingTests {
    @Test func inboundKindsRouteToTheInbox() {
        #expect(PushRoute.from(userInfo: ["kind": "fax_received", "faxId": "rf_1"]) == .fax(id: "rf_1"))
        #expect(PushRoute.from(userInfo: ["kind": "fax_received"]) == .fax(id: nil))
        #expect(PushRoute.from(userInfo: ["kind": "fax_received", "faxId": "  "]) == .fax(id: nil))
        #expect(PushRoute.from(userInfo: ["kind": "website_question", "questionId": "q_1"]) == .question(id: "q_1"))
        #expect(PushRoute.from(userInfo: ["kind": "website_question"]) == .question(id: nil))
    }

    @Test(arguments: ["fax_delivered", "fax_failed"])
    func outboundFaxKindsKeepRoutingByFiling(_ kind: String) {
        // For outbound kinds faxId is a provider job id, not an inbox row.
        #expect(PushRoute.from(userInfo: ["kind": kind, "faxId": "telnyx_job", "filingId": "f_1"]) == .filing(id: "f_1"))
        #expect(PushRoute.from(userInfo: ["kind": kind, "faxId": "telnyx_job"]) == .dashboard)
    }

    @Test func routerOpensTheInboxItemAndClosesSettings() {
        let router = PushRouter()
        router.setReady(true)
        router.isShowingSettings = true
        router.deliver(.question(id: "q_9"))
        #expect(router.selectedTab == .inbox)
        #expect(router.inboxDeepLink?.section == .questions)
        #expect(router.inboxDeepLink?.itemID == "q_9")
        #expect(!router.isShowingSettings)

        router.deliver(.fax(id: nil))
        #expect(router.inboxDeepLink?.section == .faxes)
        #expect(router.inboxDeepLink?.itemID == nil)

        router.resetNavigation()
        #expect(router.inboxDeepLink == nil)
        #expect(router.selectedTab == .dashboard)
    }

    @Test func coldStartInboxRouteWaitsUntilReady() {
        let router = PushRouter()
        router.deliver(.fax(id: "rf_cold"))
        #expect(router.inboxDeepLink == nil)
        router.setReady(true)
        #expect(router.selectedTab == .inbox)
        #expect(router.inboxDeepLink?.itemID == "rf_cold")
    }
}
