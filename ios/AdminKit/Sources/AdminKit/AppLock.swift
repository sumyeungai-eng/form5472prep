import Combine
import Foundation
import SwiftUI

#if canImport(LocalAuthentication)
import LocalAuthentication
#endif

#if canImport(UIKit)
import UIKit
#endif

// MARK: - Policy (F1)

/// When the app must ask for Face ID / Touch ID / passcode. Pure, so the
/// timing rules are tested without a device.
public struct AppLockPolicy: Sendable, Equatable {
    /// Returning after more than this long in the background locks the app.
    public static let backgroundGrace: TimeInterval = 120

    public var enabled: Bool
    public var deviceHasPasscode: Bool

    public init(enabled: Bool, deviceHasPasscode: Bool) {
        self.enabled = enabled
        self.deviceHasPasscode = deviceHasPasscode
    }

    /// Locking is only possible (and only meaningful) with a device passcode.
    public var isActive: Bool { enabled && deviceHasPasscode }

    public func locksOnColdLaunch() -> Bool {
        isActive
    }

    public func locksOnReturn(backgroundedAt: Date?, now: Date) -> Bool {
        guard isActive, let backgroundedAt else { return false }
        return now.timeIntervalSince(backgroundedAt) > Self.backgroundGrace
    }
}

/// The scene phases the lock cares about (mirrors SwiftUI's `ScenePhase`,
/// kept separate so the lifecycle stays a pure, testable value).
public enum AppLockScenePhase: Sendable, Equatable {
    case active
    case inactive
    case background
}

/// The lock's state machine. Pure, so the ordering rules are tested without
/// a device:
/// - S7: returning from the background is decided on the first transition
///   out of `.background` (normally background→inactive), while the privacy
///   cover is still up, so the lock is already engaged when the cover drops.
/// - S4: the automatic Face ID prompt is shown at most once per lock event.
///   Face ID's own sheet makes the scene inactive→active again, so without
///   this a cancel or failure would immediately re-prompt in a loop. The
///   flag resets when the app goes to the background; after a cancel or a
///   failure only the visible Unlock button prompts again.
public struct AppLockLifecycle: Sendable, Equatable {
    public private(set) var isLocked: Bool
    public private(set) var backgroundedAt: Date?
    public private(set) var hasAutoPrompted = false

    public init(isLocked: Bool) {
        self.isLocked = isLocked
    }

    public mutating func phaseChanged(
        from oldPhase: AppLockScenePhase,
        to newPhase: AppLockScenePhase,
        policy: AppLockPolicy,
        now: Date
    ) {
        if newPhase == .background {
            if backgroundedAt == nil { backgroundedAt = now }
            hasAutoPrompted = false
            return
        }
        if !policy.isActive {
            // No passcode any more (or lock turned off): nothing can unlock.
            isLocked = false
            backgroundedAt = nil
            return
        }
        if oldPhase == .background || backgroundedAt != nil {
            if policy.locksOnReturn(backgroundedAt: backgroundedAt, now: now) {
                lock()
            }
            backgroundedAt = nil
        }
    }

    /// True once per lock event: the caller shows the Face ID prompt.
    public mutating func consumeAutoPrompt() -> Bool {
        guard isLocked, !hasAutoPrompted else { return false }
        hasAutoPrompted = true
        return true
    }

    public mutating func lock() {
        if !isLocked { hasAutoPrompted = false }
        isLocked = true
    }

    public mutating func unlock() {
        isLocked = false
    }
}

// MARK: - Device authentication seam

public enum DeviceAuthenticationResult: Sendable, Equatable {
    case success
    case cancelled
    case failed(String)
}

@MainActor
public protocol DeviceAuthenticator: AnyObject {
    /// False when the device has no passcode (or biometrics/passcode are
    /// unavailable), so the app cannot lock.
    func canAuthenticate() -> Bool
    func authenticate(reason: String) async -> DeviceAuthenticationResult
    /// "Face ID", "Touch ID", "Optic ID" or "Passcode".
    var methodName: String { get }
}

@MainActor
public final class SystemDeviceAuthenticator: DeviceAuthenticator {
    public init() {}

    public func canAuthenticate() -> Bool {
#if canImport(LocalAuthentication)
        var error: NSError?
        return LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
#else
        return false
#endif
    }

    public func authenticate(reason: String) async -> DeviceAuthenticationResult {
#if canImport(LocalAuthentication)
        let context = LAContext()
        do {
            let ok = try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
            return ok ? .success : .failed("Authentication failed.")
        } catch let error as LAError {
            switch error.code {
            case .userCancel, .appCancel, .systemCancel:
                return .cancelled
            default:
                return .failed(error.localizedDescription)
            }
        } catch {
            return .failed(error.localizedDescription)
        }
#else
        return .failed("Device authentication is not available.")
#endif
    }

    public var methodName: String {
#if canImport(LocalAuthentication)
        let context = LAContext()
        var error: NSError?
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        switch context.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        case .opticID: return "Optic ID"
        default: return "Passcode"
        }
#else
        return "Passcode"
#endif
    }
}

// MARK: - Manager

/// App lock state. Locked on cold launch and after more than two minutes in
/// the background (when enabled and the device has a passcode).
@MainActor
public final class AppLockManager: ObservableObject {
    public static let shared = AppLockManager()

    @Published public private(set) var lifecycle: AppLockLifecycle
    public var isLocked: Bool { lifecycle.isLocked }
    @Published public private(set) var isAuthenticating = false
    @Published public private(set) var lastError: String?
    @Published public private(set) var enabled: Bool
    @Published public private(set) var deviceHasPasscode: Bool

    private let authenticator: DeviceAuthenticator
    private let defaults: UserDefaults
    private let enabledKey: String
    private let now: () -> Date

    public init(
        authenticator: DeviceAuthenticator? = nil,
        defaults: UserDefaults = .standard,
        enabledKey: String = "AdminKit.appLock.enabled",
        now: @escaping () -> Date = Date.init
    ) {
        let authenticator = authenticator ?? SystemDeviceAuthenticator()
        self.authenticator = authenticator
        self.defaults = defaults
        self.enabledKey = enabledKey
        self.now = now
        let enabled = defaults.object(forKey: enabledKey) as? Bool ?? true
        let hasPasscode = authenticator.canAuthenticate()
        self.enabled = enabled
        deviceHasPasscode = hasPasscode
        lifecycle = AppLockLifecycle(
            isLocked: AppLockPolicy(enabled: enabled, deviceHasPasscode: hasPasscode).locksOnColdLaunch()
        )
    }

    public var policy: AppLockPolicy {
        AppLockPolicy(enabled: enabled, deviceHasPasscode: deviceHasPasscode)
    }

    public var methodName: String { authenticator.methodName }

    public func setEnabled(_ newValue: Bool) {
        enabled = newValue
        defaults.set(newValue, forKey: enabledKey)
        if !newValue { lifecycle.unlock() }
    }

    /// Every scene phase change. Leaving the background re-checks the
    /// passcode (it may have been removed or added in iOS Settings) and locks
    /// if the grace period passed — on background→inactive, while the
    /// privacy cover is still showing (S7).
    public func scenePhaseChanged(from oldPhase: AppLockScenePhase, to newPhase: AppLockScenePhase) {
        if newPhase != .background {
            deviceHasPasscode = authenticator.canAuthenticate()
        }
        lifecycle.phaseChanged(from: oldPhase, to: newPhase, policy: policy, now: now())
    }

    public func didEnterBackground() {
        scenePhaseChanged(from: .inactive, to: .background)
    }

    /// Back to `.active` (kept for callers that only see `.active`).
    public func didBecomeActive() {
        scenePhaseChanged(from: .inactive, to: .active)
    }

    /// No session (signed out): there is nothing to protect, and the operator
    /// proves who they are with their password anyway.
    public func sessionEnded() {
        lifecycle.unlock()
    }

    /// The automatic prompt on launch / return: at most once per lock event
    /// (S4). The Unlock button calls `unlock()` directly.
    public func autoUnlockIfNeeded() async {
        guard !isAuthenticating, lifecycle.consumeAutoPrompt() else { return }
        await unlock()
    }

    public func unlock() async {
        guard isLocked, !isAuthenticating else { return }
        guard policy.isActive else {
            lifecycle.unlock()
            return
        }
        isAuthenticating = true
        lastError = nil
        defer { isAuthenticating = false }
        switch await authenticator.authenticate(reason: "Unlock Form 5472 Prep admin to see customer data.") {
        case .success:
            lifecycle.unlock()
        case .cancelled:
            break
        case let .failed(message):
            lastError = message
        }
    }
}

// MARK: - Shield views (F1/F2)

/// Branded, opaque. Shown over everything (sheets included) while the scene
/// is not active, so the app-switcher snapshot holds no customer data.
struct PrivacyCoverView: View {
    var body: some View {
        ZStack {
            AdminTheme.ink.ignoresSafeArea()
            VStack(spacing: 12) {
                AdminEyebrow("ADMIN", color: AdminTheme.seal)
                Text("Form 5472 Prep")
                    .font(.largeTitle.weight(.semibold))
                    .fontDesign(.serif)
                    .foregroundStyle(AdminTheme.onDark)
            }
        }
        .accessibilityHidden(true)
    }
}

struct AppLockView: View {
    @ObservedObject var lock: AppLockManager

    var body: some View {
        ZStack {
            AdminTheme.ink.ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "lock.fill")
                    .font(.largeTitle)
                    .foregroundStyle(AdminTheme.seal)
                    .accessibilityHidden(true)
                AdminEyebrow("LOCKED", color: AdminTheme.seal)
                Text("Form 5472 Prep")
                    .font(.largeTitle.weight(.semibold))
                    .fontDesign(.serif)
                    .foregroundStyle(AdminTheme.onDark)
                Text("Unlock with \(lock.methodName) to see customer data.")
                    .font(.subheadline)
                    .foregroundStyle(AdminTheme.onDark.opacity(0.7))
                    .multilineTextAlignment(.center)
                if let error = lock.lastError {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(AdminTheme.dangerOnDark)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button {
                    Task { await lock.unlock() }
                } label: {
                    Label("Unlock", systemImage: "faceid")
                }
                .buttonStyle(AdminPrimaryButtonStyle())
                .fixedSize()
                .disabled(lock.isAuthenticating)
            }
            .padding(32)
        }
    }
}

struct SecurityShieldView: View {
    @ObservedObject var lock: AppLockManager
    @ObservedObject var state: SecurityShieldState

    var body: some View {
        Group {
            if state.showLock {
                AppLockView(lock: lock)
            } else {
                PrivacyCoverView()
            }
        }
    }
}

@MainActor
final class SecurityShieldState: ObservableObject {
    @Published var showLock = false
    @Published var showCover = false
}

/// Puts the shield in its own window above the app's window, so it also
/// covers sheets (PDF preview, application sheet), which a SwiftUI overlay on
/// the root view would not.
@MainActor
public final class SecurityShieldController {
    public static let shared = SecurityShieldController()

    private let state = SecurityShieldState()
#if canImport(UIKit)
    private var window: UIWindow?
#endif

    public init() {}

    public func update(lock: AppLockManager, showLock: Bool, showCover: Bool) {
        state.showLock = showLock
        state.showCover = showCover
#if canImport(UIKit)
        let visible = showLock || showCover
        if visible, window == nil {
            guard let scene = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState != .unattached })
                ?? UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first
            else { return }
            let shieldWindow = UIWindow(windowScene: scene)
            shieldWindow.windowLevel = .alert + 1
            let host = UIHostingController(rootView: SecurityShieldView(lock: lock, state: state))
            host.view.backgroundColor = UIColor(AdminTheme.ink)
            shieldWindow.rootViewController = host
            window = shieldWindow
        }
        guard let window else { return }
        if visible {
            window.isHidden = false
            if showLock { window.makeKeyAndVisible() }
        } else {
            let wasKey = window.isKeyWindow
            window.isHidden = true
            if wasKey {
                window.windowScene?.windows.first(where: { $0 !== window && !$0.isHidden })?.makeKey()
            }
        }
#endif
    }
}
