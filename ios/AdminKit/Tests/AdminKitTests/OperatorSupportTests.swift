import Foundation
import Testing
@testable import AdminKit

private func application(
    status: String = "RECEIVED",
    ein: String? = nil,
    itin: String? = nil,
    adminNotes: String? = nil
) -> ApplicationSummary {
    ApplicationSummary(
        id: "a1",
        createdAt: Date(timeIntervalSince1970: 0),
        updatedAt: Date(timeIntervalSince1970: 0),
        fullName: "Applicant",
        email: "a@example.com",
        phone: nil,
        status: status,
        llcName: nil,
        llcState: nil,
        ein: ein,
        itinReason: nil,
        itin: itin,
        adminNotes: adminNotes
    )
}

// MARK: - A2

@Suite("Application edits (A2)")
struct ApplicationEditTests {
    @Test func unchangedSheetSendsNothing() {
        let edit = ApplicationEditState(application: application(ein: "123456789"), type: "ein")
        #expect(edit.changedFields.isEmpty)
        #expect(!edit.canSave)
        #expect(!edit.hasChanges)
    }

    @Test func statusOnlyChangeSendsOnlyStatusAndNeverNotes() {
        var edit = ApplicationEditState(application: application(), type: "ein")
        edit.status = "IN_REVIEW"
        #expect(edit.changedFields == ["status": .string("IN_REVIEW")])
    }

    @Test func notesAreSentOnlyWhenEdited() {
        var edit = ApplicationEditState(application: application(adminNotes: "Keep me"), type: "itin")
        edit.status = "COMPLETED"
        #expect(edit.changedFields["adminNotes"] == nil)

        edit.notes = "Keep me  "
        #expect(edit.changedFields["adminNotes"] == nil)

        edit.notes = "Replaced"
        #expect(edit.changedFields["adminNotes"] == .string("Replaced"))
    }

    @Test func clearingSendsEmptyStringsNeverNull() throws {
        var edit = ApplicationEditState(
            application: application(ein: "12-3456789", adminNotes: "Old"),
            type: "ein"
        )
        edit.identifier = ""
        edit.notes = ""
        let fields = edit.changedFields
        #expect(fields == ["ein": .string(""), "adminNotes": .string("")])
        #expect(!fields.values.contains(.null))

        let encoded = String(decoding: try JSONEncoder().encode(fields), as: UTF8.self)
        #expect(!encoded.contains("null"))
    }

    @Test func identifierIsSentCanonicalAndOnlyWhenItReallyChanged() {
        var edit = ApplicationEditState(application: application(ein: "123456789"), type: "ein")
        edit.identifier = "12-3456789"
        #expect(edit.changedFields.isEmpty)
        edit.identifier = "987654321"
        #expect(edit.changedFields == ["ein": .string("98-7654321")])
    }

    @Test func malformedIdentifierBlocksSaveButEmptyDoesNot() {
        var edit = ApplicationEditState(application: application(), type: "itin")
        edit.identifier = "812-34-5678"
        #expect(!edit.canSave)
        #expect(edit.hasChanges)
        #expect(edit.changedFields.isEmpty)
        edit.identifier = ""
        edit.status = "IN_REVIEW"
        #expect(edit.canSave)
    }

    @Test func patchResponseDecodesTolerantly() throws {
        let decoder = APIClient.decoder
        let minimal = try decoder.decode(ApplicationUpdateResult.self, from: Data(#"{"id":"a1"}"#.utf8))
        #expect(minimal == ApplicationUpdateResult(id: "a1"))

        let extra = try decoder.decode(
            ApplicationUpdateResult.self,
            from: Data(#"{"id":"a1","status":"COMPLETED","adminNotes":null,"itin":"912-34-5678","updatedAt":"2026-12-10T00:00:00.000Z","futureKey":{"x":1}}"#.utf8)
        )
        #expect(extra.status == .value("COMPLETED"))
        #expect(extra.adminNotes == .null)
        #expect(extra.itin == .value("912-34-5678"))
        #expect(extra.ein == .absent)
    }

    @Test func mergeAppliesOnlyReportedKeys() {
        let row = application(status: "RECEIVED", ein: "12-3456789", adminNotes: "Note")
        let merged = row.merging(ApplicationUpdateResult(id: "a1", status: .value("IN_REVIEW"), adminNotes: .null))
        #expect(merged.status == "IN_REVIEW")
        #expect(merged.adminNotes == nil)
        #expect(merged.ein == "12-3456789")
        #expect(merged.fullName == "Applicant")
    }
}

// MARK: - H1

@Suite("Identifier validation (H1)")
struct IdentifierValidationTests {
    @Test(arguments: [
        ("123456789", "12-3456789"),
        ("12-3456789", "12-3456789"),
        (" 98-7654321 ", "98-7654321"),
    ])
    func validEINs(_ input: String, _ expected: String) {
        #expect(IdentifierValidation.ein(input) == .valid(expected))
    }

    @Test(arguments: ["12345678", "1234567890", "123-456789", "12-345-6789", "12 3456789", "AB-CDEFGHI", "１２３４５６７８９"])
    func invalidEINs(_ input: String) {
        guard case .invalid = IdentifierValidation.ein(input) else {
            Issue.record("\(input) should be invalid")
            return
        }
    }

    @Test(arguments: [
        ("912345678", "912-34-5678"),
        ("912-34-5678", "912-34-5678"),
    ])
    func validITINs(_ input: String, _ expected: String) {
        #expect(IdentifierValidation.itin(input) == .valid(expected))
    }

    @Test(arguments: ["812345678", "812-34-5678", "91234567", "9123-4-5678", "912345678 0"])
    func invalidITINs(_ input: String) {
        guard case .invalid = IdentifierValidation.itin(input) else {
            Issue.record("\(input) should be invalid")
            return
        }
    }

    @Test func emptyIsAlwaysAllowed() {
        #expect(IdentifierValidation.ein("  ") == .empty)
        #expect(IdentifierValidation.itin("") == .empty)
        #expect(IdentifierValidation.Result.empty.isSavable)
    }
}

// MARK: - E1

@Suite("Pending idempotency keys (E1)")
@MainActor
struct PendingActionKeyStoreTests {
    private final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private func makeStore(
        suite: String,
        clock: Clock,
        counter: Counter = Counter()
    ) -> PendingActionKeyStore {
        PendingActionKeyStore(
            defaults: UserDefaults(suiteName: suite)!,
            storageKey: "keys",
            now: { clock.now },
            makeKey: { counter.next() }
        )
    }

    final class Counter: @unchecked Sendable {
        private var value = 0
        func next() -> String {
            value += 1
            return "key-\(value)"
        }
    }

    private func freshSuite() -> String {
        let name = "AdminKitTests.\(UUID().uuidString)"
        UserDefaults(suiteName: name)!.removePersistentDomain(forName: name)
        return name
    }

    @Test func retriesOfTheSameIntentReuseTheKeyAcrossRelaunch() {
        let suite = freshSuite()
        let clock = Clock()
        let counter = Counter()
        let first = makeStore(suite: suite, clock: clock, counter: counter).begin(filingID: "f1", action: "retryFax")
        // A new store instance over the same defaults == app relaunch.
        let relaunched = makeStore(suite: suite, clock: clock, counter: counter)
        #expect(relaunched.begin(filingID: "f1", action: "retryFax").key == first.key)
        #expect(relaunched.begin(filingID: "f2", action: "retryFax").key != first.key)
        #expect(relaunched.begin(filingID: "f1", action: "resendMagicLink").key != first.key)
    }

    @Test func clearedOnlyOnSuccessOrDefinitiveRejection() {
        let store = makeStore(suite: freshSuite(), clock: Clock())
        let entry = store.begin(filingID: "f1", action: "regeneratePdf")
        store.clear(filingID: "f1", action: "regeneratePdf", ifKey: "some-other-key")
        #expect(store.pending(filingID: "f1", action: "regeneratePdf") == entry)
        store.clear(filingID: "f1", action: "regeneratePdf", ifKey: entry.key)
        #expect(store.pending(filingID: "f1", action: "regeneratePdf") == nil)
        #expect(store.begin(filingID: "f1", action: "regeneratePdf").key != entry.key)
    }

    @Test func keysExpireAfter24Hours() {
        let clock = Clock()
        let store = makeStore(suite: freshSuite(), clock: clock)
        let entry = store.begin(filingID: "f1", action: "retryFax")
        clock.now = clock.now.addingTimeInterval(23 * 3600)
        #expect(store.pending(filingID: "f1", action: "retryFax") == entry)
        clock.now = clock.now.addingTimeInterval(2 * 3600)
        #expect(store.pending(filingID: "f1", action: "retryFax") == nil)
        #expect(store.begin(filingID: "f1", action: "retryFax").key != entry.key)
    }

    @Test func forcedRefaxIsANewIntentWhoseParametersAreReused() {
        let store = makeStore(suite: freshSuite(), clock: Clock())
        let plain = store.begin(filingID: "f1", action: "retryFax")
        store.clear(filingID: "f1", action: "retryFax", ifKey: plain.key)
        let forced = store.startNewIntent(filingID: "f1", action: "retryFax", force: true, reason: "IRS asked again")
        #expect(forced.key != plain.key)
        let retry = store.begin(filingID: "f1", action: "retryFax")
        #expect(retry == forced)
        #expect(retry.force == true)
        #expect(retry.reason == "IRS asked again")
    }

    @Test(arguments: [
        (APIError.server(code: "already_signed_or_filed", message: "", status: 409), true),
        (APIError.server(code: "refax_reason_required", message: "", status: 409), true),
        (APIError.server(code: "invalid_request", message: "", status: 400), true),
        (APIError.notFound, true),
        (APIError.server(code: "operation_in_progress", message: "", status: 409), false),
        (APIError.server(code: "rate_limited", message: "", status: 429), false),
        (APIError.server(code: "fax_submit_ambiguous", message: "", status: 502), false),
        (APIError.server(code: "internal_error", message: "", status: 500), false),
        (APIError.unauthorized, false),
        (APIError.transport(URLError(.timedOut)), false),
        (APIError.decoding(URLError(.cannotParseResponse)), false),
    ])
    func definitiveRejection(_ error: APIError, _ expected: Bool) {
        #expect(PendingActionKeyStore.isDefinitiveRejection(error) == expected)
    }

    @Test func refaxReasonNeedsTenNonSpaceCharacters() {
        #expect(!FilingActionsView.isValidRefaxReason("too short"))
        #expect(!FilingActionsView.isValidRefaxReason("a b c d e f g h i"))
        #expect(FilingActionsView.isValidRefaxReason("IRS requested"))
    }
}

// MARK: - E5

@Suite("Action results (E5)")
struct FilingActionResultTests {
    private func decode(_ json: String) throws -> FilingActionResult {
        try APIClient.decoder.decode(FilingActionResult.self, from: Data(json.utf8))
    }

    @Test func plainSuccessHasNoWarnings() throws {
        let result = try decode(#"{"ok":true,"replayed":true}"#)
        #expect(result.replayed)
        #expect(result.warnings.isEmpty)
    }

    @Test func emptyObjectDecodes() throws {
        let result = try decode("{}")
        #expect(!result.replayed)
    }

    @Test func partialOutcomesBecomeWarnings() throws {
        let email = try decode(#"{"ok":true,"key":"k","bytes":10,"emailSent":false,"replayed":false}"#)
        #expect(email.warnings == ["The customer email was not sent."])

        let pdf = try decode(#"{"ok":true,"pdfAttached":false,"signatureCount":0,"replayed":false}"#)
        #expect(pdf.warnings == ["The email went out without the PDF attached."])

        let regenerate = try decode(
            #"{"ok":true,"pdfBytes":1,"signatureCount":2,"preflightStatus":"failed","note":"Existing signed PDF was discarded — re-sign required.","replayed":false}"#
        )
        #expect(regenerate.warnings.count == 2)
    }

    @Test func wrongTypesAreIgnoredNotFatal() throws {
        let result = try decode(#"{"ok":"yes","emailSent":"no","replayed":"maybe"}"#)
        #expect(!result.replayed)
        #expect(result.emailSent == nil)
    }
}

// MARK: - D4

@Suite("Date-only formatting (D4)", .serialized)
struct DateOnlyFormattingTests {
    @Test func dateOnlyValuesUseUTCWhateverTheDeviceZone() throws {
        // Simulate an operator's device in California.
        let previousTZ = getenv("TZ").map { String(cString: $0) }
        setenv("TZ", "America/Los_Angeles", 1)
        NSTimeZone.resetSystemTimeZone()
        defer {
            if let previousTZ { setenv("TZ", previousTZ, 1) } else { unsetenv("TZ") }
            NSTimeZone.resetSystemTimeZone()
        }
        #expect(TimeZone.current.identifier == "America/Los_Angeles")

        // llcDateIncorporated arrives as UTC midnight.
        let date = try #require(ISO8601DateFormatter().date(from: "2022-03-14T00:00:00Z"))
        let locale = Locale(identifier: "en_US")

        // The device-zone formatting the app used before shows the 13th.
        let deviceZone = date.formatted(
            Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale, timeZone: .current)
        )
        #expect(deviceZone == "Mar 13, 2022")

        #expect(AdminFormatting.dateOnly(date, locale: locale) == "Mar 14, 2022")
    }
}
