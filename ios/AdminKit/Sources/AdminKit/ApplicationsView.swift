import SwiftUI

/// Status values per application type (EinStatus / ItinStatus in
/// prisma/schema.prisma; EXTENSION_STATUS_LABELS in src/lib/form7004.ts).
public enum ApplicationStatuses {
    public static func statuses(for type: String) -> [String] {
        switch type {
        case "itin":
            ["RECEIVED", "IN_REVIEW", "DOCS_REQUESTED", "PAYMENT_PENDING", "CAA_SCHEDULED", "W7_SUBMITTED", "COMPLETED", "CANCELLED"]
        case "extension":
            ["PAYMENT_PENDING", "IN_REVIEW", "PROCESSING", "COMPLETED", "CANCELLED"]
        default:
            ["RECEIVED", "IN_REVIEW", "DOCS_REQUESTED", "PAYMENT_PENDING", "PROCESSING", "COMPLETED", "CANCELLED"]
        }
    }

    public static func title(for type: String) -> String {
        switch type {
        case "itin": "ITIN"
        case "extension": "7004"
        default: "EIN"
        }
    }
}

@MainActor
public struct ApplicationsView: View {
    @StateObject private var viewModel: ApplicationsViewModel
    @ObservedObject private var authManager: AuthManager
    @State private var selectedApplication: ApplicationSummary?
    @State private var isConfirmingSignOut = false
    /// A notification asked to open this application once it is listed.
    @State private var pendingOpenID: String?
    @Binding private var deepLink: ApplicationDeepLink?
    @Environment(\.scenePhase) private var scenePhase
    private let client: APIClient

    public init(
        client: APIClient,
        authManager: AuthManager,
        deepLink: Binding<ApplicationDeepLink?> = .constant(nil)
    ) {
        self.client = client
        self.authManager = authManager
        _deepLink = deepLink
        _viewModel = StateObject(
            wrappedValue: ApplicationsViewModel(client: client, authManager: authManager)
        )
    }

    public var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 14) {
                AdminScreenHeader("Applications", eyebrow: "EIN · ITIN · 7004") {
                    AdminAccountMenu(
                        email: signedInEmail,
                        isConfirmingSignOut: $isConfirmingSignOut
                    )
                }
                searchField
                controls
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 12)

            content
        }
        .background(AdminTheme.screenBackground)
        .adminHiddenNavigationBar()
        .foregroundStyle(AdminTheme.primaryText)
        .tint(AdminTheme.accent)
        .confirmationDialog(
            "Sign out of Form 5472 Prep?",
            isPresented: $isConfirmingSignOut,
            titleVisibility: .visible
        ) {
            Button("Sign Out", role: .destructive) {
                Task { await authManager.signOut() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("You will need to sign in again to access admin data.")
        }
        .sheet(item: $selectedApplication) { application in
            ApplicationDetailSheet(
                application: application,
                type: viewModel.loadedType ?? viewModel.type,
                client: client
            ) { update in
                let merged = viewModel.apply(update)
                await viewModel.load()
                return merged
            }
        }
        .onChange(of: viewModel.searchQuery) { _, _ in
            viewModel.searchQueryDidChange()
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active, viewModel.hasLoaded, viewModel.needsRefresh() {
                Task { await viewModel.load() }
            }
        }
        .onChange(of: viewModel.type) { _, _ in
            let shouldLoadDirectly = viewModel.status.isEmpty
            viewModel.status = ""
            if shouldLoadDirectly {
                Task { await viewModel.load() }
            }
        }
        .onChange(of: viewModel.status) { _, _ in
            Task { await viewModel.load() }
        }
        .task {
            if !viewModel.hasLoaded, deepLink == nil {
                await viewModel.load()
            }
        }
        .onChange(of: deepLink, initial: true) { _, link in
            guard let link else { return }
            deepLink = nil
            selectedApplication = nil
            if viewModel.type != link.type {
                pendingOpenID = link.applicationID
                // onChange(of: type) resets the filter and reloads.
                viewModel.type = link.type
            } else if let id = link.applicationID,
                      let row = viewModel.items.first(where: { $0.id == id }) {
                selectedApplication = row
            } else {
                pendingOpenID = link.applicationID
                Task { await viewModel.load() }
            }
        }
        .onChange(of: viewModel.isLoading) { _, isLoading in
            guard !isLoading, let pendingOpenID, viewModel.loadedType == viewModel.type else { return }
            // Open the sheet only if the row is in the loaded list.
            selectedApplication = viewModel.items.first { $0.id == pendingOpenID }
            self.pendingOpenID = nil
        }
    }

    private var signedInEmail: String? {
        guard case let .signedIn(profile) = authManager.state else { return nil }
        return profile.email
    }

    private var searchField: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(AdminTheme.secondaryText)
                .accessibilityHidden(true)

            TextField("Applicant, email, or LLC", text: $viewModel.searchQuery)
                .textFieldStyle(.plain)
                .submitLabel(.search)
                .onSubmit {
                    Task { await viewModel.submitSearch() }
                }
                .accessibilityLabel("Search applications")

            if !viewModel.searchQuery.isEmpty {
                Button {
                    viewModel.searchQuery = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(AdminTheme.secondaryText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, viewModel.searchQuery.isEmpty ? 14 : 2)
        .frame(minHeight: 48)
        .background(AdminTheme.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(AdminTheme.cardBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private var controls: some View {
        VStack(spacing: 10) {
            Picker("Application type", selection: $viewModel.type) {
                Text("EIN").tag("ein")
                Text("ITIN").tag("itin")
                Text("7004").tag("extension")
            }
            .pickerStyle(.segmented)

            HStack {
                Label("Status", systemImage: "line.3.horizontal.decrease.circle")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AdminTheme.secondaryText)
                Spacer()
                Picker("Status", selection: $viewModel.status) {
                    ForEach(applicationStatuses(for: viewModel.type, includesAll: true), id: \.self) { status in
                        Text(status.isEmpty ? "All statuses" : status.replacingOccurrences(of: "_", with: " "))
                            .tag(status)
                    }
                }
                .pickerStyle(.menu)
            }
        }
        .card(padding: 14)
    }

    private func applicationStatuses(for type: String, includesAll: Bool) -> [String] {
        var values = ApplicationStatuses.statuses(for: type)
        if includesAll {
            values.insert("", at: 0)
        }
        return values
    }

    @ViewBuilder
    private var content: some View {
        if viewModel.isLoading, viewModel.items.isEmpty {
            LoadingStateView(title: "Loading applications…")
        } else if let errorMessage = viewModel.errorMessage, viewModel.items.isEmpty {
            ScrollView {
                ErrorStateView(message: errorMessage, detail: viewModel.errorDetail) {
                    Task { await viewModel.load() }
                }
                .frame(maxWidth: .infinity, minHeight: 360)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .refreshable { await viewModel.load() }
        } else if viewModel.hasLoaded, viewModel.items.isEmpty {
            ScrollView {
                EmptyStateView(
                    title: "No Applications",
                    message: "Try another application type or status filter.",
                    systemImage: "person.text.rectangle"
                )
                .frame(maxWidth: .infinity, minHeight: 360)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .refreshable { await viewModel.load() }
        } else {
            VStack(spacing: 0) {
                if let errorMessage = viewModel.errorMessage {
                    AdminInlineErrorBanner(
                        title: "Couldn’t refresh",
                        message: AdminFormatting.staleBannerMessage(
                            errorMessage,
                            lastLoadedAt: viewModel.lastLoadedAt
                        ),
                        detail: viewModel.errorDetail,
                        onRetry: { Task { await viewModel.load() } },
                        onDismiss: viewModel.dismissError
                    )
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                }

                List(viewModel.items) { application in
                    Button {
                        selectedApplication = application
                    } label: {
                        ApplicationRow(
                            application: application,
                            type: viewModel.loadedType ?? viewModel.type
                        )
                            .card(padding: 14)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Shows application details")
                    .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .task {
                        await viewModel.loadMoreIfNeeded(currentID: application.id)
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .background(AdminTheme.screenBackground)
                .refreshable { await viewModel.load() }
                .overlay(alignment: .bottom) {
                    if viewModel.isLoadingMore {
                        ProgressView()
                            .padding(10)
                            .background(.regularMaterial, in: Capsule())
                            .padding()
                    }
                }
            }
        }
    }
}

private struct ApplicationRow: View {
    let application: ApplicationSummary
    let type: String

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .firstTextBaseline) {
                Text(application.fullName)
                    .font(.headline)
                Spacer(minLength: 8)
                AdminDesignSystem.StatusBadge(status: application.status)
            }
            Text(application.email)
                .font(.subheadline)
                .foregroundStyle(AdminTheme.secondaryText)
                .textSelection(.enabled)
            if type == "ein" || type == "extension" {
                Label(
                    application.llcName.flatMap { $0.isEmpty ? nil : $0 } ?? "—",
                    systemImage: "building.2"
                )
                    .font(.caption)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
            if type == "extension", let taxYear = application.taxYear {
                Label("Tax year \(String(taxYear))", systemImage: "calendar")
                    .font(.caption)
                    .fontDesign(.monospaced)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
            if type == "itin", let reason = application.itinReason, !reason.isEmpty {
                Label(reason, systemImage: "text.document")
                    .font(.caption)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
        }
    }
}

@MainActor
private struct ApplicationDetailSheet: View {
    let type: String
    let client: APIClient
    /// Merges the PATCH response into the list, refreshes it, and returns the
    /// merged row (nil if the row is no longer listed).
    let onSaved: @MainActor (ApplicationUpdateResult) async -> ApplicationSummary?
    @Environment(\.dismiss) private var dismiss
    @State private var application: ApplicationSummary
    @State private var edit: ApplicationEditState
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var successMessage: String?
    @State private var errorMessage: String?
    @State private var errorDetail: String?

    init(
        application: ApplicationSummary,
        type: String,
        client: APIClient,
        onSaved: @escaping @MainActor (ApplicationUpdateResult) async -> ApplicationSummary?
    ) {
        self.type = type
        self.client = client
        self.onSaved = onSaved
        _application = State(initialValue: application)
        _edit = State(initialValue: ApplicationEditState(application: application, type: type))
    }

    private var hasUnsavedChanges: Bool {
        edit.hasChanges
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    AdminScreenHeader(
                        application.fullName,
                        eyebrow: type == "extension" ? "FORM 7004 ORDER" : "\(type.uppercased()) APPLICATION"
                    )

                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            AdminEyebrow("Application details")
                            Spacer()
                            AdminDesignSystem.StatusBadge(status: application.status)
                        }

                        Divider()
                            .overlay(AdminTheme.cardBorder)

                        ApplicationDetailRow(label: "Application ID", value: application.id)
                        ApplicationDetailRow(label: "Full name", value: application.fullName)
                        ApplicationDetailRow(label: "Email", value: application.email)
                        ApplicationDetailRow(label: "Phone", value: application.phone)
                        ApplicationDetailRow(label: "LLC name", value: application.llcName)
                        ApplicationDetailRow(label: "LLC state", value: application.llcState)
                        if type == "extension" {
                            ApplicationDetailRow(label: "EIN", value: application.ein)
                            ApplicationDetailRow(
                                label: "Tax year",
                                value: application.taxYear.map { String($0) }
                            )
                            ApplicationDetailRow(
                                label: "Paid",
                                value: application.paidAt.map(formatted)
                            )
                        } else {
                            ApplicationDetailRow(label: "ITIN reason", value: application.itinReason)
                        }
                        ApplicationDetailRow(
                            label: "Created",
                            value: formatted(application.createdAt)
                        )
                        ApplicationDetailRow(
                            label: "Updated",
                            value: formatted(application.updatedAt)
                        )
                    }
                    .card()

                    VStack(alignment: .leading, spacing: 14) {
                        AdminEyebrow("Admin update")

                        VStack(alignment: .leading, spacing: 6) {
                            Text("Status")
                                .font(.subheadline.weight(.semibold))
                            Picker("Status", selection: $edit.status) {
                                ForEach(statuses, id: \.self) { value in
                                    Text(value.replacingOccurrences(of: "_", with: " "))
                                        .tag(value)
                                }
                            }
                            .pickerStyle(.menu)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        }

                        if edit.editsIdentifier {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(type == "ein" ? "EIN" : "ITIN")
                                    .font(.subheadline.weight(.semibold))
                                TextField(type == "ein" ? "XX-XXXXXXX" : "9XX-XX-XXXX", text: $edit.identifier)
                                    .textFieldStyle(.roundedBorder)
                                    .autocorrectionDisabled()
                                    .frame(minHeight: 44)
                                    .accessibilityLabel(type == "ein" ? "EIN" : "ITIN")
                                identifierHint
                            }
                        } else {
                            Text("Printed fields (EIN, names, address, tax year) are edited on the web admin.")
                                .font(.caption)
                                .foregroundStyle(AdminTheme.secondaryText)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text("Admin notes")
                                .font(.subheadline.weight(.semibold))
                            TextEditor(text: $edit.notes)
                                .scrollContentBackground(.hidden)
                                .padding(10)
                                .frame(minHeight: 120)
                                .background(AdminTheme.screenBackground)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .stroke(AdminTheme.cardBorder, lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            if !application.adminNotesKnown {
                                Text("Existing notes are not shown here. Notes are only sent if you type in this field, and then they replace what is stored.")
                                    .font(.caption)
                                    .foregroundStyle(AdminTheme.secondaryText)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }

                        if isSaving {
                            HStack(spacing: 8) {
                                ProgressView()
                                Text("Saving…")
                            }
                            .font(.subheadline)
                            .foregroundStyle(AdminTheme.secondaryText)
                            .frame(minHeight: 44)
                        }

                        if let successMessage {
                            Label(successMessage, systemImage: "checkmark.circle.fill")
                                .font(.subheadline)
                                .foregroundStyle(AdminTheme.success)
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
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                        }

                        Button("Save changes") {
                            Task { await save() }
                        }
                        .buttonStyle(AdminPrimaryButtonStyle())
                        .disabled(isSaving || !edit.canSave)
                    }
                    .card()
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
            .background(AdminTheme.screenBackground)
            .foregroundStyle(AdminTheme.primaryText)
            .navigationTitle("")
            .adminInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        if hasUnsavedChanges {
                            isConfirmingDiscard = true
                        } else {
                            dismiss()
                        }
                    }
                    .disabled(isSaving)
                }
            }
            .confirmationDialog(
                "Discard changes?",
                isPresented: $isConfirmingDiscard,
                titleVisibility: .visible
            ) {
                Button("Discard Changes", role: .destructive) {
                    dismiss()
                }
                Button("Keep Editing", role: .cancel) {}
            } message: {
                Text("Your edits to this application have not been saved.")
            }
        }
        .tint(AdminTheme.accent)
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(hasUnsavedChanges || isSaving)
    }

    @ViewBuilder
    private var identifierHint: some View {
        switch edit.identifierValidation {
        case let .invalid(message):
            Label(message, systemImage: "exclamationmark.triangle.fill")
                .font(.caption)
                .foregroundStyle(AdminTheme.danger)
                .fixedSize(horizontal: false, vertical: true)
        case let .valid(formatted):
            Text("Saved as \(formatted)")
                .font(.caption)
                .fontDesign(.monospaced)
                .foregroundStyle(AdminTheme.secondaryText)
        case .empty:
            if edit.originalIdentifier?.isEmpty == false {
                Text("Saving with this empty clears the stored number.")
                    .font(.caption)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
        }
    }

    private var statuses: [String] {
        let values = ApplicationStatuses.statuses(for: type)
        // Never let the picker silently show (and save) a different status
        // than the one the application has.
        return values.contains(edit.originalStatus) ? values : [edit.originalStatus] + values
    }

    private func save() async {
        let fields = edit.changedFields
        guard edit.canSave, !fields.isEmpty else { return }
        isSaving = true
        errorMessage = nil
        errorDetail = nil
        successMessage = nil
        defer { isSaving = false }

        do {
            let update = try await client.updateApplication(
                type: type,
                id: application.id,
                fields: fields
            )
            let merged = await onSaved(update) ?? application.merging(update)
            application = merged
            edit = ApplicationEditState(application: merged, type: type)
            successMessage = "Application updated"
        } catch {
            errorMessage = AdminFormatting.errorMessage(for: error)
            errorDetail = AdminFormatting.diagnosticDetail(for: error)
        }
    }

    private func formatted(_ date: Date) -> String {
        date.formatted(date: .abbreviated, time: .shortened)
    }
}

private struct ApplicationDetailRow: View {
    let label: String
    let value: String?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    labelText
                    valueText
                        .multilineTextAlignment(.leading)
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 16) {
                    labelText
                    Spacer(minLength: 10)
                    valueText
                        .multilineTextAlignment(.trailing)
                }
            }
        }
        .font(.subheadline)
    }

    private var labelText: some View {
        Text(label)
            .foregroundStyle(AdminTheme.secondaryText)
    }

    private var valueText: some View {
        Text(value.flatMap { $0.isEmpty ? nil : $0 } ?? "—")
            .fontDesign(.monospaced)
            .layoutPriority(1)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .adminTabularNumbers()
    }
}
