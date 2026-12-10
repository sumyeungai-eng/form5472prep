import Foundation
import Testing
@testable import AdminKit

/// One test per `APIClient` method. Each JSON literal was derived by reading
/// the route handler named in the comment above it, so a drift between the
/// app's models and the server's real response shape fails here.
@Suite("API contract")
struct ContractTests {
    // src/app/api/admin/v1/auth/request-link/route.ts — 204, no body.
    @Test func requestLink() async throws {
        let (client, _, transport) = makeTestClient(token: nil) { _ in (204, "") }
        try await client.requestLink(email: "ops@example.com")
        let request = try #require(transport.requests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path == "/api/admin/v1/auth/request-link")
        #expect(try jsonObject(request)["email"] as? String == "ops@example.com")
        #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
    }

    // src/app/api/admin/v1/auth/exchange/route.ts
    @Test func exchange() async throws {
        let (client, store, transport) = makeTestClient(token: nil) { _ in
            (200, #"{"data":{"deviceToken":"new-device-token","expiresAt":"2027-03-10T12:00:00.000Z","admin":{"id":"admin_1","email":"ops@example.com","name":null}}}"#)
        }
        let profile = try await client.exchange(token: "magic", deviceName: "Test iPhone")
        #expect(profile.adminId == "admin_1")
        #expect(profile.email == "ops@example.com")
        #expect(try store.read() == "new-device-token")
        let body = try jsonObject(try #require(transport.requests.first))
        #expect(body["token"] as? String == "magic")
        #expect(body["deviceName"] as? String == "Test iPhone")
    }

    // src/app/api/admin/v1/auth/login/route.ts
    @Test func login() async throws {
        let (client, store, _) = makeTestClient(token: nil) { _ in
            (200, #"{"data":{"deviceToken":"login-token","expiresAt":"2027-03-10T12:00:00.000Z","admin":{"id":"admin_2","email":"lead@example.com","name":"Lead"}}}"#)
        }
        let profile = try await client.login(email: "lead@example.com", password: "pw", deviceName: "iPhone")
        #expect(profile.adminId == "admin_2")
        #expect(try store.read() == "login-token")
    }

    // src/app/api/admin/v1/me/route.ts — adminId is null for the shared login.
    @Test func me() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"adminId":null,"email":"shared@example.com","via":"bearer"}}"#)
        }
        let profile = try await client.me()
        #expect(profile.adminId == nil)
        #expect(profile.via == "bearer")
        #expect(transport.requests.first?.value(forHTTPHeaderField: "Authorization") == "Bearer device-token")
    }

    // src/app/api/admin/v1/devices/apns/route.ts — POST and DELETE answer 204.
    @Test func registerAndUnregisterAPNs() async throws {
        let (client, _, transport) = makeTestClient { _ in (204, "") }
        try await client.registerAPNs(token: String(repeating: "ab", count: 32), environment: "sandbox")
        try await client.unregisterAPNs()
        #expect(transport.requests.map(\.httpMethod) == ["POST", "DELETE"])
        #expect(transport.requests.allSatisfy { $0.url?.path == "/api/admin/v1/devices/apns" })
    }

    // POST /api/admin/v1/auth/logout (server side being added): bearer auth,
    // body {}, answers { "data": { "revoked": true } }. 404 counts as success.
    @Test(arguments: [
        (200, #"{"data":{"revoked":true}}"#),
        (404, #"{"error":{"code":"not_found","message":"Not found"}}"#),
    ])
    func logout(_ status: Int, _ body: String) async throws {
        let (client, _, transport) = makeTestClient { _ in (status, body) }
        try await client.logout()
        let request = try #require(transport.requests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path == "/api/admin/v1/auth/logout")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer device-token")
        #expect(request.httpBody == Data("{}".utf8))
    }

    // src/app/api/admin/v1/dashboard/route.ts -> getDashboardSummary in
    // src/lib/admin/reporting.ts. The queue lists every enum status; one
    // filing can need attention for two reasons.
    @Test func dashboard() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"""
            {"data":{
              "revenueCents":{"period":14900,"previousPeriod":0,"changePct":100},
              "orders":{"period":1,"previousPeriod":0,"changePct":100},
              "filingsByStatus":[{"status":"PAID","count":1}],
              "applicationQueue":{
                "ein":{"RECEIVED":0,"IN_REVIEW":1,"DOCS_REQUESTED":0,"PAYMENT_PENDING":0,"PROCESSING":0,"COMPLETED":0,"CANCELLED":0},
                "itin":{"RECEIVED":0,"IN_REVIEW":0,"DOCS_REQUESTED":0,"PAYMENT_PENDING":0,"CAA_SCHEDULED":0,"W7_SUBMITTED":2,"COMPLETED":0,"CANCELLED":0}
              },
              "needsAttention":[
                {"kind":"fax_failed","filingId":"f1","llcName":null,"ageHours":50.25},
                {"kind":"validation_failed","filingId":"f1","llcName":null,"ageHours":50.25}
              ]
            }}
            """#)
        }
        let summary = try await client.dashboard(range: "7d")
        #expect(queryValue(try #require(transport.requests.first), "range") == "7d")
        #expect(summary.applicationQueue.itin["W7_SUBMITTED"] == 2)
        #expect(summary.needsAttention.count == 2)
        #expect(Set(summary.needsAttention.map(\.id)).count == 2)
    }

    // src/app/api/admin/v1/filings/route.ts
    @Test func filings() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"items":[{"id":"f1","llcName":null,"status":"DRAFT","taxYears":[],"amountPaid":0,"updatedAt":"2026-12-01T10:00:00.000Z","customerEmail":null}],"nextCursor":"eyJ1cGRhdGVkQXQiOiIyMDI2In0"}}"#)
        }
        let page = try await client.filings(status: "DRAFT", query: "acme", cursor: nil, limit: 25)
        let request = try #require(transport.requests.first)
        #expect(queryValue(request, "status") == "DRAFT")
        #expect(queryValue(request, "q") == "acme")
        #expect(queryValue(request, "limit") == "25")
        #expect(page.items.first?.llcName == nil)
        #expect(page.nextCursor == "eyJ1cGRhdGVkQXQiOiIyMDI2In0")
    }

    // src/app/api/admin/v1/filings/[id]/route.ts — including the keys the app
    // does not model (llcFormationState, ownerSsn*, generatedPdfKey).
    @Test func filingDetail() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"""
            {"data":{
              "filing":{
                "id":"f1","status":"PDF_GENERATED","tier":"standard","amountPaid":14900,
                "llcName":"Acme LLC","llcEin":"12-3456789","llcAddress":"1 Main St","llcCity":"Cheyenne",
                "llcState":"WY","llcFormationState":"WY","llcZip":"82001","llcCountry":"USA",
                "llcDateIncorporated":"2022-03-14T00:00:00.000Z","llcBusinessActivity":"Consulting",
                "llcBusinessCode":"541611","ownerName":"Owner","ownerAddress":"Somewhere",
                "ownerCountryCitizenship":"GB","ownerCountryTaxResidence":"GB","ownerCountryBusiness":"GB",
                "ownerFtin":null,"ownerItin":null,"ownerSsnMasked":"***-**-1234",
                "ownerSsnSubmittedAt":"2026-11-01T00:00:00.000Z","ownerSsnRequestedAt":null,
                "ownerReferenceId":null,"taxYears":[2025],"isDiirsp":false,"reasonableCauseNarrative":null,
                "hasGeneratedPdf":true,"generatedPdfKey":"filings/f1/unsigned_1.pdf","hasSignedPdf":false,
                "hasFaxedPdf":false,"hasCustomerSignature":false,"faxService":true,"faxStatus":null,
                "faxedAt":null,"signedAt":null,"validationStatus":"pending","validationCheckedAt":null,
                "createdAt":"2026-11-01T09:00:00.000Z","updatedAt":"2026-12-01T09:00:00.000Z",
                "partnerId":null,"user":{"id":"u1","email":"client@example.com"},
                "yearData":[{"id":"y1","taxYear":2025,"totalAssetsYearEnd":"48500","contributions":"0",
                  "distributions":"12.5","reportableTransactions":[{"type":"loan","amount":1000}],
                  "otherTransactionsNote":null}]
              },
              "messages":[{"id":"m1","fromAdmin":false,"body":"Hi","readAt":null,"createdAt":"2026-12-01T09:00:00.000Z"}],
              "changeLog":[{"id":"c1","adminId":null,"source":"customer","field":"llcName","beforeJson":null,
                "afterJson":"Acme LLC","reason":null,"changedAt":"2026-12-01T09:00:00.000Z"}]
            }}
            """#)
        }
        let detail = try await client.filingDetail(id: "f1")
        #expect(transport.requests.first?.url?.path == "/api/admin/v1/filings/f1")
        #expect(detail.filing.hasGeneratedPdf == true)
        #expect(detail.filing.yearData.first?.distributions == "12.5")
        #expect(detail.messages.count == 1)
        #expect(detail.changeLog.first?.afterJson == .string("Acme LLC"))
    }

    // src/app/api/admin/v1/filings/[id]/actions/route.ts answers
    // { ...runFilingAction result, replayed } (src/lib/admin/filingActions.ts).
    @Test func filingAction() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"ok":true,"faxJobId":"job_1","replayed":false}}"#)
        }
        let result = try await client.filingAction(
            id: "f1",
            action: "retryFax",
            idempotencyKey: "key-1",
            force: true,
            reason: "IRS asked for a copy"
        )
        #expect(result.replayed == false)
        #expect(result.faxJobId == "job_1")
        #expect(result.warnings.isEmpty)
        let request = try #require(transport.requests.first)
        #expect(request.url?.path == "/api/admin/v1/filings/f1/actions")
        let body = try jsonObject(request)
        #expect(body["action"] as? String == "retryFax")
        #expect(body["idempotencyKey"] as? String == "key-1")
        #expect(body["force"] as? Bool == true)
        #expect(body["reason"] as? String == "IRS asked for a copy")
    }

    // src/app/api/admin/v1/filings/[id]/pdf/route.ts — raw PDF bytes.
    @Test func filingPdf() async throws {
        let (client, _, transport) = makeTestClient { _ in (200, "%PDF-1.4 test") }
        let data = try await client.filingPdf(id: "f1", kind: "signed")
        #expect(data == Data("%PDF-1.4 test".utf8))
        #expect(queryValue(try #require(transport.requests.first), "kind") == "signed")
    }

    // src/app/api/admin/v1/filings/[id]/messages/route.ts — the message is
    // wrapped: { "data": { "message": {...} } } (A1).
    @Test func postMessage() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"message":{"id":"m9","fromAdmin":true,"body":"Your filing is ready.","readAt":null,"createdAt":"2026-12-10T08:00:00.000Z"}}}"#)
        }
        let message = try await client.postMessage(filingId: "f1", body: "Your filing is ready.")
        #expect(message.id == "m9")
        #expect(message.fromAdmin)
        #expect(message.body == "Your filing is ready.")
        let request = try #require(transport.requests.first)
        #expect(request.url?.path == "/api/admin/v1/filings/f1/messages")
        #expect(try jsonObject(request)["body"] as? String == "Your filing is ready.")
    }

    // src/app/api/admin/v1/applications/route.ts — EIN rows carry no notes and
    // no ITIN keys; ITIN rows carry no notes and no LLC/EIN keys.
    @Test func applications() async throws {
        let (client, _, transport) = makeTestClient { request in
            if queryValue(request, "type") == "itin" {
                return (200, #"{"data":{"items":[{"id":"i1","createdAt":"2026-12-01T00:00:00.000Z","updatedAt":"2026-12-01T00:00:00.000Z","fullName":"B","email":"b@example.com","phone":null,"itinReason":"Treaty","status":"W7_SUBMITTED","itin":null}],"nextCursor":null}}"#)
            }
            return (200, #"{"data":{"items":[{"id":"e1","createdAt":"2026-12-01T00:00:00.000Z","updatedAt":"2026-12-01T00:00:00.000Z","fullName":"A","email":"a@example.com","llcName":"A LLC","status":"RECEIVED","ein":null,"phone":null,"llcState":"WY"}],"nextCursor":"e1"}}"#)
        }
        let ein = try await client.applications(type: "ein", status: nil, query: "a", cursor: nil, limit: 25)
        let itin = try await client.applications(type: "itin", status: "W7_SUBMITTED", cursor: nil, limit: 25)
        #expect(ein.items.first?.adminNotes == nil)
        #expect(ein.nextCursor == "e1")
        #expect(itin.items.first?.itinReason == "Treaty")
        #expect(queryValue(transport.requests[1], "status") == "W7_SUBMITTED")
    }

    // src/app/api/admin/v1/applications/[type]/[id]/route.ts — answers only
    // { id, status, adminNotes, ein } (A2).
    @Test func updateApplication() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"id":"e1","status":"IN_REVIEW","adminNotes":null,"ein":"12-3456789"}}"#)
        }
        let result = try await client.updateApplication(
            type: "ein",
            id: "e1",
            fields: ["status": .string("IN_REVIEW"), "ein": .string("12-3456789")]
        )
        #expect(result.id == "e1")
        #expect(result.status == .value("IN_REVIEW"))
        #expect(result.adminNotes == .null)
        #expect(result.ein == .value("12-3456789"))
        #expect(result.itin == .absent)
        let request = try #require(transport.requests.first)
        #expect(request.httpMethod == "PATCH")
        #expect(request.url?.path == "/api/admin/v1/applications/ein/e1")
        let body = try jsonObject(request)
        #expect(Set(body.keys) == ["status", "ein"])
    }

    // src/app/api/admin/v1/partners/route.ts
    @Test func partners() async throws {
        let (client, _, _) = makeTestClient { _ in
            (200, #"{"data":{"items":[{"id":"p1","email":"p@example.com","name":"Partner","company":null,"active":true,"createdAt":"2026-01-01T00:00:00.000Z","filingCount":3}]}}"#)
        }
        let rows = try await client.partners()
        #expect(rows.first?.filingCount == 3)
    }

    // src/app/api/admin/v1/analytics/route.ts -> reporting.ts: conversionRate
    // is paid/started (a fraction); a partner's name may be null.
    @Test func analytics() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"revenueSeries":[{"date":"2026-12-01","revenueCents":14900,"orders":1}],"sourceAttribution":[{"source":"Untagged","started":4,"paid":1,"confirmed":0,"revenueCents":14900,"conversionRate":0.25}],"partnerPerformance":[{"partnerId":"p1","name":null,"email":"p@example.com","filings":2,"paidFilings":1,"revenueCents":14900}]}}"#)
        }
        let bundle = try await client.analytics(range: "30d", bucket: "day")
        let request = try #require(transport.requests.first)
        #expect(queryValue(request, "bucket") == "day")
        #expect(bundle.sourceAttribution.first?.conversionRate == 0.25)
        #expect(bundle.partnerPerformance.first?.name == "p@example.com")
    }
}

/// The in-app fixtures (FixtureMode.swift) must decode through the real client
/// exactly like the server responses above, so they can never again hide a
/// contract bug (the old message fixture matched the app's wrong shape).
@Suite("Fixture parity")
struct FixtureParityTests {
    private func fixtureClient() -> APIClient {
        APIClient(
            baseURL: testBaseURL,
            tokenStore: InMemoryTokenStore(initial: "fixture-token"),
            transport: FixtureTransport()
        )
    }

    @Test func everyFixtureDecodes() async throws {
        let client = fixtureClient()
        _ = try await client.me()
        try await client.registerAPNs(token: String(repeating: "ab", count: 32), environment: "sandbox")
        try await client.unregisterAPNs()
        try await client.logout()
        let dashboard = try await client.dashboard(range: "30d")
        #expect(Set(dashboard.needsAttention.map(\.id)).count == dashboard.needsAttention.count)
        let filings = try await client.filings(status: nil, query: nil, cursor: nil, limit: 25)
        #expect(!filings.items.isEmpty)
        _ = try await client.filingDetail(id: "fixture_filing_004")
        let action = try await client.filingAction(id: "fixture_filing_004", action: "resendMagicLink", idempotencyKey: "k")
        #expect(action.ok == true)
        let pdf = try await client.filingPdf(id: "fixture_filing_004", kind: "generated")
        #expect(pdf.starts(with: Data("%PDF".utf8)))
        let message = try await client.postMessage(filingId: "fixture_filing_004", body: "Hello")
        #expect(message.body == "Hello")
        _ = try await client.partners()
        let analytics = try await client.analytics(range: "30d", bucket: "week")
        #expect(analytics.sourceAttribution.allSatisfy { (0...1).contains($0.conversionRate) })
    }

    @Test func applicationFixturesMatchTheirType() async throws {
        let client = fixtureClient()
        let ein = try await client.applications(type: "ein", status: nil, cursor: nil, limit: 25)
        let itin = try await client.applications(type: "itin", status: nil, cursor: nil, limit: 25)
        // rows.ts: every row carries adminNotes (string|null) now.
        #expect(ein.items.allSatisfy { $0.id.contains("_ein_") && $0.itinReason == nil && $0.adminNotesKnown })
        #expect(itin.items.allSatisfy { $0.id.contains("_itin_") && $0.llcName == nil && $0.adminNotesKnown })
        let einStatuses: Set = ["RECEIVED", "IN_REVIEW", "DOCS_REQUESTED", "PAYMENT_PENDING", "PROCESSING", "COMPLETED", "CANCELLED"]
        let itinStatuses: Set = ["RECEIVED", "IN_REVIEW", "DOCS_REQUESTED", "PAYMENT_PENDING", "CAA_SCHEDULED", "W7_SUBMITTED", "COMPLETED", "CANCELLED"]
        #expect(ein.items.allSatisfy { einStatuses.contains($0.status) })
        #expect(itin.items.allSatisfy { itinStatuses.contains($0.status) })

        let update = try await client.updateApplication(
            type: "itin",
            id: "fixture_application_itin_003",
            fields: ["status": .string("COMPLETED")]
        )
        #expect(update.itin == .value("912-70-4567"))
        #expect(update.adminNotes == .value("ITIN issued."))
        #expect(update.ein == .absent)
    }
}
