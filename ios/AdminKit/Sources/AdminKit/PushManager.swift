import Combine
import Foundation

#if canImport(UIKit)
import UIKit
import UserNotifications
#endif

public enum PushState: Sendable, Equatable {
    case unknown
    case denied
    case notRegistered
    case registered
}

public enum PushManagerError: LocalizedError, Sendable {
    case notConfigured

    public var errorDescription: String? {
        "Push notifications are not configured."
    }
}

/// The OS side of push, behind a seam so the registration rules can be
/// tested without UIKit.
@MainActor
public protocol PushPlatform: AnyObject {
    func permission() async -> PushPermission
    /// Asks iOS for permission; returns whether it was granted.
    func requestPermission() async throws -> Bool
    func registerForRemoteNotifications()
    func unregisterForRemoteNotifications()
    func clearBadge()
}

#if canImport(UIKit)
@MainActor
public final class SystemPushPlatform: PushPlatform {
    public init() {}

    public func permission() async -> PushPermission {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: return .authorized
        case .denied: return .denied
        case .notDetermined: return .notDetermined
        @unknown default: return .unknown
        }
    }

    public func requestPermission() async throws -> Bool {
        try await UNUserNotificationCenter.current().requestAuthorization(
            options: [.alert, .badge, .sound]
        )
    }

    public func registerForRemoteNotifications() {
        UIApplication.shared.registerForRemoteNotifications()
    }

    public func unregisterForRemoteNotifications() {
        UIApplication.shared.unregisterForRemoteNotifications()
    }

    public func clearBadge() {
        UNUserNotificationCenter.current().setBadgeCount(0) { _ in }
    }
}
#else
@MainActor
public final class SystemPushPlatform: PushPlatform {
    public init() {}
    public func permission() async -> PushPermission { .unknown }
    public func requestPermission() async throws -> Bool { false }
    public func registerForRemoteNotifications() {}
    public func unregisterForRemoteNotifications() {}
    public func clearBadge() {}
}
#endif

/// Push lifecycle (C1/C2/C5). The APNs token is (re)sent to the server after
/// every sign-in, after an offline-launch retry succeeds and on launch — but
/// only when `PushRegistrationPolicy.shouldRegister` says so. Turning the
/// in-app toggle off is remembered: the server registration is deleted and
/// never re-created on later launches until the operator turns it back on.
@MainActor
public final class PushManager: ObservableObject {
    public static let shared = PushManager()

    @Published public private(set) var state: PushState = .unknown
    @Published public private(set) var lastErrorMessage: String?
    @Published public private(set) var permission: PushPermission = .unknown
    @Published public private(set) var alertsEnabled: Bool
    @Published public private(set) var lastRegistration: PushRegistrationRecord?
    @Published public private(set) var isWorking = false
    public let environment: APNsEnvironment

    private var client: APIClient?
    private let platform: PushPlatform
    private let preferences: PushPreferences
    private let now: () -> Date
    private var signedIn = false
    /// Guards against two overlapping iOS permission prompts (launch restore
    /// and the Settings toggle can both get here).
    private var isRequestingPermission = false

    public init(
        client: APIClient? = nil,
        platform: PushPlatform? = nil,
        preferences: PushPreferences = PushPreferences(),
        environment: APNsEnvironment = .current,
        now: @escaping () -> Date = Date.init
    ) {
        self.client = client
        self.platform = platform ?? SystemPushPlatform()
        self.preferences = preferences
        self.environment = environment
        self.now = now
        alertsEnabled = preferences.alertsEnabled
        lastRegistration = preferences.lastRegistration
    }

    public func configure(client: APIClient) {
        self.client = client
    }

    /// The value sent as `environment` with the token.
    public nonisolated static var apnsEnvironment: String {
        APNsEnvironment.current.value
    }

    public func refreshAuthorizationStatus() async {
        permission = await platform.permission()
        switch permission {
        case .denied: state = .denied
        case .unknown: state = .unknown
        case .notDetermined: state = .notRegistered
        case .authorized:
            if state != .registered { state = .notRegistered }
        }
    }

    /// Called whenever the session changes (launch restore, sign-in, offline
    /// retry, sign-out). Registers when the policy allows it; when alerts are
    /// off it finishes an unconfirmed opt-out instead.
    public func sessionDidChange(signedIn: Bool) async {
        self.signedIn = signedIn
        guard signedIn else {
            // S5: always stop APNs delivery on this phone at sign-out, even
            // when the server DELETE/logout failed or timed out. The next
            // sign-in registers again.
            platform.unregisterForRemoteNotifications()
            if state == .registered { state = .notRegistered }
            return
        }
        await syncRegistration()
    }

    /// Backwards-compatible entry point (launch).
    public func registerForRemoteNotificationsIfAuthorized() async {
        await sessionDidChange(signedIn: true)
    }

    public func syncRegistration() async {
        await refreshAuthorizationStatus()
        if !alertsEnabled {
            if signedIn, preferences.unregisterPending {
                await unregisterOnServer()
            }
            return
        }
        // B1: alerts default to ON, so a fresh install never passes through
        // `setAlertsEnabled(true)`. Ask iOS here the first time a signed-in
        // operator reaches this point, then apply the normal policy.
        if PushRegistrationPolicy.shouldRequestPermission(
            alertsEnabled: alertsEnabled,
            permission: permission,
            signedIn: signedIn
        ) {
            await requestPermissionIfNotDetermined()
        }
        guard PushRegistrationPolicy.shouldRegister(
            alertsEnabled: alertsEnabled,
            permission: permission,
            signedIn: signedIn
        ) else { return }
        // iOS answers with didRegisterForRemoteNotificationsWithDeviceToken,
        // which lands in handleDeviceToken and posts it to the server.
        platform.registerForRemoteNotifications()
    }

    /// The in-app toggle. ON asks iOS for permission if needed and registers;
    /// OFF is persisted first, then the server registration is deleted.
    public func setAlertsEnabled(_ enabled: Bool) async {
        lastErrorMessage = nil
        isWorking = true
        defer { isWorking = false }
        alertsEnabled = enabled
        preferences.alertsEnabled = enabled
        if enabled {
            preferences.unregisterPending = false
            await requestPermissionIfNotDetermined()
            await syncRegistration()
        } else {
            preferences.unregisterPending = true
            platform.unregisterForRemoteNotifications()
            state = .notRegistered
            if signedIn {
                await unregisterOnServer()
            }
        }
    }

    /// "Allow notifications" in Settings while iOS has not been asked yet.
    public func requestPermissionNow() async {
        await setAlertsEnabled(true)
    }

    /// Shows the iOS prompt once when the answer is still `.notDetermined`,
    /// then re-reads the real answer.
    private func requestPermissionIfNotDetermined() async {
        guard !isRequestingPermission else { return }
        isRequestingPermission = true
        defer { isRequestingPermission = false }
        let current = await platform.permission()
        guard current == .notDetermined else {
            permission = current
            return
        }
        do {
            _ = try await platform.requestPermission()
        } catch {
            lastErrorMessage = AdminFormatting.errorMessage(for: error)
        }
        await refreshAuthorizationStatus()
    }

    /// Backwards-compatible wrappers.
    public func enable() async throws { await setAlertsEnabled(true) }
    public func disable() async throws { await setAlertsEnabled(false) }

    public func handleDeviceToken(_ deviceToken: Data) async {
        // A late callback after the operator turned alerts off, or after
        // sign-out, must not re-create the server registration.
        guard alertsEnabled, signedIn else { return }
        guard let client else {
            state = .notRegistered
            lastErrorMessage = PushManagerError.notConfigured.localizedDescription
            return
        }

        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        do {
            try await client.registerAPNs(token: token, environment: environment.value)
            lastErrorMessage = nil
            state = .registered
            record(succeeded: true, message: "Registered with the server")
        } catch {
            state = .notRegistered
            let message = AdminFormatting.errorMessage(for: error)
            lastErrorMessage = message
            record(succeeded: false, message: Self.describe(error, message: message))
        }
    }

    public func handleRegistrationError(_ error: Error) {
        let message = error.localizedDescription
        state = .notRegistered
        lastErrorMessage = message
        record(succeeded: false, message: "iOS could not register for push: \(message)")
    }

    public func clearBadge() {
        platform.clearBadge()
    }

    private func unregisterOnServer() async {
        guard let client else { return }
        do {
            try await client.unregisterAPNs()
            preferences.unregisterPending = false
            record(succeeded: true, message: "Alerts turned off on the server")
        } catch {
            let message = AdminFormatting.errorMessage(for: error)
            lastErrorMessage = "Alerts are off on this phone, but the server could not be told yet (\(message)). It will retry."
            record(succeeded: false, message: Self.describe(error, message: message))
        }
    }

    private func record(succeeded: Bool, message: String) {
        let record = PushRegistrationRecord(
            date: now(),
            succeeded: succeeded,
            message: message,
            environment: environment.value
        )
        lastRegistration = record
        preferences.lastRegistration = record
    }

    private static func describe(_ error: Error, message: String) -> String {
        if let detail = AdminFormatting.diagnosticDetail(for: error) {
            return "\(message) (\(detail))"
        }
        return message
    }
}

#if canImport(UIKit)
/// Foreground presentation and tap routing (C3). Installed by the app
/// delegate in `didFinishLaunching`, so a tap that cold-starts the app is
/// still delivered; the router holds it until the UI is ready.
public final class PushNotificationDelegate: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    public static let shared = PushNotificationDelegate()

    public func install() {
        UNUserNotificationCenter.current().delegate = self
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        let route = PushRoute.from(userInfo: response.notification.request.content.userInfo)
        await MainActor.run {
            PushRouter.shared.deliver(route)
        }
    }
}
#endif
