import Combine
import Foundation

// MARK: - Push payload routing (C3)

/// Where a tapped staff push opens. The server payload (src/lib/apns.ts
/// `buildApsPayload`) carries `kind` plus, when relevant, `filingId`,
/// `applicationType` (`ein|itin|extension`), `applicationId`, `faxId` and
/// `questionId` beside `aps`.
public enum PushRoute: Equatable, Sendable {
    case dashboard
    case filing(id: String)
    case applications(type: String, applicationID: String?)
    /// Inbox → Faxes; with an id, that received fax (`ReceivedFax` row id).
    case fax(id: String?)
    /// Inbox → Questions; with an id, that website question.
    case question(id: String?)

    public static let applicationTypes: Set<String> = ["ein", "itin", "extension"]

    /// Kinds that open the Dashboard whatever their keys say. Empty since the
    /// Inbox exists (round 3); kept so callers stay source-compatible.
    public static let dashboardOnlyKinds: Set<String> = []

    /// Inbound kinds routed to the Inbox. For these `faxId` is the
    /// ReceivedFax row id. OUTBOUND fax kinds (`fax_delivered`, `fax_failed`)
    /// carry a provider job id in `faxId` and keep routing by `filingId`.
    public static let inboxKinds: Set<String> = ["fax_received", "website_question"]

    /// Pure mapping from the notification's `userInfo`. Unknown kinds and
    /// missing or malformed keys fall back to the Dashboard.
    public static func from(userInfo: [AnyHashable: Any]) -> PushRoute {
        let kind = string(userInfo["kind"])
        if let kind, dashboardOnlyKinds.contains(kind) {
            return .dashboard
        }
        switch kind {
        case "fax_received":
            return .fax(id: string(userInfo["faxId"]))
        case "website_question":
            return .question(id: string(userInfo["questionId"]))
        default:
            break
        }
        if let filingID = string(userInfo["filingId"]) {
            return .filing(id: filingID)
        }
        if let type = string(userInfo["applicationType"])?.lowercased(),
           applicationTypes.contains(type) {
            return .applications(type: type, applicationID: string(userInfo["applicationId"]))
        }
        return .dashboard
    }

    private static func string(_ value: Any?) -> String? {
        guard let text = value as? String else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

public enum AdminTab: Hashable, Sendable {
    case dashboard
    case filings
    case applications
    case analytics
    /// No longer a tab (Settings opens from the account menu); kept for
    /// source compatibility.
    case settings
    case inbox
}

/// The two Inbox lists.
public enum InboxSection: String, Hashable, Sendable, CaseIterable, Identifiable {
    case questions
    case faxes

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .questions: "Questions"
        case .faxes: "Faxes"
        }
    }
}

/// An Inbox request from a notification: select the section, and open the
/// item when an id is known.
public struct InboxDeepLink: Hashable, Identifiable, Sendable {
    public let id: UUID
    public let section: InboxSection
    public let itemID: String?

    public init(section: InboxSection, itemID: String?, id: UUID = UUID()) {
        self.section = section
        self.itemID = itemID
        self.id = id
    }
}

/// A filing to push onto the Filings stack from a notification.
public struct FilingDeepLink: Hashable, Identifiable, Sendable {
    public let id: UUID
    public let filingID: String

    public init(filingID: String, id: UUID = UUID()) {
        self.filingID = filingID
        self.id = id
    }
}

/// An Applications request from a notification: select the type, and open
/// the row's sheet when it is in the loaded list.
public struct ApplicationDeepLink: Hashable, Identifiable, Sendable {
    public let id: UUID
    public let type: String
    public let applicationID: String?

    public init(type: String, applicationID: String?, id: UUID = UUID()) {
        self.type = type
        self.applicationID = applicationID
        self.id = id
    }
}

/// Owned at the root. A tapped notification is delivered here at any time
/// (cold start included); it is applied only while the tab UI is usable
/// (signed in and unlocked) and held until then.
@MainActor
public final class PushRouter: ObservableObject {
    public static let shared = PushRouter()

    @Published public var selectedTab: AdminTab = .dashboard
    @Published public var filingDeepLink: FilingDeepLink?
    @Published public var applicationDeepLink: ApplicationDeepLink?
    @Published public var inboxDeepLink: InboxDeepLink?
    /// Settings is a sheet opened from the account menu on every root tab.
    @Published public var isShowingSettings = false
    @Published public private(set) var pendingRoute: PushRoute?
    public private(set) var isReady = false

    public init() {}

    public func deliver(_ route: PushRoute) {
        if isReady {
            apply(route)
        } else {
            pendingRoute = route
        }
    }

    public func setReady(_ ready: Bool) {
        isReady = ready
        guard ready, let route = pendingRoute else { return }
        pendingRoute = nil
        apply(route)
    }

    /// Signed out: drop the navigation state of the old session. A route
    /// that is still waiting for sign-in is kept.
    public func resetNavigation() {
        filingDeepLink = nil
        applicationDeepLink = nil
        inboxDeepLink = nil
        isShowingSettings = false
        selectedTab = .dashboard
    }

    private func apply(_ route: PushRoute) {
        // A tapped alert always lands on its screen, not under the sheet.
        isShowingSettings = false
        switch route {
        case .dashboard:
            selectedTab = .dashboard
        case let .filing(id):
            selectedTab = .filings
            filingDeepLink = FilingDeepLink(filingID: id)
        case let .applications(type, applicationID):
            selectedTab = .applications
            applicationDeepLink = ApplicationDeepLink(type: type, applicationID: applicationID)
        case let .fax(id):
            selectedTab = .inbox
            inboxDeepLink = InboxDeepLink(section: .faxes, itemID: id)
        case let .question(id):
            selectedTab = .inbox
            inboxDeepLink = InboxDeepLink(section: .questions, itemID: id)
        }
    }
}

// MARK: - Registration policy (C1/C2)

/// iOS notification permission, as the app sees it.
public enum PushPermission: Sendable, Equatable {
    case unknown
    case notDetermined
    case denied
    case authorized

    public var label: String {
        switch self {
        case .unknown: "Checking…"
        case .notDetermined: "Not asked yet"
        case .denied: "Off in iOS Settings"
        case .authorized: "Allowed"
        }
    }
}

public enum PushRegistrationPolicy {
    /// Register the APNs token with the server only when the operator wants
    /// alerts, iOS allows them, and there is a session to attach them to.
    public static func shouldRegister(
        alertsEnabled: Bool,
        permission: PushPermission,
        signedIn: Bool
    ) -> Bool {
        alertsEnabled && permission == .authorized && signedIn
    }

    /// B1: ask iOS for permission when the operator wants alerts, is signed
    /// in, and iOS has never been asked (a fresh install, where the toggle is
    /// already ON by default).
    public static func shouldRequestPermission(
        alertsEnabled: Bool,
        permission: PushPermission,
        signedIn: Bool
    ) -> Bool {
        alertsEnabled && permission == .notDetermined && signedIn
    }
}

/// The outcome of the last `POST /devices/apns` (or the opt-out DELETE).
public struct PushRegistrationRecord: Codable, Sendable, Equatable {
    public let date: Date
    public let succeeded: Bool
    /// The real error message, or a short description of what succeeded.
    public let message: String
    public let environment: String?

    public init(date: Date, succeeded: Bool, message: String, environment: String? = nil) {
        self.date = date
        self.succeeded = succeeded
        self.message = message
        self.environment = environment
    }
}

/// Persisted push preferences. Nothing sensitive: a flag, a retry marker and
/// the last registration outcome (time, success, error text). Never the
/// APNs token.
public final class PushPreferences: @unchecked Sendable {
    private let defaults: UserDefaults
    private let prefix: String

    public init(defaults: UserDefaults = .standard, prefix: String = "AdminKit.push.") {
        self.defaults = defaults
        self.prefix = prefix
    }

    /// The in-app alerts toggle. Default ON (earlier builds registered on
    /// every launch, so an existing install keeps its alerts).
    public var alertsEnabled: Bool {
        get { defaults.object(forKey: prefix + "alertsEnabled") as? Bool ?? true }
        set { defaults.set(newValue, forKey: prefix + "alertsEnabled") }
    }

    /// The opt-out DELETE has not been confirmed by the server yet; retried
    /// on the next launch / sign-in.
    public var unregisterPending: Bool {
        get { defaults.bool(forKey: prefix + "unregisterPending") }
        set { defaults.set(newValue, forKey: prefix + "unregisterPending") }
    }

    public var lastRegistration: PushRegistrationRecord? {
        get {
            guard let data = defaults.data(forKey: prefix + "lastRegistration") else { return nil }
            return try? JSONDecoder().decode(PushRegistrationRecord.self, from: data)
        }
        set {
            if let newValue, let data = try? JSONEncoder().encode(newValue) {
                defaults.set(data, forKey: prefix + "lastRegistration")
            } else {
                defaults.removeObject(forKey: prefix + "lastRegistration")
            }
        }
    }
}

// MARK: - APNs environment (C5)

/// Which APNs gateway this build's device token belongs to. The server sends
/// to `api.sandbox.push.apple.com` for "sandbox" and `api.push.apple.com` for
/// "production"; a mismatch means no alerts at all.
public struct APNsEnvironment: Equatable, Sendable {
    public enum Source: String, Sendable {
        case provisioningProfile = "provisioning profile"
        case noProfile = "App Store / TestFlight build"
        case buildConfiguration = "build configuration"
    }

    public let value: String
    public let source: Source

    public var label: String {
        "\(value == "sandbox" ? "Sandbox" : "Production") (\(source.rawValue))"
    }

    /// 1. The embedded provisioning profile's `aps-environment` entitlement is
    ///    authoritative (Xcode debug / ad hoc builds carry one).
    /// 2. No profile on a device: App Store and TestFlight builds have none
    ///    and always use production.
    /// 3. Simulator or an unreadable profile: the build configuration decides
    ///    (Debug → sandbox, matching project.yml's APS_ENVIRONMENT).
    public static func resolve(
        profileAPSEnvironment: String?,
        hasEmbeddedProfile: Bool,
        isSimulator: Bool,
        isDebugBuild: Bool
    ) -> APNsEnvironment {
        if let profileAPSEnvironment {
            let value = profileAPSEnvironment.lowercased() == "production" ? "production" : "sandbox"
            return APNsEnvironment(value: value, source: .provisioningProfile)
        }
        if !hasEmbeddedProfile && !isSimulator {
            return APNsEnvironment(value: "production", source: .noProfile)
        }
        return APNsEnvironment(value: isDebugBuild ? "sandbox" : "production", source: .buildConfiguration)
    }

    /// The `aps-environment` value inside an `embedded.mobileprovision` (a
    /// CMS envelope around a plain XML property list).
    public static func apsEnvironment(fromProvisioningProfile data: Data) -> String? {
        guard
            let start = data.range(of: Data("<?xml".utf8)),
            let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex)
        else { return nil }
        let plistData = data.subdata(in: start.lowerBound..<end.upperBound)
        guard
            let plist = try? PropertyListSerialization.propertyList(from: plistData, format: nil),
            let dictionary = plist as? [String: Any],
            let entitlements = dictionary["Entitlements"] as? [String: Any]
        else { return nil }
        return entitlements["aps-environment"] as? String
    }

    /// This running build.
    public static var current: APNsEnvironment {
        let profileURL = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision")
        let profileData = profileURL.flatMap { try? Data(contentsOf: $0) }
#if targetEnvironment(simulator)
        let isSimulator = true
#else
        let isSimulator = false
#endif
#if DEBUG
        let isDebugBuild = true
#else
        let isDebugBuild = false
#endif
        return resolve(
            profileAPSEnvironment: profileData.flatMap(apsEnvironment(fromProvisioningProfile:)),
            hasEmbeddedProfile: profileData != nil,
            isSimulator: isSimulator,
            isDebugBuild: isDebugBuild
        )
    }
}

// MARK: - Session expiry (C6)

public enum SessionExpiryNotice {
    public static let warningWindow: TimeInterval = 3 * 24 * 60 * 60

    /// Show the Dashboard notice only in the last 3 days before a known expiry.
    public static func shouldWarn(expiresAt: Date?, now: Date = Date()) -> Bool {
        guard let expiresAt else { return false }
        let remaining = expiresAt.timeIntervalSince(now)
        return remaining > 0 && remaining <= warningWindow
    }
}

/// Where the device token's expiry is kept (not secret: a date).
public protocol SessionExpiryStore: Sendable {
    func read() -> Date?
    func write(_ date: Date?)
}

public final class UserDefaultsSessionExpiryStore: SessionExpiryStore, @unchecked Sendable {
    private let defaults: UserDefaults
    private let key: String

    public init(defaults: UserDefaults = .standard, key: String = "AdminKit.sessionExpiresAt") {
        self.defaults = defaults
        self.key = key
    }

    public func read() -> Date? {
        defaults.object(forKey: key) as? Date
    }

    public func write(_ date: Date?) {
        if let date {
            defaults.set(date, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }
}
