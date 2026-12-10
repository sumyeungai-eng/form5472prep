import Combine
import Foundation

public enum AuthTokenExtractor {
    public static func extract(from input: String) -> String? {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        if trimmed.contains("://") {
            guard let components = URLComponents(string: trimmed) else { return nil }
            let encodedParts = components.percentEncodedPath
                .split(separator: "/", omittingEmptySubsequences: true)
                .map(String.init)

            let encodedToken: String
            switch components.scheme?.lowercased() {
            case "form5472admin":
                guard components.host?.lowercased() == "auth", encodedParts.count == 1 else {
                    return nil
                }
                encodedToken = encodedParts[0]
            case "https":
                guard
                    components.host?.lowercased() == "www.form5472prep.com",
                    encodedParts.count == 3,
                    encodedParts[0] == "admin",
                    encodedParts[1] == "auth"
                else {
                    return nil
                }
                encodedToken = encodedParts[2]
            default:
                return nil
            }
            return validatedPercentDecodedToken(encodedToken)
        }

        guard !trimmed.contains("/") else { return nil }
        return validatedPercentDecodedToken(trimmed)
    }

    private static func validatedPercentDecodedToken(_ encodedToken: String) -> String? {
        guard let token = encodedToken.removingPercentEncoding, !token.isEmpty else {
            return nil
        }
        guard token.unicodeScalars.allSatisfy({
            !CharacterSet.whitespacesAndNewlines.contains($0)
                && !CharacterSet.controlCharacters.contains($0)
        }) else {
            return nil
        }
        return token
    }
}

@MainActor
public final class AuthManager: ObservableObject {
    public enum State: Sendable {
        case unknown
        case signedOut
        case signedIn(AdminProfile)
    }

    /// Why the stored session could not be checked at launch (network down,
    /// server error). The session is kept; the UI offers Retry. Only a real
    /// 401 signs the operator out.
    public struct RestoreFailure: Sendable, Equatable {
        public let message: String
        public let detail: String?
    }

    public static let sessionExpiredNotice = "Your session expired. Sign in again."

    @Published public private(set) var state: State
    /// Shown on the sign-in screen after the app signed itself out because the
    /// server rejected the session.
    @Published public private(set) var sessionNotice: String?
    @Published public private(set) var restoreFailure: RestoreFailure?
    @Published public private(set) var isRestoring = false
    /// The device token's expiry as reported by login/exchange (C6). nil when
    /// the server never said (for example a session from an older build):
    /// nothing is shown then, an expiry is never invented.
    @Published public private(set) var sessionExpiresAt: Date?
    /// Bumped by every completed sign-in (password or magic link), including
    /// one that replaces a session while the app is already signed in, so the
    /// UI runs the post-sign-in work (push registration) even when the
    /// signed-in/out phase itself did not change (S5).
    @Published public private(set) var signInGeneration = 0

    public let client: APIClient
    /// Unsent customer-message drafts (memory only), kept across a
    /// session-expired re-login in the same process.
    public let messageDrafts = MessageDraftStore()

    private let tokenStore: any TokenStore
    private let deviceName: String
    private let signOutNetworkBudget: Duration
    private let expiryStore: any SessionExpiryStore
    private var isSigningOut = false

    public init(
        client: APIClient,
        tokenStore: any TokenStore,
        deviceName: String = "iPhone",
        signOutNetworkBudget: Duration = .seconds(2),
        expiryStore: any SessionExpiryStore = UserDefaultsSessionExpiryStore()
    ) {
        self.client = client
        self.tokenStore = tokenStore
        self.deviceName = deviceName
        self.signOutNetworkBudget = signOutNetworkBudget
        self.expiryStore = expiryStore
        state = .unknown
        client.setUnauthorizedHandler { [weak self] rejectedToken in
            await self?.sessionRejected(token: rejectedToken)
        }
    }

    public var isSignedIn: Bool {
        if case .signedIn = state { return true }
        return false
    }

    public func restore() async {
        isRestoring = true
        defer { isRestoring = false }
        let storedToken: String?
        do {
            storedToken = try tokenStore.read()
        } catch {
            restoreFailure = RestoreFailure(
                message: "The saved session could not be read from the Keychain.",
                detail: String(describing: type(of: error))
            )
            return
        }
        guard let storedToken, !storedToken.isEmpty else {
            restoreFailure = nil
            setExpiry(nil)
            state = .signedOut
            return
        }
        do {
            let profile = try await client.me()
            restoreFailure = nil
            sessionExpiresAt = expiryStore.read()
            state = .signedIn(profile)
        } catch APIError.unauthorized {
            restoreFailure = nil
            if let current = try? tokenStore.read(), current != storedToken {
                // A sign-in finished while this check was in flight.
                return
            }
            try? tokenStore.clear()
            setExpiry(nil)
            sessionNotice = Self.sessionExpiredNotice
            state = .signedOut
        } catch {
            // Offline or server trouble: keep the stored session and let the
            // operator retry instead of showing the sign-in screen.
            restoreFailure = RestoreFailure(
                message: AdminFormatting.errorMessage(for: error),
                detail: AdminFormatting.diagnosticDetail(for: error)
            )
        }
    }

    public func requestLink(email: String) async throws {
        try await client.requestLink(email: email)
    }

    public func signIn(email: String, password: String) async throws {
        let session = try await client.loginSession(
            email: email,
            password: password,
            deviceName: deviceName
        )
        didSignIn(session)
    }

    public func handle(url: URL) async throws {
        guard let token = AuthTokenExtractor.extract(from: url.absoluteString) else {
            throw AuthInputError.malformedSignInToken
        }
        try await exchange(token: token)
    }

    public func exchange(pastedLinkOrToken: String) async throws {
        guard let token = AuthTokenExtractor.extract(from: pastedLinkOrToken) else {
            throw AuthInputError.malformedSignInToken
        }
        try await exchange(token: token)
    }

    /// Explicit sign-out. Best effort, before the Keychain is cleared: stop
    /// push for this device (`DELETE /devices/apns`), then revoke the device
    /// token (`POST /auth/logout`). The network part never takes longer than
    /// the budget (2 s) and its failures are ignored; local state is always
    /// cleared.
    public func signOut() async {
        guard !isSigningOut else { return }
        isSigningOut = true
        defer { isSigningOut = false }

        let hasToken = ((try? tokenStore.read()) ?? nil).map { !$0.isEmpty } ?? false
        if hasToken {
            let client = client
            await TimeBudget.run(signOutNetworkBudget) {
                try? await client.unregisterAPNs()
                guard !Task.isCancelled else { return }
                try? await client.logout()
            }
        }

        try? tokenStore.clear()
        setExpiry(nil)
        messageDrafts.removeAll()
        ReviewedPdfTracker.shared.removeAll()
        sessionNotice = nil
        restoreFailure = nil
        state = .signedOut
    }

    public func dismissSessionNotice() {
        sessionNotice = nil
    }

    /// The single "session expired" path (B1): any authenticated request that
    /// got a 401 lands here via `APIClient`. A 401 for a token that is no
    /// longer the stored one (a newer sign-in happened) is ignored.
    func sessionRejected(token rejectedToken: String?) {
        guard !isSigningOut, case .signedIn = state else { return }
        if let current = try? tokenStore.read(), !current.isEmpty, current != rejectedToken {
            return
        }
        try? tokenStore.clear()
        setExpiry(nil)
        restoreFailure = nil
        sessionNotice = Self.sessionExpiredNotice
        state = .signedOut
    }

    private func exchange(token: String) async throws {
        let session = try await client.exchangeSession(token: token, deviceName: deviceName)
        didSignIn(session)
    }

    private func didSignIn(_ session: APIClient.SignedInSession) {
        sessionNotice = nil
        restoreFailure = nil
        setExpiry(session.expiresAt)
        state = .signedIn(session.profile)
        signInGeneration += 1
    }

    private func setExpiry(_ date: Date?) {
        expiryStore.write(date)
        sessionExpiresAt = date
    }
}

public enum AuthInputError: LocalizedError, Sendable {
    case malformedSignInToken

    public var errorDescription: String? {
        "Enter a valid Form5472 Prep sign-in link or token."
    }
}
