import SwiftUI

private extension Notification.Name {
    static let adminSignInAttemptDidStart = Notification.Name(
        "AdminKit.adminSignInAttemptDidStart"
    )
}

public struct SignInView: View {
    @ObservedObject private var authManager: AuthManager
    @State private var email = ""
    @State private var password = ""
    @State private var errorMessage: String?
    @State private var isSigningIn = false
    @FocusState private var focusedField: Field?

    private enum Field {
        case email
        case password
    }

    public init(authManager: AuthManager) {
        self.authManager = authManager
    }

    public var body: some View {
        NavigationStack {
            ZStack(alignment: .top) {
                AdminTheme.ink
                    .ignoresSafeArea()

                RadialGradient(
                    colors: [
                        AdminTheme.accentFixed.opacity(0.52),
                        AdminTheme.accentFixed.opacity(0.12),
                        .clear,
                    ],
                    center: UnitPoint(x: 0.12, y: 0.04),
                    startRadius: 8,
                    endRadius: 430
                )
                .ignoresSafeArea()

                Rectangle()
                    .fill(AdminTheme.seal.opacity(0.50))
                    .frame(height: 1)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .ignoresSafeArea(.container, edges: .horizontal)

                ScrollView {
                    VStack(alignment: .leading, spacing: 28) {
                        VStack(alignment: .leading, spacing: 8) {
                            AdminEyebrow("ADMIN", color: AdminTheme.seal)
                            Text("Form 5472 Prep")
                                .font(.largeTitle.weight(.semibold))
                                .fontDesign(.serif)
                                .foregroundStyle(AdminTheme.onDark)
                                .accessibilityAddTraits(.isHeader)
                            Text("Secure access to filings and operations.")
                                .font(.subheadline)
                                .foregroundStyle(AdminTheme.onDark.opacity(0.68))
                        }

                        if let notice = authManager.sessionNotice {
                            Label {
                                Text(notice)
                                    .fixedSize(horizontal: false, vertical: true)
                            } icon: {
                                Image(systemName: "clock.badge.exclamationmark")
                            }
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(AdminTheme.onDark)
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(
                                AdminTheme.seal.opacity(0.18),
                                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(AdminTheme.seal.opacity(0.45), lineWidth: 1)
                            )
                            .accessibilityLabel("Session expired: \(notice)")
                        }

                        signInSection(
                            eyebrow: "SIGN IN",
                            description: "Sign in with your admin email and password."
                        ) {
                            emailField
                            passwordField

                            Button {
                                signIn()
                            } label: {
                                Label("Sign In", systemImage: "arrow.right.circle.fill")
                            }
                            .buttonStyle(AdminPrimaryButtonStyle())
                            .disabled(
                                isSigningIn
                                    || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                    || password.trimmingCharacters(in: .whitespacesAndNewlines)
                                        .isEmpty
                            )
                        }

                        if let errorMessage {
                            Label {
                                Text(errorMessage)
                                    .fixedSize(horizontal: false, vertical: true)
                            } icon: {
                                Image(systemName: "exclamationmark.triangle.fill")
                            }
                            .font(.footnote)
                            .foregroundStyle(AdminTheme.dangerOnDark)
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(
                                AdminTheme.danger.opacity(0.14),
                                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(AdminTheme.danger.opacity(0.30), lineWidth: 1)
                            )
                            .accessibilityLabel("Sign-in error: \(errorMessage)")
                        }
                    }
                    .frame(maxWidth: 520)
                    .padding(.horizontal, 24)
                    .padding(.top, 16)
                    .padding(.bottom, 32)
                    .frame(maxWidth: .infinity)
                }
                .scrollDismissesKeyboard(.interactively)
            }
            .adminHiddenNavigationBar()
            .disabled(isSigningIn)
            .overlay {
                if isSigningIn {
                    ProgressView()
                        .tint(AdminTheme.onDark)
                        .padding(18)
                        .background(
                            AdminTheme.ink800.opacity(0.92),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .stroke(AdminTheme.onDark.opacity(0.15), lineWidth: 1)
                        )
                }
            }
        }
    }

    private func signInSection<Content: View>(
        eyebrow: String,
        description: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 5) {
                AdminEyebrow(eyebrow, color: AdminTheme.onDark.opacity(0.72))
                Text(description)
                    .font(.subheadline)
                    .foregroundStyle(AdminTheme.onDark.opacity(0.62))
                    .fixedSize(horizontal: false, vertical: true)
            }

            content()
        }
        .padding(.vertical, 20)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(AdminTheme.onDark.opacity(0.14))
                .frame(height: 1)
        }
    }

    @ViewBuilder
    private var emailField: some View {
#if os(iOS)
        TextField(
            "",
            text: $email,
            prompt: Text("Admin email").foregroundStyle(AdminTheme.onDark.opacity(0.52))
        )
            .textContentType(.username)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .keyboardType(.emailAddress)
            .submitLabel(.next)
            .focused($focusedField, equals: .email)
            .onSubmit {
                focusedField = .password
            }
            .adminDarkField()
#else
        TextField(
            "",
            text: $email,
            prompt: Text("Admin email").foregroundStyle(AdminTheme.onDark.opacity(0.52))
        )
            .submitLabel(.next)
            .focused($focusedField, equals: .email)
            .onSubmit {
                focusedField = .password
            }
            .adminDarkField()
#endif
    }

    @ViewBuilder
    private var passwordField: some View {
        SecureField(
            "",
            text: $password,
            prompt: Text("Password").foregroundStyle(AdminTheme.onDark.opacity(0.52))
        )
        .textContentType(.password)
        .submitLabel(.go)
        .focused($focusedField, equals: .password)
        .onSubmit {
            signIn()
        }
        .adminDarkField()
    }

    private func signIn() {
        guard
            !isSigningIn,
            !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            !password.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return }

        errorMessage = nil
        focusedField = nil
        isSigningIn = true
        NotificationCenter.default.post(name: .adminSignInAttemptDidStart, object: nil)
        let submittedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let submittedPassword = password
        Task {
            defer { isSigningIn = false }
            do {
                try await authManager.signIn(
                    email: submittedEmail,
                    password: submittedPassword
                )
            } catch {
                errorMessage = Self.message(for: error)
            }
        }
    }

    private static func message(for error: Error) -> String {
        if case let APIError.server(code, _, _) = error {
            switch code {
            case "invalid_credentials":
                return "Email or password is incorrect."
            case "rate_limited":
                return "Too many attempts. Please wait a moment and try again."
            default:
                break
            }
        }
        if case APIError.transport = error {
            return "Network error. Check your connection and try again."
        }
        return AdminFormatting.errorMessage(for: error)
    }
}

public struct RootView: View {
    @ObservedObject private var authManager: AuthManager
    @ObservedObject private var pushManager: PushManager
    @ObservedObject private var router: PushRouter
    @ObservedObject private var appLock: AppLockManager
    @State private var incomingLinkError: String?
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase

    public init(
        authManager: AuthManager,
        pushManager: PushManager = .shared,
        router: PushRouter = .shared,
        appLock: AppLockManager = .shared
    ) {
        self.authManager = authManager
        self.pushManager = pushManager
        self.router = router
        self.appLock = appLock
    }

    private enum SessionPhase: Equatable {
        case checking
        case signedOut
        case signedIn
    }

    private struct ShieldState: Equatable {
        let cover: Bool
        let lock: Bool
    }

    private var sessionPhase: SessionPhase {
        switch authManager.state {
        case .unknown: .checking
        case .signedOut: .signedOut
        case .signedIn: .signedIn
        }
    }

    /// Changes on the launch restore and on every completed sign-in (also a
    /// magic link exchanged while already signed in); nil while signed out.
    private var pushSessionKey: Int? {
        sessionPhase == .signedIn ? authManager.signInGeneration : nil
    }

    /// The lock covers everything while a session exists or may exist.
    private var showsLock: Bool {
        appLock.isLocked && sessionPhase != .signedOut
    }

    private var shieldState: ShieldState {
        ShieldState(cover: scenePhase != .active, lock: showsLock)
    }

    public var body: some View {
        Group {
            switch authManager.state {
            case .unknown:
                if let failure = authManager.restoreFailure {
                    SessionCheckFailedView(
                        failure: failure,
                        isRetrying: authManager.isRestoring,
                        retry: { Task { await authManager.restore() } },
                        signOut: { Task { await authManager.signOut() } }
                    )
                } else {
                    ProgressView("Checking sign-in…")
                        .foregroundStyle(AdminTheme.primaryText)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(AdminTheme.screenBackground)
                }
            case .signedOut:
                SignInView(authManager: authManager)
            case .signedIn:
                AdminTabView(
                    client: authManager.client,
                    authManager: authManager,
                    router: router,
                    appLock: appLock
                )
            }
        }
        .safeAreaInset(edge: .bottom) {
            if let incomingLinkError {
                HStack(spacing: 10) {
                    Label(incomingLinkError, systemImage: "exclamationmark.triangle.fill")
                        .font(.callout.weight(.medium))
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    Button {
                        self.incomingLinkError = nil
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption.weight(.semibold))
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Dismiss sign-in link error")
                }
                    .foregroundStyle(
                        colorScheme == .dark ? AdminTheme.dangerOnDark : AdminTheme.danger
                    )
                    .padding(.leading, 16)
                    .padding(.trailing, 4)
                    .frame(minHeight: 52)
                    .frame(maxWidth: .infinity)
                    .background(AdminTheme.cardSurface)
                    .overlay(alignment: .top) {
                        Rectangle()
                            .fill(AdminTheme.danger.opacity(0.30))
                            .frame(height: 1)
                    }
            }
        }
        .onReceive(
            NotificationCenter.default.publisher(for: .adminSignInAttemptDidStart)
        ) { _ in
            incomingLinkError = nil
        }
        .onChange(of: scenePhase) { oldPhase, newPhase in
            // S7: the lock decision is made on background→inactive, while
            // the privacy cover is still up.
            appLock.scenePhaseChanged(from: Self.lockPhase(oldPhase), to: Self.lockPhase(newPhase))
            switch newPhase {
            case .background:
                // S6: no shareable PDF copy survives the app leaving the
                // foreground.
                PdfShareFile.removeAll()
            case .active:
                pushManager.clearBadge()
                promptUnlockIfNeeded()
                // Back in the foreground after an offline launch: try again.
                if authManager.restoreFailure != nil, !authManager.isRestoring {
                    Task { await authManager.restore() }
                }
            default:
                break
            }
        }
        .onChange(of: sessionPhase, initial: true) { _, phase in
            switch phase {
            case .signedIn:
                // Push registration runs from `pushSessionKey` below.
                promptUnlockIfNeeded()
            case .signedOut:
                appLock.sessionEnded()
                router.resetNavigation()
                Task { await pushManager.sessionDidChange(signedIn: false) }
            case .checking:
                break
            }
        }
        .task {
            // S6: sweep share copies left behind by a crash or a kill.
            PdfShareFile.removeAll()
        }
        .onChange(of: pushSessionKey, initial: true) { _, key in
            // C1/S5: after every sign-in (password or magic link, also one
            // that replaces a live session), an offline-launch retry that
            // succeeded, and the launch restore.
            guard key != nil else { return }
            Task { await pushManager.sessionDidChange(signedIn: true) }
        }
        .onChange(of: sessionPhase == .signedIn && !appLock.isLocked, initial: true) { _, ready in
            router.setReady(ready)
        }
        .onChange(of: shieldState, initial: true) { _, state in
            SecurityShieldController.shared.update(
                lock: appLock,
                showLock: state.lock,
                showCover: state.cover
            )
        }
        .onOpenURL { url in
            incomingLinkError = nil
            Task {
                do {
                    try await authManager.handle(url: url)
                } catch {
                    incomingLinkError = "The sign-in link is invalid or has expired."
                }
            }
        }
        .tint(AdminTheme.accent)
    }

    /// S4: the automatic prompt runs at most once per lock event; after a
    /// cancel or failure only the Unlock button asks again.
    private func promptUnlockIfNeeded() {
        guard scenePhase == .active, showsLock, sessionPhase == .signedIn else {
            return
        }
        Task { await appLock.autoUnlockIfNeeded() }
    }

    private static func lockPhase(_ phase: ScenePhase) -> AppLockScenePhase {
        switch phase {
        case .active: .active
        case .background: .background
        default: .inactive
        }
    }
}

/// Launch could not confirm the stored session (offline or server trouble).
/// The session is kept; only a real 401 signs the operator out.
private struct SessionCheckFailedView: View {
    let failure: AuthManager.RestoreFailure
    let isRetrying: Bool
    let retry: () -> Void
    let signOut: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "wifi.exclamationmark")
                .font(.largeTitle)
                .foregroundStyle(AdminTheme.warning)
                .accessibilityHidden(true)
            Text("Can’t Reach Form 5472 Prep")
                .font(.title2.weight(.semibold))
                .multilineTextAlignment(.center)
            Text("You are still signed in. \(failure.message)")
                .multilineTextAlignment(.center)
                .foregroundStyle(AdminTheme.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
            if let detail = failure.detail {
                Text(detail)
                    .font(.caption)
                    .fontDesign(.monospaced)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .multilineTextAlignment(.center)
                    .textSelection(.enabled)
            }
            if isRetrying {
                ProgressView()
                    .frame(minHeight: 44)
            } else {
                Button("Retry", action: retry)
                    .buttonStyle(AdminPrimaryButtonStyle())
                    .fixedSize()
            }
            Button("Sign Out", role: .destructive, action: signOut)
                .buttonStyle(.borderless)
                .frame(minHeight: 44)
                .disabled(isRetrying)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AdminTheme.screenBackground)
        .foregroundStyle(AdminTheme.primaryText)
    }
}

@MainActor
private struct AdminTabView: View {
    let client: APIClient
    @ObservedObject var authManager: AuthManager
    @ObservedObject var router: PushRouter
    let appLock: AppLockManager
    @StateObject private var inboxBadge: InboxBadgeModel
    @Environment(\.scenePhase) private var scenePhase

    init(client: APIClient, authManager: AuthManager, router: PushRouter, appLock: AppLockManager) {
        self.client = client
        self.authManager = authManager
        self.router = router
        self.appLock = appLock
        _inboxBadge = StateObject(wrappedValue: InboxBadgeModel(client: client))
    }

    var body: some View {
        TabView(selection: $router.selectedTab) {
            NavigationStack {
                DashboardView(client: client, authManager: authManager, inboxBadge: inboxBadge)
            }
            .tabItem {
                Label("Dashboard", systemImage: "chart.bar.fill")
            }
            .tag(AdminTab.dashboard)

            NavigationStack {
                FilingsView(client: client, authManager: authManager)
                    .navigationDestination(item: $router.filingDeepLink) { link in
                        FilingDetailView(
                            filingID: link.filingID,
                            client: client,
                            authManager: authManager
                        )
                    }
            }
            .tabItem {
                Label("Filings", systemImage: "doc.text.fill")
            }
            .tag(AdminTab.filings)

            NavigationStack {
                InboxView(
                    client: client,
                    authManager: authManager,
                    router: router,
                    badge: inboxBadge
                )
            }
            .tabItem {
                Label("Inbox", systemImage: "tray.full.fill")
            }
            .badge(inboxBadge.count ?? 0)
            .tag(AdminTab.inbox)

            NavigationStack {
                ApplicationsView(
                    client: client,
                    authManager: authManager,
                    deepLink: $router.applicationDeepLink
                )
            }
            .tabItem {
                Label("Applications", systemImage: "person.text.rectangle.fill")
            }
            .tag(AdminTab.applications)

            NavigationStack {
                AnalyticsView(client: client, authManager: authManager)
            }
            .tabItem {
                Label("Analytics", systemImage: "chart.xyaxis.line")
            }
            .tag(AdminTab.analytics)
        }
        .environment(\.adminOpenSettings, AdminOpenSettingsAction { router.isShowingSettings = true })
        .sheet(isPresented: $router.isShowingSettings) {
            NavigationStack {
                SettingsView(
                    client: client,
                    authManager: authManager,
                    appLock: appLock,
                    onClose: { router.isShowingSettings = false }
                )
            }
            // Settings is already open: its own account menu must not offer it.
            .environment(\.adminOpenSettings, nil)
            .tint(AdminTheme.accent)
        }
        .onChange(of: router.selectedTab, initial: true) { _, tab in
            // Settings is no longer a tab; an old selection opens the sheet.
            if tab == .settings {
                router.selectedTab = .dashboard
                router.isShowingSettings = true
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await inboxBadge.refresh() }
            }
        }
        .task { await inboxBadge.refresh() }
        .tint(AdminTheme.accent)
    }
}
