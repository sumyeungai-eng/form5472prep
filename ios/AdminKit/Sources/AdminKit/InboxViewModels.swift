import Combine
import Foundation

// Inbox view models. They follow the freshness rules of
// FeatureViewModels.swift (request generations, stale banners, central 401),
// plus two Inbox rules:
//
// * An older server without the v1 inbox routes answers 404: the list shows
//   a clean "not available on this server yet" state, never an error.
// * Opening an unread item sends exactly one PATCH { action: "read" } (the
//   server's GET does not mark anything read).
//
// Visitor text, email addresses and fax numbers are never logged or written
// to disk: drafts and note edits live in memory only.

// MARK: - Paged list

@MainActor
public final class InboxListViewModel<Item: Identifiable & Sendable>: ObservableObject where Item.ID == String {
    public typealias Fetch = @Sendable (_ filter: String, _ cursor: String?, _ limit: Int) async throws
        -> (items: [Item], nextCursor: String?)
    public typealias Matcher = @Sendable (_ filter: String, _ item: Item) -> Bool

    @Published public var filter: String
    @Published public private(set) var items: [Item] = []
    @Published public private(set) var isLoading = false
    @Published public private(set) var isLoadingMore = false
    @Published public private(set) var hasLoaded = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?
    /// The filter the listed rows belong to.
    @Published public private(set) var loadedFilter: String?
    /// The server has no such route yet (404 on the first page).
    @Published public private(set) var isUnavailable = false

    private let fetch: Fetch
    private let matches: Matcher
    private var pagination = CursorPagination<Item>()
    private let pageSize: Int
    private var generation = 0

    public init(filter: String, pageSize: Int = 25, fetch: @escaping Fetch, matches: @escaping Matcher) {
        self.filter = filter
        self.pageSize = pageSize
        self.fetch = fetch
        self.matches = matches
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
            if let loadedFilter, loadedFilter != filter {
                // Never show Archived rows under Open (or vice versa).
                pagination = CursorPagination()
                items = []
                self.loadedFilter = nil
            }
        } else {
            guard !isLoading, !isUnavailable, pagination.shouldRequestNextPage(isLoading: isLoadingMore) else {
                return
            }
            isLoadingMore = true
            cursor = pagination.nextCursor
        }
        let requestGeneration = generation
        let requestedFilter = filter

        do {
            let page = try await fetch(requestedFilter, cursor, pageSize)
            guard requestGeneration == generation else { return }
            if reset {
                pagination.replaceDeduplicated(with: page.items, nextCursor: page.nextCursor)
                lastLoadedAt = Date()
            } else {
                pagination.appendDeduplicated(page.items, nextCursor: page.nextCursor)
            }
            loadedFilter = requestedFilter
            items = pagination.items
            isUnavailable = false
            errorMessage = nil
            errorDetail = nil
        } catch APIError.notFound where reset {
            guard requestGeneration == generation else { return }
            pagination = CursorPagination()
            items = []
            loadedFilter = requestedFilter
            isUnavailable = true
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

    /// Mirrors a changed item into the list: updated in place while it still
    /// belongs to the filter, removed when it no longer does.
    public func apply(_ item: Item) {
        guard items.contains(where: { $0.id == item.id }) else { return }
        if matches(loadedFilter ?? filter, item) {
            pagination.update(item)
            items = pagination.items
        } else {
            items.removeAll { $0.id == item.id }
            pagination.replace(with: items, nextCursor: pagination.nextCursor)
        }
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

public typealias QuestionsListViewModel = InboxListViewModel<WebsiteQuestionSummary>
public typealias FaxesListViewModel = InboxListViewModel<ReceivedFax>

public extension InboxListViewModel where Item == WebsiteQuestionSummary {
    static func questions(client: APIClient, filter: QuestionFilter = .open) -> QuestionsListViewModel {
        QuestionsListViewModel(
            filter: filter.rawValue,
            fetch: { filter, cursor, limit in
                try await client.questions(filter: filter, cursor: cursor, limit: limit)
            },
            matches: { filter, item in
                (QuestionFilter(rawValue: filter) ?? .all).matches(answered: item.answered, archived: item.archived)
            }
        )
    }
}

public extension InboxListViewModel where Item == ReceivedFax {
    static func faxes(client: APIClient, filter: FaxFilter = .unread) -> FaxesListViewModel {
        FaxesListViewModel(
            filter: filter.rawValue,
            fetch: { filter, cursor, limit in
                try await client.faxes(filter: filter, cursor: cursor, limit: limit)
            },
            matches: { filter, item in
                (FaxFilter(rawValue: filter) ?? .all).matches(unread: item.unread, archived: item.archived)
            }
        )
    }
}

// MARK: - Inbox badge

/// The Inbox tab badge: `unreadFaxes + openQuestions` from `/counters`.
/// Hidden (nil) on any error, on a server without the counts, and at zero.
@MainActor
public final class InboxBadgeModel: ObservableObject {
    @Published public private(set) var count: Int?

    private let client: APIClient?
    private var generation = 0

    public init(client: APIClient?) {
        self.client = client
    }

    public nonisolated static func badgeCount(from counters: AdminCounters?) -> Int? {
        guard let counters else { return nil }
        guard counters.unreadFaxes != nil || counters.openQuestions != nil else { return nil }
        let total = max(0, counters.unreadFaxes ?? 0) + max(0, counters.openQuestions ?? 0)
        return total > 0 ? total : nil
    }

    /// A counters load finished elsewhere (the Dashboard).
    public func apply(_ result: Result<AdminCounters?, Error>) {
        generation += 1
        switch result {
        case let .success(counters):
            count = Self.badgeCount(from: counters)
        case .failure:
            count = nil
        }
    }

    public func refresh() async {
        guard let client else { return }
        generation += 1
        let requestGeneration = generation
        do {
            let counters = try await client.counters()
            guard requestGeneration == generation else { return }
            count = Self.badgeCount(from: counters)
        } catch {
            guard requestGeneration == generation else { return }
            count = nil
        }
    }
}

// MARK: - Question detail

/// PATCH actions on a question.
public enum QuestionStateAction: String, CaseIterable, Sendable, Identifiable {
    case read
    case unread
    case answered
    case unanswered
    case archive
    case unarchive

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .read: "Mark read"
        case .unread: "Mark unread"
        case .answered: "Mark answered"
        case .unanswered: "Mark unanswered"
        case .archive: "Archive"
        case .unarchive: "Unarchive"
        }
    }

    public var systemImage: String {
        switch self {
        case .read: "envelope.open"
        case .unread: "envelope.badge"
        case .answered: "checkmark.circle"
        case .unanswered: "arrow.uturn.backward.circle"
        case .archive: "archivebox"
        case .unarchive: "tray.and.arrow.up"
        }
    }
}

/// What a reply attempt ended with.
public enum QuestionReplyOutcome: Equatable, Sendable {
    case sent
    /// The email went out but the server could not record it.
    case sentNotRecorded
    /// This same request had already completed earlier; nothing new was sent.
    case alreadySent(draftKept: Bool)

    public var message: String {
        switch self {
        case .sent:
            "Reply emailed to the visitor."
        case .sentNotRecorded:
            "The reply WAS emailed to the visitor, but the server could not record it, so it may not show in "
                + "the thread. Do not send it again."
        case let .alreadySent(draftKept):
            draftKept
                ? "An earlier attempt of this reply had already been emailed; nothing new was sent. Your current "
                    + "text is kept: send it again only if the visitor needs it as well."
                : "This reply had already been emailed by an earlier attempt; nothing new was sent."
        }
    }
}

@MainActor
public final class QuestionDetailViewModel: ObservableObject {
    @Published public private(set) var detail: WebsiteQuestionDetail?
    @Published public private(set) var isLoading = false
    @Published public private(set) var hasLoaded = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?
    @Published public private(set) var actionInFlight: QuestionStateAction?
    @Published public private(set) var actionError: String?
    @Published public private(set) var isSending = false
    @Published public private(set) var replyOutcome: QuestionReplyOutcome?
    @Published public private(set) var replyError: String?
    @Published public private(set) var replyErrorDetail: String?
    /// The reply text. Memory only (the shared in-process draft store).
    @Published public var draft: String {
        didSet { drafts.setDraft(draft, for: draftSlot) }
    }

    public let questionID: String
    private let client: APIClient
    private let keyStore: PendingActionKeyStore
    private let drafts: MessageDraftStore
    private let onChange: (@MainActor (WebsiteQuestionDetail) -> Void)?
    private var generation = 0
    private var didSendRead = false

    /// The idempotency-key slot for this question's reply intent.
    public nonisolated static func keySlot(questionID: String) -> (owner: String, action: String) {
        ("question:\(questionID)", "reply")
    }

    public init(
        questionID: String,
        client: APIClient,
        keyStore: PendingActionKeyStore = .shared,
        drafts: MessageDraftStore,
        onChange: (@MainActor (WebsiteQuestionDetail) -> Void)? = nil
    ) {
        self.questionID = questionID
        self.client = client
        self.keyStore = keyStore
        self.drafts = drafts
        self.onChange = onChange
        draft = drafts.draft(for: "question:\(questionID)")
    }

    private var draftSlot: String { "question:\(questionID)" }

    /// An earlier send's outcome is unknown: the next send reuses its key.
    public var hasPendingReply: Bool {
        let slot = Self.keySlot(questionID: questionID)
        return keyStore.pending(filingID: slot.owner, action: slot.action) != nil
    }

    public var canSend: Bool {
        !isSending && QuestionReplyRules.isSendable(draft)
    }

    public func load() async {
        generation += 1
        let requestGeneration = generation
        isLoading = true
        errorMessage = nil
        errorDetail = nil
        do {
            let response = try await client.questionDetail(id: questionID)
            guard requestGeneration == generation else { return }
            setDetail(response)
            lastLoadedAt = Date()
        } catch {
            guard requestGeneration == generation else { return }
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
        isLoading = false
        hasLoaded = true
        await markReadIfNeeded()
    }

    /// Opening an unread question marks it read: one PATCH per opened screen.
    private func markReadIfNeeded() async {
        guard !didSendRead, let detail, detail.unread else { return }
        didSendRead = true
        do {
            let updated = try await client.updateQuestion(id: questionID, action: QuestionStateAction.read.rawValue)
            generation += 1
            setDetail(updated)
        } catch {
            // Best effort: the operator can still mark it read by hand.
        }
    }

    public func perform(_ action: QuestionStateAction) async {
        guard actionInFlight == nil else { return }
        actionInFlight = action
        actionError = nil
        defer { actionInFlight = nil }
        do {
            let updated = try await client.updateQuestion(id: questionID, action: action.rawValue)
            generation += 1
            setDetail(updated)
            // A deliberate "Mark unread" must not be undone by a reload.
            didSendRead = true
        } catch {
            actionError = AdminFormatting.errorMessage(for: error)
        }
    }

    /// Emails the reply. One idempotency key per confirmed intent: reused on
    /// every retry whose outcome is unknown, dropped on success or on a
    /// definitive refusal, so the visitor is never emailed twice.
    public func sendReply() async {
        guard !isSending else { return }
        let body = QuestionReplyRules.trimmed(draft)
        guard QuestionReplyRules.isSendable(body) else { return }
        isSending = true
        replyOutcome = nil
        replyError = nil
        replyErrorDetail = nil
        defer { isSending = false }

        let slot = Self.keySlot(questionID: questionID)
        let entry = keyStore.begin(filingID: slot.owner, action: slot.action)
        do {
            let result = try await client.replyToQuestion(id: questionID, body: body, idempotencyKey: entry.key)
            keyStore.clear(filingID: slot.owner, action: slot.action, ifKey: entry.key)
            if result.replayed {
                let sentText = result.reply.map { QuestionReplyRules.trimmed($0.body) }
                let keepDraft = sentText != body
                if !keepDraft { clearDraft() }
                replyOutcome = .alreadySent(draftKept: keepDraft)
            } else {
                clearDraft()
                replyOutcome = result.recorded ? .sent : .sentNotRecorded
            }
            await load()
        } catch let APIError.server(code, message, _) where code == "email_failed" {
            // Nothing was sent and the server released the key.
            keyStore.clear(filingID: slot.owner, action: slot.action, ifKey: entry.key)
            replyError = "\(message) Nothing was sent; your reply is kept."
            replyErrorDetail = "HTTP 502 email_failed"
        } catch {
            let definitive = PendingActionKeyStore.isDefinitiveRejection(error)
            if definitive {
                keyStore.clear(filingID: slot.owner, action: slot.action, ifKey: entry.key)
            }
            var message = Self.replyErrorMessage(error)
            if ActionOutcome.isUnknown(error) {
                message += " The outcome is unknown; sending again reuses the same request, so the visitor "
                    + "is never emailed twice."
            }
            replyError = message
            replyErrorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
    }

    public func dismissError() {
        errorMessage = nil
        errorDetail = nil
    }

    public func needsRefresh(now: Date = Date(), maxAge: TimeInterval = adminStaleDataInterval) -> Bool {
        guard !isLoading else { return false }
        guard let lastLoadedAt else { return true }
        return now.timeIntervalSince(lastLoadedAt) > maxAge
    }

    static func replyErrorMessage(_ error: Error) -> String {
        if case let APIError.server(code, message, _) = error {
            switch code {
            case "identity_required":
                return "Replies need your personal admin account. Sign out and sign in with a magic link."
            case "operation_in_progress":
                return "This reply is already being sent. Wait a moment, then check the thread."
            case "reply_too_long":
                return "The reply is longer than \(QuestionReplyRules.maximumLength) characters."
            case "reply_empty":
                return "Write a reply first."
            case "not_found":
                return "This question no longer exists."
            default:
                return message
            }
        }
        if case APIError.notFound = error {
            return "Replying is not available on this server yet."
        }
        return AdminFormatting.errorMessage(for: error)
    }

    private func clearDraft() {
        draft = ""
        drafts.clear(filingID: draftSlot)
    }

    private func setDetail(_ value: WebsiteQuestionDetail) {
        detail = value
        onChange?(value)
    }
}

// MARK: - Fax detail

/// PATCH mutations on a received fax.
public enum FaxMutation: Equatable, Sendable {
    case read
    case unread
    case archive
    case unarchive
    case note
    case link
    case unlink

    public var actionName: String? {
        switch self {
        case .read: "read"
        case .unread: "unread"
        case .archive: "archive"
        case .unarchive: "unarchive"
        case .note, .link, .unlink: nil
        }
    }
}

@MainActor
public final class FaxDetailViewModel: ObservableObject {
    @Published public private(set) var fax: ReceivedFax?
    @Published public private(set) var isLoading = false
    @Published public private(set) var hasLoaded = false
    @Published public private(set) var errorMessage: String?
    @Published public private(set) var errorDetail: String?
    @Published public private(set) var lastLoadedAt: Date?
    @Published public private(set) var inFlight: FaxMutation?
    @Published public private(set) var mutationError: String?
    @Published public private(set) var noteSavedAt: Date?
    /// The note being edited. Memory only; nil = not editing.
    @Published public var noteDraft: String?

    public let faxID: String
    private let client: APIClient
    private let onChange: (@MainActor (ReceivedFax) -> Void)?
    private var generation = 0
    private var didSendRead = false

    public init(
        faxID: String,
        client: APIClient,
        initial: ReceivedFax? = nil,
        onChange: (@MainActor (ReceivedFax) -> Void)? = nil
    ) {
        self.faxID = faxID
        self.client = client
        self.onChange = onChange
        fax = initial
    }

    public var isNoteValid: Bool {
        guard let noteDraft else { return true }
        return FaxNoteRules.isValid(noteDraft)
    }

    public var noteHasChanges: Bool {
        guard let noteDraft else { return false }
        let edited = noteDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        return edited != (fax?.note ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public func load() async {
        generation += 1
        let requestGeneration = generation
        isLoading = true
        errorMessage = nil
        errorDetail = nil
        do {
            let response = try await client.faxDetail(id: faxID)
            guard requestGeneration == generation else { return }
            setFax(response)
            lastLoadedAt = Date()
        } catch {
            guard requestGeneration == generation else { return }
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
        isLoading = false
        hasLoaded = true
        await markReadIfNeeded()
    }

    private func markReadIfNeeded() async {
        guard !didSendRead, let fax, fax.unread else { return }
        didSendRead = true
        do {
            let updated = try await client.updateFax(id: faxID, action: "read")
            generation += 1
            setFax(updated)
        } catch {
            // Best effort.
        }
    }

    public func perform(_ mutation: FaxMutation) async {
        guard let action = mutation.actionName else { return }
        await mutate(mutation) {
            try await self.client.updateFax(id: self.faxID, action: action)
        }
        if mutation == .unread { didSendRead = true }
    }

    public func dismissMutationError() {
        mutationError = nil
    }

    public func beginEditingNote() {
        noteDraft = fax?.note ?? ""
    }

    public func cancelEditingNote() {
        noteDraft = nil
    }

    public func saveNote() async {
        guard let noteDraft, FaxNoteRules.isValid(noteDraft) else {
            mutationError = "A note can be at most \(FaxNoteRules.maximumLength) characters."
            return
        }
        let note = noteDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        let saved = await mutate(.note) {
            try await self.client.saveFaxNote(id: self.faxID, note: note)
        }
        if saved {
            self.noteDraft = nil
            noteSavedAt = Date()
        }
    }

    public func link(to target: FaxLinkTarget) async {
        await mutate(.link) {
            try await self.client.linkFax(id: self.faxID, target: target)
        }
    }

    public func unlink() async {
        await mutate(.unlink) {
            try await self.client.linkFax(id: self.faxID, target: nil)
        }
    }

    public func dismissError() {
        errorMessage = nil
        errorDetail = nil
    }

    public func needsRefresh(now: Date = Date(), maxAge: TimeInterval = adminStaleDataInterval) -> Bool {
        guard !isLoading else { return false }
        guard let lastLoadedAt else { return true }
        return now.timeIntervalSince(lastLoadedAt) > maxAge
    }

    @discardableResult
    private func mutate(
        _ mutation: FaxMutation,
        _ request: @escaping @MainActor () async throws -> ReceivedFax
    ) async -> Bool {
        guard inFlight == nil else { return false }
        inFlight = mutation
        mutationError = nil
        defer { inFlight = nil }
        do {
            let updated = try await request()
            generation += 1
            setFax(updated)
            return true
        } catch {
            mutationError = Self.mutationErrorMessage(error)
            return false
        }
    }

    static func mutationErrorMessage(_ error: Error) -> String {
        if case let APIError.server(code, message, _) = error {
            switch code {
            case "note_too_long":
                return "A note can be at most \(FaxNoteRules.maximumLength) characters."
            case "link_target_not_found":
                return "That filing or application no longer exists. Search again."
            case "not_found":
                return "This fax no longer exists."
            default:
                return message
            }
        }
        return AdminFormatting.errorMessage(for: error)
    }

    private func setFax(_ value: ReceivedFax) {
        fax = value
        onChange?(value)
    }
}

// MARK: - Fax link search

@MainActor
public final class FaxLinkSearchModel: ObservableObject {
    public static let minimumQueryLength = 2

    @Published public var query = ""
    @Published public private(set) var results: [FaxLink] = []
    @Published public private(set) var isSearching = false
    @Published public private(set) var errorMessage: String?
    /// The query the visible results belong to.
    @Published public private(set) var resultsQuery: String?

    private let client: APIClient
    private let debounce: Duration
    private var generation = 0
    private var searchTask: Task<Void, Never>?

    public init(client: APIClient, debounce: Duration = .milliseconds(350)) {
        self.client = client
        self.debounce = debounce
    }

    /// Typing: search after a short pause, only from 2 characters.
    public func queryDidChange() {
        searchTask?.cancel()
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= Self.minimumQueryLength else {
            generation += 1
            results = []
            resultsQuery = nil
            isSearching = false
            errorMessage = nil
            return
        }
        let delay = debounce
        searchTask = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            await self?.search()
        }
    }

    public func search() async {
        searchTask?.cancel()
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= Self.minimumQueryLength else { return }
        generation += 1
        let requestGeneration = generation
        isSearching = true
        errorMessage = nil
        do {
            let found = try await client.faxLinkSearch(query: trimmed)
            guard requestGeneration == generation else { return }
            results = found
            resultsQuery = trimmed
        } catch {
            guard requestGeneration == generation else { return }
            errorMessage = AdminFormatting.errorMessage(for: error)
        }
        isSearching = false
    }
}
