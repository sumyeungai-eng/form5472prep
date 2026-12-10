import Combine
import Foundation

// MARK: - EIN / ITIN validation (H1)

public enum IdentifierValidation {
    public enum Result: Equatable, Sendable {
        /// Nothing entered. Always allowed (it clears the value).
        case empty
        /// Well-formed; the associated value is the canonical display form.
        case valid(String)
        /// Malformed; the associated value explains the expected shape.
        case invalid(String)

        public var isSavable: Bool {
            if case .invalid = self { return false }
            return true
        }
    }

    /// EIN: 9 digits, with or without the dash. Canonical form `XX-XXXXXXX`.
    public static func ein(_ input: String) -> Result {
        let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return .empty }
        guard let digits = digits(of: value, dashPositions: [2]), digits.count == 9 else {
            return .invalid("An EIN is 9 digits, like 12-3456789.")
        }
        return .valid("\(digits.prefix(2))-\(digits.dropFirst(2))")
    }

    /// ITIN: 9 digits starting with 9, with or without dashes. Canonical form
    /// `9XX-XX-XXXX`.
    public static func itin(_ input: String) -> Result {
        let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return .empty }
        guard
            let digits = digits(of: value, dashPositions: [3, 5]),
            digits.count == 9,
            digits.first == "9"
        else {
            return .invalid("An ITIN is 9 digits starting with 9, like 912-34-5678.")
        }
        let chars = Array(digits)
        return .valid("\(String(chars[0..<3]))-\(String(chars[3..<5]))-\(String(chars[5..<9]))")
    }

    public static func validate(_ input: String, type: String) -> Result {
        type == "itin" ? itin(input) : ein(input)
    }

    /// The digits of `value` when it is either all digits, or digits with a
    /// dash at exactly each of `dashPositions` (positions counted in digits).
    private static func digits(of value: String, dashPositions: [Int]) -> String? {
        if value.allSatisfy(\.isASCIIDigit) {
            return value
        }
        var digits = ""
        var dashesSeen: [Int] = []
        for character in value {
            if character.isASCIIDigit {
                digits.append(character)
            } else if character == "-" {
                dashesSeen.append(digits.count)
            } else {
                return nil
            }
        }
        return dashesSeen == dashPositions ? digits : nil
    }
}

private extension Character {
    var isASCIIDigit: Bool { ("0"..."9").contains(self) }
}

// MARK: - Application edit state (A2)

/// What the operator changed in the application sheet, relative to the
/// values it was opened with. Only changed fields are ever sent, and never as
/// JSON null (the server's strict schema rejects null; an empty string clears).
public struct ApplicationEditState: Equatable, Sendable {
    public let type: String
    public let originalStatus: String
    public let originalIdentifier: String?
    public let originalNotes: String?

    public var status: String
    public var identifier: String
    public var notes: String {
        didSet { notesEdited = true }
    }

    /// True once the operator touched the notes field. Notes are only sent
    /// when edited, so saving a status change can never wipe existing notes
    /// (an older list endpoint did not return them).
    public private(set) var notesEdited = false

    public init(application: ApplicationSummary, type: String) {
        self.type = type
        originalStatus = application.status
        originalIdentifier = type == "itin" ? application.itin : application.ein
        originalNotes = application.adminNotes
        status = application.status
        identifier = originalIdentifier ?? ""
        notes = application.adminNotes ?? ""
        notesEdited = false
    }

    /// Form 7004 orders: status and notes only (the PATCH route refuses ein).
    public var editsIdentifier: Bool {
        type == "ein" || type == "itin"
    }

    public var identifierValidation: IdentifierValidation.Result {
        guard editsIdentifier else { return .empty }
        return IdentifierValidation.validate(identifier, type: type)
    }

    public var changedFields: [String: JSONValue] {
        var fields: [String: JSONValue] = [:]
        if status != originalStatus {
            fields["status"] = .string(status)
        }

        let original = (originalIdentifier ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // Form 7004 orders never send an identifier (`.invalid` sends nothing).
        let validation: IdentifierValidation.Result = editsIdentifier ? identifierValidation : .invalid("")
        switch validation {
        case .empty:
            if !original.isEmpty {
                fields[type] = .string("")
            }
        case let .valid(formatted):
            let originalCanonical: String = switch IdentifierValidation.validate(original, type: type) {
            case let .valid(value): value
            case .empty, .invalid: original
            }
            if formatted != originalCanonical {
                fields[type] = .string(formatted)
            }
        case .invalid:
            break
        }

        if notesEdited {
            let edited = notes.trimmingCharacters(in: .whitespacesAndNewlines)
            let before = (originalNotes ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if edited != before {
                fields["adminNotes"] = .string(edited)
            }
        }
        return fields
    }

    public var hasChanges: Bool {
        !changedFields.isEmpty || !identifierValidation.isSavable
    }

    public var canSave: Bool {
        identifierValidation.isSavable && !changedFields.isEmpty
    }
}

// MARK: - Idempotency keys for side-effecting filing actions (E1)

/// One pending idempotency key per (filing, action). A key is created when the
/// operator confirms an action, reused for every retry of that same intent
/// (across view dismissal and app relaunch), and dropped only on confirmed
/// success, on a definitive rejection, or after 24 hours.
@MainActor
public final class PendingActionKeyStore: ObservableObject {
    public struct Entry: Codable, Sendable, Equatable {
        public let key: String
        public let createdAt: Date
        public let force: Bool?
        public let reason: String?
        /// The exact action payload of the first attempt (for a release, the
        /// PDF key the operator opened), so a retry resends the identical
        /// request (S1). nil for entries written by older builds.
        public let payload: [String: JSONValue]?

        public init(
            key: String,
            createdAt: Date,
            force: Bool? = nil,
            reason: String? = nil,
            payload: [String: JSONValue]? = nil
        ) {
            self.key = key
            self.createdAt = createdAt
            self.force = force
            self.reason = reason
            self.payload = payload
        }
    }

    public static let shared = PendingActionKeyStore()
    public static let lifetime: TimeInterval = 24 * 60 * 60

    @Published public private(set) var revision = 0

    private let defaults: UserDefaults
    private let storageKey: String
    private let now: () -> Date
    private let makeKey: () -> String

    public init(
        defaults: UserDefaults = .standard,
        storageKey: String = "AdminKit.pendingActionKeys.v1",
        now: @escaping () -> Date = Date.init,
        makeKey: @escaping () -> String = { UUID().uuidString }
    ) {
        self.defaults = defaults
        self.storageKey = storageKey
        self.now = now
        self.makeKey = makeKey
    }

    /// The live (non-expired) pending entry for this intent, if any.
    public func pending(filingID: String, action: String) -> Entry? {
        load()[Self.slot(filingID, action)]
    }

    /// Reuses the pending entry for this intent, or creates one. A pending
    /// entry means an earlier attempt's outcome is unknown, so its key (and its
    /// force/reason) must be sent again rather than a fresh request.
    @discardableResult
    public func begin(
        filingID: String,
        action: String,
        force: Bool? = nil,
        reason: String? = nil,
        payload: [String: JSONValue]? = nil
    ) -> Entry {
        if let existing = pending(filingID: filingID, action: action) {
            return existing
        }
        return startNewIntent(filingID: filingID, action: action, force: force, reason: reason, payload: payload)
    }

    /// Always mints a new key: for a new, explicitly re-confirmed intent (for
    /// example a forced re-fax after the server asked for a reason).
    @discardableResult
    public func startNewIntent(
        filingID: String,
        action: String,
        force: Bool? = nil,
        reason: String? = nil,
        payload: [String: JSONValue]? = nil
    ) -> Entry {
        var entries = load()
        let entry = Entry(key: makeKey(), createdAt: now(), force: force, reason: reason, payload: payload)
        entries[Self.slot(filingID, action)] = entry
        save(entries)
        return entry
    }

    public func clear(filingID: String, action: String) {
        var entries = load()
        guard entries.removeValue(forKey: Self.slot(filingID, action)) != nil else { return }
        save(entries)
    }

    /// Clears the key for an attempt that used `key`, but only if it is still
    /// the pending key (a newer intent's key must not be dropped).
    public func clear(filingID: String, action: String, ifKey key: String) {
        guard pending(filingID: filingID, action: action)?.key == key else { return }
        clear(filingID: filingID, action: action)
    }

    /// True when a failed attempt must drop its key: the server definitively
    /// refused the request (4xx other than auth, throttling and
    /// "already in progress"). Transport errors, 5xx, 401 and undecodable 2xx
    /// leave the outcome unknown, so the key is kept for a safe retry.
    public nonisolated static func isDefinitiveRejection(_ error: Error) -> Bool {
        guard let apiError = error as? APIError else { return false }
        switch apiError {
        case .notFound:
            return true
        case let .server(code, _, status):
            guard (400..<500).contains(status) else { return false }
            if [401, 408, 425, 429].contains(status) { return false }
            return code != "operation_in_progress"
        case .unauthorized, .transport, .decoding:
            return false
        }
    }

    private static func slot(_ filingID: String, _ action: String) -> String {
        "\(filingID)|\(action)"
    }

    private func load() -> [String: Entry] {
        guard
            let data = defaults.data(forKey: storageKey),
            let entries = try? JSONDecoder().decode([String: Entry].self, from: data)
        else {
            return [:]
        }
        let cutoff = now().addingTimeInterval(-Self.lifetime)
        let live = entries.filter { $0.value.createdAt > cutoff }
        if live.count != entries.count {
            save(live)
        }
        return live
    }

    private func save(_ entries: [String: Entry]) {
        if entries.isEmpty {
            defaults.removeObject(forKey: storageKey)
        } else if let data = try? JSONEncoder().encode(entries) {
            defaults.set(data, forKey: storageKey)
        }
        revision += 1
    }
}

// MARK: - Failure outcome wording (N1)

public enum ActionOutcome {
    /// True only when nothing tells us whether the action ran: the request
    /// may or may not have reached the server (network error, timeout), the
    /// server failed without saying why (5xx with no server error code),
    /// the same operation is still running (`operation_in_progress`), or a
    /// 2xx reply could not be read. A server error code on any other failure
    /// (for example `fax_submit_rejected`, `receipt_unavailable`) states what
    /// happened, so "the outcome is unknown" must not be appended to it.
    public static func isUnknown(_ error: Error) -> Bool {
        guard let apiError = error as? APIError else { return true }
        switch apiError {
        case .transport, .decoding:
            return true
        case .unauthorized, .notFound:
            return false
        case let .server(code, _, status):
            if code == "operation_in_progress" { return true }
            return status >= 500 && code.hasPrefix("http_")
        }
    }

    public static let unknownOutcomeSentence =
        "The outcome is unknown; retrying sends the same request, so it cannot run twice."
}

// MARK: - Customer message after an unknown outcome (S3)

/// `POST /filings/[id]/messages` has no idempotency key. When sending fails
/// without a definite answer, the filing is reloaded and the thread decides
/// whether the message went out.
public enum MessageSendRecovery {
    public enum Resolution: Sendable, Equatable {
        /// The thread now holds this message: treat it as sent.
        case sent
        /// It cannot be confirmed: keep the draft and warn before a resend.
        case mayHaveBeenSent
    }

    public static let mayHaveBeenSentMessage =
        "This message may already have been sent — check the thread before sending again."

    /// Timeout, network loss, 5xx, or an unreadable 2xx: the server may have
    /// stored (and emailed) the message.
    public static func isOutcomeUnknown(_ error: Error) -> Bool {
        guard let apiError = error as? APIError else { return true }
        switch apiError {
        case .transport, .decoding:
            return true
        case .unauthorized, .notFound:
            return false
        case let .server(_, _, status):
            return status >= 500
        }
    }

    /// Sent when the newest admin-authored message in the reloaded thread
    /// was not there before this attempt and its body equals the draft
    /// (both trimmed).
    public static func resolve(
        draft: String,
        reloadedMessages: [FilingMessage],
        knownMessageIDs: Set<String>
    ) -> Resolution {
        let trimmedDraft = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard
            !trimmedDraft.isEmpty,
            let newest = reloadedMessages.filter(\.fromAdmin).max(by: { $0.createdAt < $1.createdAt }),
            !knownMessageIDs.contains(newest.id),
            newest.body.trimmingCharacters(in: .whitespacesAndNewlines) == trimmedDraft
        else { return .mayHaveBeenSent }
        return .sent
    }
}

// MARK: - Message drafts (B4)

/// Unsent customer-message drafts, keyed by filing id. Memory only: customer
/// conversation text is never written to disk. Owned by `AuthManager`, so a
/// draft survives leaving the filing and a session-expired re-login in the
/// same process; an explicit sign-out clears it.
@MainActor
public final class MessageDraftStore {
    private var drafts: [String: String] = [:]

    public init() {}

    public func draft(for filingID: String) -> String {
        drafts[filingID] ?? ""
    }

    public func setDraft(_ text: String, for filingID: String) {
        if text.isEmpty {
            drafts.removeValue(forKey: filingID)
        } else {
            drafts[filingID] = text
        }
    }

    public func clear(filingID: String) {
        drafts.removeValue(forKey: filingID)
    }

    public func removeAll() {
        drafts.removeAll()
    }
}

// MARK: - Time budget

enum TimeBudget {
    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<Void, Never>?

        init(_ continuation: CheckedContinuation<Void, Never>) {
            self.continuation = continuation
        }

        func resume() {
            let pending: CheckedContinuation<Void, Never>? = lock.withLock {
                defer { continuation = nil }
                return continuation
            }
            pending?.resume()
        }
    }

    /// Runs `work`, returning when it finishes or when `budget` elapses,
    /// whichever comes first. On timeout the work is cancelled and abandoned;
    /// the caller is never held longer than the budget.
    static func run(
        _ budget: Duration,
        _ work: @escaping @Sendable () async -> Void
    ) async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let once = Once(continuation)
            let workTask = Task {
                await work()
                once.resume()
            }
            Task {
                try? await Task.sleep(for: budget)
                workTask.cancel()
                once.resume()
            }
        }
    }
}
