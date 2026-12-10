import Foundation

public enum JSONValue: Codable, Sendable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Unsupported JSON value"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null:
            try container.encodeNil()
        case let .bool(value):
            try container.encode(value)
        case let .number(value):
            try container.encode(value)
        case let .string(value):
            try container.encode(value)
        case let .array(value):
            try container.encode(value)
        case let .object(value):
            try container.encode(value)
        }
    }

    public var displayString: String {
        switch self {
        case .null:
            return "null"
        case let .bool(value):
            return value ? "true" : "false"
        case let .number(value):
            return value.rounded() == value ? String(Int(value)) : String(value)
        case let .string(value):
            let escaped = value
                .replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "\"", with: "\\\"")
                .replacingOccurrences(of: "\n", with: "\\n")
            return "\"\(escaped)\""
        case let .array(values):
            return "[\(values.map(\.displayString).joined(separator: ", "))]"
        case let .object(values):
            let pairs = values.keys.sorted().map { key in
                "\"\(key)\": \(values[key]?.displayString ?? "null")"
            }
            return "{\(pairs.joined(separator: ", "))}"
        }
    }
}

public struct FilingDetail: Codable, Sendable {
    public let filing: FilingRecord
    public let messages: [FilingMessage]
    public let changeLog: [FilingChange]

    public init(filing: FilingRecord, messages: [FilingMessage], changeLog: [FilingChange]) {
        self.filing = filing
        self.messages = messages
        self.changeLog = changeLog
    }
}

public struct FilingRecord: Codable, Sendable, Identifiable {
    public let id: String
    public let status: String
    public let tier: String
    public let amountPaid: Int
    public let llcName: String?
    public let llcEin: String?
    public let llcAddress: String?
    public let llcCity: String?
    public let llcState: String?
    public let llcZip: String?
    public let llcCountry: String
    public let llcDateIncorporated: Date?
    public let llcBusinessActivity: String?
    public let llcBusinessCode: String?
    public let ownerName: String?
    public let ownerAddress: String?
    public let ownerCountryCitizenship: String?
    public let ownerCountryTaxResidence: String?
    public let ownerCountryBusiness: String?
    public let ownerFtin: String?
    public let ownerItin: String?
    public let ownerReferenceId: String?
    public let taxYears: [Int]
    public let isDiirsp: Bool
    public let reasonableCauseNarrative: String?
    public let faxService: Bool
    public let faxStatus: String?
    public let faxedAt: Date?
    public let signedAt: Date?
    public let validationStatus: String?
    public let validationCheckedAt: Date?
    public let createdAt: Date
    public let updatedAt: Date
    public let partnerId: String?
    public let user: FilingUser?
    public let yearData: [FilingYearData]
    public let hasGeneratedPdf: Bool?
    public let hasSignedPdf: Bool?
    public let hasFaxedPdf: Bool?
    public let hasCustomerSignature: Bool?
    // Additive keys (src/app/api/admin/v1/filings/[id]/route.ts). All optional and
    // decoded leniently: an older or newer server never fails the screen.
    /// Masked exactly as the server sends it (display only; never copied or shared).
    public let llcFormationState: String?
    public let generatedPdfKey: String?
    public let ownerSsnMasked: String?
    public let ownerSsnSubmittedAt: Date?
    public let ownerSsnRequestedAt: Date?
    public let reviewApprovedAt: Date?
    public let inReview: Bool?
    public let released: Bool?
    public let pdfAccess: String?
    public let preflight: FilingPreflight?
    /// An IRS fax transmission receipt is on file (`pdf?kind=receipt`).
    /// nil on an older server.
    public let hasFaxReceipt: Bool?

    public init(
        id: String,
        status: String,
        tier: String,
        amountPaid: Int,
        llcName: String?,
        llcEin: String?,
        llcAddress: String?,
        llcCity: String?,
        llcState: String?,
        llcZip: String?,
        llcCountry: String,
        llcDateIncorporated: Date?,
        llcBusinessActivity: String?,
        llcBusinessCode: String?,
        ownerName: String?,
        ownerAddress: String?,
        ownerCountryCitizenship: String?,
        ownerCountryTaxResidence: String?,
        ownerCountryBusiness: String?,
        ownerFtin: String?,
        ownerItin: String?,
        ownerReferenceId: String?,
        taxYears: [Int],
        isDiirsp: Bool,
        reasonableCauseNarrative: String?,
        faxService: Bool,
        faxStatus: String?,
        faxedAt: Date?,
        signedAt: Date?,
        validationStatus: String?,
        validationCheckedAt: Date?,
        createdAt: Date,
        updatedAt: Date,
        partnerId: String?,
        user: FilingUser?,
        yearData: [FilingYearData],
        hasGeneratedPdf: Bool? = nil,
        hasSignedPdf: Bool? = nil,
        hasFaxedPdf: Bool? = nil,
        hasCustomerSignature: Bool? = nil,
        llcFormationState: String? = nil,
        generatedPdfKey: String? = nil,
        ownerSsnMasked: String? = nil,
        ownerSsnSubmittedAt: Date? = nil,
        ownerSsnRequestedAt: Date? = nil,
        reviewApprovedAt: Date? = nil,
        inReview: Bool? = nil,
        released: Bool? = nil,
        pdfAccess: String? = nil,
        preflight: FilingPreflight? = nil,
        hasFaxReceipt: Bool? = nil
    ) {
        self.id = id
        self.status = status
        self.tier = tier
        self.amountPaid = amountPaid
        self.llcName = llcName
        self.llcEin = llcEin
        self.llcAddress = llcAddress
        self.llcCity = llcCity
        self.llcState = llcState
        self.llcZip = llcZip
        self.llcCountry = llcCountry
        self.llcDateIncorporated = llcDateIncorporated
        self.llcBusinessActivity = llcBusinessActivity
        self.llcBusinessCode = llcBusinessCode
        self.ownerName = ownerName
        self.ownerAddress = ownerAddress
        self.ownerCountryCitizenship = ownerCountryCitizenship
        self.ownerCountryTaxResidence = ownerCountryTaxResidence
        self.ownerCountryBusiness = ownerCountryBusiness
        self.ownerFtin = ownerFtin
        self.ownerItin = ownerItin
        self.ownerReferenceId = ownerReferenceId
        self.taxYears = taxYears
        self.isDiirsp = isDiirsp
        self.reasonableCauseNarrative = reasonableCauseNarrative
        self.faxService = faxService
        self.faxStatus = faxStatus
        self.faxedAt = faxedAt
        self.signedAt = signedAt
        self.validationStatus = validationStatus
        self.validationCheckedAt = validationCheckedAt
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.partnerId = partnerId
        self.user = user
        self.yearData = yearData
        self.hasGeneratedPdf = hasGeneratedPdf
        self.hasSignedPdf = hasSignedPdf
        self.hasFaxedPdf = hasFaxedPdf
        self.hasCustomerSignature = hasCustomerSignature
        self.llcFormationState = llcFormationState
        self.generatedPdfKey = generatedPdfKey
        self.ownerSsnMasked = ownerSsnMasked
        self.ownerSsnSubmittedAt = ownerSsnSubmittedAt
        self.ownerSsnRequestedAt = ownerSsnRequestedAt
        self.reviewApprovedAt = reviewApprovedAt
        self.inReview = inReview
        self.released = released
        self.pdfAccess = pdfAccess
        self.preflight = preflight
        self.hasFaxReceipt = hasFaxReceipt
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case status
        case tier
        case amountPaid
        case llcName
        case llcEin
        case llcAddress
        case llcCity
        case llcState
        case llcZip
        case llcCountry
        case llcDateIncorporated
        case llcBusinessActivity
        case llcBusinessCode
        case ownerName
        case ownerAddress
        case ownerCountryCitizenship
        case ownerCountryTaxResidence
        case ownerCountryBusiness
        case ownerFtin
        case ownerItin
        case ownerReferenceId
        case taxYears
        case isDiirsp
        case reasonableCauseNarrative
        case faxService
        case faxStatus
        case faxedAt
        case signedAt
        case validationStatus
        case validationCheckedAt
        case createdAt
        case updatedAt
        case partnerId
        case user
        case yearData
        case hasGeneratedPdf
        case hasSignedPdf
        case hasFaxedPdf
        case hasCustomerSignature
        case llcFormationState
        case generatedPdfKey
        case ownerSsnMasked
        case ownerSsnSubmittedAt
        case ownerSsnRequestedAt
        case reviewApprovedAt
        case inReview
        case released
        case pdfAccess
        case preflight
        case hasFaxReceipt
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        status = try container.decode(String.self, forKey: .status)
        tier = try container.decode(String.self, forKey: .tier)
        amountPaid = try container.decode(Int.self, forKey: .amountPaid)
        llcName = try container.decodeIfPresent(String.self, forKey: .llcName)
        llcEin = try container.decodeIfPresent(String.self, forKey: .llcEin)
        llcAddress = try container.decodeIfPresent(String.self, forKey: .llcAddress)
        llcCity = try container.decodeIfPresent(String.self, forKey: .llcCity)
        llcState = try container.decodeIfPresent(String.self, forKey: .llcState)
        llcZip = try container.decodeIfPresent(String.self, forKey: .llcZip)
        llcCountry = try container.decode(String.self, forKey: .llcCountry)
        llcDateIncorporated = try container.decodeIfPresent(Date.self, forKey: .llcDateIncorporated)
        llcBusinessActivity = try container.decodeIfPresent(String.self, forKey: .llcBusinessActivity)
        llcBusinessCode = try container.decodeIfPresent(String.self, forKey: .llcBusinessCode)
        ownerName = try container.decodeIfPresent(String.self, forKey: .ownerName)
        ownerAddress = try container.decodeIfPresent(String.self, forKey: .ownerAddress)
        ownerCountryCitizenship = try container.decodeIfPresent(String.self, forKey: .ownerCountryCitizenship)
        ownerCountryTaxResidence = try container.decodeIfPresent(String.self, forKey: .ownerCountryTaxResidence)
        ownerCountryBusiness = try container.decodeIfPresent(String.self, forKey: .ownerCountryBusiness)
        ownerFtin = try container.decodeIfPresent(String.self, forKey: .ownerFtin)
        ownerItin = try container.decodeIfPresent(String.self, forKey: .ownerItin)
        ownerReferenceId = try container.decodeIfPresent(String.self, forKey: .ownerReferenceId)
        taxYears = try container.decode([Int].self, forKey: .taxYears)
        isDiirsp = try container.decode(Bool.self, forKey: .isDiirsp)
        reasonableCauseNarrative = try container.decodeIfPresent(String.self, forKey: .reasonableCauseNarrative)
        faxService = try container.decode(Bool.self, forKey: .faxService)
        faxStatus = try container.decodeIfPresent(String.self, forKey: .faxStatus)
        faxedAt = try container.decodeIfPresent(Date.self, forKey: .faxedAt)
        signedAt = try container.decodeIfPresent(Date.self, forKey: .signedAt)
        validationStatus = try container.decodeIfPresent(String.self, forKey: .validationStatus)
        validationCheckedAt = try container.decodeIfPresent(Date.self, forKey: .validationCheckedAt)
        createdAt = try container.decode(Date.self, forKey: .createdAt)
        updatedAt = try container.decode(Date.self, forKey: .updatedAt)
        partnerId = try container.decodeIfPresent(String.self, forKey: .partnerId)
        user = try container.decodeIfPresent(FilingUser.self, forKey: .user)
        yearData = try container.decode([FilingYearData].self, forKey: .yearData)
        hasGeneratedPdf = try container.decodeIfPresent(Bool.self, forKey: .hasGeneratedPdf)
        hasSignedPdf = try container.decodeIfPresent(Bool.self, forKey: .hasSignedPdf)
        hasFaxedPdf = try container.decodeIfPresent(Bool.self, forKey: .hasFaxedPdf)
        hasCustomerSignature = try container.decodeIfPresent(Bool.self, forKey: .hasCustomerSignature)
        llcFormationState = try? container.decodeIfPresent(String.self, forKey: .llcFormationState)
        generatedPdfKey = try? container.decodeIfPresent(String.self, forKey: .generatedPdfKey)
        ownerSsnMasked = try? container.decodeIfPresent(String.self, forKey: .ownerSsnMasked)
        ownerSsnSubmittedAt = try? container.decodeIfPresent(Date.self, forKey: .ownerSsnSubmittedAt)
        ownerSsnRequestedAt = try? container.decodeIfPresent(Date.self, forKey: .ownerSsnRequestedAt)
        reviewApprovedAt = try? container.decodeIfPresent(Date.self, forKey: .reviewApprovedAt)
        inReview = try? container.decodeIfPresent(Bool.self, forKey: .inReview)
        released = try? container.decodeIfPresent(Bool.self, forKey: .released)
        pdfAccess = try? container.decodeIfPresent(String.self, forKey: .pdfAccess)
        preflight = try? container.decodeIfPresent(FilingPreflight.self, forKey: .preflight)
        hasFaxReceipt = try? container.decodeIfPresent(Bool.self, forKey: .hasFaxReceipt)
    }
}

/// `filing.preflight` (src/lib/admin/v1Filing.ts `persistedPreflight`): null when
/// the filing was never checked. Failures and warnings arrive in one list,
/// told apart by `severity`. Every key is decoded leniently.
public struct FilingPreflight: Codable, Sendable, Equatable {
    public let status: String?
    public let checkedAt: Date?
    public let overriddenAt: Date?
    public let overrideReason: String?
    public let issues: [PreflightIssue]

    public init(
        status: String?,
        checkedAt: Date? = nil,
        overriddenAt: Date? = nil,
        overrideReason: String? = nil,
        issues: [PreflightIssue] = []
    ) {
        self.status = status
        self.checkedAt = checkedAt
        self.overriddenAt = overriddenAt
        self.overrideReason = overrideReason
        self.issues = issues
    }

    public var failures: [PreflightIssue] { issues.filter { $0.severity != "warning" } }
    public var warnings: [PreflightIssue] { issues.filter { $0.severity == "warning" } }
    public var isFailed: Bool { status == "failed" }
    public var isPassed: Bool { status == "passed" }
    public var isOverridden: Bool {
        overriddenAt != nil && !(overrideReason ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private enum CodingKeys: String, CodingKey {
        case status, checkedAt, overriddenAt, overrideReason
        case issues = "failures"
    }

    private struct LossyIssue: Decodable {
        let value: PreflightIssue?
        init(from decoder: Decoder) throws {
            value = try? PreflightIssue(from: decoder)
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        status = try? container.decodeIfPresent(String.self, forKey: .status)
        checkedAt = try? container.decodeIfPresent(Date.self, forKey: .checkedAt)
        overriddenAt = try? container.decodeIfPresent(Date.self, forKey: .overriddenAt)
        overrideReason = try? container.decodeIfPresent(String.self, forKey: .overrideReason)
        let lossy = (try? container.decodeIfPresent([LossyIssue].self, forKey: .issues)) ?? nil
        issues = (lossy ?? []).compactMap(\.value)
    }
}

public struct PreflightIssue: Codable, Sendable, Equatable, Identifiable {
    public var id: String { "\(severity):\(code):\(message)" }
    public let code: String
    /// "failure" or "warning".
    public let severity: String
    public let message: String

    public init(code: String, severity: String, message: String) {
        self.code = code
        self.severity = severity
        self.message = message
    }

    private enum CodingKeys: String, CodingKey {
        case code, severity, message
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        message = try container.decode(String.self, forKey: .message)
        code = (try? container.decodeIfPresent(String.self, forKey: .code)) ?? "unknown"
        severity = (try? container.decodeIfPresent(String.self, forKey: .severity)) ?? "failure"
    }
}

/// `GET /api/admin/v1/counters` (src/lib/admin/counters.ts). Every count is
/// optional so a renamed or missing key hides one line, not the card.
public struct AdminCounters: Codable, Sendable, Equatable {
    public let filingsInReview: Int?
    public let unfinishedDrafts: Int?
    public let applicationsAwaiting: Int?
    public let unreadMessages: Int?
    public let unreadFaxes: Int?
    public let openQuestions: Int?

    public init(
        filingsInReview: Int? = nil,
        unfinishedDrafts: Int? = nil,
        applicationsAwaiting: Int? = nil,
        unreadMessages: Int? = nil,
        unreadFaxes: Int? = nil,
        openQuestions: Int? = nil
    ) {
        self.filingsInReview = filingsInReview
        self.unfinishedDrafts = unfinishedDrafts
        self.applicationsAwaiting = applicationsAwaiting
        self.unreadMessages = unreadMessages
        self.unreadFaxes = unreadFaxes
        self.openQuestions = openQuestions
    }

    private enum CodingKeys: String, CodingKey {
        case filingsInReview, unfinishedDrafts, applicationsAwaiting
        case unreadMessages, unreadFaxes, openQuestions
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        filingsInReview = try? container.decodeIfPresent(Int.self, forKey: .filingsInReview)
        unfinishedDrafts = try? container.decodeIfPresent(Int.self, forKey: .unfinishedDrafts)
        applicationsAwaiting = try? container.decodeIfPresent(Int.self, forKey: .applicationsAwaiting)
        unreadMessages = try? container.decodeIfPresent(Int.self, forKey: .unreadMessages)
        unreadFaxes = try? container.decodeIfPresent(Int.self, forKey: .unreadFaxes)
        openQuestions = try? container.decodeIfPresent(Int.self, forKey: .openQuestions)
    }

    /// (label, count) for every count the server sent, in display order.
    public var rows: [(label: String, count: Int)] {
        [
            ("In review", filingsInReview),
            ("Unfinished drafts", unfinishedDrafts),
            ("Applications awaiting", applicationsAwaiting),
            ("Unread messages", unreadMessages),
            ("Unread faxes", unreadFaxes),
            ("Open questions", openQuestions),
        ].compactMap { label, count in count.map { (label, $0) } }
    }
}

public struct FilingUser: Codable, Sendable, Identifiable {
    public let id: String
    public let email: String

    public init(id: String, email: String) {
        self.id = id
        self.email = email
    }
}

public struct FilingYearData: Codable, Sendable, Identifiable {
    public let id: String
    public let taxYear: Int
    public let totalAssetsYearEnd: String
    public let contributions: String
    public let distributions: String
    public let reportableTransactions: JSONValue
    public let otherTransactionsNote: String?

    public init(
        id: String,
        taxYear: Int,
        totalAssetsYearEnd: String,
        contributions: String,
        distributions: String,
        reportableTransactions: JSONValue,
        otherTransactionsNote: String?
    ) {
        self.id = id
        self.taxYear = taxYear
        self.totalAssetsYearEnd = totalAssetsYearEnd
        self.contributions = contributions
        self.distributions = distributions
        self.reportableTransactions = reportableTransactions
        self.otherTransactionsNote = otherTransactionsNote
    }
}

public struct FilingMessage: Codable, Sendable, Identifiable {
    public let id: String
    public let fromAdmin: Bool
    public let body: String
    public let readAt: Date?
    public let createdAt: Date

    public init(id: String, fromAdmin: Bool, body: String, readAt: Date?, createdAt: Date) {
        self.id = id
        self.fromAdmin = fromAdmin
        self.body = body
        self.readAt = readAt
        self.createdAt = createdAt
    }
}

public struct FilingChange: Codable, Sendable, Identifiable {
    public let id: String
    public let adminId: String?
    public let source: String
    public let field: String
    public let beforeJson: JSONValue?
    public let afterJson: JSONValue?
    public let reason: String?
    public let changedAt: Date

    public init(
        id: String,
        adminId: String?,
        source: String,
        field: String,
        beforeJson: JSONValue?,
        afterJson: JSONValue?,
        reason: String?,
        changedAt: Date
    ) {
        self.id = id
        self.adminId = adminId
        self.source = source
        self.field = field
        self.beforeJson = beforeJson
        self.afterJson = afterJson
        self.reason = reason
        self.changedAt = changedAt
    }
}

public struct ApplicationSummary: Codable, Sendable, Identifiable {
    public let id: String
    public let createdAt: Date
    public let updatedAt: Date
    public let fullName: String
    public let email: String
    public let phone: String?
    public let status: String
    public let llcName: String?
    public let llcState: String?
    public let ein: String?
    public let itinReason: String?
    public let itin: String?
    public let adminNotes: String?
    /// Form 7004 (extension) rows only (src/app/api/admin/v1/applications/rows.ts).
    public let taxYear: Int?
    public let paidAt: Date?
    /// True when the server sent the `adminNotes` key, so a nil value really
    /// means "no notes" (an older list endpoint did not return notes at all).
    public let adminNotesKnown: Bool

    public init(
        id: String,
        createdAt: Date,
        updatedAt: Date,
        fullName: String,
        email: String,
        phone: String?,
        status: String,
        llcName: String?,
        llcState: String?,
        ein: String?,
        itinReason: String?,
        itin: String?,
        adminNotes: String?,
        taxYear: Int? = nil,
        paidAt: Date? = nil,
        adminNotesKnown: Bool? = nil
    ) {
        self.id = id
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.fullName = fullName
        self.email = email
        self.phone = phone
        self.status = status
        self.llcName = llcName
        self.llcState = llcState
        self.ein = ein
        self.itinReason = itinReason
        self.itin = itin
        self.adminNotes = adminNotes
        self.taxYear = taxYear
        self.paidAt = paidAt
        self.adminNotesKnown = adminNotesKnown ?? (adminNotes != nil)
    }

    private enum CodingKeys: String, CodingKey {
        case id, createdAt, updatedAt, fullName, email, phone, status
        case llcName, llcState, ein, itinReason, itin, adminNotes, taxYear, paidAt
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        createdAt = try container.decode(Date.self, forKey: .createdAt)
        updatedAt = try container.decode(Date.self, forKey: .updatedAt)
        fullName = try container.decode(String.self, forKey: .fullName)
        email = try container.decode(String.self, forKey: .email)
        phone = try container.decodeIfPresent(String.self, forKey: .phone)
        status = try container.decode(String.self, forKey: .status)
        llcName = try container.decodeIfPresent(String.self, forKey: .llcName)
        llcState = try container.decodeIfPresent(String.self, forKey: .llcState)
        ein = try container.decodeIfPresent(String.self, forKey: .ein)
        itinReason = try container.decodeIfPresent(String.self, forKey: .itinReason)
        itin = try container.decodeIfPresent(String.self, forKey: .itin)
        adminNotes = try? container.decodeIfPresent(String.self, forKey: .adminNotes)
        taxYear = try? container.decodeIfPresent(Int.self, forKey: .taxYear)
        paidAt = try? container.decodeIfPresent(Date.self, forKey: .paidAt)
        adminNotesKnown = container.contains(.adminNotes)
    }
}

/// `POST /filings/[id]/actions` answers `{ "data": { ...actionResult, "replayed": Bool } }`
/// (src/app/api/admin/v1/filings/[id]/actions/route.ts). The action result keys
/// differ per action (src/lib/admin/filingActions.ts), so every key is optional
/// and unknown keys are ignored.
public struct FilingActionResult: Codable, Sendable {
    public let replayed: Bool
    public let ok: Bool?
    public let emailSent: Bool?
    public let emailSkipped: Bool?
    public let pdfAttached: Bool?
    public let preflightStatus: String?
    public let draftOnly: Bool?
    public let overrideCleared: Bool?
    public let releaseWarning: String?
    public let note: String?
    public let faxJobId: String?
    /// approveForSignature: why the ready-to-sign email failed.
    public let emailError: String?
    /// rerunPreflight: "passed" or "failed".
    public let status: String?

    public init(
        replayed: Bool,
        ok: Bool? = nil,
        emailSent: Bool? = nil,
        emailSkipped: Bool? = nil,
        pdfAttached: Bool? = nil,
        preflightStatus: String? = nil,
        draftOnly: Bool? = nil,
        overrideCleared: Bool? = nil,
        releaseWarning: String? = nil,
        note: String? = nil,
        faxJobId: String? = nil,
        emailError: String? = nil,
        status: String? = nil
    ) {
        self.replayed = replayed
        self.ok = ok
        self.emailSent = emailSent
        self.emailSkipped = emailSkipped
        self.pdfAttached = pdfAttached
        self.preflightStatus = preflightStatus
        self.draftOnly = draftOnly
        self.overrideCleared = overrideCleared
        self.releaseWarning = releaseWarning
        self.note = note
        self.faxJobId = faxJobId
        self.emailError = emailError
        self.status = status
    }

    private enum CodingKeys: String, CodingKey {
        case replayed, ok, emailSent, emailSkipped, pdfAttached, preflightStatus
        case draftOnly, overrideCleared, releaseWarning, note, faxJobId
        case emailError, status
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        replayed = (try? container.decodeIfPresent(Bool.self, forKey: .replayed)) ?? false
        ok = try? container.decodeIfPresent(Bool.self, forKey: .ok)
        emailSent = try? container.decodeIfPresent(Bool.self, forKey: .emailSent)
        emailSkipped = try? container.decodeIfPresent(Bool.self, forKey: .emailSkipped)
        pdfAttached = try? container.decodeIfPresent(Bool.self, forKey: .pdfAttached)
        preflightStatus = try? container.decodeIfPresent(String.self, forKey: .preflightStatus)
        draftOnly = try? container.decodeIfPresent(Bool.self, forKey: .draftOnly)
        overrideCleared = try? container.decodeIfPresent(Bool.self, forKey: .overrideCleared)
        releaseWarning = try? container.decodeIfPresent(String.self, forKey: .releaseWarning)
        note = try? container.decodeIfPresent(String.self, forKey: .note)
        faxJobId = try? container.decodeIfPresent(String.self, forKey: .faxJobId)
        emailError = try? container.decodeIfPresent(String.self, forKey: .emailError)
        status = try? container.decodeIfPresent(String.self, forKey: .status)
    }

    /// Partial outcomes the server reported alongside success. A non-empty list
    /// must be shown as a warning, never as plain success.
    public var warnings: [String] {
        var result: [String] = []
        if ok == false {
            result.append("The server did not confirm the action completed.")
        }
        if emailSent == false {
            if emailSkipped == true {
                result.append("No email was sent to the customer.")
            } else if let emailError, !emailError.isEmpty {
                result.append("The customer email was not sent: \(emailError)")
            } else {
                result.append("The customer email was not sent.")
            }
        }
        if pdfAttached == false {
            result.append("The email went out without the PDF attached.")
        }
        if preflightStatus == "failed" || status == "failed" {
            result.append("Pre-flight checks failed on the new package. Review it before releasing.")
        }
        if overrideCleared == true {
            result.append("The recorded pre-flight override was cleared.")
        }
        if draftOnly == true, note == nil {
            result.append("Only a draft was saved; the reviewed PDF is still the client version.")
        }
        if let releaseWarning, !releaseWarning.isEmpty {
            result.append(releaseWarning)
        }
        if let note, !note.isEmpty {
            result.append(note)
        }
        return result
    }
}

/// `PATCH /applications/[type]/[id]` answers only
/// `{ id, status, adminNotes, ein }` (EIN) or `{ id, status, adminNotes, itin }`
/// (ITIN) — src/app/api/admin/v1/applications/[type]/[id]/route.ts. Only `id`
/// is required; a key the server sent as `null` is kept apart from a key it did
/// not send, so a merge never invents a value.
public struct ApplicationUpdateResult: Decodable, Sendable, Equatable {
    public enum Field: Sendable, Equatable {
        case absent
        case null
        case value(String)
    }

    public let id: String
    public let status: Field
    public let adminNotes: Field
    public let ein: Field
    public let itin: Field

    public init(
        id: String,
        status: Field = .absent,
        adminNotes: Field = .absent,
        ein: Field = .absent,
        itin: Field = .absent
    ) {
        self.id = id
        self.status = status
        self.adminNotes = adminNotes
        self.ein = ein
        self.itin = itin
    }

    private enum CodingKeys: String, CodingKey {
        case id, status, adminNotes, ein, itin
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        status = Self.field(container, .status)
        adminNotes = Self.field(container, .adminNotes)
        ein = Self.field(container, .ein)
        itin = Self.field(container, .itin)
    }

    private static func field(
        _ container: KeyedDecodingContainer<CodingKeys>,
        _ key: CodingKeys
    ) -> Field {
        guard container.contains(key) else { return .absent }
        if (try? container.decodeNil(forKey: key)) == true { return .null }
        if let value = try? container.decode(String.self, forKey: key) { return .value(value) }
        return .absent
    }
}

public extension ApplicationSummary {
    /// The row with every field the PATCH response reported applied to it.
    func merging(_ update: ApplicationUpdateResult) -> ApplicationSummary {
        func apply(_ field: ApplicationUpdateResult.Field, to current: String?) -> String? {
            switch field {
            case .absent: current
            case .null: nil
            case let .value(value): value
            }
        }
        let newStatus: String = switch update.status {
        case let .value(value): value
        case .absent, .null: status
        }
        return ApplicationSummary(
            id: id,
            createdAt: createdAt,
            updatedAt: updatedAt,
            fullName: fullName,
            email: email,
            phone: phone,
            status: newStatus,
            llcName: llcName,
            llcState: llcState,
            ein: apply(update.ein, to: ein),
            itinReason: itinReason,
            itin: apply(update.itin, to: itin),
            adminNotes: apply(update.adminNotes, to: adminNotes),
            taxYear: taxYear,
            paidAt: paidAt,
            adminNotesKnown: adminNotesKnown || update.adminNotes != .absent
        )
    }
}

public struct PartnerRow: Codable, Sendable, Identifiable {
    public let id: String
    public let email: String
    public let name: String
    public let company: String?
    public let active: Bool
    public let createdAt: Date
    public let filingCount: Int

    public init(
        id: String,
        email: String,
        name: String,
        company: String?,
        active: Bool,
        createdAt: Date,
        filingCount: Int
    ) {
        self.id = id
        self.email = email
        self.name = name
        self.company = company
        self.active = active
        self.createdAt = createdAt
        self.filingCount = filingCount
    }
}

public struct AnalyticsBundle: Codable, Sendable {
    public let revenueSeries: [RevenuePoint]
    public let sourceAttribution: [SourceAttributionRow]
    public let partnerPerformance: [PartnerPerformance]

    public init(
        revenueSeries: [RevenuePoint],
        sourceAttribution: [SourceAttributionRow],
        partnerPerformance: [PartnerPerformance]
    ) {
        self.revenueSeries = revenueSeries
        self.sourceAttribution = sourceAttribution
        self.partnerPerformance = partnerPerformance
    }
}

public struct RevenuePoint: Codable, Sendable, Identifiable {
    public var id: String { date }
    public let date: String
    public let revenueCents: Int
    public let orders: Int

    public init(date: String, revenueCents: Int, orders: Int) {
        self.date = date
        self.revenueCents = revenueCents
        self.orders = orders
    }
}

public struct SourceAttributionRow: Codable, Sendable, Identifiable {
    public var id: String { source }
    public let source: String
    public let started: Int
    public let paid: Int
    public let confirmed: Int
    public let revenueCents: Int
    public let conversionRate: Double

    public init(
        source: String,
        started: Int,
        paid: Int,
        confirmed: Int,
        revenueCents: Int,
        conversionRate: Double
    ) {
        self.source = source
        self.started = started
        self.paid = paid
        self.confirmed = confirmed
        self.revenueCents = revenueCents
        self.conversionRate = conversionRate
    }
}

public struct PartnerPerformance: Codable, Sendable, Identifiable {
    public var id: String { partnerId }
    public let partnerId: String
    public let name: String
    public let email: String
    public let filings: Int
    public let paidFilings: Int
    public let revenueCents: Int

    public init(
        partnerId: String,
        name: String,
        email: String,
        filings: Int,
        paidFilings: Int,
        revenueCents: Int
    ) {
        self.partnerId = partnerId
        self.name = name
        self.email = email
        self.filings = filings
        self.paidFilings = paidFilings
        self.revenueCents = revenueCents
    }

    private enum CodingKeys: String, CodingKey {
        case partnerId, name, email, filings, paidFilings, revenueCents
    }

    // src/lib/admin/reporting.ts types `name` as `string | null`; fall back to
    // the email so one partner row can never fail the whole analytics screen.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        partnerId = try container.decode(String.self, forKey: .partnerId)
        email = try container.decode(String.self, forKey: .email)
        let decodedName = try container.decodeIfPresent(String.self, forKey: .name)
        name = decodedName.flatMap { $0.isEmpty ? nil : $0 } ?? email
        filings = try container.decode(Int.self, forKey: .filings)
        paidFilings = try container.decode(Int.self, forKey: .paidFilings)
        revenueCents = try container.decode(Int.self, forKey: .revenueCents)
    }
}
