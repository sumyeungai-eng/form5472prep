import SwiftUI

@MainActor
public struct FilingsView: View {
    @StateObject private var viewModel: FilingsViewModel
    @ObservedObject private var authManager: AuthManager
    @State private var isConfirmingSignOut = false
    @Environment(\.scenePhase) private var scenePhase
    private let client: APIClient

    private let statuses = [
        "", "DRAFT", "PAID", "PDF_GENERATED", "SIGNATURE_PENDING",
        "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED",
    ]

    public init(client: APIClient, authManager: AuthManager) {
        self.client = client
        self.authManager = authManager
        _viewModel = StateObject(
            wrappedValue: FilingsViewModel(client: client, authManager: authManager)
        )
    }

    public var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 14) {
                AdminScreenHeader("Filings", eyebrow: "WORK QUEUE") {
                    AdminAccountMenu(
                        email: signedInEmail,
                        isConfirmingSignOut: $isConfirmingSignOut
                    )
                }
                modePicker
                searchField
                filterBar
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
        .onChange(of: viewModel.searchQuery) { _, _ in
            viewModel.searchQueryDidChange()
        }
        .onChange(of: viewModel.status) { _, _ in
            Task { await viewModel.load() }
        }
        .onChange(of: viewModel.mode) { _, _ in
            Task { await viewModel.load() }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active, viewModel.hasLoaded, viewModel.needsRefresh() {
                Task { await viewModel.load() }
            }
        }
        .task {
            if !viewModel.hasLoaded {
                await viewModel.load()
            }
        }
    }

    private var signedInEmail: String? {
        guard case let .signedIn(profile) = authManager.state else { return nil }
        return profile.email
    }

    private var modePicker: some View {
        Picker("List", selection: $viewModel.mode) {
            ForEach(FilingsListMode.allCases) { mode in
                Text(mode.title).tag(mode)
            }
        }
        .pickerStyle(.segmented)
        .accessibilityLabel("Filings list")
        .accessibilityHint("Queue shows the review queue; All shows every filing")
    }

    private var searchField: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(AdminTheme.secondaryText)
                .accessibilityHidden(true)

            TextField("LLC or customer", text: $viewModel.searchQuery)
                .textFieldStyle(.plain)
                .submitLabel(.search)
                .onSubmit {
                    Task { await viewModel.submitSearch() }
                }
                .accessibilityLabel("Search filings")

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

    private var filterBar: some View {
        HStack {
            Label("Status", systemImage: "line.3.horizontal.decrease.circle")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(AdminTheme.secondaryText)
            Spacer()
            Picker("Status", selection: $viewModel.status) {
                ForEach(statuses, id: \.self) { status in
                    Text(status.isEmpty ? "All statuses" : status.replacingOccurrences(of: "_", with: " "))
                        .tag(status)
                }
            }
            .pickerStyle(.menu)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 48)
        .background(AdminTheme.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(AdminTheme.cardBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    @ViewBuilder
    private var content: some View {
        if viewModel.isLoading, viewModel.items.isEmpty {
            LoadingStateView(title: "Loading filings…")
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
                    title: viewModel.mode == .queue ? "Queue Is Clear" : "No Filings",
                    message: viewModel.mode == .queue
                        ? "Nothing is waiting for review. Try All, or another search or status filter."
                        : "Try another search or status filter.",
                    systemImage: viewModel.mode == .queue ? "checkmark.seal" : "doc.text.magnifyingglass"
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

                if viewModel.queueUnsupported {
                    Label(
                        "This server does not support the review queue yet, so the newest filings are shown.",
                        systemImage: "info.circle"
                    )
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                }

                List {
                    if viewModel.showsQueueGroups {
                        ForEach(viewModel.queueSections) { section in
                            Section {
                                ForEach(section.items) { filing in
                                    filingLink(filing)
                                }
                            } header: {
                                queueSectionHeader(section)
                            }
                        }
                    } else {
                        ForEach(viewModel.items) { filing in
                            filingLink(filing)
                        }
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

extension FilingsView {
    fileprivate func filingLink(_ filing: FilingSummary) -> some View {
        NavigationLink {
            FilingDetailView(
                filingID: filing.id,
                client: client,
                authManager: authManager,
                onFilingLoaded: { record in
                    viewModel.applyDetail(record)
                }
            )
        } label: {
            FilingRow(filing: filing)
                .card(padding: 14)
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
        .task {
            await viewModel.loadMoreIfNeeded(currentID: filing.id)
        }
    }

    fileprivate func queueSectionHeader(_ section: FilingQueueSection) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
                AdminEyebrow(section.label)
                Text("\(section.items.count)")
                    .font(.caption2.weight(.semibold))
                    .fontDesign(.monospaced)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
            if let hint = section.hint, !hint.isEmpty {
                Text(hint)
                    .font(.caption)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .textCase(nil)
        .padding(.top, 6)
        .accessibilityElement(children: .combine)
    }
}

private struct FilingRow: View {
    let filing: FilingSummary
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 5) {
                    filingName
                    amount
                }
            } else {
                HStack(alignment: .firstTextBaseline) {
                    filingName
                    Spacer(minLength: 8)
                    amount
                }
            }

            if let customerEmail = filing.customerEmail, !customerEmail.isEmpty {
                Text(customerEmail)
                    .font(.subheadline)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .lineLimit(1)
            }

            let markers = FilingRowMarkers.markers(for: filing)
            let dueChip = FilingDueChip.chip(for: filing)
            if !markers.isEmpty || dueChip != nil {
                FlowingChips {
                    if let dueChip {
                        FilingDueChipView(chip: dueChip)
                    }
                    ForEach(markers, id: \.self) { marker in
                        FilingRowMarkerView(marker: marker)
                    }
                }
            }

            HStack(alignment: .center, spacing: 10) {
                if !filing.taxYears.isEmpty {
                    Label(
                        filing.taxYears.map(String.init).joined(separator: ", "),
                        systemImage: "calendar"
                    )
                    .font(.caption)
                    .fontDesign(.monospaced)
                    .foregroundStyle(AdminTheme.secondaryText)
                }
                Spacer(minLength: 8)
                AdminDesignSystem.StatusBadge(status: filing.status)
            }
        }
    }

    private var filingName: some View {
        Text(filing.llcName.flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled filing")
            .font(.headline)
            .lineLimit(2)
    }

    private var amount: some View {
        Text(AdminFormatting.usd(cents: filing.amountPaid))
            .font(.subheadline.weight(.semibold))
            .fontDesign(.monospaced)
            .layoutPriority(1)
            .fixedSize(horizontal: false, vertical: true)
            .adminTabularNumbers()
    }
}

@MainActor
public struct FilingDetailView: View {
    @StateObject private var viewModel: FilingDetailViewModel
    @State private var selectedDocument: FilingDocument?
    @State private var additionalMessages: [FilingMessage] = []
    @State private var messageBody: String
    @State private var isSendingMessage = false
    @State private var messageError: String?
    @State private var messageErrorDetail: String?
    @State private var messageSentNotice: String?
    @Environment(\.scenePhase) private var scenePhase
    private let filingID: String
    private let client: APIClient
    private let authManager: AuthManager

    public init(
        filingID: String,
        client: APIClient,
        authManager: AuthManager,
        onFilingLoaded: (@MainActor (FilingRecord) -> Void)? = nil
    ) {
        self.filingID = filingID
        self.client = client
        self.authManager = authManager
        _messageBody = State(initialValue: authManager.messageDrafts.draft(for: filingID))
        _viewModel = StateObject(
            wrappedValue: FilingDetailViewModel(
                filingID: filingID,
                client: client,
                authManager: authManager,
                onLoaded: onFilingLoaded
            )
        )
    }

    public var body: some View {
        Group {
            if viewModel.isLoading, viewModel.detail == nil {
                LoadingStateView(title: "Loading filing…")
            } else if let errorMessage = viewModel.errorMessage, viewModel.detail == nil {
                ErrorStateView(message: errorMessage, detail: viewModel.errorDetail) {
                    Task { await viewModel.load() }
                }
            } else if let detail = viewModel.detail {
                detailContent(detail)
            } else if viewModel.hasLoaded {
                EmptyStateView(
                    title: "No Filing Detail",
                    message: "This filing has no detail to display.",
                    systemImage: "doc.text"
                )
            } else {
                LoadingStateView(title: "Loading filing…")
            }
        }
        .navigationTitle(
            viewModel.detail?.filing.llcName.flatMap { $0.isEmpty ? nil : $0 }
                ?? "Untitled filing"
        )
        .adminVisibleNavigationBar()
        .sheet(item: $selectedDocument) { document in
            PdfPreviewView(
                filingID: filingID,
                kind: document.kind,
                title: document.title,
                client: client,
                llcName: viewModel.detail?.filing.llcName
            )
        }
        .task {
            if !viewModel.hasLoaded {
                await viewModel.load()
            }
        }
        .onChange(of: messageBody) { _, newValue in
            authManager.messageDrafts.setDraft(newValue, for: filingID)
            if !newValue.isEmpty { messageSentNotice = nil }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active, viewModel.hasLoaded, viewModel.needsRefresh() {
                Task { await viewModel.load() }
            }
        }
    }

    private func detailContent(_ detail: FilingDetail) -> some View {
        ScrollView {
            LazyVStack(spacing: 16) {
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
                }
                filingHeader(detail.filing)
                documentsSection(detail.filing)
                reviewSection(detail.filing)
                actionsSection(detail.filing)
                entitySection(detail.filing)
                ownerSection(detail.filing)
                yearDataSection(detail.filing.yearData)
                messagesSection(displayedMessages(serverMessages: detail.messages))
                changeLogSection(detail.changeLog)
            }
            .padding()
        }
        .background(AdminTheme.screenBackground)
        .foregroundStyle(AdminTheme.primaryText)
        .tint(AdminTheme.accent)
        .refreshable { await viewModel.load() }
    }

    private func documentsSection(_ filing: FilingRecord) -> some View {
        // G2: a package for an owner with an SSN on file prints the full
        // number, so the v1 API refuses it (403 web_admin_only).
        let webOnly = filing.pdfAccess == "web_only"
        return detailCard(title: "Documents", icon: "doc.on.doc") {
            if webOnly {
                Label(
                    "This filing has an owner SSN on file, so its PDFs open only in the web admin.",
                    systemImage: "lock.doc"
                )
                .font(.footnote)
                .foregroundStyle(AdminTheme.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
            }
            documentButton(.generated, isAvailable: !webOnly && (filing.hasGeneratedPdf ?? false))
            documentButton(.signed, isAvailable: !webOnly && (filing.hasSignedPdf ?? false))
            documentButton(.faxed, isAvailable: !webOnly && (filing.hasFaxedPdf ?? false))
            // The IRS fax transmission receipt (kind=receipt), same SSN rule.
            if filing.hasFaxReceipt == true {
                documentButton(.receipt, isAvailable: !webOnly)
            }
        }
    }

    private func reviewSection(_ filing: FilingRecord) -> some View {
        detailCard(title: "Review & release", icon: "checkmark.seal") {
            FilingReviewSection(
                filing: filing,
                client: client,
                onOpenGeneratedPdf: { open(.generated) }
            ) {
                await viewModel.load()
            }
        }
    }

    private func documentButton(
        _ document: FilingDocument,
        isAvailable: Bool
    ) -> some View {
        Button {
            open(document)
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "doc.richtext")
                Text(document.title)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AdminTheme.secondaryText)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
        .buttonStyle(.plain)
        .foregroundStyle(AdminTheme.primaryText)
        .contentShape(Rectangle())
        .disabled(!isAvailable)
        .opacity(isAvailable ? 1 : 0.48)
        .accessibilityHint(isAvailable ? "Opens PDF preview" : "Document is not available")
    }

    /// Opens a PDF preview. Opening the Prepared PDF records the package key
    /// the operator is about to review: "Release to client" sends exactly
    /// that key (S1).
    private func open(_ document: FilingDocument) {
        if document == .generated {
            ReviewedPdfTracker.shared.recordOpened(
                filingID: filingID,
                pdfKey: viewModel.detail?.filing.generatedPdfKey
            )
        }
        selectedDocument = document
    }

    private func actionsSection(_ filing: FilingRecord) -> some View {
        detailCard(title: "Actions", icon: "bolt.shield") {
            FilingActionsView(
                filingID: filing.id,
                currentStatus: filing.status,
                hasSignedPdf: filing.hasSignedPdf ?? false,
                isReleased: filing.released ?? filing.reviewApprovedAt.map { _ in true },
                client: client
            ) {
                await viewModel.load()
            }
        }
    }

    private func filingHeader(_ filing: FilingRecord) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 5) {
                    AdminEyebrow(filing.tier)
                    Text(filing.llcName.flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled filing")
                        .font(.title2.weight(.semibold))
                        .fontDesign(.serif)
                }
                Spacer()
                AdminDesignSystem.StatusBadge(status: filing.status)
            }
            Divider()
                .overlay(AdminTheme.cardBorder)
            DetailInfoRow(label: "Amount paid", value: AdminFormatting.usd(cents: filing.amountPaid))
            DetailInfoRow(label: "Tax years", value: filing.taxYears.map(String.init).joined(separator: ", "))
            DetailInfoRow(label: "DIIRSP", value: filing.isDiirsp ? "Yes" : "No")
            DetailInfoRow(label: "Fax service", value: filing.faxService ? "Yes" : "No")
            DetailInfoRow(label: "Fax status", value: filing.faxStatus)
            DetailInfoRow(label: "Validation", value: filing.validationStatus)
            DetailInfoRow(label: "Created", value: formatted(filing.createdAt))
            DetailInfoRow(label: "Updated", value: formatted(filing.updatedAt))
        }
        .card()
    }

    private func entitySection(_ filing: FilingRecord) -> some View {
        detailCard(title: "Entity", icon: "building.2") {
            DetailInfoRow(
                label: "Legal name",
                value: filing.llcName.flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled filing"
            )
            DetailInfoRow(label: "EIN", value: filing.llcEin)
            DetailInfoRow(label: "Address", value: entityAddress(filing))
            DetailInfoRow(label: "Incorporated", value: filing.llcDateIncorporated.map { AdminFormatting.dateOnly($0) })
            DetailInfoRow(label: "Business activity", value: filing.llcBusinessActivity)
            DetailInfoRow(label: "Business code", value: filing.llcBusinessCode)
            DetailInfoRow(label: "Customer", value: filing.user?.email)
            DetailInfoRow(label: "Partner ID", value: filing.partnerId)
        }
    }

    private func ownerSection(_ filing: FilingRecord) -> some View {
        detailCard(title: "Owner", icon: "person.crop.circle") {
            DetailInfoRow(label: "Name", value: filing.ownerName)
            DetailInfoRow(label: "Address", value: filing.ownerAddress)
            DetailInfoRow(label: "Citizenship", value: filing.ownerCountryCitizenship)
            DetailInfoRow(label: "Tax residence", value: filing.ownerCountryTaxResidence)
            DetailInfoRow(label: "Business country", value: filing.ownerCountryBusiness)
            DetailInfoRow(label: "FTIN", value: filing.ownerFtin)
            DetailInfoRow(label: "ITIN", value: filing.ownerItin)
            DetailInfoRow(label: "Reference ID", value: filing.ownerReferenceId)
            if let narrative = filing.reasonableCauseNarrative, !narrative.isEmpty {
                Divider()
                    .overlay(AdminTheme.cardBorder)
                Text("Reasonable cause narrative")
                    .font(.subheadline.weight(.semibold))
                Text(narrative)
                    .foregroundStyle(AdminTheme.secondaryText)
            }
        }
    }

    private func yearDataSection(_ years: [FilingYearData]) -> some View {
        detailCard(title: "Year data", icon: "calendar.badge.clock") {
            if years.isEmpty {
                Text("No year data")
                    .foregroundStyle(AdminTheme.secondaryText)
            } else {
                ForEach(Array(years.enumerated()), id: \.element.id) { index, year in
                    if index > 0 {
                        Divider()
                            .overlay(AdminTheme.cardBorder)
                    }
                    Text(String(year.taxYear))
                        .font(.headline)
                        .fontDesign(.monospaced)
                    DetailInfoRow(
                        label: "Total assets, year end",
                        value: AdminFormatting.usd(decimalString: year.totalAssetsYearEnd)
                    )
                    DetailInfoRow(
                        label: "Contributions",
                        value: AdminFormatting.usd(decimalString: year.contributions)
                    )
                    DetailInfoRow(
                        label: "Distributions",
                        value: AdminFormatting.usd(decimalString: year.distributions)
                    )
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Reportable transactions")
                            .font(.caption)
                            .foregroundStyle(AdminTheme.secondaryText)
                        Text(year.reportableTransactions.displayString)
                            .font(.callout.monospaced())
                            .textSelection(.enabled)
                    }
                    if let note = year.otherTransactionsNote, !note.isEmpty {
                        DetailInfoRow(label: "Other transactions", value: note)
                    }
                }
            }
        }
    }

    private func messagesSection(_ messages: [FilingMessage]) -> some View {
        detailCard(title: "Messages", icon: "bubble.left.and.bubble.right") {
            if messages.isEmpty {
                Text("No messages")
                    .foregroundStyle(AdminTheme.secondaryText)
            } else {
                ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                    if index > 0 {
                        Divider()
                            .overlay(AdminTheme.cardBorder)
                    }
                    VStack(alignment: .leading, spacing: 5) {
                        HStack {
                            Text(message.fromAdmin ? "Admin" : "Customer")
                                .font(.subheadline.weight(.semibold))
                            Spacer()
                            Text(formatted(message.createdAt))
                                .font(.caption)
                                .fontDesign(.monospaced)
                                .foregroundStyle(AdminTheme.secondaryText)
                        }
                        Text(message.body)
                    }
                }
            }

            Divider()
                .overlay(AdminTheme.cardBorder)

            VStack(alignment: .leading, spacing: 8) {
                TextField("Message customer", text: $messageBody, axis: .vertical)
                    .lineLimit(2...6)
                    .textFieldStyle(.roundedBorder)
                    .disabled(isSendingMessage)
                    .accessibilityLabel("Message customer")

                HStack(alignment: .center, spacing: 10) {
                    Text("\(messageBody.count) / 5000")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(
                            messageBody.count > 5_000
                                ? AdminTheme.danger
                                : AdminTheme.secondaryText
                        )
                    Spacer()
                    if isSendingMessage {
                        ProgressView()
                            .frame(width: 44, height: 44)
                    }
                    Button("Send") {
                        Task { await sendMessage() }
                    }
                    .buttonStyle(AdminPrimaryButtonStyle())
                    .fixedSize(horizontal: true, vertical: false)
                    .disabled(!canSendMessage || isSendingMessage)
                }

                if let messageSentNotice {
                    Label(messageSentNotice, systemImage: "checkmark.circle.fill")
                        .font(.subheadline)
                        .foregroundStyle(AdminTheme.success)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if let messageError {
                    Text(messageError)
                        .font(.subheadline)
                        .foregroundStyle(AdminTheme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if let messageErrorDetail {
                    Text(messageErrorDetail)
                        .font(.caption)
                        .fontDesign(.monospaced)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
        }
    }

    private var canSendMessage: Bool {
        let body = messageBody.trimmingCharacters(in: .whitespacesAndNewlines)
        return !body.isEmpty && body.count <= 5_000
    }

    private func displayedMessages(serverMessages: [FilingMessage]) -> [FilingMessage] {
        let serverIDs = Set(serverMessages.map(\.id))
        return serverMessages + additionalMessages.filter { !serverIDs.contains($0.id) }
    }

    private func sendMessage() async {
        // S3: the messages route has no idempotency key, so never two sends
        // at once.
        guard !isSendingMessage else { return }
        let body = messageBody.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, body.count <= 5_000 else { return }
        isSendingMessage = true
        messageError = nil
        messageErrorDetail = nil
        messageSentNotice = nil
        defer { isSendingMessage = false }
        let knownMessageIDs = Set(
            displayedMessages(serverMessages: viewModel.detail?.messages ?? []).map(\.id)
        )
        do {
            let message = try await client.postMessage(filingId: filingID, body: body)
            // Sent (and the customer emailed): the draft must go, or a resend
            // would email the customer twice.
            if !additionalMessages.contains(where: { $0.id == message.id }) {
                additionalMessages.append(message)
            }
            clearSentDraft()
        } catch {
            guard MessageSendRecovery.isOutcomeUnknown(error) else {
                messageError = AdminFormatting.errorMessage(for: error)
                messageErrorDetail = AdminFormatting.diagnosticDetail(for: error)
                return
            }
            // The server may have stored (and emailed) it: look at the thread.
            await viewModel.load()
            let resolution = MessageSendRecovery.resolve(
                draft: body,
                reloadedMessages: viewModel.detail?.messages ?? [],
                knownMessageIDs: knownMessageIDs
            )
            switch resolution {
            case .sent:
                clearSentDraft()
            case .mayHaveBeenSent:
                messageError = MessageSendRecovery.mayHaveBeenSentMessage
                messageErrorDetail = AdminFormatting.diagnosticDetail(for: error)
            }
        }
    }

    private func clearSentDraft() {
        messageBody = ""
        authManager.messageDrafts.clear(filingID: filingID)
        messageSentNotice = "Sent"
    }

    private func changeLogSection(_ changes: [FilingChange]) -> some View {
        detailCard(title: "Recent changes", icon: "clock.arrow.circlepath") {
            if changes.isEmpty {
                Text("No changes recorded")
                    .foregroundStyle(AdminTheme.secondaryText)
            } else {
                ForEach(Array(changes.enumerated()), id: \.element.id) { index, change in
                    if index > 0 {
                        Divider()
                            .overlay(AdminTheme.cardBorder)
                    }
                    VStack(alignment: .leading, spacing: 5) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(change.field.replacingOccurrences(of: "_", with: " ").capitalized)
                                .font(.subheadline.weight(.semibold))
                            Spacer()
                            Text(formatted(change.changedAt))
                                .font(.caption)
                                .fontDesign(.monospaced)
                                .foregroundStyle(AdminTheme.secondaryText)
                        }
                        Text("Source: \(change.source)")
                            .font(.caption)
                            .fontDesign(.monospaced)
                            .foregroundStyle(AdminTheme.secondaryText)
                        if let reason = change.reason, !reason.isEmpty {
                            Text(reason)
                        }
                        if let before = change.beforeJson {
                            Text("Before: \(before.displayString)")
                                .font(.caption.monospaced())
                                .foregroundStyle(AdminTheme.secondaryText)
                        }
                        if let after = change.afterJson {
                            Text("After: \(after.displayString)")
                                .font(.caption.monospaced())
                                .foregroundStyle(AdminTheme.secondaryText)
                        }
                    }
                }
            }
        }
    }

    private func detailCard<Content: View>(
        title: String,
        icon: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: icon)
                    .foregroundStyle(AdminTheme.accent)
                AdminEyebrow(title)
            }
            Divider()
                .overlay(AdminTheme.cardBorder)
            content()
        }
        .card()
    }

    private func entityAddress(_ filing: FilingRecord) -> String? {
        let locality = [filing.llcCity, filing.llcState, filing.llcZip]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: ", ")
        let parts = [filing.llcAddress, locality.isEmpty ? nil : locality, filing.llcCountry]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: "\n")
    }

    private func formatted(_ date: Date) -> String {
        date.formatted(date: .abbreviated, time: .shortened)
    }
}

/// N4: the list markers the web list shows (src/app/admin/filings/page.tsx),
/// as far as the row fields allow.
public enum FilingRowMarker: String, Hashable, Sendable {
    case express
    case notReleased
    case inReview

    var title: String {
        switch self {
        case .express: "Express · under 3 days"
        case .notReleased: "Not released"
        case .inReview: "In review"
        }
    }
}

public enum FilingRowMarkers {
    /// isNotReleased in src/lib/admin/reviewQueue.ts.
    static let atOrPastPdf: Set<String> = [
        "PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED",
    ]

    public static func markers(for filing: FilingSummary) -> [FilingRowMarker] {
        var result: [FilingRowMarker] = []
        if filing.inReview == true {
            result.append(.inReview)
        }
        // Review-queue rows carry the server's own chips (v1Queue.ts).
        if let queue = filing.queue {
            if queue.expressChip { result.append(.express) }
            if queue.notReleased { result.append(.notReleased) }
            return result
        }
        // Without the reviewApprovedAt key (older server) release state is
        // unknown, so neither release-based marker is shown.
        guard filing.releaseInfoKnown else { return result }
        if filing.tier?.lowercased() == "express", filing.status != "DRAFT", filing.reviewApprovedAt == nil {
            result.append(.express)
        }
        if atOrPastPdf.contains(filing.status), filing.reviewApprovedAt == nil {
            result.append(.notReleased)
        }
        return result
    }
}

/// The review queue's due clock (`dueLabel`), shown only when `showDue`.
public struct FilingDueChip: Equatable, Sendable {
    public let text: String
    public let overdue: Bool

    public static func chip(for filing: FilingSummary) -> FilingDueChip? {
        guard
            let queue = filing.queue,
            queue.showDue,
            let label = queue.dueLabel?.trimmingCharacters(in: .whitespacesAndNewlines),
            !label.isEmpty,
            label != "—"
        else { return nil }
        return FilingDueChip(text: label, overdue: queue.overdue)
    }
}

private struct FilingDueChipView: View {
    let chip: FilingDueChip

    var body: some View {
        // L1: never truncated; the chip row wraps instead.
        Label(chip.text, systemImage: chip.overdue ? "exclamationmark.circle.fill" : "clock")
            .font(.caption2.weight(chip.overdue ? .bold : .semibold))
            .fontDesign(.monospaced)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .foregroundStyle(chip.overdue ? AdminTheme.onAccent : AdminTheme.primaryText)
            .background(
                chip.overdue ? AdminTheme.danger : AdminTheme.cardBorder.opacity(0.6),
                in: Capsule()
            )
            .accessibilityLabel(chip.overdue ? "Overdue: \(chip.text)" : chip.text)
    }
}

/// Chips that wrap onto further lines instead of truncating (L1).
private struct FlowingChips<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        AdminFlowLayout(spacing: 6, lineSpacing: 6) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct FilingRowMarkerView: View {
    let marker: FilingRowMarker

    var body: some View {
        Text(marker.title)
            .font(.caption2.weight(.semibold))
            .fontDesign(.monospaced)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .foregroundStyle(color)
            .background(color.opacity(0.12), in: Capsule())
    }

    private var color: Color {
        switch marker {
        case .express: AdminTheme.danger
        case .notReleased: AdminTheme.secondaryText
        case .inReview: AdminTheme.warning
        }
    }
}

private enum FilingDocument: String, Identifiable {
    case generated
    case signed
    case faxed
    case receipt

    var id: String { rawValue }
    var kind: String { rawValue }

    var title: String {
        switch self {
        case .generated: "Prepared PDF"
        case .signed: "Signed PDF"
        case .faxed: "Faxed PDF"
        case .receipt: "Fax receipt"
        }
    }
}

private struct DetailInfoRow: View {
    let label: String
    let value: String?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(label: String, value: String?) {
        self.label = label
        self.value = value
    }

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
