import Foundation
import SwiftUI

public enum AdminFormatting {
    private static let usLocale = Locale(identifier: "en_US")
    private static let decimalLocale = Locale(identifier: "en_US_POSIX")

    public static func usd(cents: Int) -> String {
        let dollars = Decimal(cents) / Decimal(100)
        return usd(dollars: dollars)
    }

    public static func usd(decimalString: String) -> String {
        guard let dollars = Decimal(string: decimalString, locale: decimalLocale) else {
            return decimalString
        }
        return usd(dollars: dollars)
    }

    public static func usd(dollars: Decimal) -> String {
        dollars.formatted(
            .currency(code: "USD")
                .locale(usLocale)
                .precision(.fractionLength(2))
        )
    }

    public static func age(hours: Double) -> String {
        let wholeHours = Int(hours.rounded(.down))
        if wholeHours < 24 {
            return "\(wholeHours)h ago"
        }
        let days = wholeHours / 24
        let remainingHours = wholeHours % 24
        return remainingHours == 0
            ? "\(days)d ago"
            : "\(days)d \(remainingHours)h ago"
    }

    /// Formats a date-only value (stored by the server as UTC midnight, e.g.
    /// `llcDateIncorporated`) in UTC, so a device west of UTC never shows the
    /// previous calendar day.
    public static func dateOnly(_ date: Date, locale: Locale = .autoupdatingCurrent) -> String {
        date.formatted(
            Date.FormatStyle(
                date: .abbreviated,
                time: .omitted,
                locale: locale,
                calendar: Calendar(identifier: .gregorian),
                timeZone: TimeZone(identifier: "UTC")!
            )
        )
    }

    /// "Couldn't refresh" banner text for a reload that failed while older
    /// data stays on screen, so stale numbers are never presented as current.
    public static func staleBannerMessage(_ cause: String, lastLoadedAt: Date?) -> String {
        guard let lastLoadedAt else {
            return "\(cause) The data below may be out of date."
        }
        let time = lastLoadedAt.formatted(date: .omitted, time: .shortened)
        return "\(cause) Showing data from \(time)."
    }

    public static func errorMessage(for error: Error) -> String {
        if let localizedError = error as? LocalizedError,
           let description = localizedError.errorDescription {
            return description
        }
        if let apiError = error as? APIError {
            switch apiError {
            case .unauthorized:
                return "Your session has expired. Sign in again."
            case .notFound:
                return "The requested item could not be found."
            case let .server(_, message, _):
                return message
            case .transport:
                return "Could not reach the server. Check your connection and try again."
            case .decoding:
                return "The server returned an unexpected response."
            }
        }
        return "Something went wrong. Please try again."
    }

    public static func diagnosticDetail(for error: Error) -> String? {
        (error as? APIError)?.diagnosticDetail
    }
}

public struct CursorPagination<Item: Sendable>: Sendable {
    public private(set) var items: [Item]
    public private(set) var nextCursor: String?

    public init(items: [Item] = [], nextCursor: String? = nil) {
        self.items = items
        self.nextCursor = nextCursor
    }

    public var hasMorePages: Bool {
        nextCursor != nil
    }

    public func shouldRequestNextPage(isLoading: Bool) -> Bool {
        hasMorePages && !isLoading
    }

    public mutating func replace(with items: [Item], nextCursor: String?) {
        self.items = items
        self.nextCursor = nextCursor
    }

    public mutating func append(_ items: [Item], nextCursor: String?) {
        self.items.append(contentsOf: items)
        self.nextCursor = nextCursor
    }
}

public extension CursorPagination where Item: Identifiable {
    /// Replaces the rows, dropping repeated ids (first occurrence wins).
    mutating func replaceDeduplicated(with items: [Item], nextCursor: String?) {
        replace(with: Self.deduplicated(items, excluding: []), nextCursor: nextCursor)
    }

    /// Appends a page, dropping rows whose id is already listed (a row that
    /// moved between pages while paginating must not appear twice).
    mutating func appendDeduplicated(_ items: [Item], nextCursor: String?) {
        let existing = Set(self.items.map(\.id))
        append(Self.deduplicated(items, excluding: existing), nextCursor: nextCursor)
    }

    /// Replaces one row in place (matched by id). Returns false if absent.
    @discardableResult
    mutating func update(_ item: Item) -> Bool {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return false }
        var copy = items
        copy[index] = item
        replace(with: copy, nextCursor: nextCursor)
        return true
    }

    private static func deduplicated(_ items: [Item], excluding: Set<Item.ID>) -> [Item] {
        var seen = excluding
        return items.filter { seen.insert($0.id).inserted }
    }
}

enum AdminStatusStyle {
    static func color(for status: String, application: Bool = false) -> Color {
        switch status.uppercased() {
        case "CONFIRMED", "FAXED", "COMPLETED":
            return .green
        case "FAILED", "CANCELLED":
            return .red
        case "DRAFT", "RECEIVED":
            return .gray
        default:
            return .orange
        }
    }
}

struct StatusBadge: View {
    let status: String
    var application = false

    var body: some View {
        Text(status.replacingOccurrences(of: "_", with: " "))
            .font(.caption.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .foregroundStyle(AdminStatusStyle.color(for: status, application: application))
            .background(
                AdminStatusStyle.color(for: status, application: application).opacity(0.14),
                in: Capsule()
            )
            .accessibilityLabel("Status: \(status.replacingOccurrences(of: "_", with: " "))")
    }
}

struct AdminCard<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
            .background(.background, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .shadow(color: .black.opacity(0.06), radius: 8, y: 2)
    }
}

struct ErrorStateView: View {
    let message: String
    let detail: String?
    let retry: () -> Void

    init(message: String, detail: String? = nil, retry: @escaping () -> Void) {
        self.message = message
        self.detail = detail
        self.retry = retry
    }

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "exclamationmark.triangle")
                .font(.largeTitle)
                .foregroundStyle(.orange)
            Text("Couldn’t Load Data")
                .font(.title2.weight(.semibold))
            Text(message)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
            if let detail {
                Text(detail)
                    .font(.caption)
                    .fontDesign(.monospaced)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
            Button("Retry", action: retry)
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct EmptyStateView: View {
    let title: String
    let message: String
    let systemImage: String

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: systemImage)
                .font(.largeTitle)
                .foregroundStyle(.secondary)
            Text(title)
                .font(.title2.weight(.semibold))
            Text(message)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct LoadingStateView: View {
    let title: String

    var body: some View {
        ProgressView(title)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityLabel(title)
    }
}

extension View {
    func adminTabularNumbers() -> some View {
        monospacedDigit()
    }
}
