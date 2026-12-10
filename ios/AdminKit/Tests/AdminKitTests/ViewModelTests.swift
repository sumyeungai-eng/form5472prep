import Foundation
import Testing
@testable import AdminKit

private func filingRow(_ id: String, status: String = "PAID") -> String {
    #"{"id":"\#(id)","llcName":"\#(id) LLC","status":"\#(status)","taxYears":[2025],"amountPaid":14900,"updatedAt":"2026-12-01T10:00:00.000Z","customerEmail":null}"#
}

private func filingPage(_ ids: [String], status: String = "PAID", next: String? = nil) -> String {
    let cursor = next.map { #""\#($0)""# } ?? "null"
    return #"{"data":{"items":[\#(ids.map { filingRow($0, status: status) }.joined(separator: ","))],"nextCursor":\#(cursor)}}"#
}

private func einRow(_ id: String) -> String {
    #"{"id":"\#(id)","createdAt":"2026-12-01T00:00:00.000Z","updatedAt":"2026-12-01T00:00:00.000Z","fullName":"\#(id)","email":"\#(id)@example.com","llcName":"L","status":"RECEIVED","ein":null,"phone":null,"llcState":"WY"}"#
}

private func itinRow(_ id: String) -> String {
    #"{"id":"\#(id)","createdAt":"2026-12-01T00:00:00.000Z","updatedAt":"2026-12-01T00:00:00.000Z","fullName":"\#(id)","email":"\#(id)@example.com","phone":null,"itinReason":"Treaty","status":"RECEIVED","itin":null}"#
}

private func dashboardJSON(revenue: Int) -> String {
    #"{"data":{"revenueCents":{"period":\#(revenue),"previousPeriod":0,"changePct":100},"orders":{"period":1,"previousPeriod":0,"changePct":100},"filingsByStatus":[],"applicationQueue":{"ein":{},"itin":{}},"needsAttention":[]}}"#
}

@Suite("View model freshness")
@MainActor
struct ViewModelTests {
    private func manager(_ client: APIClient, _ store: InMemoryTokenStore) -> AuthManager {
        AuthManager(client: client, tokenStore: store)
    }

    // MARK: D1

    @Test func slowResponseForAnOldFilterIsDiscarded() async throws {
        let started = Latch()
        let release = Latch()
        let (client, store, _) = makeTestClient { request in
            if queryValue(request, "status") == "PAID" {
                await started.open()
                await release.wait()
                return (200, filingPage(["paid-1"], status: "PAID"))
            }
            return (200, filingPage(["failed-1"], status: "FAILED"))
        }
        let viewModel = FilingsViewModel(client: client, authManager: manager(client, store))

        viewModel.status = "PAID"
        let slow = Task { await viewModel.load() }
        await started.wait()
        viewModel.status = "FAILED"
        await viewModel.load()
        await release.open()
        await slow.value

        #expect(viewModel.items.map(\.id) == ["failed-1"])
        #expect(!viewModel.isLoading)
    }

    @Test func loadMoreForAnOldFilterNeverAppendsAfterAReset() async throws {
        let started = Latch()
        let release = Latch()
        let (client, store, _) = makeTestClient { request in
            if queryValue(request, "cursor") == "page-2" {
                await started.open()
                await release.wait()
                return (200, filingPage(["old-3"]))
            }
            if queryValue(request, "status") == "FAILED" {
                return (200, filingPage(["new-1"], status: "FAILED"))
            }
            return (200, filingPage(["old-1", "old-2"], next: "page-2"))
        }
        let viewModel = FilingsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        #expect(viewModel.items.map(\.id) == ["old-1", "old-2"])

        let loadMore = Task { await viewModel.load(reset: false) }
        await started.wait()
        viewModel.status = "FAILED"
        await viewModel.load()
        await release.open()
        await loadMore.value

        #expect(viewModel.items.map(\.id) == ["new-1"])
        #expect(!viewModel.isLoadingMore)
    }

    @Test func pagesAreDeduplicatedById() async throws {
        let (client, store, _) = makeTestClient { request in
            if queryValue(request, "cursor") == "page-2" {
                return (200, filingPage(["b", "c"]))
            }
            return (200, filingPage(["a", "b", "a"], next: "page-2"))
        }
        let viewModel = FilingsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        #expect(viewModel.items.map(\.id) == ["a", "b"])
        await viewModel.load(reset: false)
        #expect(viewModel.items.map(\.id) == ["a", "b", "c"])
    }

    @Test func einPageLandingAfterSwitchToItinIsDiscarded() async throws {
        let started = Latch()
        let release = Latch()
        let (client, store, _) = makeTestClient { request in
            let type = queryValue(request, "type")
            if type == "ein", queryValue(request, "cursor") == "e2" {
                await started.open()
                await release.wait()
                return (200, #"{"data":{"items":[\#(einRow("e3"))],"nextCursor":null}}"#)
            }
            if type == "itin" {
                return (200, #"{"data":{"items":[\#(itinRow("i1"))],"nextCursor":null}}"#)
            }
            return (200, #"{"data":{"items":[\#(einRow("e1")),\#(einRow("e2"))],"nextCursor":"e2"}}"#)
        }
        let viewModel = ApplicationsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        #expect(viewModel.loadedType == "ein")

        let loadMore = Task { await viewModel.load(reset: false) }
        await started.wait()
        viewModel.type = "itin"
        let switchLoad = Task { await viewModel.load() }
        // Rows of the old type are cleared immediately, not shown under ITIN.
        await Task.yield()
        await switchLoad.value
        await release.open()
        await loadMore.value

        #expect(viewModel.items.map(\.id) == ["i1"])
        #expect(viewModel.loadedType == "itin")
    }

    @Test func switchingTypeClearsRowsBeforeTheNewTypeArrives() async throws {
        let started = Latch()
        let release = Latch()
        let (client, store, _) = makeTestClient { request in
            if queryValue(request, "type") == "itin" {
                await started.open()
                await release.wait()
                return (200, #"{"data":{"items":[\#(itinRow("i1"))],"nextCursor":null}}"#)
            }
            return (200, #"{"data":{"items":[\#(einRow("e1"))],"nextCursor":null}}"#)
        }
        let viewModel = ApplicationsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        viewModel.type = "itin"
        let load = Task { await viewModel.load() }
        await started.wait()
        #expect(viewModel.items.isEmpty)
        await release.open()
        await load.value
        #expect(viewModel.items.map(\.id) == ["i1"])
    }

    // MARK: D2

    @Test func failedRangeSwitchKeepsDataAndRevertsThePicker() async throws {
        let (client, store, transport) = makeTestClient { request in
            if queryValue(request, "range") == "7d" {
                throw URLError(.notConnectedToInternet)
            }
            return (200, dashboardJSON(revenue: 3000))
        }
        let viewModel = DashboardViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        #expect(viewModel.loadedRange == "30d")

        viewModel.range = "7d"
        await viewModel.rangeDidChange()

        #expect(viewModel.range == "30d")
        #expect(viewModel.summary?.revenueCents.period == 3000)
        #expect(viewModel.errorMessage != nil)
        #expect(viewModel.errorDetail?.contains("notConnectedToInternet") == true)

        // The revert itself must not trigger another request.
        let requestCount = transport.requests.count
        await viewModel.rangeDidChange()
        #expect(transport.requests.count == requestCount)
    }

    @Test func failedAnalyticsSwitchRevertsRangeAndBucket() async throws {
        let (client, store, _) = makeTestClient { request in
            if request.url?.path == "/api/admin/v1/partners" {
                return (200, #"{"data":{"items":[]}}"#)
            }
            if queryValue(request, "range") == "90d" {
                return (500, #"{"error":{"code":"internal_error","message":"Something went wrong"}}"#)
            }
            return (200, #"{"data":{"revenueSeries":[],"sourceAttribution":[],"partnerPerformance":[]}}"#)
        }
        let viewModel = AnalyticsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        viewModel.range = "90d"
        viewModel.bucket = "week"
        await viewModel.selectionDidChange()
        #expect(viewModel.range == "30d")
        #expect(viewModel.bucket == "day")
        #expect(viewModel.bundle != nil)
        #expect(viewModel.errorDetail == "HTTP 500 internal_error")
    }

    @Test func failedReloadKeepsTheVisibleFilingDetail() async throws {
        let fail = FailSwitch()
        let (client, store, _) = makeTestClient { _ in
            if fail.on { throw URLError(.timedOut) }
            return (200, #"{"data":{"filing":{"id":"f1","status":"PAID","tier":"standard","amountPaid":1,"llcName":null,"llcEin":null,"llcAddress":null,"llcCity":null,"llcState":null,"llcZip":null,"llcCountry":"USA","llcDateIncorporated":null,"llcBusinessActivity":null,"llcBusinessCode":null,"ownerName":null,"ownerAddress":null,"ownerCountryCitizenship":null,"ownerCountryTaxResidence":null,"ownerCountryBusiness":null,"ownerFtin":null,"ownerItin":null,"ownerReferenceId":null,"taxYears":[],"isDiirsp":false,"reasonableCauseNarrative":null,"faxService":false,"faxStatus":null,"faxedAt":null,"signedAt":null,"validationStatus":null,"validationCheckedAt":null,"createdAt":"2026-12-01T00:00:00.000Z","updatedAt":"2026-12-01T00:00:00.000Z","partnerId":null,"user":null,"yearData":[]},"messages":[],"changeLog":[]}}"#)
        }
        let viewModel = FilingDetailViewModel(filingID: "f1", client: client, authManager: manager(client, store))
        await viewModel.load()
        fail.on = true
        await viewModel.load()
        #expect(viewModel.detail?.filing.id == "f1")
        #expect(viewModel.errorMessage != nil)
        #expect(viewModel.lastLoadedAt != nil)
    }

    // MARK: D3

    @Test func staleAfterSixtySeconds() async throws {
        let (client, store, _) = makeTestClient { _ in (200, filingPage(["a"])) }
        let viewModel = FilingsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        let loaded = try #require(viewModel.lastLoadedAt)
        #expect(!viewModel.needsRefresh(now: loaded.addingTimeInterval(59)))
        #expect(viewModel.needsRefresh(now: loaded.addingTimeInterval(61)))
    }

    @Test func detailLoadUpdatesTheListRowStatus() async throws {
        let (client, store, _) = makeTestClient { _ in (200, filingPage(["f1", "f2"], status: "PAID")) }
        let viewModel = FilingsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        let record = FilingRecord(
            id: "f1", status: "PDF_GENERATED", tier: "standard", amountPaid: 14900,
            llcName: "f1 LLC", llcEin: nil, llcAddress: nil, llcCity: nil, llcState: nil,
            llcZip: nil, llcCountry: "USA", llcDateIncorporated: nil, llcBusinessActivity: nil,
            llcBusinessCode: nil, ownerName: nil, ownerAddress: nil, ownerCountryCitizenship: nil,
            ownerCountryTaxResidence: nil, ownerCountryBusiness: nil, ownerFtin: nil, ownerItin: nil,
            ownerReferenceId: nil, taxYears: [2025], isDiirsp: false, reasonableCauseNarrative: nil,
            faxService: false, faxStatus: nil, faxedAt: nil, signedAt: nil, validationStatus: nil,
            validationCheckedAt: nil, createdAt: Date(), updatedAt: Date(), partnerId: nil,
            user: nil, yearData: []
        )
        viewModel.applyDetail(record)
        #expect(viewModel.items.map(\.status) == ["PDF_GENERATED", "PAID"])
    }

    // MARK: A3

    @Test func submittingSearchRunsItImmediately() async throws {
        let (client, store, transport) = makeTestClient { _ in (200, filingPage([])) }
        let viewModel = FilingsViewModel(client: client, authManager: manager(client, store))
        viewModel.searchQuery = "  acme "
        await viewModel.submitSearch()
        #expect(queryValue(try #require(transport.requests.last), "q") == "acme")
    }

    @Test func typingSearchesAfterADebounce() async throws {
        let (client, store, transport) = makeTestClient { _ in (200, filingPage([])) }
        let viewModel = FilingsViewModel(
            client: client,
            authManager: manager(client, store),
            searchDebounce: .milliseconds(20)
        )
        viewModel.searchQuery = "a"
        viewModel.searchQueryDidChange()
        viewModel.searchQuery = "ac"
        viewModel.searchQueryDidChange()
        viewModel.searchQuery = "acme"
        viewModel.searchQueryDidChange()
        for _ in 0..<100 where transport.requests.isEmpty {
            try await Task.sleep(for: .milliseconds(10))
        }
        try await Task.sleep(for: .milliseconds(60))
        #expect(transport.requests.count == 1)
        #expect(queryValue(try #require(transport.requests.first), "q") == "acme")
    }

    @Test func applicationsSearchSubmitSendsQuery() async throws {
        let (client, store, transport) = makeTestClient { _ in (200, #"{"data":{"items":[],"nextCursor":null}}"#) }
        let viewModel = ApplicationsViewModel(client: client, authManager: manager(client, store))
        viewModel.searchQuery = "garcia"
        await viewModel.submitSearch()
        #expect(queryValue(try #require(transport.requests.last), "q") == "garcia")
    }

    // MARK: A2 (list merge)

    @Test func savedApplicationIsMergedAndNotesSurviveAReload() async throws {
        let (client, store, _) = makeTestClient { _ in
            (200, #"{"data":{"items":[\#(einRow("e1"))],"nextCursor":null}}"#)
        }
        let viewModel = ApplicationsViewModel(client: client, authManager: manager(client, store))
        await viewModel.load()
        let merged = viewModel.apply(
            ApplicationUpdateResult(id: "e1", status: .value("IN_REVIEW"), adminNotes: .value("Called client"), ein: .value("12-3456789"))
        )
        #expect(merged?.status == "IN_REVIEW")
        #expect(merged?.ein == "12-3456789")
        #expect(viewModel.items.first?.adminNotes == "Called client")
        await viewModel.load()
        #expect(viewModel.items.first?.adminNotes == "Called client")
    }
}

private final class FailSwitch: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    var on: Bool {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
    }
}
