import Foundation
import Testing
@testable import AdminKit

private func freshDefaults() -> UserDefaults {
    UserDefaults(suiteName: "AdminKitTests.\(UUID().uuidString)")!
}

// MARK: - Push routing (C3)

@Suite("Push routing")
struct PushRouteTests {
    @Test(arguments: [
        "new_order", "status_change", "fax_delivered", "fax_failed",
        "client_signed", "ssn_submitted", "customer_message",
    ])
    func filingKindsOpenTheFiling(_ kind: String) {
        let route = PushRoute.from(userInfo: ["aps": ["alert": ["title": "x"]], "kind": kind, "filingId": "f_1"])
        #expect(route == .filing(id: "f_1"))
    }

    @Test(arguments: ["ein", "itin", "extension"])
    func applicationSignedOpensApplications(_ type: String) {
        let route = PushRoute.from(userInfo: [
            "kind": "application_signed", "applicationType": type, "applicationId": "a_1",
        ])
        #expect(route == .applications(type: type, applicationID: "a_1"))
    }

    @Test func newOrderForAnApplicationWithoutIdStillSelectsTheType() {
        let route = PushRoute.from(userInfo: ["kind": "new_order", "applicationType": "EXTENSION"])
        #expect(route == .applications(type: "extension", applicationID: nil))
    }

    // Round 3: the inbound kinds open the Inbox (see Round3Tests for the rest).
    @Test(arguments: [
        (["kind": "fax_received", "faxId": "rf_1"], PushRoute.fax(id: "rf_1")),
        (["kind": "website_question", "questionId": "q_1"], PushRoute.question(id: "q_1")),
        (["kind": "fax_received", "faxId": "rf_1", "filingId": "f_9"], PushRoute.fax(id: "rf_1")),
    ] as [([String: String], PushRoute)])
    func inboxKindsOpenTheInbox(_ info: [String: String], _ expected: PushRoute) {
        #expect(PushRoute.from(userInfo: info) == expected)
    }

    @Test func missingOrMalformedKeysFallBackToDashboard() {
        #expect(PushRoute.from(userInfo: [:]) == .dashboard)
        #expect(PushRoute.from(userInfo: ["kind": "status_change"]) == .dashboard)
        #expect(PushRoute.from(userInfo: ["kind": "status_change", "filingId": "   "]) == .dashboard)
        #expect(PushRoute.from(userInfo: ["kind": "status_change", "filingId": 42]) == .dashboard)
        #expect(PushRoute.from(userInfo: ["kind": "new_order", "applicationType": "ssn"]) == .dashboard)
        #expect(PushRoute.from(userInfo: ["kind": "something_new", "filingId": "f_2"]) == .filing(id: "f_2"))
    }

    @MainActor @Test func routeIsHeldUntilReadyThenApplied() {
        let router = PushRouter()
        router.deliver(.filing(id: "f_cold"))
        #expect(router.pendingRoute == .filing(id: "f_cold"))
        #expect(router.filingDeepLink == nil)
        #expect(router.selectedTab == .dashboard)

        router.setReady(true)
        #expect(router.pendingRoute == nil)
        #expect(router.selectedTab == .filings)
        #expect(router.filingDeepLink?.filingID == "f_cold")
    }

    @MainActor @Test func signOutKeepsAWaitingRouteButDropsNavigation() {
        let router = PushRouter()
        router.setReady(true)
        router.deliver(.applications(type: "itin", applicationID: "a_1"))
        #expect(router.selectedTab == .applications)
        #expect(router.applicationDeepLink?.type == "itin")

        router.setReady(false)
        router.resetNavigation()
        router.deliver(.filing(id: "f_after"))
        #expect(router.applicationDeepLink == nil)
        #expect(router.selectedTab == .dashboard)
        #expect(router.pendingRoute == .filing(id: "f_after"))

        router.setReady(true)
        #expect(router.filingDeepLink?.filingID == "f_after")
    }

    @MainActor @Test func dashboardRouteSelectsDashboard() {
        let router = PushRouter()
        router.setReady(true)
        router.selectedTab = .settings
        router.deliver(.dashboard)
        #expect(router.selectedTab == .dashboard)
    }
}

// MARK: - Push registration (C1/C2)

@MainActor
private final class FakePushPlatform: PushPlatform {
    var currentPermission: PushPermission
    var grantOnRequest = true
    private(set) var registerCalls = 0
    private(set) var unregisterCalls = 0
    private(set) var permissionRequests = 0
    private(set) var badgeClears = 0

    init(permission: PushPermission) {
        currentPermission = permission
    }

    func permission() async -> PushPermission { currentPermission }

    func requestPermission() async throws -> Bool {
        permissionRequests += 1
        currentPermission = grantOnRequest ? .authorized : .denied
        return grantOnRequest
    }

    func registerForRemoteNotifications() { registerCalls += 1 }
    func unregisterForRemoteNotifications() { unregisterCalls += 1 }
    func clearBadge() { badgeClears += 1 }
}

private let sandbox = APNsEnvironment(value: "sandbox", source: .buildConfiguration)
private let deviceToken = Data(repeating: 0xAB, count: 32)

@Suite("Push registration")
@MainActor
struct PushRegistrationTests {
    @Test(arguments: [true, false], [PushPermission.authorized, .denied, .notDetermined, .unknown])
    func policyRequiresToggleAndPermissionAndSession(_ enabled: Bool, _ permission: PushPermission) {
        for signedIn in [true, false] {
            let expected = enabled && permission == .authorized && signedIn
            #expect(
                PushRegistrationPolicy.shouldRegister(
                    alertsEnabled: enabled,
                    permission: permission,
                    signedIn: signedIn
                ) == expected
            )
        }
    }

    @Test func everySignInRegistersAndPostsTheToken() async throws {
        let (client, _, transport) = makeTestClient { _ in (204, "") }
        let platform = FakePushPlatform(permission: .authorized)
        let manager = PushManager(client: client, platform: platform, preferences: PushPreferences(defaults: freshDefaults()), environment: sandbox)

        await manager.sessionDidChange(signedIn: true)
        #expect(platform.registerCalls == 1)
        await manager.handleDeviceToken(deviceToken)
        #expect(manager.state == .registered)

        // Sign out, sign in again: registers again (C1).
        await manager.sessionDidChange(signedIn: false)
        await manager.sessionDidChange(signedIn: true)
        #expect(platform.registerCalls == 2)
        await manager.handleDeviceToken(deviceToken)

        let posts = transport.requests.filter { $0.httpMethod == "POST" }
        #expect(posts.count == 2)
        let body = try jsonObject(try #require(posts.first))
        #expect(body["environment"] as? String == "sandbox")
        #expect((body["apnsToken"] as? String)?.count == 64)
        #expect(manager.lastRegistration?.succeeded == true)
    }

    @Test func deniedPermissionOrSignedOutNeverRegisters() async {
        let (client, _, transport) = makeTestClient { _ in (204, "") }
        let denied = FakePushPlatform(permission: .denied)
        let manager = PushManager(client: client, platform: denied, preferences: PushPreferences(defaults: freshDefaults()), environment: sandbox)
        await manager.sessionDidChange(signedIn: true)
        #expect(denied.registerCalls == 0)
        #expect(manager.state == .denied)

        let allowed = FakePushPlatform(permission: .authorized)
        let signedOut = PushManager(client: client, platform: allowed, preferences: PushPreferences(defaults: freshDefaults()), environment: sandbox)
        await signedOut.sessionDidChange(signedIn: false)
        await signedOut.handleDeviceToken(deviceToken)
        #expect(allowed.registerCalls == 0)
        #expect(transport.requests.isEmpty)
    }

    @Test func optOutIsPersistedDeletesAndNeverReRegisters() async {
        let defaults = freshDefaults()
        let (client, _, transport) = makeTestClient { _ in (204, "") }
        let platform = FakePushPlatform(permission: .authorized)
        let manager = PushManager(client: client, platform: platform, preferences: PushPreferences(defaults: defaults), environment: sandbox)
        await manager.sessionDidChange(signedIn: true)
        await manager.setAlertsEnabled(false)

        #expect(PushPreferences(defaults: defaults).alertsEnabled == false)
        #expect(PushPreferences(defaults: defaults).unregisterPending == false)
        #expect(transport.requests.last?.httpMethod == "DELETE")
        #expect(platform.unregisterCalls == 1)

        // A later launch with the same preferences: no registration at all,
        // and a late token callback is ignored.
        let relaunchPlatform = FakePushPlatform(permission: .authorized)
        let relaunched = PushManager(client: client, platform: relaunchPlatform, preferences: PushPreferences(defaults: defaults), environment: sandbox)
        #expect(relaunched.alertsEnabled == false)
        let before = transport.requests.count
        await relaunched.sessionDidChange(signedIn: true)
        await relaunched.handleDeviceToken(deviceToken)
        #expect(relaunchPlatform.registerCalls == 0)
        #expect(transport.requests.count == before)
    }

    @Test func failedOptOutIsRetriedOnTheNextSession() async {
        let defaults = freshDefaults()
        let (failing, _, _) = makeTestClient { _ in (500, #"{"error":{"code":"internal_error","message":"Something went wrong"}}"#) }
        let manager = PushManager(client: failing, platform: FakePushPlatform(permission: .authorized), preferences: PushPreferences(defaults: defaults), environment: sandbox)
        await manager.sessionDidChange(signedIn: true)
        await manager.setAlertsEnabled(false)
        #expect(PushPreferences(defaults: defaults).unregisterPending)
        #expect(manager.lastRegistration?.succeeded == false)
        #expect(manager.lastRegistration?.message.contains("Something went wrong") == true)

        let (client, _, transport) = makeTestClient { _ in (204, "") }
        let relaunched = PushManager(client: client, platform: FakePushPlatform(permission: .authorized), preferences: PushPreferences(defaults: defaults), environment: sandbox)
        await relaunched.sessionDidChange(signedIn: true)
        #expect(transport.requests.map(\.httpMethod) == ["DELETE"])
        #expect(PushPreferences(defaults: defaults).unregisterPending == false)
    }

    @Test func turningAlertsBackOnAsksPermissionAndRegisters() async {
        let defaults = freshDefaults()
        PushPreferences(defaults: defaults).alertsEnabled = false
        let (client, _, _) = makeTestClient { _ in (204, "") }
        let platform = FakePushPlatform(permission: .notDetermined)
        let manager = PushManager(client: client, platform: platform, preferences: PushPreferences(defaults: defaults), environment: sandbox)
        await manager.sessionDidChange(signedIn: true)
        #expect(platform.registerCalls == 0)

        await manager.setAlertsEnabled(true)
        #expect(platform.permissionRequests == 1)
        #expect(platform.registerCalls == 1)
        #expect(PushPreferences(defaults: defaults).alertsEnabled)
    }

    @Test func registrationErrorIsReportedTruthfully() async {
        let (client, _, _) = makeTestClient { _ in (400, #"{"error":{"code":"invalid_request","message":"Invalid APNs registration"}}"#) }
        let manager = PushManager(client: client, platform: FakePushPlatform(permission: .authorized), preferences: PushPreferences(defaults: freshDefaults()), environment: sandbox)
        await manager.sessionDidChange(signedIn: true)
        await manager.handleDeviceToken(deviceToken)
        #expect(manager.state == .notRegistered)
        #expect(manager.lastRegistration?.succeeded == false)
        #expect(manager.lastRegistration?.message.contains("Invalid APNs registration") == true)
        #expect(manager.lastRegistration?.message.contains("HTTP 400") == true)
    }

    @Test func badgeIsClearedThroughThePlatform() {
        let platform = FakePushPlatform(permission: .authorized)
        let manager = PushManager(platform: platform, preferences: PushPreferences(defaults: freshDefaults()), environment: sandbox)
        manager.clearBadge()
        #expect(platform.badgeClears == 1)
    }
}

// MARK: - APNs environment (C5)

@Suite("APNs environment")
struct APNsEnvironmentTests {
    @Test func profileEntitlementWins() {
        #expect(APNsEnvironment.resolve(profileAPSEnvironment: "development", hasEmbeddedProfile: true, isSimulator: false, isDebugBuild: false).value == "sandbox")
        #expect(APNsEnvironment.resolve(profileAPSEnvironment: "production", hasEmbeddedProfile: true, isSimulator: false, isDebugBuild: true).value == "production")
        #expect(APNsEnvironment.resolve(profileAPSEnvironment: "production", hasEmbeddedProfile: true, isSimulator: false, isDebugBuild: true).source == .provisioningProfile)
    }

    @Test func noProfileOnADeviceIsAppStoreOrTestFlight() {
        let environment = APNsEnvironment.resolve(profileAPSEnvironment: nil, hasEmbeddedProfile: false, isSimulator: false, isDebugBuild: true)
        #expect(environment.value == "production")
        #expect(environment.source == .noProfile)
    }

    @Test func simulatorAndUnreadableProfileFollowTheBuildConfiguration() {
        #expect(APNsEnvironment.resolve(profileAPSEnvironment: nil, hasEmbeddedProfile: false, isSimulator: true, isDebugBuild: true).value == "sandbox")
        #expect(APNsEnvironment.resolve(profileAPSEnvironment: nil, hasEmbeddedProfile: true, isSimulator: false, isDebugBuild: false).value == "production")
    }

    @Test func readsApsEnvironmentFromAProvisioningProfile() {
        let plist = """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0"><dict><key>Entitlements</key><dict><key>aps-environment</key><string>development</string></dict></dict></plist>
        """
        var data = Data([0x30, 0x82, 0x01, 0x00, 0xFF])
        data.append(Data(plist.utf8))
        data.append(Data([0x00, 0xA0, 0x82]))
        #expect(APNsEnvironment.apsEnvironment(fromProvisioningProfile: data) == "development")
        #expect(APNsEnvironment.apsEnvironment(fromProvisioningProfile: Data("garbage".utf8)) == nil)
    }
}

// MARK: - App lock (F1)

@MainActor
private final class FakeAuthenticator: DeviceAuthenticator {
    var hasPasscode: Bool
    var result: DeviceAuthenticationResult = .success
    private(set) var prompts = 0
    var methodName: String { "Face ID" }

    init(hasPasscode: Bool) {
        self.hasPasscode = hasPasscode
    }

    func canAuthenticate() -> Bool { hasPasscode }

    func authenticate(reason: String) async -> DeviceAuthenticationResult {
        prompts += 1
        return result
    }
}

@Suite("App lock")
@MainActor
struct AppLockTests {
    @Test func policyTiming() {
        let policy = AppLockPolicy(enabled: true, deviceHasPasscode: true)
        let start = Date(timeIntervalSince1970: 1_000_000)
        #expect(policy.locksOnColdLaunch())
        #expect(!policy.locksOnReturn(backgroundedAt: start, now: start.addingTimeInterval(119)))
        #expect(!policy.locksOnReturn(backgroundedAt: start, now: start.addingTimeInterval(120)))
        #expect(policy.locksOnReturn(backgroundedAt: start, now: start.addingTimeInterval(121)))
        #expect(!policy.locksOnReturn(backgroundedAt: nil, now: start))

        let noPasscode = AppLockPolicy(enabled: true, deviceHasPasscode: false)
        #expect(!noPasscode.locksOnColdLaunch())
        #expect(!noPasscode.locksOnReturn(backgroundedAt: start, now: start.addingTimeInterval(3_600)))

        let disabled = AppLockPolicy(enabled: false, deviceHasPasscode: true)
        #expect(!disabled.locksOnColdLaunch())
        #expect(!disabled.locksOnReturn(backgroundedAt: start, now: start.addingTimeInterval(3_600)))
    }

    @Test func managerLocksOnLaunchAndAfterTwoMinutesAway() async {
        var clock = Date(timeIntervalSince1970: 2_000_000)
        let authenticator = FakeAuthenticator(hasPasscode: true)
        let lock = AppLockManager(authenticator: authenticator, defaults: freshDefaults(), now: { clock })
        #expect(lock.enabled)
        #expect(lock.isLocked)

        await lock.unlock()
        #expect(!lock.isLocked)

        lock.didEnterBackground()
        clock = clock.addingTimeInterval(60)
        lock.didBecomeActive()
        #expect(!lock.isLocked)

        lock.didEnterBackground()
        clock = clock.addingTimeInterval(180)
        lock.didBecomeActive()
        #expect(lock.isLocked)

        authenticator.result = .cancelled
        await lock.unlock()
        #expect(lock.isLocked)
        authenticator.result = .failed("Nope")
        await lock.unlock()
        #expect(lock.lastError == "Nope")
        #expect(authenticator.prompts == 3)
    }

    @Test func noPasscodeNeverLocksAndToggleIsPersisted() {
        let defaults = freshDefaults()
        let noPasscode = AppLockManager(authenticator: FakeAuthenticator(hasPasscode: false), defaults: defaults)
        #expect(!noPasscode.isLocked)
        #expect(!noPasscode.deviceHasPasscode)

        let lock = AppLockManager(authenticator: FakeAuthenticator(hasPasscode: true), defaults: defaults)
        lock.setEnabled(false)
        #expect(!lock.isLocked)
        let relaunched = AppLockManager(authenticator: FakeAuthenticator(hasPasscode: true), defaults: defaults)
        #expect(!relaunched.enabled)
        #expect(!relaunched.isLocked)
    }

    @Test func signedOutClearsTheLock() {
        let lock = AppLockManager(authenticator: FakeAuthenticator(hasPasscode: true), defaults: freshDefaults())
        #expect(lock.isLocked)
        lock.sessionEnded()
        #expect(!lock.isLocked)
    }
}

// MARK: - PDF share and validation (G1/G3)

@Suite("PDF sharing")
struct PdfShareTests {
    @Test func namesAreMeaningfulAndSanitised() {
        #expect(PdfShareFile.fileName(llcName: "Harbor & Pine LLC", kindTitle: "Prepared PDF") == "Harbor & Pine LLC - Prepared PDF.pdf")
        #expect(PdfShareFile.fileName(llcName: "A/B: C*D?\"E\"<F>|G\\H", kindTitle: "Signed PDF") == "A-B- C-D--E--F--G-H - Signed PDF.pdf")
        #expect(!PdfShareFile.fileName(llcName: "../../etc", kindTitle: "Faxed PDF").contains("/"))
        #expect(!PdfShareFile.fileName(llcName: "..hidden", kindTitle: "X").hasPrefix("."))
        #expect(PdfShareFile.fileName(llcName: "Line\nBreak\tTab", kindTitle: "Prepared PDF") == "Line-Break-Tab - Prepared PDF.pdf")
        #expect(PdfShareFile.fileName(llcName: nil, kindTitle: "Prepared PDF") == "Filing - Prepared PDF.pdf")
        #expect(PdfShareFile.fileName(llcName: "   ", kindTitle: "") == "Filing.pdf")
        let long = PdfShareFile.fileName(llcName: String(repeating: "x", count: 300), kindTitle: "Signed PDF")
        #expect(long.count < 120)
    }

    @Test func fileIsWrittenInItsOwnDirectoryAndRemoved() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("AdminKitTests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }

        let file = try PdfShareFile.make(data: Data("%PDF-1.4 test".utf8), llcName: "Acme LLC", kindTitle: "Signed PDF", in: root)
        #expect(file.url.lastPathComponent == "Acme LLC - Signed PDF.pdf")
        #expect(file.directory.lastPathComponent.hasPrefix(PdfShareFile.directoryPrefix))
        #expect(file.url.deletingLastPathComponent().standardizedFileURL == file.directory.standardizedFileURL)
        #expect(try Data(contentsOf: file.url) == Data("%PDF-1.4 test".utf8))

        file.remove()
        #expect(!FileManager.default.fileExists(atPath: file.directory.path))

        let leftover = try PdfShareFile.make(data: Data("x".utf8), llcName: nil, kindTitle: "A", in: root)
        let unrelated = root.appendingPathComponent("keep-me")
        try Data().write(to: unrelated)
        PdfShareFile.removeAll(in: root)
        #expect(!FileManager.default.fileExists(atPath: leftover.directory.path))
        #expect(FileManager.default.fileExists(atPath: unrelated.path))
    }

    @Test func onlyRealPDFsAreAccepted() async throws {
        let client = APIClient(baseURL: testBaseURL, tokenStore: InMemoryTokenStore(initial: "t"), transport: FixtureTransport())
        let pdf = try await client.filingPdf(id: "fixture_filing_004", kind: "generated")
        #expect(PdfValidation.isValidPDF(pdf))
        #expect(!PdfValidation.isValidPDF(Data()))
        #expect(!PdfValidation.isValidPDF(Data("<html>Error</html>".utf8)))
        #expect(!PdfValidation.isValidPDF(Data("%PDF-1.4 truncated garbage".utf8)))
    }

    @Test func webOnlyPdfSurfacesTheServerMessage() async {
        let client = APIClient(baseURL: testBaseURL, tokenStore: InMemoryTokenStore(initial: "t"), transport: FixtureTransport())
        do {
            _ = try await client.filingPdf(id: "fixture_filing_003", kind: "generated")
            Issue.record("Expected web_admin_only")
        } catch let APIError.server(code, message, status) {
            #expect(code == "web_admin_only")
            #expect(status == 403)
            #expect(message.contains("admin website"))
        } catch {
            Issue.record("Unexpected \(error)")
        }
    }
}

// MARK: - Review & release rules (N2/N3/N4)

private func record(
    status: String = "PDF_GENERATED",
    generatedPdfKey: String? = "filings/f/unsigned_v2.pdf",
    released: Bool? = false,
    reviewApprovedAt: Date? = nil,
    preflight: FilingPreflight? = FilingPreflight(status: "passed", checkedAt: Date(timeIntervalSince1970: 0)),
    hasUser: Bool = true,
    hasSignedPdf: Bool? = false,
    hasCustomerSignature: Bool? = false
) -> FilingRecord {
    FilingRecord(
        id: "f_1", status: status, tier: "standard", amountPaid: 14900,
        llcName: "Acme LLC", llcEin: nil, llcAddress: nil, llcCity: nil, llcState: nil, llcZip: nil,
        llcCountry: "US", llcDateIncorporated: nil, llcBusinessActivity: nil, llcBusinessCode: nil,
        ownerName: nil, ownerAddress: nil, ownerCountryCitizenship: nil, ownerCountryTaxResidence: nil,
        ownerCountryBusiness: nil, ownerFtin: nil, ownerItin: nil, ownerReferenceId: nil,
        taxYears: [2024], isDiirsp: false, reasonableCauseNarrative: nil, faxService: true,
        faxStatus: nil, faxedAt: nil, signedAt: nil, validationStatus: nil, validationCheckedAt: nil,
        createdAt: Date(timeIntervalSince1970: 0), updatedAt: Date(timeIntervalSince1970: 0),
        partnerId: nil, user: hasUser ? FilingUser(id: "u_1", email: "c@example.com") : nil, yearData: [],
        hasGeneratedPdf: generatedPdfKey != nil, hasSignedPdf: hasSignedPdf, hasFaxedPdf: false,
        hasCustomerSignature: hasCustomerSignature,
        generatedPdfKey: generatedPdfKey, reviewApprovedAt: reviewApprovedAt,
        inReview: false, released: released, pdfAccess: "app", preflight: preflight
    )
}

private let failedPreflight = FilingPreflight(
    status: "failed",
    checkedAt: Date(timeIntervalSince1970: 0),
    issues: [PreflightIssue(code: "A38", severity: "failure", message: "Missing amount")]
)

@Suite("Review action rules")
struct ReviewActionRuleTests {
    @Test func releaseNeedsPackageCustomerAndAnApprovedPreflight() {
        #expect(ReviewActionRules.isAvailable(.approveForSignature, for: record()))
        #expect(!ReviewActionRules.isAvailable(.approveForSignature, for: record(generatedPdfKey: nil)))
        #expect(!ReviewActionRules.isAvailable(.approveForSignature, for: record(hasUser: false)))
        #expect(!ReviewActionRules.isAvailable(.approveForSignature, for: record(preflight: nil)))
        #expect(!ReviewActionRules.isAvailable(.approveForSignature, for: record(preflight: failedPreflight)))
        #expect(ReviewActionRules.releaseBlocker(record(preflight: failedPreflight))?.contains("override") == true)

        let overridden = FilingPreflight(status: "failed", checkedAt: Date(), overriddenAt: Date(), overrideReason: "Checked by hand", issues: failedPreflight.issues)
        #expect(ReviewActionRules.isAvailable(.approveForSignature, for: record(preflight: overridden)))

        let a32 = FilingPreflight(status: "failed", checkedAt: Date(), overriddenAt: Date(), overrideReason: "Checked", issues: [PreflightIssue(code: "A32", severity: "failure", message: "No RCS")])
        #expect(!ReviewActionRules.isAvailable(.approveForSignature, for: record(preflight: a32)))
        #expect(ReviewActionRules.releaseBlocker(record(preflight: a32))?.hasPrefix("A32") == true)

        for status in ["SIGNED_UPLOADED", "FAXED", "CONFIRMED"] {
            #expect(!ReviewActionRules.isAvailable(.approveForSignature, for: record(status: status)))
        }
        #expect(!ReviewActionRules.isAvailable(.approveForSignature, for: record(status: "SIGNATURE_PENDING", released: true, reviewApprovedAt: Date())))
    }

    @Test func releasePayloadCarriesTheReviewedKey() {
        #expect(ReviewActionRules.payload(for: .approveForSignature, filing: record()) == ["expectedPdfKey": .string("filings/f/unsigned_v2.pdf")])
        #expect(ReviewActionRules.payload(for: .rerunPreflight, filing: record()) == nil)
        let reason = ReviewActionRules.payload(for: .approvePreflightOverride, filing: record(), overrideReason: "  " + String(repeating: "r", count: 600))
        if case let .string(text) = reason?["reason"] {
            #expect(text.count == 500)
        } else {
            Issue.record("Expected a reason")
        }
    }

    @Test func overrideOnlyForAnUnapprovedFailure() {
        #expect(ReviewActionRules.isAvailable(.approvePreflightOverride, for: record(preflight: failedPreflight)))
        #expect(!ReviewActionRules.isAvailable(.approvePreflightOverride, for: record()))
        #expect(!ReviewActionRules.isAvailable(.approvePreflightOverride, for: record(preflight: nil)))
        #expect(ReviewActionRules.isValidOverrideReason("ten chars!!"))
        #expect(!ReviewActionRules.isValidOverrideReason("  short  rsn "))
        #expect(!ReviewActionRules.isValidOverrideReason("a b c d e f g h i"))
    }

    @Test func rerunAndSsnRequestFollowTheStatus() {
        #expect(!ReviewActionRules.isAvailable(.rerunPreflight, for: record(status: "DRAFT")))
        #expect(ReviewActionRules.isAvailable(.rerunPreflight, for: record(status: "PAID")))
        #expect(ReviewActionRules.isAvailable(.rerunPreflight, for: record(status: "CONFIRMED")))
        for status in ["DRAFT", "FAXED", "CONFIRMED"] {
            #expect(!ReviewActionRules.isAvailable(.requestOwnerSsn, for: record(status: status)))
        }
        #expect(ReviewActionRules.isAvailable(.requestOwnerSsn, for: record(status: "SIGNATURE_PENDING")))
        #expect(!ReviewActionRules.isAvailable(.requestOwnerSsn, for: record(hasUser: false)))
    }

    @Test func reminderOnlyForAReleasedUnsignedPackage() {
        let released = record(status: "SIGNATURE_PENDING", released: true, reviewApprovedAt: Date())
        #expect(ReviewActionRules.isAvailable(.sendSignReminder, for: released))
        #expect(!ReviewActionRules.isAvailable(.sendSignReminder, for: record()))
        #expect(!ReviewActionRules.isAvailable(.sendSignReminder, for: record(status: "SIGNATURE_PENDING", released: true, hasCustomerSignature: true)))
        #expect(!ReviewActionRules.isAvailable(.sendSignReminder, for: record(status: "FAXED", released: true)))
        #expect(ReviewActionRules.isAvailable(.resendFaxConfirmation, for: record(status: "CONFIRMED", released: true)))
        #expect(!ReviewActionRules.isAvailable(.resendFaxConfirmation, for: record(status: "FAXED", released: true)))
    }

    @Test func keysOnlyForSideEffectingActions() {
        #expect(Set(ReviewAction.allCases.filter(\.needsIdempotencyKey)) == [.approveForSignature, .sendSignReminder, .resendFaxConfirmation, .requestOwnerSsn])
    }

    @Test func signaturePendingWarnsWhenNotReleased() {
        #expect(StatusChangeWarning.message(targetStatus: "SIGNATURE_PENDING", released: false)?.contains("Release to client") == true)
        #expect(StatusChangeWarning.message(targetStatus: "SIGNATURE_PENDING", released: true) == nil)
        #expect(StatusChangeWarning.message(targetStatus: "SIGNATURE_PENDING", released: nil) == nil)
        #expect(StatusChangeWarning.message(targetStatus: "FAXED", released: false) == nil)
    }

    @Test func listMarkersMirrorTheWebList() throws {
        func row(_ json: String) throws -> FilingSummary {
            try APIClient.decoder.decode(FilingSummary.self, from: Data(json.utf8))
        }
        let base = #""id":"f","llcName":"A","taxYears":[2024],"amountPaid":1,"updatedAt":"2026-12-01T00:00:00.000Z","customerEmail":null"#
        let express = try row("{\(base),\"status\":\"PAID\",\"tier\":\"express\",\"paidAt\":null,\"reviewApprovedAt\":null,\"inReview\":true}")
        #expect(FilingRowMarkers.markers(for: express) == [.inReview, .express])
        let notReleased = try row("{\(base),\"status\":\"PDF_GENERATED\",\"tier\":\"standard\",\"paidAt\":null,\"reviewApprovedAt\":null,\"inReview\":false}")
        #expect(FilingRowMarkers.markers(for: notReleased) == [.notReleased])
        let released = try row("{\(base),\"status\":\"SIGNATURE_PENDING\",\"tier\":\"express\",\"paidAt\":null,\"reviewApprovedAt\":\"2026-12-02T00:00:00.000Z\",\"inReview\":false}")
        #expect(FilingRowMarkers.markers(for: released).isEmpty)
        let draft = try row("{\(base),\"status\":\"DRAFT\",\"tier\":\"express\",\"paidAt\":null,\"reviewApprovedAt\":null,\"inReview\":false}")
        #expect(FilingRowMarkers.markers(for: draft).isEmpty)
        // Older server: no release keys, so no release-based markers.
        let old = try row("{\(base),\"status\":\"PDF_GENERATED\"}")
        #expect(!old.releaseInfoKnown)
        #expect(FilingRowMarkers.markers(for: old).isEmpty)
    }
}

// MARK: - Review actions over the wire

@Suite("Review action requests")
struct ReviewActionRequestTests {
    @Test func releaseSendsPayloadAndKey() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"ok":true,"approvedAt":"2026-12-10T10:00:00.000Z","emailSent":false,"emailError":"SMTP timeout","replayed":false}}"#)
        }
        let result = try await client.filingAction(
            id: "f_1",
            action: "approveForSignature",
            payload: ReviewActionRules.payload(for: .approveForSignature, filing: record()),
            idempotencyKey: "key-1"
        )
        let body = try jsonObject(try #require(transport.requests.first))
        #expect(body["action"] as? String == "approveForSignature")
        #expect(body["idempotencyKey"] as? String == "key-1")
        #expect((body["payload"] as? [String: Any])?["expectedPdfKey"] as? String == "filings/f/unsigned_v2.pdf")
        #expect(result.warnings == ["The customer email was not sent: SMTP timeout"])
    }

    @Test func staleKeyIsADefinitiveRejectionWithTheServerMessage() async {
        let (client, _, _) = makeTestClient { _ in
            (409, #"{"error":{"code":"stale_pdf_key","message":"The package changed since you opened this page. Reload, check the current PDF, and release it again."}}"#)
        }
        do {
            _ = try await client.filingAction(id: "f_1", action: "approveForSignature", payload: ["expectedPdfKey": .string("old")], idempotencyKey: "k")
            Issue.record("Expected a 409")
        } catch {
            #expect(PendingActionKeyStore.isDefinitiveRejection(error))
            if case let APIError.server(code, message, _) = error {
                #expect(code == "stale_pdf_key")
                #expect(message.hasPrefix("The package changed"))
            } else {
                Issue.record("Unexpected \(error)")
            }
        }
    }

    @Test func rerunResultReportsAFailedPreflight() async throws {
        let (client, _, _) = makeTestClient { _ in
            (200, #"{"data":{"ok":true,"ran":true,"status":"failed","failures":[{"id":"A38","message":"x"}],"warnings":[],"checkedAt":"2026-12-10T10:00:00.000Z","overrideCleared":true,"replayed":false}}"#)
        }
        let result = try await client.filingAction(id: "f_1", action: "rerunPreflight")
        #expect(result.status == "failed")
        #expect(result.warnings.contains { $0.hasPrefix("Pre-flight checks failed") })
        #expect(result.warnings.contains("The recorded pre-flight override was cleared."))
    }
}

// MARK: - New contract decoding (N1)

@Suite("Round 2 contract")
struct Round2ContractTests {
    // src/app/api/admin/v1/filings/[id]/route.ts + lib/admin/v1Filing.ts
    @Test func filingDetailDecodesReleaseAndPreflight() async throws {
        let client = APIClient(baseURL: testBaseURL, tokenStore: InMemoryTokenStore(initial: "t"), transport: FixtureTransport())
        let failed = try await client.filingDetail(id: "fixture_filing_003").filing
        #expect(failed.released == false)
        #expect(failed.pdfAccess == "web_only")
        #expect(failed.ownerSsnMasked == "•••-••-6789")
        #expect(failed.ownerSsnSubmittedAt != nil)
        #expect(failed.preflight?.isFailed == true)
        #expect(failed.preflight?.failures.map(\.code) == ["A38", "A12"])
        #expect(failed.preflight?.warnings.map(\.code) == ["W42"])
        #expect(failed.llcFormationState == "DE")

        let ready = try await client.filingDetail(id: "fixture_filing_002").filing
        #expect(ReviewActionRules.isAvailable(.approveForSignature, for: ready))
        #expect(ready.generatedPdfKey == "filings/fixture/unsigned_v3.pdf")
        #expect(ready.inReview == true)

        let released = try await client.filingDetail(id: "fixture_filing_004").filing
        #expect(released.released == true)
        #expect(released.reviewApprovedAt != nil)
    }

    @Test func malformedOrMissingNewKeysNeverFailTheDetail() throws {
        let base = #"{"id":"f","status":"PAID","tier":"standard","amountPaid":1,"llcName":null,"llcEin":null,"llcAddress":null,"llcCity":null,"llcState":null,"llcZip":null,"llcCountry":"US","llcDateIncorporated":null,"llcBusinessActivity":null,"llcBusinessCode":null,"ownerName":null,"ownerAddress":null,"ownerCountryCitizenship":null,"ownerCountryTaxResidence":null,"ownerCountryBusiness":null,"ownerFtin":null,"ownerItin":null,"ownerReferenceId":null,"taxYears":[],"isDiirsp":false,"reasonableCauseNarrative":null,"faxService":false,"faxStatus":null,"faxedAt":null,"signedAt":null,"validationStatus":null,"validationCheckedAt":null,"createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","partnerId":null,"user":null,"yearData":[]"#
        let old = try APIClient.decoder.decode(FilingRecord.self, from: Data((base + "}").utf8))
        #expect(old.preflight == nil)
        #expect(old.released == nil)

        let weird = try APIClient.decoder.decode(
            FilingRecord.self,
            from: Data((base + #","preflight":"broken","released":"yes","reviewApprovedAt":"not a date","inReview":1}"#).utf8)
        )
        #expect(weird.preflight == nil)
        #expect(weird.released == nil)
        #expect(weird.reviewApprovedAt == nil)

        let partial = try APIClient.decoder.decode(
            FilingRecord.self,
            from: Data((base + #","preflight":{"status":"failed","checkedAt":null,"failures":[{"code":"A1","severity":"failure","message":"m"},{"nope":true},{"severity":"warning","message":"w"}]}}"#).utf8)
        )
        #expect(partial.preflight?.failures.map(\.code) == ["A1"])
        #expect(partial.preflight?.warnings.map(\.code) == ["unknown"])
    }

    // src/app/api/admin/v1/applications/rows.ts extensionRow
    @Test func extensionRowsDecodeAndEditStatusAndNotesOnly() async throws {
        let client = APIClient(baseURL: testBaseURL, tokenStore: InMemoryTokenStore(initial: "t"), transport: FixtureTransport())
        let page = try await client.applications(type: "extension", status: nil, cursor: nil, limit: 25)
        #expect(page.items.count == 2)
        let statuses = Set(ApplicationStatuses.statuses(for: "extension"))
        #expect(statuses == ["PAYMENT_PENDING", "IN_REVIEW", "PROCESSING", "COMPLETED", "CANCELLED"])
        #expect(page.items.allSatisfy { statuses.contains($0.status) && $0.taxYear == 2026 && $0.paidAt != nil && $0.adminNotesKnown })

        var edit = ApplicationEditState(application: page.items[1], type: "extension")
        #expect(!edit.editsIdentifier)
        edit.identifier = ""
        edit.status = "PROCESSING"
        edit.notes = "Faxing today"
        #expect(edit.changedFields == ["status": .string("PROCESSING"), "adminNotes": .string("Faxing today")])
        #expect(edit.canSave)

        let update = try await client.updateApplication(type: "extension", id: page.items[1].id, fields: edit.changedFields)
        #expect(update.status == .value("PROCESSING"))
    }

    @Test func notesCaveatOnlyWhenTheServerDidNotSendNotes() throws {
        let withKey = try APIClient.decoder.decode(
            ApplicationSummary.self,
            from: Data(#"{"id":"a","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","fullName":"F","email":"e@x.com","status":"RECEIVED","adminNotes":null}"#.utf8)
        )
        #expect(withKey.adminNotesKnown)
        let without = try APIClient.decoder.decode(
            ApplicationSummary.self,
            from: Data(#"{"id":"a","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","fullName":"F","email":"e@x.com","status":"RECEIVED"}"#.utf8)
        )
        #expect(!without.adminNotesKnown)
    }

    // src/lib/admin/reporting.ts applicationQueue.extension
    @Test func dashboardExtensionQueueIsOptional() async throws {
        let client = APIClient(baseURL: testBaseURL, tokenStore: InMemoryTokenStore(initial: "t"), transport: FixtureTransport())
        let dashboard = try await client.dashboard(range: "30d")
        #expect(dashboard.applicationQueue.extensionQueue?["IN_REVIEW"] == 3)
        let old = try APIClient.decoder.decode(ApplicationQueue.self, from: Data(#"{"ein":{},"itin":{}}"#.utf8))
        #expect(old.extensionQueue == nil)
    }

    // src/app/api/admin/v1/counters/route.ts
    @Test func countersDecodeAndA404HidesThem() async throws {
        let (client, _, transport) = makeTestClient { _ in
            (200, #"{"data":{"filingsInReview":2,"unfinishedDrafts":9,"applicationsAwaiting":1,"unreadMessages":3,"unreadFaxes":0,"openQuestions":4}}"#)
        }
        let counters = try #require(try await client.counters())
        #expect(counters.filingsInReview == 2)
        #expect(counters.rows.count == 6)
        #expect(transport.requests.first?.url?.path == "/api/admin/v1/counters")

        let (oldServer, _, _) = makeTestClient { _ in (404, "<html>Not Found</html>") }
        #expect(try await oldServer.counters() == nil)

        let partial = try APIClient.decoder.decode(AdminCounters.self, from: Data(#"{"filingsInReview":"x","unreadMessages":5}"#.utf8))
        #expect(partial.rows.map(\.label) == ["Unread messages"])
    }

    @MainActor @Test func dashboardHidesCountersOnAnOlderServer() async {
        let (client, store, _) = makeTestClient { request in
            if request.url?.path == "/api/admin/v1/counters" {
                return (404, #"{"error":{"code":"not_found","message":"Not found"}}"#)
            }
            return (200, String(decoding: FixtureURLProtocol.fixtureResponse(for: request).body, as: UTF8.self))
        }
        let auth = AuthManager(client: client, tokenStore: store, expiryStore: InMemoryExpiryStore())
        let viewModel = DashboardViewModel(client: client, authManager: auth)
        await viewModel.load()
        #expect(viewModel.summary != nil)
        #expect(viewModel.errorMessage == nil)
        #expect(viewModel.counters == nil)
    }
}

// MARK: - Session expiry (C6) and transport (F3)

final class InMemoryExpiryStore: SessionExpiryStore, @unchecked Sendable {
    private let lock = NSLock()
    private var value: Date?

    init(_ value: Date? = nil) {
        self.value = value
    }

    func read() -> Date? { lock.withLock { value } }
    func write(_ date: Date?) { lock.withLock { value = date } }
}

@Suite("Session expiry")
@MainActor
struct SessionExpiryTests {
    @Test func loginStoresTheServerExpiryAndSignOutClearsIt() async throws {
        let (client, store, _) = makeTestClient(token: nil) { request in
            switch request.url?.path {
            case "/api/admin/v1/auth/login":
                return (200, #"{"data":{"deviceToken":"t","expiresAt":"2027-01-09T12:00:00.000Z","admin":{"id":"a","email":"ops@example.com","name":null}}}"#)
            default:
                return (204, "")
            }
        }
        let expiry = InMemoryExpiryStore()
        let auth = AuthManager(client: client, tokenStore: store, signOutNetworkBudget: .milliseconds(200), expiryStore: expiry)
        try await auth.signIn(email: "ops@example.com", password: "pw")
        let expected = try #require(APIClient.parseISODate("2027-01-09T12:00:00.000Z"))
        #expect(auth.sessionExpiresAt == expected)
        #expect(expiry.read() == expected)

        await auth.signOut()
        #expect(auth.sessionExpiresAt == nil)
        #expect(expiry.read() == nil)
    }

    @Test func noExpiryFromTheServerMeansNothingIsShown() async throws {
        let (client, store, _) = makeTestClient(token: nil) { _ in
            (200, #"{"data":{"deviceToken":"t","admin":{"id":"a","email":null}}}"#)
        }
        let auth = AuthManager(client: client, tokenStore: store, expiryStore: InMemoryExpiryStore(Date()))
        try await auth.exchange(pastedLinkOrToken: "magic-token")
        #expect(auth.sessionExpiresAt == nil)
    }

    @Test func restoreReadsTheStoredExpiry() async {
        let (client, store, _) = makeTestClient { _ in (200, meJSON) }
        let stored = Date(timeIntervalSince1970: 1_900_000_000)
        let auth = AuthManager(client: client, tokenStore: store, expiryStore: InMemoryExpiryStore(stored))
        await auth.restore()
        #expect(auth.sessionExpiresAt == stored)
    }

    @Test func noticeOnlyInTheLastThreeDays() {
        let now = Date(timeIntervalSince1970: 1_000_000)
        #expect(!SessionExpiryNotice.shouldWarn(expiresAt: nil, now: now))
        #expect(!SessionExpiryNotice.shouldWarn(expiresAt: now.addingTimeInterval(4 * 86_400), now: now))
        #expect(SessionExpiryNotice.shouldWarn(expiresAt: now.addingTimeInterval(3 * 86_400), now: now))
        #expect(SessionExpiryNotice.shouldWarn(expiresAt: now.addingTimeInterval(60), now: now))
        #expect(!SessionExpiryNotice.shouldWarn(expiresAt: now.addingTimeInterval(-60), now: now))
    }
}

@Suite("Transport")
struct TransportTests {
    @Test func productionSessionStoresNothing() {
        let configuration = APIClient.makeEphemeralConfiguration()
        #expect(configuration.urlCache == nil)
        #expect(configuration.httpCookieStorage == nil)
        #expect(configuration.httpShouldSetCookies == false)
        #expect(configuration.urlCredentialStorage == nil)
        #expect(configuration.requestCachePolicy == .reloadIgnoringLocalCacheData)
    }
}
