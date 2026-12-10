import Foundation

// Models for the Inbox (website questions + received faxes) and the review
// queue. Every key except the row id and its timestamp is decoded leniently:
// a renamed or missing key degrades one line, never the whole screen.

private extension KeyedDecodingContainer {
    func lenient<T: Decodable>(_ type: T.Type, _ key: Key) -> T? {
        (try? decodeIfPresent(type, forKey: key)) ?? nil
    }

    /// An array whose undecodable elements are dropped.
    func lossyArray<T: Decodable>(_ type: T.Type, _ key: Key) -> [T] {
        let wrapped = (try? decodeIfPresent([LossyElement<T>].self, forKey: key)) ?? nil
        return (wrapped ?? []).compactMap(\.value)
    }
}

private struct LossyElement<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws {
        value = try? T(from: decoder)
    }
}

// MARK: - Filters

/// `filter` of GET /api/admin/v1/questions (QUESTION_VIEWS in
/// src/lib/admin/websiteQuestions.ts). "open" is the web "To answer" tab.
public enum QuestionFilter: String, CaseIterable, Sendable, Identifiable {
    case open
    case answered
    case archived
    case all

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .open: "Open"
        case .answered: "Answered"
        case .archived: "Archived"
        case .all: "All"
        }
    }

    /// Whether a question in this state belongs in the filtered list
    /// (mirrors the server's where clauses).
    public func matches(answered: Bool, archived: Bool) -> Bool {
        switch self {
        case .open: !answered && !archived
        case .answered: answered && !archived
        case .archived: archived
        case .all: true
        }
    }
}

/// `filter` of GET /api/admin/v1/faxes (faxViewWhere in src/lib/admin/faxInbox.ts).
public enum FaxFilter: String, CaseIterable, Sendable, Identifiable {
    case unread
    case all
    case archived

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .unread: "Unread"
        case .all: "All"
        case .archived: "Archived"
        }
    }

    public func matches(unread: Bool, archived: Bool) -> Bool {
        switch self {
        case .unread: unread && !archived
        case .all: true
        case .archived: archived
        }
    }
}

// MARK: - Website questions

/// One row of GET /api/admin/v1/questions (src/app/api/admin/v1/questions/route.ts).
public struct WebsiteQuestionSummary: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let createdAt: Date
    public let name: String?
    public let email: String
    public let topic: String?
    public let preview: String
    public let unread: Bool
    public let answered: Bool
    public let archived: Bool
    public let readAt: Date?
    public let repliedAt: Date?
    public let archivedAt: Date?
    public let staffReplyCount: Int
    public let paidOrders: Int
    public let draftOrders: Int

    public init(
        id: String,
        createdAt: Date,
        name: String? = nil,
        email: String,
        topic: String? = nil,
        preview: String,
        unread: Bool,
        answered: Bool,
        archived: Bool,
        readAt: Date? = nil,
        repliedAt: Date? = nil,
        archivedAt: Date? = nil,
        staffReplyCount: Int = 0,
        paidOrders: Int = 0,
        draftOrders: Int = 0
    ) {
        self.id = id
        self.createdAt = createdAt
        self.name = name
        self.email = email
        self.topic = topic
        self.preview = preview
        self.unread = unread
        self.answered = answered
        self.archived = archived
        self.readAt = readAt
        self.repliedAt = repliedAt
        self.archivedAt = archivedAt
        self.staffReplyCount = staffReplyCount
        self.paidOrders = paidOrders
        self.draftOrders = draftOrders
    }

    private enum CodingKeys: String, CodingKey {
        case id, createdAt, name, email, topic, preview, unread, answered, archived
        case readAt, repliedAt, archivedAt, staffReplyCount, paidOrders, draftOrders
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        name = c.lenient(String.self, .name)
        email = c.lenient(String.self, .email) ?? ""
        topic = c.lenient(String.self, .topic)
        preview = c.lenient(String.self, .preview) ?? ""
        readAt = c.lenient(Date.self, .readAt)
        repliedAt = c.lenient(Date.self, .repliedAt)
        archivedAt = c.lenient(Date.self, .archivedAt)
        unread = c.lenient(Bool.self, .unread) ?? (readAt == nil)
        answered = c.lenient(Bool.self, .answered) ?? (repliedAt != nil)
        archived = c.lenient(Bool.self, .archived) ?? (archivedAt != nil)
        staffReplyCount = c.lenient(Int.self, .staffReplyCount) ?? 0
        paidOrders = c.lenient(Int.self, .paidOrders) ?? 0
        draftOrders = c.lenient(Int.self, .draftOrders) ?? 0
    }

    /// The visitor's name, or their email when they gave none.
    public var displayName: String {
        let trimmed = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        return email.isEmpty ? "Website visitor" : email
    }

    /// The row after a detail reload or a state change: state from the
    /// detail, list-only counts kept (replies recounted from the thread).
    public func merging(_ detail: WebsiteQuestionDetail) -> WebsiteQuestionSummary {
        WebsiteQuestionSummary(
            id: id,
            createdAt: detail.createdAt,
            name: detail.name,
            email: detail.email.isEmpty ? email : detail.email,
            topic: detail.topic,
            preview: preview,
            unread: detail.unread,
            answered: detail.answered,
            archived: detail.archived,
            readAt: detail.readAt,
            repliedAt: detail.repliedAt,
            archivedAt: detail.archivedAt,
            staffReplyCount: detail.repliesKnown
                ? detail.replies.filter { !$0.fromVisitor }.count
                : staffReplyCount,
            paidOrders: paidOrders,
            draftOrders: draftOrders
        )
    }
}

/// `replies[]` of the question detail (v1QuestionReply).
public struct QuestionReply: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let createdAt: Date
    public let body: String
    public let fromVisitor: Bool
    public let source: String?
    public let sentBy: String?

    public init(id: String, createdAt: Date, body: String, fromVisitor: Bool, source: String? = nil, sentBy: String? = nil) {
        self.id = id
        self.createdAt = createdAt
        self.body = body
        self.fromVisitor = fromVisitor
        self.source = source
        self.sentBy = sentBy
    }

    private enum CodingKeys: String, CodingKey {
        case id, createdAt, body, fromVisitor, source, sentBy
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        body = c.lenient(String.self, .body) ?? ""
        fromVisitor = c.lenient(Bool.self, .fromVisitor) ?? false
        source = c.lenient(String.self, .source)
        sentBy = c.lenient(String.self, .sentBy)
    }
}

/// `orders[]` of the question detail: the visitor's filings (newest 5).
public struct QuestionOrder: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let llcName: String?
    public let taxYears: [Int]
    public let status: String
    public let paid: Bool
    public let createdAt: Date?
    public let startedAfterQuestion: Bool

    public init(
        id: String,
        llcName: String?,
        taxYears: [Int],
        status: String,
        paid: Bool,
        createdAt: Date?,
        startedAfterQuestion: Bool
    ) {
        self.id = id
        self.llcName = llcName
        self.taxYears = taxYears
        self.status = status
        self.paid = paid
        self.createdAt = createdAt
        self.startedAfterQuestion = startedAfterQuestion
    }

    private enum CodingKeys: String, CodingKey {
        case id, llcName, taxYears, status, paid, createdAt, startedAfterQuestion
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        llcName = c.lenient(String.self, .llcName)
        taxYears = c.lenient([Int].self, .taxYears) ?? []
        status = c.lenient(String.self, .status) ?? "UNKNOWN"
        paid = c.lenient(Bool.self, .paid) ?? false
        createdAt = c.lenient(Date.self, .createdAt)
        startedAfterQuestion = c.lenient(Bool.self, .startedAfterQuestion) ?? false
    }
}

/// `earlierQuestions[]` of the question detail (same email, newest 5).
public struct EarlierQuestion: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let createdAt: Date?
    public let preview: String

    public init(id: String, createdAt: Date?, preview: String) {
        self.id = id
        self.createdAt = createdAt
        self.preview = preview
    }

    private enum CodingKeys: String, CodingKey {
        case id, createdAt, preview
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        createdAt = c.lenient(Date.self, .createdAt)
        preview = c.lenient(String.self, .preview) ?? ""
    }
}

/// `question` of GET/PATCH /api/admin/v1/questions/[id]
/// (loadV1QuestionDetail in src/lib/admin/websiteQuestionActions.ts).
public struct WebsiteQuestionDetail: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let createdAt: Date
    public let name: String?
    public let email: String
    public let topic: String?
    public let pageUrl: String?
    public let message: String
    public let unread: Bool
    public let answered: Bool
    public let archived: Bool
    public let readAt: Date?
    public let repliedAt: Date?
    public let archivedAt: Date?
    public let replies: [QuestionReply]
    /// False when the server did not send `replies` at all.
    public let repliesKnown: Bool
    public let hasAccount: Bool?
    public let orders: [QuestionOrder]
    public let earlierQuestions: [EarlierQuestion]

    public init(
        id: String,
        createdAt: Date,
        name: String? = nil,
        email: String,
        topic: String? = nil,
        pageUrl: String? = nil,
        message: String,
        unread: Bool,
        answered: Bool,
        archived: Bool,
        readAt: Date? = nil,
        repliedAt: Date? = nil,
        archivedAt: Date? = nil,
        replies: [QuestionReply] = [],
        hasAccount: Bool? = nil,
        orders: [QuestionOrder] = [],
        earlierQuestions: [EarlierQuestion] = []
    ) {
        self.id = id
        self.createdAt = createdAt
        self.name = name
        self.email = email
        self.topic = topic
        self.pageUrl = pageUrl
        self.message = message
        self.unread = unread
        self.answered = answered
        self.archived = archived
        self.readAt = readAt
        self.repliedAt = repliedAt
        self.archivedAt = archivedAt
        self.replies = replies
        self.repliesKnown = true
        self.hasAccount = hasAccount
        self.orders = orders
        self.earlierQuestions = earlierQuestions
    }

    private enum CodingKeys: String, CodingKey {
        case id, createdAt, name, email, topic, pageUrl, message, unread, answered, archived
        case readAt, repliedAt, archivedAt, replies, hasAccount, orders, earlierQuestions
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        name = c.lenient(String.self, .name)
        email = c.lenient(String.self, .email) ?? ""
        topic = c.lenient(String.self, .topic)
        pageUrl = c.lenient(String.self, .pageUrl)
        message = c.lenient(String.self, .message) ?? ""
        readAt = c.lenient(Date.self, .readAt)
        repliedAt = c.lenient(Date.self, .repliedAt)
        archivedAt = c.lenient(Date.self, .archivedAt)
        unread = c.lenient(Bool.self, .unread) ?? (readAt == nil)
        answered = c.lenient(Bool.self, .answered) ?? (repliedAt != nil)
        archived = c.lenient(Bool.self, .archived) ?? (archivedAt != nil)
        replies = c.lossyArray(QuestionReply.self, .replies)
        repliesKnown = c.contains(.replies)
        hasAccount = c.lenient(Bool.self, .hasAccount)
        orders = c.lossyArray(QuestionOrder.self, .orders)
        earlierQuestions = c.lossyArray(EarlierQuestion.self, .earlierQuestions)
    }

    public var displayName: String {
        let trimmed = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        return email.isEmpty ? "Website visitor" : email
    }
}

/// POST /api/admin/v1/questions/[id]/reply: `{ ...V1QuestionReplyResult, replayed }`.
public struct QuestionReplyResult: Decodable, Sendable, Equatable {
    public let questionId: String?
    public let repliedAt: Date?
    /// false: the email WAS sent but saving it failed. Never re-send.
    public let recorded: Bool
    public let reply: QuestionReply?
    /// true: this key already completed earlier; nothing new was emailed.
    public let replayed: Bool

    public init(questionId: String?, repliedAt: Date?, recorded: Bool, reply: QuestionReply?, replayed: Bool) {
        self.questionId = questionId
        self.repliedAt = repliedAt
        self.recorded = recorded
        self.reply = reply
        self.replayed = replayed
    }

    private enum CodingKeys: String, CodingKey {
        case questionId, repliedAt, recorded, reply, replayed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        questionId = c.lenient(String.self, .questionId)
        repliedAt = c.lenient(Date.self, .repliedAt)
        // A 2xx without the flag still means the email went out.
        recorded = c.lenient(Bool.self, .recorded) ?? true
        reply = c.lenient(QuestionReply.self, .reply)
        replayed = c.lenient(Bool.self, .replayed) ?? false
    }
}

/// Reply limits (MAX_QUESTION_REPLY in websiteQuestionActions.ts). The server
/// trims, then measures in UTF-16 code units (JavaScript `length`).
public enum QuestionReplyRules {
    public static let maximumLength = 10_000

    public static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func length(_ text: String) -> Int {
        trimmed(text).utf16.count
    }

    public static func isSendable(_ text: String) -> Bool {
        let count = length(text)
        return count > 0 && count <= maximumLength
    }
}

// MARK: - Received faxes

/// A fax's current link, and a link-search result (FaxLinkSearchResult /
/// currentFaxLink in src/lib/admin/faxInbox.ts).
public struct FaxLink: Decodable, Sendable, Identifiable, Equatable, Hashable {
    /// "filing", "ein" or "itin".
    public let type: String
    public let targetID: String
    public let label: String
    public let sublabel: String

    public var id: String { "\(type):\(targetID)" }

    public init(type: String, id: String, label: String, sublabel: String) {
        self.type = type
        targetID = id
        self.label = label
        self.sublabel = sublabel
    }

    private enum CodingKeys: String, CodingKey {
        case type, id, label, sublabel
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        type = try c.decode(String.self, forKey: .type)
        targetID = try c.decode(String.self, forKey: .id)
        label = c.lenient(String.self, .label) ?? ""
        sublabel = c.lenient(String.self, .sublabel) ?? ""
    }

    public var target: FaxLinkTarget { FaxLinkTarget(type: type, id: targetID) }

    public var typeTitle: String {
        switch type {
        case "filing": "Form 5472"
        case "ein": "EIN application"
        case "itin": "ITIN application"
        default: type.uppercased()
        }
    }
}

/// The `target` of PATCH /faxes/[id] `{ action: "link" }`.
public struct FaxLinkTarget: Sendable, Equatable, Hashable {
    public let type: String
    public let id: String

    public init(type: String, id: String) {
        self.type = type
        self.id = id
    }
}

/// A row of GET /api/admin/v1/faxes (v1FaxRow) and, with the detail-only
/// keys filled, `fax` of GET/PATCH /faxes/[id] (v1FaxDetail).
public struct ReceivedFax: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let receivedAt: Date
    public let fromNumber: String?
    public let fromDisplay: String
    public let toNumber: String?
    public let pageCount: Int?
    public let unread: Bool
    public let archived: Bool
    public let readAt: Date?
    public let archivedAt: Date?
    public let note: String?
    public let hasPdf: Bool
    public let downloadFailed: Bool
    /// "app", "web_only" or "none".
    public let pdfAccess: String
    public let link: FaxLink?
    // Detail only.
    public let telnyxFaxId: String?
    public let downloadError: String?
    public let pdfBytes: Int?
    public let createdAt: Date?

    public init(
        id: String,
        receivedAt: Date,
        fromNumber: String? = nil,
        fromDisplay: String,
        toNumber: String? = nil,
        pageCount: Int? = nil,
        unread: Bool,
        archived: Bool,
        readAt: Date? = nil,
        archivedAt: Date? = nil,
        note: String? = nil,
        hasPdf: Bool,
        downloadFailed: Bool = false,
        pdfAccess: String,
        link: FaxLink? = nil,
        telnyxFaxId: String? = nil,
        downloadError: String? = nil,
        pdfBytes: Int? = nil,
        createdAt: Date? = nil
    ) {
        self.id = id
        self.receivedAt = receivedAt
        self.fromNumber = fromNumber
        self.fromDisplay = fromDisplay
        self.toNumber = toNumber
        self.pageCount = pageCount
        self.unread = unread
        self.archived = archived
        self.readAt = readAt
        self.archivedAt = archivedAt
        self.note = note
        self.hasPdf = hasPdf
        self.downloadFailed = downloadFailed
        self.pdfAccess = pdfAccess
        self.link = link
        self.telnyxFaxId = telnyxFaxId
        self.downloadError = downloadError
        self.pdfBytes = pdfBytes
        self.createdAt = createdAt
    }

    private enum CodingKeys: String, CodingKey {
        case id, receivedAt, fromNumber, fromDisplay, toNumber, pageCount, unread, archived
        case readAt, archivedAt, note, hasPdf, downloadFailed, pdfAccess, link
        case telnyxFaxId, downloadError, pdfBytes, createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        receivedAt = try c.decode(Date.self, forKey: .receivedAt)
        fromNumber = c.lenient(String.self, .fromNumber)
        fromDisplay = c.lenient(String.self, .fromDisplay) ?? fromNumber ?? "Unknown sender"
        toNumber = c.lenient(String.self, .toNumber)
        pageCount = c.lenient(Int.self, .pageCount)
        readAt = c.lenient(Date.self, .readAt)
        archivedAt = c.lenient(Date.self, .archivedAt)
        unread = c.lenient(Bool.self, .unread) ?? (readAt == nil)
        archived = c.lenient(Bool.self, .archived) ?? (archivedAt != nil)
        note = c.lenient(String.self, .note)
        hasPdf = c.lenient(Bool.self, .hasPdf) ?? false
        downloadFailed = c.lenient(Bool.self, .downloadFailed) ?? false
        pdfAccess = c.lenient(String.self, .pdfAccess) ?? (hasPdf ? "app" : "none")
        link = c.lenient(FaxLink.self, .link)
        telnyxFaxId = c.lenient(String.self, .telnyxFaxId)
        downloadError = c.lenient(String.self, .downloadError)
        pdfBytes = c.lenient(Int.self, .pdfBytes)
        createdAt = c.lenient(Date.self, .createdAt)
    }

    /// Why "Open PDF" is unavailable (nil = it opens in the app).
    public var pdfUnavailableReason: String? {
        switch pdfAccess {
        case "app":
            return nil
        case "web_only":
            return "This fax is linked to an order with the owner's SSN on file, so it opens only on the admin website."
        default:
            return downloadFailed
                ? "The fax PDF could not be downloaded from the fax provider. Retry it on the admin website."
                : "No PDF is on file for this fax."
        }
    }
}

/// The fax note limit (applyFaxAction: trimmed, then JavaScript `length`).
public enum FaxNoteRules {
    public static let maximumLength = 1_000

    public static func length(_ text: String) -> Int {
        text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count
    }

    public static func isValid(_ text: String) -> Bool {
        length(text) <= maximumLength
    }
}

// MARK: - Review queue (GET /filings?queue=1)

/// The queue-only keys of a review-queue row (v1QueueFields in
/// src/lib/admin/v1Queue.ts). nil on a normal list row.
public struct FilingQueueFields: Sendable, Equatable {
    /// "staff", "client" or "other".
    public let groupKey: String
    public let groupLabel: String
    public let groupHint: String?
    public let dueAt: Date?
    public let dueLabel: String?
    public let overdue: Bool
    public let showDue: Bool
    public let notReleased: Bool
    public let expressChip: Bool

    public init(
        groupKey: String,
        groupLabel: String,
        groupHint: String? = nil,
        dueAt: Date? = nil,
        dueLabel: String? = nil,
        overdue: Bool = false,
        showDue: Bool = false,
        notReleased: Bool = false,
        expressChip: Bool = false
    ) {
        self.groupKey = groupKey
        self.groupLabel = groupLabel
        self.groupHint = groupHint
        self.dueAt = dueAt
        self.dueLabel = dueLabel
        self.overdue = overdue
        self.showDue = showDue
        self.notReleased = notReleased
        self.expressChip = expressChip
    }

    private struct Group: Decodable {
        let key: String?
        let label: String?
        let hint: String?
    }

    enum CodingKeys: String, CodingKey {
        case queueGroup, dueAt, dueLabel, overdue, showDue, notReleased, expressChip
    }

    /// nil when the row has no `queueGroup` (a normal list row, or a server
    /// that ignored `queue=1`).
    static func decode(from decoder: Decoder) -> FilingQueueFields? {
        guard
            let c = try? decoder.container(keyedBy: CodingKeys.self),
            let group = c.lenient(Group.self, .queueGroup)
        else { return nil }
        let key = group.key ?? "other"
        return FilingQueueFields(
            groupKey: key,
            groupLabel: group.label ?? key.capitalized,
            groupHint: group.hint,
            dueAt: c.lenient(Date.self, .dueAt),
            dueLabel: c.lenient(String.self, .dueLabel),
            overdue: c.lenient(Bool.self, .overdue) ?? false,
            showDue: c.lenient(Bool.self, .showDue) ?? false,
            notReleased: c.lenient(Bool.self, .notReleased) ?? false,
            expressChip: c.lenient(Bool.self, .expressChip) ?? false
        )
    }
}

/// One header group of the review queue, in server order.
public struct FilingQueueSection: Identifiable, Sendable {
    public let id: String
    public let label: String
    public let hint: String?
    public let items: [FilingSummary]
}

public enum FilingQueueGrouping {
    /// Groups rows by `queueGroup.label` in order of first appearance; rows
    /// keep the server's order inside each group. Rows without queue keys
    /// form one unlabelled group.
    public static func sections(for items: [FilingSummary]) -> [FilingQueueSection] {
        var order: [String] = []
        var grouped: [String: [FilingSummary]] = [:]
        var hints: [String: String?] = [:]
        for item in items {
            let label = item.queue?.groupLabel ?? ""
            if grouped[label] == nil {
                order.append(label)
                grouped[label] = []
                hints.updateValue(item.queue?.groupHint, forKey: label)
            }
            grouped[label]?.append(item)
        }
        return order.map { label in
            FilingQueueSection(
                id: label.isEmpty ? "_ungrouped" : label,
                label: label,
                hint: hints[label] ?? nil,
                items: grouped[label] ?? []
            )
        }
    }

    /// Group headers are shown only when more than one group is present.
    public static func showsGroups(for items: [FilingSummary]) -> Bool {
        sections(for: items).count > 1
    }
}
