import AppKit
import AuthenticationServices
import CryptoKit
import Foundation
import SafariServices
import Security

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling, ASWebAuthenticationPresentationContextProviding {
    private var authenticationSession: ASWebAuthenticationSession?
    private var presentationWindow: NSWindow?

    func beginRequest(with context: NSExtensionContext) {
        guard let item = context.inputItems.first as? NSExtensionItem,
              let message = item.userInfo?[SFExtensionMessageKey] as? [String: Any],
              let type = message["type"] as? String else {
            respond(context, ["ok": false, "error": "invalid_message"])
            return
        }

        switch type {
        case "AUTH_STATUS":
            respond(context, status())
        case "AUTH_LOGIN":
            startLogin(context)
        case "AUTH_LOGOUT":
            do {
                try TokenStore.delete()
                respond(context, status())
            } catch {
                respond(context, ["ok": false, "error": "keychain_error"])
            }
        default:
            respond(context, ["ok": false, "error": "unsupported_message"])
        }
    }

    private func status() -> [String: Any] {
        switch OAuthConfiguration.load() {
        case .missing(let missing):
            return [
                "ok": true,
                "configured": false,
                "authenticated": false,
                "missing": missing
            ]
        case .configured:
            guard let token = (try? TokenStore.load()) ?? nil else {
                return ["ok": true, "configured": true, "authenticated": false]
            }
            let authenticated = token.expiresAt.map { $0 > Date() } ?? !token.accessToken.isEmpty
            var result: [String: Any] = [
                "ok": true,
                "configured": true,
                "authenticated": authenticated
            ]
            if let expiresAt = token.expiresAt {
                result["expiresAt"] = ISO8601DateFormatter().string(from: expiresAt)
            }
            return result
        }
    }

    private func startLogin(_ context: NSExtensionContext) {
        guard case .configured(let configuration) = OAuthConfiguration.load() else {
            respond(context, status())
            return
        }

        let verifier = Self.randomURLSafeString(byteCount: 32)
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
        let state = Self.randomURLSafeString(byteCount: 24)

        guard var components = URLComponents(url: configuration.authorizeURL, resolvingAgainstBaseURL: false) else {
            respond(context, ["ok": false, "error": "invalid_authorize_url"])
            return
        }
        var queryItems = components.queryItems ?? []
        queryItems.append(contentsOf: [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: configuration.clientID),
            URLQueryItem(name: "redirect_uri", value: configuration.redirectURI),
            URLQueryItem(name: "scope", value: configuration.scopes),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256")
        ])
        components.queryItems = queryItems
        guard let authorizationURL = components.url else {
            respond(context, ["ok": false, "error": "invalid_authorize_url"])
            return
        }

        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(
                url: authorizationURL,
                callbackURLScheme: configuration.callbackScheme
            ) { [weak self] callbackURL, error in
                guard let self else { return }
                self.authenticationSession = nil
                if let authenticationError = error as? ASWebAuthenticationSessionError,
                   authenticationError.code == .canceledLogin {
                    self.respond(context, ["ok": false, "error": "cancelled"])
                    return
                }
                guard error == nil, let callbackURL,
                      let callback = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false) else {
                    self.respond(context, ["ok": false, "error": "authorization_failed"])
                    return
                }
                let values = (callback.queryItems ?? []).reduce(into: [String: String]()) { result, item in
                    result[item.name] = item.value ?? ""
                }
                if let providerError = values["error"], !providerError.isEmpty {
                    self.respond(context, ["ok": false, "error": providerError])
                    return
                }
                guard values["state"] == state, let code = values["code"], !code.isEmpty else {
                    self.respond(context, ["ok": false, "error": "invalid_callback"])
                    return
                }
                self.exchangeCode(code, verifier: verifier, configuration: configuration, context: context)
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.authenticationSession = session
            if !session.start() {
                self.authenticationSession = nil
                self.respond(context, ["ok": false, "error": "session_start_failed"])
            }
        }
    }

    private func exchangeCode(
        _ code: String,
        verifier: String,
        configuration: OAuthConfiguration,
        context: NSExtensionContext
    ) {
        var request = URLRequest(url: configuration.tokenURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Self.formEncoded([
            "grant_type": "authorization_code",
            "code": code,
            "client_id": configuration.clientID,
            "redirect_uri": configuration.redirectURI,
            "code_verifier": verifier
        ]).data(using: .utf8)

        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let self else { return }
            guard error == nil, let http = response as? HTTPURLResponse,
                  (200...299).contains(http.statusCode), let data else {
                self.respond(context, ["ok": false, "error": "token_exchange_failed"])
                return
            }
            do {
                let response = try JSONDecoder().decode(TokenResponse.self, from: data)
                guard !response.accessToken.isEmpty else { throw OAuthError.invalidToken }
                let token = StoredToken(
                    accessToken: response.accessToken,
                    refreshToken: response.refreshToken,
                    idToken: response.idToken,
                    expiresAt: response.expiresIn.map { Date().addingTimeInterval($0) }
                )
                try TokenStore.save(token)
                self.respond(context, self.status())
            } catch {
                self.respond(context, ["ok": false, "error": "invalid_token_response"])
            }
        }.resume()
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = NSApplication.shared.windows.first { return window }
        if let presentationWindow { return presentationWindow }
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1, height: 1), styleMask: [], backing: .buffered, defer: false)
        presentationWindow = window
        return window
    }

    private func respond(_ context: NSExtensionContext, _ message: [String: Any]) {
        let item = NSExtensionItem()
        item.userInfo = [SFExtensionMessageKey: message]
        context.completeRequest(returningItems: [item], completionHandler: nil)
    }

    private static func randomURLSafeString(byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            return UUID().uuidString.replacingOccurrences(of: "-", with: "")
        }
        return base64URL(Data(bytes))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func formEncoded(_ values: [String: String]) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        return values.sorted { $0.key < $1.key }.map { key, value in
            let encodedKey = key.addingPercentEncoding(withAllowedCharacters: allowed) ?? key
            let encodedValue = value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
            return "\(encodedKey)=\(encodedValue)"
        }.joined(separator: "&")
    }
}

private struct OAuthConfiguration {
    let clientID: String
    let authorizeURL: URL
    let tokenURL: URL
    let redirectURI: String
    let callbackScheme: String
    let scopes: String

    static func load() -> OAuthConfigurationLoadResult {
        let keys = [
            "OpenAIAuthClientID",
            "OpenAIAuthAuthorizeURL",
            "OpenAIAuthTokenURL",
            "OpenAIAuthRedirectURI",
            "OpenAIAuthCallbackScheme",
            "OpenAIAuthScopes"
        ]
        let values = Dictionary(uniqueKeysWithValues: keys.map {
            ($0, (Bundle.main.object(forInfoDictionaryKey: $0) as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
        })
        let missing = keys.filter { values[$0]?.isEmpty != false }
        guard missing.isEmpty,
              let authorizeURL = URL(string: values["OpenAIAuthAuthorizeURL"]!),
              let tokenURL = URL(string: values["OpenAIAuthTokenURL"]!) else {
            return .missing(missing.isEmpty ? ["OpenAIAuthAuthorizeURL", "OpenAIAuthTokenURL"] : missing)
        }
        return .configured(OAuthConfiguration(
            clientID: values["OpenAIAuthClientID"]!,
            authorizeURL: authorizeURL,
            tokenURL: tokenURL,
            redirectURI: values["OpenAIAuthRedirectURI"]!,
            callbackScheme: values["OpenAIAuthCallbackScheme"]!,
            scopes: values["OpenAIAuthScopes"]!
        ))
    }
}

private enum OAuthConfigurationLoadResult {
    case configured(OAuthConfiguration)
    case missing([String])
}

private struct TokenResponse: Decodable {
    let accessToken: String
    let refreshToken: String?
    let idToken: String?
    let expiresIn: TimeInterval?

    enum CodingKeys: String, CodingKey {
        case accessToken = "access_token"
        case refreshToken = "refresh_token"
        case idToken = "id_token"
        case expiresIn = "expires_in"
    }
}

private struct StoredToken: Codable {
    let accessToken: String
    let refreshToken: String?
    let idToken: String?
    let expiresAt: Date?
}

private enum TokenStore {
    private static let service = "com.fengchupc.safariaiassistant.auth"
    private static let account = "openai-oauth-token"

    static func save(_ token: StoredToken) throws {
        let data = try JSONEncoder().encode(token)
        try delete()
        let status = SecItemAdd([
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account,
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlock,
            kSecValueData: data
        ] as CFDictionary, nil)
        guard status == errSecSuccess else { throw OAuthError.keychain(status) }
    }

    static func load() throws -> StoredToken? {
        var item: CFTypeRef?
        let status = SecItemCopyMatching([
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account,
            kSecReturnData: true,
            kSecMatchLimit: kSecMatchLimitOne
        ] as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw OAuthError.keychain(status) }
        return try JSONDecoder().decode(StoredToken.self, from: data)
    }

    static func delete() throws {
        let status = SecItemDelete([
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account
        ] as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw OAuthError.keychain(status) }
    }
}

private enum OAuthError: Error {
    case invalidToken
    case keychain(OSStatus)
}
