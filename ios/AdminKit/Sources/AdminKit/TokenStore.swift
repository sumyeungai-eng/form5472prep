import Foundation
import Security

public protocol TokenStore: Sendable {
    func read() throws -> String?
    func write(_ token: String) throws
    func clear() throws
}

public enum TokenStoreError: Error, Sendable {
    case unexpectedKeychainStatus(OSStatus)
    case invalidStoredData
}

public struct KeychainTokenStore: TokenStore, Sendable {
    private let service: String
    private let account = "admin-device-token"

    /// F4: the device token is readable only while the device is unlocked.
    /// Earlier builds stored it as AfterFirstUnlockThisDeviceOnly; `read()`
    /// moves such an item in place (SecItemUpdate of the accessibility
    /// attribute only). The item is never deleted or rewritten, so a failed
    /// migration just leaves the old class and the operator stays signed in.
    static var accessibility: CFString { kSecAttrAccessibleWhenUnlockedThisDeviceOnly }

    public init(service: String) {
        self.service = service
    }

    public func read() throws -> String? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw TokenStoreError.unexpectedKeychainStatus(status)
        }
        guard
            let item = result as? [String: Any],
            let data = item[kSecValueData as String] as? Data,
            let token = String(data: data, encoding: .utf8)
        else {
            throw TokenStoreError.invalidStoredData
        }
        if let current = item[kSecAttrAccessible as String] as? String,
           current != Self.accessibility as String {
            migrateAccessibility()
        }
        return token
    }

    /// Best effort; the result is deliberately ignored (see `accessibility`).
    private func migrateAccessibility() {
        let attributes = [
            kSecAttrAccessible as String: Self.accessibility,
        ] as CFDictionary
        _ = SecItemUpdate(baseQuery as CFDictionary, attributes)
    }

    public func write(_ token: String) throws {
        guard let data = token.data(using: .utf8) else {
            throw TokenStoreError.invalidStoredData
        }

        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = Self.accessibility

        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        if addStatus == errSecDuplicateItem {
            let attributes = [
                kSecValueData as String: data,
                kSecAttrAccessible as String: Self.accessibility,
            ] as CFDictionary
            let updateStatus = SecItemUpdate(baseQuery as CFDictionary, attributes)
            guard updateStatus == errSecSuccess else {
                throw TokenStoreError.unexpectedKeychainStatus(updateStatus)
            }
            return
        }
        guard addStatus == errSecSuccess else {
            throw TokenStoreError.unexpectedKeychainStatus(addStatus)
        }
    }

    public func clear() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw TokenStoreError.unexpectedKeychainStatus(status)
        }
    }

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }
}

public struct InMemoryTokenStore: TokenStore, Sendable {
    private final class Storage: @unchecked Sendable {
        let lock = NSLock()
        var token: String?

        init(token: String?) {
            self.token = token
        }
    }

    private let storage: Storage

    public init(initial: String?) {
        storage = Storage(token: initial)
    }

    public func read() throws -> String? {
        storage.lock.withLock { storage.token }
    }

    public func write(_ token: String) throws {
        storage.lock.withLock {
            storage.token = token
        }
    }

    public func clear() throws {
        storage.lock.withLock {
            storage.token = nil
        }
    }
}
