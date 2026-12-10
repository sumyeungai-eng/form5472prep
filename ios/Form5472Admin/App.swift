import AdminKit
import OSLog
import SwiftUI

#if canImport(UIKit)
import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Installed before launch finishes, so a notification tap that
        // cold-starts the app is still delivered (PushRouter holds it until
        // the operator is signed in and unlocked).
        PushNotificationDelegate.shared.install()
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Task { @MainActor in
            await PushManager.shared.handleDeviceToken(deviceToken)
        }
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        Logger(
            subsystem: "com.form5472prep.admin",
            category: "PushNotifications"
        ).error("Remote notification registration failed: \(error.localizedDescription, privacy: .public)")
        Task { @MainActor in
            PushManager.shared.handleRegistrationError(error)
        }
    }
}
#endif

@main
@MainActor
struct Form5472AdminApp: App {
    @StateObject private var authManager: AuthManager
    @StateObject private var pushManager = PushManager.shared
    @StateObject private var pushRouter = PushRouter.shared
    @StateObject private var appLock = AppLockManager.shared

#if canImport(UIKit)
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
#endif

    init() {
#if canImport(UIKit)
        let deviceName = UIDevice.current.name
#else
        let deviceName = "Apple device"
#endif
        if FixtureMode.isActive {
            let tokenStore = InMemoryTokenStore(initial: "fixture-token")
            let client = APIClient(
                baseURL: URL(string: "https://www.form5472prep.com")!,
                tokenStore: tokenStore,
                session: FixtureMode.makeSession()
            )
            PushManager.shared.configure(client: client)
            _authManager = StateObject(
                wrappedValue: AuthManager(
                    client: client,
                    tokenStore: tokenStore,
                    deviceName: deviceName
                )
            )
            return
        }

        let tokenStore = KeychainTokenStore(service: "com.form5472prep.admin.device-token")
        // The default client uses an ephemeral URLSession (no cache, no cookies).
        let client = APIClient(
            baseURL: URL(string: "https://www.form5472prep.com")!,
            tokenStore: tokenStore
        )
        PushManager.shared.configure(client: client)
        _authManager = StateObject(
            wrappedValue: AuthManager(
                client: client,
                tokenStore: tokenStore,
                deviceName: deviceName
            )
        )
    }

    var body: some Scene {
        WindowGroup {
            // RootView registers push after every sign-in (and on launch),
            // routes notification taps, runs the app lock and the privacy cover.
            RootView(
                authManager: authManager,
                pushManager: pushManager,
                router: pushRouter,
                appLock: appLock
            )
            .task {
                await authManager.restore()
            }
        }
    }
}
