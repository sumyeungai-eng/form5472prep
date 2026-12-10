import Combine
import Foundation

// Every list/detail view model below follows the same freshness rules:
//
// * A request generation: each reset load bumps `generation`, and a response
//   (or error) is applied only if its generation is still current. A load-more
//   for an old filter, an EIN page landing after a switch to ITIN, or a slow
//   response for an earlier range can therefore never overwrite newer state.
// * A 401 is handled centrally (`AuthManager`, via `APIClient`), so the view
//   models only report it like any other failure.
// * `lastLoadedAt` records the last successful load: screens refresh on
//   return to the foreground when it is older than a minute, and a failed
//   reload keeps the old data on screen under a "Couldn't refresh" banner.

/// Foreground refresh threshold (D3).
public let adminStaleDataInterval: TimeInterval = 60

@MainActor
public final class DashboardViewModel: ObservableObject {
    @Published public var range = "30d"
    @Published public private(set) var summary: DashboardSummary?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?
    /// The range the visible `summary` belongs to.
    @Published public private(set) var loadedRange: String?
    /// `GET /counters` (N5). nil hides the card: an older server without the
    /// endpoint (404), or no successful load yet.
    @Published public private(set) var counters: AdminCounters?

    private let client: APIClient
    private let authManager: AuthManager
    private var generation = 0
    private var countersGeneration = 0

    public init(client: APIClient, authManager: AuthManager) {
        self.client = client
        self.authManager = authManager
    }

    /// Counters never fail the dashboard: 404 hides the card, any other
    /// error keeps the last counts.
    public func loadCounters() async {
        countersGeneration += 1
        let requestGeneration = countersGeneration
        do {
            let response = try await client.counters()
            guard requestGeneration == countersGeneration else { return }
            counters = response
        } catch {
            return
        }
    }

    /// The dashboard summary and the counters, in parallel.
    public func load() async {
        async let countersLoad: Void = loadCounters()
        await loadSummary()
        await countersLoad
    }

    private func loadSummary() async {
        generation += 1
        let requestGeneration = generation
        let requestedRange = range
        isLoading = true
        errorMessage = nil
        errorDetail = nil
        do {
            let response = try await client.dashboard(range: requestedRange)
            guard requestGeneration == generation else { return }
            summary = response
            loadedRange = requestedRange
            lastLoadedAt = Date()
            isLoading = false
        } catch {
            guard requestGeneration == generation else { return }
            isLoading = false
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
            // The picker must describe the numbers on screen.
            if summary != nil, let loadedRange, loadedRange != range {
                range = loadedRange
            }
        }
    }

    /// Called when the range picker changes. Selecting the range the visible
    /// data already belongs to (including the automatic revert after a failed
    /// switch) cancels any in-flight switch instead of reloading.
    public func rangeDidChange() async {
        if summary != nil, range == loadedRange {
            generation += 1
            isLoading = false
            return
        }
        await loadSummary()
    }

    public func needsRefresh(now: Date = Date(), maxAge: TimeInterval = adminStaleDataInterval) -> Bool {
        guard !isLoading else { return false }
        guard let lastLoadedAt else { return true }
        return now.timeIntervalSince(lastLoadedAt) > maxAge
    }

    public func dismissError() {
        errorMessage = nil
        errorDetail = nil
    }
}

@MainActor
public final class FilingsViewModel: ObservableObject {
    @Published public var searchQuery = ""
    @Published public var status = ""
    @Published public private(set) var items: [FilingSummary] = []
    @Published public private(set) var isLoading = false
    @Published public private(set) var isLoadingMore = false
    @Published public private(set) var hasLoaded = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?

    private let client: APIClient
    private let authManager: AuthManager
    private var pagination = CursorPagination<FilingSummary>()
    private let pageSize = 25
    private var generation = 0
    private var lastRequestedQuery: String?
    private var searchTask: Task<Void, Never>?
    private let searchDebounce: Duration

    public init(
        client: APIClient,
        authManager: AuthManager,
        searchDebounce: Duration = .milliseconds(450)
    ) {
        self.client = client
        self.authManager = authManager
        self.searchDebounce = searchDebounce
    }

    public var hasMorePages: Bool { pagination.hasMorePages }

    public func load(reset: Bool = true) async {
        let cursor: String?
        if reset {
            generation += 1
            isLoading = true
            isLoadingMore = false
            errorMessage = nil
            errorDetail = nil
            cursor = nil
        } else {
            guard !isLoading, pagination.shouldRequestNextPage(isLoading: isLoadingMore) else {
                return
            }
            isLoadingMore = true
            cursor = pagination.nextCursor
        }
        let requestGeneration = generation
        let requestedStatus = status
        let requestedQuery = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if reset {
            lastRequestedQuery = requestedQuery
        }

        do {
            let page = try await client.filings(
                status: requestedStatus,
                query: requestedQuery,
                cursor: cursor,
                limit: pageSize
            )
            guard requestGeneration == generation else { return }
            if reset {
                pagination.replaceDeduplicated(with: page.items, nextCursor: page.nextCursor)
                lastLoadedAt = Date()
            } else {
                pagination.appendDeduplicated(page.items, nextCursor: page.nextCursor)
            }
            items = pagination.items
            errorMessage = nil
            errorDetail = nil
        } catch {
            guard requestGeneration == generation else { return }
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
        isLoading = false
        isLoadingMore = false
        hasLoaded = true
    }

    public func loadMoreIfNeeded(currentID: String) async {
        guard items.suffix(5).contains(where: { $0.id == currentID }) else { return }
        await load(reset: false)
    }

    /// Typing: search after a short pause. Clearing the field reloads too.
    public func searchQueryDidChange() {
        searchTask?.cancel()
        let query = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query != lastRequestedQuery else { return }
        let delay = searchDebounce
        searchTask = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            await self?.load()
        }
    }

    /// The keyboard's Search key: search now.
    public func submitSearch() async {
        searchTask?.cancel()
        await load()
    }

    /// Mirrors a freshly loaded filing detail (for example after an action
    /// changed its status) into the list row, so going back shows it.
    public func applyDetail(_ filing: FilingRecord) {
        guard let existing = items.first(where: { $0.id == filing.id }) else { return }
        let updated = FilingSummary(
            id: filing.id,
            llcName: filing.llcName,
            status: filing.status,
            taxYears: filing.taxYears,
            amountPaid: filing.amountPaid,
            updatedAt: filing.updatedAt,
            customerEmail: filing.user?.email ?? existing.customerEmail,
            tier: filing.tier,
            paidAt: existing.paidAt,
            reviewApprovedAt: filing.reviewApprovedAt,
            inReview: filing.inReview ?? existing.inReview,
            // The detail's `released` key says whether the server reports
            // release state at all.
            releaseInfoKnown: existing.releaseInfoKnown || filing.released != nil
        )
        pagination.update(updated)
        items = pagination.items
    }

    public func needsRefresh(now: Date = Date(), maxAge: TimeInterval = adminStaleDataInterval) -> Bool {
        guard !isLoading else { return false }
        guard let lastLoadedAt else { return true }
        return now.timeIntervalSince(lastLoadedAt) > maxAge
    }

    public func dismissError() {
        errorMessage = nil
        errorDetail = nil
    }
}

@MainActor
public final class FilingDetailViewModel: ObservableObject {
    @Published public private(set) var detail: FilingDetail?
    @Published public private(set) var isLoading = false
    @Published public private(set) var hasLoaded = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?

    private let filingID: String
    private let client: APIClient
    private let authManager: AuthManager
    private let onLoaded: (@MainActor (FilingRecord) -> Void)?
    private var generation = 0

    public init(
        filingID: String,
        client: APIClient,
        authManager: AuthManager,
        onLoaded: (@MainActor (FilingRecord) -> Void)? = nil
    ) {
        self.filingID = filingID
        self.client = client
        self.authManager = authManager
        self.onLoaded = onLoaded
    }

    public func load() async {
        generation += 1
        let requestGeneration = generation
        isLoading = true
        errorMessage = nil
        errorDetail = nil
        do {
            let response = try await client.filingDetail(id: filingID)
            guard requestGeneration == generation else { return }
            detail = response
            lastLoadedAt = Date()
            onLoaded?(response.filing)
        } catch {
            guard requestGeneration == generation else { return }
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
        isLoading = false
        hasLoaded = true
    }

    public func needsRefresh(now: Date = Date(), maxAge: TimeInterval = adminStaleDataInterval) -> Bool {
        guard !isLoading else { return false }
        guard let lastLoadedAt else { return true }
        return now.timeIntervalSince(lastLoadedAt) > maxAge
    }

    public func dismissError() {
        errorMessage = nil
        errorDetail = nil
    }
}

@MainActor
public final class ApplicationsViewModel: ObservableObject {
    @Published public var searchQuery = ""
    @Published public var type = "ein"
    @Published public var status = ""
    @Published public private(set) var items: [ApplicationSummary] = []
    @Published public private(set) var isLoading = false
    @Published public private(set) var isLoadingMore = false
    @Published public private(set) var hasLoaded = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?
    /// The application type the listed rows belong to.
    @Published public private(set) var loadedType: String?

    private let client: APIClient
    private let authManager: AuthManager
    private var pagination = CursorPagination<ApplicationSummary>()
    private let pageSize = 25
    private var generation = 0
    private var lastRequestedQuery: String?
    private var searchTask: Task<Void, Never>?
    private let searchDebounce: Duration
    /// Notes saved from this device in this session, keyed by application id.
    /// The list endpoint does not return notes yet; without this a reload
    /// would show a just-saved note as empty.
    private var savedNotes: [String: ApplicationUpdateResult.Field] = [:]

    public init(
        client: APIClient,
        authManager: AuthManager,
        searchDebounce: Duration = .milliseconds(450)
    ) {
        self.client = client
        self.authManager = authManager
        self.searchDebounce = searchDebounce
    }

    public var hasMorePages: Bool { pagination.hasMorePages }

    public func load(reset: Bool = true) async {
        let cursor: String?
        if reset {
            generation += 1
            isLoading = true
            isLoadingMore = false
            errorMessage = nil
            errorDetail = nil
            cursor = nil
            if let loadedType, loadedType != type {
                // Never show EIN rows under the ITIN tab (or vice versa).
                pagination = CursorPagination()
                items = []
                self.loadedType = nil
            }
        } else {
            guard !isLoading, pagination.shouldRequestNextPage(isLoading: isLoadingMore) else {
                return
            }
            isLoadingMore = true
            cursor = pagination.nextCursor
        }
        let requestGeneration = generation
        let requestedType = type
        let requestedStatus = status
        let requestedQuery = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if reset {
            lastRequestedQuery = requestedQuery
        }

        do {
            let page = try await client.applications(
                type: requestedType,
                status: requestedStatus,
                query: requestedQuery,
                cursor: cursor,
                limit: pageSize
            )
            guard requestGeneration == generation else { return }
            let rows = page.items.map(withSavedNotes)
            if reset {
                pagination.replaceDeduplicated(with: rows, nextCursor: page.nextCursor)
                lastLoadedAt = Date()
            } else {
                pagination.appendDeduplicated(rows, nextCursor: page.nextCursor)
            }
            loadedType = requestedType
            items = pagination.items
            errorMessage = nil
            errorDetail = nil
        } catch {
            guard requestGeneration == generation else { return }
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
        isLoading = false
        isLoadingMore = false
        hasLoaded = true
    }

    public func loadMoreIfNeeded(currentID: String) async {
        guard items.suffix(5).contains(where: { $0.id == currentID }) else { return }
        await load(reset: false)
    }

    public func searchQueryDidChange() {
        searchTask?.cancel()
        let query = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query != lastRequestedQuery else { return }
        let delay = searchDebounce
        searchTask = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            await self?.load()
        }
    }

    public func submitSearch() async {
        searchTask?.cancel()
        await load()
    }

    /// Merges a PATCH response into the listed row and returns the merged row
    /// (nil when the row is not listed).
    @discardableResult
    public func apply(_ update: ApplicationUpdateResult) -> ApplicationSummary? {
        if update.adminNotes != .absent {
            savedNotes[update.id] = update.adminNotes
        }
        guard let existing = items.first(where: { $0.id == update.id }) else { return nil }
        let merged = existing.merging(update)
        pagination.update(merged)
        items = pagination.items
        return merged
    }

    public func needsRefresh(now: Date = Date(), maxAge: TimeInterval = adminStaleDataInterval) -> Bool {
        guard !isLoading else { return false }
        guard let lastLoadedAt else { return true }
        return now.timeIntervalSince(lastLoadedAt) > maxAge
    }

    public func dismissError() {
        errorMessage = nil
        errorDetail = nil
    }

    private func withSavedNotes(_ row: ApplicationSummary) -> ApplicationSummary {
        guard row.adminNotes == nil, let notes = savedNotes[row.id] else { return row }
        return row.merging(ApplicationUpdateResult(id: row.id, adminNotes: notes))
    }
}

@MainActor
public final class AnalyticsViewModel: ObservableObject {
    @Published public var range = "30d"
    @Published public var bucket = "day"
    @Published public private(set) var bundle: AnalyticsBundle?
    @Published public private(set) var partners: [PartnerRow] = []
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?
    /// The range/bucket the visible `bundle` belongs to.
    @Published public private(set) var loadedRange: String?
    @Published public private(set) var loadedBucket: String?

    private let client: APIClient
    private let authManager: AuthManager
    private var generation = 0

    public init(client: APIClient, authManager: AuthManager) {
        self.client = client
        self.authManager = authManager
    }

    public func load() async {
        generation += 1
        let requestGeneration = generation
        let requestedRange = range
        let requestedBucket = bucket
        isLoading = true
        errorMessage = nil
        errorDetail = nil
        do {
            async let analyticsRequest = client.analytics(
                range: requestedRange,
                bucket: requestedBucket
            )
            async let partnersRequest = client.partners()
            let (response, partnerRows) = try await (analyticsRequest, partnersRequest)
            guard requestGeneration == generation else { return }
            bundle = response
            partners = partnerRows
            loadedRange = requestedRange
            loadedBucket = requestedBucket
            lastLoadedAt = Date()
            isLoading = false
        } catch {
            guard requestGeneration == generation else { return }
            isLoading = false
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
            if bundle != nil, let loadedRange, let loadedBucket,
               loadedRange != range || loadedBucket != bucket {
                range = loadedRange
                bucket = loadedBucket
            }
        }
    }

    /// Called when the range or bucket picker changes; see
    /// `DashboardViewModel.rangeDidChange()`.
    public func selectionDidChange() async {
        if bundle != nil, range == loadedRange, bucket == loadedBucket {
            generation += 1
            isLoading = false
            return
        }
        await load()
    }

    public func needsRefresh(now: Date = Date(), maxAge: TimeInterval = adminStaleDataInterval) -> Bool {
        guard !isLoading else { return false }
        guard let lastLoadedAt else { return true }
        return now.timeIntervalSince(lastLoadedAt) > maxAge
    }

    public func dismissError() {
        errorMessage = nil
        errorDetail = nil
    }
}
