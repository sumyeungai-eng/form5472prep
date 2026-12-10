import SwiftUI

@MainActor
public struct FilingActionsView: View {
    private enum SideEffect: String {
        case resendOrderConfirmation
        case resendMagicLink
        case regeneratePdf
        case retryFax

        var label: String {
            switch self {
            case .resendOrderConfirmation: "Resend order confirmation"
            case .resendMagicLink: "Resend sign-in link"
            case .regeneratePdf: "Regenerate PDF"
            case .retryFax: "Retry fax"
            }
        }

        var systemImage: String {
            switch self {
            case .resendOrderConfirmation: "envelope"
            case .resendMagicLink: "link"
            case .regeneratePdf: "arrow.clockwise"
            case .retryFax: "faxmachine"
            }
        }

        /// What the button does next time after an attempt whose outcome is
        /// unknown (the same request, same idempotency key).
        var retryTitle: String {
            switch self {
            case .resendOrderConfirmation: "Retry order confirmation email"
            case .resendMagicLink: "Retry sign-in link email"
            case .regeneratePdf: "Retry PDF regeneration"
            case .retryFax: "Retry sending the fax"
            }
        }

        var confirmationMessage: String {
            switch self {
            case .retryFax:
                "This sends a real fax to the IRS."
            case .regeneratePdf:
                // Mirrors regeneratePdf in src/lib/admin/filingActions.ts.
                "Builds a new package from the current filing data. Refused once the filing is signed or faxed. "
                    + "If the package was released to the client, the release is withdrawn and the client "
                    + "cannot open it until you release it again; a signature the client already drew on the "
                    + "old package is discarded. If an accountant-reviewed PDF is the client version, only a "
                    + "draft is saved and the reviewed PDF stays."
            case .resendOrderConfirmation, .resendMagicLink:
                "This emails the customer."
            }
        }
    }

    private let filingID: String
    private let currentStatus: String
    private let hasSignedPdf: Bool
    /// nil when the server does not report release state.
    private let isReleased: Bool?
    private let client: APIClient
    private let onRefresh: @MainActor () async -> Void

    @ObservedObject private var keyStore: PendingActionKeyStore
    @State private var confirmationOperation: SideEffect?
    @State private var inFlightOperation: SideEffect?
    @State private var isChangingStatus = false
    @State private var selectedStatus: String
    @State private var illegalTransitionMessage: String?
    @State private var isShowingOverrideReason = false
    @State private var overrideReason = ""
    @State private var refaxServerMessage: String?
    @State private var refaxReason = ""
    @State private var errorMessage: String?
    @State private var successMessage: String?
    @State private var warningMessages: [String] = []

    /// The server's minimum for a re-fax reason (MIN_REFAX_REASON_CHARS,
    /// counted without whitespace).
    static let minimumRefaxReasonLength = 10

    static func isValidRefaxReason(_ reason: String) -> Bool {
        reason.unicodeScalars.filter { !CharacterSet.whitespacesAndNewlines.contains($0) }.count
            >= minimumRefaxReasonLength
    }

    private let statuses = [
        "DRAFT", "PAID", "PDF_GENERATED", "SIGNATURE_PENDING",
        "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED",
    ]

    public init(
        filingID: String,
        currentStatus: String,
        hasSignedPdf: Bool,
        isReleased: Bool? = nil,
        client: APIClient,
        keyStore: PendingActionKeyStore = .shared,
        onRefresh: @escaping @MainActor () async -> Void
    ) {
        self.filingID = filingID
        self.currentStatus = currentStatus
        self.hasSignedPdf = hasSignedPdf
        self.isReleased = isReleased
        self.client = client
        self.onRefresh = onRefresh
        _keyStore = ObservedObject(wrappedValue: keyStore)
        _selectedStatus = State(initialValue: currentStatus)
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            actionButton("Change status…", systemImage: "arrow.triangle.2.circlepath") {
                selectedStatus = currentStatus
                isChangingStatus = true
            }

            sideEffectButton(.resendOrderConfirmation)
            sideEffectButton(.resendMagicLink)
            sideEffectButton(.regeneratePdf)
            sideEffectButton(.retryFax)
                .disabled(isBusy || !hasSignedPdf)

            if isBusy {
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Working…")
                        .foregroundStyle(AdminTheme.secondaryText)
                }
                .font(.subheadline)
                .frame(minHeight: 44)
                .accessibilityElement(children: .combine)
            }

            if let successMessage {
                if warningMessages.isEmpty {
                    Label(successMessage, systemImage: "checkmark.circle.fill")
                        .font(.subheadline)
                        .foregroundStyle(AdminTheme.success)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    VStack(alignment: .leading, spacing: 6) {
                        Label(
                            "\(successMessage), with warnings",
                            systemImage: "exclamationmark.circle.fill"
                        )
                        .font(.subheadline.weight(.semibold))
                        ForEach(warningMessages, id: \.self) { warning in
                            Text(warning)
                                .font(.subheadline)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .foregroundStyle(AdminTheme.warning)
                    .accessibilityElement(children: .combine)
                }
            }

            if let errorMessage {
                Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                    .font(.subheadline)
                    .foregroundStyle(AdminTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let illegalTransitionMessage {
                VStack(alignment: .leading, spacing: 8) {
                    Text(illegalTransitionMessage)
                        .font(.subheadline)
                        .foregroundStyle(AdminTheme.danger)
                    Button("Override…") {
                        overrideReason = ""
                        isShowingOverrideReason = true
                    }
                    .buttonStyle(AdminSecondaryButtonStyle())
                    .disabled(isBusy)
                }
            }

            if !isBusy {
                ForEach(pendingOperations, id: \.self) { operation in
                    Button(operation.retryTitle) {
                        presentConfirmation(for: operation)
                    }
                    .buttonStyle(AdminSecondaryButtonStyle())
                    .disabled(operation == .retryFax && !hasSignedPdf)
                    .accessibilityHint(
                        "The last attempt's outcome is unknown. Retrying resends the same request, so it cannot run twice."
                    )
                }
            }
        }
        .disabled(isBusy)
        .confirmationDialog(
            confirmationOperation?.label ?? "Confirm action",
            isPresented: confirmationBinding,
            titleVisibility: .visible
        ) {
            if let operation = confirmationOperation {
                Button(operation.label, role: operation == .retryFax ? .destructive : nil) {
                    confirm(operation)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(confirmationOperation?.confirmationMessage ?? "")
        }
        .alert("Send this fax again?", isPresented: refaxBinding) {
            TextField("Reason (at least 10 characters)", text: $refaxReason)
            Button("Send fax", role: .destructive) {
                confirmForcedRefax()
            }
            .disabled(!Self.isValidRefaxReason(refaxReason))
            Button("Cancel", role: .cancel) {
                refaxServerMessage = nil
            }
        } message: {
            Text(
                "\(refaxServerMessage ?? "") This sends a real fax to the IRS. "
                    + "Write why it must be sent again (at least \(Self.minimumRefaxReasonLength) characters)."
            )
        }
        .sheet(isPresented: $isChangingStatus) {
            statusSheet
        }
        .alert("Override status transition", isPresented: $isShowingOverrideReason) {
            TextField("Required reason", text: $overrideReason)
            Button("Override") {
                let reason = overrideReason.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !reason.isEmpty else { return }
                Task { await setStatus(force: true, reason: reason) }
            }
            .disabled(overrideReason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(illegalTransitionMessage ?? "Explain why this transition must be forced.")
        }
    }

    private var isBusy: Bool {
        inFlightOperation != nil || isChangingStatusOperation
    }

    /// Actions whose last attempt has an unknown outcome (a pending key).
    private var pendingOperations: [SideEffect] {
        _ = keyStore.revision
        return [.resendOrderConfirmation, .resendMagicLink, .regeneratePdf, .retryFax].filter {
            keyStore.pending(filingID: filingID, action: $0.rawValue) != nil
        }
    }

    private var refaxBinding: Binding<Bool> {
        Binding(
            get: { refaxServerMessage != nil },
            set: { if !$0 { refaxServerMessage = nil } }
        )
    }

    @State private var isChangingStatusOperation = false

    private var confirmationBinding: Binding<Bool> {
        Binding(
            get: { confirmationOperation != nil },
            set: { if !$0 { confirmationOperation = nil } }
        )
    }

    private var statusSheet: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 18) {
                AdminEyebrow("Filing lifecycle")
                Picker("Status", selection: $selectedStatus) {
                    ForEach(statuses, id: \.self) { status in
                        Text(status.replacingOccurrences(of: "_", with: " "))
                            .tag(status)
                    }
                }
                .pickerStyle(.menu)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)

                if let warning = StatusChangeWarning.message(
                    targetStatus: selectedStatus,
                    released: isReleased
                ) {
                    Label(warning, systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote)
                        .foregroundStyle(AdminTheme.warning)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Button("Apply status") {
                    isChangingStatus = false
                    Task { await setStatus(force: false, reason: nil) }
                }
                .buttonStyle(AdminPrimaryButtonStyle())
                .disabled(selectedStatus == currentStatus)

                Spacer()
            }
            .padding(16)
            .background(AdminTheme.screenBackground)
            .foregroundStyle(AdminTheme.primaryText)
            .navigationTitle("Change status")
            .adminInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { isChangingStatus = false }
                }
            }
        }
        .tint(AdminTheme.accent)
        .presentationDetents([.medium])
    }

    private func sideEffectButton(_ operation: SideEffect) -> some View {
        actionButton(operation.label, systemImage: operation.systemImage) {
            presentConfirmation(for: operation)
        }
        .disabled(isBusy || (operation == .retryFax && !hasSignedPdf))
    }

    private func presentConfirmation(for operation: SideEffect) {
        successMessage = nil
        warningMessages = []
        errorMessage = nil
        illegalTransitionMessage = nil
        confirmationOperation = operation
    }

    /// The operator confirmed: reuse the pending key for this intent if an
    /// earlier attempt's outcome is unknown, otherwise mint one.
    private func confirm(_ operation: SideEffect) {
        guard inFlightOperation == nil else { return }
        let entry = keyStore.begin(filingID: filingID, action: operation.rawValue)
        inFlightOperation = operation
        Task { await perform(operation, entry: entry) }
    }

    /// A new, explicitly confirmed intent: re-fax with a written reason.
    private func confirmForcedRefax() {
        let reason = refaxReason.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.isValidRefaxReason(reason), inFlightOperation == nil else { return }
        refaxServerMessage = nil
        let entry = keyStore.startNewIntent(
            filingID: filingID,
            action: SideEffect.retryFax.rawValue,
            force: true,
            reason: reason
        )
        inFlightOperation = .retryFax
        Task { await perform(.retryFax, entry: entry) }
    }

    private func actionButton(
        _ title: String,
        systemImage: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(AdminSecondaryButtonStyle())
        .disabled(isBusy)
    }

    private func perform(_ operation: SideEffect, entry: PendingActionKeyStore.Entry) async {
        inFlightOperation = operation
        errorMessage = nil
        successMessage = nil
        warningMessages = []
        illegalTransitionMessage = nil
        defer { inFlightOperation = nil }

        do {
            let result = try await client.filingAction(
                id: filingID,
                action: operation.rawValue,
                idempotencyKey: entry.key,
                force: entry.force,
                reason: entry.reason
            )
            keyStore.clear(filingID: filingID, action: operation.rawValue, ifKey: entry.key)
            successMessage = result.replayed
                ? "\(operation.label) already completed earlier"
                : "\(operation.label) completed"
            warningMessages = result.warnings
            await onRefresh()
        } catch let APIError.server(code, message, _)
            where operation == .retryFax && code == "refax_reason_required" && entry.force != true {
            // The server refused before sending anything. A forced re-send is a
            // new intent, confirmed with a reason, and gets a new key.
            keyStore.clear(filingID: filingID, action: operation.rawValue, ifKey: entry.key)
            refaxReason = ""
            refaxServerMessage = message
        } catch {
            if PendingActionKeyStore.isDefinitiveRejection(error) {
                keyStore.clear(filingID: filingID, action: operation.rawValue, ifKey: entry.key)
            }
            // N1: only a genuinely non-definitive failure is "unknown"; a
            // server message that already says nothing was sent stands alone.
            errorMessage = ActionOutcome.isUnknown(error)
                ? actionErrorMessage(error) + " " + ActionOutcome.unknownOutcomeSentence
                : actionErrorMessage(error)
        }
    }

    private func setStatus(force: Bool, reason: String?) async {
        isChangingStatusOperation = true
        errorMessage = nil
        successMessage = nil
        if !force {
            illegalTransitionMessage = nil
        }
        defer { isChangingStatusOperation = false }

        do {
            let result = try await client.filingAction(
                id: filingID,
                action: "setStatus",
                payload: ["status": .string(selectedStatus)],
                force: force ? true : nil,
                reason: reason
            )
            illegalTransitionMessage = nil
            successMessage = result.replayed
                ? "Status changed (already completed)"
                : "Status changed"
            await onRefresh()
        } catch let APIError.server(code, message, _) where code == "illegal_transition" {
            illegalTransitionMessage = message
        } catch {
            errorMessage = actionErrorMessage(error)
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
}
