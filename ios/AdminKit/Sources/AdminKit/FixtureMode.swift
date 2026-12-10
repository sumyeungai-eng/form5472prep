import Foundation

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum FixtureMode {
    public static var isActive: Bool {
        ProcessInfo.processInfo.arguments.contains("-AdminFixtures")
    }

    public static func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FixtureURLProtocol.self]
        return URLSession(configuration: configuration)
    }
}

final class FixtureURLProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool {
        FixtureMode.isActive
            && request.url?.path.hasPrefix("/api/admin/v1/") == true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        guard FixtureMode.isActive, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }

        let fixture = Self.fixtureResponse(for: request)
        let response = HTTPURLResponse(
            url: url,
            statusCode: fixture.status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": fixture.contentType]
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: fixture.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    /// Every fixture mirrors the real route handler's response shape (see the
    /// route file named next to each case). Internal so the contract tests can
    /// decode each one through `APIClient`.
    static func fixtureResponse(for request: URLRequest) -> (
        status: Int,
        contentType: String,
        body: Data
    ) {
        let method = request.httpMethod ?? "GET"
        let path = request.url?.path ?? ""
        let query = URLComponents(url: request.url ?? URL(fileURLWithPath: "/"), resolvingAgainstBaseURL: false)?
            .queryItems ?? []
        if let inbox = inboxFixtureResponse(method: method, path: path, query: query, request: request) {
            return inbox
        }
        switch (method, path) {
        // src/app/api/admin/v1/me/route.ts
        case ("GET", "/api/admin/v1/me"):
            return json(adminProfileJSON)
        // src/app/api/admin/v1/devices/apns/route.ts: 204, no body.
        case ("POST", "/api/admin/v1/devices/apns"), ("DELETE", "/api/admin/v1/devices/apns"):
            return (204, "application/json", Data())
        // POST /api/admin/v1/auth/logout (server side being added): { revoked: true }.
        case ("POST", "/api/admin/v1/auth/logout"):
            return json(#"{"data":{"revoked":true}}"#)
        // src/app/api/admin/v1/dashboard/route.ts -> lib/admin/reporting.ts
        case ("GET", "/api/admin/v1/dashboard"):
            return json(dashboardJSON)
        // src/app/api/admin/v1/counters/route.ts -> lib/admin/counters.ts
        case ("GET", "/api/admin/v1/counters"):
            return json(countersJSON)
        // src/app/api/admin/v1/filings/route.ts
        case ("GET", "/api/admin/v1/filings"):
            if query.contains(where: { $0.name == "queue" && $0.value == "1" }) {
                return json(filingQueueJSON)
            }
            return json(filingsJSON)
        // src/app/api/admin/v1/filings/[id]/pdf/route.ts
        case ("GET", let pdfPath)
            where pdfPath.hasPrefix("/api/admin/v1/filings/")
                && pdfPath.hasSuffix("/pdf"):
            // An owner SSN on file: the v1 route refuses the PDF (403).
            if pdfPath.contains("fixture_filing_003") {
                return (
                    403,
                    "application/json",
                    Data(#"{"error":{"code":"web_admin_only","message":"This package shows the owner's SSN. Open it on the admin website."}}"#.utf8)
                )
            }
            return (200, "application/pdf", tinyPDFData())
        // src/app/api/admin/v1/filings/[id]/actions/route.ts: { ...result, replayed }
        case ("POST", let actionPath)
            where actionPath.hasPrefix("/api/admin/v1/filings/")
                && actionPath.hasSuffix("/actions"):
            return json(#"{"data":{"ok":true,"replayed":false}}"#)
        // src/app/api/admin/v1/filings/[id]/messages/route.ts: { message: {...} }
        case ("POST", let messagePath)
            where messagePath.hasPrefix("/api/admin/v1/filings/")
                && messagePath.hasSuffix("/messages"):
            let body = requestJSONObject(request)["body"] as? String ?? "Fixture message"
            let encodedBody = jsonString(body.trimmingCharacters(in: .whitespacesAndNewlines))
            return json(
                #"{"data":{"message":{"id":"fixture_message_\#(UUID().uuidString)","fromAdmin":true,"body":\#(encodedBody),"readAt":null,"createdAt":"2026-08-25T09:00:00.000Z"}}}"#
            )
        // src/app/api/admin/v1/filings/[id]/route.ts
        case ("GET", let detailPath)
            where detailPath.hasPrefix("/api/admin/v1/filings/"):
            let id = String(detailPath.dropFirst("/api/admin/v1/filings/".count))
            return json(filingDetailJSON(id: id))
        // src/app/api/admin/v1/applications/route.ts: the row keys differ by type.
        case ("GET", "/api/admin/v1/applications"):
            let type = query.first(where: { $0.name == "type" })?.value
            switch type {
            case "itin": return json(itinApplicationsJSON)
            case "extension": return json(extensionApplicationsJSON)
            default: return json(einApplicationsJSON)
            }
        // src/app/api/admin/v1/applications/[type]/[id]/route.ts
        case ("PATCH", let applicationPath)
            where applicationPath.hasPrefix("/api/admin/v1/applications/"):
            return json(updatedApplicationJSON(path: applicationPath, request: request))
        // src/app/api/admin/v1/analytics/route.ts -> lib/admin/reporting.ts
        case ("GET", "/api/admin/v1/analytics"):
            return json(analyticsJSON)
        // src/app/api/admin/v1/partners/route.ts
        case ("GET", "/api/admin/v1/partners"):
            return json(partnersJSON)
        default:
            return (404, "application/json", Data(#"{"error":{"code":"not_found","message":"No fixture"}}"#.utf8))
        }
    }

    static func json(_ value: String) -> (status: Int, contentType: String, body: Data) {
        (200, "application/json", Data(value.utf8))
    }

    static func jsonString(_ value: String) -> String {
        let data = try! JSONEncoder().encode(value)
        return String(decoding: data, as: UTF8.self)
    }

    static func requestJSONObject(_ request: URLRequest) -> [String: Any] {
        guard let body = requestData(request),
              let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else {
            return [:]
        }
        return object
    }

    static func requestData(_ request: URLRequest) -> Data? {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }

        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1_024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count >= 0 else { return nil }
            if count == 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }

    /// The PATCH route selects only `id`, `status`, `adminNotes` and the
    /// type's identifier, and stores an empty string as null.
    private static func updatedApplicationJSON(path: String, request: URLRequest) -> String {
        let fields = requestJSONObject(request)
        let components = path.split(separator: "/")
        let type = components.dropLast().last.map(String.init) ?? "ein"
        let id = components.last.map(String.init) ?? "fixture_application"
        let rows = switch type {
        case "itin": itinFixtureRows
        case "extension": extensionFixtureRows
        default: einFixtureRows
        }
        let row = rows.first { $0.id == id }
        let status = fields["status"] as? String ?? row?.status ?? "IN_REVIEW"
        func stored(_ key: String, current: String?) -> String {
            if let sent = fields[key] as? String {
                return sent.isEmpty ? "null" : jsonString(sent)
            }
            return current.map(jsonString) ?? "null"
        }
        let identifierKey = type == "itin" ? "itin" : "ein"
        return #"{"data":{"id":\#(jsonString(id)),"status":\#(jsonString(status)),"adminNotes":\#(stored("adminNotes", current: row?.adminNotes)),"\#(identifierKey)":\#(stored(identifierKey, current: row?.identifier))}}"#
    }

    private struct FixtureApplicationRow {
        let id: String
        let status: String
        let identifier: String?
        let adminNotes: String?
    }

    private static let einFixtureRows = [
        FixtureApplicationRow(id: "fixture_application_ein_001", status: "RECEIVED", identifier: nil, adminNotes: nil),
        FixtureApplicationRow(id: "fixture_application_ein_002", status: "IN_REVIEW", identifier: nil, adminNotes: "Waiting for state confirmation."),
        FixtureApplicationRow(id: "fixture_application_ein_003", status: "COMPLETED", identifier: "88-7654321", adminNotes: "EIN issued and delivered."),
        FixtureApplicationRow(id: "fixture_application_ein_004", status: "CANCELLED", identifier: nil, adminNotes: nil),
    ]

    private static let extensionFixtureRows = [
        FixtureApplicationRow(id: "fixture_application_ext_001", status: "IN_REVIEW", identifier: "88-1234567", adminNotes: nil),
        FixtureApplicationRow(id: "fixture_application_ext_002", status: "COMPLETED", identifier: "85-7654321", adminNotes: "Faxed 3 Mar; confirmation emailed."),
    ]

    private static let itinFixtureRows = [
        FixtureApplicationRow(id: "fixture_application_itin_001", status: "DOCS_REQUESTED", identifier: nil, adminNotes: "Customer documents requested."),
        FixtureApplicationRow(id: "fixture_application_itin_002", status: "W7_SUBMITTED", identifier: nil, adminNotes: nil),
        FixtureApplicationRow(id: "fixture_application_itin_003", status: "COMPLETED", identifier: "912-70-4567", adminNotes: "ITIN issued."),
        FixtureApplicationRow(id: "fixture_application_itin_004", status: "IN_REVIEW", identifier: nil, adminNotes: nil),
    ]

    static func tinyPDFData() -> Data {
        let stream = "BT /F1 18 Tf 36 100 Td (Fixture PDF) Tj ET\n"
        let objects = [
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
            "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
            "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n",
            "4 0 obj\n<< /Length \(stream.utf8.count) >>\nstream\n\(stream)endstream\nendobj\n",
            "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        ]
        var data = Data("%PDF-1.4\n".utf8)
        var offsets = [0]
        for object in objects {
            offsets.append(data.count)
            data.append(Data(object.utf8))
        }
        let xrefOffset = data.count
        var xref = "xref\n0 \(objects.count + 1)\n0000000000 65535 f \n"
        for offset in offsets.dropFirst() {
            xref += String(format: "%010d 00000 n \n", offset)
        }
        xref += "trailer\n<< /Size \(objects.count + 1) /Root 1 0 R >>\nstartxref\n\(xrefOffset)\n%%EOF\n"
        data.append(Data(xref.utf8))
        return data
    }

    private static let adminProfileJSON = #"""
    {
      "data": {
        "adminId": "admin_fixture_001",
        "email": "admin@example.com",
        "via": "bearer"
      }
    }
    """#

    private static let dashboardJSON = #"""
    {
      "data": {
        "revenueCents": {
          "period": 1284750,
          "previousPeriod": 920300,
          "changePct": 39.6
        },
        "orders": {
          "period": 87,
          "previousPeriod": 64,
          "changePct": 35.9
        },
        "filingsByStatus": [
          {"status": "DRAFT", "count": 9},
          {"status": "PAID", "count": 18},
          {"status": "PDF_GENERATED", "count": 12},
          {"status": "SIGNATURE_PENDING", "count": 7},
          {"status": "CONFIRMED", "count": 31},
          {"status": "FAILED", "count": 3}
        ],
        "applicationQueue": {
          "ein": {
            "RECEIVED": 6,
            "IN_REVIEW": 4,
            "DOCS_REQUESTED": 0,
            "PAYMENT_PENDING": 0,
            "PROCESSING": 1,
            "COMPLETED": 9,
            "CANCELLED": 1
          },
          "itin": {
            "RECEIVED": 0,
            "IN_REVIEW": 2,
            "DOCS_REQUESTED": 3,
            "PAYMENT_PENDING": 0,
            "CAA_SCHEDULED": 1,
            "W7_SUBMITTED": 5,
            "COMPLETED": 11,
            "CANCELLED": 0
          },
          "extension": {
            "PAYMENT_PENDING": 1,
            "IN_REVIEW": 3,
            "PROCESSING": 1,
            "COMPLETED": 14,
            "CANCELLED": 0
          }
        },
        "needsAttention": [
          {
            "kind": "fax_failed",
            "filingId": "fixture_filing_008",
            "llcName": "Extraordinarily Long Legal Company Name Holdings International LLC",
            "ageHours": 52
          },
          {
            "kind": "signature_pending",
            "filingId": "fixture_filing_004",
            "llcName": "Harbor & Pine Consulting LLC",
            "ageHours": 29
          },
          {
            "kind": "validation_failed",
            "filingId": "fixture_filing_003",
            "llcName": "Northstar Imports LLC",
            "ageHours": 18
          },
          {
            "kind": "validation_failed",
            "filingId": "fixture_filing_008",
            "llcName": "Extraordinarily Long Legal Company Name Holdings International LLC",
            "ageHours": 52
          },
          {
            "kind": "stale_paid",
            "filingId": "fixture_filing_002",
            "llcName": "Blue Lantern Ventures LLC",
            "ageHours": 96
          }
        ]
      }
    }
    """#

    private static let filingsJSON = #"""
    {
      "data": {
        "items": [
          {
            "id": "fixture_filing_001",
            "llcName": "Atlas River Trading LLC",
            "status": "DRAFT",
            "taxYears": [2024],
            "amountPaid": 0,
            "updatedAt": "2026-07-20T10:20:30.123Z",
            "customerEmail": null,
            "tier": "standard",
            "paidAt": null,
            "reviewApprovedAt": null,
            "inReview": false
          },
          {
            "id": "fixture_filing_002",
            "llcName": "Blue Lantern Ventures LLC",
            "status": "PAID",
            "taxYears": [2024],
            "amountPaid": 14900,
            "updatedAt": "2026-07-20T09:15:14.123Z",
            "customerEmail": "marina.chen@example.com",
            "tier": "express",
            "paidAt": "2026-07-20T09:10:00.000Z",
            "reviewApprovedAt": null,
            "inReview": true
          },
          {
            "id": "fixture_filing_003",
            "llcName": "Northstar Imports LLC",
            "status": "PDF_GENERATED",
            "taxYears": [2023],
            "amountPaid": 19900,
            "updatedAt": "2026-07-19T18:42:08.123Z",
            "customerEmail": "diego@northstar-imports.example.com",
            "tier": "standard",
            "paidAt": "2026-07-18T08:00:00.000Z",
            "reviewApprovedAt": null,
            "inReview": true
          },
          {
            "id": "fixture_filing_004",
            "llcName": "Harbor & Pine Consulting LLC",
            "status": "SIGNATURE_PENDING",
            "taxYears": [2022, 2023, 2024],
            "amountPaid": 29900,
            "updatedAt": "2026-07-19T15:33:21.123Z",
            "customerEmail": "an.extremely.long.customer.email.address.for.testing.layout@some-long-domain-name.example.com",
            "tier": "standard",
            "paidAt": "2026-07-02T08:30:00.000Z",
            "reviewApprovedAt": "2026-07-19T14:30:00.000Z",
            "inReview": false
          },
          {
            "id": "fixture_filing_005",
            "llcName": "Cedar Peak Software LLC",
            "status": "SIGNED_UPLOADED",
            "taxYears": [2024],
            "amountPaid": 17900,
            "updatedAt": "2026-07-18T12:07:44.123Z",
            "customerEmail": "owner@cedarpeak.example.com",
            "tier": "standard",
            "paidAt": "2026-07-01T10:00:00.000Z",
            "reviewApprovedAt": "2026-07-10T10:00:00.000Z",
            "inReview": false
          },
          {
            "id": "fixture_filing_006",
            "llcName": "Solstice Market Research LLC",
            "status": "CONFIRMED",
            "taxYears": [2023],
            "amountPaid": 24900,
            "updatedAt": "2026-07-17T16:55:02.123Z",
            "customerEmail": "aisha.khan@example.com",
            "tier": "standard",
            "paidAt": "2026-06-20T10:00:00.000Z",
            "reviewApprovedAt": "2026-06-25T10:00:00.000Z",
            "inReview": false
          },
          {
            "id": "fixture_filing_007",
            "llcName": "Redwood Global Services LLC",
            "status": "FAXED",
            "taxYears": [2024],
            "amountPaid": 22800,
            "updatedAt": "2026-07-16T11:28:39.123Z",
            "customerEmail": "finance@redwoodglobal.example.com",
            "tier": "express",
            "paidAt": "2026-07-05T10:00:00.000Z",
            "reviewApprovedAt": "2026-07-06T10:00:00.000Z",
            "inReview": false
          },
          {
            "id": "fixture_filing_008",
            "llcName": "Extraordinarily Long Legal Company Name Holdings International LLC",
            "status": "FAILED",
            "taxYears": [2024],
            "amountPaid": 16900,
            "updatedAt": "2026-07-15T08:19:53.123Z",
            "customerEmail": "operations@ellcname.example.com",
            "tier": "standard",
            "paidAt": "2026-07-01T10:00:00.000Z",
            "reviewApprovedAt": null,
            "inReview": false
          },
          {
            "id": "fixture_filing_009",
            "llcName": "Juniper Coast Media LLC",
            "status": "PAID",
            "taxYears": [2022],
            "amountPaid": 14900,
            "updatedAt": "2026-07-14T20:41:17.123Z",
            "customerEmail": "lucas@junipercoast.example.com",
            "tier": "express",
            "paidAt": "2026-07-14T20:30:00.000Z",
            "reviewApprovedAt": null,
            "inReview": false
          },
          {
            "id": "fixture_filing_010",
            "llcName": "Aurora Textile Studio LLC",
            "status": "CONFIRMED",
            "taxYears": [2023, 2024],
            "amountPaid": 27800,
            "updatedAt": "2026-07-13T14:12:36.123Z",
            "customerEmail": "mei.lin@example.com",
            "tier": "standard",
            "paidAt": "2026-06-01T10:00:00.000Z",
            "reviewApprovedAt": "2026-06-03T10:00:00.000Z",
            "inReview": false
          },
          {
            "id": "fixture_filing_011",
            "llcName": "Silver Fern Commerce LLC",
            "status": "DRAFT",
            "taxYears": [2024],
            "amountPaid": 0,
            "updatedAt": "2026-07-12T10:05:05.123Z",
            "customerEmail": "nora@silverfern.example.com",
            "tier": "standard",
            "paidAt": null,
            "reviewApprovedAt": null,
            "inReview": false
          },
          {
            "id": "fixture_filing_012",
            "llcName": "Mosaic Ridge Design LLC",
            "status": "SIGNATURE_PENDING",
            "taxYears": [2024],
            "amountPaid": 18900,
            "updatedAt": "2026-07-11T17:24:48.123Z",
            "customerEmail": "samir@mosaicridge.example.com",
            "tier": "standard",
            "paidAt": "2026-07-09T10:00:00.000Z",
            "reviewApprovedAt": null,
            "inReview": false
          }
        ],
        "nextCursor": null
      }
    }
    """#

    // GET /applications?type=ein (applications/rows.ts einRow): id, createdAt,
    // updatedAt, fullName, email, llcName, status, ein, phone, llcState, adminNotes.
    static let einApplicationsJSON = #"""
    {
      "data": {
        "items": [
          {
            "id": "fixture_application_ein_004",
            "createdAt": "2026-07-06T07:05:39.123Z",
            "updatedAt": "2026-07-16T18:28:14.123Z",
            "fullName": "Martin Novak",
            "email": "martin.novak@example.com",
            "llcName": "Novak Product Studio LLC",
            "status": "CANCELLED",
            "ein": null,
            "phone": "+420 777 123 456",
            "llcState": null,
            "adminNotes": null
          },
          {
            "id": "fixture_application_ein_003",
            "createdAt": "2026-07-10T16:40:42.123Z",
            "updatedAt": "2026-07-19T11:35:27.123Z",
            "fullName": "Priya Nair",
            "email": "priya.nair@example.com",
            "llcName": "Coconut Grove Analytics LLC",
            "status": "COMPLETED",
            "ein": "88-7654321",
            "phone": "+91 98765 43210",
            "llcState": "NM",
            "adminNotes": "EIN issued and delivered."
          },
          {
            "id": "fixture_application_ein_002",
            "createdAt": "2026-07-18T13:22:11.123Z",
            "updatedAt": "2026-07-20T07:04:31.123Z",
            "fullName": "Omar Al-Farsi",
            "email": "omar.alfarsi@example.com",
            "llcName": "Desert Bridge Commerce LLC",
            "status": "IN_REVIEW",
            "ein": null,
            "phone": null,
            "llcState": "DE",
            "adminNotes": "Waiting for state confirmation."
          },
          {
            "id": "fixture_application_ein_001",
            "createdAt": "2026-07-20T08:10:00.123Z",
            "updatedAt": "2026-07-20T09:45:00.123Z",
            "fullName": "Elena García",
            "email": "elena.garcia@example.com",
            "llcName": "García Digital Products LLC",
            "status": "RECEIVED",
            "ein": null,
            "phone": "+34 612 345 678",
            "llcState": "WY",
            "adminNotes": null
          }
        ],
        "nextCursor": null
      }
    }
    """#

    // GET /applications?type=itin (applications/rows.ts itinRow): id, createdAt,
    // updatedAt, fullName, email, phone, itinReason, status, itin, adminNotes.
    static let itinApplicationsJSON = #"""
    {
      "data": {
        "items": [
          {
            "id": "fixture_application_itin_004",
            "createdAt": "2026-06-20T05:42:18.123Z",
            "updatedAt": "2026-07-14T16:08:33.123Z",
            "fullName": "Léa Dubois",
            "email": "lea.dubois@example.com",
            "phone": "+33 6 12 34 56 78",
            "itinReason": "Receiving U.S.-source partnership income",
            "status": "IN_REVIEW",
            "itin": null,
            "adminNotes": null
          },
          {
            "id": "fixture_application_itin_003",
            "createdAt": "2026-06-28T19:24:50.123Z",
            "updatedAt": "2026-07-15T09:10:06.123Z",
            "fullName": "Amara Okafor",
            "email": "amara.okafor@example.com",
            "phone": "+234 803 555 0198",
            "itinReason": "U.S. federal tax return filing",
            "status": "COMPLETED",
            "itin": "912-70-4567",
            "adminNotes": "ITIN issued."
          },
          {
            "id": "fixture_application_itin_002",
            "createdAt": "2026-07-12T12:36:09.123Z",
            "updatedAt": "2026-07-18T14:51:44.123Z",
            "fullName": "Kenji Watanabe",
            "email": "kenji.watanabe@example.com",
            "phone": null,
            "itinReason": "Claiming a tax treaty benefit",
            "status": "W7_SUBMITTED",
            "itin": null,
            "adminNotes": null
          },
          {
            "id": "fixture_application_itin_001",
            "createdAt": "2026-07-19T06:12:52.123Z",
            "updatedAt": "2026-07-20T10:02:17.123Z",
            "fullName": "Sofía Morales",
            "email": "sofia.morales@example.com",
            "phone": "+52 55 1234 5678",
            "itinReason": "Federal tax reporting for a U.S. single-member LLC",
            "status": "DOCS_REQUESTED",
            "itin": null,
            "adminNotes": "Customer documents requested."
          }
        ],
        "nextCursor": null
      }
    }
    """#

    // GET /applications?type=extension (applications/rows.ts extensionRow):
    // the EIN row keys plus taxYear (int|null) and paidAt (string|null).
    static let extensionApplicationsJSON = #"""
    {
      "data": {
        "items": [
          {
            "id": "fixture_application_ext_002",
            "createdAt": "2027-02-27T09:12:00.000Z",
            "updatedAt": "2027-03-03T16:40:00.000Z",
            "fullName": "Hana Kobayashi",
            "email": "hana@sakura-trading.example.com",
            "llcName": "Sakura Trading LLC",
            "status": "COMPLETED",
            "ein": "85-7654321",
            "phone": null,
            "llcState": "WY",
            "adminNotes": "Faxed 3 Mar; confirmation emailed.",
            "taxYear": 2026,
            "paidAt": "2027-02-27T09:15:00.000Z"
          },
          {
            "id": "fixture_application_ext_001",
            "createdAt": "2027-03-10T07:30:00.000Z",
            "updatedAt": "2027-03-10T07:31:00.000Z",
            "fullName": "Harbor & Pine Consulting LLC",
            "email": "nadia.rahman@example.com",
            "llcName": "Harbor & Pine Consulting LLC",
            "status": "IN_REVIEW",
            "ein": "88-1234567",
            "phone": "+65 8123 4567",
            "llcState": "DE",
            "adminNotes": null,
            "taxYear": 2026,
            "paidAt": "2027-03-10T07:31:00.000Z"
          }
        ],
        "nextCursor": null
      }
    }
    """#

    // src/lib/admin/counters.ts getAdminCounters
    static let countersJSON = #"""
    {
      "data": {
        "filingsInReview": 2,
        "unfinishedDrafts": 9,
        "applicationsAwaiting": 9,
        "unreadMessages": 3,
        "unreadFaxes": 2,
        "openQuestions": 2
      }
    }
    """#

    private static let analyticsJSON = #"""
    {
      "data": {
        "revenueSeries": [
          {"date": "2026-05-04", "revenueCents": 74500, "orders": 5},
          {"date": "2026-05-11", "revenueCents": 128300, "orders": 8},
          {"date": "2026-05-18", "revenueCents": 164200, "orders": 11},
          {"date": "2026-05-25", "revenueCents": 0, "orders": 0},
          {"date": "2026-06-01", "revenueCents": 209600, "orders": 13},
          {"date": "2026-06-08", "revenueCents": 187400, "orders": 12},
          {"date": "2026-06-15", "revenueCents": 243900, "orders": 16},
          {"date": "2026-06-22", "revenueCents": 0, "orders": 0},
          {"date": "2026-06-29", "revenueCents": 272500, "orders": 18},
          {"date": "2026-07-06", "revenueCents": 301800, "orders": 20},
          {"date": "2026-07-13", "revenueCents": 224700, "orders": 15},
          {"date": "2026-07-20", "revenueCents": 318600, "orders": 21}
        ],
        "sourceAttribution": [
          {
            "source": "organic",
            "started": 96,
            "paid": 41,
            "confirmed": 34,
            "revenueCents": 642300,
            "conversionRate": 0.427
          },
          {
            "source": "google_ads",
            "started": 78,
            "paid": 29,
            "confirmed": 21,
            "revenueCents": 431800,
            "conversionRate": 0.372
          },
          {
            "source": "referral",
            "started": 44,
            "paid": 25,
            "confirmed": 22,
            "revenueCents": 389500,
            "conversionRate": 0.568
          },
          {
            "source": "direct",
            "started": 33,
            "paid": 14,
            "confirmed": 10,
            "revenueCents": 218900,
            "conversionRate": 0.424
          }
        ],
        "partnerPerformance": [
          {
            "partnerId": "fixture_partner_001",
            "name": "Maya Patel",
            "email": "maya@globalfounders.example.com",
            "filings": 28,
            "paidFilings": 23,
            "revenueCents": 402700
          },
          {
            "partnerId": "fixture_partner_002",
            "name": "Daniel Sørensen",
            "email": "daniel@northbridge.example.com",
            "filings": 17,
            "paidFilings": 12,
            "revenueCents": 216800
          }
        ]
      }
    }
    """#

    private static let partnersJSON = #"""
    {
      "data": {
        "items": [
          {
            "id": "fixture_partner_001",
            "email": "maya@globalfounders.example.com",
            "name": "Maya Patel",
            "company": "Global Founders Advisory",
            "active": true,
            "createdAt": "2025-11-04T09:30:12.123Z",
            "filingCount": 28
          },
          {
            "id": "fixture_partner_002",
            "email": "daniel@northbridge.example.com",
            "name": "Daniel Sørensen",
            "company": null,
            "active": false,
            "createdAt": "2026-02-16T14:05:47.123Z",
            "filingCount": 17
          }
        ]
      }
    }
    """#

    /// Per-filing differences in the detail fixture, so `-AdminFixtures`
    /// shows each Review & release state: 002 ready to release (express, in
    /// review), 003 pre-flight failed with an owner SSN on file (PDFs web
    /// only), CONFIRMED filings offer the fax confirmation resend, the rest
    /// are released and awaiting signature.
    private struct DetailVariant {
        var status = "SIGNATURE_PENDING"
        var tier = "standard"
        var reviewApprovedAt = #""2026-07-19T14:30:00.000Z""#
        var inReview = false
        var preflight = #"{"status":"passed","checkedAt":"2026-07-19T14:20:10.000Z","overriddenAt":null,"overrideReason":null,"failures":[{"code":"W46","severity":"warning","message":"Business activity text is shorter than the IRS usually expects."}]}"#
        var ownerSsnMasked = "null"
        var ownerSsnRequestedAt = "null"
        var ownerSsnSubmittedAt = "null"
        var hasSignedPdf = true
        var hasCustomerSignature = true
        var hasFaxReceipt = false

        var released: Bool { reviewApprovedAt != "null" }
        var pdfAccess: String { ownerSsnMasked == "null" ? "app" : "web_only" }
    }

    private static func detailVariant(id: String) -> DetailVariant {
        var variant = DetailVariant()
        switch id {
        case "fixture_filing_002":
            variant.status = "PAID"
            variant.tier = "express"
            variant.reviewApprovedAt = "null"
            variant.inReview = true
            variant.preflight = #"{"status":"passed","checkedAt":"2026-07-20T09:12:00.000Z","overriddenAt":null,"overrideReason":null,"failures":[]}"#
            variant.hasSignedPdf = false
            variant.hasCustomerSignature = false
        case "fixture_filing_003":
            variant.status = "PDF_GENERATED"
            variant.reviewApprovedAt = "null"
            variant.preflight = #"{"status":"failed","checkedAt":"2026-07-19T14:20:10.000Z","overriddenAt":null,"overrideReason":null,"failures":[{"code":"A38","severity":"failure","message":"2023 Part V line item has no amount."},{"code":"A12","severity":"failure","message":"Owner address has no postal code."},{"code":"W42","severity":"warning","message":"Reasonable cause text is long; check it fits the attachment."}]}"#
            variant.ownerSsnMasked = #""•••-••-6789""#
            variant.ownerSsnRequestedAt = #""2026-07-18T09:00:00.000Z""#
            variant.ownerSsnSubmittedAt = #""2026-07-18T21:14:00.000Z""#
            variant.hasSignedPdf = false
            variant.hasCustomerSignature = false
        case "fixture_filing_006", "fixture_filing_010":
            variant.status = "CONFIRMED"
            variant.hasFaxReceipt = true
        case "fixture_filing_007":
            variant.status = "FAXED"
            variant.tier = "express"
        default:
            break
        }
        return variant
    }

    private static func filingDetailJSON(id: String) -> String {
        let encodedIDData = try! JSONEncoder().encode(id)
        let encodedID = String(decoding: encodedIDData, as: UTF8.self)
        let variant = detailVariant(id: id)
        return #"""
        {
          "data": {
            "filing": {
              "id": \#(encodedID),
              "status": "\#(variant.status)",
              "tier": "\#(variant.tier)",
              "amountPaid": 29900,
              "llcName": "Harbor & Pine Consulting LLC",
              "llcEin": "88-1234567",
              "llcAddress": "1200 Market Street, Suite 900",
              "llcCity": "Wilmington",
              "llcState": "DE",
              "llcFormationState": "DE",
              "llcZip": "19801",
              "llcCountry": "US",
              "llcDateIncorporated": "2022-03-14T00:00:00.000Z",
              "llcBusinessActivity": "Management consulting and market research",
              "llcBusinessCode": "541611",
              "ownerName": "Nadia Rahman",
              "ownerAddress": "18 Marina View, Singapore 018987",
              "ownerCountryCitizenship": "GB",
              "ownerCountryTaxResidence": "SG",
              "ownerCountryBusiness": "SG",
              "ownerFtin": "S1234567D",
              "ownerItin": null,
              "ownerSsnMasked": \#(variant.ownerSsnMasked),
              "ownerSsnSubmittedAt": \#(variant.ownerSsnSubmittedAt),
              "ownerSsnRequestedAt": \#(variant.ownerSsnRequestedAt),
              "ownerReferenceId": "OWNER-NR-2024",
              "taxYears": [2023, 2024],
              "isDiirsp": false,
              "reasonableCauseNarrative": null,
              "faxService": true,
              "faxStatus": "QUEUED",
              "faxedAt": null,
              "signedAt": null,
              "validationStatus": "PASSED",
              "validationCheckedAt": "2026-07-19T14:20:10.123Z",
              "createdAt": "2026-07-02T08:11:32.123Z",
              "updatedAt": "2026-07-20T10:20:30.123Z",
              "partnerId": "fixture_partner_001",
              "hasGeneratedPdf": true,
              "generatedPdfKey": "filings/fixture/unsigned_v3.pdf",
              "hasSignedPdf": \#(variant.hasSignedPdf),
              "hasFaxedPdf": \#(variant.hasFaxReceipt),
              "hasFaxReceipt": \#(variant.hasFaxReceipt),
              "hasCustomerSignature": \#(variant.hasCustomerSignature),
              "reviewApprovedAt": \#(variant.reviewApprovedAt),
              "inReview": \#(variant.inReview),
              "released": \#(variant.released),
              "pdfAccess": "\#(variant.pdfAccess)",
              "preflight": \#(variant.preflight),
              "user": {
                "id": "fixture_user_004",
                "email": "nadia.rahman@example.com"
              },
              "yearData": [
                {
                  "id": "fixture_year_2023",
                  "taxYear": 2023,
                  "totalAssetsYearEnd": "48500.00",
                  "contributions": "32000.00",
                  "distributions": "7500.00",
                  "reportableTransactions": {
                    "capitalContribution": 32000,
                    "managementFees": 4200,
                    "currency": "USD"
                  },
                  "otherTransactionsNote": "Owner paid formation and software costs personally."
                },
                {
                  "id": "fixture_year_2024",
                  "taxYear": 2024,
                  "totalAssetsYearEnd": "76250.00",
                  "contributions": "18000.00",
                  "distributions": "12000.00",
                  "reportableTransactions": {
                    "capitalContribution": 18000,
                    "reimbursementToOwner": 1850,
                    "currency": "USD"
                  },
                  "otherTransactionsNote": null
                }
              ]
            },
            "messages": [
              {
                "id": "fixture_message_001",
                "fromAdmin": false,
                "body": "I uploaded the signed authorization page. Please confirm that the signature is clear.",
                "readAt": "2026-07-19T16:40:00.123Z",
                "createdAt": "2026-07-19T16:32:18.123Z"
              },
              {
                "id": "fixture_message_002",
                "fromAdmin": true,
                "body": "The signature is legible. We are completing the final filing review now.",
                "readAt": null,
                "createdAt": "2026-07-20T09:05:44.123Z"
              }
            ],
            "changeLog": [
              {
                "id": "fixture_change_001",
                "adminId": "admin_fixture_001",
                "source": "admin",
                "field": "status",
                "beforeJson": {"status": "PAID"},
                "afterJson": {"status": "PDF_GENERATED"},
                "reason": "Generated forms after validation passed.",
                "changedAt": "2026-07-19T14:22:00.123Z"
              },
              {
                "id": "fixture_change_002",
                "adminId": "admin_fixture_001",
                "source": "admin",
                "field": "status",
                "beforeJson": {"status": "PDF_GENERATED"},
                "afterJson": {"status": "SIGNATURE_PENDING"},
                "reason": "Sent signature packet to customer.",
                "changedAt": "2026-07-19T14:30:12.123Z"
              }
            ]
          }
        }
        """#
    }
}
