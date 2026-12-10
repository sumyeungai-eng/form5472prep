import SwiftUI

#if canImport(UIKit)
import UIKit
#endif

@MainActor
public struct SettingsView: View {
    private let client: APIClient
    @ObservedObject private var authManager: AuthManager
    @ObservedObject private var pushManager: PushManager
    @ObservedObject private var appLock: AppLockManager

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var isConfirmingSignOut = false
    @State private var serverHost = "—"
    /// Set when Settings is presented as a sheet: shows a Done button.
    private let onClose: (() -> Void)?

    public init(
        client: APIClient,
        authManager: AuthManager,
        pushManager: PushManager = .shared,
        appLock: AppLockManager = .shared,
        onClose: (() -> Void)? = nil
    ) {
        self.client = client
        self.authManager = authManager
        self.pushManager = pushManager
        self.appLock = appLock
        self.onClose = onClose
    }

    public var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                AdminScreenHeader("Settings", eyebrow: "ACCOUNT") {
                    HStack(spacing: 4) {
                        AdminAccountMenu(
                            email: profile?.email,
                            isConfirmingSignOut: $isConfirmingSignOut
                        )
                        if let onClose {
                            Button("Done", action: onClose)
                                .font(.body.weight(.semibold))
                                .frame(minWidth: 44, minHeight: 44)
                                .accessibilityHint("Closes Settings")
                        }
                    }
                }

                accountCard
                notificationsCard
                securityCard
                aboutCard
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 16)
        }
        .background(AdminTheme.screenBackground)
        .adminHiddenNavigationBar()
        .foregroundStyle(AdminTheme.primaryText)
        .tint(AdminTheme.accent)
        .confirmationDialog(
            "Sign out of Form 5472 Prep?",
            isPresented: $isConfirmingSignOut,
            titleVisibility: .visible
        ) {
            Button("Sign Out", role: .destructive) {
                Task { await authManager.signOut() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("You will need to sign in again to access admin data.")
        }
        .task {
            serverHost = await client.baseURLHost()
            await pushManager.refreshAuthorizationStatus()
        }
        .onChange(of: scenePhase) { _, newPhase in
            // The operator may have changed permission in iOS Settings.
            if newPhase == .active {
                Task { await pushManager.refreshAuthorizationStatus() }
            }
        }
    }

    private var profile: AdminProfile? {
        guard case let .signedIn(profile) = authManager.state else { return nil }
        return profile
    }

    private var accountCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            cardHeading("Signed-in account", eyebrow: "ACCOUNT")
            infoRow(
                label: "Email",
                value: profile?.email ?? "Unavailable",
                systemImage: "envelope"
            )
            Divider().overlay(AdminTheme.cardBorder)
            infoRow(
                label: "Authentication",
                value: "Signed in via \(profile?.via.capitalized ?? "Unknown")",
                systemImage: "checkmark.shield"
            )
            if let expiresAt = authManager.sessionExpiresAt {
                Divider().overlay(AdminTheme.cardBorder)
                infoRow(
                    label: "Session",
                    value: "Session expires \(expiresAt.formatted(date: .abbreviated, time: .shortened))",
                    systemImage: "clock"
                )
            }
        }
        .card()
    }

    private var notificationsCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            cardHeading("Push notifications", eyebrow: "ALERTS")

            Toggle(
                "Order & status alerts",
                isOn: Binding(
                    get: { pushManager.alertsEnabled },
                    set: { enabled in
                        Task { await pushManager.setAlertsEnabled(enabled) }
                    }
                )
            )
            .font(.body.weight(.semibold))
            .disabled(pushManager.isWorking)
            .accessibilityHint("Controls alerts for orders, signatures, faxes and messages")

            Divider().overlay(AdminTheme.cardBorder)
            infoRow(
                label: "iOS permission",
                value: pushManager.permission.label,
                systemImage: "bell.badge"
            )
            if pushManager.alertsEnabled, pushManager.permission == .notDetermined {
                // B1: iOS has not been asked yet (for example a fresh
                // install before the first sign-in finished).
                Label(
                    "iOS has not been asked to allow alerts on this iPhone yet, so nothing will arrive until you allow them.",
                    systemImage: "bell.slash"
                )
                .font(.footnote)
                .foregroundStyle(AdminTheme.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
                Button {
                    Task { await pushManager.requestPermissionNow() }
                } label: {
                    Label("Allow notifications", systemImage: "bell.badge")
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(AdminSecondaryButtonStyle())
                .disabled(pushManager.isWorking)
            }
            if pushManager.alertsEnabled, pushManager.permission == .denied {
                Label(
                    "Alerts are on here but off in iOS Settings, so nothing will arrive. Turn them on in Settings › Notifications.",
                    systemImage: "exclamationmark.triangle.fill"
                )
                .font(.footnote)
                .foregroundStyle(dangerColor)
                .fixedSize(horizontal: false, vertical: true)
                if let settingsURL = Self.notificationSettingsURL {
                    Button {
                        openURL(settingsURL)
                    } label: {
                        Label("Open iOS Settings", systemImage: "gear")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(AdminSecondaryButtonStyle())
                    .accessibilityHint("Opens this app's notification settings in iOS Settings")
                }
            }

            Divider().overlay(AdminTheme.cardBorder)
            infoRow(
                label: "Last server registration",
                value: registrationSummary,
                systemImage: registrationIcon
            )
            Divider().overlay(AdminTheme.cardBorder)
            infoRow(
                label: "APNs environment",
                value: pushManager.environment.label,
                systemImage: "antenna.radiowaves.left.and.right"
            )

            if pushManager.isWorking {
                Label("Updating notification settings…", systemImage: "arrow.triangle.2.circlepath")
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.secondaryText)
            } else if let message = pushManager.lastErrorMessage {
                Label(message, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(dangerColor)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .card()
    }

    /// This app's page in iOS Settings (notifications), where a denied
    /// permission can be turned back on.
    private static var notificationSettingsURL: URL? {
#if canImport(UIKit)
        URL(string: UIApplication.openNotificationSettingsURLString)
#else
        nil
#endif
    }

    private var registrationSummary: String {
        guard let record = pushManager.lastRegistration else {
            return pushManager.alertsEnabled ? "Not registered yet" : "Never registered"
        }
        let when = record.date.formatted(date: .abbreviated, time: .shortened)
        return record.succeeded
            ? "\(record.message) · \(when)"
            : "Failed · \(when)\n\(record.message)"
    }

    private var registrationIcon: String {
        guard let record = pushManager.lastRegistration else { return "icloud.slash" }
        return record.succeeded ? "checkmark.icloud" : "exclamationmark.icloud"
    }

    private var securityCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            cardHeading("App lock", eyebrow: "SECURITY")
            Toggle(
                "Require \(appLock.methodName)",
                isOn: Binding(
                    get: { appLock.enabled },
                    set: { appLock.setEnabled($0) }
                )
            )
            .font(.body.weight(.semibold))
            .disabled(!appLock.deviceHasPasscode)
            Text(lockExplanation)
                .font(.footnote)
                .foregroundStyle(appLock.deviceHasPasscode ? AdminTheme.secondaryText : dangerColor)
                .fixedSize(horizontal: false, vertical: true)
        }
        .card()
    }

    private var lockExplanation: String {
        if !appLock.deviceHasPasscode {
            return "This device has no passcode, so the app cannot lock. Set a passcode in iOS Settings to protect customer data."
        }
        return appLock.enabled
            ? "Asked when the app opens and after more than 2 minutes in the background."
            : "Off: anyone holding this unlocked phone can open the app."
    }

    private var dangerColor: Color {
        colorScheme == .dark ? AdminTheme.dangerOnDark : AdminTheme.danger
    }

    private var aboutCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            cardHeading("Application details", eyebrow: "ABOUT")
            infoRow(label: "App", value: appName, systemImage: "app")
            Divider().overlay(AdminTheme.cardBorder)
            infoRow(
                label: "Version",
                value: "\(version) (\(build))",
                systemImage: "number"
            )
            Divider().overlay(AdminTheme.cardBorder)
            infoRow(
                label: "Server",
                value: serverHost,
                systemImage: "network"
            )
        }
        .card()
    }

    private func cardHeading(_ title: String, eyebrow: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            AdminEyebrow(eyebrow)
            Text(title)
                .font(.title3.weight(.semibold))
                .fontDesign(.serif)
        }
    }

    private func infoRow(label: String, value: String, systemImage: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: systemImage)
                .foregroundStyle(AdminTheme.accent)
                .frame(width: 24, height: 24)
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 3) {
                Text(label)
                    .font(.caption)
                    .foregroundStyle(AdminTheme.secondaryText)
                Text(value)
                    .font(.body)
                    .foregroundStyle(AdminTheme.primaryText)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private var appName: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
            ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String
            ?? "Form 5472 Prep"
    }

    private var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
            ?? "—"
    }

    private var build: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
            ?? "—"
    }
}
