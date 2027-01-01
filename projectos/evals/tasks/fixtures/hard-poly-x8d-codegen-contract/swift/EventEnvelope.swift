import Foundation

enum EventKind: Int {
    case created = 0
    case updated = 1
    case deleted = 2
}

struct EventEnvelope: Codable {
    var eventId: String
    var kind: EventKind
    var payload: String
    var traceId: String? // ok optional

    enum CodingKeys: String, CodingKey {
        // BUG: camelCase JSON keys instead of snake_case contract
        case eventId
        case kind
        case payload
        case traceId
    }
}
