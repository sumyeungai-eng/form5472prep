import Foundation

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum APIError: Error, Sendable {
    case unauthorized
    case notFound
    case server(code: String, message: String, status: Int)
    case transport(Error)
    case decoding(Error)
}

public extension APIError {
    var diagnosticDetail: String? {
        switch self {
        case .unauthorized:
            "HTTP 401"
        case .notFound:
            "HTTP 404"
        case let .server(code, _, status):
            "HTTP \(status) \(code)"
        case let .transport(error):
            Self.shortErrorDescription(error)
        case let .decoding(error):
            Self.decodingDetail(for: error)
        }
    }

    private static func decodingDetail(for error: Error) -> String {
        guard let decodingError = error as? DecodingError else {
            if let urlError = error as? URLError, urlError.code == .zeroByteResource {
                return "emptyResponseBody"
            }
            return shortErrorDescription(error)
        }

        switch decodingError {
        case let .keyNotFound(key, context):
            return "keyNotFound \"\(key.stringValue)\" at \(codingPath(context.codingPath))"
        case let .typeMismatch(type, context):
            return "typeMismatch \(type) at \(codingPath(context.codingPath))"
        case let .valueNotFound(type, context):
            return "valueNotFound \(type) at \(codingPath(context.codingPath))"
        case let .dataCorrupted(context):
            return "dataCorrupted at \(codingPath(context.codingPath))"
        @unknown default:
            return "decodingError"
        }
    }

    private static func codingPath(_ path: [any CodingKey]) -> String {
        // Root-level failures have no coding keys, so keep their location explicit.
        path.isEmpty ? "<root>" : path.map(\.stringValue).joined(separator: ".")
    }

    private static func shortErrorDescription(_ error: Error) -> String {
        if let urlError = error as? URLError {
            return "URLError \(urlError.code.rawValue) \(urlErrorCodeName(urlError.code))"
        }

        let typeName = String(describing: type(of: error))
        let description = error.localizedDescription
        return description.isEmpty ? typeName : "\(typeName): \(description)"
    }

    private static func urlErrorCodeName(_ code: URLError.Code) -> String {
        switch code {
        case .notConnectedToInternet: "notConnectedToInternet"
        case .timedOut: "timedOut"
        case .cannotFindHost: "cannotFindHost"
        case .cannotConnectToHost: "cannotConnectToHost"
        case .networkConnectionLost: "networkConnectionLost"
        case .dnsLookupFailed: "dnsLookupFailed"
        case .badServerResponse: "badServerResponse"
        case .secureConnectionFailed: "secureConnectionFailed"
        case .badURL: "badURL"
        case .unsupportedURL: "unsupportedURL"
        case .cancelled: "cancelled"
        case .resourceUnavailable: "resourceUnavailable"
        case .zeroByteResource: "zeroByteResource"
        case .cannotDecodeRawData: "cannotDecodeRawData"
        case .cannotDecodeContentData: "cannotDecodeContentData"
        case .cannotParseResponse: "cannotParseResponse"
        case .fileDoesNotExist: "fileDoesNotExist"
        case .dataLengthExceedsMaximum: "dataLengthExceedsMaximum"
        case .internationalRoamingOff: "internationalRoamingOff"
        case .callIsActive: "callIsActive"
        case .dataNotAllowed: "dataNotAllowed"
        case .requestBodyStreamExhausted: "requestBodyStreamExhausted"
        case .appTransportSecurityRequiresSecureConnection:
            "appTransportSecurityRequiresSecureConnection"
        case .clientCertificateRejected: "clientCertificateRejected"
        case .clientCertificateRequired: "clientCertificateRequired"
        case .userAuthenticationRequired: "userAuthenticationRequired"
        case .userCancelledAuthentication: "userCancelledAuthentication"
        case .downloadDecodingFailedMidStream: "downloadDecodingFailedMidStream"
        case .downloadDecodingFailedToComplete: "downloadDecodingFailedToComplete"
        case .backgroundSessionRequiresSharedContainer:
            "backgroundSessionRequiresSharedContainer"
        case .backgroundSessionInUseByAnotherProcess:
            "backgroundSessionInUseByAnotherProcess"
        case .backgroundSessionWasDisconnected: "backgroundSessionWasDisconnected"
        default: "unknown"
        }
    }
}

/// The HTTP seam `APIClient` sends every request through. `URLSession` is the
/// production transport; tests inject their own so they run without a network
/// and without a process-wide URLProtocol stub.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, URLResponse)
}

extension URLSession: HTTPTransport {
    public func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        try await data(for: request)
    }
}

/// Called when an authenticated request is answered with 401 (or could not be
/// sent because no token is stored). The argument is the bearer token the
/// request carried (`nil` when there was none), so the receiver can ignore a
/// late 401 that belongs to an older session.
public typealias UnauthorizedHandler = @Sendable (_ rejectedToken: String?) async -> Void

private final class UnauthorizedHandlerBox: @unchecked Sendable {
    private let lock = NSLock()
    private var handler: UnauthorizedHandler?

    func set(_ newHandler: UnauthorizedHandler?) {
        lock.withLock { handler = newHandler }
    }

    func get() -> UnauthorizedHandler? {
        lock.withLock { handler }
    }
}

public actor APIClient {
    private struct DataEnvelope<Value: Decodable>: Decodable {
        let data: Value
    }

    private struct ErrorEnvelope: Decodable {
        struct Details: Decodable {
            let code: String
            let message: String
        }

        let error: Details
    }

    private struct EmailRequest: Encodable {
        let email: String
    }

    private struct ExchangeRequest: Encodable {
        let token: String
        let deviceName: String
    }

    private struct LoginRequest: Encodable {
        let email: String
        let password: String
        let deviceName: String
    }

    private struct APNsRegistrationRequest: Encodable {
        let apnsToken: String
        let environment: String
    }

    private struct FilingActionRequest: Encodable {
        let action: String
        let payload: [String: JSONValue]?
        let idempotencyKey: String?
        let force: Bool?
        let reason: String?
    }

    private struct MessageRequest: Encodable {
        let body: String
    }

    private struct EmptyRequest: Encodable {}

    /// POST /filings/[id]/messages answers `{ "data": { "message": {...} } }`.
    private struct PostedMessage: Decodable {
        let message: FilingMessage
    }

    private struct ExchangeResponse: Decodable {
        struct Admin: Decodable {
            let id: String
            let email: String?
        }

        let deviceToken: String
        let expiresAt: String?
        let admin: Admin
    }

    private struct LoginResponse: Decodable {
        struct Admin: Decodable {
            let id: String
            let email: String
            let name: String?
        }

        let deviceToken: String
        let expiresAt: String?
        let admin: Admin
    }

    private struct FilingPage: Decodable {
        let items: [FilingSummary]
        let nextCursor: String?
    }

    private struct ApplicationPage: Decodable {
        let items: [ApplicationSummary]
        let nextCursor: String?
    }

    private struct PartnerList: Decodable {
        let items: [PartnerRow]
    }

    private struct QuestionPage: Decodable {
        let items: [WebsiteQuestionSummary]
        let nextCursor: String?
    }

    private struct QuestionEnvelope: Decodable {
        let question: WebsiteQuestionDetail
    }

    private struct FaxPage: Decodable {
        let items: [ReceivedFax]
        let nextCursor: String?
    }

    private struct FaxEnvelope: Decodable {
        let fax: ReceivedFax
    }

    private struct FaxLinkResults: Decodable {
        let results: [FaxLink]
    }

    private struct ActionRequest: Encodable {
        let action: String
    }

    private let baseURL: URL
    private let tokenStore: any TokenStore
    private let transport: any HTTPTransport
    private nonisolated let unauthorizedHandler = UnauthorizedHandlerBox()

    /// Production client: an ephemeral session (F3), so no response, cookie
    /// or credential is ever written to disk.
    public init(baseURL: URL, tokenStore: any TokenStore) {
        self.init(baseURL: baseURL, tokenStore: tokenStore, transport: Self.makeEphemeralSession())
    }

    /// No URLCache, no cookie storage, no credential storage.
    public nonisolated static func makeEphemeralConfiguration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCredentialStorage = nil
        return configuration
    }

    public nonisolated static func makeEphemeralSession() -> URLSession {
        URLSession(configuration: makeEphemeralConfiguration())
    }

    public init(baseURL: URL, tokenStore: any TokenStore, session: URLSession) {
        self.init(baseURL: baseURL, tokenStore: tokenStore, transport: session)
    }

    public init(baseURL: URL, tokenStore: any TokenStore, transport: any HTTPTransport) {
        self.baseURL = baseURL
        self.tokenStore = tokenStore
        self.transport = transport
    }

    /// Installs the single app-wide "session expired" path (B1). Every
    /// authenticated call reports its 401 here, whatever screen made it.
    public nonisolated func setUnauthorizedHandler(_ handler: UnauthorizedHandler?) {
        unauthorizedHandler.set(handler)
    }

    public func requestLink(email: String) async throws {
        var request = try makeRequest(path: "/api/admin/v1/auth/request-link", method: "POST")
        request.httpBody = try encode(EmailRequest(email: email))
        _ = try await perform(request, authenticated: false, expectsBody: false)
    }

    /// A new device session: the profile plus the token's expiry when the
    /// server reported one (`expiresAt`; nil means unknown, never invented).
    public struct SignedInSession: Sendable {
        public let profile: AdminProfile
        public let expiresAt: Date?
    }

    public func exchange(token: String, deviceName: String) async throws -> AdminProfile {
        try await exchangeSession(token: token, deviceName: deviceName).profile
    }

    public func exchangeSession(token: String, deviceName: String) async throws -> SignedInSession {
        var request = try makeRequest(path: "/api/admin/v1/auth/exchange", method: "POST")
        request.httpBody = try encode(ExchangeRequest(token: token, deviceName: deviceName))
        let response: ExchangeResponse = try await decodeResponse(
            request,
            authenticated: false
        )
        try tokenStore.write(response.deviceToken)
        return SignedInSession(
            profile: AdminProfile(
                adminId: response.admin.id,
                email: response.admin.email,
                via: "bearer"
            ),
            expiresAt: Self.parseISODate(response.expiresAt)
        )
    }

    public func login(
        email: String,
        password: String,
        deviceName: String
    ) async throws -> AdminProfile {
        try await loginSession(email: email, password: password, deviceName: deviceName).profile
    }

    public func loginSession(
        email: String,
        password: String,
        deviceName: String
    ) async throws -> SignedInSession {
        var request = try makeRequest(path: "/api/admin/v1/auth/login", method: "POST")
        request.httpBody = try encode(
            LoginRequest(email: email, password: password, deviceName: deviceName)
        )
        let response: LoginResponse = try await decodeResponse(
            request,
            authenticated: false
        )
        try tokenStore.write(response.deviceToken)
        return SignedInSession(
            profile: AdminProfile(
                adminId: response.admin.id,
                email: response.admin.email,
                via: "bearer"
            ),
            expiresAt: Self.parseISODate(response.expiresAt)
        )
    }

    /// `GET /api/admin/v1/counters`. nil when the server does not have the
    /// endpoint yet (404), so the caller can hide the card.
    public func counters() async throws -> AdminCounters? {
        let request = try makeRequest(path: "/api/admin/v1/counters", method: "GET")
        do {
            let counters: AdminCounters = try await decodeResponse(request, authenticated: true)
            return counters
        } catch APIError.notFound {
            return nil
        }
    }

    public func me() async throws -> AdminProfile {
        let request = try makeRequest(path: "/api/admin/v1/me", method: "GET")
        return try await decodeResponse(request, authenticated: true)
    }

    public func registerAPNs(token: String, environment: String) async throws {
        var request = try makeRequest(path: "/api/admin/v1/devices/apns", method: "POST")
        request.httpBody = try encode(
            APNsRegistrationRequest(apnsToken: token, environment: environment)
        )
        try await performNoContent(request, authenticated: true)
    }

    public func unregisterAPNs() async throws {
        let request = try makeRequest(path: "/api/admin/v1/devices/apns", method: "DELETE")
        try await performNoContent(request, authenticated: true)
    }

    /// Revokes this device token on the server (best effort, used by sign-out).
    /// A server that does not have the endpoint yet (404) counts as success.
    public func logout() async throws {
        var request = try makeRequest(path: "/api/admin/v1/auth/logout", method: "POST")
        request.httpBody = try encode(EmptyRequest())
        do {
            _ = try await perform(request, authenticated: true, expectsBody: false)
        } catch APIError.notFound {
            return
        }
    }

    public func baseURLHost() -> String {
        baseURL.host ?? baseURL.absoluteString
    }

    public func dashboard(range: String) async throws -> DashboardSummary {
        let url = try makeURL(
            path: "/api/admin/v1/dashboard",
            queryItems: [URLQueryItem(name: "range", value: range)]
        )
        let request = makeRequest(url: url, method: "GET")
        return try await decodeResponse(request, authenticated: true)
    }

    public func filings(
        status: String?,
        query: String?,
        cursor: String?,
        limit: Int
    ) async throws -> (items: [FilingSummary], nextCursor: String?) {
        var queryItems = [URLQueryItem(name: "limit", value: String(limit))]
        if let status, !status.isEmpty {
            queryItems.append(URLQueryItem(name: "status", value: status))
        }
        if let query, !query.isEmpty {
            queryItems.append(URLQueryItem(name: "q", value: query))
        }
        if let cursor, !cursor.isEmpty {
            queryItems.append(URLQueryItem(name: "cursor", value: cursor))
        }

        let url = try makeURL(path: "/api/admin/v1/filings", queryItems: queryItems)
        let request = makeRequest(url: url, method: "GET")
        let page: FilingPage = try await decodeResponse(request, authenticated: true)
        return (page.items, page.nextCursor)
    }

    public func filingDetail(id: String) async throws -> FilingDetail {
        let url = try makeURL(
            path: "/api/admin/v1/filings",
            appendingPathSegment: id
        )
        let request = makeRequest(url: url, method: "GET")
        return try await decodeResponse(request, authenticated: true)
    }

    public func filingAction(
        id: String,
        action: String,
        payload: [String: JSONValue]? = nil,
        idempotencyKey: String? = nil,
        force: Bool? = nil,
        reason: String? = nil
    ) async throws -> FilingActionResult {
        let filingURL = try makeURL(
            path: "/api/admin/v1/filings",
            appendingPathSegment: id
        )
        var request = makeRequest(
            url: filingURL.appendingPathComponent("actions"),
            method: "POST"
        )
        request.httpBody = try encode(
            FilingActionRequest(
                action: action,
                payload: payload,
                idempotencyKey: idempotencyKey,
                force: force,
                reason: reason
            )
        )
        return try await decodeResponse(request, authenticated: true)
    }

    public func filingPdf(id: String, kind: String) async throws -> Data {
        let filingURL = try makeURL(
            path: "/api/admin/v1/filings",
            appendingPathSegment: id
        )
        let url = try makeURL(
            url: filingURL.appendingPathComponent("pdf"),
            queryItems: [URLQueryItem(name: "kind", value: kind)]
        )
        var request = makeRequest(url: url, method: "GET")
        request.setValue("application/pdf", forHTTPHeaderField: "Accept")
        // 404 here carries a real reason (`pdf_not_found`: "No signed PDF on
        // file…"), so it is surfaced as a server error with that message.
        return try await perform(
            request,
            authenticated: true,
            expectsBody: true,
            notFoundAsServerError: true
        )
    }

    public func postMessage(filingId: String, body: String) async throws -> FilingMessage {
        let filingURL = try makeURL(
            path: "/api/admin/v1/filings",
            appendingPathSegment: filingId
        )
        var request = makeRequest(
            url: filingURL.appendingPathComponent("messages"),
            method: "POST"
        )
        request.httpBody = try encode(MessageRequest(body: body))
        let posted: PostedMessage = try await decodeResponse(request, authenticated: true)
        return posted.message
    }

    public func applications(
        type: String,
        status: String?,
        query: String? = nil,
        cursor: String?,
        limit: Int
    ) async throws -> (items: [ApplicationSummary], nextCursor: String?) {
        var queryItems = [
            URLQueryItem(name: "type", value: type),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        if let status, !status.isEmpty {
            queryItems.append(URLQueryItem(name: "status", value: status))
        }
        if let query, !query.isEmpty {
            queryItems.append(URLQueryItem(name: "q", value: query))
        }
        if let cursor, !cursor.isEmpty {
            queryItems.append(URLQueryItem(name: "cursor", value: cursor))
        }

        let url = try makeURL(path: "/api/admin/v1/applications", queryItems: queryItems)
        let request = makeRequest(url: url, method: "GET")
        let page: ApplicationPage = try await decodeResponse(request, authenticated: true)
        return (page.items, page.nextCursor)
    }

    public func updateApplication(
        type: String,
        id: String,
        fields: [String: JSONValue]
    ) async throws -> ApplicationUpdateResult {
        let typeURL = try makeURL(
            path: "/api/admin/v1/applications",
            appendingPathSegment: type
        )
        let url = try appendPathSegment(id, to: typeURL)
        var request = makeRequest(url: url, method: "PATCH")
        request.httpBody = try encode(fields)
        return try await decodeResponse(request, authenticated: true)
    }

    public func partners() async throws -> [PartnerRow] {
        let request = try makeRequest(path: "/api/admin/v1/partners", method: "GET")
        let list: PartnerList = try await decodeResponse(request, authenticated: true)
        return list.items
    }

    public func analytics(range: String, bucket: String) async throws -> AnalyticsBundle {
        let url = try makeURL(
            path: "/api/admin/v1/analytics",
            queryItems: [
                URLQueryItem(name: "range", value: range),
                URLQueryItem(name: "bucket", value: bucket),
            ]
        )
        let request = makeRequest(url: url, method: "GET")
        return try await decodeResponse(request, authenticated: true)
    }

    // MARK: Inbox: website questions

    /// `GET /api/admin/v1/questions` (src/app/api/admin/v1/questions/route.ts).
    /// An older server without the route answers 404 (`APIError.notFound`).
    public func questions(
        filter: String,
        cursor: String?,
        limit: Int
    ) async throws -> (items: [WebsiteQuestionSummary], nextCursor: String?) {
        var queryItems = [
            URLQueryItem(name: "filter", value: filter),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        if let cursor, !cursor.isEmpty {
            queryItems.append(URLQueryItem(name: "cursor", value: cursor))
        }
        let url = try makeURL(path: "/api/admin/v1/questions", queryItems: queryItems)
        let page: QuestionPage = try await decodeResponse(
            makeRequest(url: url, method: "GET"),
            authenticated: true
        )
        return (page.items, page.nextCursor)
    }

    /// `GET /api/admin/v1/questions/[id]` → `{ question }`. Does not mark it read.
    public func questionDetail(id: String) async throws -> WebsiteQuestionDetail {
        let url = try makeURL(path: "/api/admin/v1/questions", appendingPathSegment: id)
        let envelope: QuestionEnvelope = try await decodeResponse(
            makeRequest(url: url, method: "GET"),
            authenticated: true
        )
        return envelope.question
    }

    /// `PATCH /api/admin/v1/questions/[id]` `{ action }` → `{ question }`.
    public func updateQuestion(id: String, action: String) async throws -> WebsiteQuestionDetail {
        let url = try makeURL(path: "/api/admin/v1/questions", appendingPathSegment: id)
        var request = makeRequest(url: url, method: "PATCH")
        request.httpBody = try encode(ActionRequest(action: action))
        let envelope: QuestionEnvelope = try await decodeResponse(
            request,
            authenticated: true,
            notFoundAsServerError: true
        )
        return envelope.question
    }

    /// `POST /api/admin/v1/questions/[id]/reply` `{ body }` with an
    /// `Idempotency-Key` header. Emails the visitor; a replayed key never
    /// sends twice.
    public func replyToQuestion(
        id: String,
        body: String,
        idempotencyKey: String
    ) async throws -> QuestionReplyResult {
        let questionURL = try makeURL(path: "/api/admin/v1/questions", appendingPathSegment: id)
        var request = makeRequest(url: questionURL.appendingPathComponent("reply"), method: "POST")
        request.setValue(idempotencyKey, forHTTPHeaderField: "Idempotency-Key")
        request.httpBody = try encode(MessageRequest(body: body))
        return try await decodeResponse(request, authenticated: true, notFoundAsServerError: true)
    }

    // MARK: Inbox: received faxes

    /// `GET /api/admin/v1/faxes` (src/app/api/admin/v1/faxes/route.ts).
    public func faxes(
        filter: String,
        cursor: String?,
        limit: Int
    ) async throws -> (items: [ReceivedFax], nextCursor: String?) {
        var queryItems = [
            URLQueryItem(name: "filter", value: filter),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        if let cursor, !cursor.isEmpty {
            queryItems.append(URLQueryItem(name: "cursor", value: cursor))
        }
        let url = try makeURL(path: "/api/admin/v1/faxes", queryItems: queryItems)
        let page: FaxPage = try await decodeResponse(
            makeRequest(url: url, method: "GET"),
            authenticated: true
        )
        return (page.items, page.nextCursor)
    }

    /// `GET /api/admin/v1/faxes/[id]` → `{ fax }`. Does not mark it read.
    public func faxDetail(id: String) async throws -> ReceivedFax {
        let url = try makeURL(path: "/api/admin/v1/faxes", appendingPathSegment: id)
        let envelope: FaxEnvelope = try await decodeResponse(
            makeRequest(url: url, method: "GET"),
            authenticated: true
        )
        return envelope.fax
    }

    /// `PATCH /api/admin/v1/faxes/[id]` `{ action: read|unread|archive|unarchive }`.
    public func updateFax(id: String, action: String) async throws -> ReceivedFax {
        try await patchFax(id: id, body: ["action": .string(action)])
    }

    /// `PATCH /api/admin/v1/faxes/[id]` `{ action: "note", note }`. An empty
    /// note clears it; over 1000 characters is `400 note_too_long`.
    public func saveFaxNote(id: String, note: String) async throws -> ReceivedFax {
        try await patchFax(id: id, body: ["action": .string("note"), "note": .string(note)])
    }

    /// `PATCH /api/admin/v1/faxes/[id]` `{ action: "link", target }`; a nil
    /// target unlinks (`target: null`).
    public func linkFax(id: String, target: FaxLinkTarget?) async throws -> ReceivedFax {
        let targetValue: JSONValue = target.map {
            .object(["type": .string($0.type), "id": .string($0.id)])
        } ?? .null
        return try await patchFax(id: id, body: ["action": .string("link"), "target": targetValue])
    }

    /// `GET /api/admin/v1/faxes/link-search?q=`. Queries under 2 characters
    /// are answered locally (the server returns [] for them too).
    public func faxLinkSearch(query: String) async throws -> [FaxLink] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return [] }
        let url = try makeURL(
            path: "/api/admin/v1/faxes/link-search",
            queryItems: [URLQueryItem(name: "q", value: trimmed)]
        )
        let results: FaxLinkResults = try await decodeResponse(
            makeRequest(url: url, method: "GET"),
            authenticated: true
        )
        return results.results
    }

    /// `GET /api/admin/v1/faxes/[id]/pdf`: the PDF bytes, or
    /// `403 web_admin_only` / `404 pdf_not_found`.
    public func faxPdf(id: String) async throws -> Data {
        let faxURL = try makeURL(path: "/api/admin/v1/faxes", appendingPathSegment: id)
        var request = makeRequest(url: faxURL.appendingPathComponent("pdf"), method: "GET")
        request.setValue("application/pdf", forHTTPHeaderField: "Accept")
        return try await perform(
            request,
            authenticated: true,
            expectsBody: true,
            notFoundAsServerError: true
        )
    }

    private func patchFax(id: String, body: [String: JSONValue]) async throws -> ReceivedFax {
        let url = try makeURL(path: "/api/admin/v1/faxes", appendingPathSegment: id)
        var request = makeRequest(url: url, method: "PATCH")
        request.httpBody = try encode(body)
        // 404 has two meanings here (not_found, link_target_not_found).
        let envelope: FaxEnvelope = try await decodeResponse(
            request,
            authenticated: true,
            notFoundAsServerError: true
        )
        return envelope.fax
    }

    // MARK: Review queue

    /// `GET /api/admin/v1/filings?queue=1`: the web review queue, one page in
    /// server order (no cursor). An older server ignores `queue` and answers
    /// the normal list, whose rows then carry no queue keys.
    public func filingQueue(status: String?, query: String?) async throws -> [FilingSummary] {
        var queryItems = [URLQueryItem(name: "queue", value: "1")]
        if let status, !status.isEmpty {
            queryItems.append(URLQueryItem(name: "status", value: status))
        }
        if let query, !query.isEmpty {
            queryItems.append(URLQueryItem(name: "q", value: query))
        }
        let url = try makeURL(path: "/api/admin/v1/filings", queryItems: queryItems)
        let page: FilingPage = try await decodeResponse(
            makeRequest(url: url, method: "GET"),
            authenticated: true
        )
        return page.items
    }

    private func decodeResponse<Value: Decodable>(
        _ request: URLRequest,
        authenticated: Bool,
        notFoundAsServerError: Bool = false
    ) async throws -> Value {
        let data = try await perform(
            request,
            authenticated: authenticated,
            expectsBody: true,
            notFoundAsServerError: notFoundAsServerError
        )
        do {
            return try Self.decoder.decode(DataEnvelope<Value>.self, from: data).data
        } catch {
            throw APIError.decoding(error)
        }
    }

    private func performNoContent(
        _ request: URLRequest,
        authenticated: Bool
    ) async throws {
        _ = try await perform(
            request,
            authenticated: authenticated,
            expectsBody: false
        )
    }

    private func perform(
        _ originalRequest: URLRequest,
        authenticated: Bool,
        expectsBody: Bool,
        notFoundAsServerError: Bool = false
    ) async throws -> Data {
        var request = originalRequest
        var usedToken: String?
        if authenticated {
            guard let token = try tokenStore.read(), !token.isEmpty else {
                await unauthorizedHandler.get()?(nil)
                throw APIError.unauthorized
            }
            usedToken = token
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await transport.send(request)
        } catch let error as APIError {
            throw error
        } catch {
            throw APIError.transport(error)
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIError.transport(URLError(.badServerResponse))
        }

        if authenticated && httpResponse.statusCode == 401 {
            // Only the token this request carried is known to be dead. If a
            // newer session stored another token while the request was in
            // flight, that token (and that session) must survive.
            let currentToken = try? tokenStore.read()
            if currentToken == usedToken {
                try? tokenStore.clear()
                await unauthorizedHandler.get()?(usedToken)
            }
            throw APIError.unauthorized
        }
        if httpResponse.statusCode == 404 {
            if notFoundAsServerError,
               let envelope = try? JSONDecoder().decode(ErrorEnvelope.self, from: data) {
                throw APIError.server(
                    code: envelope.error.code,
                    message: envelope.error.message,
                    status: 404
                )
            }
            throw APIError.notFound
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            if let envelope = try? JSONDecoder().decode(ErrorEnvelope.self, from: data) {
                throw APIError.server(
                    code: envelope.error.code,
                    message: envelope.error.message,
                    status: httpResponse.statusCode
                )
            }
            throw APIError.server(
                code: "http_\(httpResponse.statusCode)",
                message: HTTPURLResponse.localizedString(forStatusCode: httpResponse.statusCode),
                status: httpResponse.statusCode
            )
        }

        if expectsBody && data.isEmpty {
            throw APIError.decoding(URLError(.zeroByteResource))
        }
        return data
    }

    private func makeRequest(path: String, method: String) throws -> URLRequest {
        let url = try makeURL(path: path, queryItems: [])
        return makeRequest(url: url, method: method)
    }

    private func makeRequest(url: URL, method: String) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if method != "GET" {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func makeURL(path: String, queryItems: [URLQueryItem]) throws -> URL {
        let normalizedPath = path.hasPrefix("/") ? String(path.dropFirst()) : path
        let url = baseURL.appendingPathComponent(normalizedPath)
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw APIError.transport(URLError(.badURL))
        }
        if !queryItems.isEmpty {
            components.queryItems = queryItems
        }
        guard let finalURL = components.url else {
            throw APIError.transport(URLError(.badURL))
        }
        return finalURL
    }

    private func makeURL(url: URL, queryItems: [URLQueryItem]) throws -> URL {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw APIError.transport(URLError(.badURL))
        }
        components.queryItems = queryItems
        guard let finalURL = components.url else {
            throw APIError.transport(URLError(.badURL))
        }
        return finalURL
    }

    private func makeURL(path: String, appendingPathSegment segment: String) throws -> URL {
        let base = try makeURL(path: path, queryItems: [])
        return try appendPathSegment(segment, to: base)
    }

    private func appendPathSegment(_ segment: String, to base: URL) throws -> URL {
        guard var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            throw APIError.transport(URLError(.badURL))
        }
        let pathSegmentAllowed = CharacterSet.urlPathAllowed.subtracting(
            CharacterSet(charactersIn: "/?#%")
        )
        guard let encodedSegment = segment.addingPercentEncoding(
            withAllowedCharacters: pathSegmentAllowed
        ) else {
            throw APIError.transport(URLError(.badURL))
        }
        components.percentEncodedPath += "/\(encodedSegment)"
        guard let finalURL = components.url else {
            throw APIError.transport(URLError(.badURL))
        }
        return finalURL
    }

    private func encode<Value: Encodable>(_ value: Value) throws -> Data {
        do {
            return try JSONEncoder().encode(value)
        } catch {
            throw APIError.transport(error)
        }
    }

    static func parseISODate(_ value: String?) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        let withFractionalSeconds = ISO8601DateFormatter()
        withFractionalSeconds.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFractionalSeconds.date(from: value) { return date }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        return standard.date(from: value)
    }

    static var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let value = try container.decode(String.self)
            let withFractionalSeconds = ISO8601DateFormatter()
            withFractionalSeconds.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = withFractionalSeconds.date(from: value) {
                return date
            }
            let standard = ISO8601DateFormatter()
            standard.formatOptions = [.withInternetDateTime]
            if let date = standard.date(from: value) {
                return date
            }
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Invalid ISO-8601 date: \(value)"
            )
        }
        return decoder
    }
}
