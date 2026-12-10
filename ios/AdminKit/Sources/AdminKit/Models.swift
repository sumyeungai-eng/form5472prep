import Foundation

public struct AdminProfile: Codable, Sendable {
    public let adminId: String?
    public let email: String?
    public let via: String

    public init(adminId: String?, email: String?, via: String) {
        self.adminId = adminId
        self.email = email
        self.via = via
    }
}

public struct PeriodComparison: Codable, Sendable {
    public let period: Int
    public let previousPeriod: Int
    public let changePct: Double

    public init(period: Int, previousPeriod: Int, changePct: Double) {
        self.period = period
        self.previousPeriod = previousPeriod
        self.changePct = changePct
    }
}

public struct FilingStatusCount: Codable, Sendable {
    public let status: String
    public let count: Int

    public init(status: String, count: Int) {
        self.status = status
        self.count = count
    }
}

public struct ApplicationQueue: Codable, Sendable {
    public let ein: [String: Int]
    public let itin: [String: Int]
    /// Form 7004 (extension) orders by status. Additive key
    /// (src/lib/admin/reporting.ts); nil on an older server.
    public let extensionQueue: [String: Int]?

    public init(ein: [String: Int], itin: [String: Int], extensionQueue: [String: Int]? = nil) {
        self.ein = ein
        self.itin = itin
        self.extensionQueue = extensionQueue
    }

    private enum CodingKeys: String, CodingKey {
        case ein, itin
        case extensionQueue = "extension"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        ein = try container.decode([String: Int].self, forKey: .ein)
        itin = try container.decode([String: Int].self, forKey: .itin)
        extensionQueue = try? container.decodeIfPresent([String: Int].self, forKey: .extensionQueue)
    }
}

public struct AttentionItem: Codable, Sendable, Identifiable {
    /// One filing can need attention for several reasons (reporting.ts adds one
    /// item per kind), so the filing id alone is not unique.
    public var id: String { "\(kind):\(filingId)" }
    public let kind: String
    public let filingId: String
    public let llcName: String?
    public let ageHours: Double

    public init(kind: String, filingId: String, llcName: String?, ageHours: Double) {
        self.kind = kind
        self.filingId = filingId
        self.llcName = llcName
        self.ageHours = ageHours
    }
}

public struct DashboardSummary: Codable, Sendable {
    public let revenueCents: PeriodComparison
    public let orders: PeriodComparison
    public let filingsByStatus: [FilingStatusCount]
    public let applicationQueue: ApplicationQueue
    public let needsAttention: [AttentionItem]

    public init(
        revenueCents: PeriodComparison,
        orders: PeriodComparison,
        filingsByStatus: [FilingStatusCount],
        applicationQueue: ApplicationQueue,
        needsAttention: [AttentionItem]
    ) {
        self.revenueCents = revenueCents
        self.orders = orders
        self.filingsByStatus = filingsByStatus
        self.applicationQueue = applicationQueue
        self.needsAttention = needsAttention
    }
}

public struct FilingSummary: Codable, Sendable, Identifiable {
    public let id: String
    public let llcName: String?
    public let status: String
    public let taxYears: [Int]
    public let amountPaid: Int
    public let updatedAt: Date
    public let customerEmail: String?
    // Additive keys (src/app/api/admin/v1/filings/route.ts). All optional: an
    // older server omits them.
    public let tier: String?
    public let paidAt: Date?
    public let reviewApprovedAt: Date?
    public let inReview: Bool?
    /// True when the server sent the `reviewApprovedAt` key at all. Without it
    /// a nil `reviewApprovedAt` means "unknown", not "not released".
    public let releaseInfoKnown: Bool
    /// Review-queue keys (`GET /filings?queue=1`); nil on a normal list row.
    public let queue: FilingQueueFields?

    public init(
        id: String,
        llcName: String?,
        status: String,
        taxYears: [Int],
        amountPaid: Int,
        updatedAt: Date,
        customerEmail: String?,
        tier: String? = nil,
        paidAt: Date? = nil,
        reviewApprovedAt: Date? = nil,
        inReview: Bool? = nil,
        releaseInfoKnown: Bool = false,
        queue: FilingQueueFields? = nil
    ) {
        self.id = id
        self.llcName = llcName
        self.status = status
        self.taxYears = taxYears
        self.amountPaid = amountPaid
        self.updatedAt = updatedAt
        self.customerEmail = customerEmail
        self.tier = tier
        self.paidAt = paidAt
        self.reviewApprovedAt = reviewApprovedAt
        self.inReview = inReview
        self.releaseInfoKnown = releaseInfoKnown
        self.queue = queue
    }

    private enum CodingKeys: String, CodingKey {
        case id, llcName, status, taxYears, amountPaid, updatedAt, customerEmail
        case tier, paidAt, reviewApprovedAt, inReview
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        llcName = try container.decodeIfPresent(String.self, forKey: .llcName)
        status = try container.decode(String.self, forKey: .status)
        taxYears = try container.decode([Int].self, forKey: .taxYears)
        amountPaid = try container.decode(Int.self, forKey: .amountPaid)
        updatedAt = try container.decode(Date.self, forKey: .updatedAt)
        customerEmail = try container.decodeIfPresent(String.self, forKey: .customerEmail)
        tier = try? container.decodeIfPresent(String.self, forKey: .tier)
        paidAt = try? container.decodeIfPresent(Date.self, forKey: .paidAt)
        reviewApprovedAt = try? container.decodeIfPresent(Date.self, forKey: .reviewApprovedAt)
        inReview = try? container.decodeIfPresent(Bool.self, forKey: .inReview)
        releaseInfoKnown = container.contains(.reviewApprovedAt)
        queue = FilingQueueFields.decode(from: decoder)
    }
}
