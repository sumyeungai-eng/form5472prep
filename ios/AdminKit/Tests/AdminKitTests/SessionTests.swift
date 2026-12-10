import Foundation
import Testing
@testable import AdminKit

@MainActor
private func signedInManager(
    token: String = "device-token",
    budget: Duration = .seconds(2),
    _ otherRoutes: @escaping TestTransport.Handler
) async throws -> (AuthManager, APIClient, InMemoryTokenStore, TestTransport) {
    let (client, store, transport) = makeTestClient(token: token) { request in
        if request.url?.path == "/api/admin/v1/me" {
            return (200, meJSON)
        }
        return try await otherRoutes(request)
    }
    let manager = AuthManager(client: client, tokenStore: store, signOutNetworkBudget: budget)
    await manager.restore()
    try #require(manager.isSignedIn)
    return (manager, client, store, transport)
}

/// Every authenticated call the app makes, so B1 is checked for all of them.
enum AuthenticatedCall: String, CaseIterable, Sendable {
    case dashboard, filings, filingDetail, filingAction, filingPdf, postMessage
    case applications, updateApplication, partners, analytics, registerAPNs

    func run(on client: APIClient) async throws {
        switch self {
        case .dashboard: _ = try await client.dashboard(range: "30d")
        case .filings: _ = try await client.filings(status: nil, query: nil, cursor: nil, limit: 25)
        case .filingDetail: _ = try await client.filingDetail(id: "f1")
        case .filingAction:
            _ = try await client.filingAction(id: "f1", action: "resendMagicLink", idempotencyKey: "k")
        case .filingPdf: _ = try await client.filingPdf(id: "f1", kind: "generated")
        case .postMessage: _ = try await client.postMessage(filingId: "f1", body: "Hi")
        case .applications:
            _ = try await client.applications(type: "ein", status: nil, cursor: nil, limit: 25)
        case .updateApplication:
            _ = try await client.updateApplication(type: "ein", id: "e1", fields: ["status": .string("IN_REVIEW")])
        case .partners: _ = try await client.partners()
        case .analytics: _ = try await client.analytics(range: "30d", bucket: "day")
        case .registerAPNs:
            try await client.registerAPNs(token: String(repeating: "ab", count: 32), environment: "sandbox")
        }
    }
}

@Suite("Session lifecycle")
@MainActor
struct SessionTests {
    // MARK: B1

    @Test(arguments: AuthenticatedCall.allCases)
    func any401SignsTheWholeAppOut(_ call: AuthenticatedCall) async throws {
        let (manager, client, store, _) = try await signedInManager { _ in (401, unauthorizedJSON) }

        await #expect(throws: APIError.self) { try await call.run(on: client) }

        #expect(!manager.isSignedIn)
        #expect(manager.sessionNotice == AuthManager.sessionExpiredNotice)
        #expect(try store.read() == nil)
    }

    @Test func late401ForAnOlderTokenKeepsTheNewerSession() async throws {
        let storeBox = StoreBox()
        let (manager, client, store, _) = try await signedInManager(token: "old-token") { _ in
            // While this request (sent with the old token) is in flight, the
            // operator signs in again and a new token is stored.
            try storeBox.store?.write("new-token")
            return (401, unauthorizedJSON)
        }
        storeBox.store = store

        await #expect(throws: APIError.self) {
            _ = try await client.filings(status: nil, query: nil, cursor: nil, limit: 25)
        }

        #expect(try store.read() == "new-token")
        #expect(manager.isSignedIn)
        #expect(manager.sessionNotice == nil)
    }

    @Test func handlerIgnoresRejectionOfATokenThatIsNoLongerStored() async throws {
        let (manager, _, store, _) = try await signedInManager { _ in (200, "{}") }
        try store.write("newer-token")
        manager.sessionRejected(token: "device-token")
        #expect(manager.isSignedIn)
        manager.sessionRejected(token: "newer-token")
        #expect(!manager.isSignedIn)
    }

    // MARK: B2

    @Test func launchWithoutNetworkKeepsTheSessionAndOffersRetry() async throws {
        let online = OnlineSwitch()
        let (client, store, _) = makeTestClient { request in
            guard online.isOnline else { throw URLError(.notConnectedToInternet) }
            return (200, meJSON)
        }
        let manager = AuthManager(client: client, tokenStore: store)

        await manager.restore()

        #expect(!manager.isSignedIn)
        if case .signedOut = manager.state { Issue.record("Offline launch must not show sign-in") }
        #expect(manager.restoreFailure != nil)
        #expect(try store.read() == "device-token")

        online.isOnline = true
        await manager.restore()
        #expect(manager.isSignedIn)
        #expect(manager.restoreFailure == nil)
    }

    @Test func launchWithServerErrorKeepsTheSession() async throws {
        let (client, store, _) = makeTestClient { _ in
            (503, #"{"error":{"code":"unavailable","message":"Down"}}"#)
        }
        let manager = AuthManager(client: client, tokenStore: store)
        await manager.restore()
        if case .signedOut = manager.state { Issue.record("A 503 must not sign out") }
        #expect(manager.restoreFailure?.detail == "HTTP 503 unavailable")
        #expect(try store.read() == "device-token")
    }

    @Test func launchWith401SignsOut() async throws {
        let (client, store, _) = makeTestClient { _ in (401, unauthorizedJSON) }
        let manager = AuthManager(client: client, tokenStore: store)
        await manager.restore()
        guard case .signedOut = manager.state else {
            Issue.record("Expected signed out")
            return
        }
        #expect(try store.read() == nil)
        #expect(manager.sessionNotice == AuthManager.sessionExpiredNotice)
    }

    // MARK: B3

    @Test func signOutUnregistersPushThenRevokesTokenThenClearsLocalState() async throws {
        let (manager, _, store, transport) = try await signedInManager { request in
            switch (request.httpMethod, request.url?.path) {
            case ("DELETE", "/api/admin/v1/devices/apns"): (204, "")
            case ("POST", "/api/admin/v1/auth/logout"): (404, #"{"error":{"code":"not_found","message":"x"}}"#)
            default: (500, "{}")
            }
        }
        manager.messageDrafts.setDraft("draft", for: "f1")

        await manager.signOut()

        let calls = transport.requests.dropFirst().map { "\($0.httpMethod ?? "") \($0.url?.path ?? "")" }
        #expect(calls == ["DELETE /api/admin/v1/devices/apns", "POST /api/admin/v1/auth/logout"])
        #expect(transport.requests.dropFirst().allSatisfy {
            $0.value(forHTTPHeaderField: "Authorization") == "Bearer device-token"
        })
        #expect(transport.requests.last?.httpBody == Data("{}".utf8))
        #expect(try store.read() == nil)
        guard case .signedOut = manager.state else {
            Issue.record("Expected signed out")
            return
        }
        #expect(manager.sessionNotice == nil)
        #expect(manager.messageDrafts.draft(for: "f1").isEmpty)
    }

    @Test func signOutNeverWaitsForAHangingNetwork() async throws {
        let (manager, _, store, _) = try await signedInManager(budget: .milliseconds(200)) { _ in
            // Ignores cancellation on purpose: the budget alone must bound sign-out.
            let deadline = ContinuousClock.now + .seconds(3)
            while ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(20))
            }
            return (204, "")
        }

        let start = ContinuousClock.now
        await manager.signOut()
        let elapsed = ContinuousClock.now - start

        #expect(elapsed < .seconds(2))
        #expect(!manager.isSignedIn)
        #expect(try store.read() == nil)
    }

    @Test func signOutSurvivesNetworkFailureAndRejectedToken() async throws {
        let (manager, _, store, _) = try await signedInManager { request in
            if request.httpMethod == "DELETE" { throw URLError(.notConnectedToInternet) }
            return (401, unauthorizedJSON)
        }
        await manager.signOut()
        #expect(!manager.isSignedIn)
        #expect(try store.read() == nil)
        // An explicit sign-out is not a "session expired".
        #expect(manager.sessionNotice == nil)
    }

    @Test func signOutWithoutTokenMakesNoNetworkCalls() async throws {
        let (client, store, transport) = makeTestClient(token: nil) { _ in (200, "{}") }
        let manager = AuthManager(client: client, tokenStore: store)
        await manager.signOut()
        #expect(transport.requests.isEmpty)
    }

    // MARK: B4

    @Test func draftsSurviveSessionExpiryButNotExplicitSignOut() async throws {
        let (manager, client, store, _) = try await signedInManager { _ in (401, unauthorizedJSON) }
        manager.messageDrafts.setDraft("Half-written reply", for: "f1")

        await #expect(throws: APIError.self) {
            _ = try await client.postMessage(filingId: "f1", body: "Half-written reply")
        }
        #expect(!manager.isSignedIn)
        #expect(manager.messageDrafts.draft(for: "f1") == "Half-written reply")

        try store.write("device-token")
        await manager.signOut()
        #expect(manager.messageDrafts.draft(for: "f1").isEmpty)
    }

    @Test func draftStoreIsKeyedByFiling() {
        let drafts = MessageDraftStore()
        drafts.setDraft("one", for: "f1")
        drafts.setDraft("two", for: "f2")
        #expect(drafts.draft(for: "f1") == "one")
        drafts.setDraft("", for: "f1")
        #expect(drafts.draft(for: "f1").isEmpty)
        drafts.clear(filingID: "f2")
        #expect(drafts.draft(for: "f2").isEmpty)
    }
}

private final class StoreBox: @unchecked Sendable {
    var store: InMemoryTokenStore?
}

private final class OnlineSwitch: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    var isOnline: Bool {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
    }
}
