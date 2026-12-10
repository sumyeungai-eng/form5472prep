import CoreGraphics
import Foundation
import Testing
@testable import AdminKit

// Final-review fixes before TestFlight: B1, S1, S3, S4, S5, S7, N1, L1.

private func isolatedDefaults() -> UserDefaults {
    UserDefaults(suiteName: "AdminKitFinalReviewTests.\(UUID().uuidString)")!
}

private let sandboxEnvironment = APNsEnvironment(value: "sandbox", source: .buildConfiguration)

@MainActor
private final class RecordingPushPlatform: PushPlatform {
    var currentPermission: PushPermission
    var grantOnRequest = true
    private(set) var registerCalls = 0
    private(set) var unregisterCalls = 0
    private(set) var permissionRequests = 0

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
    func clearBadge() {}
}

// MARK: - B1 / S5: push permission and sign-out

@Suite("Push permission on a fresh install")
@MainActor
struct PushFreshInstallTests {
    @Test func policyAsksOnlyWhenWantedSignedInAndNeverAsked() {
        #expect(PushRegistrationPolicy.shouldRequestPermission(alertsEnabled: true, permission: .notDetermined, signedIn: true))
        #expect(!PushRegistrationPolicy.shouldRequestPermission(alertsEnabled: false, permission: .notDetermined, signedIn: true))
        #expect(!PushRegistrationPolicy.shouldRequestPermission(alertsEnabled: true, permission: .notDetermined, signedIn: false))
        for permission in [PushPermission.authorized, .denied, .unknown] {
            #expect(!PushRegistrationPolicy.shouldRequestPermission(alertsEnabled: true, permission: permission, signedIn: true))
        }
    }

    @Test func firstSignInAsksIOSThenRegisters() async {
        let (client, _, _) = makeTestClient { _ in (204, "") }
        let platform = RecordingPushPlatform(permission: .notDetermined)
        // Default preferences: alerts ON without the toggle ever being used.
        let manager = PushManager(client: client, platform: platform, preferences: PushPreferences(defaults: isolatedDefaults()), environment: sandboxEnvironment)
        #expect(manager.alertsEnabled)

        await manager.sessionDidChange(signedIn: true)
        #expect(platform.permissionRequests == 1)
        #expect(manager.permission == .authorized)
        #expect(platform.registerCalls == 1)

        // Already answered: never asked again.
        await manager.sessionDidChange(signedIn: true)
        #expect(platform.permissionRequests == 1)
        #expect(platform.registerCalls == 2)
    }

    @Test func declinedPromptDoesNotRegisterOrAskAgain() async {
        let (client, _, transport) = makeTestClient { _ in (204, "") }
        let platform = RecordingPushPlatform(permission: .notDetermined)
        platform.grantOnRequest = false
        let manager = PushManager(client: client, platform: platform, preferences: PushPreferences(defaults: isolatedDefaults()), environment: sandboxEnvironment)

        await manager.sessionDidChange(signedIn: true)
        #expect(platform.permissionRequests == 1)
        #expect(platform.registerCalls == 0)
        #expect(manager.state == .denied)
        await manager.sessionDidChange(signedIn: true)
        #expect(platform.permissionRequests == 1)
        #expect(transport.requests.isEmpty)
    }

    @Test func signedOutOrAlertsOffNeverPrompts() async {
        let platform = RecordingPushPlatform(permission: .notDetermined)
        let manager = PushManager(platform: platform, preferences: PushPreferences(defaults: isolatedDefaults()), environment: sandboxEnvironment)
        await manager.syncRegistration()
        #expect(platform.permissionRequests == 0)

        let defaults = isolatedDefaults()
        PushPreferences(defaults: defaults).alertsEnabled = false
        let off = RecordingPushPlatform(permission: .notDetermined)
        let offManager = PushManager(platform: off, preferences: PushPreferences(defaults: defaults), environment: sandboxEnvironment)
        await offManager.sessionDidChange(signedIn: true)
        #expect(off.permissionRequests == 0)
    }

    @Test func signOutAlwaysUnregistersOnThisPhone() async {
        // The server is unreachable: the local unregister still happens.
        let (client, _, _) = makeTestClient { _ in throw URLError(.notConnectedToInternet) }
        let platform = RecordingPushPlatform(permission: .authorized)
        let manager = PushManager(client: client, platform: platform, preferences: PushPreferences(defaults: isolatedDefaults()), environment: sandboxEnvironment)
        await manager.sessionDidChange(signedIn: true)
        await manager.handleDeviceToken(Data(repeating: 1, count: 32))

        await manager.sessionDidChange(signedIn: false)
        #expect(platform.unregisterCalls == 1)
        #expect(manager.state != .registered)

        await manager.sessionDidChange(signedIn: true)
        #expect(platform.registerCalls == 2)
    }

    @Test func everyCompletedSignInBumpsTheGenerationEvenWhenAlreadySignedIn() async throws {
        let (client, store, _) = makeTestClient(token: nil) { request in
            switch request.url?.path {
            case "/api/admin/v1/auth/login", "/api/admin/v1/auth/exchange":
                return (200, #"{"data":{"deviceToken":"t","admin":{"id":"a","email":"ops@example.com","name":null}}}"#)
            default:
                return (204, "")
            }
        }
        let auth = AuthManager(client: client, tokenStore: store, expiryStore: InMemoryExpiryStore())
        #expect(auth.signInGeneration == 0)
        try await auth.signIn(email: "ops@example.com", password: "pw")
        #expect(auth.isSignedIn)
        #expect(auth.signInGeneration == 1)
        // A magic link opened while the app is already signed in: the phase
        // stays "signed in", the generation still moves (push re-registers).
        try await auth.exchange(pastedLinkOrToken: "magic-token")
        #expect(auth.isSignedIn)
        #expect(auth.signInGeneration == 2)
    }
}

// MARK: - S4 / S7: app lock lifecycle

@MainActor
private final class ScriptedAuthenticator: DeviceAuthenticator {
    var hasPasscode = true
    var result: DeviceAuthenticationResult = .cancelled
    private(set) var prompts = 0
    var methodName: String { "Face ID" }

    func canAuthenticate() -> Bool { hasPasscode }

    func authenticate(reason: String) async -> DeviceAuthenticationResult {
        prompts += 1
        return result
    }
}

@Suite("App lock lifecycle")
@MainActor
struct AppLockLifecycleTests {
    private let policy = AppLockPolicy(enabled: true, deviceHasPasscode: true)
    private let start = Date(timeIntervalSince1970: 5_000_000)

    @Test func returnLocksOnBackgroundToInactiveWhileTheCoverIsUp() {
        var lifecycle = AppLockLifecycle(isLocked: false)
        lifecycle.phaseChanged(from: .active, to: .inactive, policy: policy, now: start)
        lifecycle.phaseChanged(from: .inactive, to: .background, policy: policy, now: start)
        lifecycle.phaseChanged(from: .background, to: .inactive, policy: policy, now: start.addingTimeInterval(121))
        // Locked before the scene is active, so the content never shows.
        #expect(lifecycle.isLocked)
        #expect(lifecycle.backgroundedAt == nil)
        lifecycle.phaseChanged(from: .inactive, to: .active, policy: policy, now: start.addingTimeInterval(122))
        #expect(lifecycle.isLocked)
    }

    @Test func shortTripsAndTransientInactivityNeverLock() {
        var lifecycle = AppLockLifecycle(isLocked: false)
        lifecycle.phaseChanged(from: .inactive, to: .background, policy: policy, now: start)
        lifecycle.phaseChanged(from: .background, to: .inactive, policy: policy, now: start.addingTimeInterval(60))
        lifecycle.phaseChanged(from: .inactive, to: .active, policy: policy, now: start.addingTimeInterval(61))
        #expect(!lifecycle.isLocked)
        // Control Center / a system sheet: inactive and back, no background.
        lifecycle.phaseChanged(from: .active, to: .inactive, policy: policy, now: start.addingTimeInterval(500))
        lifecycle.phaseChanged(from: .inactive, to: .active, policy: policy, now: start.addingTimeInterval(900))
        #expect(!lifecycle.isLocked)
    }

    @Test func autoPromptOncePerLockEventAndResetByBackground() {
        var lifecycle = AppLockLifecycle(isLocked: true)
        let first = lifecycle.consumeAutoPrompt()
        #expect(first)
        // Face ID's sheet makes the scene inactive and active again.
        lifecycle.phaseChanged(from: .active, to: .inactive, policy: policy, now: start)
        lifecycle.phaseChanged(from: .inactive, to: .active, policy: policy, now: start)
        let afterSheet = lifecycle.consumeAutoPrompt()
        #expect(!afterSheet)
        #expect(lifecycle.isLocked)

        lifecycle.phaseChanged(from: .inactive, to: .background, policy: policy, now: start)
        lifecycle.phaseChanged(from: .background, to: .inactive, policy: policy, now: start.addingTimeInterval(10))
        lifecycle.phaseChanged(from: .inactive, to: .active, policy: policy, now: start.addingTimeInterval(10))
        let afterBackground = lifecycle.consumeAutoPrompt()
        #expect(afterBackground)

        lifecycle.unlock()
        let afterUnlock = lifecycle.consumeAutoPrompt()
        #expect(!afterUnlock)
    }

    @Test func removedPasscodeUnlocks() {
        var lifecycle = AppLockLifecycle(isLocked: true)
        lifecycle.phaseChanged(
            from: .background,
            to: .inactive,
            policy: AppLockPolicy(enabled: true, deviceHasPasscode: false),
            now: start
        )
        #expect(!lifecycle.isLocked)
    }

    @Test func cancelledFaceIDIsNotPromptedAgainAutomatically() async {
        let authenticator = ScriptedAuthenticator()
        var clock = start
        let lock = AppLockManager(authenticator: authenticator, defaults: isolatedDefaults(), now: { clock })
        #expect(lock.isLocked)

        await lock.autoUnlockIfNeeded()
        #expect(authenticator.prompts == 1)
        // Returning from the Face ID sheet: inactive → active, no new prompt.
        lock.scenePhaseChanged(from: .active, to: .inactive)
        lock.scenePhaseChanged(from: .inactive, to: .active)
        await lock.autoUnlockIfNeeded()
        #expect(authenticator.prompts == 1)
        #expect(lock.isLocked)

        // The visible Unlock button always asks.
        authenticator.result = .failed("Not recognised")
        await lock.unlock()
        #expect(authenticator.prompts == 2)
        await lock.autoUnlockIfNeeded()
        #expect(authenticator.prompts == 2)

        // A new trip to the background allows one automatic prompt again.
        lock.scenePhaseChanged(from: .inactive, to: .background)
        clock = clock.addingTimeInterval(5)
        lock.scenePhaseChanged(from: .background, to: .inactive)
        lock.scenePhaseChanged(from: .inactive, to: .active)
        authenticator.result = .success
        await lock.autoUnlockIfNeeded()
        #expect(authenticator.prompts == 3)
        #expect(!lock.isLocked)
    }

    @Test func managerLocksAtInactiveAfterTheGracePeriod() {
        let authenticator = ScriptedAuthenticator()
        var clock = start
        let lock = AppLockManager(authenticator: authenticator, defaults: isolatedDefaults(), now: { clock })
        lock.sessionEnded()
        #expect(!lock.isLocked)
        lock.scenePhaseChanged(from: .inactive, to: .background)
        clock = clock.addingTimeInterval(AppLockPolicy.backgroundGrace + 1)
        lock.scenePhaseChanged(from: .background, to: .inactive)
        #expect(lock.isLocked)
    }
}

// MARK: - S1: release pins the reviewed package

private func filing(generatedPdfKey: String?, pdfAccess: String? = "app") -> FilingRecord {
    FilingRecord(
        id: "f_9", status: "PDF_GENERATED", tier: "standard", amountPaid: 14900,
        llcName: "Acme LLC", llcEin: nil, llcAddress: nil, llcCity: nil, llcState: nil, llcZip: nil,
        llcCountry: "US", llcDateIncorporated: nil, llcBusinessActivity: nil, llcBusinessCode: nil,
        ownerName: nil, ownerAddress: nil, ownerCountryCitizenship: nil, ownerCountryTaxResidence: nil,
        ownerCountryBusiness: nil, ownerFtin: nil, ownerItin: nil, ownerReferenceId: nil,
        taxYears: [2024], isDiirsp: false, reasonableCauseNarrative: nil, faxService: true,
        faxStatus: nil, faxedAt: nil, signedAt: nil, validationStatus: nil, validationCheckedAt: nil,
        createdAt: Date(timeIntervalSince1970: 0), updatedAt: Date(timeIntervalSince1970: 0),
        partnerId: nil, user: FilingUser(id: "u_1", email: "c@example.com"), yearData: [],
        hasGeneratedPdf: generatedPdfKey != nil, hasSignedPdf: false, hasFaxedPdf: false,
        hasCustomerSignature: false, generatedPdfKey: generatedPdfKey,
        inReview: false, released: false, pdfAccess: pdfAccess,
        preflight: FilingPreflight(status: "passed", checkedAt: Date(timeIntervalSince1970: 0))
    )
}

@Suite("Release pins the reviewed package")
@MainActor
struct ReleasePinningTests {
    @Test func readinessFollowsWhatTheOperatorOpened() {
        let current = filing(generatedPdfKey: "pkg_v2.pdf")
        #expect(ReviewActionRules.releaseReadiness(reviewedPdfKey: nil, filing: current) == .notOpened)
        #expect(ReviewActionRules.releaseReadiness(reviewedPdfKey: "", filing: current) == .notOpened)
        #expect(ReviewActionRules.releaseReadiness(reviewedPdfKey: "pkg_v1.pdf", filing: current) == .changedSinceOpened)
        #expect(ReviewActionRules.releaseReadiness(reviewedPdfKey: "pkg_v2.pdf", filing: current) == .ready(pdfKey: "pkg_v2.pdf"))
        #expect(ReviewActionRules.releaseReadiness(reviewedPdfKey: "pkg_v2.pdf", filing: filing(generatedPdfKey: "pkg_v2.pdf", pdfAccess: "web_only")) == .webOnly)

        #expect(ReviewActionRules.ReleaseReadiness.notOpened.message.contains("You haven't opened this package"))
        #expect(ReviewActionRules.ReleaseReadiness.changedSinceOpened.message.contains("changed since you opened it"))
        #expect(ReviewActionRules.ReleaseReadiness.notOpened.pdfKey == nil)
    }

    @Test func payloadSendsTheReviewedKeyNotTheLiveOne() {
        // The detail reloaded (re-run pre-flight rebuilt the package) after
        // the operator opened v1: the request still names v1, so the server
        // refuses with stale_pdf_key instead of releasing an unseen v2.
        let reloaded = filing(generatedPdfKey: "pkg_v2.pdf")
        let payload = ReviewActionRules.payload(for: .approveForSignature, filing: reloaded, reviewedPdfKey: "pkg_v1.pdf")
        #expect(payload == ["expectedPdfKey": .string("pkg_v1.pdf")])
    }

    @Test func trackerRecordsTheOpenedKeyInMemory() {
        let tracker = ReviewedPdfTracker()
        tracker.recordOpened(filingID: "f_9", pdfKey: nil)
        tracker.recordOpened(filingID: "f_9", pdfKey: "")
        #expect(tracker.reviewedKey(filingID: "f_9") == nil)
        tracker.recordOpened(filingID: "f_9", pdfKey: "pkg_v1.pdf")
        tracker.recordOpened(filingID: "f_9", pdfKey: "pkg_v2.pdf")
        #expect(tracker.reviewedKey(filingID: "f_9") == "pkg_v2.pdf")
        #expect(tracker.reviewedKey(filingID: "f_other") == nil)
        tracker.removeAll()
        #expect(tracker.reviewedKey(filingID: "f_9") == nil)
    }

    @Test func pendingEntryKeepsThePayloadForAnIdenticalRetry() throws {
        let defaults = isolatedDefaults()
        var counter = 0
        let store = PendingActionKeyStore(defaults: defaults, makeKey: { counter += 1; return "key-\(counter)" })
        let first = store.begin(
            filingID: "f_9",
            action: ReviewAction.approveForSignature.rawValue,
            payload: ["expectedPdfKey": .string("pkg_v1.pdf")]
        )
        // A retry after an unknown outcome, even with a newer key in hand,
        // gets the original request back.
        let retry = store.begin(
            filingID: "f_9",
            action: ReviewAction.approveForSignature.rawValue,
            payload: ["expectedPdfKey": .string("pkg_v2.pdf")]
        )
        #expect(retry.key == first.key)
        #expect(retry.payload == ["expectedPdfKey": .string("pkg_v1.pdf")])

        // Survives a relaunch.
        let relaunched = PendingActionKeyStore(defaults: defaults)
        #expect(relaunched.pending(filingID: "f_9", action: ReviewAction.approveForSignature.rawValue)?.payload
            == ["expectedPdfKey": .string("pkg_v1.pdf")])
    }

    @Test func entriesFromOlderBuildsStillDecode() throws {
        let defaults = isolatedDefaults()
        let created = Date().timeIntervalSinceReferenceDate
        let legacy = #"{"f_9|approveForSignature":{"key":"legacy","createdAt":\#(created)}}"#
        defaults.set(Data(legacy.utf8), forKey: "AdminKit.pendingActionKeys.v1")
        let store = PendingActionKeyStore(defaults: defaults)
        let entry = try #require(store.pending(filingID: "f_9", action: "approveForSignature"))
        #expect(entry.key == "legacy")
        #expect(entry.payload == nil)
    }
}

// MARK: - S3: customer message after an unknown outcome

@Suite("Message send recovery")
struct MessageSendRecoveryTests {
    private func message(_ id: String, admin: Bool, _ body: String, at seconds: TimeInterval) -> FilingMessage {
        FilingMessage(id: id, fromAdmin: admin, body: body, readAt: nil, createdAt: Date(timeIntervalSince1970: seconds))
    }

    @Test func onlyNonDefinitiveFailuresAreUnknown() {
        #expect(MessageSendRecovery.isOutcomeUnknown(APIError.transport(URLError(.timedOut))))
        #expect(MessageSendRecovery.isOutcomeUnknown(APIError.transport(URLError(.networkConnectionLost))))
        #expect(MessageSendRecovery.isOutcomeUnknown(APIError.server(code: "http_502", message: "Bad Gateway", status: 502)))
        #expect(MessageSendRecovery.isOutcomeUnknown(APIError.server(code: "internal_error", message: "x", status: 500)))
        #expect(MessageSendRecovery.isOutcomeUnknown(APIError.decoding(URLError(.zeroByteResource))))
        #expect(!MessageSendRecovery.isOutcomeUnknown(APIError.server(code: "invalid_request", message: "x", status: 400)))
        #expect(!MessageSendRecovery.isOutcomeUnknown(APIError.unauthorized))
        #expect(!MessageSendRecovery.isOutcomeUnknown(APIError.notFound))
    }

    @Test func newestNewAdminMessageWithTheDraftMeansSent() {
        let known: Set<String> = ["m1", "m2"]
        let reloaded = [
            message("m1", admin: true, "Earlier note", at: 1),
            message("m2", admin: false, "Customer question", at: 2),
            message("m3", admin: true, "Your package is ready.\n", at: 3),
        ]
        #expect(MessageSendRecovery.resolve(draft: "  Your package is ready.", reloadedMessages: reloaded, knownMessageIDs: known) == .sent)
    }

    @Test func anythingElseKeepsTheDraftWithAWarning() {
        let known: Set<String> = ["m1"]
        // Reload failed or the message is not there.
        #expect(MessageSendRecovery.resolve(draft: "Hello", reloadedMessages: [message("m1", admin: true, "Hello", at: 1)], knownMessageIDs: known) == .mayHaveBeenSent)
        // A newer admin message with different text.
        #expect(MessageSendRecovery.resolve(draft: "Hello", reloadedMessages: [message("m1", admin: true, "Hello", at: 1), message("m4", admin: true, "Other", at: 4)], knownMessageIDs: known) == .mayHaveBeenSent)
        // The match is a customer message, not ours.
        #expect(MessageSendRecovery.resolve(draft: "Hello", reloadedMessages: [message("m5", admin: false, "Hello", at: 5)], knownMessageIDs: known) == .mayHaveBeenSent)
        #expect(MessageSendRecovery.resolve(draft: "Hello", reloadedMessages: [], knownMessageIDs: []) == .mayHaveBeenSent)
        #expect(MessageSendRecovery.mayHaveBeenSentMessage == "This message may already have been sent — check the thread before sending again.")
    }
}

// MARK: - N1: when "the outcome is unknown" is true

@Suite("Action outcome wording")
struct ActionOutcomeTests {
    @Test func serverCodesThatSayWhatHappenedAreDefinitiveForTheWording() {
        #expect(!ActionOutcome.isUnknown(APIError.server(code: "fax_submit_rejected", message: "The fax provider refused the fax; nothing was sent.", status: 502)))
        #expect(!ActionOutcome.isUnknown(APIError.server(code: "receipt_unavailable", message: "No receipt; nothing was emailed.", status: 503)))
        #expect(!ActionOutcome.isUnknown(APIError.server(code: "invalid_request", message: "x", status: 400)))
        #expect(!ActionOutcome.isUnknown(APIError.server(code: "rate_limited", message: "x", status: 429)))
        #expect(!ActionOutcome.isUnknown(APIError.unauthorized))
        #expect(!ActionOutcome.isUnknown(APIError.notFound))
    }

    @Test func networkTimeoutsBare5xxAndInProgressAreUnknown() {
        #expect(ActionOutcome.isUnknown(APIError.transport(URLError(.timedOut))))
        #expect(ActionOutcome.isUnknown(APIError.transport(URLError(.notConnectedToInternet))))
        #expect(ActionOutcome.isUnknown(APIError.server(code: "http_502", message: "Bad Gateway", status: 502)))
        #expect(ActionOutcome.isUnknown(APIError.server(code: "http_504", message: "Gateway Timeout", status: 504)))
        #expect(ActionOutcome.isUnknown(APIError.server(code: "operation_in_progress", message: "x", status: 409)))
    }
}

// MARK: - L1: chips wrap instead of truncating

@Suite("Wrapping chip layout")
struct FlowLayoutTests {
    @Test func chipsKeepTheirWidthAndWrapOntoNewLines() {
        let sizes = [CGSize(width: 120, height: 20), CGSize(width: 90, height: 20), CGSize(width: 150, height: 22)]
        let result = AdminFlowLayout.arrange(sizes: sizes, maxWidth: 250, spacing: 6, lineSpacing: 6)
        #expect(result.frames.map(\.size) == sizes)
        #expect(result.frames[0].origin == .zero)
        #expect(result.frames[1].origin == CGPoint(x: 126, y: 0))
        #expect(result.frames[2].origin == CGPoint(x: 0, y: 26))
        #expect(result.size == CGSize(width: 216, height: 48))
        #expect(result.frames.allSatisfy { $0.maxX <= 250 })
    }

    @Test func everythingOnOneLineWhenItFits() {
        let sizes = [CGSize(width: 50, height: 20), CGSize(width: 50, height: 20)]
        let result = AdminFlowLayout.arrange(sizes: sizes, maxWidth: 400, spacing: 6, lineSpacing: 6)
        #expect(result.frames.map(\.minY) == [0, 0])
        #expect(result.size == CGSize(width: 106, height: 20))
        #expect(AdminFlowLayout.arrange(sizes: [], maxWidth: 400, spacing: 6, lineSpacing: 6).size == .zero)
    }
}
