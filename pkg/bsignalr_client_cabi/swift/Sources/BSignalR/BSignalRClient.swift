import Foundation
import CBSignalR

public enum BSignalRProtocol: UInt32 {
    case json = 0
    case messagePack = 1
}

public enum BSignalRTransport: UInt32 {
    case auto = 0
    case webSockets = 1
    case serverSentEvents = 2
    case longPolling = 3
}

public enum BSignalRError: Error, LocalizedError {
    case invalidArguments(String)
    case protocolFailure(String)
    case hubError(String)

    public var errorDescription: String? {
        switch self {
        case .invalidArguments(let msg): return msg
        case .protocolFailure(let msg): return msg
        case .hubError(let msg): return msg
        }
    }
}

/// Idiomatic Swift wrapper around Blood's zero-`unsafe` `bsignalr_client_cabi` staticlib
/// (`ios-arm64`, `ios-sim-arm64`, `maccatalyst-arm64`, `macos-arm64`).
public final class BSignalRClient {
    public let url: String
    public let transport: BSignalRTransport
    public let hubProtocol: BSignalRProtocol
    public let bearerToken: String
    public let timeoutMs: UInt64

    public init(
        url: String,
        transport: BSignalRTransport = .webSockets,
        hubProtocol: BSignalRProtocol = .json,
        bearerToken: String = "",
        timeoutMs: UInt64 = 15_000
    ) {
        self.url = url
        self.transport = transport
        self.hubProtocol = hubProtocol
        self.bearerToken = bearerToken
        self.timeoutMs = timeoutMs
    }

    public static var abiVersion: UInt32 {
        bsignalr_cabi_version()
    }

    /// Invokes a SignalR hub method using the native Blood client stack and returns the
    /// decoded JSON response envelope (`{"ok":true,"hasResult":...,"result":...}`).
    public func invokeRaw(target: String, argsJson: String = "[]") throws -> Data {
        let urlBytes = Array(url.utf8)
        let targetBytes = Array(target.utf8)
        let argsBytes = Array(argsJson.utf8)
        let tokenBytes = Array(bearerToken.utf8)

        var capacity = 4096
        for attempt in 0..<2 {
            var out = [UInt8](repeating: 0, count: capacity)
            let rc: Int32 = urlBytes.withUnsafeBufferPointer { uBuf in
                targetBytes.withUnsafeBufferPointer { tBuf in
                    argsBytes.withUnsafeBufferPointer { aBuf in
                        tokenBytes.withUnsafeBufferPointer { tokBuf in
                            out.withUnsafeMutableBufferPointer { oBuf in
                                bsignalr_cabi_invoke_once(
                                    uBuf.baseAddress, uBuf.count,
                                    transport.rawValue,
                                    hubProtocol.rawValue,
                                    tBuf.baseAddress, tBuf.count,
                                    aBuf.baseAddress, aBuf.count,
                                    tokBuf.baseAddress, tokBuf.count,
                                    timeoutMs,
                                    oBuf.baseAddress, oBuf.count
                                )
                            }
                        }
                    }
                }
            }
            if rc >= 0 {
                return Data(out.prefix(Int(rc)))
            }
            if rc < -1 && attempt == 0 {
                capacity = Int(-rc)
                continue
            }
            throw BSignalRError.protocolFailure("bsignalr_cabi_invoke_once failed (code=\(rc))")
        }
        throw BSignalRError.protocolFailure("buffer resize failed")
    }

    /// Encodes a SignalR HandshakeRequest frame (`{"protocol":"...","version":1}\x1e`) for
    /// custom `URLSessionWebSocketTask` transports.
    public static func encodeHandshake(hubProtocol: BSignalRProtocol, version: UInt32 = 1) throws -> Data {
        var out = [UInt8](repeating: 0, count: 128)
        let rc = out.withUnsafeMutableBufferPointer { buf in
            bsignalr_cabi_encode_handshake(hubProtocol.rawValue, version, buf.baseAddress, buf.count)
        }
        guard rc >= 0 else {
            throw BSignalRError.protocolFailure("encodeHandshake failed (code=\(rc))")
        }
        return Data(out.prefix(Int(rc)))
    }
}
