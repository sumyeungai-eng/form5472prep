import SwiftUI

// MARK: - Rules (N2)

/// The release / pre-flight / reminder actions of
/// `POST /api/admin/v1/filings/[id]/actions` (src/lib/admin/filingActions.ts).
public enum ReviewAction: String, CaseIterable, Sendable, Identifiable {
    case approveForSignature
    case rerunPreflight
    case approvePreflightOverride
    case sendSignReminder
    case resendFaxConfirmation
    case requestOwnerSsn

    public var id: String { rawValue }

    /// SIDE_EFFECTING_ACTIONS on the server: refused without a key.
    public var needsIdempotencyKey: Bool {
        switch self {
        case .approveForSignature, .sendSignReminder, .resendFaxConfirmation, .requestOwnerSsn:
            true
        case .rerunPreflight, .approvePreflightOverride:
            false
        }
    }

    public var label: String {
        switch self {
        case .approveForSignature: "Release to client"
        case .rerunPreflight: "Re-run pre-flight"
        case .approvePreflightOverride: "Approve pre-flight override…"
        case .sendSignReminder: "Send signing reminder"
        case .resendFaxConfirmation: "Resend fax confirmation"
        case .requestOwnerSsn: "Ask client for owner SSN"
        }
    }

    public var systemImage: String {
        switch self {
        case .approveForSignature: "paperplane"
        case .rerunPreflight: "checklist"
        case .approvePreflightOverride: "checkmark.seal"
        case .sendSignReminder: "bell"
        case .resendFaxConfirmation: "envelope.badge"
        case .requestOwnerSsn: "person.badge.key"
        }
    }

    /// What the action really does, shown before it runs.
    public var effect: String {
        switch self {
        case .approveForSignature:
            "Releases the current package to the client and emails them that it is ready to check and sign. "
                + "Release only the PDF you reviewed; if the package changed meanwhile the server refuses."
        case .rerunPreflight:
            "Rebuilds the package from the current order data and re-runs the pre-flight checks. If the package "
                + "is not released or signed yet, the rebuilt PDF becomes the current PDF. A recorded override is "
                + "cleared if new failures appear. No email is sent."
        case .approvePreflightOverride:
            "Records your written approval of the failed pre-flight checks so the package can be released. "
                + "It does not release the package or email anyone."
        case .sendSignReminder:
            "Emails the customer a reminder to check and sign the released package."
        case .resendFaxConfirmation:
            "Emails the customer the fax-delivered confirmation again, with the IRS fax receipt attached when "
                + "one is on file."
        case .requestOwnerSsn:
            "Emails the customer a sign-in link to the secure SSN box on their order page. The email never "
                + "contains the number."
        }
    }

    var retryTitle: String {
        switch self {
        case .approveForSignature: "Retry release to client"
        case .sendSignReminder: "Retry signing reminder"
        case .resendFaxConfirmation: "Retry fax confirmation email"
        case .requestOwnerSsn: "Retry SSN request email"
        case .rerunPreflight, .approvePreflightOverride: label
        }
    }
}

public enum ReviewActionRules {
    /// Statuses after which a package can no longer be released or signed.
    public static let signedOrFiledStatuses: Set<String> = ["SIGNED_UPLOADED", "FAXED", "CONFIRMED"]
    /// requestOwnerSsn: the SSN box is closed for these (ssnEntryState).
    public static let ssnClosedStatuses: Set<String> = ["DRAFT", "FAXED", "CONFIRMED"]
    /// The overview's minimum for an override reason (non-space characters).
    public static let minimumOverrideReasonLength = 10
    public static let maximumOverrideReasonLength = 500

    public static func isReleased(_ filing: FilingRecord) -> Bool {
        filing.released ?? (filing.reviewApprovedAt != nil)
    }

    public static func hasCustomer(_ filing: FilingRecord) -> Bool {
        filing.user != nil
    }

    public static func isValidOverrideReason(_ reason: String) -> Bool {
        reason.unicodeScalars.filter { !CharacterSet.whitespacesAndNewlines.contains($0) }.count
            >= minimumOverrideReasonLength
    }

    /// Why "Release to client" is not offered (nil = it is, or the filing is
    /// already released). Mirrors approveForSignature + canReleaseToClient;
    /// checks the app cannot see (stale data, a different PDF) stay with the
    /// server, whose message is shown verbatim.
    public static func releaseBlocker(_ filing: FilingRecord) -> String? {
        if isReleased(filing) { return nil }
        if signedOrFiledStatuses.contains(filing.status) {
            return "This filing has already been signed, faxed, or confirmed."
        }
        if (filing.generatedPdfKey ?? "").isEmpty {
            return "No generated package on file. Generate the package before releasing it."
        }
        if !hasCustomer(filing) {
            return "No customer email on file, so the package cannot be released from the app."
        }
        guard let preflight = filing.preflight, preflight.status != nil, preflight.checkedAt != nil else {
            return "Pre-flight has not run on this order's data yet. Re-run pre-flight first."
        }
        if preflight.failures.contains(where: { $0.code == "A32" }) {
            return "A32: a late year has no reasonable cause. Fix it on the web admin and re-run pre-flight; "
                + "this check cannot be overridden for release."
        }
        if preflight.isPassed || preflight.isOverridden {
            return nil
        }
        return "Pre-flight failed. Fix the data and re-run pre-flight, or approve an override with a written reason."
    }

    public static func isAvailable(_ action: ReviewAction, for filing: FilingRecord) -> Bool {
        switch action {
        case .approveForSignature:
            return !isReleased(filing) && releaseBlocker(filing) == nil
        case .rerunPreflight:
            return filing.status != "DRAFT"
        case .approvePreflightOverride:
            guard let preflight = filing.preflight else { return false }
            return preflight.isFailed && !preflight.isOverridden && !isReleased(filing)
        case .sendSignReminder:
            return isReleased(filing)
                && hasCustomer(filing)
                && filing.hasCustomerSignature != true
                && filing.hasSignedPdf != true
                && !signedOrFiledStatuses.contains(filing.status)
        case .resendFaxConfirmation:
            // Server rule: a fax receipt on file, or CONFIRMED with a fax job.
            // Neither key is in the v1 detail; CONFIRMED is the visible proxy.
            return filing.status == "CONFIRMED" && hasCustomer(filing)
        case .requestOwnerSsn:
            return hasCustomer(filing) && !ssnClosedStatuses.contains(filing.status)
        }
    }

    public static func availableActions(for filing: FilingRecord) -> [ReviewAction] {
        ReviewAction.allCases.filter { isAvailable($0, for: filing) }
    }

    /// The action payload (`payload` in the request body).
    public static func payload(
        for action: ReviewAction,
        filing: FilingRecord,
        overrideReason: String? = nil
    ) -> [String: JSONValue]? {
        switch action {
        case .approveForSignature:
            return ["expectedPdfKey": .string(filing.generatedPdfKey ?? "")]
        case .approvePreflightOverride:
            let reason = (overrideReason ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return ["reason": .string(String(reason.prefix(maximumOverrideReasonLength)))]
        case .rerunPreflight, .sendSignReminder, .resendFaxConfirmation, .requestOwnerSsn:
            return nil
        }
    }
}

/// N3: choosing SIGNATURE_PENDING does not release anything.
public enum StatusChangeWarning {
    public static func message(targetStatus: String, released: Bool?) -> String? {
        guard targetStatus == "SIGNATURE_PENDING", released == false else { return nil }
        return "Setting SIGNATURE_PENDING does NOT release the package: the client still cannot see or sign it. "
            + "Use \"Release to client\" in Review & release instead."
    }
}

// MARK: - View

@MainActor
struct FilingReviewSection: View {
    let filing: FilingRecord
    let client: APIClient
    let onRefresh: @MainActor () async -> Void

    @ObservedObject private var keyStore: PendingActionKeyStore
    @State private var confirmation: ReviewAction?
    @State private var inFlight: ReviewAction?
    @State private var isEnteringOverride = false
    @State private var overrideReason = ""
    @State private var successMessage: String?
    @State private var warningMessages: [String] = []
    @State private var errorMessage: String?
    @State private var errorDetail: String?

    init(
        filing: FilingRecord,
        client: APIClient,
        keyStore: PendingActionKeyStore = .shared,
        onRefresh: @escaping @MainActor () async -> Void
    ) {
        self.filing = filing
        self.client = client
        self.onRefresh = onRefresh
        _keyStore = ObservedObject(wrappedValue: keyStore)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            releaseRows
            Divider().overlay(AdminTheme.cardBorder)
            preflightRows
            Divider().overlay(AdminTheme.cardBorder)
            ssnRows
            Divider().overlay(AdminTheme.cardBorder)
            actionButtons
            feedback
        }
        .disabled(inFlight != nil)
        .confirmationDialog(
            confirmation?.label ?? "Confirm",
            isPresented: Binding(
                get: { confirmation != nil },
                set: { if !$0 { confirmation = nil } }
            ),
            titleVisibility: .visible
        ) {
            if let action = confirmation {
                Button(action.label) { run(action) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(confirmation?.effect ?? "")
        }
        .sheet(isPresented: $isEnteringOverride) {
            overrideSheet
        }
    }

    // MARK: Status rows

    private var releaseRows: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                marker(
                    ReviewActionRules.isReleased(filing) ? "Released" : "Not released",
                    color: ReviewActionRules.isReleased(filing) ? AdminTheme.success : AdminTheme.secondaryText
                )
                if filing.inReview == true {
                    marker("In review", color: AdminTheme.warning)
                }
                Spacer()
            }
            if let approvedAt = filing.reviewApprovedAt {
                infoLine("Released", formatted(approvedAt))
            } else if !ReviewActionRules.isReleased(filing) {
                Text("The client cannot see or sign the package until it is released.")
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private var preflightRows: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Pre-flight")
                .font(.subheadline.weight(.semibold))
            if let preflight = filing.preflight {
                HStack(spacing: 8) {
                    marker(
                        (preflight.status ?? "unknown").uppercased(),
                        color: preflight.isPassed
                            ? AdminTheme.success
                            : (preflight.isFailed ? AdminTheme.danger : AdminTheme.secondaryText)
                    )
                    if preflight.isOverridden {
                        marker("OVERRIDDEN", color: AdminTheme.warning)
                    }
                    Spacer()
                }
                if let checkedAt = preflight.checkedAt {
                    infoLine("Checked", formatted(checkedAt))
                }
                issueList("Failures", preflight.failures, color: AdminTheme.danger)
                issueList("Warnings", preflight.warnings, color: AdminTheme.warning)
                if preflight.overriddenAt != nil || preflight.overrideReason != nil {
                    VStack(alignment: .leading, spacing: 3) {
                        if let overriddenAt = preflight.overriddenAt {
                            infoLine("Override approved", formatted(overriddenAt))
                        }
                        if let reason = preflight.overrideReason, !reason.isEmpty {
                            Text("Reason: \(reason)")
                                .font(.footnote)
                                .foregroundStyle(AdminTheme.secondaryText)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            } else {
                Text("Pre-flight has not run on this filing.")
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
        }
    }

    @ViewBuilder
    private func issueList(_ title: String, _ issues: [PreflightIssue], color: Color) -> some View {
        if !issues.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("\(title) (\(issues.count))")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(color)
                ForEach(issues) { issue in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(issue.code)
                            .font(.caption.weight(.semibold))
                            .fontDesign(.monospaced)
                            .foregroundStyle(color)
                        Text(issue.message)
                            .font(.footnote)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    private var ssnRows: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Owner SSN")
                .font(.subheadline.weight(.semibold))
            // Masked exactly as the server sends it. Deliberately not
            // selectable: it never reaches the pasteboard.
            HStack {
                Text("On file")
                    .foregroundStyle(AdminTheme.secondaryText)
                Spacer()
                Text(filing.ownerSsnMasked.flatMap { $0.isEmpty ? nil : $0 } ?? "None")
                    .fontDesign(.monospaced)
                    .textSelection(.disabled)
                    .accessibilityLabel(filing.ownerSsnMasked == nil ? "None" : "Masked SSN on file")
            }
            .font(.subheadline)
            if let requestedAt = filing.ownerSsnRequestedAt {
                infoLine("Requested", formatted(requestedAt))
            }
            if let submittedAt = filing.ownerSsnSubmittedAt {
                infoLine("Submitted", formatted(submittedAt))
            }
        }
    }

    // MARK: Actions

    private var available: [ReviewAction] {
        ReviewActionRules.availableActions(for: filing)
    }

    @ViewBuilder
    private var actionButtons: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !ReviewActionRules.isReleased(filing), let blocker = ReviewActionRules.releaseBlocker(filing) {
                Label(blocker, systemImage: "info.circle")
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(available) { action in
                Button {
                    present(action)
                } label: {
                    Label(action.label, systemImage: action.systemImage)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(action == .approveForSignature ? AnyButtonStyle(AdminPrimaryButtonStyle()) : AnyButtonStyle(AdminSecondaryButtonStyle()))
            }
            if available.isEmpty {
                Text("No review actions apply to this filing right now.")
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
            if inFlight == nil {
                ForEach(pendingActions) { action in
                    Button(action.retryTitle) { confirmation = action }
                        .buttonStyle(AdminSecondaryButtonStyle())
                        .accessibilityHint(
                            "The last attempt's outcome is unknown. Retrying resends the same request, so it cannot run twice."
                        )
                }
            }
        }
    }

    @ViewBuilder
    private var feedback: some View {
        if inFlight != nil {
            HStack(spacing: 8) {
                ProgressView()
                Text("Working…")
                    .foregroundStyle(AdminTheme.secondaryText)
            }
            .font(.subheadline)
            .frame(minHeight: 44)
        }
        if let successMessage {
            if warningMessages.isEmpty {
                Label(successMessage, systemImage: "checkmark.circle.fill")
                    .font(.subheadline)
                    .foregroundStyle(AdminTheme.success)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Label("\(successMessage), with warnings", systemImage: "exclamationmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                    ForEach(warningMessages, id: \.self) { warning in
                        Text(warning)
                            .font(.subheadline)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .foregroundStyle(AdminTheme.warning)
            }
        }
        if let errorMessage {
            Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                .font(.subheadline)
                .foregroundStyle(AdminTheme.danger)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let errorDetail {
            Text(errorDetail)
                .font(.caption)
                .fontDesign(.monospaced)
                .foregroundStyle(AdminTheme.secondaryText)
                .textSelection(.enabled)
        }
    }

    private var pendingActions: [ReviewAction] {
        _ = keyStore.revision
        return ReviewAction.allCases.filter {
            $0.needsIdempotencyKey && keyStore.pending(filingID: filing.id, action: $0.rawValue) != nil
        }
    }

    private var overrideSheet: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                AdminEyebrow("Pre-flight override")
                Text(ReviewAction.approvePreflightOverride.effect)
                    .font(.subheadline)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                TextEditor(text: $overrideReason)
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .frame(minHeight: 120)
                    .background(AdminTheme.cardSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(AdminTheme.cardBorder, lineWidth: 1)
                    )
                    .accessibilityLabel("Override reason")
                Text("Why is this package safe to release? At least \(ReviewActionRules.minimumOverrideReasonLength) characters, up to \(ReviewActionRules.maximumOverrideReasonLength).")
                    .font(.caption)
                    .foregroundStyle(
                        overrideReason.count > ReviewActionRules.maximumOverrideReasonLength
                            ? AdminTheme.danger
                            : AdminTheme.secondaryText
                    )
                Button("Approve override") {
                    isEnteringOverride = false
                    run(.approvePreflightOverride)
                }
                .buttonStyle(AdminPrimaryButtonStyle())
                .disabled(
                    !ReviewActionRules.isValidOverrideReason(overrideReason)
                        || overrideReason.count > ReviewActionRules.maximumOverrideReasonLength
                )
                Spacer()
            }
            .padding(16)
            .background(AdminTheme.screenBackground)
            .foregroundStyle(AdminTheme.primaryText)
            .navigationTitle("Approve override")
            .adminInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { isEnteringOverride = false }
                }
            }
        }
        .tint(AdminTheme.accent)
        .presentationDetents([.medium, .large])
    }

    private func present(_ action: ReviewAction) {
        clearFeedback()
        if action == .approvePreflightOverride {
            overrideReason = ""
            isEnteringOverride = true
        } else {
            confirmation = action
        }
    }

    private func clearFeedback() {
        successMessage = nil
        warningMessages = []
        errorMessage = nil
        errorDetail = nil
    }

    private func run(_ action: ReviewAction) {
        guard inFlight == nil else { return }
        let entry = action.needsIdempotencyKey
            ? keyStore.begin(filingID: filing.id, action: action.rawValue)
            : nil
        let payload = ReviewActionRules.payload(for: action, filing: filing, overrideReason: overrideReason)
        inFlight = action
        Task { await perform(action, payload: payload, entry: entry) }
    }

    private func perform(
        _ action: ReviewAction,
        payload: [String: JSONValue]?,
        entry: PendingActionKeyStore.Entry?
    ) async {
        clearFeedback()
        defer { inFlight = nil }
        do {
            let result = try await client.filingAction(
                id: filing.id,
                action: action.rawValue,
                payload: payload,
                idempotencyKey: entry?.key
            )
            if let entry {
                keyStore.clear(filingID: filing.id, action: action.rawValue, ifKey: entry.key)
            }
            successMessage = successText(action, result: result)
            warningMessages = result.warnings
            await onRefresh()
        } catch {
            if let entry, PendingActionKeyStore.isDefinitiveRejection(error) {
                keyStore.clear(filingID: filing.id, action: action.rawValue, ifKey: entry.key)
            }
            if case let APIError.server(code, message, _) = error, code == "stale_pdf_key" {
                errorMessage = "\(message) The filing has been reloaded: open the current PDF, check it, then release again."
                await onRefresh()
                return
            }
            var message = actionErrorMessage(error)
            if entry != nil, !PendingActionKeyStore.isDefinitiveRejection(error) {
                message += " The outcome is unknown; retrying sends the same request, so it cannot run twice."
            }
            errorMessage = message
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
    }

    private func successText(_ action: ReviewAction, result: FilingActionResult) -> String {
        if result.replayed { return "\(action.label) already completed earlier" }
        switch action {
        case .approveForSignature: return "Released to the client"
        case .rerunPreflight:
            if let status = result.status { return "Pre-flight re-run: \(status)" }
            return "Pre-flight re-run"
        case .approvePreflightOverride: return "Override approved"
        case .sendSignReminder: return "Signing reminder sent"
        case .resendFaxConfirmation: return "Fax confirmation resent"
        case .requestOwnerSsn: return "SSN request emailed to the client"
        }
    }

    private func actionErrorMessage(_ error: Error) -> String {
        if case let APIError.server(code, message, _) = error {
            switch code {
            case "operation_in_progress":
                return "This operation is already running. Try again in a moment."
            case "identity_required":
                return "Sign in with your personal admin account to do this."
            default:
                return message
            }
        }
        return AdminFormatting.errorMessage(for: error)
    }

    // MARK: Pieces

    private func marker(_ text: String, color: Color) -> some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .fontDesign(.monospaced)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .foregroundStyle(color)
            .background(color.opacity(0.12), in: Capsule())
    }

    private func infoLine(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label)
                .foregroundStyle(AdminTheme.secondaryText)
            Spacer()
            Text(value)
                .fontDesign(.monospaced)
        }
        .font(.subheadline)
    }

    private func formatted(_ date: Date) -> String {
        date.formatted(date: .abbreviated, time: .shortened)
    }
}

/// Type-erased button style, so one ForEach can mix primary and secondary.
struct AnyButtonStyle: ButtonStyle {
    private let make: (Configuration) -> AnyView

    init<Style: ButtonStyle>(_ style: Style) {
        make = { AnyView(style.makeBody(configuration: $0)) }
    }

    func makeBody(configuration: Configuration) -> some View {
        make(configuration)
    }
}
