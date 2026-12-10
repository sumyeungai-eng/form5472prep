import SwiftUI

// MARK: - Inbox tab

/// A list row's push, by value (S2): the pushed detail does not depend on
/// the row still existing. Marking an unread fax read, or answering an open
/// question, removes the row from the filtered list; a view-destination
/// NavigationLink inside that row would pop the detail with it.
struct InboxDetailRoute: Hashable, Sendable {
    let section: InboxSection
    let id: String
}

/// Inbox: website questions (with reply) and received faxes.
@MainActor
public struct InboxView: View {
    @StateObject private var questions: QuestionsListViewModel
    @StateObject private var faxes: FaxesListViewModel
    @ObservedObject private var authManager: AuthManager
    @ObservedObject private var router: PushRouter
    @ObservedObject private var badge: InboxBadgeModel
    @State private var section: InboxSection = .questions
    @State private var openItem: InboxDeepLink?
    @State private var isConfirmingSignOut = false
    @Environment(\.scenePhase) private var scenePhase
    private let client: APIClient

    public init(client: APIClient, authManager: AuthManager, router: PushRouter, badge: InboxBadgeModel) {
        self.client = client
        self.authManager = authManager
        self.router = router
        self.badge = badge
        _questions = StateObject(wrappedValue: QuestionsListViewModel.questions(client: client))
        _faxes = StateObject(wrappedValue: FaxesListViewModel.faxes(client: client))
    }

    public var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 14) {
                AdminScreenHeader("Inbox", eyebrow: "QUESTIONS · FAXES") {
                    AdminAccountMenu(email: signedInEmail, isConfirmingSignOut: $isConfirmingSignOut)
                }
                Picker("Inbox", selection: $section) {
                    ForEach(InboxSection.allCases) { section in
                        Text(section.title).tag(section)
                    }
                }
                .pickerStyle(.segmented)
                .accessibilityLabel("Inbox section")
                filterPicker
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 12)

            switch section {
            case .questions:
                questionsContent
            case .faxes:
                faxesContent
            }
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
        .navigationDestination(for: InboxDetailRoute.self) { route in
            switch route.section {
            case .questions:
                questionDetail(id: route.id, row: questions.items.first { $0.id == route.id })
            case .faxes:
                faxDetail(id: route.id, row: faxes.items.first { $0.id == route.id })
            }
        }
        .navigationDestination(item: $openItem) { link in
            if let itemID = link.itemID {
                switch link.section {
                case .questions:
                    questionDetail(id: itemID, row: nil)
                case .faxes:
                    faxDetail(id: itemID, row: nil)
                }
            }
        }
        .onChange(of: questions.filter) { _, _ in
            Task { await questions.load() }
        }
        .onChange(of: faxes.filter) { _, _ in
            Task { await faxes.load() }
        }
        .onChange(of: section) { _, newSection in
            Task { await loadIfNeeded(newSection) }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            Task {
                if questions.hasLoaded, questions.needsRefresh() { await questions.load() }
                if faxes.hasLoaded, faxes.needsRefresh() { await faxes.load() }
            }
        }
        .onChange(of: router.inboxDeepLink, initial: true) { _, link in
            guard let link else { return }
            router.inboxDeepLink = nil
            section = link.section
            if link.itemID != nil {
                openItem = link
            }
            Task {
                switch link.section {
                case .questions: await questions.load()
                case .faxes: await faxes.load()
                }
            }
        }
        .task {
            await loadIfNeeded(section)
        }
    }

    private var signedInEmail: String? {
        guard case let .signedIn(profile) = authManager.state else { return nil }
        return profile.email
    }

    private func loadIfNeeded(_ section: InboxSection) async {
        switch section {
        case .questions:
            if !questions.hasLoaded, !questions.isLoading { await questions.load() }
        case .faxes:
            if !faxes.hasLoaded, !faxes.isLoading { await faxes.load() }
        }
    }

    @ViewBuilder
    private var filterPicker: some View {
        switch section {
        case .questions:
            Picker("Questions filter", selection: $questions.filter) {
                ForEach(QuestionFilter.allCases) { filter in
                    Text(filter.title).tag(filter.rawValue)
                }
            }
            .pickerStyle(.segmented)
        case .faxes:
            Picker("Faxes filter", selection: $faxes.filter) {
                ForEach(FaxFilter.allCases) { filter in
                    Text(filter.title).tag(filter.rawValue)
                }
            }
            .pickerStyle(.segmented)
        }
    }

    // MARK: Questions

    @ViewBuilder
    private var questionsContent: some View {
        InboxListContainer(
            model: questions,
            loadingTitle: "Loading questions…",
            emptyTitle: "No Questions",
            emptyMessage: "Nothing matches this filter.",
            emptyImage: "questionmark.bubble",
            unavailableMessage: "This server does not have the website-questions inbox yet. "
                + "It appears once the server is updated."
        ) { question in
            NavigationLink(value: InboxDetailRoute(section: .questions, id: question.id)) {
                QuestionRow(question: question)
                    .card(padding: 14)
            }
            .buttonStyle(.plain)
        }
    }

    private func questionDetail(id: String, row: WebsiteQuestionSummary?) -> some View {
        QuestionDetailView(
            questionID: id,
            client: client,
            authManager: authManager,
            onChange: { [questions, badge] detail in
                let current = questions.items.first { $0.id == detail.id } ?? row
                guard let current else {
                    Task { await badge.refresh() }
                    return
                }
                let merged = current.merging(detail)
                let stateChanged = merged.unread != current.unread
                    || merged.answered != current.answered
                    || merged.archived != current.archived
                questions.apply(merged)
                if stateChanged {
                    Task { await badge.refresh() }
                }
            }
        )
    }

    // MARK: Faxes

    @ViewBuilder
    private var faxesContent: some View {
        InboxListContainer(
            model: faxes,
            loadingTitle: "Loading faxes…",
            emptyTitle: "No Faxes",
            emptyMessage: "Nothing matches this filter.",
            emptyImage: "faxmachine",
            unavailableMessage: "This server does not have the received-faxes inbox yet. "
                + "It appears once the server is updated."
        ) { fax in
            NavigationLink(value: InboxDetailRoute(section: .faxes, id: fax.id)) {
                FaxRow(fax: fax)
                    .card(padding: 14)
            }
            .buttonStyle(.plain)
        }
    }

    private func faxDetail(id: String, row: ReceivedFax?) -> some View {
        FaxDetailView(
            faxID: id,
            initial: row,
            client: client,
            authManager: authManager,
            router: router,
            onChange: { [faxes, badge] fax in
                let previous = faxes.items.first { $0.id == fax.id } ?? row
                faxes.apply(fax)
                if previous?.unread != fax.unread || previous?.archived != fax.archived {
                    Task { await badge.refresh() }
                }
            }
        )
    }
}

// MARK: - Shared list container

/// Loading / unavailable / error / empty / list states for an Inbox list,
/// with the stale "Couldn't refresh" banner and paging.
private struct InboxListContainer<Item: Identifiable & Sendable, Row: View>: View where Item.ID == String {
    @ObservedObject var model: InboxListViewModel<Item>
    let loadingTitle: String
    let emptyTitle: String
    let emptyMessage: String
    let emptyImage: String
    let unavailableMessage: String
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        if model.isLoading, model.items.isEmpty {
            LoadingStateView(title: loadingTitle)
        } else if model.isUnavailable {
            scrollable {
                EmptyStateView(
                    title: "Not Available Yet",
                    message: unavailableMessage,
                    systemImage: "tray"
                )
            }
        } else if let errorMessage = model.errorMessage, model.items.isEmpty {
            scrollable {
                ErrorStateView(message: errorMessage, detail: model.errorDetail) {
                    Task { await model.load() }
                }
            }
        } else if model.hasLoaded, model.items.isEmpty {
            scrollable {
                EmptyStateView(title: emptyTitle, message: emptyMessage, systemImage: emptyImage)
            }
        } else {
            VStack(spacing: 0) {
                if let errorMessage = model.errorMessage {
                    AdminInlineErrorBanner(
                        title: "Couldn’t refresh",
                        message: AdminFormatting.staleBannerMessage(errorMessage, lastLoadedAt: model.lastLoadedAt),
                        detail: model.errorDetail,
                        onRetry: { Task { await model.load() } },
                        onDismiss: model.dismissError
                    )
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                }

                List(model.items) { item in
                    row(item)
                        .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .task {
                            await model.loadMoreIfNeeded(currentID: item.id)
                        }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .background(AdminTheme.screenBackground)
                .refreshable { await model.load() }
                .overlay(alignment: .bottom) {
                    if model.isLoadingMore {
                        ProgressView()
                            .padding(10)
                            .background(.regularMaterial, in: Capsule())
                            .padding()
                    }
                }
            }
        }
    }

    private func scrollable<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        ScrollView {
            content()
                .frame(maxWidth: .infinity, minHeight: 360)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .refreshable { await model.load() }
    }
}

// MARK: - Rows

private struct UnreadDot: View {
    let isUnread: Bool

    var body: some View {
        Circle()
            .fill(isUnread ? AdminTheme.accent : Color.clear)
            .frame(width: 9, height: 9)
            .accessibilityHidden(true)
    }
}

private struct InboxChip: View {
    let text: String
    var color: Color = AdminTheme.secondaryText
    var systemImage: String?

    var body: some View {
        Group {
            if let systemImage {
                Label(text, systemImage: systemImage)
            } else {
                Text(text)
            }
        }
        .font(.caption2.weight(.semibold))
        .fontDesign(.monospaced)
        .lineLimit(1)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .foregroundStyle(color)
        .background(color.opacity(0.12), in: Capsule())
    }
}

private struct QuestionRow: View {
    let question: WebsiteQuestionSummary

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            UnreadDot(isUnread: question.unread)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline) {
                    Text(question.displayName)
                        .font(question.unread ? .headline : .headline.weight(.regular))
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    Text(question.createdAt.formatted(date: .abbreviated, time: .omitted))
                        .font(.caption)
                        .fontDesign(.monospaced)
                        .foregroundStyle(AdminTheme.secondaryText)
                }
                if let topic = question.topic, !topic.isEmpty {
                    AdminEyebrow(topic)
                }
                Text(question.preview)
                    .font(.subheadline)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .lineLimit(2)
                let chips = chipList
                if !chips.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(chips, id: \.text) { chip in
                            InboxChip(text: chip.text, color: chip.color)
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(question.unread ? "Unread" : "")
    }

    private var chipList: [(text: String, color: Color)] {
        var chips: [(text: String, color: Color)] = []
        if question.paidOrders > 0 {
            chips.append(("\(question.paidOrders) paid order\(question.paidOrders == 1 ? "" : "s")", AdminTheme.success))
        }
        if question.draftOrders > 0 {
            chips.append(("\(question.draftOrders) draft\(question.draftOrders == 1 ? "" : "s")", AdminTheme.warning))
        }
        if question.answered {
            chips.append(("Answered", AdminTheme.accent))
        }
        if question.archived {
            chips.append(("Archived", AdminTheme.secondaryText))
        }
        return chips
    }
}

private struct FaxRow: View {
    let fax: ReceivedFax

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            UnreadDot(isUnread: fax.unread)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 6) {
                // L2: the full sender number gets the whole row; the time
                // received sits on its own line underneath.
                VStack(alignment: .leading, spacing: 2) {
                    Text(fax.fromDisplay)
                        .font(fax.unread ? .headline : .headline.weight(.regular))
                        .fontDesign(.monospaced)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Text(fax.receivedAt.formatted(date: .abbreviated, time: .shortened))
                        .font(.caption)
                        .fontDesign(.monospaced)
                        .foregroundStyle(AdminTheme.secondaryText)
                }
                HStack(spacing: 6) {
                    if let pageCount = fax.pageCount {
                        InboxChip(text: "\(pageCount) page\(pageCount == 1 ? "" : "s")")
                    }
                    if fax.downloadFailed {
                        InboxChip(text: "Download failed", color: AdminTheme.danger, systemImage: "exclamationmark.triangle")
                    } else if fax.pdfAccess == "web_only" {
                        InboxChip(text: "Web only", color: AdminTheme.warning, systemImage: "lock")
                    }
                    if fax.archived {
                        InboxChip(text: "Archived")
                    }
                }
                if let link = fax.link {
                    Label("\(link.typeTitle): \(link.label.isEmpty ? link.targetID : link.label)", systemImage: "link")
                        .font(.caption)
                        .foregroundStyle(AdminTheme.accent)
                        .lineLimit(1)
                }
                if let note = fax.note, !note.isEmpty {
                    Text(note)
                        .font(.caption)
                        .foregroundStyle(AdminTheme.secondaryText)
                        .lineLimit(1)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(fax.unread ? "Unread" : "")
    }
}

// MARK: - Shared detail pieces

private struct InboxDetailCard<Content: View>: View {
    let title: String
    let icon: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: icon)
                    .foregroundStyle(AdminTheme.accent)
                AdminEyebrow(title)
            }
            Divider()
                .overlay(AdminTheme.cardBorder)
            content
        }
        .card()
    }
}

private struct InboxInfoRow: View {
    let label: String
    let value: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(label)
                .foregroundStyle(AdminTheme.secondaryText)
            Spacer(minLength: 10)
            Text(value.flatMap { $0.isEmpty ? nil : $0 } ?? "—")
                .fontDesign(.monospaced)
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .font(.subheadline)
    }
}

private func inboxDate(_ date: Date?) -> String? {
    date?.formatted(date: .abbreviated, time: .shortened)
}

// MARK: - Question detail

@MainActor
public struct QuestionDetailView: View {
    @StateObject private var viewModel: QuestionDetailViewModel
    @State private var isConfirmingSend = false
    @Environment(\.scenePhase) private var scenePhase
    private let client: APIClient
    private let authManager: AuthManager

    public init(
        questionID: String,
        client: APIClient,
        authManager: AuthManager,
        onChange: (@MainActor (WebsiteQuestionDetail) -> Void)? = nil
    ) {
        self.client = client
        self.authManager = authManager
        _viewModel = StateObject(
            wrappedValue: QuestionDetailViewModel(
                questionID: questionID,
                client: client,
                drafts: authManager.messageDrafts,
                onChange: onChange
            )
        )
    }

    public var body: some View {
        Group {
            if viewModel.isLoading, viewModel.detail == nil {
                LoadingStateView(title: "Loading question…")
            } else if let detail = viewModel.detail {
                content(detail)
            } else if let errorMessage = viewModel.errorMessage {
                ErrorStateView(message: errorMessage, detail: viewModel.errorDetail) {
                    Task { await viewModel.load() }
                }
            } else {
                LoadingStateView(title: "Loading question…")
            }
        }
        .background(AdminTheme.screenBackground)
        .navigationTitle(viewModel.detail?.displayName ?? "Question")
        .adminInlineNavigationTitle()
        .adminVisibleNavigationBar()
        .task {
            if !viewModel.hasLoaded { await viewModel.load() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, viewModel.hasLoaded, viewModel.needsRefresh() {
                Task { await viewModel.load() }
            }
        }
        .confirmationDialog(
            "Email this reply?",
            isPresented: $isConfirmingSend,
            titleVisibility: .visible
        ) {
            Button(viewModel.hasPendingReply ? "Retry Sending" : "Send Email") {
                Task { await viewModel.sendReply() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(confirmationMessage)
        }
    }

    private var confirmationMessage: String {
        let address = viewModel.detail?.email ?? ""
        let recipient = address.isEmpty ? "the visitor" : address
        var text = "This emails your reply to \(recipient) from Form 5472 Prep and marks the question answered. "
            + "An email cannot be unsent."
        if viewModel.hasPendingReply {
            text += " An earlier attempt did not confirm; retrying reuses the same request, so it is never sent twice."
        }
        return text
    }

    private func content(_ detail: WebsiteQuestionDetail) -> some View {
        ScrollView {
            LazyVStack(spacing: 16) {
                if let errorMessage = viewModel.errorMessage {
                    AdminInlineErrorBanner(
                        title: "Couldn’t refresh",
                        message: AdminFormatting.staleBannerMessage(errorMessage, lastLoadedAt: viewModel.lastLoadedAt),
                        detail: viewModel.errorDetail,
                        onRetry: { Task { await viewModel.load() } },
                        onDismiss: viewModel.dismissError
                    )
                }
                header(detail)
                messageCard(detail)
                threadCard(detail)
                replyCard(detail)
                actionsCard(detail)
                ordersCard(detail)
                earlierCard(detail)
            }
            .padding()
        }
        .foregroundStyle(AdminTheme.primaryText)
        .tint(AdminTheme.accent)
        .refreshable { await viewModel.load() }
    }

    private func header(_ detail: WebsiteQuestionDetail) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let topic = detail.topic, !topic.isEmpty {
                AdminEyebrow(topic)
            }
            Text(detail.displayName)
                .font(.title2.weight(.semibold))
                .fontDesign(.serif)
            HStack(spacing: 6) {
                if detail.unread { InboxChip(text: "Unread", color: AdminTheme.accent) }
                InboxChip(
                    text: detail.answered ? "Answered" : "To answer",
                    color: detail.answered ? AdminTheme.success : AdminTheme.warning
                )
                if detail.archived { InboxChip(text: "Archived") }
            }
            Divider().overlay(AdminTheme.cardBorder)
            InboxInfoRow(label: "Email", value: detail.email)
            InboxInfoRow(label: "Asked", value: inboxDate(detail.createdAt))
            InboxInfoRow(label: "Replied", value: inboxDate(detail.repliedAt))
            if let hasAccount = detail.hasAccount {
                InboxInfoRow(label: "Account", value: hasAccount ? "Yes" : "No account")
            }
            if let pageUrl = detail.pageUrl, !pageUrl.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Asked on")
                        .font(.subheadline)
                        .foregroundStyle(AdminTheme.secondaryText)
                    if let url = URL(string: pageUrl), ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                        Link(destination: url) {
                            Text(pageUrl)
                                .font(.footnote.monospaced())
                                .multilineTextAlignment(.leading)
                        }
                    } else {
                        Text(pageUrl)
                            .font(.footnote.monospaced())
                            .textSelection(.enabled)
                    }
                }
            }
        }
        .card()
    }

    private func messageCard(_ detail: WebsiteQuestionDetail) -> some View {
        InboxDetailCard(title: "Question", icon: "questionmark.bubble") {
            Text(detail.message.isEmpty ? "No message text." : detail.message)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func threadCard(_ detail: WebsiteQuestionDetail) -> some View {
        InboxDetailCard(title: "Replies", icon: "bubble.left.and.bubble.right") {
            if detail.replies.isEmpty {
                Text("No replies yet")
                    .foregroundStyle(AdminTheme.secondaryText)
            } else {
                ForEach(Array(detail.replies.enumerated()), id: \.element.id) { index, reply in
                    if index > 0 { Divider().overlay(AdminTheme.cardBorder) }
                    VStack(alignment: .leading, spacing: 5) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(reply.fromVisitor ? "Visitor" : (reply.sentBy ?? "Staff"))
                                .font(.subheadline.weight(.semibold))
                                .lineLimit(1)
                            Spacer()
                            Text(reply.createdAt.formatted(date: .abbreviated, time: .shortened))
                                .font(.caption)
                                .fontDesign(.monospaced)
                                .foregroundStyle(AdminTheme.secondaryText)
                        }
                        Text(reply.body)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    private func replyCard(_ detail: WebsiteQuestionDetail) -> some View {
        InboxDetailCard(title: "Reply by email", icon: "envelope") {
            TextField("Write a reply", text: $viewModel.draft, axis: .vertical)
                .lineLimit(3...10)
                .textFieldStyle(.roundedBorder)
                .disabled(viewModel.isSending)
                .accessibilityLabel("Reply to the visitor")

            HStack(alignment: .center, spacing: 10) {
                let length = QuestionReplyRules.length(viewModel.draft)
                Text("\(length) / \(QuestionReplyRules.maximumLength)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(length > QuestionReplyRules.maximumLength ? AdminTheme.danger : AdminTheme.secondaryText)
                Spacer()
                if viewModel.isSending {
                    ProgressView()
                        .frame(width: 44, height: 44)
                }
                Button(viewModel.hasPendingReply ? "Retry send…" : "Send…") {
                    isConfirmingSend = true
                }
                .buttonStyle(AdminPrimaryButtonStyle())
                .fixedSize(horizontal: true, vertical: false)
                .disabled(!viewModel.canSend)
            }

            Text("Sends an email to \(detail.email.isEmpty ? "the visitor" : detail.email). Your draft stays on this device until it is sent, and is never saved to disk.")
                .font(.caption)
                .foregroundStyle(AdminTheme.secondaryText)
                .fixedSize(horizontal: false, vertical: true)

            if viewModel.hasPendingReply, !viewModel.isSending {
                Label(
                    "An earlier send did not confirm. Retrying reuses the same request, so the visitor is never emailed twice.",
                    systemImage: "arrow.clockwise.circle"
                )
                .font(.footnote)
                .foregroundStyle(AdminTheme.warning)
                .fixedSize(horizontal: false, vertical: true)
            }

            if let outcome = viewModel.replyOutcome {
                Label(outcome.message, systemImage: outcome == .sent ? "checkmark.circle.fill" : "info.circle.fill")
                    .font(.subheadline)
                    .foregroundStyle(outcome == .sent ? AdminTheme.success : AdminTheme.warning)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let replyError = viewModel.replyError {
                VStack(alignment: .leading, spacing: 4) {
                    Text(replyError)
                        .font(.subheadline)
                        .foregroundStyle(AdminTheme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detailText = viewModel.replyErrorDetail {
                        Text(detailText)
                            .font(.caption)
                            .fontDesign(.monospaced)
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                    }
                }
            }
        }
    }

    private func actionsCard(_ detail: WebsiteQuestionDetail) -> some View {
        let actions: [QuestionStateAction] = [
            detail.answered ? .unanswered : .answered,
            detail.archived ? .unarchive : .archive,
            detail.unread ? .read : .unread,
        ]
        return InboxDetailCard(title: "Actions", icon: "bolt") {
            ForEach(actions) { action in
                Button {
                    Task { await viewModel.perform(action) }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: action.systemImage)
                            .frame(width: 22)
                        Text(action.label)
                        Spacer()
                        if viewModel.actionInFlight == action {
                            ProgressView()
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(viewModel.actionInFlight != nil)
            }
            if let actionError = viewModel.actionError {
                Text(actionError)
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private func ordersCard(_ detail: WebsiteQuestionDetail) -> some View {
        InboxDetailCard(title: "Their orders", icon: "doc.text") {
            if detail.orders.isEmpty {
                Text(detail.hasAccount == true ? "Account, no orders yet" : "No orders with this email")
                    .foregroundStyle(AdminTheme.secondaryText)
            } else {
                ForEach(detail.orders) { order in
                    NavigationLink {
                        FilingDetailView(filingID: order.id, client: client, authManager: authManager)
                    } label: {
                        HStack(alignment: .center, spacing: 10) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(order.llcName.flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled filing")
                                    .font(.subheadline.weight(.semibold))
                                    .lineLimit(2)
                                HStack(spacing: 6) {
                                    if !order.taxYears.isEmpty {
                                        Text(order.taxYears.map(String.init).joined(separator: ", "))
                                            .font(.caption)
                                            .fontDesign(.monospaced)
                                            .foregroundStyle(AdminTheme.secondaryText)
                                    }
                                    if order.startedAfterQuestion {
                                        InboxChip(text: "After question", color: AdminTheme.success)
                                    }
                                }
                            }
                            Spacer(minLength: 8)
                            AdminDesignSystem.StatusBadge(status: order.status)
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(AdminTheme.secondaryText)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    @ViewBuilder
    private func earlierCard(_ detail: WebsiteQuestionDetail) -> some View {
        if !detail.earlierQuestions.isEmpty {
            InboxDetailCard(title: "Earlier questions", icon: "clock.arrow.circlepath") {
                ForEach(detail.earlierQuestions) { earlier in
                    NavigationLink {
                        QuestionDetailView(questionID: earlier.id, client: client, authManager: authManager)
                    } label: {
                        HStack(alignment: .top, spacing: 10) {
                            VStack(alignment: .leading, spacing: 4) {
                                if let date = inboxDate(earlier.createdAt) {
                                    Text(date)
                                        .font(.caption)
                                        .fontDesign(.monospaced)
                                        .foregroundStyle(AdminTheme.secondaryText)
                                }
                                Text(earlier.preview)
                                    .font(.subheadline)
                                    .lineLimit(2)
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(AdminTheme.secondaryText)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

// MARK: - Fax detail

@MainActor
public struct FaxDetailView: View {
    @StateObject private var viewModel: FaxDetailViewModel
    @ObservedObject private var router: PushRouter
    @State private var isShowingPdf = false
    @State private var isPickingLink = false
    @State private var isConfirmingUnlink = false
    @Environment(\.scenePhase) private var scenePhase
    private let client: APIClient
    private let authManager: AuthManager

    public init(
        faxID: String,
        initial: ReceivedFax? = nil,
        client: APIClient,
        authManager: AuthManager,
        router: PushRouter,
        onChange: (@MainActor (ReceivedFax) -> Void)? = nil
    ) {
        self.client = client
        self.authManager = authManager
        self.router = router
        _viewModel = StateObject(
            wrappedValue: FaxDetailViewModel(faxID: faxID, client: client, initial: initial, onChange: onChange)
        )
    }

    public var body: some View {
        Group {
            if let fax = viewModel.fax {
                content(fax)
            } else if let errorMessage = viewModel.errorMessage {
                ErrorStateView(message: errorMessage, detail: viewModel.errorDetail) {
                    Task { await viewModel.load() }
                }
            } else {
                LoadingStateView(title: "Loading fax…")
            }
        }
        .background(AdminTheme.screenBackground)
        .navigationTitle("Received fax")
        .adminInlineNavigationTitle()
        .adminVisibleNavigationBar()
        .task {
            if !viewModel.hasLoaded { await viewModel.load() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, viewModel.hasLoaded, viewModel.needsRefresh() {
                Task { await viewModel.load() }
            }
        }
        .sheet(isPresented: $isShowingPdf) {
            PdfPreviewView(
                source: .receivedFax(id: viewModel.faxID),
                title: "Received fax",
                client: client,
                shareName: "Received fax \(shareDate)"
            )
        }
        .sheet(isPresented: $isPickingLink) {
            FaxLinkPickerView(client: client) { result in
                isPickingLink = false
                Task { await viewModel.link(to: result.target) }
            }
        }
        .confirmationDialog("Remove this link?", isPresented: $isConfirmingUnlink, titleVisibility: .visible) {
            Button("Unlink", role: .destructive) {
                Task { await viewModel.unlink() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The fax stays in the inbox; it is no longer attached to this record.")
        }
    }

    private var shareDate: String {
        guard let date = viewModel.fax?.receivedAt else { return "" }
        return date.formatted(.iso8601.year().month().day())
    }

    private func content(_ fax: ReceivedFax) -> some View {
        ScrollView {
            LazyVStack(spacing: 16) {
                if let errorMessage = viewModel.errorMessage {
                    AdminInlineErrorBanner(
                        title: "Couldn’t refresh",
                        message: AdminFormatting.staleBannerMessage(errorMessage, lastLoadedAt: viewModel.lastLoadedAt),
                        detail: viewModel.errorDetail,
                        onRetry: { Task { await viewModel.load() } },
                        onDismiss: viewModel.dismissError
                    )
                }
                if let mutationError = viewModel.mutationError {
                    AdminInlineErrorBanner(message: mutationError, onDismiss: viewModel.dismissMutationError)
                }
                header(fax)
                pdfCard(fax)
                linkCard(fax)
                noteCard(fax)
                actionsCard(fax)
            }
            .padding()
        }
        .foregroundStyle(AdminTheme.primaryText)
        .tint(AdminTheme.accent)
        .refreshable { await viewModel.load() }
    }

    private func header(_ fax: ReceivedFax) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            AdminEyebrow("Received fax")
            Text(fax.fromDisplay)
                .font(.title2.weight(.semibold))
                .fontDesign(.serif)
                .textSelection(.enabled)
            HStack(spacing: 6) {
                if fax.unread { InboxChip(text: "Unread", color: AdminTheme.accent) }
                if fax.archived { InboxChip(text: "Archived") }
                if fax.downloadFailed {
                    InboxChip(text: "Download failed", color: AdminTheme.danger, systemImage: "exclamationmark.triangle")
                }
            }
            Divider().overlay(AdminTheme.cardBorder)
            InboxInfoRow(label: "Received", value: inboxDate(fax.receivedAt))
            InboxInfoRow(label: "To", value: fax.toNumber)
            InboxInfoRow(label: "Pages", value: fax.pageCount.map(String.init))
            if let bytes = fax.pdfBytes {
                InboxInfoRow(
                    label: "PDF size",
                    value: ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
                )
            }
            InboxInfoRow(label: "Read", value: inboxDate(fax.readAt))
            if let downloadError = fax.downloadError, !downloadError.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Download error")
                        .font(.subheadline)
                        .foregroundStyle(AdminTheme.secondaryText)
                    Text(downloadError)
                        .font(.caption.monospaced())
                        .foregroundStyle(AdminTheme.danger)
                        .textSelection(.enabled)
                }
            }
        }
        .card()
    }

    private func pdfCard(_ fax: ReceivedFax) -> some View {
        InboxDetailCard(title: "Document", icon: "doc.richtext") {
            if let reason = fax.pdfUnavailableReason {
                Label(reason, systemImage: fax.pdfAccess == "web_only" ? "lock.doc" : "doc.badge.ellipsis")
                    .font(.footnote)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button {
                isShowingPdf = true
            } label: {
                Label("Open PDF", systemImage: "doc.viewfinder")
            }
            .buttonStyle(AdminSecondaryButtonStyle())
            .disabled(fax.pdfUnavailableReason != nil)
            .accessibilityHint(fax.pdfUnavailableReason ?? "Opens the fax PDF with a share button")
        }
    }

    private func linkCard(_ fax: ReceivedFax) -> some View {
        InboxDetailCard(title: "Linked to", icon: "link") {
            if let link = fax.link {
                linkDestination(link)
                HStack(spacing: 10) {
                    Button("Change…") { isPickingLink = true }
                        .buttonStyle(AdminSecondaryButtonStyle())
                    Button("Unlink", role: .destructive) { isConfirmingUnlink = true }
                        .buttonStyle(AdminSecondaryButtonStyle())
                    if viewModel.inFlight == .link || viewModel.inFlight == .unlink {
                        ProgressView()
                    }
                }
                .disabled(viewModel.inFlight != nil)
            } else {
                Text("Not linked to a filing or application.")
                    .foregroundStyle(AdminTheme.secondaryText)
                HStack(spacing: 10) {
                    Button {
                        isPickingLink = true
                    } label: {
                        Label("Link to…", systemImage: "link.badge.plus")
                    }
                    .buttonStyle(AdminSecondaryButtonStyle())
                    if viewModel.inFlight == .link {
                        ProgressView()
                    }
                }
                .disabled(viewModel.inFlight != nil)
            }
        }
    }

    @ViewBuilder
    private func linkDestination(_ link: FaxLink) -> some View {
        let label = VStack(alignment: .leading, spacing: 3) {
            Text(link.typeTitle)
                .font(.caption)
                .fontDesign(.monospaced)
                .foregroundStyle(AdminTheme.secondaryText)
            Text(link.label.isEmpty ? link.targetID : link.label)
                .font(.subheadline.weight(.semibold))
                .lineLimit(2)
            if !link.sublabel.isEmpty {
                Text(link.sublabel)
                    .font(.caption)
                    .foregroundStyle(AdminTheme.secondaryText)
                    .lineLimit(2)
            }
        }
        if link.type == "filing" {
            NavigationLink {
                FilingDetailView(filingID: link.targetID, client: client, authManager: authManager)
            } label: {
                HStack {
                    label
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AdminTheme.secondaryText)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        } else {
            Button {
                router.deliver(.applications(type: link.type, applicationID: link.targetID))
            } label: {
                HStack {
                    label
                    Spacer(minLength: 8)
                    Image(systemName: "arrow.up.right.square")
                        .foregroundStyle(AdminTheme.secondaryText)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the Applications tab")
        }
    }

    private func noteCard(_ fax: ReceivedFax) -> some View {
        InboxDetailCard(title: "Note", icon: "note.text") {
            if let draft = viewModel.noteDraft {
                TextField("Staff note", text: Binding(
                    get: { draft },
                    set: { viewModel.noteDraft = $0 }
                ), axis: .vertical)
                .lineLimit(2...8)
                .textFieldStyle(.roundedBorder)
                .disabled(viewModel.inFlight != nil)
                .accessibilityLabel("Staff note")

                let length = FaxNoteRules.length(draft)
                HStack(spacing: 10) {
                    Text("\(length) / \(FaxNoteRules.maximumLength)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(length > FaxNoteRules.maximumLength ? AdminTheme.danger : AdminTheme.secondaryText)
                    Spacer()
                    if viewModel.inFlight == .note {
                        ProgressView()
                    }
                    Button("Cancel") { viewModel.cancelEditingNote() }
                        .buttonStyle(.borderless)
                        .frame(minHeight: 44)
                    Button("Save") {
                        Task { await viewModel.saveNote() }
                    }
                    .buttonStyle(AdminPrimaryButtonStyle())
                    .fixedSize()
                    .disabled(!viewModel.isNoteValid || !viewModel.noteHasChanges)
                }
                .disabled(viewModel.inFlight != nil)
            } else {
                Text(fax.note.flatMap { $0.isEmpty ? nil : $0 } ?? "No note")
                    .foregroundStyle(fax.note?.isEmpty == false ? AdminTheme.primaryText : AdminTheme.secondaryText)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                Button(fax.note?.isEmpty == false ? "Edit note" : "Add note") {
                    viewModel.beginEditingNote()
                }
                .buttonStyle(AdminSecondaryButtonStyle())
                .disabled(viewModel.inFlight != nil)
            }
        }
    }

    private func actionsCard(_ fax: ReceivedFax) -> some View {
        let mutations: [FaxActionItem] = [
            fax.unread
                ? FaxActionItem(mutation: .read, title: "Mark read", icon: "envelope.open")
                : FaxActionItem(mutation: .unread, title: "Mark unread", icon: "envelope.badge"),
            fax.archived
                ? FaxActionItem(mutation: .unarchive, title: "Unarchive", icon: "tray.and.arrow.up")
                : FaxActionItem(mutation: .archive, title: "Archive", icon: "archivebox"),
        ]
        return InboxDetailCard(title: "Actions", icon: "bolt") {
            ForEach(mutations, id: \.title) { item in
                let mutation = item.mutation
                Button {
                    Task { await viewModel.perform(mutation) }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: item.icon)
                            .frame(width: 22)
                        Text(item.title)
                        Spacer()
                        if viewModel.inFlight == mutation {
                            ProgressView()
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(viewModel.inFlight != nil)
            }
        }
    }
}

private struct FaxActionItem {
    let mutation: FaxMutation
    let title: String
    let icon: String
}

// MARK: - Link picker

@MainActor
private struct FaxLinkPickerView: View {
    @StateObject private var search: FaxLinkSearchModel
    @Environment(\.dismiss) private var dismiss
    private let onPick: (FaxLink) -> Void

    init(client: APIClient, onPick: @escaping (FaxLink) -> Void) {
        _search = StateObject(wrappedValue: FaxLinkSearchModel(client: client))
        self.onPick = onPick
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(AdminTheme.secondaryText)
                        .accessibilityHidden(true)
                    TextField("LLC, name, email or id", text: $search.query)
                        .textFieldStyle(.plain)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .onSubmit { Task { await search.search() } }
                        .accessibilityLabel("Search filings and applications")
                    if search.isSearching {
                        ProgressView()
                    }
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                .background(AdminTheme.cardSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(AdminTheme.cardBorder, lineWidth: 1)
                )
                .padding(.horizontal, 16)
                .padding(.top, 8)

                results
            }
            .background(AdminTheme.screenBackground)
            .navigationTitle("Link fax")
            .adminInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .onChange(of: search.query) { _, _ in
                search.queryDidChange()
            }
        }
        .tint(AdminTheme.accent)
    }

    @ViewBuilder
    private var results: some View {
        let trimmed = search.query.trimmingCharacters(in: .whitespacesAndNewlines)
        if let errorMessage = search.errorMessage {
            ErrorStateView(message: errorMessage) {
                Task { await search.search() }
            }
        } else if trimmed.count < FaxLinkSearchModel.minimumQueryLength {
            EmptyStateView(
                title: "Search",
                message: "Type at least 2 characters to find a filing or an EIN/ITIN application.",
                systemImage: "link"
            )
        } else if search.resultsQuery != nil, search.results.isEmpty, !search.isSearching {
            EmptyStateView(title: "No Matches", message: "Try another name, email or id.", systemImage: "magnifyingglass")
        } else {
            List(search.results) { result in
                Button {
                    onPick(result)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(result.typeTitle)
                            .font(.caption)
                            .fontDesign(.monospaced)
                            .foregroundStyle(AdminTheme.secondaryText)
                        Text(result.label.isEmpty ? result.targetID : result.label)
                            .font(.subheadline.weight(.semibold))
                        if !result.sublabel.isEmpty {
                            Text(result.sublabel)
                                .font(.caption)
                                .foregroundStyle(AdminTheme.secondaryText)
                                .lineLimit(2)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
    }
}
