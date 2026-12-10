import SwiftUI

#if canImport(PDFKit)
import PDFKit
#endif

// MARK: - Share file (G1)

/// A shareable copy of a filing PDF: written with complete file protection
/// into its own temporary directory, which is deleted when the preview
/// closes (and swept on the next preview if the app died first).
public struct PdfShareFile: Sendable, Equatable {
    public static let directoryPrefix = "AdminPDFShare-"

    public let url: URL
    public let directory: URL

    /// `<LLC name> - <kind>.pdf`, with characters that are unsafe in file
    /// names (or in a share sheet's suggested name) replaced.
    public static func fileName(llcName: String?, kindTitle: String) -> String {
        let name = sanitize(llcName ?? "")
        let kind = sanitize(kindTitle)
        let base: String
        switch (name.isEmpty, kind.isEmpty) {
        case (false, false): base = "\(name) - \(kind)"
        case (false, true): base = name
        case (true, false): base = "Filing - \(kind)"
        case (true, true): base = "Filing"
        }
        return "\(base).pdf"
    }

    static func sanitize(_ raw: String) -> String {
        let disallowed = CharacterSet(charactersIn: "/\\\\:*?\"<>|")
            .union(.controlCharacters)
            .union(.newlines)
        var scalars = String.UnicodeScalarView()
        for scalar in raw.unicodeScalars {
            scalars.append(disallowed.contains(scalar) ? "-" : scalar)
        }
        var cleaned = String(scalars)
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")
        while cleaned.hasPrefix(".") || cleaned.hasPrefix("-") {
            cleaned.removeFirst()
        }
        cleaned = cleaned.trimmingCharacters(in: .whitespaces)
        if cleaned.count > 80 {
            cleaned = String(cleaned.prefix(80)).trimmingCharacters(in: .whitespaces)
        }
        return cleaned
    }

    public static func make(
        data: Data,
        llcName: String?,
        kindTitle: String,
        in root: URL = FileManager.default.temporaryDirectory
    ) throws -> PdfShareFile {
        let directory = root.appendingPathComponent(
            directoryPrefix + UUID().uuidString,
            isDirectory: true
        )
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let url = directory.appendingPathComponent(fileName(llcName: llcName, kindTitle: kindTitle))
#if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
#else
        try data.write(to: url, options: [.atomic])
#endif
        return PdfShareFile(url: url, directory: directory)
    }

    public func remove() {
        try? FileManager.default.removeItem(at: directory)
    }

    /// Removes every share directory left behind (for example by a crash).
    public static func removeAll(in root: URL = FileManager.default.temporaryDirectory) {
        guard let entries = try? FileManager.default.contentsOfDirectory(
            at: root,
            includingPropertiesForKeys: nil
        ) else { return }
        for entry in entries where entry.lastPathComponent.hasPrefix(directoryPrefix) {
            try? FileManager.default.removeItem(at: entry)
        }
    }
}

// MARK: - Validation (G3)

public enum PdfValidation {
    /// True only for bytes PDFKit can open with at least one page.
    public static func isValidPDF(_ data: Data) -> Bool {
        guard data.count > 5, data.prefix(1024).range(of: Data("%PDF-".utf8)) != nil else {
            return false
        }
#if canImport(PDFKit)
        guard let document = PDFDocument(data: data) else { return false }
        return document.pageCount > 0
#else
        return true
#endif
    }
}

// MARK: - View

@MainActor
public struct PdfPreviewView: View {
    private enum LoadState {
        case loading
        case loaded
        /// The server said why there is nothing to show (403 web_admin_only,
        /// 404 pdf_not_found): its message, no retry.
        case unavailable(String)
        case failed(String, String?)
    }

    private let filingID: String
    private let kind: String
    private let title: String
    private let llcName: String?
    private let client: APIClient

    @Environment(\.dismiss) private var dismiss
    @State private var loadState: LoadState = .loading
#if canImport(PDFKit)
    @State private var document: PDFDocument?
#endif
    @State private var shareFile: PdfShareFile?
    @State private var shareError: String?

    public init(
        filingID: String,
        kind: String,
        title: String,
        client: APIClient,
        llcName: String? = nil
    ) {
        self.filingID = filingID
        self.kind = kind
        self.title = title
        self.llcName = llcName
        self.client = client
    }

    public var body: some View {
        NavigationStack {
            content
                .background(AdminTheme.screenBackground)
                .navigationTitle(title)
                .adminInlineNavigationTitle()
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        if let shareFile {
                            ShareLink(item: shareFile.url) {
                                Label("Share", systemImage: "square.and.arrow.up")
                            }
                            .accessibilityHint("Shares this PDF")
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                }
        }
        .tint(AdminTheme.accent)
        .task(id: "\(filingID)-\(kind)") { await load() }
        .onDisappear { removeShareFile() }
    }

    @ViewBuilder
    private var content: some View {
        switch loadState {
        case .loading:
            LoadingStateView(title: "Loading PDF…")
        case .loaded:
#if canImport(PDFKit) && canImport(UIKit)
            if let document {
                AdminPDFView(document: document)
                    .ignoresSafeArea(edges: .bottom)
            }
#else
            EmptyStateView(
                title: "Preview unavailable",
                message: "PDF preview is available in the iOS app.",
                systemImage: "doc.richtext"
            )
#endif
        case let .unavailable(message):
            EmptyStateView(
                title: "PDF not available",
                message: message,
                systemImage: "lock.doc"
            )
        case let .failed(message, detail):
            ErrorStateView(message: message, detail: detail) {
                Task { await load() }
            }
        }
    }

    private func load() async {
        loadState = .loading
        shareError = nil
        removeShareFile()
        PdfShareFile.removeAll()
        do {
            let data = try await client.filingPdf(id: filingID, kind: kind)
            guard PdfValidation.isValidPDF(data) else {
                loadState = .failed(
                    "The server sent a file that is not a readable PDF.",
                    "\(data.count) bytes"
                )
                return
            }
#if canImport(PDFKit)
            document = PDFDocument(data: data)
#endif
            loadState = .loaded
            do {
                shareFile = try PdfShareFile.make(data: data, llcName: llcName, kindTitle: title)
            } catch {
                shareError = error.localizedDescription
            }
        } catch let APIError.server(code, message, _)
            where code == "web_admin_only" || code == "pdf_not_found" {
            loadState = .unavailable(message)
        } catch {
            loadState = .failed(
                AdminFormatting.errorMessage(for: error),
                AdminFormatting.diagnosticDetail(for: error)
            )
        }
    }

    private func removeShareFile() {
        shareFile?.remove()
        shareFile = nil
    }
}

#if canImport(PDFKit) && canImport(UIKit)
private struct AdminPDFView: UIViewRepresentable {
    let document: PDFDocument

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.document = document
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {
        // Identity check only: the document is parsed once per load and never
        // re-serialised on a view update.
        if view.document !== document {
            view.document = document
        }
    }
}
#endif
