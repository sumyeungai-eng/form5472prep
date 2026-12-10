import Foundation
@testable import AdminKit

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Per-client transport: no global URLProtocol state, so suites using it can
/// run in parallel. Records every request it receives.
final class TestTransport: HTTPTransport, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest) async throws -> (status: Int, body: String)

    private let lock = NSLock()
    private var recorded: [URLRequest] = []
    private let handler: Handler

    init(_ handler: @escaping Handler) {
        self.handler = handler
    }

    var requests: [URLRequest] {
        lock.withLock { recorded }
    }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        lock.withLock { recorded.append(request) }
        let (status, body) = try await handler(request)
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        return (Data(body.utf8), response)
    }
}

/// Serves the app's own fixtures (FixtureMode.swift) through the real client.
struct FixtureTransport: HTTPTransport {
    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        let fixture = FixtureURLProtocol.fixtureResponse(for: request)
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: fixture.status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": fixture.contentType]
        )!
        return (fixture.body, response)
    }
}

/// A one-shot latch for ordering concurrent test steps.
actor Latch {
    private var isOpen = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func open() {
        isOpen = true
        let pending = waiters
        waiters = []
        pending.forEach { $0.resume() }
    }
}

let testBaseURL = URL(string: "https://www.form5472prep.com")!

func makeTestClient(
    token: String? = "device-token",
    _ handler: @escaping TestTransport.Handler
) -> (APIClient, InMemoryTokenStore, TestTransport) {
    let store = InMemoryTokenStore(initial: token)
    let transport = TestTransport(handler)
    let client = APIClient(baseURL: testBaseURL, tokenStore: store, transport: transport)
    return (client, store, transport)
}

func queryValue(_ request: URLRequest, _ name: String) -> String? {
    guard let url = request.url else { return nil }
    return URLComponents(url: url, resolvingAgainstBaseURL: false)?
        .queryItems?
        .first(where: { $0.name == name })?
        .value
}

func jsonObject(_ request: URLRequest) throws -> [String: Any] {
    guard let body = request.httpBody else { throw URLError(.cannotDecodeContentData) }
    return try JSONSerialization.jsonObject(with: body) as? [String: Any] ?? [:]
}

let meJSON = #"{"data":{"adminId":"admin_1","email":"ops@example.com","via":"bearer"}}"#
let unauthorizedJSON = #"{"error":{"code":"unauthorized","message":"Admin authentication required"}}"#
